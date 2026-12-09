"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/format";
import { visibleNav } from "@/lib/permissions";
import { sumAlertCounts } from "@/lib/selectors";
import type { Lead } from "@/lib/domain";
import { useRemote } from "../use-remote";
import { CountUp } from "../motion/count-up";
import { Icon } from "../icons";
import { useScopedHref, useWorkspace } from "../workspace";
import { SetupJourney } from "./setup-journey";

/** The places on the desk, in plain words. Each one opens as a window over the desk; only those this person may use are shown. */
const TILES: { key: string; title: string; says: string; icon: string; tone: string; size?: "feature" | "wide" }[] = [
  { key: "inventory", title: "Your cars", says: "Add, price and sell your cars. Photos, papers and price in one place.", icon: "car", tone: "green", size: "feature" },
  { key: "leads", title: "Customers", says: "Everyone who asked about a car, and who to call next", icon: "users", tone: "blue", size: "wide" },
  { key: "conversations", title: "Messages", says: "WhatsApp, Instagram and website chats", icon: "message", tone: "violet" },
  { key: "advertising", title: "Ads", says: "Show your cars to more buyers", icon: "megaphone", tone: "amber" },
  { key: "pricing", title: "Price help", says: "Find the right price for a car", icon: "tag", tone: "teal" },
  { key: "market", title: "Market prices", says: "What similar cars sell for nearby", icon: "radar", tone: "blue" },
  { key: "capital", title: "Money", says: "Profit, costs and money in cars", icon: "coins", tone: "green" },
  { key: "reports", title: "Reports", says: "How your business is doing", icon: "chart", tone: "violet" },
  { key: "settings", title: "Settings", says: "Your showroom, team and connections", icon: "gear", tone: "gray" },
];

const greeting = (hour: number) => (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

/** Home: one calm screen. What needs you, what VandLabs did on its own, setup until it is finished, and every place one tap away. */
export function Desk() {
  const { state, session, scope } = useWorkspace();
  const href = useScopedHref();
  const [auto, setAuto] = useState<{ website: boolean; channels: string[] } | null>(null);
  const allowed = new Set(visibleNav(session.role, state.entitlements).map((n) => n.key));

  // The workspace shell carries no record lists, so Home reads small summaries: stock figures and the follow-ups due.
  const overview = useRemote<{ metrics: { available: number; preparation: number; unsold: number; landedCapital: number } }>(`/api/overview?branches=${scope.ids.join(",")}`);
  const followUps = useRemote<{ leads: Lead[] }>(allowed.has("leads") ? `/api/follow-ups?branches=${scope.ids.join(",")}` : null);
  const m = overview.data?.metrics;
  const counts = sumAlertCounts(state.alertCounts, scope.ids);

  const needs = useMemo(() => {
    const due = followUps.data?.leads.length ?? 0;
    const urgent = counts.critical + counts.overdue;
    const notReady = m?.preparation ?? 0;
    return [
      { key: "due", count: due, says: due === 1 ? "customer is waiting for a call or reply" : "customers are waiting for a call or reply", href: "/app/leads", icon: "phone", tone: "blue", show: allowed.has("leads") },
      { key: "urgent", count: urgent, says: urgent === 1 ? "thing needs a quick look" : "things need a quick look", href: "/app/alerts", icon: "bell", tone: "red", show: allowed.has("alerts") },
      { key: "prep", count: notReady, says: notReady === 1 ? "car is not on sale yet" : "cars are not on sale yet", href: "/app/inventory", icon: "car", tone: "amber", show: allowed.has("inventory") },
    ].filter((n) => n.show && n.count > 0);
  }, [followUps.data, m, counts.critical, counts.overdue]); // eslint-disable-line react-hooks/exhaustive-deps

  // Until the first numbers arrive, show a shimmer rather than zeros that look like real figures.
  const loading = !overview.data;
  const stats = { onSale: m?.available ?? 0, getting: m?.preparation ?? 0, value: formatMoney(m?.landedCapital ?? 0) };

  const firstName = session.name.split(/\s+/)[0] || "there";
  const working = [
    auto?.website ? "Reading your website every day and answering customers from it" : null,
    auto?.channels.length ? `Replying to customers on ${auto.channels.join(", ")}` : null,
    stats.onSale > 0 ? `Showing ${stats.onSale} cars on your showroom page` : null,
  ].filter(Boolean) as string[];

  return (
    <div className="desk">
      <header className="hero desk-hello">
        <svg className="hero-car" viewBox="0 0 520 200" fill="none" aria-hidden="true">
          <path d="M20 150c0-18 10-30 30-34l70-14 60-46c14-10 30-16 48-16h120c20 0 36 8 50 22l44 44 52 10c18 4 26 16 26 34v18c0 8-6 14-14 14h-34a50 50 0 0 0-98 0H174a50 50 0 0 0-98 0H34c-8 0-14-6-14-14z" stroke="currentColor" strokeWidth="6" strokeLinejoin="round" />
          <circle cx="125" cy="168" r="30" stroke="currentColor" strokeWidth="6" />
          <circle cx="411" cy="168" r="30" stroke="currentColor" strokeWidth="6" />
          <path d="M196 100l40-34c8-6 18-10 28-10h50v44zM334 56h44c12 0 22 6 30 14l30 30h-104z" stroke="currentColor" strokeWidth="5" strokeLinejoin="round" />
        </svg>
        <div className="hero-grid">
          <div>
            <span className="hero-kicker"><span className="live-dot" aria-hidden="true" />{working.length ? "VandLabs is working for you" : "Your showroom, at a glance"}</span>
            <h1 className="desk-greeting" id="page-title" tabIndex={-1}>{greeting(new Date().getHours())}, <em>{firstName}</em></h1>
            <p className="desk-sub">{loading ? "Checking your showroom…" : needs.length ? `${needs.reduce((n, x) => n + x.count, 0)} things need you today. Everything else is handled.` : "Nothing needs you right now. Your cars, customers and messages are being looked after."}</p>
            <div className="hero-actions">
              {allowed.has("inventory") ? <Link className="btn hero-cta" href={href("/app/inventory")}><Icon name="plus" size={18} />Add a car</Link> : null}
              {allowed.has("leads") ? <Link className="btn" href={href("/app/leads")}><Icon name="users" size={18} />See customers</Link> : null}
            </div>
          </div>
          <dl className="hero-stats">
            <div className="hero-stat"><dt className="sr-only">Cars on sale</dt><dd><b>{loading ? <span className="stat-skel" aria-label="Loading" /> : <CountUp value={String(stats.onSale)} />}</b><span>cars on sale</span></dd></div>
            <div className="hero-stat"><dt className="sr-only">Cars getting ready</dt><dd><b>{loading ? <span className="stat-skel" aria-label="Loading" /> : <CountUp value={String(stats.getting)} />}</b><span>getting ready</span></dd></div>
            <div className="hero-stat"><dt className="sr-only">Money in cars</dt><dd><b>{loading ? <span className="stat-skel" aria-label="Loading" /> : <CountUp value={stats.value} />}</b><span>money in cars</span></dd></div>
          </dl>
        </div>
      </header>

      <SetupJourney onStatus={setAuto} carCount={m?.unsold} />

      {needs.length ? (
        <section aria-label="Needs you" className="needs">
          {needs.map((n) => (
            <Link key={n.key} href={href(n.href)} className={`need tone-${n.tone}`}>
              <span className="need-icon" aria-hidden="true"><Icon name={n.icon} size={22} /></span>
              <span className="need-count">{n.count}</span>
              <span className="need-says">{n.says}</span>
              <span className="need-go" aria-hidden="true"><Icon name="arrowRight" size={18} /></span>
            </Link>
          ))}
        </section>
      ) : (
        <section className="all-clear" aria-label="All clear">
          <span className="all-clear-mark" aria-hidden="true"><Icon name="check" size={26} /></span>
          <span>All clear. VandLabs will tell you when something needs you.</span>
        </section>
      )}

      {working.length ? (
        <section className="working" aria-labelledby="working-h">
          <h2 className="desk-h2" id="working-h"><span className="pulse-dot" aria-hidden="true" />Working for you right now</h2>
          <ul>{working.map((w) => <li key={w}><Icon name="check" size={16} />{w}</li>)}</ul>
        </section>
      ) : null}

      <section aria-labelledby="places-h">
        <h2 className="desk-h2" id="places-h">Where do you want to go?</h2>
        <div className="tiles">
          {TILES.filter((t) => allowed.has(t.key)).map((t) => {
            const nav = visibleNav(session.role, state.entitlements).find((n) => n.key === t.key)!;
            return (
              <Link key={t.key} href={href(nav.href)} className={`tile tone-${t.tone}${t.size === "feature" ? " is-wide is-feature beam" : t.size === "wide" ? " is-wide" : ""}`}>
                <span className="tile-icon" aria-hidden="true"><Icon name={t.icon} size={26} /></span>
                <strong className="tile-title">{t.title}</strong>
                <span className="tile-says">{t.says}</span>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
