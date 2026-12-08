import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { harness, runFull } from "./harness";
import { provisionWorkspace } from "../../apps/intelligence/lib/server/provision";
import { issueInvite, redeemToken, resolvePrincipal, type Principal } from "../../apps/intelligence/lib/server/identity";
import { loadWorkspace } from "../../apps/intelligence/lib/server/workspace";
import { tenantTx } from "../../apps/intelligence/lib/server/db";
import { saveChannel } from "../../apps/intelligence/lib/server/channels";
import { listConversations } from "../../apps/intelligence/lib/server/conversations";
import { parseLeadEmail, readInbox, setInbox } from "../../apps/intelligence/lib/server/lead-inbox";
import { POST as voiceTool } from "../../apps/intelligence/app/api/voice/[agentId]/tools/[tool]/route";
import { POST as voiceWebhook } from "../../apps/intelligence/app/api/webhooks/voice/route";
import { POST as leadEmail } from "../../apps/intelligence/app/api/webhooks/lead-email/route";

const secs = () => Math.floor(Date.now() / 1000);
const TOOL_KEY = "tool-key-0123456789abcdefghij";
const HOOK_SECRET = "wsec_0123456789abcdefghijklmnop";
const MAIL_SECRET = "mail-secret-0123456789abcdefgh";
process.env.VOICE_TOOL_SECRET = TOOL_KEY;
process.env.VOICE_WEBHOOK_SECRET = HOOK_SECRET;
process.env.INBOUND_EMAIL_SECRET = MAIL_SECRET;
process.env.INBOUND_EMAIL_DOMAIN = "leads.example";
process.env.APP_ORIGIN = "https://app.example";

async function setup() {
  const h = await harness();
  const admin = await h.admin.connect();
  const mk = async (name: string, phone: string) => {
    const p = await provisionWorkspace(admin, { organization: name, dealership: `${name} Motors`, locations: [{ name: "Main", city: "Kochi", state: "Kerala", phone }], owner: { email: `o@${name}.example`, name: "Owner" } });
    const r = await redeemToken(p.ownerToken, "correct horse battery 7");
    return { p, owner: (await resolvePrincipal((r as { userId: string }).userId, p.tenantId, secs()))! };
  };
  const a = await mk("voicea", "+91 484 400 0000");
  const b = await mk("voiceb", "+91 484 500 0000");
  const join = async (email: string, person: string, role: Principal["role"]) => {
    const inv = await issueInvite(a.owner, { email, name: person, role, locationIds: [a.p.locationIds[0]], dealershipIds: [a.p.dealershipId] });
    const joined = await redeemToken((inv as { token: string }).token, `${person} long password 5`);
    return (await resolvePrincipal((joined as { userId: string }).userId, a.p.tenantId, secs()))!;
  };
  return { h, admin, a, b, join };
}

const sign = (raw: string, t = secs(), secret = HOOK_SECRET) => `t=${t},v0=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
const callPayload = (callId: string, caller: string, summary: string, agentId = "agent_kochi_01") => ({
  type: "post_call_transcription", event_timestamp: secs(),
  data: {
    agent_id: agentId, conversation_id: callId, status: "done",
    transcript: [
      { role: "agent", message: "Namaste, this is the AI assistant of voicea Motors. This call is recorded. How can I help?" },
      { role: "user", message: "Creta abhi available hai? Price kya hai?" },
      { role: "agent", message: "Haan, 2021 Creta SX available hai, ₹14.5 lakh." },
    ],
    metadata: { start_time_unix_secs: secs() - 200, call_duration_secs: 192, phone_call: { direction: "inbound", external_number: caller } },
    analysis: { transcript_summary: summary, data_collection_results: { customer_name: { value: "Ravi" } } },
  },
});

test("AI phone calls: tools answer from live stock, a handoff makes an assigned lead, and the call is logged once with a call-back task", async () => {
  const { h, admin, a, b, join } = await setup();
  try {
    await join("s1@voicea.example", "Anil Sales", "sales");
    await join("s2@voicea.example", "Bindu Sales", "sales");
    assert.ok((await runFull(a.owner, [{ name: "setAssignmentPolicy", args: [{ method: "round_robin" }] }])).ok);
    await admin.query("INSERT INTO vehicles(tenant_id,dealership_id,location_id,slug,stock_id,payload,publish_status,availability_status) VALUES($1,$2,$3,'v-7','V-7',$4,'published','available')",
      [a.p.tenantId, a.p.dealershipId, a.p.locationIds[0], JSON.stringify({ make: "Hyundai", model: "Creta", variant: "SX", year: 2021, price: 1450000, mileage: 32000, fuelType: "diesel", transmission: "manual", ownership: 1, media: [] })]);
    const tool = (name: string, body: unknown, key = TOOL_KEY, agent = "agent_kochi_01") => voiceTool(
      new Request(`https://app.example/api/voice/${agent}/tools/${name}`, { method: "POST", headers: { "x-vandlabs-voice-key": key, "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ agentId: agent, tool: name }) });

    assert.equal((await tool("car_details", { reference: "V-7" })).status, 404, "no dealership has switched this agent on yet");
    const sales = await join("s3@voicea.example", "Chitra Sales", "sales");
    assert.equal((await saveChannel(sales, { channel: "phone", enabled: true, externalId: "agent_kochi_01", displayName: "+91 484 400 0000" })).ok, false, "only owners and managers");
    assert.equal((await saveChannel(a.owner, { channel: "phone", enabled: true, externalId: "bad id!", displayName: "+91 484 400 0000" })).ok, false);
    assert.ok((await saveChannel(a.owner, { channel: "phone", enabled: true, externalId: "agent_kochi_01", displayName: "+91 484 400 0000" })).ok);

    assert.equal((await tool("car_details", { reference: "V-7" }, "wrong-key-0123456789abcdefghij")).status, 401);
    assert.equal((await tool("delete_everything", {})).status, 404);
    const details = await (await tool("car_details", { reference: "V-7", caller: "+919847012345", call_id: "call-1" })).json();
    assert.equal(details.available, true);
    assert.equal(details.price, "₹14.5 lakh", "the price comes from the live record");
    const handed = await (await tool("hand_to_team", { name: "Ravi", mobile: "", reason: "Wants to negotiate on the Creta", caller: "+919847012345", call_id: "call-1" })).json();
    assert.equal(handed.done, true, "the caller's number is used when the agent does not repeat it");

    // The finished call arrives signed; unsigned, stale or wrongly signed deliveries are refused.
    const raw = JSON.stringify(callPayload("call-1", "+919847012345", "Ravi asked about the Creta V-7 and wants a better price."));
    const deliver = (body: string, signature: string | null) => voiceWebhook(new Request("https://app.example/api/webhooks/voice", { method: "POST", headers: signature ? { "elevenlabs-signature": signature } : {}, body }));
    assert.equal((await deliver(raw, null)).status, 403);
    assert.equal((await deliver(raw, sign(raw, secs() - 7200))).status, 403, "stale");
    assert.equal((await deliver(raw, sign(raw, secs(), "wsec_wrong_secret_0123456789abc"))).status, 403);
    const first = await deliver(raw, sign(raw));
    assert.equal(first.status, 200);
    assert.equal((await first.json()).duplicate, false);
    assert.equal((await (await deliver(raw, sign(raw))).json()).duplicate, true, "a redelivered call is recorded once");

    let convs = await tenantTx(a.p.tenantId, (c) => listConversations(c, a.p.tenantId));
    const call = convs.find((x) => x.channel === "phone")!;
    assert.equal(call.status, "team");
    assert.equal(call.messages.filter((m) => m.from === "system" && m.text.startsWith("Call of 3 min 12 s ended")).length, 1);
    assert.ok(call.messages.some((m) => m.text === "Creta abhi available hai? Price kya hai?"), "the transcript is kept");
    let ws = await loadWorkspace(a.owner);
    const lead = ws.leads.find((l) => l.id === call.leadId)!;
    assert.equal(lead.source, "Phone");
    assert.equal(lead.owner, "Anil Sales", "the call's lead is assigned by the rota");
    assert.ok(lead.interactions.some((i) => i.type === "Call" && /AI call, 3 min 12 s/.test(i.detail)), "the call is logged on the lead");
    assert.ok(lead.tasks.some((t) => t.title === "Call back after the AI call" && !t.done), "with a call-back task");

    // A new caller who never asked for the team still becomes a lead: every identifiable call has a record (PRD 10).
    const raw2 = JSON.stringify(callPayload("call-2", "+919847099999", "Asked for diesel SUVs under 10 lakh."));
    assert.equal((await deliver(raw2, sign(raw2))).status, 200);
    ws = await loadWorkspace(a.owner);
    const fresh = ws.leads.find((l) => l.contactFull === "+91 98470 99999")!;
    assert.equal(fresh.name, "Ravi");
    assert.match(fresh.consent.evidence, /AI assistant and call recording were announced/);
    assert.ok(fresh.tasks.some((t) => t.title === "Call back after the AI call"));
    assert.equal(fresh.owner, "Bindu Sales");

    // A call for an agent no dealership has switched on is dropped; the other dealership sees nothing.
    const stray = JSON.stringify(callPayload("call-3", "+919847088888", "x", "agent_unknown_99"));
    assert.equal((await deliver(stray, sign(stray))).status, 200);
    assert.equal((await loadWorkspace(b.owner)).leads.length, 0);
    convs = await tenantTx(b.p.tenantId, (c) => listConversations(c, b.p.tenantId));
    assert.equal(convs.length, 0);
  } finally { await h.close(); }
});

test("lead inbox: marketplace emails become leads with source and car, unreadable ones are kept for review, nothing twice", async () => {
  const { h, a, b, join } = await setup();
  try {
    const add = await runFull(a.owner, [{ name: "addVehicle", args: [{ make: "Maruti", model: "Swift", variant: "VXi", year: "2020", fuel: "Petrol", transmission: "Manual", km: "41000", owners: "1", registration: "KL 07 CD 4321", acquiredOn: new Date().toISOString().slice(0, 10), branchId: a.p.locationIds[0], status: "available", asking: "560000", costs: { acquisition: "450000", transport: "5000", inspection: "1000", refurbishment: "10000", fees: "2000" }, photos: "0" }] }]);
    assert.ok(add.ok, JSON.stringify(add));
    const stock = add.state.vehicles.at(-1)!.id;
    const sales = await join("s@voicea.example", "Sam Sales", "sales");
    assert.equal((await setInbox(sales, true)).ok, false, "only owners and managers");
    const on = await setInbox(a.owner, true);
    assert.ok(on.ok);
    const address = on.inbox.address;
    assert.match(address, /^[a-f0-9]{20}@leads\.example$/);

    const send = (body: Record<string, unknown>, secret = MAIL_SECRET) => leadEmail(new Request("https://app.example/api/webhooks/lead-email", { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify(body) }));
    const olx = { messageId: "<m1@olx.in>", to: `Dealer <${address}>`, from: "OLX <noreply@olx.in>", subject: "New lead for your ad: Maruti Swift VXi 2020",
      text: "Hello voicea Motors,\nYou have a new buyer for your ad.\nBuyer name: Priya Nair\nPhone: +91 98470 12345\nCar: Maruti Swift VXi 2020 (KL-07-CD-4321)\nCall our dealer care on 98470 00000 for help.\nOur showroom: +91 484 400 0000" };
    assert.equal((await send(olx, "wrong-secret-0123456789abcdefg")).status, 403);
    const res = await send(olx);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).outcome, "lead");
    assert.equal((await (await send(olx)).json()).outcome, "ignored", "a redelivered email does not make a second lead");
    const basic = (password: string) => leadEmail(new Request("https://app.example/api/webhooks/lead-email", { method: "POST", headers: { authorization: `Basic ${Buffer.from(`postmark:${password}`).toString("base64")}`, "content-type": "application/json" }, body: JSON.stringify(olx) }));
    assert.equal((await basic("wrong-secret-0123456789abcdefg")).status, 403);
    assert.equal((await (await basic(MAIL_SECRET)).json()).outcome, "ignored", "basic auth with the secret as password is accepted (Postmark)");

    // Postmark's inbound JSON, HTML only, no phone or email: logged for review, no lead.
    await send({ MessageID: "pm-2", To: address, From: "leads@cardekho.com", Subject: "Enquiry on Hyundai i20", HtmlBody: "<p>A customer showed interest in <b>Hyundai i20</b>.</p><p>Login to see details.</p>" });
    // Sent to an address that is not an inbox: accepted and dropped.
    assert.equal((await send({ to: "nobody0000000000@leads.example", from: "x@olx.in", subject: "x", text: "Phone 9847011111" })).status, 200);

    const ws = await loadWorkspace(a.owner);
    const lead = ws.leads.find((l) => l.source === "OLX")!;
    assert.equal(lead.name, "Priya Nair");
    const queued = (await tenantTx(a.p.tenantId, (c) => c.query("SELECT lead_id FROM notification_outbox"))).rows;
    assert.equal(queued.length, 1, "a marketplace lead queues the same alert as any other lead");
    assert.equal(lead.contactFull, "+91 98470 12345", "the customer's number, not the marketplace helpline or the showroom");
    assert.equal(lead.vehicleId, stock, "matched by registration");
    assert.ok(lead.tasks.some((t) => t.title === "First response to marketplace enquiry"));
    assert.equal(ws.leads.length, 1);
    const inbox = await readInbox(a.owner);
    assert.deepEqual(inbox.recent.map((e) => [e.source, e.outcome]).sort(), [["CarDekho", "unparsed"], ["OLX", "lead"]]);
    assert.match(inbox.recent.find((e) => e.outcome === "unparsed")!.excerpt, /Hyundai i20/);
    assert.equal((await loadWorkspace(b.owner)).leads.length, 0, "nothing reaches another dealership");

    const renewed = await setInbox(a.owner, true, true);
    assert.ok(renewed.ok && renewed.inbox.address !== address, "a leaked address can be replaced");
    assert.equal((await (await send({ ...olx, messageId: "<m9@olx.in>" })).text()), "OK", "the old address stops working");
  } finally { await h.close(); }
});

test("lead email parsing reads only what the email states", () => {
  const p = parseLeadEmail({ from: "CarWale <alerts@carwale.com>", subject: "Lead: Honda City", text: "Customer Name : Arun K\nMobile: 09876543210\nEmail: arun.k@gmail.com\nInterested in: Honda City ZX\nStock V-1042" });
  assert.deepEqual(p, { source: "CarWale", name: "Arun K", phone: "+91 98765 43210", email: "arun.k@gmail.com", stockRef: "V-1042", registration: "", carText: "Honda City ZX" });
  const q = parseLeadEmail({ from: "someone@gmail.com", subject: "Fwd: car", text: "Quikr enquiry. Call me 9123456789" }, ["+91 91234 56789"]);
  assert.equal(q.source, "Quikr");
  assert.equal(q.phone, "", "the dealership's own number is never taken as the customer's");
});
