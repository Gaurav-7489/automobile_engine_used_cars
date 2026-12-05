import { resolvePrincipal } from "../../apps/intelligence/lib/server/identity";
import { tenantTx } from "../../apps/intelligence/lib/server/db";
import { runCommands } from "../../apps/intelligence/lib/server/workspace";
import { MANGALORE_TRIAL_STOCK } from "./stock/mangalore-trial";

/**
 * Loads the Mangalore partner dealer's trial stock into a workspace and publishes it to the website.
 *
 *   DATABASE_URL=<application role> node --import tsx scripts/intelligence/load-dealer-stock.ts \
 *     --tenant <tenant uuid> --owner <owner user uuid> --photo-origin https://vandlabs-automobile-intelligence.vercel.app
 *
 * Each car goes through the normal command pipeline (stock ID, audit trail, read model), then its listing details and the
 * dealer's photos are attached, it is made available and published to the owned website with the app's own commands. Cars already loaded (by `dealerRef`) are skipped.
 */
type Row = Record<string, unknown>;
const arg = (name: string) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] ?? "" : ""; };
const tenantId = arg("tenant");
const userId = arg("owner");
const origin = arg("photo-origin").replace(/\/$/, "");
if (!tenantId || !userId || !/^https:\/\//.test(origin)) throw new Error("Pass --tenant, --owner and an https --photo-origin.");

const owner = await resolvePrincipal(userId, tenantId, Math.floor(Date.now() / 1000));
if (!owner || owner.role !== "owner") throw new Error("That user is not the workspace owner.");
const branchId = owner.locationIds[0];
if (!branchId) throw new Error("The workspace has no branch.");

const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const present = await tenantTx(tenantId, async (c) => new Set((await c.query("SELECT payload->>'dealerRef' AS ref FROM vehicles WHERE tenant_id=$1 AND payload ? 'dealerRef'", [tenantId])).rows.map((r) => String((r as Row).ref))));

for (const car of MANGALORE_TRIAL_STOCK) {
  if (present.has(car.ref)) { console.log(`Already loaded ${car.ref}`); continue; }
  const added = await runCommands(owner, [{ name: "addVehicle", args: [{
    make: car.make, model: car.model, variant: car.variant, year: String(car.year), fuel: car.fuel, transmission: car.transmission, km: String(car.km), owners: String(car.owners), registration: "",
    acquiredOn: today, branchId, status: "preparation", asking: String(car.price),
    costs: { acquisition: String(car.floorPrice), transport: "0", inspection: "0", refurbishment: "0", fees: "0" }, photos: String(car.photos), acknowledged: true,
  }] }], false);
  if (!added.ok) { console.log(`Not loaded ${car.ref}: ${added.message}`); process.exitCode = 1; continue; }
  const stockId = added.changes.vehicles.find((v) => v.make === car.make && v.model === car.model && v.status === "preparation")?.id;
  if (!stockId) { console.log(`Saved ${car.ref} but no stock ID came back.`); process.exitCode = 1; continue; }

  const alt = `${car.year} ${car.make} ${car.model}`;
  const details = {
    dealerRef: car.ref, bodyType: car.bodyType, exteriorColor: car.exterior, interiorColor: car.interior, description: car.description, features: car.highlights, featured: car.featured,
    media: Array.from({ length: car.photos }, (_, i) => ({ url: `${origin}/stock/${car.ref}/${String(i + 1).padStart(2, "0")}.jpg`, alt, kind: i < 6 ? "exterior" : "interior" })),
  };
  const specifications = { registrationState: car.registrationState, drive: car.drive, seats: car.seats, priceNote: "Negotiable" };
  await tenantTx(tenantId, async (c) => {
    await c.query(
      "UPDATE vehicles SET payload = payload || $3::jsonb || jsonb_build_object('specifications', coalesce(payload->'specifications', '{}'::jsonb) || $4::jsonb) WHERE tenant_id=$1 AND stock_id=$2",
      [tenantId, stockId, JSON.stringify(details), JSON.stringify(specifications)],
    );
    await c.query("UPDATE intelligence_documents SET payload = payload || '{\"hasImages\":true}'::jsonb WHERE tenant_id=$1 AND collection='vehicles' AND id=$2", [tenantId, stockId]);
  });

  const live = await runCommands(owner, [{ name: "transitionVehicle", args: [stockId, 1, { to: "available" }] }], false);
  if (!live.ok) { console.log(`${stockId} saved but not made available: ${live.message}`); process.exitCode = 1; continue; }
  const published = await runCommands(owner, [{ name: "publishVehicles", args: [[stockId]] }], false);
  if (!published.ok) { console.log(`${stockId} is available but not published: ${published.message}`); process.exitCode = 1; continue; }
  console.log(`Loaded ${car.ref} as ${stockId}, available and published.`);
}
process.exit();
