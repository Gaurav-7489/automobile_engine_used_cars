import { callSignatureValid, parseCallRecord, recordCall, voiceTenant } from "@/lib/server/voice";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The voice provider's record of a finished call: transcript, summary, duration and caller. Signed with the webhook secret;
 * anything unsigned, stale or for an agent no dealership has switched on is refused or ignored.
 */
export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > 1_000_000) return new Response("Too large", { status: 413 });
  if (!callSignatureValid(raw, request.headers.get("elevenlabs-signature") ?? request.headers.get("x-voice-signature"))) return new Response("Forbidden", { status: 403 });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return new Response("Bad request", { status: 400 }); }
  const call = parseCallRecord(body);
  if (!call) return new Response("Ignored", { status: 200 });
  const tenantId = await voiceTenant(call.agentId);
  if (!tenantId) return new Response("Ignored", { status: 200 });
  try {
    const out = await recordCall(tenantId, call);
    return new Response(JSON.stringify({ ok: true, duplicate: out.duplicate }), { status: 200, headers: { "content-type": "application/json" } });
  } catch (error) {
    console.error(JSON.stringify({ event: "voice_call_record_failure", message: error instanceof Error ? error.message : "unknown" }));
    return new Response("Error", { status: 500 }); // the provider retries
  }
}
