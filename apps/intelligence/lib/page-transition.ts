// Page turns: moving to another page slides the old one away and the new one in, instead of a blink.
// Uses the browser's View Transitions; where they are missing, or motion is reduced, the page simply changes.

type Doc = Document & { startViewTransition?: (update: () => Promise<void>) => { finished: Promise<void> } };

let waiting: (() => void)[] = [];

/** Called by <PageTransitions /> when the router has shown a new page, so the transition can capture it. */
export function pageShown(): void {
  const done = waiting;
  waiting = [];
  for (const resolve of done) resolve();
}

/** True while a page turn is running: the window skips its own fade so the two do not play at once. */
export const turning = (): boolean => typeof document !== "undefined" && Boolean(document.documentElement.dataset.vt);

const depth = (path: string) => path.split("/").filter(Boolean).length;

/**
 * Navigates to href inside a page turn. Returns false when the turn cannot run (no support, reduced motion, another site,
 * or the same page with a different query), so the caller navigates the ordinary way.
 */
export function turnTo(href: string, push: (href: string) => void): boolean {
  const doc = document as Doc;
  const root = document.documentElement;
  if (!doc.startViewTransition || root.dataset.motion === "reduced" || root.dataset.vt) return false;
  const url = new URL(href, location.href);
  if (url.origin !== location.origin || url.pathname === location.pathname) return false;
  // Going up (back to Home, or to a section from one of its pages) turns the page the other way.
  root.dataset.vt = depth(url.pathname) < depth(location.pathname) ? "back" : "forward";
  const transition = doc.startViewTransition(() => new Promise<void>((resolve) => {
    // A slow server must not freeze the screen: after a short wait the turn finishes and the page arrives on its own.
    const timer = window.setTimeout(resolve, 700);
    waiting.push(() => { window.clearTimeout(timer); resolve(); });
    push(url.pathname + url.search + url.hash);
  }));
  void transition.finished.finally(() => { delete root.dataset.vt; });
  return true;
}
