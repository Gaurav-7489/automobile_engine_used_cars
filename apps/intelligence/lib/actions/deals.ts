import { PAYMENT_METHODS, type AssignmentMethod, type Booking, type Lead, type LeadAssignment, type LeadStage, type Negotiation, type PaymentMethod, type Sale, type TeamMember, type Vehicle } from "../domain";
import { landedCost } from "../finance";
import { now } from "../clock";
import { can } from "../permissions";
import type { AssignmentPolicy, WorkspaceState } from "../state";
import { type Actor, type Result, fail, guard, ok, trim, withAudit } from "./common";
import { transitionVehicle } from "./inventory";
import { toPaise } from "./vehicle-ops";

/**
 * Lead assignment (PRD 7.5), negotiation (12.2), booking (12.3) and sale completion (12.4, 7.8).
 *
 * Money rule (PRD 13.5): a booking is a deposit held inside the final price. The sale records revenue once, at the final
 * price; the booking amount is noted on the sale for receipts and is never added to revenue.
 */

/* ---------------------------------------------------------------- Assignment */

export const ASSIGNMENT_METHODS: { id: AssignmentMethod; label: string; help: string }[] = [
  { id: "manual", label: "Manual", help: "New leads stay unassigned until a manager assigns them." },
  { id: "round_robin", label: "Round-robin", help: "Each branch's salespeople take new leads in turn." },
  { id: "workload", label: "Workload", help: "The salesperson in the branch with the fewest open leads gets the next one." },
  { id: "vehicle", label: "Vehicle-based", help: "The person responsible for the car's make; otherwise by workload." },
  { id: "branch", label: "Branch-based", help: "The person responsible for the branch; otherwise by workload." },
];

const OPEN: (s: LeadStage) => boolean = (s) => s !== "Won" && s !== "Lost";

/** Active members who can take leads in a branch: salespeople first; managers when a branch has none; owners as a last resort. */
export function assignmentCandidates(state: WorkspaceState, branchId: string): TeamMember[] {
  const inBranch = state.team.filter((m) => m.status === "Active" && m.branchIds.includes(branchId));
  for (const roles of [["sales"], ["manager"], ["owner"]]) {
    const found = inBranch.filter((m) => roles.includes(m.role)).sort((a, b) => a.name.localeCompare(b.name));
    if (found.length) return found;
  }
  return [];
}

/** Open leads per owner. Live commands that load only some leads receive the whole-workspace count in `leadLoad`. */
export function openLoad(state: WorkspaceState): Record<string, number> {
  if (state.leadLoad) return state.leadLoad;
  const load: Record<string, number> = {};
  for (const l of state.leads) if (OPEN(l.stage)) load[l.owner] = (load[l.owner] ?? 0) + 1;
  return load;
}

export type AssignmentChoice = { owner: string; method: AssignmentMethod; reason: string; policy: AssignmentPolicy };

/** Who should get a new lead, or null when the method is manual or nobody can take it. Pure: the caller stores the returned policy (rota position). */
export function chooseAssignee(state: WorkspaceState, branchId: string, vehicleId: string | null): AssignmentChoice | null {
  const policy = state.policy.assignment;
  if (!policy || policy.method === "manual") return null;
  const candidates = assignmentCandidates(state, branchId);
  if (!candidates.length) return null;
  const load = openLoad(state);
  const byWorkload = (why: string): AssignmentChoice => {
    const pick = [...candidates].sort((a, b) => (load[a.name] ?? 0) - (load[b.name] ?? 0) || a.name.localeCompare(b.name))[0];
    return { owner: pick.name, method: policy.method, reason: `${why}${why ? "; " : ""}fewest open leads (${load[pick.name] ?? 0})`, policy };
  };
  const responsible = (key: string) => { const name = policy.responsible?.[key]; return name && candidates.some((c) => c.name === name) ? name : null; };
  switch (policy.method) {
    case "round_robin": {
      const at = (policy.cursor?.[branchId] ?? 0) % candidates.length;
      return { owner: candidates[at].name, method: "round_robin", reason: `Round-robin: turn ${at + 1} of ${candidates.length}`, policy: { ...policy, cursor: { ...policy.cursor, [branchId]: (at + 1) % candidates.length } } };
    }
    case "workload": return byWorkload("");
    case "vehicle": {
      const v = vehicleId ? state.vehicles.find((x) => x.id === vehicleId) : undefined;
      const name = v ? responsible(`make:${v.make.toLowerCase()}`) : null;
      return name ? { owner: name, method: "vehicle", reason: `Responsible for ${v!.make}`, policy } : byWorkload(v ? `Nobody set for ${v.make}` : "No vehicle on the enquiry");
    }
    case "branch": {
      const name = responsible(`branch:${branchId}`);
      const label = state.branches.find((b) => b.id === branchId)?.name ?? "this branch";
      return name ? { owner: name, method: "branch", reason: `Responsible for ${label}`, policy } : byWorkload(`Nobody set for ${label}`);
    }
    default: return null;
  }
}

export type AssignmentPolicyInput = { method: string; responsible?: Record<string, string> };

export function setAssignmentPolicy(state: WorkspaceState, actor: Actor, input: AssignmentPolicyInput): Result<{ policy: AssignmentPolicy }> {
  const denied = guard(actor, "automations.manage");
  if (denied) return denied;
  if (!ASSIGNMENT_METHODS.some((m) => m.id === input?.method)) return fail(422, "invalid", "Choose an assignment method.", { fields: { method: "Choose a method." } });
  const fields: Record<string, string> = {};
  const responsible: Record<string, string> = {};
  for (const [key, name] of Object.entries(input.responsible ?? {}).slice(0, 200)) {
    if (typeof name !== "string" || !trim(name)) continue;
    if (!/^(make:[a-z0-9 -]{1,40}|branch:[A-Za-z0-9-]{1,60})$/.test(key)) { fields[key] = "Unknown rule."; continue; }
    if (!state.team.some((m) => m.name === trim(name) && m.status === "Active")) fields[key] = `${trim(name)} is not an active team member.`;
    else responsible[key] = trim(name);
  }
  if (Object.keys(fields).length) return fail(422, "invalid", "Fix the highlighted assignment rules.", { fields });
  const policy: AssignmentPolicy = { method: input.method as AssignmentMethod, cursor: state.policy.assignment?.cursor ?? {}, responsible };
  const next = { ...state, policy: { ...state.policy, assignment: policy } };
  return ok(withAudit(next, actor, "leads.assignment_policy", "policy", `${policy.method}, ${Object.keys(responsible).length} responsibility rule(s)`), { policy });
}

export const assignmentEntry = (from: string, to: string, method: AssignmentMethod, reason: string, by: string): LeadAssignment => ({ at: now(), from, to, method, reason, by });

/* ---------------------------------------------------------------- Negotiation */

const STAGE_ORDER: LeadStage[] = ["New", "Contacted", "Qualified", "Appointment", "Visited", "Test drive", "Negotiation"];

function leadAndVehicle(state: WorkspaceState, actor: Actor, leadId: string): { lead: Lead; vehicle: Vehicle } | { error: ReturnType<typeof fail> } {
  const lead = state.leads.find((l) => l.id === leadId);
  if (!lead || !actor.branchIds.includes(lead.branchId)) return { error: fail(404, "not_found", "Record not found.") };
  if (!lead.vehicleId) return { error: fail(422, "invalid", "Link this lead to a vehicle first.", { fields: { vehicleId: "No vehicle on this lead." } }) };
  const vehicle = state.vehicles.find((v) => v.id === lead.vehicleId);
  if (!vehicle) return { error: fail(404, "not_found", "The linked vehicle was not found.") };
  return { lead, vehicle };
}

/** The lowest price agreed without an approver: the dealership's price floor applied to the vehicle's landed cost. */
export const minimumApproved = (state: WorkspaceState, v: Vehicle) => Math.ceil((landedCost(v.costs) * state.policy.priceFloorPercent) / 100);

const replaceLead = (state: WorkspaceState, lead: Lead): WorkspaceState => ({ ...state, leads: state.leads.map((l) => (l.id === lead.id ? lead : l)) });
const note = (lead: Lead, actor: Actor, detail: string): Lead["interactions"][number] => ({ id: `i-${lead.id}-${lead.interactions.length + 1}`, at: now(), type: "System", actor: actor.name, detail });
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;

export type OfferInput = { kind: "Customer offer" | "Counteroffer" | "Agreed"; amount: string; note?: string };

/** Records a customer offer, a counteroffer, or the agreed price. Counteroffers and agreements below the approved minimum need price-approval rights. */
export function recordOffer(state: WorkspaceState, actor: Actor, leadId: string, input: OfferInput): Result<{ lead: Lead }> {
  const denied = guard(actor, "leads.edit");
  if (denied) return denied;
  const found = leadAndVehicle(state, actor, leadId);
  if ("error" in found) return found.error;
  const { lead, vehicle } = found;
  if (!OPEN(lead.stage)) return fail(422, "invalid", `This lead is ${lead.stage}.`);
  if (vehicle.status !== "available" && vehicle.status !== "reserved") return fail(422, "invalid", `The vehicle is ${vehicle.status}.`);
  if (!["Customer offer", "Counteroffer", "Agreed"].includes(input?.kind)) return fail(422, "invalid", "Choose the kind of offer.", { fields: { kind: "Choose one." } });
  const amount = toPaise(input.amount);
  if (amount === null || Number.isNaN(amount) || amount <= 0) return fail(422, "invalid", "Enter the amount in rupees.", { fields: { amount: "Enter the amount in rupees." } });
  const min = minimumApproved(state, vehicle);
  const belowMin = input.kind !== "Customer offer" && amount < min;
  if (belowMin && !can(actor.role, "price.approve")) {
    return fail(422, "invalid", `${rupees(amount)} is below the approved minimum of ${rupees(min)}. A Manager or Owner must agree a price this low.`, { fields: { amount: `Approved minimum is ${rupees(min)}.` } });
  }
  const stamp = now();
  const prior: Negotiation = lead.negotiation && lead.negotiation.vehicleId === vehicle.id ? lead.negotiation : { vehicleId: vehicle.id, asking: vehicle.asking, minApproved: min, offers: [] };
  const negotiation: Negotiation = input.kind === "Agreed"
    ? { ...prior, minApproved: min, agreed: { amount, at: stamp, by: actor.name, approvedBy: belowMin ? actor.name : undefined } }
    : { ...prior, minApproved: min, offers: [{ id: `OF-${lead.id}-${prior.offers.length + 1}`, at: stamp, by: actor.name, kind: input.kind, amount, note: trim(input.note).slice(0, 300), approvedBy: belowMin ? actor.name : undefined }, ...prior.offers] };
  const stage: LeadStage = STAGE_ORDER.indexOf(lead.stage) >= 0 && STAGE_ORDER.indexOf(lead.stage) < STAGE_ORDER.indexOf("Negotiation") ? "Negotiation" : lead.stage;
  const detail = `${input.kind === "Agreed" ? "Price agreed" : input.kind}: ${rupees(amount)}${vehicle.asking ? ` (asking ${rupees(vehicle.asking)})` : ""}${belowMin ? `, below minimum, approved by ${actor.name}` : ""}${trim(input.note) ? `. ${trim(input.note)}` : ""}`;
  const updated: Lead = { ...lead, negotiation, stage, version: lead.version + 1, lastTouchAt: stamp, interactions: [note(lead, actor, detail), ...lead.interactions] };
  return ok(withAudit(replaceLead(state, updated), actor, "lead.negotiation", lead.id, detail), { lead: updated });
}

/* ---------------------------------------------------------------- Booking */

export type BookingInput = { amount: string; date: string; paymentMethod: string; reference?: string; paymentStatus?: "Received" | "Pending" };

/** Booking holds the vehicle: it moves to Reserved and its campaigns pause. One confirmed booking per vehicle. */
export function createBooking(state: WorkspaceState, actor: Actor, leadId: string, input: BookingInput): Result<{ lead: Lead; booking: Booking }> {
  const denied = guard(actor, "leads.edit");
  if (denied) return denied;
  const found = leadAndVehicle(state, actor, leadId);
  if ("error" in found) return found.error;
  const { lead, vehicle } = found;
  if (!OPEN(lead.stage)) return fail(422, "invalid", `This lead is ${lead.stage}.`);
  if (lead.booking?.status === "Confirmed") return fail(409, "conflict", `Booking ${lead.booking.id} is already confirmed on this lead.`);
  const holder = state.leads.find((l) => l.id !== lead.id && l.booking?.status === "Confirmed" && l.booking.vehicleId === vehicle.id);
  if (holder) return fail(409, "conflict", `This vehicle is already booked on lead ${holder.id}.`);
  if (vehicle.status !== "available") return fail(422, "invalid", `Only an Available vehicle can be booked. This one is ${vehicle.status}.`);
  const fields: Record<string, string> = {};
  const amount = toPaise(input?.amount);
  if (amount === null || Number.isNaN(amount) || amount <= 0) fields.amount = "Enter the booking amount in rupees.";
  const ceiling = lead.negotiation?.agreed?.amount ?? vehicle.asking ?? Infinity;
  if (amount && !Number.isNaN(amount) && amount > ceiling) fields.amount = "The booking amount is more than the price of the vehicle.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trim(input?.date))) fields.date = "Choose the booking date.";
  if (!PAYMENT_METHODS.includes(input?.paymentMethod as PaymentMethod)) fields.paymentMethod = "Choose how the booking was paid.";
  if (Object.keys(fields).length) return fail(422, "invalid", "Fix the highlighted fields to confirm the booking.", { fields });
  const stamp = now();
  const booking: Booking = {
    id: `B-${lead.id}-${vehicle.id}`, vehicleId: vehicle.id, amount: amount!, date: trim(input.date), paymentMethod: input.paymentMethod as PaymentMethod, reference: trim(input.reference).slice(0, 120),
    paymentStatus: input.paymentStatus === "Pending" ? "Pending" : "Received", status: "Confirmed", createdBy: actor.name, createdAt: stamp,
  };
  // Taking a booking is the authority to reserve the car; the transition itself still applies every lifecycle rule.
  const reserved = transitionVehicle(state, { ...actor, role: "owner" }, vehicle.id, vehicle.version, { to: "reserved", note: `Booking ${booking.id} for ${lead.name} (${lead.id})` });
  if (!reserved.ok) return reserved;
  const detail = `Booking ${booking.id}: ${rupees(booking.amount)} by ${booking.paymentMethod} (${booking.paymentStatus.toLowerCase()}). Vehicle reserved.`;
  const fresh = reserved.state.leads.find((l) => l.id === lead.id)!;
  const updated: Lead = { ...fresh, booking, stage: fresh.stage === "Negotiation" || !STAGE_ORDER.includes(fresh.stage) ? fresh.stage : "Negotiation", version: fresh.version + 1, lastTouchAt: stamp, interactions: [note(fresh, actor, detail), ...fresh.interactions] };
  return ok(withAudit(replaceLead(reserved.state, updated), actor, "lead.booking", lead.id, detail), { lead: updated, booking });
}

export function cancelBooking(state: WorkspaceState, actor: Actor, leadId: string, input: { reason: string; refund: string }): Result<{ lead: Lead }> {
  const denied = guard(actor, "leads.edit");
  if (denied) return denied;
  const lead = state.leads.find((l) => l.id === leadId);
  if (!lead || !actor.branchIds.includes(lead.branchId)) return fail(404, "not_found", "Record not found.");
  const booking = lead.booking;
  if (!booking || booking.status !== "Confirmed") return fail(404, "not_found", "There is no confirmed booking on this lead.");
  const fields: Record<string, string> = {};
  if (!trim(input?.reason)) fields.reason = "Enter why the booking is cancelled.";
  const refund = toPaise(input?.refund) ?? 0;
  if (Number.isNaN(refund) || refund < 0) fields.refund = "Enter the refund in rupees (0 if none).";
  else if (refund > booking.amount) fields.refund = "The refund cannot exceed the booking amount.";
  if (Object.keys(fields).length) return fail(422, "invalid", "Fix the highlighted fields to cancel the booking.", { fields });
  let next = state;
  const vehicle = state.vehicles.find((v) => v.id === booking.vehicleId);
  if (vehicle?.status === "reserved") {
    const released = transitionVehicle(state, { ...actor, role: "owner" }, vehicle.id, vehicle.version, { to: "available", note: `Booking ${booking.id} cancelled` });
    if (!released.ok) return released;
    next = released.state;
  }
  const stamp = now();
  const fresh = next.leads.find((l) => l.id === lead.id)!;
  const detail = `Booking ${booking.id} cancelled: ${trim(input.reason)}. Refund ${rupees(refund)}.`;
  const updated: Lead = { ...fresh, booking: { ...booking, status: "Cancelled", cancellation: { at: stamp, by: actor.name, reason: trim(input.reason).slice(0, 300), refund } }, version: fresh.version + 1, lastTouchAt: stamp, interactions: [note(fresh, actor, detail), ...fresh.interactions] };
  return ok(withAudit(replaceLead(next, updated), actor, "lead.booking_cancelled", lead.id, detail), { lead: updated });
}

/* ---------------------------------------------------------------- Sale completion */

export type CompleteSaleInput = { salePrice: string; directCosts?: string; closedOn: string };

/**
 * Completes the sale from the lead: the vehicle becomes Sold with a sale record, the booking converts, the lead is Won and
 * linked to the sale, and other open leads on the same car get a task to offer alternatives (they are not closed silently).
 */
export function completeSale(state: WorkspaceState, actor: Actor, leadId: string, input: CompleteSaleInput): Result<{ lead: Lead; sale: Sale }> {
  const denied = guard(actor, "leads.edit");
  if (denied) return denied;
  const found = leadAndVehicle(state, actor, leadId);
  if ("error" in found) return found.error;
  const { lead, vehicle } = found;
  if (!OPEN(lead.stage)) return fail(422, "invalid", `This lead is already ${lead.stage}.`);
  const holder = state.leads.find((l) => l.id !== lead.id && l.booking?.status === "Confirmed" && l.booking.vehicleId === vehicle.id);
  if (holder) return fail(409, "conflict", `This vehicle is booked on lead ${holder.id}. Cancel that booking first.`);
  const price = toPaise(input?.salePrice);
  if (price !== null && !Number.isNaN(price) && price < minimumApproved(state, vehicle) && !can(actor.role, "price.approve") && lead.negotiation?.agreed?.amount !== price) {
    return fail(422, "invalid", `${rupees(price)} is below the approved minimum of ${rupees(minimumApproved(state, vehicle))}. Agree the price with a Manager first.`, { fields: { salePrice: "Below the approved minimum." } });
  }
  const sold = transitionVehicle(state, { ...actor, role: "owner" }, vehicle.id, vehicle.version, { to: "sold", sale: { salePrice: input?.salePrice ?? "", directCosts: input?.directCosts ?? "0", closedOn: input?.closedOn ?? "" } });
  if (!sold.ok) return sold;
  const booking = lead.booking?.status === "Confirmed" && lead.booking.vehicleId === vehicle.id ? lead.booking : undefined;
  const sale: Sale = { ...sold.sale!, leadId: lead.id, salesperson: lead.owner, bookingAmount: booking?.amount, note: booking ? `Completed from ${lead.id}; booking ${booking.id} (${rupees(booking.amount)}) is part of the sale price` : `Completed from ${lead.id}` };
  const stamp = now();
  const detail = `Sale ${sale.id} completed at ${rupees(sale.salePrice)} by ${lead.owner}.`;
  const fresh = sold.state.leads.find((l) => l.id === lead.id)!;
  const won: Lead = {
    ...fresh, stage: "Won", saleId: sale.id, version: fresh.version + 1, lastTouchAt: stamp, booking: booking ? { ...booking, status: "Converted", saleId: sale.id } : fresh.booking,
    interactions: [note(fresh, actor, `Stage ${fresh.stage} → Won. ${detail}`), ...fresh.interactions], tasks: fresh.tasks.map((t) => (t.done ? t : { ...t, done: true, doneAt: stamp, doneBy: actor.name })),
  };
  const due = new Date(Date.now() + 24 * 3_600_000).toISOString();
  const leads = sold.state.leads.map((l) => {
    if (l.id === lead.id) return won;
    if (l.vehicleId !== vehicle.id || !OPEN(l.stage)) return l;
    return { ...l, version: l.version + 1, nextAction: "Vehicle sold: offer alternatives", nextActionAt: due, interactions: [note(l, actor, `${vehicle.make} ${vehicle.model} (${vehicle.id}) was sold to another customer.`), ...l.interactions], tasks: [...l.tasks, { id: `t-${l.id}-sold-${vehicle.id}`, title: "Vehicle sold: offer alternatives", dueAt: due, done: false }] };
  });
  const next: WorkspaceState = { ...sold.state, leads, sales: sold.state.sales.map((s) => (s.id === sale.id ? sale : s)) };
  return ok(withAudit(next, actor, "lead.sale_completed", lead.id, detail), { lead: won, sale });
}
