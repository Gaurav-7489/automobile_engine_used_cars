"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ChannelState } from "@/lib/server/channels";
import type { KnowledgeStatus } from "@/lib/server/knowledge";
import { call } from "../admin/shared";
import { Icon } from "../icons";
import { Drawer } from "../overlay";
import { Messaging } from "../settings/messaging";
import { WebsiteLink } from "../settings/website-link";
import { useScopedHref, useWorkspace } from "../workspace";

type Sheet = "website" | "messages" | null;
type Step = { key: string; title: string; says: string; icon: string; done: boolean; doneSays: string; action: { sheet: Sheet } | { href: string }; actionLabel: string };

const HIDE_KEY = "vandlabs.setupHidden";

/**
 * The guided setup on the home desk. Each step knows by itself when it is done (from the workspace's real data), so nobody ticks
 * anything by hand. Steps that have their own screen open in a side sheet here, on the same window; the rest open as a window.
 */
export function SetupJourney({ onStatus, carCount }: { onStatus?: (s: { website: boolean; channels: string[] }) => void; carCount?: number }) {
  const { state, can } = useWorkspace();
  const href = useScopedHref();
  const [knowledge, setKnowledge] = useState<KnowledgeStatus | null>(null);
  const [channels, setChannels] = useState<ChannelState[] | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [hidden, setHidden] = useState(false);
  const owner = can("settings.admin");

  const load = useCallback(async () => {
    const [k, m] = await Promise.all([
      owner ? call<KnowledgeStatus>("/api/settings/knowledge") : Promise.resolve(null),
      call<{ channels: ChannelState[] }>("/api/settings/messaging"),
    ]);
    if (k?.ok) setKnowledge(k.data);
    if (m.ok) setChannels(m.data.channels ?? []);
  }, [owner]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setHidden(window.localStorage.getItem(HIDE_KEY) === "1"); }, []);

  const websiteOn = Boolean(knowledge?.website.origin && knowledge.consent.accepted);
  const liveChannels = (channels ?? []).filter((c) => c.enabled).map((c) => c.label);
  useEffect(() => { onStatus?.({ website: websiteOn, channels: liveChannels }); }, [websiteOn, liveChannels.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!can("settings.view")) return null;

  const cars = carCount ?? state.vehicles.filter((v) => v.status !== "archived").length;
  const steps: Step[] = [
    { key: "showroom", title: "Your showroom", says: "Your name, address and phone, so customers can find you.", icon: "store", done: Boolean(state.tenant.displayName || state.tenant.name) && state.branches.length > 0, doneSays: state.tenant.displayName || state.tenant.name, action: { href: "/app/settings/business" }, actionLabel: "Check details" },
    { key: "website", title: "Connect your website", says: "We read your website so the AI can answer customers, and we bring in your cars.", icon: "link", done: websiteOn, doneSays: knowledge?.website.origin?.replace(/^https:\/\//, "") ?? "Connected", action: { sheet: "website" }, actionLabel: "Connect" },
    { key: "cars", title: "Add your cars", says: "Add a car, or let your website bring them in for you.", icon: "car", done: cars > 0, doneSays: `${cars} car${cars === 1 ? "" : "s"} added`, action: { href: "/app/inventory" }, actionLabel: "Add cars" },
    { key: "messages", title: "Answer WhatsApp and Instagram", says: "The AI replies to customers day and night, and hands them to you when needed.", icon: "message", done: liveChannels.length > 0, doneSays: liveChannels.join(", ") || "On", action: { sheet: "messages" }, actionLabel: "Turn on" },
    { key: "team", title: "Invite your team", says: "Add your sales people so every customer gets an answer.", icon: "users", done: state.team.length > 1, doneSays: `${state.team.length} people`, action: { href: "/app/settings/team" }, actionLabel: "Invite" },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;
  const current = steps.find((s) => !s.done)?.key;
  const percent = Math.round((doneCount / steps.length) * 100);

  if (hidden && !allDone) {
    return (
      <button type="button" className="setup-peek" onClick={() => { window.localStorage.removeItem(HIDE_KEY); setHidden(false); }}>
        <Ring percent={percent} size={36} /> <span>Setup is {percent}% done. <strong>Continue setup</strong></span>
      </button>
    );
  }
  if (allDone) {
    return (
      <section className="setup-done" aria-label="Setup">
        <span className="setup-done-mark" aria-hidden="true"><Icon name="check" size={22} /></span>
        <div><strong>You are all set up.</strong><span className="muted"> VandLabs is working for you in the background.</span></div>
      </section>
    );
  }

  const close = () => { setSheet(null); void load(); };
  return (
    <section className="setup" aria-labelledby="setup-h">
      <div className="setup-head">
        <Ring percent={percent} size={64} />
        <div className="setup-head-text">
          <h2 className="setup-title" id="setup-h">Let’s get your showroom ready</h2>
          <p className="muted">{doneCount} of {steps.length} done. Each step takes about two minutes.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { window.localStorage.setItem(HIDE_KEY, "1"); setHidden(true); }}>Later</button>
      </div>
      <ol className="setup-steps">
        {steps.map((step) => (
          <li key={step.key} className={`setup-step${step.done ? " is-done" : ""}${step.key === current ? " is-current" : ""}`}>
            <span className="setup-badge" aria-hidden="true">{step.done ? <Icon name="check" size={18} /> : <Icon name={step.icon} size={18} />}</span>
            <div className="setup-step-text">
              <strong>{step.title}</strong>
              <span className="muted">{step.done ? step.doneSays : step.says}</span>
            </div>
            {step.done ? <span className="setup-ok">Done</span> : "sheet" in step.action ? (
              <button type="button" className={`btn btn-sm${step.key === current ? " btn-primary" : ""}`} onClick={() => setSheet((step.action as { sheet: Sheet }).sheet)}>{step.actionLabel}</button>
            ) : (
              <Link className={`btn btn-sm${step.key === current ? " btn-primary" : ""}`} href={href(step.action.href)}>{step.actionLabel}</Link>
            )}
          </li>
        ))}
      </ol>
      <Drawer open={sheet === "website"} onClose={close} title="Connect your website" description="Type your website address, confirm it is you, then allow reading. That’s it." size="w560">
        <WebsiteLink embedded />
      </Drawer>
      <Drawer open={sheet === "messages"} onClose={close} title="Answer WhatsApp and Instagram" description="Switch on the places where customers message you. The AI answers there for you." size="w560">
        <Messaging />
      </Drawer>
    </section>
  );
}

/** A progress ring. The stroke animates when the number changes. */
export function Ring({ percent, size }: { percent: number; size: number }) {
  const r = size / 2 - 5;
  const length = 2 * Math.PI * r;
  return (
    <span className="ring" role="img" aria-label={`${percent}% done`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" />
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-fill" strokeDasharray={length} strokeDashoffset={length * (1 - percent / 100)} />
      </svg>
      {size >= 56 ? <span className="ring-text" aria-hidden="true">{percent}%</span> : null}
    </span>
  );
}
