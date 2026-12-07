import { can } from "@/lib/permissions";
import { intParam, readRoute } from "@/lib/server/read-api";
import { listCustomers } from "@/lib/server/read-queries";

export const dynamic = "force-dynamic";

/** One page of customer profiles in the member's branches. Contact details stay masked for roles that may not contact customers. */
export async function GET(request: Request) {
  return readRoute(request, "leads.view", async ({ c, principal, role, branchIds, url }) => {
    const out = await listCustomers(c, principal.tenantId, branchIds, { q: (url.searchParams.get("q") ?? "").slice(0, 80), page: intParam(url, "page", 1, 1, 100_000), size: intParam(url, "size", 25, 1, 100) });
    return can(role, "leads.contact") ? out : { ...out, customers: out.customers.map((cu) => ({ ...cu, email: undefined })) };
  }, "leads");
}
