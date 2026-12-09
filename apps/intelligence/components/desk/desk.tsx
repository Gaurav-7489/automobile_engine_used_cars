"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { visibleNav } from "@/lib/permissions";
import { Icon } from "../icons";
import { useScopedHref, useWorkspace } from "../workspace";
import { SetupJourney } from "./setup-journey";

/** The places on the desk, in plain words. Each one opens as a window over the desk; only those this person may use are shown. */
const TILES: { key: string; title: string; says: string; icon: string; tone: string }[] = [
  { key: "inventory", title: "Your cars", says: "Add, price and sell your cars", icon: "car", tone: "green" },
  { key: "leads", title: "Customers", says: "People who asked about a car", icon: "users", tone: "blue" },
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
  const inScope = (branchId: string) => scope.ids.includes(branchId);

  const needs = useMemo(() => {
    const now = Date.now();
    const leads = state.leads.filter((l) => inScope(l.branchId));
    const fresh = leads.filter((l) => l.stage === "New").length;
    const due = leads.reduce((n, l) => n + l.tasks.filter((t) => !t.done && new Date(t.dueAt).getTime() <= now + 12 * 3600_000).length, 0);
    const urgent = state.alerts.filter((a) => a.status === "Open" && (a.severity === "Critical" || a.severity === "Overdue")).length;
    const notReady = state.vehicles.filter((v) => inScope(v.branchId) && v.status === "preparation").length;
    return [
      { key: "fresh", count: fresh, says: fresh === 1 ? "new customer is waiting for a reply" : "new customers are waiting for a reply", href: "/app/leads", icon: "users", tone: "blue", show: allowed.has("leads") },
      { key: "due", count: due, says: due === 1 ? "call or follow-up is due today" : "calls or follow-ups are due today", href: "/app/leads", icon: "phone", tone: "amber", show: allowed.has("leads") },
      { key: "urgent", count: urgent, says: urgent === 1 ? "thing needs a quick look" : "things need a quick look", href: "/app/alerts", icon: "bell", tone: "red", show: allowed.has("alerts") },
      { key: "prep", count: notReady, says: notReady === 1 ? "car is not on sale yet" : "cars are not on sale yet", href: "/app/inventory", icon: "car", tone: "green", show: allowed.has("inventory") },
    ].filter((n) => n.show && n.count > 0);
  }, [state, scope.ids.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  const firstName = session.name.split(/\s+/)[0] || "there";
  const working = [
    auto?.website ? "Reading your website every day and answering customers from it" : null,
    auto?.channels.length ? `Replying to customers on ${auto.channels.join(", ")}` : null,
    state.vehicles.some((v) => v.status === "available") ? "Showing your cars on your showroom page" : null,
  ].filter(Boolean) as string[];

  return (
    <div className="desk">
      <header className="desk-hello">
        <h1 className="desk-greeting" id="page-title" tabIndex={-1}>{greeting(new Date().getHours())}, {firstName}</h1>
        <p className="desk-sub">{needs.length ? "Here is what needs you today." : "Nothing needs you right now. Enjoy your day."}</p>
      </header>

      <SetupJourney onStatus={setAuto} />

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
        <h2 className="desk-h2" id="places-h">Open</h2>
        <div className="tiles">
          {TILES.filter((t) => allowed.has(t.key)).map((t) => {
            const nav = visibleNav(session.role, state.entitlements).find((n) => n.key === t.key)!;
            return (
              <Link key={t.key} href={href(nav.href)} className={`tile tone-${t.tone}`}>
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
