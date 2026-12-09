"use client";

import { useEffect, useState } from "react";
import { formatShortDateTime } from "@/lib/format";
import type { HeldListing, KnowledgeEntry, KnowledgeStatus } from "@/lib/server/knowledge";
import { prefillFromListing, STOCK_PREFILL_KEY } from "@/lib/stock-prefill";
import { call } from "../admin/shared";
import { Dialog } from "../overlay";
import { useToast } from "../toast";
import { Badge, Button, EmptyState, FormSummary, Notice, TextArea, TextField } from "../ui";
import { useScopedHref, useWorkspace } from "../workspace";
import { ListSkeleton } from "./settings-skeleton";

const STATUS: Record<string, { label: string; tone: "accent" | "warn" | "danger" | "neutral" }> = {
  ok: { label: "Read", tone: "accent" }, never: { label: "Not read yet", tone: "neutral" }, no_consent: { label: "Reading is off", tone: "warn" }, failed: { label: "Could not read", tone: "danger" }, no_website: { label: "No website linked", tone: "warn" },
};

/**
 * What the AI agents may tell customers about the dealership: the linked website (read daily) plus notes the owner writes.
 * Car prices and availability never come from here; the agents read those live from stock.
 */
export function Knowledge() {
  const { can } = useWorkspace();
  const inventoryHref = useScopedHref();
  const toast = useToast();
  const [data, setData] = useState<KnowledgeStatus | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<KnowledgeEntry | "new" | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const allowed = can("settings.admin");
  const load = async () => { const r = await call<KnowledgeStatus>("/api/settings/knowledge"); if (r.ok) { setData(r.data); setError(""); } else setError(r.data.error?.message ?? "Knowledge could not be loaded."); };
  useEffect(() => { if (allowed) void load(); }, [allowed]);
  if (!allowed) return <section className="card stack"><h2 className="h2">Knowledge</h2><Notice role="status">Only an owner can change what the AI tells customers.</Notice></section>;

  const refresh = async () => {
    setRefreshing(true);
    const r = await call<{ result: { status: string; pages: number; passages: number; error?: string }; status: KnowledgeStatus }>("/api/settings/knowledge", { method: "POST", body: JSON.stringify({ action: "refresh" }) });
    setRefreshing(false);
    if (!r.ok) { toast(r.data.error?.message ?? "The website was not read.", "error"); return; }
    setData(r.data.status);
    const res = r.data.result;
    toast(res.status === "ok" ? `Read ${res.pages} page${res.pages === 1 ? "" : "s"}.` : res.status === "no_website" ? "No website is linked to this workspace." : res.status === "no_consent" ? "Allow reading your website first." : res.error ?? "The website could not be read.", res.status === "ok" ? undefined : "error");
  };
  const addToStock = (l: HeldListing) => {
    window.sessionStorage.setItem(STOCK_PREFILL_KEY, JSON.stringify(prefillFromListing({ url: l.url, title: l.title, details: l.details })));
    window.location.href = inventoryHref("/app/inventory");
  };
  const accept = async () => {
    setAccepting(true);
    const r = await call<KnowledgeStatus>("/api/settings/knowledge", { method: "POST", body: JSON.stringify({ action: "consent", version: data?.consent.version }) });
    setAccepting(false);
    if (!r.ok) { toast(r.data.error?.message ?? "Reading was not allowed. Nothing was changed.", "error"); return; }
    setData(r.data);
    setAgreed(false);
    toast("Saved. VandLabs is reading your website now.");
    void refresh();
  };
  const stop = async () => {
    if (!window.confirm("Stop reading your website? The AI stops using its text at once. Your notes stay as they are.")) return;
    const r = await call<KnowledgeStatus>("/api/settings/knowledge", { method: "POST", body: JSON.stringify({ action: "revoke" }) });
    if (r.ok) { setData(r.data); toast("Reading stopped. The website’s text is out of the AI’s notes."); } else toast(r.data.error?.message ?? "Reading was not stopped.", "error");
  };
  const remove = async (e: KnowledgeEntry) => {
    if (!window.confirm(`Delete “${e.title}”? The AI stops using it at once.`)) return;
    const r = await call<KnowledgeStatus>("/api/settings/knowledge", { method: "POST", body: JSON.stringify({ action: "delete", id: e.id }) });
    if (r.ok) { setData(r.data); toast("Note deleted."); } else toast(r.data.error?.message ?? "The note was not deleted.", "error");
  };
  const w = data?.website;
  const s = w ? STATUS[w.status] ?? STATUS.never : null;
  return (
    <>
      <section className="card stack" aria-labelledby="kn-site-h">
        <div className="spread" style={{ flexWrap: "wrap" }}>
          <h2 className="h2" id="kn-site-h">Your website</h2>
          {w?.origin && data?.consent.accepted ? <Button onClick={refresh} loading={refreshing} loadingLabel="Reading website…">Read now</Button> : null}
        </div>
        <p className="muted">The AI assistant on your website chat, WhatsApp and Instagram answers questions about your dealership (address, timings, services, documents, how buying works) from your website’s pages and the notes below, and links to the page it used. It reads the website again every day. Car prices and availability always come from your live stock, never from web pages.</p>
        {error ? <Notice tone="danger" role="alert">{error} <button className="link-btn" onClick={() => void load()}>Retry</button></Notice> : null}
        {!data && !error ? <ListSkeleton rows={1} title="Loading" /> : null}
        {w && s ? (
          <div className="stack-sm">
            <div className="row-flex" style={{ flexWrap: "wrap" }}><Badge tone={s.tone}>{s.label}</Badge>{w.origin ? <code>{w.origin}</code> : null}</div>
            {w.origin && w.lastSuccessAt ? <span className="muted">{w.pages} page{w.pages === 1 ? "" : "s"}, {w.passages} passages · last read {formatShortDateTime(w.lastSuccessAt)}</span> : null}
            {w.status === "failed" && w.error ? <Notice tone="warn" role="status">{w.error}. The AI keeps using what it read last time.</Notice> : null}
            {w.origin && data?.consent.accepted ? (
              <ul className="stack-sm" style={{ margin: 0, paddingLeft: 18 }} aria-label="What we found on your website">
                <li>{w.lastSuccessAt ? `Website read: ${w.pages} page${w.pages === 1 ? "" : "s"} with text for the AI.` : "Waiting for the first read. It starts right after you allow it."}</li>
                <li>{`Car listings: ${data.listings.ready} ready to add, ${data.listings.review.length} to check.`}</li>
              </ul>
            ) : null}
            {!w.origin ? <Notice role="status">No website is linked to this workspace. VandLabs links it when your website is set up; until then the AI answers from the notes below.</Notice> : null}
          </div>
        ) : null}
        {w?.origin && data && !data.consent.accepted ? (
          <div className="stack-sm" aria-labelledby="kn-consent-h">
            <h3 className="h3" id="kn-consent-h">Allow VandLabs to read your website</h3>
            <p className="muted">Read these before you allow it. You can stop at any time.</p>
            <ul className="stack-sm">{data.consent.points.map((point) => <li key={point}>{point}</li>)}</ul>
            <label className="row-flex" style={{ alignItems: "flex-start", gap: 8 }}>
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>I am the owner or a manager of this dealership, and I allow VandLabs to read {w.origin} on these terms.</span>
            </label>
            <div><Button variant="primary" disabled={!agreed || !allowed} loading={accepting} loadingLabel="Saving…" onClick={accept}>Allow reading</Button></div>
          </div>
        ) : null}
        {w?.origin && data?.consent.accepted ? (
          <div className="row-flex" style={{ flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
            <span className="muted">Reading {w.origin} once a day{data.consent.acceptedBy ? `, allowed by ${data.consent.acceptedBy}` : ""}{data.consent.acceptedAt ? ` on ${formatShortDateTime(data.consent.acceptedAt)}` : ""}.</span>
            <Button size="sm" variant="danger" onClick={stop}>Stop reading</Button>
          </div>
        ) : null}
      </section>
      {data && w?.origin && data.consent.accepted ? (
        <section className="card stack" aria-labelledby="kn-cars-h">
          <h2 className="h2" id="kn-cars-h">Car listings from your website</h2>
          <p className="muted">
            {data.listings.ready} listing{data.listings.ready === 1 ? "" : "s"} read cleanly. VandLabs never adds a car on its own: “Add to stock” opens the form in Inventory with the details filled in, and you complete the rest and save.
          </p>
          {data.listings.readyItems.length ? (
            <ul className="stack-sm" style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {data.listings.readyItems.map((l) => (
                <li key={l.url} className="card stack-sm" style={{ padding: "12px 14px" }}>
                  <div className="spread" style={{ flexWrap: "wrap", gap: 8 }}>
                    <span><strong>{l.title || "Car listing"}</strong>{l.details.year || l.details.make ? <span className="muted">{` · ${[l.details.year, l.details.make, l.details.model].filter(Boolean).join(" ")}`}</span> : null}</span>
                    <span className="row-flex" style={{ gap: 8 }}><a href={l.url} target="_blank" rel="noopener noreferrer">Open on your website</a><Button size="sm" variant="primary" onClick={() => addToStock(l)}>Add to stock</Button></span>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          {data.listings.review.length ? (
            <div className="stack-sm">
              <h3 className="h3">Held for you to check ({data.listings.review.length})</h3>
              <p className="muted">Something on these pages did not read clearly. Check the listing on your website, then fix it there or in Inventory.</p>
              <ul className="stack-sm" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {data.listings.review.map((l) => (
                  <li key={l.url} className="card stack-sm" style={{ padding: "12px 14px" }}>
                    <div className="spread" style={{ flexWrap: "wrap", gap: 8 }}><strong>{l.title || "Car listing"}</strong><a href={l.url} target="_blank" rel="noopener noreferrer">Open on your website</a></div>
                    <ul className="muted" style={{ margin: 0, paddingLeft: 18 }}>{l.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
                  </li>
                ))}
              </ul>
            </div>
          ) : <p className="muted">Nothing is held for you right now.</p>}
          {data.listings.gone ? <p className="muted">{data.listings.gone} listing{data.listings.gone === 1 ? " is" : "s are"} no longer on your website. Nothing was sold or removed from your stock because of it.</p> : null}
        </section>
      ) : null}
      <section className="card stack" aria-labelledby="kn-notes-h">
        <div className="spread" style={{ flexWrap: "wrap" }}><h2 className="h2" id="kn-notes-h">Notes for the AI</h2><Button variant="primary" onClick={() => setEditing("new")} disabled={!data}>Add note</Button></div>
        <p className="muted">Things customers ask that your website doesn’t say, in your own words: opening hours, holidays, documents to bring, how test drives work, delivery, payment methods. Keep each note to one topic.</p>
        {data && !data.entries.length ? <EmptyState title="No notes yet">Add your opening hours first: it is the question customers ask most.</EmptyState> : null}
        {data?.entries.length ? <ul className="stack-sm" style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {data.entries.map((e) => (
            <li key={e.id} className="card stack-sm" style={{ padding: "12px 14px" }}>
              <div className="spread" style={{ flexWrap: "wrap", gap: 8 }}><strong>{e.title}</strong><span className="row-flex"><Button size="sm" onClick={() => setEditing(e)}>Edit</Button><Button size="sm" variant="danger" onClick={() => remove(e)}>Delete</Button></span></div>
              <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{e.content}</p>
              <span className="muted" style={{ fontSize: 13 }}>Updated {formatShortDateTime(e.updatedAt)}{e.createdBy ? ` by ${e.createdBy}` : ""}</span>
            </li>
          ))}
        </ul> : null}
      </section>
      {editing ? <NoteDialog entry={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={(next) => { setEditing(null); setData(next); toast("Saved. The AI uses it from now on."); }} /> : null}
    </>
  );
}

function NoteDialog({ entry, onClose, onSaved }: { entry: KnowledgeEntry | null; onClose: () => void; onSaved: (data: KnowledgeStatus) => void }) {
  const [title, setTitle] = useState(entry?.title ?? ""), [content, setContent] = useState(entry?.content ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErrors({});
    const r = await call<KnowledgeStatus>("/api/settings/knowledge", { method: "POST", body: JSON.stringify({ action: "save", id: entry?.id, title, content }) });
    setBusy(false);
    if (r.ok) { onSaved(r.data); return; }
    setErrors({ ...(r.data.error?.fields ?? {}), form: r.data.error?.message ?? "The note was not saved." });
  };
  return (
    <Dialog open onClose={onClose} dirty title={entry ? "Edit note" : "Add note"} description="The AI tells customers exactly this. Don’t include prices of specific cars; those come from your stock." footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} loadingLabel="Saving…" onClick={save}>Save</Button></>}>
      <div className="stack">
        <FormSummary errors={errors.form ? { form: errors.form } : {}} />
        <TextField label="Title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} error={errors.title} help="For example “Opening hours” or “Documents to bring”." />
        <TextArea label="What customers should be told" value={content} maxLength={2000} rows={6} onChange={(e) => setContent(e.target.value)} error={errors.content} help={`${content.length}/2000`} />
      </div>
    </Dialog>
  );
}
