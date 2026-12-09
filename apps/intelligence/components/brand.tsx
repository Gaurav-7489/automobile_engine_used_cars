import { useId } from "react";

/**
 * The VandLabs monogram: a V and an L sharing one stroke, in brushed chrome. The thin outline in the page colour is what
 * makes the two letters read as interlocked rather than merged, so the mark works on any background.
 */
export function BrandMark({ size = 28 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`vl-chrome-${id}`} x1="0" y1="6" x2="0" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--chrome-1)" />
          <stop offset="0.42" stopColor="var(--chrome-2)" />
          <stop offset="0.5" stopColor="var(--chrome-3)" />
          <stop offset="0.62" stopColor="var(--chrome-2)" />
          <stop offset="1" stopColor="var(--chrome-4)" />
        </linearGradient>
      </defs>
      <path d="M3 7h7.6L18 30.5 25.4 7H33L22.2 41h-8.4z" fill={`url(#vl-chrome-${id})`} />
      <path d="M29.5 7h6.6v27.4H46V41H29.5z" fill={`url(#vl-chrome-${id})`} stroke="var(--canvas)" strokeWidth="1.6" paintOrder="stroke" />
    </svg>
  );
}

export function Brand({ sub = true, href }: { sub?: boolean; href?: string }) {
  const inner = (
    <>
      <BrandMark />
      <span className="brand-text">
        <span className="brand-name">VANDLABS</span>
      </span>
      {sub ? <span className="brand-sub">Automotive Intelligence</span> : null}
    </>
  );
  return href ? <a className="brand" href={href} aria-label="VandLabs home">{inner}</a> : <span className="brand">{inner}</span>;
}
