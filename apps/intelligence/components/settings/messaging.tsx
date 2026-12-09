"use client";

import { useEffect, useRef, useState } from "react";
import type { ChannelState } from "@/lib/server/channels";
import type { InboxState } from "@/lib/server/lead-inbox";
import { formatDateTime } from "@/lib/format";
import { useRemote } from "../use-remote";
import { useToast } from "../toast";
import { Badge, Button, Notice, PanelSkeleton, TextField } from "../ui";
import { PlatformMark } from "../advertising/connections-hub";
import { useUrlState } from "../workspace";
import { Icon } from "../icons";

type Data = { channels: ChannelState[]; aiReady: boolean; aiProvider?: string; metaReady: boolean; webhookUrl: string; canManage: boolean; voiceReady: boolean; voiceToolsUrl: string; voiceWebhookUrl: string; inbox: InboxState };

const HELP: Record<string, string> = {
  website: "A chat button on your public car pages. It answers from your published cars and passes customers to your team.",
  whatsapp: "Log in with the Facebook account that owns your WhatsApp Business number. Customers who message it become leads.",
  instagram: "Log in with Facebook: the Instagram account linked to your dealership's Page answers its direct messages.",
  phone: "An AI assistant that answers your dealership number in Hindi and English, from your live stock. It announces itself and the recording, takes the caller's details, transfers to your team when asked, and logs every call on a lead with a call-back task.",
};

/** WhatsApp and Instagram connect on Meta's own login screen, like signing in to the app itself: nothing is copied or pasted. */
const LOGIN: Record<string, { href: string; label: string }> = {
  whatsapp: { href: "/api/advertising/accounts/whatsapp?back=messaging", label: "Log in with WhatsApp" },
  instagram: { href: "/api/advertising/accounts/meta?back=messaging", label: "Log in with Facebook" },
};

const OUTCOME: Record<string, string> = {
  cancelled: "The login was cancelled. Nothing changed.", forbidden: "Only an owner or manager can connect accounts.",
  unavailable: "This login is not set up for this workspace yet.", failed: "The login did not finish. Try again.",
};

/** Settings → Customer messaging: which channels the AI agent answers on. Each one is off until switched on here. */
export function Messaging() {
  const remote = useRemote<Data>("/api/settings/messaging");
  const toast = useToast();
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ externalId: "", displayName: "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const url = useUrlState();
  const flag = url.get("ads");
  const told = useRef("");
  // Back from Meta's login screen: say how it went, once.
  useEffect(() => {
    if (!flag || told.current === flag) return;
    told.current = flag;
    if (flag === "connected") toast("Connected. Customers' messages now reach your team.");
    else setError(url.get("reason") || OUTCOME[flag] || OUTCOME.failed);
  }, [flag, toast, url]);

  const save = async (channel: string, enabled: boolean, details = false) => {
    setBusy(channel); setError("");
    try {
      const r = await fetch("/api/settings/messaging", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel, enabled, ...(details ? { externalId: form.externalId, displayName: form.displayName || undefined } : {}) }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setError(b?.error?.message ?? "Could not save."); setBusy(""); return; }
      toast(enabled ? "Switched on." : "Switched off.");
      setEditing(null); setForm({ externalId: "", displayName: "" });
      remote.reload();
    } catch { setError("We could not reach the server."); }
    setBusy("");
  };

  if (!remote.data) return <PanelSkeleton rows={4} title="Customer messaging" />;
  const d = remote.data;
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h2 className="h3">Customer messaging</h2>
        <p className="muted">Where the AI assistant answers customers. It replies only from your published car records, never negotiates price, finance or bookings, and hands customers to your team when a person is needed. Every conversation is in Conversations.</p>
      </div>
      {!d.aiReady ? <Notice tone="warn" role="status">The AI provider is not set up for this workspace yet. Customers still get an acknowledgement, and every message goes to your team in Conversations.</Notice> : null}
      {error ? <Notice tone="danger" role="alert">{error}</Notice> : null}
      <div className="ad-accounts">
        {d.channels.map((c) => (
          <div key={c.channel} className={`ad-account channel-row tone-${c.channel}`}>
            {c.channel === "whatsapp" || c.channel === "instagram" ? <PlatformMark id={c.channel} size={40} /> : <span className={`channel-glyph glyph-${c.channel}`} aria-hidden="true"><Icon name={c.channel === "phone" ? "phone" : "message"} size={20} /></span>}
            <div className="channel-body">
              <strong>{c.label}</strong>
              <span className="meta">{c.enabled && c.displayName ? c.displayName : HELP[c.channel]}</span>
              {editing === c.channel && c.channel === "phone" ? (
                <div className="stack-sm mt-2">
                  <TextField label="Voice agent ID" value={form.externalId} onChange={(e) => setForm({ ...form, externalId: e.target.value.trim() })} help="Given by VandLabs when your dealership's voice agent is created." />
                  <TextField label="Number customers call" type="tel" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} placeholder="+91 484 400 0000" />
                  <p className="meta">The agent&apos;s tools call <code>{d.voiceToolsUrl}</code> and finished calls are sent to <code>{d.voiceWebhookUrl}</code>.</p>
                  <div className="row-flex"><Button variant="primary" size="sm" loading={busy === c.channel} disabled={!form.externalId || !form.displayName} onClick={() => save(c.channel, true, true)}>Switch on</Button><Button size="sm" onClick={() => setEditing(null)}>Cancel</Button></div>
                </div>
              ) : null}
            </div>
            <div className="row-flex">
              {c.enabled ? <Badge tone="accent">On</Badge> : <Badge>Off</Badge>}
              {d.canManage && editing !== c.channel ? (
                c.channel === "website" || c.configured
                  ? <Button size="sm" variant={c.enabled ? "ghost" : "primary"} loading={busy === c.channel} onClick={() => save(c.channel, !c.enabled)}>{c.enabled ? "Switch off" : "Switch on"}</Button>
                  : c.channel === "phone"
                    ? (d.voiceReady ? <Button size="sm" variant="primary" onClick={() => { setEditing(c.channel); setForm({ externalId: c.externalId, displayName: c.displayName }); }}>Connect</Button> : <span className="meta">Not available yet</span>)
                    : d.metaReady ? <a className={`btn btn-primary btn-sm login-with login-${c.channel}`} href={LOGIN[c.channel].href}>{LOGIN[c.channel].label}</a> : <span className="meta">Not available yet</span>
              ) : null}
              {d.canManage && c.configured && editing !== c.channel ? (
                c.channel === "phone"
                  ? <Button size="sm" variant="ghost" onClick={() => { setEditing(c.channel); setForm({ externalId: c.externalId, displayName: c.displayName }); }}>Change</Button>
                  : c.channel !== "website" && d.metaReady ? <a className="btn btn-ghost btn-sm" href={LOGIN[c.channel].href}>Log in again</a> : null
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {!d.canManage ? <p className="meta">Only an owner or manager can change these.</p> : null}
      {!d.metaReady ? <p className="meta">WhatsApp and Instagram become available once VandLabs enables Meta messaging for this deployment.</p> : null}
      {!d.voiceReady ? <p className="meta">AI phone calls become available once VandLabs enables voice for this deployment.</p> : null}
      <LeadInbox inbox={d.inbox} canManage={d.canManage} onChange={remote.reload} />
    </div>
  );
}

/** Settings → Customer messaging → Lead inbox: marketplace enquiry emails become leads (PRD 7.2). */
function LeadInbox({ inbox, canManage, onChange }: { inbox: InboxState; canManage: boolean; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const set = async (enabled: boolean, newAddress = false) => {
    if (newAddress && !window.confirm("Issue a new address? Emails sent to the old address will stop arriving. Update it on every marketplace.")) return;
    setBusy(true);
    const r = await fetch("/api/settings/messaging", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel: "email", enabled, newAddress }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { toast("Could not save.", "error"); return; }
    toast(newAddress ? "New address issued." : enabled ? "Lead inbox on." : "Lead inbox off.");
    onChange();
  };
  return (
    <section className="stack-sm" aria-labelledby="inbox-h">
      <div className="spread"><h2 className="h3" id="inbox-h">Lead inbox for marketplaces</h2>{inbox.enabled ? <Badge tone="accent">On</Badge> : <Badge>Off</Badge>}</div>
      <p className="muted">OLX, CarDekho, CarWale, Quikr and other marketplaces email each enquiry to you. Send those emails to your inbox address: each one becomes a lead with its source, the car when the email names it, and a first-response task. Nothing is copied from the marketplaces themselves.</p>
      {!inbox.ready ? <p className="meta">The lead inbox becomes available once VandLabs enables inbound email for this deployment.</p> : null}
      {inbox.enabled && inbox.address ? <p>Your address: <code>{inbox.address}</code>. <span className="meta">Set it as the lead email on each marketplace, or forward their lead emails to it automatically. Keep it private.</span></p> : null}
      {canManage && inbox.ready ? (
        <div className="row-flex">
          <Button size="sm" variant={inbox.enabled ? "ghost" : "primary"} loading={busy} onClick={() => set(!inbox.enabled)}>{inbox.enabled ? "Switch off" : "Switch on"}</Button>
          {inbox.enabled ? <Button size="sm" variant="ghost" loading={busy} onClick={() => set(true, true)}>Issue a new address</Button> : null}
        </div>
      ) : null}
      {inbox.recent.length ? (
        <div className="table-wrap">
          <table className="data-table dense">
            <caption className="sr-only">Recent emails received</caption>
            <thead><tr><th scope="col">Received</th><th scope="col">From</th><th scope="col">Subject</th><th scope="col">Result</th></tr></thead>
            <tbody>{inbox.recent.map((e) => (
              <tr key={e.messageId}>
                <td>{formatDateTime(e.receivedAt)}</td><td>{e.source}<div className="meta">{e.from}</div></td><td>{e.subject}</td>
                <td>{e.outcome === "lead" ? <Badge tone="accent">Lead {e.leadId}</Badge> : <Badge tone="warn">Needs a look</Badge>}<div className="meta">{e.detail}</div>
                  {e.outcome !== "lead" ? (open === e.messageId ? <pre className="meta" style={{ whiteSpace: "pre-wrap", maxWidth: 520 }}>{e.excerpt}</pre> : <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(e.messageId)}>Show email</button>) : null}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : inbox.enabled ? <p className="meta">No emails received yet.</p> : null}
    </section>
  );
}
