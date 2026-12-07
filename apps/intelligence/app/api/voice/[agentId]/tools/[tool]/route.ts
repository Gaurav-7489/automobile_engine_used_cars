import { appOrigin } from "@/lib/server/google-oauth";
import { runVoiceTool, toolKeyValid, voiceTenant, VOICE_TOOLS, type VoiceTool } from "@/lib/server/voice";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/**
 * A tool call from a dealership's AI voice agent during a phone call (PRD 10). The agent sends the shared tool key; the
 * dealership is the one whose phone channel holds this agent id and is switched on. Answers come from live records only.
 */
export async function POST(request: Request, { params }: { params: Promise<{ agentId: string; tool: string }> }) {
  if (!toolKeyValid(request.headers.get("x-vandlabs-voice-key"))) return reply({ error: "unauthorized" }, 401);
  const { agentId, tool } = await params;
  if (!(VOICE_TOOLS as readonly string[]).includes(tool)) return reply({ error: "unknown tool" }, 404);
  const tenantId = await voiceTenant(agentId);
  if (!tenantId) return reply({ error: "This agent is not switched on for any dealership." }, 404);
  const raw = await request.text();
  if (raw.length > 8000) return reply({ error: "too large" }, 413);
  let body: Record<string, unknown> = {};
  try { body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}; } catch { return reply({ error: "invalid json" }, 400); }
  try {
    return reply(await runVoiceTool(tenantId, tool as VoiceTool, body, appOrigin(request)));
  } catch (error) {
    console.error(JSON.stringify({ event: "voice_tool_failure", tool, message: error instanceof Error ? error.message : "unknown" }));
    return reply({ ok: false, note: "Lookup failed. Offer to have the team call the customer back." });
  }
}
