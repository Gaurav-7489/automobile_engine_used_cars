import { createHmac, timingSafeEqual } from "node:crypto";
import { tenantForChannel } from "./channels";
import { appendMessages, cleanText, contactKey, openConversation, type Conversation, type ConvMessage } from "./conversations";
import { leadForConversation, runTool, validMobile, type Ctx } from "./customer-ai";
import { tenantTx } from "./db";
import type { Principal } from "./identity";
import { WEBSITE_ACTOR_ID } from "./website-enquiry";
import { enterLive, runCommandsIn } from "./workspace";

/**
 * AI phone calls (PRD 10). The voice agent itself (speech recognition, voice, turn-taking, Hindi and English, transfer to a
 * branch number) runs at the voice provider. This side gives it the dealership's live records through the same tools the chat
 * agent uses, and records every call: transcript, summary, duration and the lead it created or updated, with a follow-up task.
 *
 * Two endpoints, both checked before anything is read:
 *   - tool calls during the call: POST /api/voice/{agentId}/tools/{tool}, with the shared tool key in a header;
 *   - the call record after it ends: POST /api/webhooks/voice, signed by the provider (t=<unix>,v0=<hex HMAC-SHA256 of "t.body">).
 */

export const VOICE_TOOLS = ["find_cars", "car_details", "dealership_info", "search_dealership_info", "hand_to_team"] as const;
export type VoiceTool = (typeof VOICE_TOOLS)[number];

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** The tool key the voice agent sends with every tool call. Not configured: every call is refused. */
export function toolKeyValid(presented: string | null, configured = process.env.VOICE_TOOL_SECRET?.trim()): boolean {
  return Boolean(configured && configured.length >= 24 && presented && same(presented, configured));
}

/** The provider's signature on a finished-call delivery: fresh (30 minutes) and computed over the exact body. */
export function callSignatureValid(raw: string, header: string | null, secret = process.env.VOICE_WEBHOOK_SECRET?.trim(), nowSecs = Math.floor(Date.now() / 1000)): boolean {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || Math.abs(nowSecs - t) > 1800 || !parts.v0) return false;
  return same(parts.v0, createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex"));
}

export const voiceTenant = (agentId: string) => (/^[A-Za-z0-9_-]{6,80}$/.test(agentId) ? tenantForChannel("phone", agentId) : Promise.resolve(null));

const callerKey = (caller: string, fallback: string) => contactKey("phone", caller.replace(/\D/g, "").slice(-10) || fallback);

async function callConversation(tenantId: string, caller: string, fallbackKey: string, name?: string): Promise<Conversation> {
  const phone = validMobile(caller) ?? "";
  return tenantTx(tenantId, (c) => openConversation(c, tenantId, { channel: "phone", key: callerKey(caller, fallbackKey), ref: phone, name, phone }));
}

/** One tool call from the voice agent during a call. Answers come only from the dealership's live records. */
export async function runVoiceTool(tenantId: string, tool: VoiceTool, body: Record<string, unknown>, origin: string): Promise<unknown> {
  enterLive();
  const caller = cleanText(body.caller, 20);
  const callId = cleanText(body.call_id, 80) || "unknown-call";
  const conv = await callConversation(tenantId, caller, `call:${callId}`, cleanText(body.name, 80) || undefined);
  const ctx: Ctx = { tenantId, conv, origin, handedOver: false, leadId: conv.leadId };
  const input: Record<string, unknown> = { ...body };
  if (tool === "hand_to_team" && !cleanText(input.mobile, 20) && caller) input.mobile = caller;
  return runTool(ctx, tool, input);
}

export type CallRecord = {
  agentId: string; callId: string; caller: string; startedAt: string; durationSecs: number;
  transcript: { role: "agent" | "user"; text: string }[]; summary: string; name: string;
};

/** Reads a finished-call delivery (ElevenLabs post_call_transcription shape). Anything else is ignored. */
export function parseCallRecord(body: Record<string, unknown>): CallRecord | null {
  if (body.type !== "post_call_transcription") return null;
  const d = (body.data ?? {}) as Record<string, unknown>;
  const meta = (d.metadata ?? {}) as Record<string, unknown>;
  const phoneCall = (meta.phone_call ?? {}) as Record<string, unknown>;
  const vars = ((d.conversation_initiation_client_data as Record<string, unknown> | undefined)?.dynamic_variables ?? {}) as Record<string, unknown>;
  const analysis = (d.analysis ?? {}) as Record<string, unknown>;
  const collected = (analysis.data_collection_results ?? {}) as Record<string, { value?: unknown }>;
  const agentId = cleanText(d.agent_id, 80), callId = cleanText(d.conversation_id, 80);
  if (!agentId || !callId) return null;
  const transcript = (Array.isArray(d.transcript) ? d.transcript : []).map((t: Record<string, unknown>) => ({ role: t.role === "agent" ? "agent" as const : "user" as const, text: cleanText(t.message, 1000) })).filter((t) => t.text);
  const started = Number(meta.start_time_unix_secs);
  return {
    agentId, callId,
    caller: cleanText(phoneCall.external_number ?? vars.system__caller_id, 20),
    startedAt: Number.isFinite(started) && started > 0 ? new Date(started * 1000).toISOString() : new Date().toISOString(),
    durationSecs: Math.max(0, Math.round(Number(meta.call_duration_secs) || 0)),
    transcript: transcript.slice(-120),
    summary: cleanText(analysis.transcript_summary, 600),
    name: cleanText(collected.customer_name?.value, 80),
  };
}

const minutes = (s: number) => `${Math.floor(s / 60)} min ${s % 60} s`;

/**
 * Records a finished call: the transcript in the caller's conversation, a summary note, and the lead. A caller whose number is
 * known always ends up on a lead (PRD 10: every call has a lead or customer record when identifiable), with a follow-up task to
 * call them back. A redelivered call is recognised by its id and recorded once.
 */
export async function recordCall(tenantId: string, call: CallRecord): Promise<{ conversationId: string; leadId: string | null; duplicate: boolean }> {
  enterLive();
  const conv = await callConversation(tenantId, call.caller, `call:${call.callId}`, call.name || undefined);
  const marker = `call:${call.callId}`;
  return tenantTx(tenantId, async (c) => {
    const seen = (await c.query("SELECT 1 FROM intelligence_conversations WHERE tenant_id = $1 AND conversation_id = $2 AND messages @> $3::jsonb", [tenantId, conv.id, JSON.stringify([{ by: marker }])])).rows.length > 0;
    if (seen) return { conversationId: conv.id, leadId: conv.leadId, duplicate: true };
    const lines: Omit<ConvMessage, "id" | "at">[] = call.transcript.map((t) => ({ from: t.role === "agent" ? "ai" : "customer", text: t.text }));
    const note = `Call ${call.durationSecs ? `of ${minutes(call.durationSecs)} ` : ""}ended${call.summary ? `. Summary: ${call.summary}` : ""}`;
    lines.push({ from: "system", text: note, by: marker });
    await appendMessages(c, tenantId, conv.id, lines, { status: "team", unread: true });
    const phone = validMobile(call.caller) ?? "";
    let leadId = conv.leadId;
    const reason = call.summary || "Customer called the dealership";
    if (!leadId && phone) {
      leadId = await leadForConversation(c, tenantId, { ...conv, messages: [...conv.messages, ...lines.map((l, i) => ({ ...l, id: String(i), at: call.startedAt }))] }, {
        name: call.name || conv.contactName, phone, reason, firstTask: "Call back after the AI call",
        consent: `Customer called the dealership (${phone}) on ${call.startedAt.slice(0, 10)}; the AI assistant and call recording were announced at the start of the call (call ${call.callId})`,
      });
      if (leadId) await appendMessages(c, tenantId, conv.id, [], { leadId });
    } else if (leadId) {
      // A returning caller: the call is logged on their lead with a follow-up to call back.
      const branch = (await c.query("SELECT branch_id, dealership_id FROM intelligence_lead_index l JOIN locations x ON x.id = l.branch_id WHERE l.tenant_id = $1 AND l.lead_id = $2", [tenantId, leadId])).rows[0] as { branch_id?: string; dealership_id?: string } | undefined;
      if (branch?.branch_id) {
        const actor: Principal = { userId: WEBSITE_ACTOR_ID, tenantId, name: "AI phone assistant", email: "", role: "manager", dealershipIds: [String(branch.dealership_id)], locationIds: [String(branch.branch_id)] };
        const due = new Date(Date.now() + 60 * 60_000).toISOString();
        const out = await runCommandsIn(c, actor, [
          { name: "logOutcome", args: [leadId, { kind: "Call", outcome: "Connected", detail: `AI call, ${minutes(call.durationSecs)}. ${reason}`.slice(0, 600) }] },
          { name: "addFollowUp", args: [leadId, { title: "Call back after the AI call", dueAt: due }] },
        ], false);
        if (!out.ok) console.error(JSON.stringify({ event: "voice_call_log_failure", code: out.code, message: out.message }));
      }
    }
    return { conversationId: conv.id, leadId, duplicate: false };
  });
}
