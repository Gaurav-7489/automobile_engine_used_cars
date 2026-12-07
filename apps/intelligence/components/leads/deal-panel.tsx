"use client";

import { useState } from "react";
import { cancelBooking, completeSale, createBooking, minimumApproved, recordOffer, setAssignmentPolicy, ASSIGNMENT_METHODS, type OfferInput } from "@/lib/actions";
import { PAYMENT_METHODS, type Lead } from "@/lib/domain";
import { formatExact, formatShortDateTime } from "@/lib/format";
import { renderTemplate, TEMPLATES } from "@/lib/templates";
import { useToast } from "../toast";
import { Badge, Button, FormSummary, Notice, RupeeField, SelectField, TextField } from "../ui";
import { useWorkspace } from "../workspace";

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/** Negotiation, booking and sale completion for a lead's vehicle (PRD 12). */
export function DealPanel({ lead }: { lead: Lead }) {
  const { state, run, can } = useWorkspace();
  const toast = useToast();
  const vehicle = state.vehicles.find((v) => v.id === lead.vehicleId);
  const [offer, setOffer] = useState<{ kind: OfferInput["kind"]; amount: string; note: string }>({ kind: "Customer offer", amount: "", note: "" });
  const [booking, setBooking] = useState({ amount: "", date: today(), paymentMethod: "", reference: "", paymentStatus: "Received" as "Received" | "Pending" });
  const [cancel, setCancel] = useState({ reason: "", refund: "" });
  const [sale, setSale] = useState({ salePrice: "", directCosts: "", closedOn: today() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (!vehicle) return null;
  const editable = can("leads.edit") && lead.stage !== "Won" && lead.stage !== "Lost";
  const neg = lead.negotiation?.vehicleId === vehicle.id ? lead.negotiation : undefined;
  const min = minimumApproved(state, vehicle);
  const confirmed = lead.booking?.status === "Confirmed" ? lead.booking : undefined;
  const heldElsewhere = state.leads.find((l) => l.id !== lead.id && l.booking?.status === "Confirmed" && l.booking.vehicleId === vehicle.id);
  const done = (ok: boolean, message: string, fields?: Record<string, string>) => { setErrors(fields ?? {}); toast(message, ok ? "ok" : "error"); };

  return (
    <section aria-labelledby="deal-h" className="stack-sm">
      <div className="spread"><h3 className="h3" id="deal-h">Negotiation and booking</h3>{confirmed ? <Badge tone="accent">Booked</Badge> : lead.booking ? <Badge>{lead.booking.status}</Badge> : null}</div>
      <dl className="kv">
        <div><dt>Asking price</dt><dd>{formatExact(vehicle.asking)}</dd></div>
        {can("price.view") ? <div><dt>Approved minimum</dt><dd>{formatExact(min)} <span className="help">({state.policy.priceFloorPercent}% of landed cost; lower needs a Manager)</span></dd></div> : null}
        {neg?.agreed ? <div><dt>Agreed price</dt><dd><strong>{formatExact(neg.agreed.amount)}</strong> · {neg.agreed.by}{neg.agreed.approvedBy ? ` · approved below minimum by ${neg.agreed.approvedBy}` : ""}</dd></div> : null}
        {lead.booking ? <div><dt>Booking</dt><dd>{lead.booking.id}: {formatExact(lead.booking.amount)} by {lead.booking.paymentMethod} ({lead.booking.paymentStatus.toLowerCase()}), {lead.booking.status.toLowerCase()}{lead.booking.cancellation ? `. Refund ${formatExact(lead.booking.cancellation.refund)}: ${lead.booking.cancellation.reason}` : ""}</dd></div> : null}
      </dl>
      {neg?.offers.length ? <ul className="timeline">{neg.offers.map((o) => <li key={o.id}><strong>{o.kind}: {formatExact(o.amount)}</strong><span>{o.note}{o.approvedBy ? ` (below minimum, approved by ${o.approvedBy})` : ""}</span><span className="meta">{o.by} · {formatShortDateTime(o.at)}</span></li>)}</ul> : null}
      {heldElsewhere && !confirmed ? <Notice tone="warn" role="status">This vehicle is booked on lead {heldElsewhere.id}.</Notice> : null}
      <FormSummary errors={errors} />
      {editable && (vehicle.status === "available" || vehicle.status === "reserved") ? (
        <div className="form-grid">
          <SelectField label="Record" value={offer.kind} onChange={(e) => setOffer({ ...offer, kind: e.target.value as OfferInput["kind"] })} options={[{ value: "Customer offer", label: "Customer offer" }, { value: "Counteroffer", label: "Our counteroffer" }, { value: "Agreed", label: "Agreed price" }]} />
          <RupeeField label="Amount" value={offer.amount} onChange={(raw) => setOffer({ ...offer, amount: raw })} error={errors.amount} placeholder="₹0" />
          <TextField label="Note" value={offer.note} onChange={(e) => setOffer({ ...offer, note: e.target.value })} placeholder="Optional" />
          <div className="field" style={{ alignSelf: "end" }}><Button onClick={() => { const r = run((s, a) => recordOffer(s, a, lead.id, offer)); done(r.ok, r.ok ? "Recorded." : r.message, r.ok ? undefined : r.fields); if (r.ok) setOffer({ ...offer, amount: "", note: "" }); }}>Save</Button></div>
        </div>
      ) : null}
      {editable && !confirmed && !heldElsewhere && vehicle.status === "available" ? (
        <details><summary>Take a booking</summary>
          <div className="form-grid mt-2">
            <RupeeField label="Booking amount" required value={booking.amount} onChange={(raw) => setBooking({ ...booking, amount: raw })} error={errors.amount} placeholder="₹0" />
            <TextField label="Date" required type="date" value={booking.date} onChange={(e) => setBooking({ ...booking, date: e.target.value })} error={errors.date} />
            <SelectField label="Paid by" required value={booking.paymentMethod} onChange={(e) => setBooking({ ...booking, paymentMethod: e.target.value })} options={PAYMENT_METHODS} placeholder="Choose" error={errors.paymentMethod} />
            <SelectField label="Payment" value={booking.paymentStatus} onChange={(e) => setBooking({ ...booking, paymentStatus: e.target.value as "Received" | "Pending" })} options={["Received", "Pending"]} />
            <TextField label="Reference" value={booking.reference} onChange={(e) => setBooking({ ...booking, reference: e.target.value })} placeholder="UPI or receipt number" />
          </div>
          <p className="help">The vehicle moves to Reserved and its campaigns pause. The booking is part of the final price, never extra revenue.</p>
          <Button variant="primary" onClick={() => { const r = run((s, a) => createBooking(s, a, lead.id, booking)); done(r.ok, r.ok ? "Booking confirmed. Vehicle reserved." : r.message, r.ok ? undefined : r.fields); }}>Confirm booking</Button>
        </details>
      ) : null}
      {editable && confirmed ? (
        <details><summary>Cancel the booking</summary>
          <div className="form-grid mt-2">
            <TextField label="Reason" required value={cancel.reason} onChange={(e) => setCancel({ ...cancel, reason: e.target.value })} error={errors.reason} />
            <RupeeField label="Refund" value={cancel.refund} onChange={(raw) => setCancel({ ...cancel, refund: raw })} error={errors.refund} placeholder="₹0" />
          </div>
          <Button variant="danger" onClick={() => { const r = run((s, a) => cancelBooking(s, a, lead.id, cancel)); done(r.ok, r.ok ? "Booking cancelled. Vehicle available again." : r.message, r.ok ? undefined : r.fields); }}>Cancel booking</Button>
        </details>
      ) : null}
      {editable && !heldElsewhere && (vehicle.status === "available" || vehicle.status === "reserved") ? (
        <details><summary>Complete the sale</summary>
          <div className="form-grid mt-2">
            <RupeeField label="Final selling price" required value={sale.salePrice} onChange={(raw) => setSale({ ...sale, salePrice: raw })} error={errors.salePrice} placeholder={neg?.agreed ? String(neg.agreed.amount / 100) : "₹0"} />
            <RupeeField label="Direct selling costs" value={sale.directCosts} onChange={(raw) => setSale({ ...sale, directCosts: raw })} error={errors.directCosts} placeholder="₹0" />
            <TextField label="Sale date" required type="date" value={sale.closedOn} onChange={(e) => setSale({ ...sale, closedOn: e.target.value })} error={errors.closedOn} />
          </div>
          <p className="help">Marks the vehicle Sold, records the sale with {lead.owner} as salesperson, converts the booking, marks this lead Won and gives other enquiries on this car a follow-up to offer alternatives.</p>
          <Button variant="primary" onClick={() => { const r = run((s, a) => completeSale(s, a, lead.id, sale)); done(r.ok, r.ok ? `Sale ${r.sale.id} recorded.` : r.message, r.ok ? undefined : r.fields); }}>Complete sale</Button>
        </details>
      ) : null}
    </section>
  );
}

/** Who has handled the lead, when and why (PRD 7.5). */
export function AssignmentHistory({ lead }: { lead: Lead }) {
  if (!lead.assignments?.length) return null;
  return (
    <section aria-labelledby="assign-h"><h3 className="h3" id="assign-h">Assignment history</h3>
      <ul className="timeline mt-2">{lead.assignments.map((a, i) => <li key={`${a.at}-${i}`}><strong>{a.from} → {a.to}</strong><span>{a.reason}</span><span className="meta">{a.by} · {formatShortDateTime(a.at)}</span></li>)}</ul>
    </section>
  );
}

/** Template picker for the message box: fills from the lead and vehicle records and names anything missing. */
export function TemplatePicker({ lead, onPick }: { lead: Lead; onPick: (text: string, marketing: boolean) => void }) {
  const { state } = useWorkspace();
  const [missing, setMissing] = useState<string[]>([]);
  return (
    <div className="stack-sm">
      <SelectField label="Template" value="" placeholder="Write your own, or choose a template" options={TEMPLATES.map((t) => ({ value: t.key, label: t.label }))} onChange={(e) => {
        const t = TEMPLATES.find((x) => x.key === e.target.value);
        if (!t) return;
        const out = renderTemplate(t.text, { lead, vehicle: state.vehicles.find((v) => v.id === lead.vehicleId) ?? null, dealer: state.tenant.displayName, branch: state.branches.find((b) => b.id === lead.branchId) });
        setMissing(out.missing);
        onPick(out.text, t.marketing);
      }} />
      {missing.length ? <Notice tone="warn" role="status">Fill in before sending: {missing.map((m) => `{${m}}`).join(", ")}. The records do not have these values.</Notice> : null}
    </div>
  );
}

/** Assignment method for new leads (PRD 7.5), shown with the follow-up rules. */
export function AssignmentSettings() {
  const { state, run, can } = useWorkspace();
  const toast = useToast();
  const current = state.policy.assignment;
  const [method, setMethod] = useState<string>(current?.method ?? "manual");
  const [responsible, setResponsible] = useState<Record<string, string>>(current?.responsible ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const allowed = can("automations.manage");
  const people = state.team.filter((m) => m.status === "Active" && ["sales", "manager", "owner"].includes(m.role)).map((m) => m.name);
  const makes = [...new Set(state.vehicles.map((v) => v.make.toLowerCase()))].sort().slice(0, 40);
  const help = ASSIGNMENT_METHODS.find((m) => m.id === method)?.help;
  return (
    <section className="card stack-sm" aria-labelledby="assignment-h">
      <h2 className="h3" id="assignment-h">Assigning new leads</h2>
      <p className="help">Applies to enquiries that arrive without an owner (website, WhatsApp, Instagram, AI assistant) and to leads added with Automatic. Only Active members of the lead&apos;s branch are chosen.</p>
      <FormSummary errors={errors} />
      <SelectField label="Method" value={method} onChange={(e) => setMethod(e.target.value)} options={ASSIGNMENT_METHODS.map((m) => ({ value: m.id, label: m.label }))} help={help} disabled={!allowed} />
      {method === "vehicle" ? <div className="form-grid">{makes.map((make) => <SelectField key={make} label={`Responsible for ${make[0].toUpperCase()}${make.slice(1)}`} value={responsible[`make:${make}`] ?? ""} placeholder="Nobody (use workload)" options={people} onChange={(e) => setResponsible((r) => ({ ...r, [`make:${make}`]: e.target.value }))} error={errors[`make:${make}`]} disabled={!allowed} />)}</div> : null}
      {method === "branch" ? <div className="form-grid">{state.branches.map((b) => <SelectField key={b.id} label={`Responsible for ${b.name}`} value={responsible[`branch:${b.id}`] ?? ""} placeholder="Nobody (use workload)" options={state.team.filter((m) => m.status === "Active" && m.branchIds.includes(b.id) && ["sales", "manager", "owner"].includes(m.role)).map((m) => m.name)} onChange={(e) => setResponsible((r) => ({ ...r, [`branch:${b.id}`]: e.target.value }))} error={errors[`branch:${b.id}`]} disabled={!allowed} />)}</div> : null}
      {allowed ? <div><Button variant="primary" onClick={() => { const r = run((s, a) => setAssignmentPolicy(s, a, { method, responsible })); setErrors(r.ok ? {} : r.fields ?? {}); toast(r.ok ? "Assignment method saved." : r.message, r.ok ? "ok" : "error"); }}>Save</Button></div> : <p className="help">Owners and Managers can change this.</p>}
    </section>
  );
}
