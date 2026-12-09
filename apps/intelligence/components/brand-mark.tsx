"use client";

import { useEffect, useState } from "react";

/**
 * A car make at a glance. Where the maker's logo is known it is drawn on a light tile; otherwise a monogram tile in a colour
 * that stays the same for each make is shown. The logo data loads on demand, so the monogram shows first and the logo follows.
 * Decorative only: the name is always written next to it.
 */
type Logos = Record<string, readonly string[]>;
const TONES = ["#2c2c2c", "#8a5a1c", "#2f6b4f", "#2e5a7d", "#6b4e8a", "#9a3b2e", "#4f5b3a", "#7a4a63"] as const;

let logosPromise: Promise<Logos> | null = null;
let logosLoaded: Logos | null = null;
function loadLogos(): Promise<Logos> {
  if (!logosPromise) logosPromise = import("../lib/brand-logos").then((m) => { logosLoaded = m.BRAND_LOGOS; return m.BRAND_LOGOS; });
  return logosPromise;
}

function hash(text: string) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

export function brandInitials(name: string) {
  const words = name.replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/[\s-]+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function BrandMark({ name, size = 26 }: { name: string; size?: number }) {
  const key = name.trim().toLowerCase();
  const [logos, setLogos] = useState<Logos | null>(logosLoaded);
  useEffect(() => { if (!logos) void loadLogos().then(setLogos); }, [logos]);
  const paths = logos && Object.prototype.hasOwnProperty.call(logos, key) ? logos[key] : null;
  if (paths) {
    return (
      <span className="brand-mark brand-logo" aria-hidden="true" style={{ width: size, height: size }}>
        <svg viewBox="0 0 24 24" width={size * 0.68} height={size * 0.68} focusable="false">
          {paths.map((d, i) => <path key={i} d={d} fill="currentColor" />)}
        </svg>
      </span>
    );
  }
  const tone = TONES[hash(key) % TONES.length];
  return (
    <span className="brand-mark" aria-hidden="true" style={{ width: size, height: size, background: tone, fontSize: Math.round(size * 0.4) }}>
      {brandInitials(name)}
    </span>
  );
}
