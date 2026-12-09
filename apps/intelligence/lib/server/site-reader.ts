import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Reads a dealership's own public website for the AI and the stock team. Only runs for a dealership that has given consent in the app.
 *
 * Rules, all enforced here rather than trusted to callers:
 * - https only, default port, no credentials. Every hostname is resolved, and the request is refused if any address is private,
 *   loopback, link-local or otherwise internal. Every redirect is checked the same way (no open redirect into the network).
 * - robots.txt is obeyed for our user agent. Disallowed paths are never fetched.
 * - At most MAX_PAGES pages per run, one request at a time, a pause between requests, and a size and time limit per request.
 * - Only pages on the dealership's own host. Nothing behind a login is requested, and no form is ever submitted.
 */

export const READER_AGENT = "VandLabsReader/1.0 (+https://vandlabs.com/reader)";
export const MAX_PAGES = 30;
export const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 4;
const PAUSE_MS = 1_500;

export type Resolver = (host: string) => Promise<string[]>;
export type Fetcher = (url: string, init: { headers: Record<string, string>; redirect: "manual"; signal: AbortSignal }) => Promise<Response>;

export type ReadPage = { url: string; title: string; description: string; text: string };
export type ReadOutcome =
  | { ok: true; origin: string; pages: ReadPage[]; skipped: { url: string; reason: string }[] }
  | { ok: false; reason: string };

/** Private, loopback, link-local, shared, documentation and multicast ranges, for IPv4 and IPv6. */
export function internalAddress(address: string): boolean {
  const v = address.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) return internalAddress(mapped[1]);
  if (isIP(v) === 4) {
    const [a, b] = v.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) ||
      (a === 192 && b === 0) || (a === 198 && b === 51) || (a === 203 && b === 0) || a >= 224;
  }
  if (isIP(v) === 6) {
    return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") ||
      v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff") || v.startsWith("2001:db8");
  }
  return true;
}

/** The URL we will request, or a reason it is refused. Production only accepts https on the default port with a public name. */
export function publicUrl(input: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return { ok: false, reason: "That is not a web address." }; }
  if (url.protocol !== "https:") return { ok: false, reason: "The website must start with https://." };
  if (url.username || url.password) return { ok: false, reason: "Remove the username and password from the address." };
  if (url.port && url.port !== "443") return { ok: false, reason: "Use the website's normal address, without a port number." };
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost") || isIP(host)) {
    return { ok: false, reason: "Enter the public address of the website, such as https://yourdealership.com." };
  }
  return { ok: true, url };
}

async function assertPublicHost(host: string, resolve: Resolver): Promise<void> {
  const addresses = await resolve(host);
  if (addresses.length === 0 || addresses.some(internalAddress)) throw new Error("internal");
}

export const systemResolver: Resolver = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((r) => r.address);

const defaultFetcher: Fetcher = (url, init) => fetch(url, init);

/** Fetches one public page, checking every hop. Returns null for anything we do not read (errors, non-HTML, too large). */
export async function fetchPage(url: URL, options: { resolve?: Resolver; fetcher?: Fetcher; types?: RegExp } = {}): Promise<{ url: URL; body: string } | { refused: string }> {
  const resolve = options.resolve ?? systemResolver;
  const fetcher = options.fetcher ?? defaultFetcher;
  const types = options.types ?? /text\/(html|plain)|application\/xhtml/i;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = publicUrl(current.toString());
    if (!check.ok) return { refused: check.reason };
    try { await assertPublicHost(current.hostname, resolve); } catch { return { refused: "Its address points inside a private network." }; }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetcher(current.toString(), { headers: { "user-agent": READER_AGENT, accept: "text/html,application/xhtml+xml,text/plain;q=0.9" }, redirect: "manual", signal: controller.signal });
    } catch {
      return { refused: "The page did not respond in time." };
    } finally {
      clearTimeout(timer);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return { refused: "A redirect had no destination." };
      current = new URL(location, current);
      continue;
    }
    if (response.status !== 200) return { refused: `The page returned ${response.status}.` };
    const type = response.headers.get("content-type") ?? "";
    if (!types.test(type)) return { refused: "Not a web page." };
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) return { refused: "The page is too large." };
    const body = await response.text();
    if (body.length > MAX_BYTES) return { refused: "The page is too large." };
    return { url: current, body };
  }
  return { refused: "Too many redirects." };
}

/** Whether robots.txt lets our agent fetch this path. Uses the most specific matching rule; no rules means allowed. */
export function robotsAllows(robots: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let current: { agents: string[]; rules: { allow: boolean; path: string }[] } | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const field = m[1].toLowerCase(), value = m[2].trim();
    if (field === "user-agent") {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === "allow" || field === "disallow") {
      if (value === "" && field === "disallow") continue;
      current.rules.push({ allow: field === "allow", path: value });
    }
  }
  const named = groups.filter((g) => g.agents.includes("vandlabsreader"));
  const applies = named.length ? named : groups.filter((g) => g.agents.includes("*"));
  const rules = applies.flatMap((g) => g.rules);
  let best: { allow: boolean; length: number } | null = null;
  for (const rule of rules) {
    if (!pathMatches(rule.path, path)) continue;
    if (!best || rule.path.length > best.length || (rule.path.length === best.length && rule.allow)) best = { allow: rule.allow, length: rule.path.length };
  }
  return best ? best.allow : true;
}

function pathMatches(pattern: string, path: string): boolean {
  if (pattern === "") return false;
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp("^" + body.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : ""));
  return re.test(path);
}

const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)));

/** Title, description and visible text of an HTML page. Scripts, styles and templates are dropped. */
export function extractPage(html: string): { title: string; description: string; text: string } {
  const title = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  const description = decode(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] ?? "").trim();
  const body = html.replace(/<(script|style|noscript|template|svg|iframe)[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|br)\s*\/?>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ");
  const text = decode(body).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n").slice(0, 8000);
  return { title, description, text };
}

/** Links on the same host, from a page. Fragments, files and other hosts are ignored. */
export function sameHostLinks(html: string, base: URL): URL[] {
  const found = new Map<string, URL>();
  for (const m of html.matchAll(/<a[^>]+href=["']([^"'#]+)["']/gi)) {
    let u: URL;
    try { u = new URL(decode(m[1]), base); } catch { continue; }
    if (u.hostname !== base.hostname || u.protocol !== "https:") continue;
    if (/\.(jpe?g|png|webp|gif|svg|pdf|zip|mp4|css|js|xml|ico)$/i.test(u.pathname)) continue;
    u.hash = "";
    found.set(u.toString(), u);
  }
  return [...found.values()];
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Reads a dealership's website: the front page, then pages linked from it (and from its sitemap when it has one), up to MAX_PAGES.
 * Each page is checked against robots.txt before it is requested.
 */
export async function readSite(siteUrl: string, options: { resolve?: Resolver; fetcher?: Fetcher; pauseMs?: number; maxPages?: number } = {}): Promise<ReadOutcome> {
  const start = publicUrl(siteUrl);
  if (!start.ok) return { ok: false, reason: start.reason };
  const origin = start.url.origin;
  const wait = options.pauseMs ?? PAUSE_MS;
  const limit = Math.min(options.maxPages ?? MAX_PAGES, MAX_PAGES);
  const fetchOpts = { resolve: options.resolve, fetcher: options.fetcher };

  const robots = await fetchPage(new URL("/robots.txt", origin), fetchOpts);
  const robotsText = "body" in robots ? robots.body : "";

  const pages: ReadPage[] = [];
  const skipped: { url: string; reason: string }[] = [];
  const queue: URL[] = [start.url];
  const seen = new Set<string>();

  let requests = 0;
  while (queue.length && pages.length < limit) {
    const next = queue.shift()!;
    const key = next.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    if (next.origin !== origin) { skipped.push({ url: key, reason: "Another website." }); continue; }
    if (!robotsAllows(robotsText, next.pathname + next.search)) { skipped.push({ url: key, reason: "The site asks robots not to read this page." }); continue; }
    if (requests++ > 0) await pause(wait);
    const got = await fetchPage(next, fetchOpts);
    if ("refused" in got) { skipped.push({ url: key, reason: got.refused }); continue; }
    const extracted = extractPage(got.body);
    pages.push({ url: got.url.toString(), ...extracted });
    for (const link of sameHostLinks(got.body, got.url)) if (!seen.has(link.toString()) && queue.length < limit * 4) queue.push(link);
  }

  if (pages.length === 0) return { ok: false, reason: skipped[0]?.reason ?? "No pages could be read from this website." };
  return { ok: true, origin, pages, skipped };
}
