import { json, problem, readJson } from "@/lib/api";
import { can } from "@/lib/permissions";
import { aiConfig } from "@/lib/server/ai/config";
import { aiConfigured } from "@/lib/server/ai/status";
import { consumeStepUp, getPrincipal } from "@/lib/server/auth";
import { canManageChannels, readChannels, saveChannel } from "@/lib/server/channels";
import { sameOrigin } from "@/lib/server/csrf";
import { tenantTx } from "@/lib/server/db";
import { appOrigin } from "@/lib/server/google-oauth";
import { readInbox, setInbox } from "@/lib/server/lead-inbox";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const current = await getPrincipal();
  if (!current) return problem(401, "unauthenticated", "Sign in to continue.");
  if (!can(current.principal.role, "settings.view")) return problem(403, "forbidden", "Your role cannot view settings.");
  const { principal } = current;
  return json({
    channels: await tenantTx(principal.tenantId, (c) => readChannels(c, principal.tenantId)),
    aiReady: aiConfigured(), aiProvider: aiConfig().provider, metaReady: Boolean(process.env.META_APP_SECRET?.trim() && process.env.META_WEBHOOK_VERIFY_TOKEN?.trim()),
    webhookUrl: `${appOrigin(request)}/api/webhooks/meta`, canManage: canManageChannels(principal),
    // AI phone calls run on VandLabs' voice account; the dealership needs only its agent id once both secrets are deployed.
    voiceReady: Boolean(process.env.VOICE_TOOL_SECRET?.trim() && process.env.VOICE_WEBHOOK_SECRET?.trim()),
    voiceToolsUrl: `${appOrigin(request)}/api/voice/{agent_id}/tools/{tool}`, voiceWebhookUrl: `${appOrigin(request)}/api/webhooks/voice`,
    inbox: await readInbox(principal),
  });
}

/** Switch a channel on or off, or save WhatsApp / Instagram account details. Tokens need a recent password confirmation. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return problem(403, "forbidden", "Request origin is not allowed.");
  const current = await getPrincipal();
  if (!current) return problem(401, "unauthenticated", "Sign in to continue.");
  const body = await readJson<{ channel?: unknown; enabled?: unknown; externalId?: unknown; token?: unknown; displayName?: unknown; newAddress?: unknown }>(request, 8000);
  const channel = body?.channel;
  if (channel === "email") {
    const inbox = await setInbox(current.principal, body?.enabled === true, body?.newAddress === true);
    return inbox.ok ? json(inbox) : problem(403, "forbidden", inbox.message);
  }
  if (channel !== "website" && channel !== "whatsapp" && channel !== "instagram" && channel !== "phone") return problem(422, "invalid", "Choose a channel.");
  const token = typeof body?.token === "string" ? body.token.slice(0, 1000) : undefined;
  if (token && !(await consumeStepUp(current.principal.userId, "settings.messaging"))) return problem(403, "reauth_required", "Confirm it's you with Google before saving an access token.");
  const result = await saveChannel(current.principal, { channel, enabled: body?.enabled === true, externalId: typeof body?.externalId === "string" ? body.externalId.slice(0, 80) : undefined, token, displayName: typeof body?.displayName === "string" ? body.displayName.slice(0, 40) : undefined });
  return result.ok ? json(result) : problem(422, "invalid", result.message);
}
