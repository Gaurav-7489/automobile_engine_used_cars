import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, runFull } from "./harness";
import { provisionWorkspace } from "../../apps/intelligence/lib/server/provision";
import { issueInvite, redeemToken, resolvePrincipal, type Principal } from "../../apps/intelligence/lib/server/identity";
import { loadWorkspace } from "../../apps/intelligence/lib/server/workspace";
import { tenantTx } from "../../apps/intelligence/lib/server/db";
import { saveChannel } from "../../apps/intelligence/lib/server/channels";
import { contactKey, listConversations } from "../../apps/intelligence/lib/server/conversations";
import { handleCustomerMessage } from "../../apps/intelligence/lib/server/customer-ai";
import type { AssistantClient } from "../../apps/intelligence/lib/server/assistant";
import { addInvestment, listInvestors, saveInvestor, settleInvestment } from "../../apps/intelligence/lib/server/finance-records";
import { campaignAttribution, listCustomers } from "../../apps/intelligence/lib/server/read-queries";
import { campaignPerformance } from "../../apps/intelligence/lib/actions/campaigns";
import { investorSummary, recordedTotals } from "../../apps/intelligence/lib/finance-shared";

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const secs = () => Math.floor(Date.now() / 1000);

function scripted(replies: { stop_reason: string; content: unknown[] }[], sent: unknown[] = []): AssistantClient {
  return { beta: { messages: { stream(params) {
    sent.push(structuredClone(params));
    const reply = replies.shift() ?? { stop_reason: "end_turn", content: [{ type: "text", text: "OK." }] };
    return { on() { return this; }, async finalMessage() { return reply as never; } };
  } } } };
}

async function setup(name: string) {
  const h = await harness();
  const admin = await h.admin.connect();
  const p = await provisionWorkspace(admin, { organization: name, dealership: `${name} Motors`, locations: [{ name: "Main", city: "Kochi", state: "Kerala", phone: "+91 90000 00000" }], owner: { email: `o@${name}.example`, name: "Owner" } });
  const r = await redeemToken(p.ownerToken, "correct horse battery 7");
  const owner = (await resolvePrincipal((r as { userId: string }).userId, p.tenantId, secs()))!;
  const join = async (email: string, person: string, role: Principal["role"]): Promise<Principal> => {
    const inv = await issueInvite(owner, { email, name: person, role, locationIds: [p.locationIds[0]], dealershipIds: [p.dealershipId] });
    assert.ok(inv.ok, JSON.stringify(inv));
    const joined = await redeemToken((inv as { token: string }).token, `${person} long password 5`);
    return (await resolvePrincipal((joined as { userId: string }).userId, p.tenantId, secs()))!;
  };
  const addCar = async (registration: string, acquisition: string, asking = "1450000") => {
    const out = await runFull(owner, [{ name: "addVehicle", args: [{ make: "Hyundai", model: "Creta", variant: "SX", year: "2022", fuel: "Petrol", transmission: "Automatic", km: "28000", owners: "1", registration, acquiredOn: today(), branchId: p.locationIds[0], status: "available", asking, costs: { acquisition, transport: "10000", inspection: "2000", refurbishment: "0", fees: "3000" }, photos: "0" }] }]);
    assert.ok(out.ok, JSON.stringify(out));
    return out.state.vehicles.at(-1)!.id;
  };
  const lead = async (vehicleId: string, person: string, phone: string, extra: Record<string, unknown> = {}) => {
    const out = await runFull(owner, [{ name: "addLead", args: [{ name: person, contact: phone, source: "Walk-in", vehicleId, owner: "Owner", branchId: p.locationIds[0], consentEvidence: "Walk-in form", marketingConsent: false, ...extra }] }]);
    assert.ok(out.ok, JSON.stringify(out));
    return out.state.leads.find((l) => l.name === person)!.id;
  };
  const sell = async (leadId: string, price: string) => {
    const out = await runFull(owner, [{ name: "completeSale", args: [leadId, { salePrice: price, directCosts: "0", closedOn: today() }] }]);
    assert.ok(out.ok, JSON.stringify(out));
  };
  return { h, admin, p, owner, join, addCar, lead, sell };
}

test("Scenario C: the AI answers from live stock, captures the customer, hands over with the reason kept, and the lead is assigned", async () => {
  const { h, admin, p, owner, join } = await setup("prdc");
  try {
    await join("a@prdc.example", "Anil Sales", "sales");
    await join("b@prdc.example", "Bindu Sales", "sales");
    assert.ok((await runFull(owner, [{ name: "setAssignmentPolicy", args: [{ method: "round_robin" }] }])).ok);
    await admin.query("INSERT INTO vehicles(tenant_id,dealership_id,location_id,slug,stock_id,payload,publish_status,availability_status) VALUES($1,$2,$3,'v-7','V-7',$4,'published','available')",
      [p.tenantId, p.dealershipId, p.locationIds[0], JSON.stringify({ make: "Hyundai", model: "Creta", variant: "SX", year: 2021, price: 1450000, mileage: 32000, fuelType: "diesel", transmission: "manual", ownership: 1, media: [] })]);
    await saveChannel(owner, { channel: "website", enabled: true });
    const key = contactKey("website", "visitor-token-cccccccccccccccc");
    const sent: unknown[] = [];
    await handleCustomerMessage({ tenantId: p.tenantId, channel: "website", key, text: "Is the Creta V-7 still available? What's the price?", stock: "V-7", origin: "https://app.example" }, scripted([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "car_details", input: { reference: "V-7" } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Yes, the 2021 Creta SX is available at ₹14.5 lakh. Would you like to talk to our team about it?" }] },
    ], sent));
    // Steps 2 to 4: the answer came from the live record, not from memory.
    const toolResult = JSON.stringify(sent[1]);
    assert.match(toolResult, /\\"available\\":true/);
    assert.match(toolResult, /14\.5 lakh/);
    const out = await handleCustomerMessage({ tenantId: p.tenantId, channel: "website", key, text: "I want to negotiate the price. Riya, 9847011111", origin: "https://app.example" }, scripted([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t2", name: "hand_to_team", input: { name: "Riya", mobile: "9847011111", reason: "Wants to negotiate the price of V-7" } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Thanks Riya, our team will call you." }] },
    ]));
    assert.equal(out.conversation.status, "team", "step 8: transferred to an employee");
    const [conv] = await tenantTx(p.tenantId, (c) => listConversations(c, p.tenantId));
    assert.deepEqual(conv.messages.map((m) => m.from), ["customer", "ai", "customer", "system", "ai"], "step 9: the full history is kept, with the handoff in place");
    assert.equal(conv.messages[3].text, "Handed to the team: Wants to negotiate the price of V-7");
    const ws = await loadWorkspace(owner);
    const lead = ws.leads.find((l) => l.id === conv.leadId)!;
    assert.equal(lead.vehicleId, "V-7", "step 7: lead created on the car");
    assert.equal(lead.contactFull, "+91 98470 11111", "step 6: requirements captured");
    assert.equal(lead.owner, "Anil Sales", "the lead went to the next salesperson in the rota");
    assert.equal(lead.assignments?.[0].method, "round_robin");
  } finally { await h.close(); }
});

test("Scenario E: enquiries tagged with a campaign, reported spend and the sale combine into conversion performance", async () => {
  const { h, owner, p, addCar, lead, sell } = await setup("prde");
  try {
    const car = await addCar("KL 07 EE 1111", "1200000");
    const made = await runFull(owner, [{ name: "createCampaign", args: [car] }]);
    assert.ok(made.ok, JSON.stringify(made));
    const campaign = made.state.campaigns.at(-1)!;
    // A campaign that has not run cannot receive results.
    const early = await runFull(owner, [{ name: "recordCampaignResults", args: [campaign.id, { date: today(), spend: "1000", clicks: "10", leads: "1" }] }]);
    assert.equal(early.ok, false);
    // Mark it as having run (publication goes through the platform integration, which this harness does not reach).
    await tenantTx(p.tenantId, (c) => c.query("UPDATE intelligence_documents SET payload = jsonb_set(payload, '{status}', '\"Active\"') WHERE tenant_id = $1 AND collection = 'campaigns' AND payload->>'id' = $2", [p.tenantId, campaign.id]));
    const recorded = await runFull(owner, [{ name: "recordCampaignResults", args: [campaign.id, { date: today(), spend: "4000", clicks: "200", leads: "3", channel: "Meta" }] }]);
    assert.ok(recorded.ok, JSON.stringify(recorded));
    // Importing the same day again replaces rather than double counts.
    assert.ok((await runFull(owner, [{ name: "recordCampaignResults", args: [campaign.id, { date: today(), spend: "5000", clicks: "250", leads: "4", channel: "Meta" }] }])).ok);
    const won = await lead(car, "Asha", "98470 33333", { campaignId: campaign.id });
    await lead(car, "Babu", "98470 44444", { campaignId: campaign.id });
    await lead(car, "Walk-in only", "98470 55555");
    await sell(won, "1400000");
    const attribution = (await tenantTx(p.tenantId, (c) => campaignAttribution(c, p.tenantId, p.locationIds)))[campaign.id];
    assert.deepEqual(attribution, { enquiries: 2, qualified: 1, testDrives: 1, sales: 1, revenue: 1_400_000_00 });
    const saved = (await loadWorkspace(owner)).campaigns.find((c) => c.id === campaign.id)!;
    assert.equal(saved.metrics!.spend, 5_000_00, "spend is the latest report for that day, not the sum of both imports");
    const perf = campaignPerformance(saved, attribution);
    assert.equal(perf.costPerEnquiry, 2_500_00);
    assert.equal(perf.costPerSale, 5_000_00);
    assert.equal(perf.enquiryToSale, 50);
    assert.equal(perf.clickToEnquiry, 0.8);
  } finally { await h.close(); }
});

test("Scenario G: a vehicle investment is settled from its own agreed terms once the car sells", async () => {
  const { h, owner, join, addCar, lead, sell } = await setup("prdg");
  try {
    const sales = await join("s@prdg.example", "Sam Sales", "sales");
    const car = await addCar("KL 07 GG 1111", "1000000");
    const other = await addCar("KL 07 GG 2222", "500000", "650000");
    const a = await saveInvestor(owner, { name: "Kiran Investor", kind: "Investor" });
    const b = await saveInvestor(owner, { name: "Lena Lender", kind: "Lender" });
    assert.ok(a.ok && b.ok);
    const [ida, idb] = [(a as { id: string }).id, (b as { id: string }).id];
    assert.equal((await addInvestment(sales, ida, { vehicleId: car, amount: "500000", on: today(), arrangement: "Profit share", sharePercent: 40 })).ok, false, "only owners and finance");
    const bad = await addInvestment(owner, ida, { vehicleId: car, amount: "500000", on: today(), arrangement: "Profit share", sharePercent: 0 });
    assert.equal(bad.ok, false);
    assert.ok("fields" in bad && bad.fields?.sharePercent);
    const ia = await addInvestment(owner, ida, { vehicleId: car, amount: "500000", on: today(), arrangement: "Profit share", sharePercent: 40, allocationPercent: "50" });
    const ib = await addInvestment(owner, idb, { vehicleId: car, amount: "300000", on: today(), arrangement: "Fixed return", fixedReturn: "15000" });
    const ic = await addInvestment(owner, ida, { vehicleId: other, amount: "100000", on: today(), arrangement: "Profit share", sharePercent: 25 });
    assert.ok(ia.ok && ib.ok && ic.ok);
    const investA = (ia as { id: string }).id;
    const early = await settleInvestment(owner, ida, investA, { paidOn: today(), method: "Bank transfer" });
    assert.equal(early.ok, false, "nothing to settle before the sale");
    // Step 3: an expense on the car is part of total investment. Step 4: the car is sold.
    assert.ok((await runFull(owner, [{ name: "recordVehicleExpense", args: [car, { amount: "35000", date: today(), category: "Painting", description: "Respray", vendor: "Body shop", paymentMethod: "UPI" }] }])).ok);
    await sell(await lead(car, "Buyer", "98470 66666"), "1200000");
    let list = (await listInvestors(owner))!;
    const kiran = list.find((i) => i.id === ida)!;
    const due = kiran.investments.find((i) => i.id === investA)!.due!;
    // Total investment 10,00,000 + 10,000 + 2,000 + 3,000 + 35,000 = 10,50,000. Gross profit 1,50,000. 40% = 60,000.
    assert.deepEqual([due.totalInvestment, due.grossProfit, due.capitalReturned, due.profitShare, due.total], [1_050_000_00, 150_000_00, 500_000_00, 60_000_00, 560_000_00]);
    assert.equal(kiran.investments.find((i) => i.vehicleId === other)!.due, null, "the unsold car's investment is not due");
    assert.equal(investorSummary(kiran.investments).pendingSettlements, 1);
    const paid = await settleInvestment(owner, ida, investA, { paidOn: today(), method: "Bank transfer", reference: "NEFT 77" });
    assert.ok(paid.ok, JSON.stringify(paid));
    const again = await settleInvestment(owner, ida, investA, { paidOn: today(), method: "Bank transfer" });
    assert.equal(again.ok, false, "an investment is settled once");
    const lena = await settleInvestment(owner, idb, (ib as { id: string }).id, { paidOn: today(), method: "Cheque" });
    assert.ok(lena.ok && lena.settlement.profitShare === 15_000_00 && lena.settlement.capitalReturned === 300_000_00, "a different investor gets their own agreed terms");
    list = (await listInvestors(owner))!;
    const statement = list.find((i) => i.id === ida)!;
    const sum = investorSummary(statement.investments);
    assert.deepEqual([sum.contributed, sum.allocated, sum.completed, sum.capitalReturned, sum.returnsDistributed, sum.pendingSettlements], [600_000_00, 100_000_00, 1, 500_000_00, 60_000_00, 0]);
    const totals = recordedTotals(statement);
    assert.deepEqual([totals.Contribution, totals.Repayment, totals.Payout], [600_000_00, 500_000_00, 60_000_00], "the transaction history carries the contribution, capital returned and profit paid");
  } finally { await h.close(); }
});

test("customer profiles group enquiries by phone, keep each enquiry, and do not expose the number in the profile id", async () => {
  const { h, p, addCar, lead } = await setup("prdcu");
  try {
    const car = await addCar("KL 07 CU 1111", "800000", "1000000");
    await lead(car, "Meera", "98470 77777");
    await lead("unspecified", "Meera K", "+91 98470 77777");
    await lead(car, "Someone else", "98470 88888");
    const page = await tenantTx(p.tenantId, (c) => listCustomers(c, p.tenantId, p.locationIds, { q: "", page: 1, size: 25 }));
    assert.equal(page.total, 2);
    const meera = page.customers.find((c) => c.name === "Meera K")!;
    assert.equal(meera.leads.length, 2, "two enquiries, one customer");
    assert.doesNotMatch(meera.id, /77777/);
    const found = await tenantTx(p.tenantId, (c) => listCustomers(c, p.tenantId, p.locationIds, { q: "8888", page: 1, size: 25 }));
    assert.deepEqual(found.customers.map((c) => c.name), ["Someone else"]);
  } finally { await h.close(); }
});
