/**
 * A car make at a glance: a monogram tile in a colour that stays the same for each make. Stands in for the maker's logo
 * wherever a make is named, so people can recognise a brand by its mark before they read it. Purely decorative: the name
 * is always written next to it.
 */
const TONES = ["#2c2c2c", "#8a5a1c", "#2f6b4f", "#2e5a7d", "#6b4e8a", "#9a3b2e", "#4f5b3a", "#7a4a63"] as const;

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
  const tone = TONES[hash(name.toLowerCase()) % TONES.length];
  return (
    <span className="brand-mark" aria-hidden="true" style={{ width: size, height: size, background: tone, fontSize: Math.round(size * 0.4) }}>
      {brandInitials(name)}
    </span>
  );
}
