"use client";

import { useState } from "react";
import { assignInspection, completeInspection, decideInspection, inspectionSummary, recordVehicleExpense, voidVehicleExpense, CONDITIONS } from "@/lib/actions";
import { INSPECTION_CATEGORIES, PAYMENT_METHODS, VEHICLE_EXPENSE_CATEGORIES, type Inspection, type InspectionCondition, type Vehicle } from "@/lib/domain";
import { formatExact, formatMoney } from "@/lib/format";
import { vehicleHistory, vehicleStatement } from "@/lib/vehicle-profile";
import { useToast } from "../toast";
import { Badge, Button, FormSummary, Notice, RupeeField, SelectField, TextArea, TextField } from "../ui";
import { useWorkspace } from "../workspace";

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—");
const STATUS_TONE: Record<Inspection["status"], "neutral" | "accent" | "warn" | "danger" | "info"> = { Assigned: "info", Completed: "warn", Approved: "accent", Rejected: "danger" };

/** Uses the workspace's current copy of the vehicle so each action sees the latest version. */
function useVehicle(initial: Vehicle): Vehicle {
  const { state } = useWorkspace();
  return state.vehicles.find((v) => v.id === initial.id) ?? initial;
}

/* ---------------------------------------------------------------- Inspection (PRD 5) */

export function InspectionPanel({ vehicle: initial }: { vehicle: Vehicle }) {
  const { state, run, can, session } = useWorkspace();
  const toast = useToast();
  const v = useVehicle(initial);
  const latest = v.inspections?.[0];
  const members = state.team.filter((m) => m.status === "Active" && m.branchIds.includes(v.branchId));
  const [inspector, setInspector] = useState(members.find((m) => m.name === session.name)?.name ?? members[0]?.name ?? "");
  const [items, setItems] = useState<Record<string, { condition: InspectionCondition; notes: string }>>(() => Object.fromEntries(INSPECTION_CATEGORIES.map((c) => [c, { condition: "Not checked" as InspectionCondition, notes: "" }])));
  const [repairs, setRepairs] = useState<{ item: string; estimate: string }[]>([{ item: "", estimate: "" }]);
  const [overall, setOverall] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const editable = can("inventory.edit") && v.status !== "sold" && v.status !== "archived";

  function assign() {
    const r = run((s, a) => assignInspection(s, a, v.id, inspector));
    if (r.ok) toast(`Inspection assigned to ${inspector}.`); else toast(r.message, "error");
  }
  function submit() {
    if (!latest) return;
    const r = run((s, a) => completeInspection(s, a, v.id, latest.id, { items: INSPECTION_CATEGORIES.map((category) => ({ category, ...items[category] })), repairs, overall }));
    if (r.ok) { setErrors({}); toast("Inspection submitted for approval."); } else { setErrors(r.fields ?? {}); toast(r.message, "error"); }
  }
  function decide(approve: boolean) {
    if (!latest) return;
    const r = run((s, a) => decideInspection(s, a, v.id, latest.id, approve, note));
    if (r.ok) { setNote(""); toast(approve ? "Inspection approved." : "Inspection rejected."); } else { setErrors(r.fields ?? {}); toast(r.message, "error"); }
  }

  return (
    <div className="stack">
      {latest ? <InspectionSummary inspection={latest} /> : <p className="muted">No inspection on record. Vehicles with an inspection on record can only be made Available after it is approved.</p>}
      {editable && (!latest || latest.status === "Approved" || latest.status === "Rejected") ? (
        <div className="row-flex" style={{ alignItems: "flex-end" }}>
          <SelectField label="Inspector" value={inspector} onChange={(e) => setInspector(e.target.value)} options={members.map((m) => m.name)} placeholder={members.length ? undefined : "No one at this branch"} />
          <Button variant="primary" onClick={assign} disabled={!inspector}>{latest ? "Start a new inspection" : "Assign inspection"}</Button>
        </div>
      ) : null}
      {editable && latest?.status === "Assigned" ? (
        <div className="stack">
          <h3 className="h3">Checklist</h3>
          <FormSummary errors={errors} />
          {INSPECTION_CATEGORIES.map((category) => (
            <div key={category} className="form-grid">
              <SelectField label={category} value={items[category].condition} onChange={(e) => setItems((x) => ({ ...x, [category]: { ...x[category], condition: e.target.value as InspectionCondition } }))} options={CONDITIONS} error={errors[`items.${category}`]} />
              <TextField label={`${category} notes`} value={items[category].notes} onChange={(e) => setItems((x) => ({ ...x, [category]: { ...x[category], notes: e.target.value } }))} placeholder={items[category].condition === "Needs repair" ? "What needs repair" : "Optional"} />
            </div>
          ))}
          <h3 className="h3">Repairs needed</h3>
          {repairs.map((r, i) => (
            <div key={i} className="form-grid">
              <TextField label={`Repair ${i + 1}`} value={r.item} onChange={(e) => setRepairs((x) => x.map((y, j) => (j === i ? { ...y, item: e.target.value } : y)))} placeholder="Front brake pads" />
              <RupeeField label="Estimated cost" value={r.estimate} onChange={(raw) => setRepairs((x) => x.map((y, j) => (j === i ? { ...y, estimate: raw } : y)))} error={errors[`repairs.${i}`]} placeholder="₹0" />
            </div>
          ))}
          {errors.repairs ? <div className="field-error" role="alert">{errors.repairs}</div> : null}
          <div><Button size="sm" onClick={() => setRepairs((x) => [...x, { item: "", estimate: "" }])}>Add another repair</Button></div>
          <SelectField label="Overall condition" required value={overall} onChange={(e) => setOverall(e.target.value)} options={["Excellent", "Good", "Fair", "Poor"]} placeholder="Choose" error={errors.overall} />
          <div><Button variant="primary" onClick={submit}>Submit inspection</Button></div>
        </div>
      ) : null}
      {latest?.status === "Completed" ? (
        can("inspection.approve") ? (
          <div className="stack-sm">
            <TextArea label="Decision note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} help="Required to reject." error={errors.note} />
            <div className="row-flex"><Button variant="primary" onClick={() => decide(true)}>Approve</Button><Button onClick={() => decide(false)}>Reject</Button></div>
          </div>
        ) : <Notice role="status">Waiting for an Owner or Manager to approve this inspection.</Notice>
      ) : null}
      {(v.inspections?.length ?? 0) > 1 ? <p className="help">{(v.inspections!.length - 1)} earlier inspection(s) kept in History.</p> : null}
    </div>
  );
}

function InspectionSummary({ inspection }: { inspection: Inspection }) {
  const s = inspectionSummary(inspection);
  return (
    <div className="card tight stack-sm">
      <div className="spread"><strong>Inspection {inspection.id}</strong><Badge tone={STATUS_TONE[inspection.status]}>{inspection.status}</Badge></div>
      <dl className="kv">
        <div><dt>Inspector</dt><dd>{inspection.inspector}</dd></div>
        <div><dt>Overall condition</dt><dd>{s.overall ?? "Not yet recorded"}</dd></div>
        <div><dt>Issues found</dt><dd>{s.issues.length ? s.issues.map((i) => `${i.category}: ${i.notes}`).join("; ") : inspection.status === "Assigned" ? "—" : "None"}</dd></div>
        <div><dt>Estimated repairs</dt><dd>{formatExact(s.estimatedRepairs)}</dd></div>
        <div><dt>Completed</dt><dd>{when(inspection.completedAt)}</dd></div>
        {inspection.decidedBy ? <div><dt>{inspection.status === "Approved" ? "Approved by" : "Rejected by"}</dt><dd>{inspection.decidedBy}{inspection.decisionNote ? `: ${inspection.decisionNote}` : ""}</dd></div> : null}
      </dl>
    </div>
  );
}

/* ---------------------------------------------------------------- Expenses (PRD 4.3) */

export function ExpensesPanel({ vehicle: initial }: { vehicle: Vehicle }) {
  const { run, can } = useWorkspace();
  const toast = useToast();
  const v = useVehicle(initial);
  const blank = { amount: "", date: today(), category: "", description: "", vendor: "", paymentMethod: "", receipt: "" };
  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const allowed = (can("inventory.edit") || can("finance.record")) && v.status !== "sold" && v.status !== "archived";
  const expenses = v.expenses ?? [];

  function save() {
    const r = run((s, a) => recordVehicleExpense(s, a, v.id, form));
    if (r.ok) { setForm(blank); setErrors({}); toast("Expense recorded and added to the landed cost."); } else { setErrors(r.fields ?? {}); toast(r.message, "error"); }
  }
  function remove(id: string) {
    const reason = window.prompt("Why is this expense being removed?") ?? "";
    if (!reason.trim()) return;
    const r = run((s, a) => voidVehicleExpense(s, a, v.id, id, reason));
    if (r.ok) toast("Expense removed. It stays in the history."); else toast(r.message, "error");
  }

  return (
    <div className="stack">
      {expenses.length ? (
        <div className="table-wrap"><table className="data-table" aria-label="Vehicle expenses">
          <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Vendor</th><th>Paid by</th><th className="num">Amount</th><th>Recorded by</th>{allowed ? <th><span className="sr-only">Actions</span></th> : null}</tr></thead>
          <tbody>{expenses.map((e) => (
            <tr key={e.id} style={e.voided ? { opacity: 0.55, textDecoration: "line-through" } : undefined}>
              <td>{e.date}</td><td>{e.category}</td><td>{e.description}{e.receipt ? <span className="help"> · {e.receipt}</span> : null}</td><td>{e.vendor}</td><td>{e.paymentMethod}</td><td className="num">{formatExact(e.amount)}</td><td>{e.recordedBy}</td>
              {allowed ? <td>{e.voided ? <span className="help">Removed: {e.voided.reason}</span> : <Button size="sm" onClick={() => remove(e.id)}>Remove</Button>}</td> : null}
            </tr>
          ))}</tbody>
        </table></div>
      ) : <p className="muted">No itemised expenses yet.</p>}
      {allowed ? (
        <div className="stack-sm">
          <h3 className="h3">Record an expense</h3>
          <FormSummary errors={errors} />
          <div className="form-grid">
            <RupeeField label="Amount" required value={form.amount} onChange={(raw) => setForm((f) => ({ ...f, amount: raw }))} error={errors.amount} placeholder="₹0" />
            <TextField label="Date" required type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} error={errors.date} />
            <SelectField label="Category" required value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} options={VEHICLE_EXPENSE_CATEGORIES} placeholder="Choose" error={errors.category} />
            <SelectField label="Payment method" required value={form.paymentMethod} onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value }))} options={PAYMENT_METHODS} placeholder="Choose" error={errors.paymentMethod} />
            <TextField label="Description" required value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} error={errors.description} placeholder="Rear bumper respray" />
            <TextField label="Vendor" value={form.vendor} onChange={(e) => setForm((f) => ({ ...f, vendor: e.target.value }))} placeholder="Workshop name" />
            <TextField label="Receipt or invoice number" value={form.receipt} onChange={(e) => setForm((f) => ({ ...f, receipt: e.target.value }))} placeholder="INV-881" />
          </div>
          <p className="help">Each expense is added to the vehicle&apos;s landed cost once: repairs, painting, servicing and detailing to reconditioning; transport to transport; documents, insurance and other to fees.</p>
          <div><Button variant="primary" onClick={save}>Record expense</Button></div>
        </div>
      ) : v.status === "sold" || v.status === "archived" ? <Notice role="status">This vehicle is {v.status}; its profit is closed. Propose a correction in Money for any late cost.</Notice> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- Statement and history (PRD 4.4, 4.5, 13.1) */

export function HistoryPanel({ vehicle: initial }: { vehicle: Vehicle }) {
  const { state, can } = useWorkspace();
  const v = useVehicle(initial);
  const sale = state.sales.find((s) => s.vehicleId === v.id && s.state === "Completed");
  const st = vehicleStatement(v, sale, { campaigns: state.campaigns });
  const history = vehicleHistory(state, v.id);
  const showMoney = can("capital.view") || can("inventory.edit");
  return (
    <div className="stack">
      {showMoney ? (
        <div className="card tight">
          <h3 className="h3">Financial statement</h3>
          <dl className="kv">
            <div><dt>Purchase price</dt><dd>{formatExact(st.purchasePrice)}</dd></div>
            <div><dt>Transport, inspection and other costs</dt><dd>{formatExact(st.acquisitionExpenses)}</dd></div>
            <div><dt>Repairs</dt><dd>{formatExact(st.repairExpenses)}</dd></div>
            <div><dt>Preparation</dt><dd>{formatExact(st.preparationExpenses)}</dd></div>
            <div><dt>Documentation and insurance</dt><dd>{formatExact(st.documentationExpenses)}</dd></div>
            <div><dt><strong>Total investment</strong></dt><dd><strong>{formatExact(st.totalInvestment)}</strong></dd></div>
            <div><dt>Asking price</dt><dd>{formatExact(st.asking)}</dd></div>
            <div><dt>Final selling price</dt><dd>{st.finalPrice === null ? "Not sold" : formatExact(st.finalPrice)}</dd></div>
            <div><dt>Gross profit</dt><dd>{st.grossProfit === null ? "—" : `${formatExact(st.grossProfit)}${st.marginPct === null ? "" : ` (${st.marginPct.toFixed(1)}%)`}`}</dd></div>
            <div><dt>Marketing spend (separate)</dt><dd>{formatExact(st.marketingSpend)}{st.profitAfterMarketing !== null ? ` · after marketing ${formatMoney(st.profitAfterMarketing)}` : ""}</dd></div>
            <div><dt>Days in inventory</dt><dd>{st.daysInInventory}</dd></div>
          </dl>
        </div>
      ) : null}
      <div>
        <h3 className="h3">History</h3>
        {history.length ? (
          <ol className="stack-sm" style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {history.map((h, i) => (
              <li key={`${h.at}-${i}`} className="spread" style={{ gap: 12, alignItems: "baseline", borderBottom: "1px solid var(--border)", paddingBottom: 8 }}>
                <span><Badge tone="neutral" outline>{h.kind}</Badge> <strong>{h.title}</strong><span className="help"> · {h.detail}</span></span>
                <span className="help" style={{ whiteSpace: "nowrap" }}>{when(h.at)}</span>
              </li>
            ))}
          </ol>
        ) : <p className="muted">Nothing recorded yet.</p>}
      </div>
    </div>
  );
}
