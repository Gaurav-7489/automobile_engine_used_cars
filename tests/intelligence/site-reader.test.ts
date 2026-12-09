import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPage, fetchPage, internalAddress, publicUrl, readSite, robotsAllows, sameHostLinks, type Fetcher, type Resolver } from "../../apps/intelligence/lib/server/site-reader";

const PUBLIC: Resolver = async () => ["93.184.216.34"];

/** A fake web: each URL maps to a response. Records every URL requested, in order. */
function web(pages: Record<string, { status?: number; type?: string; body?: string; location?: string }>) {
  const requested: string[] = [];
  const fetcher: Fetcher = async (url) => {
    requested.push(url);
    const p = pages[url];
    if (!p) return new Response("missing", { status: 404, headers: { "content-type": "text/plain" } });
    const headers: Record<string, string> = { "content-type": p.type ?? "text/html; charset=utf-8" };
    if (p.location) headers.location = p.location;
    return new Response(p.body ?? "", { status: p.status ?? 200, headers });
  };
  return { fetcher, requested };
}

test("only public https addresses are accepted", () => {
  assert.equal(publicUrl("http://dealer.example.com").ok, false);
  assert.equal(publicUrl("https://user:pass@dealer.example.com").ok, false);
  assert.equal(publicUrl("https://dealer.example.com:8443").ok, false);
  assert.equal(publicUrl("https://127.0.0.1").ok, false);
  assert.equal(publicUrl("https://192.168.1.10").ok, false);
  assert.equal(publicUrl("https://intranet").ok, false);
  assert.equal(publicUrl("https://printer.local").ok, false);
  assert.equal(publicUrl("not a url").ok, false);
  assert.equal(publicUrl("https://dealer.example.com/cars").ok, true);
});

test("internal and private addresses are recognised for IPv4 and IPv6", () => {
  for (const a of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.20.1.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
    assert.equal(internalAddress(a), true, a);
  }
  for (const a of ["8.8.8.8", "93.184.216.34", "2606:4700::1"]) assert.equal(internalAddress(a), false, a);
});

test("a public-looking name that resolves inside the network is refused without a request", async () => {
  const { fetcher, requested } = web({ "https://dealer.example.com/": { body: "<title>x</title>" } });
  const got = await fetchPage(new URL("https://dealer.example.com/"), { resolve: async () => ["10.4.4.4"], fetcher });
  assert.ok("refused" in got);
  assert.equal(requested.length, 0);
});

test("a redirect into the network is refused at the hop", async () => {
  const { fetcher, requested } = web({
    "https://dealer.example.com/": { status: 302, location: "https://169.254.169.254/latest/meta-data" },
  });
  const got = await fetchPage(new URL("https://dealer.example.com/"), { resolve: PUBLIC, fetcher });
  assert.ok("refused" in got);
  assert.deepEqual(requested, ["https://dealer.example.com/"]);
});

test("non-HTML and oversized responses are not read", async () => {
  const image = web({ "https://dealer.example.com/a.jpg": { type: "image/jpeg", body: "x" } });
  assert.ok("refused" in (await fetchPage(new URL("https://dealer.example.com/a.jpg"), { resolve: PUBLIC, fetcher: image.fetcher })));
  const big = web({ "https://dealer.example.com/": { body: "a".repeat(1_600_000) } });
  assert.ok("refused" in (await fetchPage(new URL("https://dealer.example.com/"), { resolve: PUBLIC, fetcher: big.fetcher })));
});

test("robots.txt rules: longest match wins, and a rule for our agent overrides the general one", () => {
  const robots = "User-agent: *\nDisallow: /admin\nAllow: /admin/public\n\nUser-agent: VandLabsReader\nDisallow: /cars/private\n";
  assert.equal(robotsAllows(robots, "/cars/private/1"), false);
  assert.equal(robotsAllows(robots, "/admin/login"), true, "our group replaces the general one, so /admin is not blocked for us");
  const general = "User-agent: *\nDisallow: /admin\nAllow: /admin/public\n";
  assert.equal(robotsAllows(general, "/admin/login"), false);
  assert.equal(robotsAllows(general, "/admin/public/offers"), true);
  assert.equal(robotsAllows("", "/anything"), true);
  assert.equal(robotsAllows("User-agent: *\nDisallow: /\n", "/cars"), false);
});

test("the reader reads the front page and linked pages on the same host, and obeys robots", async () => {
  const site = "https://dealer.example.com";
  const { fetcher, requested } = web({
    [`${site}/robots.txt`]: { type: "text/plain", body: "User-agent: *\nDisallow: /staff\n" },
    [`${site}/`]: { body: `<title>Sharma Motors</title><meta name="description" content="Used cars in Kochi"><a href="/cars">Cars</a><a href="/staff">Staff</a><a href="https://other.example.org/x">Other</a><a href="/hours.pdf">PDF</a>` },
    [`${site}/cars`]: { body: "<h1>Cars</h1><p>Swift VXi 2020, ₹5.2 lakh</p><script>secret()</script>" },
  });
  const out = await readSite(site, { resolve: PUBLIC, fetcher, pauseMs: 0 });
  assert.equal(out.ok, true);
  if (!out.ok) return;
  assert.deepEqual(out.pages.map((p) => p.url), [`${site}/`, `${site}/cars`]);
  assert.equal(out.pages[0].title, "Sharma Motors");
  assert.equal(out.pages[0].description, "Used cars in Kochi");
  assert.match(out.pages[1].text, /Swift VXi 2020/);
  assert.doesNotMatch(out.pages[1].text, /secret\(\)/);
  assert.ok(out.skipped.some((s) => s.url === `${site}/staff` && /robots/.test(s.reason)));
  assert.ok(!requested.includes(`${site}/staff`), "a disallowed page is never requested");
  assert.ok(!requested.some((u) => u.startsWith("https://other.example.org")), "other sites are never requested");
});

test("the reader stops at the page limit", async () => {
  const site = "https://dealer.example.com";
  const pages: Record<string, { body: string }> = { [`${site}/`]: { body: Array.from({ length: 10 }, (_, i) => `<a href="/p${i}">p</a>`).join("") } };
  for (let i = 0; i < 10; i++) pages[`${site}/p${i}`] = { body: `<p>page ${i}</p>` };
  const { fetcher } = web(pages);
  const out = await readSite(site, { resolve: PUBLIC, fetcher, pauseMs: 0, maxPages: 3 });
  assert.equal(out.ok && out.pages.length, 3);
});

test("a site that cannot be read gives a plain reason", async () => {
  const { fetcher } = web({});
  const out = await readSite("https://dealer.example.com", { resolve: PUBLIC, fetcher, pauseMs: 0 });
  assert.equal(out.ok, false);
  if (!out.ok) assert.match(out.reason, /404/);
});

test("page text keeps the words and drops the code", () => {
  const page = extractPage("<html><head><title>A &amp; B</title><style>p{}</style></head><body><h1>Hours</h1><p>Mon&ndash;Sat 9&nbsp;am</p><script>x()</script></body></html>");
  assert.equal(page.title, "A & B");
  assert.match(page.text, /Hours/);
  assert.doesNotMatch(page.text, /x\(\)|p\{\}/);
});

test("links are only kept when they are https pages on the same host", () => {
  const base = new URL("https://dealer.example.com/");
  const links = sameHostLinks('<a href="/cars#top">c</a><a href="https://dealer.example.com/cars">dup</a><a href="http://dealer.example.com/x">h</a><a href="/brochure.pdf">p</a><a href="https://evil.example.net/">e</a>', base).map((u) => u.toString());
  assert.deepEqual(links, ["https://dealer.example.com/cars"]);
});
