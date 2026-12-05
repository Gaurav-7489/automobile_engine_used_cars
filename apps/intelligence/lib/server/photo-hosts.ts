/**
 * Photo hosts the post studio may read: the vehicle photo store, this app's own origin (dealer photos kept under
 * /stock), plus any extra hosts named in PHOTO_HOSTS (comma separated).
 */
export function photoHostAllowed(host: string): boolean {
  const h = host.toLowerCase();
  if (h.endsWith(".public.blob.vercel-storage.com")) return true;
  const own = (() => { try { return new URL(process.env.APP_ORIGIN ?? "").hostname.toLowerCase(); } catch { return ""; } })();
  if (own && h === own) return true;
  const extra = (process.env.PHOTO_HOSTS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return extra.includes(h);
}
