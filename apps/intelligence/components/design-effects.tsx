"use client";

import { useEffect } from "react";

const SPOT = ".card, .tile, .kpi, .need, .setup, .login-form, .hero, .plan-card";

/**
 * Two small, page-wide touches that CSS cannot do on its own:
 *  - a soft light that follows the pointer across cards (the CSS reads --mx and --my), and
 *  - column names copied onto every table cell, so on a phone each row can become a labelled card instead of a table
 *    that scrolls sideways.
 * Both set values through the CSSOM or attributes only, so the content security policy is unaffected, and both do nothing
 * for touch-only devices or people who asked for less motion, except the table labels, which are about reading, not motion.
 */
export function DesignEffects() {
  useEffect(() => {
    let lit: HTMLElement | null = null;
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const move = (event: PointerEvent) => {
      if (!fine.matches || document.documentElement.dataset.motion === "reduced") return;
      const el = (event.target as Element | null)?.closest?.(SPOT) as HTMLElement | null;
      if (lit && lit !== el) { lit.style.removeProperty("--mx"); lit.style.removeProperty("--my"); }
      lit = el;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${event.clientX - r.left}px`);
      el.style.setProperty("--my", `${event.clientY - r.top}px`);
    };
    const leave = () => { if (lit) { lit.style.removeProperty("--mx"); lit.style.removeProperty("--my"); lit = null; } };
    document.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);

    // Labels are only needed where tables become cards (phones). Waiting a moment also lets React finish hydrating first,
    // so the server-rendered cells are not changed underneath it.
    const phone = window.matchMedia("(max-width: 720px)");
    let queued = 0;
    const label = () => {
      queued = 0;
      if (!phone.matches) return;
      for (const table of document.querySelectorAll<HTMLTableElement>("table.data-table")) {
        const heads = [...table.querySelectorAll("thead th")].map((th) => (th.textContent ?? "").replace(/\s+/g, " ").trim());
        if (!heads.length) continue;
        for (const row of table.querySelectorAll<HTMLTableRowElement>("tbody tr")) {
          let col = 0;
          for (const cell of row.cells) {
            const name = heads[col] ?? "";
            if (cell.dataset.label !== name) cell.dataset.label = name;
            col += cell.colSpan || 1;
          }
        }
      }
    };
    const observer = new MutationObserver(() => { if (!queued) queued = window.requestAnimationFrame(label); });
    observer.observe(document.body, { childList: true, subtree: true });
    const first = window.setTimeout(label, 600);
    phone.addEventListener("change", label);
    return () => {
      document.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      observer.disconnect();
      window.clearTimeout(first);
      phone.removeEventListener("change", label);
      if (queued) window.cancelAnimationFrame(queued);
    };
  }, []);
  return null;
}
