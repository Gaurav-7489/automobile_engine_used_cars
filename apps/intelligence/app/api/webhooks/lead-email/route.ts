import { createHash, timingSafeEqual } from "node:crypto";
import { readDelivery, receiveLeadEmail, tenantForAddress } from "@/lib/server/lead-inbox";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const digest = (s: string) => createHash("sha256").update(s).digest();

/** The secret as a bearer token, or as the password of HTTP basic auth (Postmark puts credentials in the webhook URL). */
function presentedSecret(header: string): string {
  const bearer = /^Bearer\s+(.+)$/i.exec(header);
  if (bearer) return bearer[1].trim();
  const basic = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header);
  if (!basic) return "";
  const decoded = Buffer.from(basic[1], "base64").toString("utf8");
  return decoded.slice(decoded.indexOf(":") + 1);
}

/**
 * Marketplace enquiry emails forwarded by the inbound-email service (PRD 7.2). The service authenticates with the shared secret
 * as a bearer token or basic-auth password; the recipient address names the dealership's inbox. Unknown addresses are accepted and dropped, so the
 * service does not retry them, and reveal nothing about which inboxes exist.
 */
export async function POST(request: Request) {
  const secret = process.env.INBOUND_EMAIL_SECRET?.trim();
  const presented = presentedSecret(request.headers.get("authorization") ?? "");
  if (!secret || secret.length < 24 || !timingSafeEqual(digest(presented), digest(secret))) return new Response("Forbidden", { status: 403 });
  const raw = await request.text();
  if (raw.length > 2_000_000) return new Response("Too large", { status: 413 });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return new Response("Bad request", { status: 400 }); }
  const email = readDelivery(body);
  if (!email) return new Response("Bad request", { status: 400 });
  const tenantId = await tenantForAddress(email.to);
  if (!tenantId) return new Response("OK", { status: 200 });
  try {
    const out = await receiveLeadEmail(tenantId, email);
    return new Response(JSON.stringify({ ok: true, outcome: out.outcome }), { status: 200, headers: { "content-type": "application/json" } });
  } catch (error) {
    console.error(JSON.stringify({ event: "lead_email_failure", message: error instanceof Error ? error.message : "unknown" }));
    return new Response("Error", { status: 500 });
  }
}
