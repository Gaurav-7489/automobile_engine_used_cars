import assert from "node:assert/strict";
import test from "node:test";
import {
  addLead, addVehicle, assignInspection, assignLead, cancelBooking, completeInspection, completeSale, createBooking, decideInspection, recordOffer, recordVehicleExpense,
  setAssignmentPolicy, transitionVehicle, voidVehicleExpense, type Actor, type InspectionResultInput,
} from "../../apps/intelligence/lib/actions";
import { executeCommands } from "../../apps/intelligence/lib/actions/registry";
import { INSPECTION_CATEGORIES } from "../../apps/intelligence/lib/domain";
import { landedCost } from "../../apps/intelligence/lib/finance";
import { capitalModel, overviewModel } from "../../apps/intelligence/lib/selectors";
import { buildSeed, type WorkspaceState } from "../../apps/intelligence/lib/state";
import { renderTemplate, TEMPLATES } from "../../apps/intelligence/lib/templates";
import { customerDirectory, vehicleHistory, vehicleStatement } from "../../apps/intelligence/lib/vehicle-profile";

/**
 * PRD v1.0 section 25 acceptance scenarios A, B, D (assignment part) and F, run against the same action layer the web app and
 * the server use. Each step asserts the record changes the PRD lists, not just that a call returned ok.
 */

const owner: Actor = { sub: "u-owner", name: "Arjun Rao", role: "owner", branchIds: ["koc", "tcr", "ccj"] };
const manager: Actor = { sub: "u-manager", name: "Manager 01", role: "manager", branchIds: ["koc", "tcr"] };
const ops: Actor = { sub: "u-inventory", name: "Ops 01", role: "inventory", branchIds: ["koc"] };
const sales: Actor = { sub: "u-sales", name: "Sales 01", role: "sales", branchIds: ["koc"] };
const sales2: Actor = { sub: "u-sales2", name: "Sales 02", role: "sales", branchIds: ["koc"] };
const viewer: Actor = { sub: "u-viewer", name: "Viewer 01", role: "viewer", branchIds: ["koc"] };

function must<T extends { ok: boolean }>(r: T, label = "action"): Extract<T, { ok: true }> {
  assert.ok(r.ok, `${label}: ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
}

const allGood = (overrides: Record<string, { condition: string; notes?: string }> = {}): InspectionResultInput["items"] =>
  INSPECTION_CATEGORIES.map((category) => ({ category, condition: "Good", notes: "", ...overrides[category] }));

test("Scenario A: register a vehicle, add expenses and an inspection, make it available, and see it in inventory and the dashboard", () => {
  let s = buildSeed();
  const before = overviewModel(s, ["koc"]).metrics;
  const added = must(addVehicle(s, ops, {
    make: "Hyundai", model: "Creta", variant: "SX(O)", year: "2022", fuel: "Petrol", transmission: "Automatic", km: "28000", owners: "1", registration: "KL 07 CD 4321",
    acquiredOn: "2026-10-15", branchId: "koc", status: "preparation", asking: "1450000", costs: { acquisition: "1200000", transport: "8000", inspection: "2000", refurbishment: "", fees: "3000" }, photos: "6",
  }), "addVehicle");
  s = added.state;
  const id = added.vehicle.id;
  const purchaseLanded = landedCost(added.vehicle.costs);

  // Preparation expenses: each one is itemised and lands in the cost ledger once.
  s = must(recordVehicleExpense(s, ops, id, { amount: "18500", date: "2026-10-16", category: "Painting", description: "Rear bumper respray", vendor: "Kochi Auto Body", paymentMethod: "UPI", receipt: "INV-881" })).state;
  s = must(recordVehicleExpense(s, ops, id, { amount: "3500", date: "2026-10-16", category: "Detailing", description: "Interior detailing", vendor: "Shine Co", paymentMethod: "Cash" })).state;
  const finance: Actor = { sub: "u-finance", name: "Finance 01", role: "finance", branchIds: ["koc", "tcr", "ccj"] };
  s = must(recordVehicleExpense(s, finance, id, { amount: "4200", date: "2026-10-17", category: "Documentation", description: "RC transfer fee", vendor: "RTO Ernakulam", paymentMethod: "Bank transfer" })).state;
  assert.ok(!recordVehicleExpense(s, viewer, id, { amount: "100", date: "2026-10-17", category: "Other", description: "x", vendor: "y", paymentMethod: "Cash" }).ok, "viewers cannot record expenses");
  const bad = recordVehicleExpense(s, ops, id, { amount: "-5", date: "soon", category: "Snacks", description: "", vendor: "", paymentMethod: "Barter" });
  assert.ok(!bad.ok && bad.fields && ["amount", "date", "category", "description", "paymentMethod"].every((k) => k in bad.fields!), "validation lists every bad field");
  let v = s.vehicles.find((x) => x.id === id)!;
  assert.equal(landedCost(v.costs), purchaseLanded + 18_500_00 + 3_500_00 + 4_200_00, "expenses add to landed cost exactly once");
  assert.equal(v.costs.refurbishment, 22_000_00);
  assert.equal(v.costs.fees, 3_000_00 + 4_200_00);
  // Voiding reverses exactly what was added.
  const detailing = v.expenses!.find((e) => e.category === "Detailing")!;
  s = must(voidVehicleExpense(s, ops, id, detailing.id, "Duplicate entry")).state;
  v = s.vehicles.find((x) => x.id === id)!;
  assert.equal(v.costs.refurbishment, 18_500_00);
  assert.ok(v.expenses!.find((e) => e.id === detailing.id)!.voided, "voided expense kept for history");
  s = must(recordVehicleExpense(s, ops, id, { amount: "3500", date: "2026-10-16", category: "Detailing", description: "Interior detailing", vendor: "Shine Co", paymentMethod: "Cash" })).state;

  // Inspection: assigned, completed by the inspector, approved by someone else. Available is blocked until then.
  const assigned = must(assignInspection(s, ops, id, "Ops 01"));
  s = assigned.state;
  const inspectionId = assigned.inspection.id;
  assert.ok(!assignInspection(s, ops, id, "Ops 01").ok, "only one open inspection at a time");
  assert.ok(!assignInspection(s, ops, id, "Nobody Here").ok, "inspector must be a team member at the branch");
  v = s.vehicles.find((x) => x.id === id)!;
  const blocked = transitionVehicle(s, owner, id, v.version, { to: "available" });
  assert.ok(!blocked.ok && /Inspection is still open/.test(blocked.fields?.inspection ?? ""), "available is blocked while the inspection is open");
  const incomplete = completeInspection(s, ops, id, inspectionId, { items: allGood({ Tyres: { condition: "Not checked" } }), repairs: [], overall: "Good" });
  assert.ok(!incomplete.ok && "items.Tyres" in (incomplete.fields ?? {}), "every category must be checked");
  const noNotes = completeInspection(s, ops, id, inspectionId, { items: allGood({ Brakes: { condition: "Needs repair" } }), repairs: [], overall: "Good" });
  assert.ok(!noNotes.ok && "items.Brakes" in (noNotes.fields ?? {}) && "repairs" in (noNotes.fields ?? {}), "repairs need a description and an estimate");
  s = must(completeInspection(s, ops, id, inspectionId, { items: allGood({ Brakes: { condition: "Needs repair", notes: "Front pads at 2 mm" }, Tyres: { condition: "Fair", notes: "60% tread" } }), repairs: [{ item: "Front brake pads", estimate: "4500" }], overall: "Good" }), "complete").state;
  assert.ok(!decideInspection(s, ops, id, inspectionId, true, "").ok, "inventory role cannot approve");
  assert.equal(decideInspection(s, { ...manager, name: "Ops 01" }, id, inspectionId, true, "").ok, false, "the inspector cannot approve their own inspection");
  s = must(decideInspection(s, manager, id, inspectionId, true, "Pads to be replaced before delivery"), "approve").state;
  v = s.vehicles.find((x) => x.id === id)!;
  assert.equal(v.inspections![0].status, "Approved");

  // Available, and visible in inventory and the dashboard.
  s = must(transitionVehicle(s, ops, id, v.version, { to: "available" }), "available").state;
  v = s.vehicles.find((x) => x.id === id)!;
  assert.equal(v.status, "available");
  assert.deepEqual(v.statusLog!.map((x) => `${x.from}>${x.to}`), ["preparation>available"]);
  const after = overviewModel(s, ["koc"]).metrics;
  assert.equal(after.available, before.available + 1, "dashboard available count includes the new vehicle");
  assert.equal(after.landedCapital, before.landedCapital + landedCost(v.costs), "dashboard capital includes its full investment");

  // Vehicle profile: the statement adds up and the history shows the whole lifecycle.
  const st = vehicleStatement(v, undefined);
  assert.equal(st.purchasePrice + st.acquisitionExpenses + st.repairExpenses + st.preparationExpenses + st.documentationExpenses, st.totalInvestment);
  assert.equal(st.repairExpenses, 18_500_00);
  assert.equal(st.documentationExpenses, 4_200_00);
  assert.equal(st.grossProfit, null, "no profit before a sale");
  const kinds = new Set(vehicleHistory(s, id).map((h) => h.kind));
  for (const k of ["Registered", "Expense", "Inspection", "Status"]) assert.ok(kinds.has(k as never), `history has ${k}`);
});

test("rejected inspections block availability until a new one is approved; sold vehicles take no expenses", () => {
  let s = buildSeed();
  const id = "V-1046"; // In preparation, Kochi
  s = must(assignInspection(s, ops, id, "Ops 01")).state;
  const insp = s.vehicles.find((v) => v.id === id)!.inspections![0].id;
  s = must(completeInspection(s, ops, id, insp, { items: allGood({ Engine: { condition: "Needs repair", notes: "Oil leak at head gasket" } }), repairs: [{ item: "Head gasket", estimate: "32000" }], overall: "Poor" })).state;
  assert.ok(!decideInspection(s, manager, id, insp, false, "").ok, "a rejection needs a reason");
  s = must(decideInspection(s, manager, id, insp, false, "Engine work too costly; send to auction")).state;
  const v = s.vehicles.find((x) => x.id === id)!;
  const blocked = transitionVehicle(s, owner, id, v.version, { to: "available" });
  assert.ok(!blocked.ok && /rejected/.test(blocked.fields?.inspection ?? ""));
  assert.ok(assignInspection(s, ops, id, "Ops 01").ok, "a new inspection can be assigned after a rejection");

  const sold = buildSeed().vehicles.find((x) => x.status === "sold" && x.branchId === "koc")!;
  const r = recordVehicleExpense(buildSeed(), owner, sold.id, { amount: "1000", date: "2026-10-16", category: "Repairs", description: "Late invoice", vendor: "X", paymentMethod: "Cash" });
  assert.ok(!r.ok && /profit is closed/.test(r.message), "closed sales are corrected in Money, not by changing the vehicle");
});

const enquiry = (name: string, contact: string, vehicleId = "V-1042") => ({ name, contact, source: "WhatsApp", vehicleId, owner: "Unassigned", branchId: "koc", consentEvidence: "WhatsApp opt-in", marketingConsent: false });

test("Scenario B / D: incoming enquiries are assigned automatically by the configured method, with a full assignment history", () => {
  let s = buildSeed();
  // Manual (default): an enquiry stays unassigned.
  const manual = must(addLead(s, owner, enquiry("Riya", "+91 98470 11111")));
  assert.equal(manual.lead.owner, "Unassigned");
  assert.equal(manual.lead.assignments, undefined);

  // Round-robin across the branch's salespeople, in turn, remembering the position.
  assert.ok(!setAssignmentPolicy(s, sales, { method: "round_robin" }).ok, "salespeople cannot change the rule");
  s = must(setAssignmentPolicy(s, manager, { method: "round_robin" })).state;
  const owners: string[] = [];
  for (const n of [1, 2, 3, 4]) {
    const r = must(addLead(s, owner, enquiry(`Customer ${n}`, `+91 98470 2000${n}`)));
    s = r.state;
    owners.push(r.lead.owner);
    assert.equal(r.lead.assignments![0].method, "round_robin");
    assert.match(r.lead.interactions[0].detail, /Assigned to/, "the assignment is visible on the lead");
  }
  assert.deepEqual(owners, ["Sales 01", "Sales 02", "Sales 03", "Sales 01"]);
  assert.ok(s.audit.some((a) => a.action === "lead.assigned"), "assignment is audited");

  // Workload: the salesperson with the fewest open leads in the branch.
  s = must(setAssignmentPolicy(s, manager, { method: "workload" })).state;
  const open = (name: string) => s.leads.filter((l) => l.owner === name && l.stage !== "Won" && l.stage !== "Lost").length;
  const lightest = ["Sales 01", "Sales 02", "Sales 03"].sort((a, b) => open(a) - open(b) || a.localeCompare(b))[0];
  const w = must(addLead(s, owner, enquiry("Workload", "+91 98470 30001")));
  assert.equal(w.lead.owner, lightest);
  // The live server passes whole-workspace counts when only some leads are loaded; they take precedence.
  const scoped = must(addLead({ ...s, leadLoad: { "Sales 01": 0, "Sales 02": 9, "Sales 03": 9 } }, owner, enquiry("Scoped", "+91 98470 30002")));
  assert.equal(scoped.lead.owner, "Sales 01");

  // Vehicle-based: the person responsible for the make, else workload.
  assert.ok(!setAssignmentPolicy(s, manager, { method: "vehicle", responsible: { "make:bmw": "Nobody" } }).ok, "responsible person must be an active member");
  s = must(setAssignmentPolicy(s, manager, { method: "vehicle", responsible: { "make:bmw": "Sales 03" } })).state;
  assert.equal(must(addLead(s, owner, enquiry("BMW fan", "+91 98470 40001", "V-1042"))).lead.owner, "Sales 03");
  const audi = must(addLead(s, owner, enquiry("Audi fan", "+91 98470 40002", "V-1044")));
  assert.match(audi.lead.assignments![0].reason, /Nobody set for Audi; fewest open leads/);

  // Manual reassignment keeps previous owner, new owner, date, reason and who did it; other branches' staff are refused.
  const lead = audi.state.leads.find((l) => l.id === audi.lead.id)!;
  const moved = must(assignLead(audi.state, manager, lead.id, "Sales 02", "Customer speaks Malayalam"));
  const entry = moved.lead.assignments![0];
  assert.deepEqual([entry.from, entry.to, entry.reason, entry.by, entry.method], [lead.owner, "Sales 02", "Customer speaks Malayalam", "Manager 01", "manual"]);
  assert.equal(moved.lead.assignments!.length, 2, "automatic and manual assignments both kept");
  assert.ok(!assignLead(moved.state, manager, lead.id, "Pending invitation").ok, "invited (inactive) staff cannot take leads");
  const tcrLead = moved.state.leads.find((l) => l.branchId === "tcr")!;
  assert.ok(!assignLead(moved.state, sales, tcrLead.id, "Sales 01").ok, "no cross-branch access");
});

test("Scenario F: negotiate, book, take payment, complete the sale; money is counted once and every connected record updates", () => {
  let s = buildSeed();
  const vehicleId = "V-1042"; // BMW 520d, Kochi, available
  const v0 = s.vehicles.find((v) => v.id === vehicleId)!;
  const leadId = "L-201"; // Sales 01, on V-1042
  const other = must(addLead(s, owner, { ...enquiry("Second buyer", "+91 98470 55555"), owner: "Sales 02" }));
  s = other.state;
  s = { ...s, campaigns: s.campaigns.map((c) => (c.id === "CMP-3001" ? { ...c, status: "Active" as const } : c)) };
  const campaigns = s.campaigns.filter((c) => c.vehicleId === vehicleId && c.status === "Active").map((c) => c.id);
  assert.equal(campaigns.length, 1, "an active campaign on the car");
  const capitalBefore = capitalModel(s, ["koc"]).realized;

  // Customer offer, then a counteroffer below the approved minimum (floor % of landed) needs a manager.
  const landed = landedCost(v0.costs);
  const floor = Math.ceil((landed * s.policy.priceFloorPercent) / 100);
  s = must(recordOffer(s, sales, leadId, { kind: "Customer offer", amount: "2500000", note: "Cash buyer" })).state;
  assert.equal(s.leads.find((l) => l.id === leadId)!.stage, "Negotiation", "an offer moves the lead to Negotiation");
  const low = recordOffer(s, sales, leadId, { kind: "Counteroffer", amount: String(Math.floor(floor / 100) - 1000) });
  assert.ok(!low.ok && /below the approved minimum/.test(low.message), "a salesperson cannot go below the minimum");
  s = must(recordOffer(s, sales, leadId, { kind: "Counteroffer", amount: "2800000" })).state;
  s = must(recordOffer(s, sales, leadId, { kind: "Agreed", amount: "2780000" })).state;
  const neg = s.leads.find((l) => l.id === leadId)!.negotiation!;
  assert.equal(neg.asking, v0.asking);
  assert.equal(neg.minApproved, floor);
  assert.deepEqual(neg.offers.map((o) => o.kind), ["Counteroffer", "Customer offer"]);
  assert.equal(neg.agreed!.amount, 2_780_000_00);

  // Booking: reserves the vehicle, pauses its campaigns, and blocks a second booking on the same car.
  assert.ok(!createBooking(s, sales, leadId, { amount: "3000000", date: "2026-10-19", paymentMethod: "UPI" }).ok, "booking cannot exceed the agreed price");
  const booked = must(createBooking(s, sales, leadId, { amount: "100000", date: "2026-10-19", paymentMethod: "UPI", reference: "UPI 4471" }), "booking");
  s = booked.state;
  const v1 = s.vehicles.find((v) => v.id === vehicleId)!;
  assert.equal(v1.status, "reserved");
  assert.match(v1.statusLog![0].note ?? "", /Booking B-L-201-V-1042/);
  for (const c of campaigns) assert.equal(s.campaigns.find((x) => x.id === c)!.status, "Pausing", "marketing for a booked car pauses");
  const second = createBooking(s, sales2, other.lead.id, { amount: "50000", date: "2026-10-19", paymentMethod: "Cash" });
  assert.ok(!second.ok && second.status === 409, "one booking per vehicle");

  // Sale completion from the lead.
  const done = must(completeSale(s, sales, leadId, { salePrice: "2780000", directCosts: "15000", closedOn: "2026-10-20" }), "sale");
  s = done.state;
  const sale = done.sale;
  const v2 = s.vehicles.find((v) => v.id === vehicleId)!;
  const won = s.leads.find((l) => l.id === leadId)!;
  assert.equal(v2.status, "sold");
  assert.equal(won.stage, "Won");
  assert.equal(won.saleId, sale.id);
  assert.equal(won.booking!.status, "Converted");
  assert.equal(sale.salePrice, 2_780_000_00, "revenue is the final price");
  assert.equal(sale.bookingAmount, 1_00_000_00, "the booking is recorded on the sale for receipts");
  assert.equal(sale.salesperson, "Sales 01");
  assert.equal(sale.leadId, leadId);
  assert.ok(won.tasks.every((t) => t.done), "open tasks close with the sale");

  const capitalAfter = capitalModel(s, ["koc"]).realized;
  assert.equal(capitalAfter.count, capitalBefore.count + 1);
  assert.equal(capitalAfter.profit - capitalBefore.profit, sale.salePrice - landed - 15_000_00, "profit counts the sale once; the booking is not added again");
  const st = vehicleStatement(v2, sale);
  assert.equal(st.grossProfit, 2_780_000_00 - landed);

  // Other enquiries on the car are not lost silently: they get a task to offer alternatives.
  const otherAfter = s.leads.find((l) => l.id === other.lead.id)!;
  assert.equal(otherAfter.stage, "New");
  assert.ok(otherAfter.tasks.some((t) => t.title === "Vehicle sold: offer alternatives" && !t.done));
  assert.ok(!completeSale(s, sales, leadId, { salePrice: "2780000", closedOn: "2026-10-20" }).ok, "a sale cannot be completed twice");
  const history = vehicleHistory(s, vehicleId).map((h) => h.kind);
  for (const k of ["Negotiation", "Booking", "Sale", "Status"]) assert.ok(history.includes(k as never), `vehicle history has ${k}`);
});

test("cancelling a booking releases the vehicle and records the refund", () => {
  let s = buildSeed();
  s = must(createBooking(s, sales, "L-201", { amount: "50000", date: "2026-10-19", paymentMethod: "Cash" })).state;
  assert.ok(!cancelBooking(s, sales, "L-201", { reason: "Finance rejected", refund: "60000" }).ok, "refund cannot exceed the booking");
  s = must(cancelBooking(s, sales, "L-201", { reason: "Finance rejected", refund: "50000" })).state;
  const lead = s.leads.find((l) => l.id === "L-201")!;
  assert.equal(lead.booking!.status, "Cancelled");
  assert.equal(lead.booking!.cancellation!.refund, 50_000_00);
  assert.equal(s.vehicles.find((v) => v.id === "V-1042")!.status, "available");
  assert.ok(createBooking(s, sales2, "L-201", { amount: "50000", date: "2026-10-20", paymentMethod: "Cash" }).ok, "the car can be booked again");
});

test("the new operations run through the server command registry with the same permission checks", () => {
  const s = buildSeed();
  const r = executeCommands(s, sales, [
    { name: "recordOffer", args: ["L-201", { kind: "Customer offer", amount: "2600000" }] },
    { name: "createBooking", args: ["L-201", { amount: "25000", date: "2026-10-19", paymentMethod: "UPI" }] },
  ], false);
  assert.ok(r.ok, JSON.stringify(r));
  const denied = executeCommands(s, sales, [{ name: "decideInspection", args: ["V-1046", "IN-x", true, ""] }], false);
  assert.ok(!denied.ok && denied.status === 403);
});

test("templates are filled from real records and never sent with gaps", () => {
  const s: WorkspaceState = buildSeed();
  const lead = s.leads.find((l) => l.id === "L-201")!;
  const vehicle = s.vehicles.find((v) => v.id === lead.vehicleId)!;
  const branch = s.branches.find((b) => b.id === lead.branchId);
  const price = TEMPLATES.find((t) => t.key === "price")!;
  const out = renderTemplate(price.text, { lead, vehicle, dealer: s.tenant.displayName, branch });
  assert.deepEqual(out.missing, []);
  assert.match(out.text, /2,85,00,000|28,50,000/);
  assert.ok(out.text.includes(`${vehicle.year} ${vehicle.make} ${vehicle.model}`));
  const sold = renderTemplate(price.text, { lead, vehicle: { ...vehicle, status: "sold" }, dealer: s.tenant.displayName, branch });
  assert.deepEqual(sold.missing, ["price"], "no price is quoted for a sold car");
  const booking = renderTemplate(TEMPLATES.find((t) => t.key === "booking_confirmed")!.text, { lead, vehicle, dealer: "X", branch });
  assert.ok(booking.missing.includes("booking"), "booking confirmation needs a confirmed booking");
  assert.deepEqual(renderTemplate("Hi {nonsense}", { lead, vehicle, dealer: "X", branch }).missing, ["nonsense"]);
});

test("customer directory: one profile per phone number, enquiries kept separate", () => {
  let s = buildSeed();
  s = must(addLead(s, owner, { ...enquiry("Anu Thomas", "+91 98470 77777", "V-1042"), owner: "Sales 01" })).state;
  s = must(addLead(s, owner, { ...enquiry("Anu T", "98470 77777", "V-1044"), owner: "Sales 02" })).state;
  const customers = customerDirectory(s.leads);
  const anu = customers.filter((c) => c.leads.some((l) => l.vehicleId === "V-1044" && c.phone.endsWith("777")));
  assert.equal(anu.length, 1);
  assert.equal(anu[0].leads.length, 2, "two separate enquiries under one customer");
  assert.deepEqual(anu[0].leads.map((l) => l.vehicleId).sort(), ["V-1042", "V-1044"]);
  assert.equal(customers.length, new Set(customers.map((c) => c.id)).size);
});

test("PRD 14.3: settlement follows each investment's own terms, including a loss the investor agreed to share", async () => {
  const { settlementFor } = await import("../../apps/intelligence/lib/finance-shared");
  const sale = { saleId: "S-1", salePrice: 9_00_000_00, totalInvestment: 10_00_000_00 };
  const base = { amount: 4_00_000_00, sharePercent: 50, fixedReturn: 0 };
  const shielded = settlementFor({ ...base, arrangement: "Profit share", bearsLoss: false }, sale);
  assert.deepEqual([shielded.grossProfit, shielded.capitalReturned, shielded.profitShare], [-1_00_000_00, 4_00_000_00, 0], "without loss sharing, the capital comes back whole");
  const shared = settlementFor({ ...base, arrangement: "Profit share", bearsLoss: true }, sale);
  assert.deepEqual([shared.capitalReturned, shared.profitShare, shared.total], [3_50_000_00, 0, 3_50_000_00], "half the loss reduces the capital returned");
  const wiped = settlementFor({ ...base, amount: 10_000_00, arrangement: "Profit share", bearsLoss: true }, sale);
  assert.equal(wiped.total, 0, "an investor never owes more than they put in");
  assert.equal(settlementFor({ ...base, arrangement: "Capital only", bearsLoss: false }, { ...sale, salePrice: 12_00_000_00 }).total, 4_00_000_00);
});

test("Scenario E: campaign results are validated, need campaign.edit, replace the same day, and feed conversion with attributed enquiries", async () => {
  const { recordCampaignResults, attributionFrom, campaignPerformance } = await import("../../apps/intelligence/lib/actions");
  const s = buildSeed();
  const day = s.campaigns.find((c) => c.id === "CMP-3001")!.startDate;
  assert.equal(recordCampaignResults(s, sales, "CMP-3001", { date: day, spend: "100", clicks: "1", leads: "0" }).ok, false, "a salesperson cannot record ad results");
  const bad = recordCampaignResults(s, owner, "CMP-3001", { date: "2999-01-01", spend: "-1", clicks: "1.5", leads: "x" });
  assert.equal(bad.ok, false);
  assert.deepEqual(Object.keys(bad.ok ? {} : bad.fields ?? {}).sort(), ["clicks", "date", "leads", "spend"]);
  const first = recordCampaignResults(s, owner, "CMP-3001", { date: day, spend: "3000", clicks: "100", leads: "2", channel: "Meta" });
  assert.ok(first.ok);
  const second = recordCampaignResults(first.state, owner, "CMP-3001", { date: day, spend: "3500", clicks: "120", leads: "2", channel: "Meta" });
  assert.ok(second.ok);
  const c = second.campaign;
  assert.equal(c.metrics!.daily.filter((d) => d.date === day && (d as { channel?: string }).channel === "Meta").length, 1, "the same day and channel is replaced, not added");
  const a = attributionFrom(second.state, "CMP-3001");
  assert.ok(a.enquiries >= 1, "the seed enquiry from the Meta campaign is attributed");
  const perf = campaignPerformance(c, a);
  assert.equal(perf.costPerEnquiry, Math.round(c.metrics!.spend / a.enquiries));
  assert.ok(second.state.audit.some((e) => e.action === "campaign.results_recorded"));
});
