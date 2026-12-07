"use client";

import { useState } from "react";
import { ARRANGEMENTS, ENTRY_KINDS, INVESTOR_KINDS, investorSummary, recordedTotals, type Investor } from "@/lib/finance-shared";
import { PAYMENT_METHODS } from "@/lib/domain";
import { formatDate, formatRupees } from "@/lib/format";
import { useRemote } from "../use-remote";
import { useToast } from "../toast";
import { Badge, Button, Check, EmptyState, ErrorPanel, FormSummary, PageHead, PanelSkeleton, SelectField, TextArea, TextField } from "../ui";
import { useWorkspace } from "../workspace";

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const blank = { id: "", name: "", kind: "Investor", phone: "", email: "", agreement: "", notes: "" };

/**
 * Investor and partner records (PRD 14). General money in and out is recorded as entered. Investments linked to a vehicle carry
 * their own agreed terms, and their settlement is calculated from those terms and the vehicle's completed sale.
 */
export function InvestorsPage() {
  const { can } = useWorkspace();
  const toast = useToast();
  const remote = useRemote<{ investors: Investor[] }>("/api/investors");
  const [edit, setEdit] = useState<typeof blank | null>(null);
  const [entryFor, setEntryFor] = useState<string | null>(null);
  const [entry, setEntry] = useState({ kind: "Contribution", amount: "", on: today(), note: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const blankInvestment = { vehicleId: "", amount: "", on: today(), arrangement: "Profit share", sharePercent: "", fixedReturn: "", bearsLoss: false, allocationPercent: "", note: "" };
  const [investFor, setInvestFor] = useState<string | null>(null);
  const [investment, setInvestment] = useState(blankInvestment);
  const [settling, setSettling] = useState<string | null>(null);
  const [payment, setPayment] = useState({ paidOn: today(), method: "", reference: "" });
  const manage = can("investors.manage");

  const post = async (url: string, body: object, done: string) => {
    setBusy(true);
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const b = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { setErrors(b?.error?.fields ?? { form: b?.error?.message ?? "Could not save." }); return false; }
    setErrors({}); toast(done); remote.reload(); return true;
  };

  if (!remote.data && remote.status !== "error") return <div className="page"><PageHead title="Investors" /><PanelSkeleton rows={4} /></div>;
  if (!remote.data) return <div className="page"><PageHead title="Investors" /><ErrorPanel title="Investor records could not load" message={remote.error} onRetry={remote.reload} /></div>;
  const list = remote.data.investors;

  return (
    <div className="page">
      <PageHead title="Investors" lead="Investors, partners and lenders, and what they have put in or taken out."
        actions={manage && !edit ? <Button variant="primary" onClick={() => { setEdit({ ...blank }); setErrors({}); }}>Add investor</Button> : undefined} />
      {edit ? (
        <section className="card stack" aria-label={edit.id ? "Edit investor" : "Add investor"}>
          <FormSummary errors={errors} />
          <div className="form-grid">
            <TextField label="Name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} error={errors.name} />
            <SelectField label="Type" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })} options={[...INVESTOR_KINDS]} error={errors.kind} />
            <TextField label="Phone" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} error={errors.phone} />
            <TextField label="Email" type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} error={errors.email} />
            <TextArea label="Arrangement" className="span-2" value={edit.agreement} onChange={(e) => setEdit({ ...edit, agreement: e.target.value })} help="In your own words, e.g. 20% partner in the Kochi branch from April 2025. Kept as written; nothing is calculated from it." />
            <TextArea label="Notes" className="span-2" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
          </div>
          <div className="row-flex"><Button variant="primary" loading={busy} onClick={async () => { if (await post("/api/investors", edit, edit.id ? "Saved." : "Investor added.")) setEdit(null); }}>Save</Button><Button onClick={() => setEdit(null)}>Cancel</Button></div>
        </section>
      ) : null}
      {list.length === 0 && !edit ? <EmptyState title="No investors recorded">If partners or investors fund the business, keep their records and contributions here, next to the operation they invested in.</EmptyState> : null}
      <div className="plan-grid">
        {list.map((inv) => {
          const totals = recordedTotals(inv);
          return (
            <article key={inv.id} className="card plan-card" aria-labelledby={`inv-${inv.id}`}>
              <div className="spread"><Badge tone={inv.archived ? "neutral" : "accent"}>{inv.archived ? "Archived" : inv.kind}</Badge>{manage ? <button type="button" className="link-btn" onClick={() => { setEdit({ id: inv.id, name: inv.name, kind: inv.kind, phone: inv.phone, email: inv.email, agreement: inv.agreement, notes: inv.notes }); setErrors({}); }}>Edit</button> : null}</div>
              <h2 className="h3" id={`inv-${inv.id}`}>{inv.name}</h2>
              <span className="meta">{[inv.phone, inv.email].filter(Boolean).join(" · ") || "No contact recorded"}</span>
              {inv.agreement ? <p className="plan-copy">{inv.agreement}</p> : null}
              <dl className="plan-facts">
                {ENTRY_KINDS.map((k) => <div key={k}><dt>{k}s recorded</dt><dd>{formatRupees(totals[k])}</dd></div>)}
              </dl>
              {inv.entries.length ? <ul className="plan-list">{[...inv.entries].reverse().slice(0, 5).map((e) => <li key={e.id}>{formatDate(e.on)} · {e.kind} {formatRupees(e.amount)}{e.note ? ` · ${e.note}` : ""}</li>)}</ul> : null}
              {inv.investments.length ? (() => { const sum = investorSummary(inv.investments); return (
                <section className="stack-sm" aria-label={`Vehicle investments of ${inv.name}`}>
                  <dl className="plan-facts">
                    <div><dt>Capital in vehicles</dt><dd>{formatRupees(sum.contributed)}</dd></div>
                    <div><dt>Currently allocated</dt><dd>{formatRupees(sum.allocated)}</dd></div>
                    <div><dt>Returns distributed</dt><dd>{formatRupees(sum.returnsDistributed)}</dd></div>
                    <div><dt>Pending settlements</dt><dd>{sum.pendingSettlements ? `${sum.pendingSettlements} · ${formatRupees(sum.pendingAmount)}` : "None"}</dd></div>
                  </dl>
                  <ul className="plan-list">{inv.investments.map((x) => (
                    <li key={x.id}>
                      <strong>{x.vehicle}</strong> · {formatRupees(x.amount)} on {formatDate(x.on)} · {x.arrangement === "Profit share" ? `${x.sharePercent}% of profit${x.bearsLoss ? ", shares losses" : ""}` : x.arrangement === "Fixed return" ? `fixed return ${formatRupees(x.fixedReturn)}` : "capital only"}{x.allocationPercent ? ` · ${x.allocationPercent}% of the car` : ""}{" "}
                      <Badge tone={x.status === "Settled" ? "neutral" : x.due ? "warn" : "accent"}>{x.status === "Active" && x.due ? "Settlement due" : x.status}</Badge>
                      {x.settlement ? <div className="meta">Sale {x.settlement.saleId}: profit {formatRupees(x.settlement.grossProfit)}. Paid {formatRupees(x.settlement.capitalReturned)} capital + {formatRupees(x.settlement.profitShare)} profit on {formatDate(x.settlement.paidOn ?? "")} by {x.settlement.method}.</div> : null}
                      {x.due ? <div className="meta">Sale {x.due.saleId} at {formatRupees(x.due.salePrice)}, total investment {formatRupees(x.due.totalInvestment)}, gross profit {formatRupees(x.due.grossProfit)}. Due: {formatRupees(x.due.capitalReturned)} capital + {formatRupees(x.due.profitShare)} profit = <strong>{formatRupees(x.due.total)}</strong>.</div> : null}
                      {x.due && manage ? (settling === x.id ? (
                        <div className="stack-sm">
                          <FormSummary errors={errors} />
                          <div className="form-grid">
                            <TextField label="Paid on" type="date" value={payment.paidOn} onChange={(e) => setPayment({ ...payment, paidOn: e.target.value })} error={errors.paidOn} />
                            <SelectField label="Paid by" value={payment.method} onChange={(e) => setPayment({ ...payment, method: e.target.value })} options={PAYMENT_METHODS.filter((m) => m !== "Credit (unpaid)")} placeholder="Choose" error={errors.method} />
                            <TextField label="Reference" value={payment.reference} onChange={(e) => setPayment({ ...payment, reference: e.target.value })} />
                          </div>
                          <div className="row-flex"><Button size="sm" variant="primary" loading={busy} onClick={async () => { if (await post(`/api/investors/${inv.id}`, { action: "settle", investmentId: x.id, ...payment }, "Settlement recorded.")) setSettling(null); }}>Record settlement of {formatRupees(x.due.total)}</Button><Button size="sm" onClick={() => setSettling(null)}>Cancel</Button></div>
                        </div>
                      ) : <div><Button size="sm" onClick={() => { setSettling(x.id); setPayment({ paidOn: today(), method: "", reference: "" }); setErrors({}); }}>Settle</Button></div>) : null}
                    </li>
                  ))}</ul>
                </section>
              ); })() : null}
              {investFor === inv.id ? (
                <div className="stack-sm">
                  <FormSummary errors={errors} />
                  <div className="form-grid">
                    <TextField label="Vehicle stock number" value={investment.vehicleId} onChange={(e) => setInvestment({ ...investment, vehicleId: e.target.value })} error={errors.vehicleId} placeholder="V-1042" />
                    <TextField label="Amount (₹)" inputMode="decimal" value={investment.amount} onChange={(e) => setInvestment({ ...investment, amount: e.target.value })} error={errors.amount} />
                    <TextField label="Date" type="date" value={investment.on} onChange={(e) => setInvestment({ ...investment, on: e.target.value })} error={errors.on} />
                    <SelectField label="Arrangement" value={investment.arrangement} onChange={(e) => setInvestment({ ...investment, arrangement: e.target.value })} options={[...ARRANGEMENTS]} error={errors.arrangement} />
                    {investment.arrangement === "Profit share" ? <TextField label="Share of profit (%)" inputMode="decimal" value={investment.sharePercent} onChange={(e) => setInvestment({ ...investment, sharePercent: e.target.value })} error={errors.sharePercent} /> : null}
                    {investment.arrangement === "Fixed return" ? <TextField label="Agreed return (₹)" inputMode="decimal" value={investment.fixedReturn} onChange={(e) => setInvestment({ ...investment, fixedReturn: e.target.value })} error={errors.fixedReturn} /> : null}
                    <TextField label="Share of the car funded (%)" inputMode="decimal" value={investment.allocationPercent} onChange={(e) => setInvestment({ ...investment, allocationPercent: e.target.value })} error={errors.allocationPercent} help="Optional" />
                    <TextField label="Note" value={investment.note} onChange={(e) => setInvestment({ ...investment, note: e.target.value })} />
                  </div>
                  {investment.arrangement === "Profit share" ? <Check label="Investor also shares losses at the same percentage" checked={investment.bearsLoss} onChange={(v) => setInvestment({ ...investment, bearsLoss: v })} help="A shared loss reduces the capital returned. The investor never owes more than they put in." /> : null}
                  <div className="row-flex"><Button size="sm" variant="primary" loading={busy} onClick={async () => { if (await post(`/api/investors/${inv.id}`, { action: "investment", ...investment, sharePercent: Number(investment.sharePercent) }, "Investment recorded.")) { setInvestFor(null); setInvestment(blankInvestment); } }}>Save investment</Button><Button size="sm" onClick={() => setInvestFor(null)}>Cancel</Button></div>
                </div>
              ) : manage && !inv.archived ? <div><Button size="sm" onClick={() => { setInvestFor(inv.id); setInvestment(blankInvestment); setEntryFor(null); setErrors({}); }}>Invest in a vehicle</Button></div> : null}
              {entryFor === inv.id ? (
                <div className="stack-sm">
                  <FormSummary errors={errors} />
                  <div className="form-grid">
                    <SelectField label="Entry" value={entry.kind} onChange={(e) => setEntry({ ...entry, kind: e.target.value })} options={[...ENTRY_KINDS]} error={errors.kind} />
                    <TextField label="Amount (₹)" inputMode="decimal" value={entry.amount} onChange={(e) => setEntry({ ...entry, amount: e.target.value })} error={errors.amount} />
                    <TextField label="Date" type="date" value={entry.on} onChange={(e) => setEntry({ ...entry, on: e.target.value })} error={errors.on} />
                    <TextField label="Note" value={entry.note} onChange={(e) => setEntry({ ...entry, note: e.target.value })} />
                  </div>
                  <div className="row-flex"><Button size="sm" variant="primary" loading={busy} onClick={async () => { if (await post(`/api/investors/${inv.id}`, entry, "Entry recorded.")) { setEntryFor(null); setEntry({ kind: "Contribution", amount: "", on: today(), note: "" }); } }}>Save entry</Button><Button size="sm" onClick={() => setEntryFor(null)}>Cancel</Button></div>
                </div>
              ) : manage ? <div><Button size="sm" onClick={() => { setEntryFor(inv.id); setErrors({}); }}>Record money in or out</Button></div> : null}
            </article>
          );
        })}
      </div>
      <p className="meta">Money in and out adds up the entries recorded here. For vehicle investments, the settlement is calculated from the terms entered for that investment and the vehicle&apos;s completed sale: gross profit is the final selling price less the vehicle&apos;s total investment. Visible to owners and finance only.</p>
    </div>
  );
}
