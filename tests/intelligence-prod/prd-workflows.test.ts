import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, runFull } from "./harness";
import { provisionWorkspace } from "../../apps/intelligence/lib/server/provision";
import { issueInvite, redeemToken, resolvePrincipal, type Principal } from "../../apps/intelligence/lib/server/identity";
import { loadWorkspace } from "../../apps/intelligence/lib/server/workspace";
import { tenantTx } from "../../apps/intelligence/lib/server/db";
import { submitWebsiteEnquiry, validateEnquiry } from "../../apps/intelligence/lib/server/website-enquiry";
import { INSPECTION_CATEGORIES } from "../../apps/intelligence/lib/domain";

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/**
 * PRD v1.0 scenarios A, B and F on a real PostgreSQL with the production migrations, row-level security and the runtime role:
 * inspection, itemised expenses, automatic assignment of a website enquiry, booking and sale completion all persist, survive a
 * fresh read, reach the shared tables, and stay inside one dealership.
 */
test("PRD scenarios A, B and F persist end to end on the live workspace", async () => {
  const h = await harness();
  try {
    const admin = await h.admin.connect();
    const mk = async (name: string) => {
      const p = await provisionWorkspace(admin, { organization: name, dealership: `${name} Motors`, locations: [{ name: "Main", city: "Kochi", state: "Kerala", phone: "1" }], owner: { email: `o@${name}.example`, name: "Owner" } });
      const r = await redeemToken(p.ownerToken, "correct horse battery 7");
      assert.ok(r.ok);
      return { p, owner: (await resolvePrincipal((r as { userId: string }).userId, p.tenantId, Math.floor(Date.now() / 1000)))! };
    };
    const a = await mk("prdalpha");
    const b = await mk("prdbeta");
    const branch = a.p.locationIds[0];
    const join = async (email: string, name: string, role: "sales" | "manager"): Promise<Principal> => {
      const inv = await issueInvite(a.owner, { email, name, role, locationIds: [branch], dealershipIds: [a.p.dealershipId] });
      assert.ok(inv.ok, JSON.stringify(inv));
      const joined = await redeemToken((inv as { token: string }).token, `${name} long password 5`);
      assert.ok(joined.ok);
      return (await resolvePrincipal((joined as { userId: string }).userId, a.p.tenantId, Math.floor(Date.now() / 1000)))!;
    };
    const manager = await join("mgr@prdalpha.example", "Meera Manager", "manager");
    const salesA = await join("a@prdalpha.example", "Anil Sales", "sales");
    await join("b@prdalpha.example", "Bindu Sales", "sales");

    // Scenario A: register, expense, inspection, approval, available.
    const add = await runFull(a.owner, [{ name: "addVehicle", args: [{ make: "Hyundai", model: "Creta", variant: "SX", year: "2022", fuel: "Petrol", transmission: "Automatic", km: "28000", owners: "1", registration: "KL 07 CD 4321", acquiredOn: today(), branchId: branch, status: "preparation", asking: "1450000", costs: { acquisition: "1200000", transport: "8000", inspection: "0", refurbishment: "0", fees: "0" }, photos: "0" }] }]);
    assert.ok(add.ok, JSON.stringify(add));
    const id = "V-1001";
    assert.ok((await runFull(a.owner, [{ name: "recordVehicleExpense", args: [id, { amount: "18500", date: today(), category: "Painting", description: "Bumper respray", vendor: "Kochi Auto Body", paymentMethod: "UPI" }] }])).ok);
    assert.ok((await runFull(a.owner, [{ name: "assignInspection", args: [id, "Owner"] }])).ok);
    let v = (await loadWorkspace(a.owner)).vehicles.find((x) => x.id === id)!;
    const blocked = await runFull(a.owner, [{ name: "transitionVehicle", args: [id, v.version, { to: "available" }] }]);
    assert.equal(blocked.ok, false, "open inspection blocks availability");
    const inspectionId = v.inspections![0].id;
    const done = await runFull(a.owner, [{ name: "completeInspection", args: [id, inspectionId, { items: INSPECTION_CATEGORIES.map((category) => ({ category, condition: "Good" })), repairs: [], overall: "Good" }] }]);
    assert.ok(done.ok, JSON.stringify(done));
    assert.equal((await runFull(a.owner, [{ name: "decideInspection", args: [id, inspectionId, true, ""] }])).ok, false, "the inspector cannot approve their own inspection");
    assert.equal((await runFull(salesA, [{ name: "decideInspection", args: [id, inspectionId, true, ""] }])).ok, false, "a salesperson cannot approve");
    assert.ok((await runFull(manager, [{ name: "decideInspection", args: [id, inspectionId, true, "OK"] }])).ok);
    v = (await loadWorkspace(a.owner)).vehicles.find((x) => x.id === id)!;
    const avail = await runFull(a.owner, [{ name: "transitionVehicle", args: [id, v.version, { to: "available" }] }]);
    assert.ok(avail.ok, JSON.stringify(avail));
    v = (await loadWorkspace(a.owner)).vehicles.find((x) => x.id === id)!;
    assert.equal(v.status, "available");
    assert.equal(v.inspections![0].status, "Approved", "inspection survives a fresh read");
    assert.equal(v.expenses![0].amount, 18_500_00, "itemised expense survives a fresh read");
    assert.equal(v.costs.refurbishment, 18_500_00);
    const sharedCost = await tenantTx(a.p.tenantId, async (c) => (await c.query("SELECT payload->>'reconditioningCost' AS r FROM stock_costs")).rows[0].r);
    assert.equal(Number(sharedCost), 18500, "the shared cost table carries the expense");

    // Scenario B: a website enquiry is assigned automatically (round-robin) and the rota position persists.
    assert.equal((await runFull(salesA, [{ name: "setAssignmentPolicy", args: [{ method: "round_robin" }] }])).ok, false);
    assert.ok((await runFull(manager, [{ name: "setAssignmentPolicy", args: [{ method: "round_robin" }] }])).ok);
    await admin.query("UPDATE vehicles SET publish_status = 'published' WHERE tenant_id = $1", [a.p.tenantId]);
    const first = await submitWebsiteEnquiry(a.p.tenantId, id, validateEnquiry({ name: "Riya Menon", phone: "98470 11111", consent: true, intent: "test-drive" }).input!);
    const second = await submitWebsiteEnquiry(a.p.tenantId, id, validateEnquiry({ name: "Joseph K", phone: "98470 22222", consent: true, intent: "call" }).input!);
    assert.ok(first.ok && second.ok);
    const ws = await loadWorkspace(a.owner);
    const riya = ws.leads.find((l) => l.name === "Riya Menon")!;
    const joseph = ws.leads.find((l) => l.name === "Joseph K")!;
    assert.deepEqual([riya.owner, joseph.owner], ["Anil Sales", "Bindu Sales"], "salespeople take enquiries in turn");
    assert.equal(riya.assignments![0].method, "round_robin");
    assert.equal(ws.policy.assignment!.cursor[branch], 0, "the rota wrapped back to the first salesperson");
    const sharedOwner = await tenantTx(a.p.tenantId, async (c) => (await c.query("SELECT payload->>'assignedTo' AS o FROM leads WHERE payload->>'name' = 'Riya Menon'")).rows[0].o);
    assert.equal(sharedOwner, "Anil Sales", "the shared lead record carries the assignee");

    // Scenario F: offer, booking, sale. The shared sales ledger receives the sale once, at the final price.
    assert.ok((await runFull(salesA, [{ name: "recordOffer", args: [riya.id, { kind: "Agreed", amount: "1420000" }] }])).ok);
    const book = await runFull(salesA, [{ name: "createBooking", args: [riya.id, { amount: "50000", date: today(), paymentMethod: "UPI", reference: "UPI 1" }] }]);
    assert.ok(book.ok, JSON.stringify(book));
    assert.equal(book.state.vehicles.find((x) => x.id === id)!.status, "reserved");
    const clash = await runFull(salesA, [{ name: "createBooking", args: [joseph.id, { amount: "10000", date: today(), paymentMethod: "Cash" }] }]);
    assert.equal(clash.ok, false, "a second booking on the same car is refused");
    const sale = await runFull(salesA, [{ name: "completeSale", args: [riya.id, { salePrice: "1420000", directCosts: "5000", closedOn: today() }] }]);
    assert.ok(sale.ok, JSON.stringify(sale));
    const after = await loadWorkspace(a.owner);
    const won = after.leads.find((l) => l.id === riya.id)!;
    assert.equal(won.stage, "Won");
    assert.equal(won.booking!.status, "Converted");
    assert.equal(after.vehicles.find((x) => x.id === id)!.status, "sold");
    assert.ok(after.leads.find((l) => l.id === joseph.id)!.tasks.some((t) => t.title === "Vehicle sold: offer alternatives"), "the other enquiry gets a follow-up");
    const shared = await tenantTx(a.p.tenantId, async (c) => ({ sales: (await c.query("SELECT amount::text AS amount FROM sales")).rows, stage: (await c.query("SELECT stage FROM leads WHERE payload->>'name' = 'Riya Menon'")).rows[0].stage }));
    assert.deepEqual(shared.sales, [{ amount: "1420000.00" }], "one ledger sale at the final price; the booking is not counted again");
    assert.equal(shared.stage, "won");

    // Tenant isolation: the other dealership sees none of it and cannot act on it.
    const probe = await runFull(b.owner, [{ name: "completeSale", args: [riya.id, { salePrice: "1", closedOn: today() }] }]);
    assert.equal(probe.ok, false);
    assert.equal((await loadWorkspace(b.owner)).leads.length, 0);
  } finally { await h.close(); }
});
