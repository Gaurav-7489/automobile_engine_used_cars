import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

/**
 * The design language (app/design.css) uses solid surfaces only. The former WebGL glass engine drew primary buttons and panels
 * on a layer behind the page and made their CSS fill transparent, which caused invisible buttons and see-through drawers; it is
 * gone, and these tests keep it gone.
 */
const app = "apps/intelligence";
const read = (f: string) => readFile(join(app, f), "utf8");

async function files(dir: string, ext: RegExp): Promise<string[]> {
  const out: string[] = [];
  for (const name of await readdir(join(app, dir))) {
    const rel = join(dir, name);
    if ((await stat(join(app, rel))).isDirectory()) out.push(...await files(rel, ext));
    else if (ext.test(name)) out.push(rel);
  }
  return out;
}

test("no CSS blur stands in for glass: backdrop-filter is gone from every stylesheet and component", async () => {
  for (const f of [...await files("app", /\.(css|tsx)$/), ...await files("components", /\.(css|tsx)$/)]) {
    assert.ok(!/backdrop-filter/.test(await read(f)), `${f} uses backdrop-filter`);
  }
});

test("no WebGL layer draws the interface: the engine is not shipped or mounted", async () => {
  await assert.rejects(stat(join(app, "lib/liquid-glass")));
  await assert.rejects(stat(join(app, "components/liquid-glass/glass-root.tsx")));
  const layout = await read("app/layout.tsx");
  assert.ok(!/LiquidGlassRoot/.test(layout));
  for (const f of [...await files("components", /\.tsx$/), ...await files("lib", /\.ts$/)]) {
    assert.ok(!/getContext\("webgl/.test(await read(f)), `${f} opens a WebGL context`);
  }
});

test("the design layer loads after the base stylesheet, with its fonts bundled from this site", async () => {
  const layout = await read("app/layout.tsx");
  const order = ["@fontsource-variable/inter", "@fontsource-variable/bricolage-grotesque", "./globals.css", "./design.css"].map((s) => layout.indexOf(s));
  assert.ok(order.every((i) => i >= 0), "a stylesheet or font is not imported");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "design.css must come after globals.css");
});

test("surfaces stay solid: the former glass tokens resolve to solid surface colours", async () => {
  const css = await read("app/design.css");
  for (const token of ["--glass: var(--surface)", "--glass-strong: var(--surface)", "--glass-border: var(--border)"]) assert.ok(css.includes(token), token);
  assert.ok(!/\.lg-on\b/.test(css));
});

test("everyone who asks for less motion gets none: both the system setting and the in-app switch are honoured", async () => {
  const css = await read("app/design.css");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation-duration: 1ms !important/);
  assert.match(css, /:root\[data-motion="reduced"\] \*[\s\S]*animation-duration: 1ms !important/);
});

test("no demonstration route ships, and the AGPL glass-gl package is not a dependency", async () => {
  await assert.rejects(stat(join(app, "app/lab")));
  const pkg = JSON.parse(await read("package.json"));
  assert.ok(!("glass-gl" in { ...pkg.dependencies, ...pkg.devDependencies }));
});

test("the admin sidebar's dark palette applies only in dark theme, so its labels stay readable on light surfaces", async () => {
  const css = await readFile(join(app, "components/admin/admin-dashboard.css"), "utf8");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  for (const token of ["#fff6ef", "#fff8f0", "#ffd0a0"]) {
    const hits = rules.filter(([, sel, body]) => body.includes(token) && !sel.trim().startsWith("/*"));
    assert.ok(hits.length > 0, `${token} is still used`);
    for (const [, sel] of hits) assert.match(sel, /:root\[data-theme="dark"\]/, `${token} is set outside dark theme in: ${sel.trim()}`);
  }
});
