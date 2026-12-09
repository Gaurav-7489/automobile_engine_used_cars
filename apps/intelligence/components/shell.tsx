"use client";

import Link from "./link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import { Dialog } from "./overlay";
import { Menu } from "./overlay";
import { LiveEffects } from "./live-effects";
import { GlobalSearch } from "./search";
import { ToastProvider } from "./toast";
import { Button } from "./ui";
import { defaultBranchOf, useScopedHref, useUrlState, useWorkspace } from "./workspace";
import { initials } from "@/lib/format";
import { SUPPORT_EMAIL, supportMailto } from "@/lib/support";
import { navFor, ROLE_LABEL, sectionTabs, visibleNav } from "@/lib/permissions";
import { entitled } from "@/lib/entitlements";
import { ThemeToggle } from "./theme";
import { AssistantDock } from "./assistant/assistant-dock";
import { RouteLoader } from "./motion/route-loader";
import { GlassIndicator } from "./liquid-glass/glass";
import { ALL_BRANCHES } from "@/lib/fixtures/branches";
import { sumAlertCounts } from "@/lib/selectors";
import { clearRemoteCache, warm } from "@/lib/remote-cache";
import { turning } from "../lib/page-transition";
import { BrandMark } from "./brand";

/** Pointer, focus or touch on a destination starts loading its data, so it is usually ready before the click lands. */
const warmOn = (path: string) => ({ onPointerEnter: () => warm(path), onFocus: () => warm(path), onTouchStart: () => warm(path) });

const SHORTCUTS: [string, string][] = [["Ctrl / ⌘ + K", "Open global search"], ["Ctrl / ⌘ + J", "Open the assistant"], ["/", "Open global search (outside fields)"], ["Esc", "Back to Home"], ["↑ ↓ then Enter", "Select and open a search result"], ["Esc", "Close a dialog, drawer or menu"], ["← → Home End", "Move between tabs"], ["Tab / Shift + Tab", "Move through controls; focus is always visible"]];

/** A feature the dealership does not have: an explanation instead of a page that would only fail to load. */
function FeatureOff({ label, reason }: { label: string; reason: string }) {
  return (
    <div className="page"><div className="state-box" role="status">
      <h1 className="h2" id="page-title" tabIndex={-1}>{label} is not available</h1>
      <p className="muted">{reason}</p>
    </div></div>
  );
}

/** Sub-pages of the current section, as one glass segmented control at the top of the page. */
function SectionTabs({ section, pathname }: { section: string; pathname: string }) {
  const { state, session } = useWorkspace();
  const href = useScopedHref();
  const tabs = sectionTabs(section, session.role, state.entitlements);
  const host = useRef<HTMLElement>(null);
  if (!tabs.length) return null;
  const current = navFor(pathname).item?.key;
  return (
    <nav className="section-tabs" aria-label="Section" ref={host}>
      <GlassIndicator host={host} selector='a[aria-current="page"]' deps={[current, tabs.length]} />
      {tabs.map((t) => <Link key={t.key} href={href(t.href)} prefetch aria-current={current === t.key ? "page" : undefined} {...warmOn(t.href)}>{t.tab}</Link>)}
    </nav>
  );
}

function BranchSelect() {
  const { state, session, scope } = useWorkspace();
  const url = useUrlState();
  const home = defaultBranchOf(state);
  const permitted = state.branches.filter((b) => session.branchIds.includes(b.id));
  const choose = (value: string) => url.set({ branch: value === home ? null : value, cursor: null, page: null, selected: null });
  return (
    <div className="branch-select">
      <Menu label={`Branch scope: ${scope.label}`} icon="chevronDown" buttonClass="btn" align="right" text={<><span>{scope.label}</span><Icon name="chevronDown" size={16} /></>}>
        {(close) => (
          <>
            <div className="menu-label" role="presentation">Branch scope</div>
            {permitted.length > 1 ? <button role="menuitemradio" aria-checked={scope.value === ALL_BRANCHES} onClick={() => { choose(ALL_BRANCHES); close(); }}>All permitted branches</button> : null}
            {permitted.map((b) => <button key={b.id} role="menuitemradio" aria-checked={scope.value === b.id} onClick={() => { choose(b.id); close(); }}>{b.name}</button>)}
            <hr /><div className="menu-label" role="presentation">Only branches you are permitted to see are listed.</div>
          </>
        )}
      </Menu>
    </div>
  );
}

/**
 * The one-window frame. Home is the desk. Every other place opens as a window over it, with one large Home button to go back,
 * so nobody has to learn a menu. Search and the assistant sit in the top bar as one "find or ask" box.
 */
export function Shell({ children, platformAdmin = false }: { children: ReactNode; platformAdmin?: boolean }) {
  const { state, session, scope, demoState } = useWorkspace();
  const pathname = usePathname();
  const href = useScopedHref();
  const router = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const { item: navItem, section: key } = navFor(pathname);
  const gate = navItem?.feature && !entitled(state.entitlements, navItem.feature) ? navItem : null;
  const counts = sumAlertCounts(state.alertCounts, scope.ids);
  const urgent = counts.critical + counts.overdue;
  const atHome = navItem?.key === "overview";
  const parentLabel = navFor(pathname).item?.parent ? visibleNav(session.role, state.entitlements).find((n) => n.key === key)?.label : null;
  const manyBranches = state.branches.filter((b) => session.branchIds.includes(b.id)).length > 1;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setSearchOpen(true); }
      else if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey) { event.preventDefault(); setSearchOpen(true); }
      else if (event.key === "Escape" && !typing && !atHome && !document.querySelector("[role=dialog]")) router.push(href("/app/overview"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [atHome, href, router]);

  // The top bar gains a hairline and a shadow once the page scrolls under it.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Opening a window puts focus on its heading.
  useEffect(() => { const handle = window.setTimeout(() => document.getElementById("page-title")?.focus({ preventScroll: true }), 50); return () => window.clearTimeout(handle); }, [pathname]);

  const signOut = async () => { await fetch("/api/auth/logout", { method: "POST" }); clearRemoteCache(); router.push("/login"); router.refresh(); };
  const dealer = state.tenant.displayName || state.tenant.name || "VandLabs";

  return (
    <ToastProvider>
      <LiveEffects />
      <RouteLoader />
      <div className="desk-app">
        <header className={`desk-top${scrolled ? " is-scrolled" : ""}`}>
          <Link href={href("/app/overview")} className="desk-brand" aria-label={`${dealer}, go home`} {...warmOn("/app/overview")}>
            <span className="desk-brand-mark" aria-hidden="true"><BrandMark size={24} /></span>
            <span className="desk-brand-text"><strong>{dealer}</strong><span>with VandLabs</span></span>
          </Link>
          <button type="button" className="desk-find" onClick={() => setSearchOpen(true)} aria-label="Find a car or a customer, or ask anything">
            <Icon name="search" size={18} /><span className="desk-find-text">Find a car or a customer, or ask anything</span><span className="kbd hide-mobile" aria-hidden="true">/</span>
          </button>
          <div className="desk-actions">
            {manyBranches ? <div className="hide-mobile"><BranchSelect /></div> : null}
            <Link href={href("/app/alerts")} className="icon-btn" aria-label={urgent ? `Things to check: ${urgent} urgent` : "Things to check"}><Icon name="bell" />{urgent ? <span className="dot" aria-hidden="true" /> : null}</Link>
            <Menu label={`Menu for ${session.name}`} buttonClass="avatar" text={initials(session.name)} align="right">
              {(close) => (
                <>
                  <div className="menu-label" role="presentation">{session.name}<br />{ROLE_LABEL[session.role]}{demoState ? " · sample data" : ""}</div><hr />
                  <Link role="menuitem" href={href("/app/settings/business")} onClick={close}>Settings</Link>
                  <Link role="menuitem" href={href("/app/settings/security")} onClick={close}>My account and password</Link>
                  <button role="menuitem" onClick={() => { close(); setHelpOpen(true); }}>Help</button>
                  <Link role="menuitem" href="/showroom" onClick={close}>My public showroom</Link>
                  <Link role="menuitem" href="/install" onClick={close}>Install the app</Link>
                  {platformAdmin ? <Link role="menuitem" href="/admin" onClick={close}>VandLabs admin console</Link> : null}
                  <div className="menu-row" role="presentation"><ThemeToggle /></div>
                  <button role="menuitem" onClick={signOut}><Icon name="logout" size={18} />Sign out</button>
                </>
              )}
            </Menu>
          </div>
        </header>
        <main className="desk-main" id="content" tabIndex={-1}>
          {atHome ? (
            <div key={pathname} className="desk-enter">{children}</div>
          ) : (
            <section className="window" key={key} aria-label={navItem?.label ?? "Window"}>
              <div className="window-bar">
                <Link href={href("/app/overview")} className="window-home" {...warmOn("/app/overview")}><Icon name="chevronLeft" size={20} />Home</Link>
                {parentLabel && key !== "overview" ? <span className="window-crumb">{parentLabel}</span> : null}
              </div>
              <SectionTabs section={key} pathname={pathname} />
              <div key={pathname} className={`window-body${turning() ? "" : " route-enter"}`}>{gate ? <FeatureOff label={gate.label} reason={state.entitlements!.features[gate.feature!].reason} /> : children}</div>
            </section>
          )}
        </main>
      </div>
      {entitled(state.entitlements, "assistant") ? <AssistantDock /> : null}
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
      <Dialog open={helpOpen} onClose={() => setHelpOpen(false)} title="Help" description="We are here for you." footer={<Button variant="primary" onClick={() => setHelpOpen(false)}>Close</Button>}>
        <section className="help-contact stack" aria-labelledby="help-contact-title">
          <h3 className="h3" id="help-contact-title">Talk with us</h3>
          <p className="muted">Stuck, or something looks wrong? Write to <a className="accent-text" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. A real person reads every message.</p>
          <div className="row-flex">
            <a className="btn btn-sm" href={supportMailto("Problem report", `Page: ${typeof window === "undefined" ? "" : window.location.pathname}\nWhat happened:\n\nWhat I expected:\n`)}>Report a problem</a>
            <a className="btn btn-sm" href={supportMailto("Talk with VandLabs")}>Talk with us</a>
          </div>
        </section>
        <details className="help-shortcuts"><summary>Keyboard shortcuts</summary><dl className="kv">{SHORTCUTS.map(([k, v]) => <div key={k}><dt>{v}</dt><dd><span className="kbd">{k}</span></dd></div>)}</dl></details>
      </Dialog>
    </ToastProvider>
  );
}
