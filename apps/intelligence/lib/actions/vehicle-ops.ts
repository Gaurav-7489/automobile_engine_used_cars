import { INSPECTION_CATEGORIES, PAYMENT_METHODS, VEHICLE_EXPENSE_CATEGORIES, type CostLedger, type Inspection, type InspectionCondition, type InspectionItem, type PaymentMethod, type Vehicle, type VehicleExpense, type VehicleExpenseCategory } from "../domain";
import { now } from "../clock";
import { can } from "../permissions";
import type { WorkspaceState } from "../state";
import { type Actor, type Result, fail, guard, ok, trim, withAudit } from "./common";

/**
 * Vehicle inspection (PRD section 5) and itemised vehicle expenses (PRD 4.3).
 *
 * Inspection workflow: assigned → completed by the inspector → approved or rejected by an Owner or Manager. A vehicle with an
 * inspection on record cannot be made Available until its latest inspection is approved (enforced in transitionVehicle).
 *
 * Every expense is also added to one line of the vehicle's cost ledger, so landed cost, capital, profit and the shared cost
 * table stay one consistent figure. Voiding an expense subtracts exactly what it added.
 */

export const toPaise = (text: string | number | undefined | null): number | null => {
  if (typeof text === "number") return Number.isFinite(text) && text >= 0 ? Math.round(text * 100) : NaN;
  const cleaned = String(text ?? "").replace(/[₹,\s]/g, "");
  if (cleaned === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN;
  return Math.round(Number(cleaned) * 100);
};

/** Which cost-ledger line each expense category adds to. */
export const EXPENSE_BUCKET: Record<VehicleExpenseCategory, keyof CostLedger> = {
  Repairs: "refurbishment", "Mechanical work": "refurbishment", Painting: "refurbishment", Servicing: "refurbishment", Cleaning: "refurbishment", Detailing: "refurbishment",
  Transportation: "transport", Documentation: "fees", Insurance: "fees", Other: "fees",
};

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00+05:30`).getTime());
const replaceVehicle = (state: WorkspaceState, v: Vehicle): WorkspaceState => ({ ...state, vehicles: state.vehicles.map((x) => (x.id === v.id ? v : x)) });

function findVehicle(state: WorkspaceState, actor: Actor, id: string): Vehicle | null {
  const v = state.vehicles.find((x) => x.id === id);
  return v && actor.branchIds.includes(v.branchId) ? v : null;
}

export type ExpenseInput = { amount: string; date: string; category: string; description: string; vendor: string; paymentMethod: string; receipt?: string };

export function recordVehicleExpense(state: WorkspaceState, actor: Actor, vehicleId: string, input: ExpenseInput): Result<{ vehicle: Vehicle; expense: VehicleExpense }> {
  if (!can(actor.role, "inventory.edit") && !can(actor.role, "finance.record")) return guard(actor, "inventory.edit")!;
  const v = findVehicle(state, actor, vehicleId);
  if (!v) return fail(404, "not_found", "Record not found.");
  if (v.status === "sold" || v.status === "archived") return fail(422, "invalid", `This vehicle is ${v.status}; its profit is closed. Propose a correction in Money instead.`);
  const fields: Record<string, string> = {};
  const amount = toPaise(input?.amount);
  if (amount === null || Number.isNaN(amount) || amount <= 0) fields.amount = "Enter the amount in rupees.";
  else if (amount > 100_00_000_00) fields.amount = "That amount is over ₹1 crore. Check it.";
  if (!isDate(trim(input?.date))) fields.date = "Choose the date of the expense.";
  if (!VEHICLE_EXPENSE_CATEGORIES.includes(input?.category as VehicleExpenseCategory)) fields.category = "Choose a category.";
  if (!trim(input?.description)) fields.description = "Describe the work or cost.";
  if (!PAYMENT_METHODS.includes(input?.paymentMethod as PaymentMethod)) fields.paymentMethod = "Choose how it was paid.";
  if (Object.keys(fields).length) return fail(422, "invalid", "Fix the highlighted fields to record this expense.", { fields });
  const stamp = now();
  const category = input.category as VehicleExpenseCategory;
  const bucket = EXPENSE_BUCKET[category];
  const expense: VehicleExpense = {
    id: `EX-${v.id}-${(v.expenses?.length ?? 0) + 1}`, amount: amount!, date: trim(input.date), category, description: trim(input.description).slice(0, 300), vendor: trim(input.vendor).slice(0, 120) || "Not recorded",
    paymentMethod: input.paymentMethod as PaymentMethod, receipt: trim(input.receipt).slice(0, 300) || undefined, recordedBy: actor.name, recordedAt: stamp, bucket,
  };
  const costs = { ...v.costs, [bucket]: v.costs[bucket] + expense.amount };
  const updated: Vehicle = { ...v, costs, costComplete: costs.acquisition > 0 && costs.refurbishment > 0, expenses: [expense, ...(v.expenses ?? [])], version: v.version + 1 };
  return ok(withAudit(replaceVehicle(state, updated), actor, "inventory.expense", v.id, `${category} ₹${(expense.amount / 100).toLocaleString("en-IN")} (${expense.id})`), { vehicle: updated, expense });
}

export function voidVehicleExpense(state: WorkspaceState, actor: Actor, vehicleId: string, expenseId: string, reason: string): Result<{ vehicle: Vehicle }> {
  if (!can(actor.role, "inventory.edit") && !can(actor.role, "finance.record")) return guard(actor, "inventory.edit")!;
  const v = findVehicle(state, actor, vehicleId);
  if (!v) return fail(404, "not_found", "Record not found.");
  if (v.status === "sold" || v.status === "archived") return fail(422, "invalid", `This vehicle is ${v.status}; its profit is closed. Propose a correction in Money instead.`);
  const expense = v.expenses?.find((e) => e.id === expenseId);
  if (!expense || expense.voided) return fail(404, "not_found", "Expense not found.");
  if (!trim(reason)) return fail(422, "invalid", "Enter why this expense is being removed.", { fields: { reason: "Enter a reason." } });
  const costs = { ...v.costs, [expense.bucket]: Math.max(0, v.costs[expense.bucket] - expense.amount) };
  const updated: Vehicle = {
    ...v, costs, costComplete: costs.acquisition > 0 && costs.refurbishment > 0, version: v.version + 1,
    expenses: (v.expenses ?? []).map((e) => (e.id === expenseId ? { ...e, voided: { at: now(), by: actor.name, reason: trim(reason).slice(0, 300) } } : e)),
  };
  return ok(withAudit(replaceVehicle(state, updated), actor, "inventory.expense_voided", v.id, `${expenseId}: ${trim(reason)}`), { vehicle: updated });
}

/* ---------------------------------------------------------------- Inspections */

export const CONDITIONS: InspectionCondition[] = ["Good", "Fair", "Needs repair", "Not checked"];
const blankItems = (): InspectionItem[] => INSPECTION_CATEGORIES.map((category) => ({ category, condition: "Not checked", notes: "", photos: [] }));

export function assignInspection(state: WorkspaceState, actor: Actor, vehicleId: string, inspector: string): Result<{ vehicle: Vehicle; inspection: Inspection }> {
  const denied = guard(actor, "inventory.edit");
  if (denied) return denied;
  const v = findVehicle(state, actor, vehicleId);
  if (!v) return fail(404, "not_found", "Record not found.");
  if (v.status === "sold" || v.status === "archived") return fail(422, "invalid", `A ${v.status} vehicle is not inspected.`);
  if (!trim(inspector)) return fail(422, "invalid", "Choose who will inspect this vehicle.", { fields: { inspector: "Choose an inspector." } });
  if (state.team.length && !state.team.some((m) => m.name === trim(inspector) && m.status === "Active" && m.branchIds.includes(v.branchId))) {
    return fail(422, "invalid", "Choose a team member who works at this vehicle's branch.", { fields: { inspector: "Not a member of this branch." } });
  }
  if (v.inspections?.[0]?.status === "Assigned") return fail(409, "conflict", `Inspection ${v.inspections[0].id} is already open for ${v.inspections[0].inspector}.`);
  const stamp = now();
  const inspection: Inspection = { id: `IN-${v.id}-${(v.inspections?.length ?? 0) + 1}`, status: "Assigned", inspector: trim(inspector), assignedBy: actor.name, assignedAt: stamp, items: blankItems(), repairs: [] };
  const updated: Vehicle = { ...v, inspections: [inspection, ...(v.inspections ?? [])], version: v.version + 1 };
  return ok(withAudit(replaceVehicle(state, updated), actor, "inspection.assigned", v.id, `${inspection.id} → ${inspection.inspector}`), { vehicle: updated, inspection });
}

export type InspectionResultInput = {
  items: { category: string; condition: string; notes?: string; photos?: string[] }[];
  repairs: { item: string; estimate: string }[];
  overall: string;
};

/** The inspector records every category. Anything marked Needs repair must say what is wrong. */
export function completeInspection(state: WorkspaceState, actor: Actor, vehicleId: string, inspectionId: string, input: InspectionResultInput): Result<{ vehicle: Vehicle; inspection: Inspection }> {
  const denied = guard(actor, "inventory.edit");
  if (denied) return denied;
  const v = findVehicle(state, actor, vehicleId);
  if (!v) return fail(404, "not_found", "Record not found.");
  const current = v.inspections?.find((i) => i.id === inspectionId);
  if (!current) return fail(404, "not_found", "Inspection not found.");
  if (current.status !== "Assigned") return fail(409, "conflict", `This inspection is already ${current.status.toLowerCase()}.`);
  const fields: Record<string, string> = {};
  const given = new Map((Array.isArray(input?.items) ? input.items : []).map((i) => [i?.category, i]));
  const items: InspectionItem[] = INSPECTION_CATEGORIES.map((category) => {
    const raw = given.get(category);
    const condition = CONDITIONS.includes(raw?.condition as InspectionCondition) ? (raw!.condition as InspectionCondition) : "Not checked";
    if (condition === "Not checked") fields[`items.${category}`] = `Record the ${category.toLowerCase()} condition.`;
    if (condition === "Needs repair" && !trim(raw?.notes)) fields[`items.${category}`] = `Say what needs repair in ${category.toLowerCase()}.`;
    const photos = (Array.isArray(raw?.photos) ? raw!.photos : []).filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 10);
    return { category, condition, notes: trim(raw?.notes).slice(0, 500), photos };
  });
  const repairs = (Array.isArray(input?.repairs) ? input.repairs : []).filter((r) => trim(r?.item)).slice(0, 30).map((r, i) => {
    const estimate = toPaise(r.estimate);
    if (estimate === null || Number.isNaN(estimate)) fields[`repairs.${i}`] = `Enter an estimate in rupees for "${trim(r.item)}".`;
    return { item: trim(r.item).slice(0, 200), estimate: estimate && !Number.isNaN(estimate) ? estimate : 0 };
  });
  if (items.some((i) => i.condition === "Needs repair") && repairs.length === 0) fields.repairs = "List the repairs needed and their estimated cost.";
  if (!["Excellent", "Good", "Fair", "Poor"].includes(input?.overall)) fields.overall = "Choose the overall condition.";
  if (Object.keys(fields).length) return fail(422, "invalid", "Complete every inspection item to submit.", { fields });
  const inspection: Inspection = { ...current, items, repairs, overall: input.overall as Inspection["overall"], status: "Completed", completedAt: now() };
  const updated: Vehicle = { ...v, inspections: v.inspections!.map((i) => (i.id === inspectionId ? inspection : i)), version: v.version + 1 };
  const issues = items.filter((i) => i.condition === "Needs repair").length;
  return ok(withAudit(replaceVehicle(state, updated), actor, "inspection.completed", v.id, `${inspectionId}: ${inspection.overall}, ${issues} issue(s), repairs est. ₹${(inspectionSummary(inspection).estimatedRepairs / 100).toLocaleString("en-IN")}`), { vehicle: updated, inspection });
}

/** Owner or Manager decision. With distinct approval on, the inspector cannot approve their own inspection. */
export function decideInspection(state: WorkspaceState, actor: Actor, vehicleId: string, inspectionId: string, approve: boolean, note: string): Result<{ vehicle: Vehicle; inspection: Inspection }> {
  const denied = guard(actor, "inspection.approve");
  if (denied) return denied;
  const v = findVehicle(state, actor, vehicleId);
  if (!v) return fail(404, "not_found", "Record not found.");
  const current = v.inspections?.find((i) => i.id === inspectionId);
  if (!current) return fail(404, "not_found", "Inspection not found.");
  if (current.status !== "Completed") return fail(409, "conflict", current.status === "Assigned" ? "The inspection has not been completed yet." : `This inspection is already ${current.status.toLowerCase()}.`);
  if (state.policy.distinctApprover && current.inspector === actor.name) return fail(403, "forbidden", "Someone other than the inspector must approve this inspection.");
  if (!approve && !trim(note)) return fail(422, "invalid", "Enter why the inspection is rejected.", { fields: { note: "Enter a reason." } });
  const inspection: Inspection = { ...current, status: approve ? "Approved" : "Rejected", decidedBy: actor.name, decidedAt: now(), decisionNote: trim(note).slice(0, 500) || undefined };
  const updated: Vehicle = { ...v, inspections: v.inspections!.map((i) => (i.id === inspectionId ? inspection : i)), version: v.version + 1 };
  return ok(withAudit(replaceVehicle(state, updated), actor, approve ? "inspection.approved" : "inspection.rejected", v.id, `${inspectionId}${trim(note) ? `: ${trim(note)}` : ""}`), { vehicle: updated, inspection });
}

/** PRD 5.2 inspection summary. */
export function inspectionSummary(i: Inspection) {
  const issues = i.items.filter((x) => x.condition === "Needs repair").map((x) => ({ category: x.category, notes: x.notes }));
  return { overall: i.overall ?? null, issues, repairs: i.repairs, estimatedRepairs: i.repairs.reduce((a, r) => a + r.estimate, 0), date: i.completedAt ?? null, inspector: i.inspector, approval: i.status };
}

/** Whether the inspection workflow lets this vehicle become Available. Vehicles never inspected are not blocked (imports, legacy stock). */
export function inspectionGate(v: Vehicle): string | null {
  const latest = v.inspections?.[0];
  if (!latest || latest.status === "Approved") return null;
  if (latest.status === "Rejected") return "The latest inspection was rejected. Assign a new inspection and have it approved first.";
  return latest.status === "Assigned" ? "Inspection is still open. Complete and approve it before making this vehicle available." : "Inspection is awaiting approval by an Owner or Manager.";
}
