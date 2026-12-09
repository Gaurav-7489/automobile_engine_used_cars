"use client";

import { useEffect, useState } from "react";
import { formatShortDateTime } from "@/lib/format";
import type { KnowledgeStatus } from "@/lib/server/knowledge";
import { call } from "../admin/shared";
import { useToast } from "../toast";
import { Button, Notice } from "../ui";

/**
 * The one step that lets VandLabs read the owner's website: the consent text, then the status and the reading controls.
 * Shown on the Connect your website card (right after linking) and on the AI knowledge page. Owners only: for anyone else it shows nothing.
 */
export function SiteConsent({ onChange, refreshKey = 0 }: { onChange?: (status: KnowledgeStatus) => void; refreshKey?: number }) {
  const toast = useToast();
  const [data, setData] = useState<KnowledgeStatus | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const update = (next: KnowledgeStatus) => { setData(next); onChange?.(next); };
  useEffect(() => {
    let live = true;
    void call<KnowledgeStatus>("/api/settings/knowledge").then((r) => { if (live && r.ok) setData(r.data); });
    return () => { live = false; };
  }, [refreshKey]);

  if (!data || !data.website.origin) return null;
  const origin = data.website.origin;

  const refresh = async () => {
    setRefreshing(true);
    const r = await call<{ result: { status: string; pages: number; error?: string }; status: KnowledgeStatus }>("/api/settings/knowledge", { method: "POST", body: JSON.stringify({ action: "refresh" }) });
    setRefreshing(false);
    if (!r.ok) { toast(r.data.error?.message ?? "The website was not read.", "error"); return; }
    update(r.data.status);
    const res = r.data.result;
    toast(res.status === "ok" ? `Read ${res.pages} page${res.pages === 1 ? "" : "s"}.` : res.status === "no_consent" ? "Allow reading your website first." : res.error ?? "The website could not be read.", res.status === "ok" ? undefined : "error");
  };
  const accept = async () => {
    setAccepting(true);
    const r = await call<KnowledgeStatus>("/api/settings/knowledge", { method: "POST", body: JSON.stringify({ action: "consent", version: data.consent.version }) });
    setAccepting(false);
    if (!r.ok) { toast(r.data.error?.message ?? "Reading was not allowed. Nothing was changed.", "error"); return; }
    update(r.data);
    setAgreed(false);
    toast("Saved. VandLabs is reading your website now.");
    void refresh();
  };
  const stop = async () => {
    if (!window.confirm("Stop reading your website? The AI stops using its text at once. Your notes stay as they are.")) return;
    const r = await call<KnowledgeStatus>("/api/settings/knowledge", { method: "POST", body: JSON.stringify({ action: "revoke" }) });
    if (r.ok) { update(r.data); toast("Reading stopped. The website’s text is out of the AI’s notes."); } else toast(r.data.error?.message ?? "Reading was not stopped.", "error");
  };

  if (!data.consent.accepted) {
    return (
      <div className="stack-sm" aria-labelledby="kn-consent-h">
        <h3 className="h3" id="kn-consent-h">Allow VandLabs to read {origin}</h3>
        <p className="muted">Read these before you allow it. You can stop at any time.</p>
        <ul className="stack-sm">{data.consent.points.map((point) => <li key={point}>{point}</li>)}</ul>
        <label className="row-flex" style={{ alignItems: "flex-start", gap: 8 }}>
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>I am the owner or a manager of this dealership, and I allow VandLabs to read {origin} on these terms.</span>
        </label>
        <div><Button variant="primary" disabled={!agreed} loading={accepting} loadingLabel="Saving…" onClick={accept}>Allow reading</Button></div>
      </div>
    );
  }

  const by = data.consent.acceptedBy ? `, allowed by ${data.consent.acceptedBy}` : "";
  const at = data.consent.acceptedAt ? ` on ${formatShortDateTime(data.consent.acceptedAt)}` : "";
  return (
    <div className="stack-sm">
      <div className="row-flex" style={{ flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
        <span className="muted">Reading {origin} once a day{by}{at}.</span>
        <span className="row-flex" style={{ gap: 8 }}>
          <Button size="sm" loading={refreshing} loadingLabel="Reading…" onClick={refresh}>Read now</Button>
          <Button size="sm" variant="danger" onClick={stop}>Stop reading</Button>
        </span>
      </div>
      <ul className="stack-sm" style={{ margin: 0, paddingLeft: 18 }} aria-label="What we found on your website">
        <li>{data.website.lastSuccessAt ? `Website read: ${data.website.pages} page${data.website.pages === 1 ? "" : "s"} with text for the AI.` : "Waiting for the first read. It starts right after you allow it."}</li>
        <li>{`Car listings: ${data.listings.ready} ready to add, ${data.listings.review.length} to check.`}</li>
      </ul>
      {data.website.status === "failed" && data.website.error ? <Notice tone="warn" role="status">{data.website.error}</Notice> : null}
    </div>
  );
}
