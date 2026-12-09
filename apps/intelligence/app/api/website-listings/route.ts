import { json, problem, readJson } from "@/lib/api";
import { can } from "@/lib/permissions";
import { getPrincipal } from "@/lib/server/auth";
import { sameOrigin } from "@/lib/server/csrf";
import { markListingAdded } from "@/lib/server/knowledge";

export const dynamic = "force-dynamic";

/** Inventory editors record that a website listing was added to stock, so it leaves the review list. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return problem(403, "forbidden", "Request origin is not allowed.");
  const current = await getPrincipal();
  if (!current) return problem(401, "unauthenticated", "Sign in to continue.");
  if (!can(current.principal.role, "inventory.edit")) return problem(403, "forbidden", "You cannot change stock.");
  const body = await readJson<{ url?: unknown; stockId?: unknown }>(request, 4_000);
  const url = typeof body?.url === "string" ? body.url.slice(0, 2000) : "";
  const stockId = typeof body?.stockId === "string" ? body.stockId.slice(0, 40) : "";
  if (!url.startsWith("https://") || !stockId) return problem(422, "invalid", "Send the listing address and the stock number.");
  try {
    const done = await markListingAdded(current.principal.tenantId, url, stockId);
    return done ? json({ ok: true }) : problem(404, "not_found", "That listing is no longer waiting to be added.");
  } catch {
    return problem(500, "failed", "The listing could not be updated.");
  }
}
