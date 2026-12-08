import { createHash, randomBytes } from "node:crypto";
import { canManageChannels, tenantForChannel } from "./channels";
import { cleanText } from "./conversations";
import { queueLeadEmail } from "./lead-notifications";
import { tenantTx, type SqlClient } from "./db";
import type { Principal } from "./identity";
import { WEBSITE_ACTOR_ID } from "./website-enquiry";
import { writeAudit } from "./workspace-audit";
import { enterLive, runCommandsIn } from "./workspace";

/**
 * The lead inbox (PRD 7.2, 21): marketplaces such as OLX, CarDekho, CarWale and Quikr email each enquiry to the dealer. The
 * dealership points those emails at its private inbox address; each one becomes a lead with its source and, where the email
 * names it, the car. Nothing is scraped from the marketplaces. Every email received is logged with what was done with it, so
 * an email that could not be read is still there for the team.
 *
 * Mail reaches POST /api/webhooks/lead-email from the inbound-email service (generic JSON or Postmark's inbound JSON), with
 * the service's shared secret as a bearer token.
 */

export type InboundEmail = { messageId: string; to: string; from: string; subject: string; text: string };
export type ParsedLead = { source: string; name: string; phone: string; email: string; stockRef: string; registration: string; carText: string };
export type InboxEntry = { messageId: string; receivedAt: string; from: string; subject: string; source: string; outcome: "lead" | "unparsed" | "ignored"; leadId: string | null; detail: string; excerpt: string };

const MARKETPLACES: [RegExp, string][] = [[/\bolx\b|olx\.in/i, "OLX"], [/cardekho|gaadi\.com/i, "CarDekho"], [/carwale|cartrade/i, "CarWale"], [/quikr/i, "Quikr"]];
const PLATFORM_MAIL = /(olx|cardekho|gaadi|carwale|cartrade|quikr|noreply|no-reply|donotreply|mailer|notifications?)\b/i;

export const inboxDomain = () => process.env.INBOUND_EMAIL_DOMAIN?.trim().toLowerCase() || "";
export const inboxAddress = (token: string) => (inboxDomain() ? `${token}@${inboxDomain()}` : "");

/** Plain text from an HTML email body: tags out, entities decoded, whitespace tidied. */
export function htmlToText(html: string): string {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, "\"")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

/** Reads a marketplace enquiry email. Only what the email states is taken; anything not found is left empty. */
export function parseLeadEmail(email: Pick<InboundEmail, "from" | "subject" | "text">, ownPhones: string[] = []): ParsedLead {
  const all = `${email.subject}\n${email.text}`;
  const source = MARKETPLACES.find(([re]) => re.test(email.from) || re.test(email.subject))?.[1] ?? MARKETPLACES.find(([re]) => re.test(email.text))?.[1] ?? "Other marketplace";
  const own = new Set(ownPhones.map((p) => p.replace(/\D/g, "").slice(-10)));
  const phones = [...all.matchAll(/(?<![\d])(?:\+?91[\s-]?|0)?([6-9]\d{4})[\s-]?(\d{5})(?![\d])/g)].map((m) => `${m[1]}${m[2]}`).filter((p) => !own.has(p));
  const label = (names: string) => all.match(new RegExp(`(?:${names})\\s*[:\\-]\\s*([^\\n]{2,80})`, "i"))?.[1].trim() ?? "";
  const rawName = label("buyer'?s? name|customer'?s? name|lead name|user name|contact name|name");
  const name = /^[A-Za-z][A-Za-z .']{1,60}$/.test(rawName) && !/@|\d/.test(rawName) ? rawName.replace(/\s+/g, " ") : "";
  const emails = [...all.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => m[0].toLowerCase()).filter((e) => !PLATFORM_MAIL.test(e) && !(inboxDomain() && e.endsWith(`@${inboxDomain()}`)));
  const reg = all.match(/\b([A-Z]{2})[\s-]?(\d{1,2})[\s-]?([A-Z]{1,3})[\s-]?(\d{4})\b/);
  return {
    source, name, phone: phones[0] ? `+91 ${phones[0].slice(0, 5)} ${phones[0].slice(5)}` : "", email: emails[0] ?? "",
    stockRef: all.match(/\bV-\d{3,6}\b/i)?.[0].toUpperCase() ?? "",
    registration: reg ? `${reg[1]}${reg[2].padStart(2, "0")}${reg[3]}${reg[4]}` : "",
    carText: label("car|vehicle|model|ad title|listing|interested in").slice(0, 80) || email.subject.slice(0, 80),
  };
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

type Match = { stockId: string | null; branchId: string; dealershipId: string; how: string };

/** The car the email is about: stock number, then registration, then a single make-and-model match among cars on sale. */
async function matchVehicle(c: SqlClient, tenantId: string, p: ParsedLead, text: string): Promise<Match> {
  const rows = (await c.query(
    "SELECT v.stock_id, v.branch_id, l.dealership_id, v.make, v.model, v.data->>'registration' AS reg FROM intelligence_vehicle_index v JOIN locations l ON l.id = v.branch_id WHERE v.tenant_id = $1 AND v.status IN ('available', 'reserved', 'preparation')",
    [tenantId])).rows as Record<string, string>[];
  const pick = (r: Record<string, string>, how: string): Match => ({ stockId: r.stock_id, branchId: r.branch_id, dealershipId: r.dealership_id, how });
  const byStock = p.stockRef && rows.find((r) => r.stock_id.toUpperCase() === p.stockRef);
  if (byStock) return pick(byStock, `stock number ${p.stockRef}`);
  const byReg = p.registration && rows.find((r) => r.reg && norm(r.reg) === p.registration);
  if (byReg) return pick(byReg, `registration ${p.registration}`);
  const lower = ` ${text.toLowerCase()} `;
  const named = rows.filter((r) => lower.includes(` ${r.make.toLowerCase()} `) && lower.includes(` ${r.model.toLowerCase()}`));
  if (named.length === 1) return pick(named[0], `${named[0].make} ${named[0].model}, the only one on sale`);
  const first = (await c.query("SELECT id, dealership_id FROM locations WHERE tenant_id = $1 ORDER BY name, id LIMIT 1", [tenantId])).rows[0] as Record<string, string>;
  return { stockId: null, branchId: first.id, dealershipId: first.dealership_id, how: named.length > 1 ? `${named.length} cars match "${p.carText}"; left as unspecified` : "no car named in our stock" };
}

/** Records one inbound email and, when it carries a phone number or email address, creates the lead. Redeliveries are ignored. */
export async function receiveLeadEmail(tenantId: string, email: InboundEmail): Promise<{ outcome: InboxEntry["outcome"]; leadId: string | null; duplicate: boolean }> {
  enterLive();
  const messageId = (cleanText(email.messageId, 200) || createHash("sha256").update(`${email.from}\n${email.subject}\n${email.text}`).digest("hex")).slice(0, 200);
  const text = cleanText(email.text, 20_000);
  return tenantTx(tenantId, async (c) => {
    if ((await c.query("SELECT 1 FROM intelligence_inbound_emails WHERE tenant_id = $1 AND message_id = $2", [tenantId, messageId])).rows.length) return { outcome: "ignored" as const, leadId: null, duplicate: true };
    const ownPhones = ((await c.query("SELECT phone FROM locations WHERE tenant_id = $1", [tenantId])).rows as { phone: string }[]).map((r) => r.phone ?? "");
    const p = parseLeadEmail({ from: email.from, subject: email.subject, text }, ownPhones);
    const log = (outcome: InboxEntry["outcome"], leadId: string | null, detail: string) => c.query(
      "INSERT INTO intelligence_inbound_emails(tenant_id, message_id, from_address, subject, source, outcome, lead_id, detail, excerpt) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [tenantId, messageId, cleanText(email.from, 200), cleanText(email.subject, 300), p.source, outcome, leadId, detail.slice(0, 500), text.slice(0, 1200)]);
    if (!p.phone && !p.email) {
      await log("unparsed", null, "No customer phone number or email address found. Check the email and add the lead by hand.");
      return { outcome: "unparsed" as const, leadId: null, duplicate: false };
    }
    const match = await matchVehicle(c, tenantId, p, `${email.subject}\n${text}`);
    const actor: Principal = { userId: WEBSITE_ACTOR_ID, tenantId, name: `${p.source} (lead inbox)`, email: "", role: "manager", dealershipIds: [match.dealershipId], locationIds: [match.branchId] };
    const outcome = await runCommandsIn(c, actor, [{ name: "addLead", args: [{
      name: p.name || `${p.source} enquiry`, contact: p.phone, email: p.email || undefined, source: p.source, vehicleId: match.stockId ?? "unspecified", owner: "Unassigned", branchId: match.branchId,
      consentEvidence: `Enquiry submitted on ${p.source} and forwarded to the dealership by email on ${new Date().toISOString().slice(0, 10)} (message ${messageId.slice(0, 60)})`, marketingConsent: false,
      note: `${p.source} enquiry by email: "${cleanText(email.subject, 120)}". Car: ${match.stockId ?? "unspecified"} (${match.how}).`.slice(0, 600), firstTask: "First response to marketplace enquiry",
    }] }], false);
    if (!outcome.ok || !outcome.changes.leads[0]) {
      await log("unparsed", null, `The lead could not be created: ${outcome.ok ? "no lead returned" : outcome.message}`);
      return { outcome: "unparsed" as const, leadId: null, duplicate: false };
    }
    const leadId = outcome.changes.leads[0].id;
    await log("lead", leadId, `Lead ${leadId}${p.name ? ` for ${p.name}` : ""}; car ${match.stockId ?? "unspecified"} (${match.how}).`);
    await queueLeadEmail(c, tenantId, leadId);
    return { outcome: "lead" as const, leadId, duplicate: false };
  });
}

/** The dealership whose inbox an address belongs to: the local part (or the part after "+") is the inbox token. */
export async function tenantForAddress(to: string): Promise<string | null> {
  for (const address of to.toLowerCase().split(/[,;]/)) {
    const m = address.match(/([a-z0-9._+-]+)@([a-z0-9.-]+)/);
    if (!m || (inboxDomain() && m[2] !== inboxDomain())) continue;
    const token = m[1].includes("+") ? m[1].split("+").pop()! : m[1];
    if (/^[a-z0-9]{12,40}$/.test(token)) { const t = await tenantForChannel("email", token); if (t) return t; }
  }
  return null;
}

/** Reads a delivery from the inbound-email service: generic { to, from, subject, text, html, messageId } or Postmark's JSON. */
export function readDelivery(body: Record<string, unknown>): InboundEmail | null {
  const s = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : "");
  const to = s("to") || s("To") || s("OriginalRecipient");
  const from = s("from") || s("From");
  const html = s("html") || s("HtmlBody");
  const text = s("text") || s("TextBody") || (html ? htmlToText(html) : "");
  if (!to || !from) return null;
  return { messageId: s("messageId") || s("MessageID") || s("message_id"), to, from, subject: s("subject") || s("Subject"), text };
}

export type InboxState = { enabled: boolean; address: string; ready: boolean; recent: InboxEntry[] };

export async function readInbox(principal: Principal): Promise<InboxState> {
  return tenantTx(principal.tenantId, async (c) => {
    const row = (await c.query("SELECT enabled, external_id FROM intelligence_ai_channels WHERE tenant_id = $1 AND channel = 'email'", [principal.tenantId])).rows[0] as { enabled?: boolean; external_id?: string } | undefined;
    const recent = ((await c.query("SELECT * FROM intelligence_inbound_emails WHERE tenant_id = $1 ORDER BY received_at DESC LIMIT 30", [principal.tenantId])).rows as Record<string, unknown>[]).map((r): InboxEntry => ({
      messageId: String(r.message_id), receivedAt: new Date(String(r.received_at)).toISOString(), from: String(r.from_address), subject: String(r.subject), source: String(r.source),
      outcome: r.outcome as InboxEntry["outcome"], leadId: r.lead_id ? String(r.lead_id) : null, detail: String(r.detail), excerpt: String(r.excerpt),
    }));
    return { enabled: Boolean(row?.enabled), address: row?.external_id ? inboxAddress(row.external_id) : "", ready: Boolean(inboxDomain() && process.env.INBOUND_EMAIL_SECRET?.trim()), recent };
  });
}

/** Switches the inbox on (creating its private address the first time) or off. A new address can be issued if the old one leaked. */
export async function setInbox(principal: Principal, enabled: boolean, newAddress = false): Promise<{ ok: true; inbox: InboxState } | { ok: false; message: string }> {
  if (!canManageChannels(principal)) return { ok: false, message: "Only an owner or manager can change the lead inbox." };
  await tenantTx(principal.tenantId, async (c) => {
    const current = (await c.query("SELECT external_id FROM intelligence_ai_channels WHERE tenant_id = $1 AND channel = 'email'", [principal.tenantId])).rows[0] as { external_id?: string } | undefined;
    const token = !current?.external_id || newAddress ? randomBytes(10).toString("hex") : current.external_id;
    await c.query(
      `INSERT INTO intelligence_ai_channels(tenant_id, channel, enabled, external_id, display_name, updated_by, updated_at) VALUES($1,'email',$2,$3,'Lead inbox',$4,now())
       ON CONFLICT (tenant_id, channel) DO UPDATE SET enabled = EXCLUDED.enabled, external_id = EXCLUDED.external_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [principal.tenantId, enabled, token, principal.userId]);
    await writeAudit(c, principal.tenantId, principal.name, enabled ? "lead_inbox.on" : "lead_inbox.off", "email", newAddress ? "New address issued" : "");
  });
  return { ok: true, inbox: await readInbox(principal) };
}
