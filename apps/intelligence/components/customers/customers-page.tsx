"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { formatDateTime } from "@/lib/format";
import type { Customer } from "@/lib/vehicle-profile";
import { RemotePanel } from "../panel";
import { Badge, Button, EmptyState, PageHead, TextField } from "../ui";
import { useRemote } from "../use-remote";
import { useScopedHref, useUrlState, useWorkspace } from "../workspace";

type Page = { customers: Customer[]; total: number; page: number; size: number; capped: boolean };

/** One profile per customer, with every enquiry they made kept separate under it (PRD 6). */
export function CustomersPage() {
  const { scope, state } = useWorkspace();
  const url = useUrlState();
  const href = useScopedHref();
  const q = url.get("q", "");
  const page = Number(url.get("page", "1")) || 1;
  const [draft, setDraft] = useState(q);
  const [open, setOpen] = useState<string | null>(null);
  const remote = useRemote<Page>(`/api/customers?${new URLSearchParams({ q, page: String(page), branches: scope.ids.join(",") })}`);
  const branch = (id: string) => state.branches.find((b) => b.id === id)?.name ?? id;
  const data = remote.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  return (
    <div className="page">
      <PageHead title="Customer profiles" lead="Each customer once, matched on phone number (then email). Every enquiry stays a separate lead; nothing is merged automatically." />
      <form className="row-flex" onSubmit={(e) => { e.preventDefault(); url.set({ q: draft.trim() || null, page: null }); }}>
        <TextField label="Search" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Name, email or last digits of phone" />
        <div className="field" style={{ alignSelf: "end" }}><Button type="submit">Search</Button></div>
      </form>
      <RemotePanel title="Customers" remote={remote} rows={8}>
        {data ? (
          !data.customers.length ? <EmptyState title={q ? "No customers match" : "No customers yet"}>Customers appear here once a lead is added or an enquiry arrives.</EmptyState> : (
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Customer profiles, {data.total} in total</caption>
                <thead><tr><th scope="col">Customer</th><th scope="col">Phone</th><th scope="col">Enquiries</th><th scope="col">Sources</th><th scope="col">Branches</th><th scope="col">Purchases</th><th scope="col">Last contact</th></tr></thead>
                <tbody>
                  {data.customers.map((cu) => (
                    <Fragment key={cu.id}>
                      <tr>
                        <td><button type="button" className="btn btn-ghost btn-sm" aria-expanded={open === cu.id} onClick={() => setOpen(open === cu.id ? null : cu.id)}>{cu.name}</button>{cu.email ? <div className="meta">{cu.email}</div> : null}</td>
                        <td>{cu.phone || <span className="muted">Not recorded</span>}</td>
                        <td>{cu.leads.length}</td>
                        <td>{cu.sources.join(", ")}</td>
                        <td>{cu.branches.map(branch).join(", ")}</td>
                        <td>{cu.purchases.length ? <Badge tone="accent">{cu.purchases.length}</Badge> : "None"}</td>
                        <td>{formatDateTime(cu.lastContactAt)}{cu.marketingConsent ? null : <div className="meta">No marketing consent</div>}</td>
                      </tr>
                      {open === cu.id ? (
                        <tr><td colSpan={7}>
                          <ul className="timeline">{cu.leads.map((l) => <li key={l.id}><strong><Link href={href(`/app/leads?lead=${encodeURIComponent(l.id)}`)}>{l.id}</Link> · {l.vehicleId ?? "Unspecified interest"}</strong><span>{l.stage} · {l.owner} · {l.source}</span><span className="meta">{formatDateTime(l.createdAt)}</span></li>)}</ul>
                        </td></tr>
                      ) : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              <div className="spread mt-2">
                <span className="meta">{data.total} customer{data.total === 1 ? "" : "s"}{data.capped ? " (from the newest 5,000 leads)" : ""}</span>
                <div className="row-flex">
                  <Button size="sm" disabled={page <= 1} onClick={() => url.set({ page: page - 1 > 1 ? String(page - 1) : null })}>Previous</Button>
                  <span className="meta">Page {page} of {pages}</span>
                  <Button size="sm" disabled={page >= pages} onClick={() => url.set({ page: String(page + 1) })}>Next</Button>
                </div>
              </div>
            </div>
          )
        ) : null}
      </RemotePanel>
    </div>
  );
}
