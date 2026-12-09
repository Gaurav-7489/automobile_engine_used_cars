import { plain, tenantTx, type SqlClient } from "./db";
import { checkListing, type ListingDetails } from "./listing-check";
import { fetchPage, robotsAllows, sameHostLinks, systemResolver, type Resolver } from "./site-reader";
import { siteOrigin } from "./website-connect";

/**
 * Dealership knowledge for the AI agents: what the dealership's own website says (showroom, timings, services, process,
 * policies, its Q&A) plus short entries the owner writes. Stored per dealership as passages and searched with PostgreSQL
 * full-text search.
 *
 * Reading happens only after the owner has accepted the consent text for this website (intelligence_site_consents), and
 * stops the moment it is revoked. Every request goes through the reader's checks: public https only, every redirect and
 * address checked, robots.txt obeyed, one page at a time with a pause.
 *
 * Car facts are deliberately not answered from web pages: prices and availability come only from the live records, so a
 * cached page can never make an agent quote a sold car or an old price. Car detail pages are never turned into notes. They are
 * checked into the listings review instead (intelligence_site_listings), and nothing from them reaches the stock until the
 * dealer adds it.
 */

export const MAX_PAGES = 40;
export const MAX_LISTINGS = 60;
const PASSAGE_CHARS = 1100;
const MANUAL_MAX = 60;
const STALE_MS = 20 * 3600_000;
const PAUSE_MS = 500;

/** The text the owner accepts. Changing it means a new CONSENT_VERSION, so everyone is asked again. */
export const CONSENT_VERSION = "2026-12-09";
export const CONSENT_POINTS = [
  "VandLabs reads your website's public pages once a day, so the AI can answer customers from them in your name.",
  "It reads only pages your robots.txt allows. It never logs in, never submits a form and never reads anything private.",
  "Car listings on the site are checked. Clean ones are ready to add to your stock; any listing with a detail that does not match is held for you to review.",
  "Nothing is added to, sold from, or deleted from your stock by reading your website. You decide every change.",
  "You can stop at any time. Stopping removes your website text from the AI's notes straight away.",
];

export type Passage = { title: string; url: string | null; text: string; source: "website" | "manual" };
type Fetcher = typeof fetch;

/* Extraction ---------------------------------------------------------------------------------------------------------------- */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: "-", mdash: "-", hellip: "...", rupee: "₹" };
export const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " "; }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const squash = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").replace(/[ \t\f\r]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

/** Same-origin addresses from a sitemap, split into information pages (for the notes) and car detail pages (for the listings review). */
export function sitemapLocs(xml: string, origin: string): { pages: string[]; cars: string[] } {
  const pages = new Set<string>();
  const cars = new Set<string>();
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    try {
      const u = new URL(decode(m[1]));
      if (u.origin !== origin || !/^https?:$/.test(u.protocol)) continue;
      if (/^\/(api|connect|shortlist)(\/|$)/.test(u.pathname)) continue;
      u.hash = "";
      if (/^\/collection\/[^/]+/.test(u.pathname)) cars.add(u.toString());
      else pages.add(u.toString());
    } catch { /* not a URL */ }
  }
  return { pages: [...pages], cars: [...cars] };
}

/** Same-origin information page addresses from a sitemap; car detail pages are excluded. */
export function sitemapUrls(xml: string, origin: string): string[] {
  return sitemapLocs(xml, origin).pages;
}

/** The readable text of a page: its title, its main content (navigation, scripts and styling removed) and any FAQPage Q&A. */
export function pageText(html: string): { title: string; text: string } {
  const title = squash(decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, ""))).slice(0, 160);
  const faq: string[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(m[1]) as unknown;
      for (const item of Array.isArray(data) ? data : [data]) {
        const node = item as { "@type"?: unknown; mainEntity?: unknown };
        if (node["@type"] !== "FAQPage" || !Array.isArray(node.mainEntity)) continue;
        for (const q of node.mainEntity as { name?: unknown; acceptedAnswer?: { text?: unknown } }[]) {
          if (typeof q.name === "string" && typeof q.acceptedAnswer?.text === "string") faq.push(`Q: ${q.name}\nA: ${q.acceptedAnswer.text}`);
        }
      }
    } catch { /* not JSON */ }
  }
  let body = /<main[\s\S]*?>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? /<body[\s\S]*?>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html;
  body = body
    .replace(/<(script|style|noscript|svg|template|iframe|form|nav|header|footer)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/dd|\/dt)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = squash([squash(decode(body)), ...faq].filter(Boolean).join("\n"));
  return { title, text };
}

/** Passages of about PASSAGE_CHARS, split on paragraph and sentence boundaries, each carrying its page title for context. */
export function toPassages(title: string, text: string): string[] {
  const parts = text.split(/\n+/).flatMap((p) => (p.length > PASSAGE_CHARS ? p.split(/(?<=[.!?])\s+/) : [p])).map((p) => p.trim()).filter((p) => p.length > 1);
  const out: string[] = [];
  let buf = "";
  for (const p of parts) {
    if (buf && buf.length + p.length + 1 > PASSAGE_CHARS) { out.push(buf); buf = ""; }
    buf = buf ? `${buf}\n${p}` : p.slice(0, PASSAGE_CHARS * 2);
  }
  if (buf) out.push(buf);
  // Very short pages (a heading and a phone number) are still kept: they are often the answer.
  return out.filter((p) => p.replace(/\s/g, "").length >= 20).slice(0, 30).map((p) => (title ? `${title}\n${p}` : p));
}

/** The reader's own fetch (public addresses only, every redirect checked) with the knowledge fetcher and resolver plugged in. */
type Reach = { fetcher: Fetcher; resolve: Resolver };
const reachOpts = (reach: Reach) => ({ fetcher: (url: string, init: { headers: Record<string, string>; redirect: "manual"; signal: AbortSignal }) => reach.fetcher(url, { ...init, cache: "no-store" }), resolve: reach.resolve });

async function getXml(url: URL, reach: Reach): Promise<string | null> {
  const got = await fetchPage(url, { ...reachOpts(reach), types: /xml/i });
  return "body" in got ? got.body : null;
}

/* Refresh ------------------------------------------------------------------------------------------------------------------- */

/** The linked website's origin for this workspace, if it has one that may be read. */
async function linkedOrigin(c: SqlClient, tenantId: string): Promise<string | null> {
  const row = (await c.query("SELECT site_origin FROM intelligence_api_keys WHERE tenant_id = $1 AND name LIKE 'Website: %' AND site_origin IS NOT NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1", [tenantId])).rows[0] as { site_origin: string } | undefined;
  return row ? siteOrigin(row.site_origin) : null;
}

/** The active consent for this website. A revoked consent does not count. */
async function activeConsent(c: SqlClient, tenantId: string, origin: string): Promise<{ by: string; at: string; version: string } | null> {
  const row = (await c.query("SELECT consented_by, consented_at, consent_version FROM intelligence_site_consents WHERE tenant_id = $1 AND site_origin = $2 AND revoked_at IS NULL", [tenantId, origin])).rows[0] as Record<string, unknown> | undefined;
  return row ? { by: String(row.consented_by), at: new Date(String(row.consented_at)).toISOString(), version: String(row.consent_version) } : null;
}

/** The owner accepts the consent text for the linked website. The next run may read it. */
export async function grantConsent(tenantId: string, by: string, version: string): Promise<{ ok: true; origin: string } | { ok: false; reason: string }> {
  const tenant = tenantId.toLowerCase();
  if (version !== CONSENT_VERSION) return { ok: false, reason: "The consent text has changed. Read it again and accept." };
  return tenantTx(tenant, async (c) => {
    const origin = await linkedOrigin(c, tenant);
    if (!origin) return { ok: false as const, reason: "Connect your website first." };
    await c.query(
      `INSERT INTO intelligence_site_consents (tenant_id, site_origin, consented_by, consent_version) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, site_origin) DO UPDATE SET consented_by = EXCLUDED.consented_by, consented_at = now(), consent_version = EXCLUDED.consent_version, revoked_at = NULL`,
      [tenant, origin, by, version]);
    return { ok: true as const, origin };
  });
}

/** Stops reading at once. The website's text leaves the AI's notes; held listings stay for the owner to look at. */
export async function revokeConsent(tenantId: string): Promise<{ revoked: boolean }> {
  const tenant = tenantId.toLowerCase();
  return tenantTx(tenant, async (c) => {
    const r = await c.query("UPDATE intelligence_site_consents SET revoked_at = now() WHERE tenant_id = $1 AND revoked_at IS NULL RETURNING site_origin", [tenant]);
    await c.query("DELETE FROM intelligence_knowledge WHERE tenant_id = $1 AND source = 'website'", [tenant]);
    await c.query("UPDATE intelligence_knowledge_sync SET status = 'no_consent', pages = 0, passages = 0, error = NULL WHERE tenant_id = $1", [tenant]);
    return { revoked: r.rows.length > 0 };
  });
}

export type RefreshResult = { status: "ok" | "failed" | "no_website" | "no_consent"; pages: number; passages: number; error?: string };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Listings: a clean car is ready, a car with any unclear detail is held for review. Cars that left the website are marked gone, but only after a complete read. */
async function saveListings(c: SqlClient, tenant: string, origin: string, listings: { url: string; title: string; details: ListingDetails; reasons: string[] }[], complete: boolean): Promise<void> {
  for (const l of listings) {
    await c.query(
      `INSERT INTO intelligence_site_listings (tenant_id, listing_url, site_origin, title, details, state, reasons) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (tenant_id, listing_url) DO UPDATE SET site_origin = EXCLUDED.site_origin, title = EXCLUDED.title, details = EXCLUDED.details,
         state = CASE WHEN intelligence_site_listings.state = 'added' THEN 'added' ELSE EXCLUDED.state END, reasons = EXCLUDED.reasons, last_seen_at = now()`,
      [tenant, l.url, origin, l.title.slice(0, 160), JSON.stringify(l.details), l.reasons.length ? "review" : "ready", l.reasons]);
  }
  if (complete) {
    await c.query("UPDATE intelligence_site_listings SET state = 'gone' WHERE tenant_id = $1 AND site_origin = $2 AND state IN ('ready', 'review') AND NOT (listing_url = ANY($3::text[]))", [tenant, origin, listings.map((l) => l.url)]);
  }
}

/** Reads the linked website again, only after the owner has accepted the consent text. Replaces the website passages and refreshes the listings. A failed read keeps what it had. */
export async function refreshKnowledge(tenantId: string, fetcher: Fetcher = fetch, deadline = Date.now() + 45_000, resolve: Resolver = systemResolver): Promise<RefreshResult> {
  const tenant = tenantId.toLowerCase();
  const { origin, consent } = await tenantTx(tenant, async (c) => {
    const found = await linkedOrigin(c, tenant);
    return { origin: found, consent: found ? await activeConsent(c, tenant, found) : null };
  });
  const record = (r: RefreshResult) => tenantTx(tenant, (c) => c.query(
    `INSERT INTO intelligence_knowledge_sync (tenant_id, site_origin, last_run_at, last_success_at, pages, passages, status, error) VALUES ($1, $2, now(), CASE WHEN $3 = 'ok' THEN now() END, $4, $5, $3, $6)
     ON CONFLICT (tenant_id) DO UPDATE SET site_origin = EXCLUDED.site_origin, last_run_at = now(), last_success_at = CASE WHEN $3 = 'ok' THEN now() ELSE intelligence_knowledge_sync.last_success_at END,
       pages = CASE WHEN $3 = 'ok' THEN $4 ELSE intelligence_knowledge_sync.pages END, passages = CASE WHEN $3 = 'ok' THEN $5 ELSE intelligence_knowledge_sync.passages END, status = $3, error = $6`,
    [tenant, origin, r.status, r.pages, r.passages, r.error ?? null])).then(() => r);
  if (!origin) return record({ status: "no_website", pages: 0, passages: 0 });
  if (!consent) return record({ status: "no_consent", pages: 0, passages: 0, error: "Accept the website reading in Settings first." });

  const reach = { fetcher, resolve };
  const opts = reachOpts(reach);
  const robots = await fetchPage(new URL("/robots.txt", origin), opts);
  const robotsText = "body" in robots ? robots.body : "";
  const allowed = (url: string) => { const u = new URL(url); return robotsAllows(robotsText, u.pathname + u.search); };

  const sitemap = await getXml(new URL("/sitemap.xml", origin), reach);
  const fromSitemap = sitemap ? sitemapLocs(sitemap, origin) : null;
  const usingSitemap = fromSitemap !== null && fromSitemap.pages.length + fromSitemap.cars.length > 0;
  const home = `${origin}/`;

  const timedOut = () => Date.now() > deadline;
  const slow = () => record({ status: "failed", pages: 0, passages: 0, error: "The website was too slow to read in time" });

  // Each page is fetched once and kept for this run. Requests are one at a time with a pause, as the reader rules require.
  const cache = new Map<string, { url: string; body: string } | null>();
  let requests = 0;
  let blockedByRobots = 0;
  const load = async (url: string): Promise<{ url: string; body: string } | null> => {
    if (cache.has(url)) return cache.get(url) ?? null;
    if (!allowed(url)) { blockedByRobots++; cache.set(url, null); return null; }
    if (requests++ > 0) await sleep(PAUSE_MS);
    const got = await fetchPage(new URL(url), opts);
    const value = "body" in got ? { url: got.url.toString(), body: got.body } : null;
    cache.set(url, value);
    return value;
  };

  let pageUrls: string[];
  let carUrls: string[];
  if (usingSitemap) {
    pageUrls = [...fromSitemap!.pages];
    if (!pageUrls.includes(home)) pageUrls.unshift(home);
    carUrls = fromSitemap!.cars;
  } else {
    // No usable sitemap: follow the links from the front page, two levels deep, so a site without one still works.
    pageUrls = [];
    carUrls = [];
    const queue: { url: string; depth: number }[] = [{ url: home, depth: 0 }];
    const visited = new Set<string>([home]);
    while (queue.length && pageUrls.length < MAX_PAGES && carUrls.length < MAX_LISTINGS) {
      if (timedOut()) return slow();
      const { url, depth } = queue.shift()!;
      const page = await load(url);
      if (!page) continue;
      const path = new URL(page.url).pathname;
      if (/^\/collection\/[^/]+/.test(path)) { carUrls.push(page.url); continue; }
      pageUrls.push(page.url);
      if (depth >= 2) continue;
      for (const link of sameHostLinks(page.body, new URL(page.url))) {
        const key = link.toString();
        if (visited.has(key) || link.origin !== origin || /^\/(api|connect|shortlist)(\/|$)/.test(link.pathname)) continue;
        visited.add(key);
        queue.push({ url: key, depth: depth + 1 });
      }
    }
  }

  const rows: { url: string; title: string; content: string; position: number }[] = [];
  let pages = 0;
  for (const url of pageUrls.slice(0, MAX_PAGES)) {
    if (timedOut()) return slow();
    const page = await load(url);
    if (!page) continue;
    const { title, text } = pageText(page.body);
    const passages = toPassages(title, text);
    if (!passages.length) continue;
    pages++;
    passages.forEach((content, position) => rows.push({ url: page.url, title: title || new URL(page.url).pathname, content, position }));
  }
  if (!pages) {
    const error = blockedByRobots > 0
      ? "robots.txt stops VandLabs from reading this site. Allow “VandLabsReader” to read the pages you want the AI to use, then press Read now."
      : cache.size === 0 || [...cache.values()].every((v) => v === null) ? "The website could not be opened. Check that the address is right and the site is online." : "No readable pages";
    return record({ status: "failed", pages: 0, passages: 0, error });
  }

  // Car detail pages go to the listings review only. Their text never becomes a note.
  const listings: { url: string; title: string; details: ListingDetails; reasons: string[] }[] = [];
  let carsComplete = usingSitemap && carUrls.length <= MAX_LISTINGS;
  for (const url of carUrls.slice(0, MAX_LISTINGS)) {
    if (timedOut()) { carsComplete = false; break; }
    const page = await load(url);
    if (!page) { carsComplete = false; continue; }
    const { title, text } = pageText(page.body);
    const check = checkListing(title, text, page.url);
    listings.push({ url: page.url, title, details: check.details, reasons: check.reasons });
  }

  await tenantTx(tenant, async (c) => {
    await c.query("DELETE FROM intelligence_knowledge WHERE tenant_id = $1 AND source = 'website'", [tenant]);
    for (const r of rows) await c.query("INSERT INTO intelligence_knowledge (tenant_id, source, url, title, content, position) VALUES ($1, 'website', $2, $3, $4, $5)", [tenant, r.url, r.title.slice(0, 160), r.content, r.position]);
    await saveListings(c, tenant, origin, listings, carsComplete);
  });
  return record({ status: "ok", pages, passages: rows.length });
}

/** Refreshes in the background when the website was last read long ago. Never throws. */
export async function refreshIfStale(tenantId: string, fetcher: Fetcher = fetch): Promise<void> {
  try {
    const row = (await tenantTx(tenantId, (c) => c.query("SELECT last_run_at FROM intelligence_knowledge_sync WHERE tenant_id = $1", [tenantId]))).rows[0] as { last_run_at: string | null } | undefined;
    if (row?.last_run_at && Date.now() - new Date(row.last_run_at).getTime() < STALE_MS) return;
    await refreshKnowledge(tenantId, fetcher);
  } catch (error) {
    console.error(JSON.stringify({ event: "knowledge_refresh_failure", message: error instanceof Error ? error.message : "unknown" }));
  }
}

/* Search -------------------------------------------------------------------------------------------------------------------- */

const words = (q: string) => [...new Set(q.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0, 12);

/** The best passages for a question: all words first, then any word, ranked by PostgreSQL full-text relevance. */
export async function searchKnowledge(tenantId: string, query: string, limit = 5): Promise<Passage[]> {
  return tenantTx(tenantId.toLowerCase(), (c) => searchKnowledgeIn(c, tenantId, query, limit));
}

/** searchKnowledge inside a transaction that already selected this tenant. */
export async function searchKnowledgeIn(c: SqlClient, tenantId: string, query: string, limit = 5): Promise<Passage[]> {
  const q = query.slice(0, 300);
  const terms = words(q);
  if (!terms.length) return [];
  const tenant = tenantId.toLowerCase();
  {
    const run = async (sql: string, arg: string) => (await c.query(
      `SELECT title, url, content, source FROM intelligence_knowledge, ${sql} AS q WHERE tenant_id = $1 AND tsv @@ q ORDER BY ts_rank_cd(tsv, q) DESC, source DESC, position LIMIT $3`,
      [tenant, arg, Math.min(Math.max(limit, 1), 8)])).rows as Record<string, unknown>[];
    let rows = await run("websearch_to_tsquery('english', $2)", q);
    if (!rows.length) rows = await run("to_tsquery('english', $2)", terms.map((t) => `${t.replace(/[^\p{L}\p{N}]/gu, "")}:*`).filter((t) => t.length > 2).join(" | ") || "zzzz");
    return rows.map((r) => ({ title: String(r.title), url: (r.url as string | null) ?? null, text: String(r.content).slice(0, 1600), source: r.source as "website" | "manual" }));
  }
}

/* Manual entries and status ------------------------------------------------------------------------------------------------- */

export type KnowledgeEntry = { id: string; title: string; content: string; updatedAt: string; createdBy: string | null };
export type HeldListing = { url: string; title: string; reasons: string[]; details: ListingDetails };

/** A listing was added to stock by the dealer. It leaves the review list and keeps the stock id it was given. */
export async function markListingAdded(tenantId: string, url: string, stockId: string): Promise<boolean> {
  return tenantTx(tenantId.toLowerCase(), async (c) => (await c.query(
    "UPDATE intelligence_site_listings SET state = 'added', stock_id = $3 WHERE tenant_id = $1 AND listing_url = $2 AND state IN ('ready', 'review') RETURNING listing_url",
    [tenantId.toLowerCase(), url, stockId])).rows.length > 0);
}
export type KnowledgeStatus = {
  website: { origin: string | null; status: string; lastRunAt: string | null; lastSuccessAt: string | null; pages: number; passages: number; error: string | null };
  consent: { accepted: boolean; acceptedBy: string | null; acceptedAt: string | null; version: string; points: string[] };
  listings: { ready: number; readyItems: HeldListing[]; gone: number; review: HeldListing[] };
  entries: KnowledgeEntry[];
};

export async function knowledgeStatus(tenantId: string): Promise<KnowledgeStatus> {
  return tenantTx(tenantId, async (c) => {
    const s = (await c.query("SELECT * FROM intelligence_knowledge_sync WHERE tenant_id = $1", [tenantId])).rows[0] as Record<string, unknown> | undefined;
    const origin = await linkedOrigin(c, tenantId);
    const iso = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);
    const entries = ((await c.query("SELECT id, title, content, updated_at, created_by FROM intelligence_knowledge WHERE tenant_id = $1 AND source = 'manual' ORDER BY position, updated_at", [tenantId])).rows as Record<string, unknown>[])
      .map((r) => ({ id: String(r.id), title: String(r.title), content: String(r.content), updatedAt: iso(r.updated_at)!, createdBy: (r.created_by as string | null) ?? null }));
    const consent = origin ? await activeConsent(c, tenantId, origin) : null;
    const counts = (await c.query("SELECT state, count(*)::int AS n FROM intelligence_site_listings WHERE tenant_id = $1 AND site_origin = $2 GROUP BY state", [tenantId, origin ?? ""])).rows as { state: string; n: number }[];
    const count = (state: string) => Number(counts.find((r) => r.state === state)?.n ?? 0);
    const listingRows = async (state: string) => ((await c.query("SELECT listing_url, title, reasons, details FROM intelligence_site_listings WHERE tenant_id = $1 AND state = $2 ORDER BY title LIMIT 100", [tenantId, state])).rows as Record<string, unknown>[])
      .map((r) => ({ url: String(r.listing_url), title: String(r.title), reasons: (r.reasons as string[]) ?? [], details: r.details as ListingDetails }));
    const held = await listingRows("review");
    const readyItems = await listingRows("ready");
    return {
      website: { origin, status: origin ? String(s?.status ?? "never") : "no_website", lastRunAt: iso(s?.last_run_at), lastSuccessAt: iso(s?.last_success_at), pages: Number(s?.pages ?? 0), passages: Number(s?.passages ?? 0), error: (s?.error as string | null) ?? null },
      consent: { accepted: Boolean(consent) && consent!.version === CONSENT_VERSION, acceptedBy: consent?.by ?? null, acceptedAt: consent?.at ?? null, version: CONSENT_VERSION, points: CONSENT_POINTS },
      listings: { ready: count("ready"), readyItems, gone: count("gone"), review: held },
      entries,
    };
  });
}

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");

export function validateEntry(raw: Record<string, unknown>): { entry: { title: string; content: string } | null; fields: Record<string, string> } {
  const title = clean(raw.title, 120);
  const content = clean(raw.content, 2000);
  const fields: Record<string, string> = {};
  if (title.length < 3) fields.title = "Give it a short title, for example Opening hours.";
  if (content.length < 3) fields.content = "Write what customers should be told.";
  return Object.keys(fields).length ? { entry: null, fields } : { entry: { title, content }, fields };
}

export async function saveEntry(tenantId: string, by: string, entry: { title: string; content: string }, id?: string): Promise<KnowledgeEntry | null> {
  return tenantTx(tenantId, async (c) => {
    if (id) {
      const r = (await c.query("UPDATE intelligence_knowledge SET title = $3, content = $4, created_by = $5, updated_at = now() WHERE tenant_id = $1 AND id = $2 AND source = 'manual' RETURNING id, title, content, updated_at, created_by", [tenantId, id, entry.title, entry.content, by])).rows[0] as Record<string, unknown> | undefined;
      return r ? { id: String(r.id), title: String(r.title), content: String(r.content), updatedAt: new Date(String(r.updated_at)).toISOString(), createdBy: by } : null;
    }
    const count = Number((await c.query("SELECT count(*)::int AS n FROM intelligence_knowledge WHERE tenant_id = $1 AND source = 'manual'", [tenantId])).rows[0].n);
    if (count >= MANUAL_MAX) return null;
    const r = (await c.query("INSERT INTO intelligence_knowledge (tenant_id, source, title, content, position, created_by) VALUES ($1, 'manual', $2, $3, $4, $5) RETURNING id, updated_at", [tenantId, entry.title, entry.content, count, by])).rows[0] as Record<string, unknown>;
    return { id: String(r.id), title: entry.title, content: entry.content, updatedAt: new Date(String(r.updated_at)).toISOString(), createdBy: by };
  });
}

export async function deleteEntry(tenantId: string, id: string): Promise<boolean> {
  return tenantTx(tenantId, async (c) => (await c.query("DELETE FROM intelligence_knowledge WHERE tenant_id = $1 AND id = $2 AND source = 'manual' RETURNING id", [tenantId, id])).rows.length > 0);
}

/** For the daily job: workspaces whose linked website was not read in the last 20 hours. */
export async function dueKnowledgeTenants(c: SqlClient, limit = 100): Promise<string[]> {
  return ((await c.query("SELECT tenant_id FROM intelligence_knowledge_due_tenants($1)", [limit])).rows as { tenant_id: string }[]).map((r) => String(r.tenant_id));
}

/** The daily job: re-reads stale websites until the time budget is spent. The rest are picked up the next day or on first use. */
export async function runKnowledgeCron(budgetMs = 25_000, fetcher: Fetcher = fetch): Promise<{ tenants: number; refreshed: number }> {
  const stop = Date.now() + budgetMs;
  const due = await plain((c) => dueKnowledgeTenants(c, 50));
  let refreshed = 0;
  for (const tenant of due) {
    if (Date.now() > stop) break;
    const r = await refreshKnowledge(tenant, fetcher, stop + 10_000).catch(() => null);
    if (r?.status === "ok") refreshed++;
  }
  return { tenants: due.length, refreshed };
}
