import type { Campaign, Lead, Sale, Vehicle } from "./domain";
import { landedCost, marginPercent, stockAgeDays } from "./finance";
import type { WorkspaceState } from "./state";

/**
 * The vehicle as one connected record (PRD 4.4, 4.5, 13.1): its financial statement and its whole lifecycle, built only from
 * recorded data. Nothing here is estimated.
 */

export type VehicleStatement = {
  purchasePrice: number; acquisitionExpenses: number; repairExpenses: number; preparationExpenses: number; documentationExpenses: number;
  totalInvestment: number; asking: number | null; finalPrice: number | null; directSellingCosts: number | null;
  grossProfit: number | null; marginPct: number | null; daysInInventory: number; recordedExpenses: number;
  /** Advertising spend reported for this vehicle's campaigns. Shown separately; not part of total investment (PRD 4.4). */
  marketingSpend: number;
  /** Gross profit after this vehicle's marketing spend, for dealerships that allocate it per vehicle. */
  profitAfterMarketing: number | null;
};

const REPAIR = new Set(["Repairs", "Mechanical work", "Painting"]);
const DOCUMENTS = new Set(["Documentation", "Insurance"]);

/** Total Vehicle Investment = purchase price + every recorded vehicle cost. Gross Vehicle Profit = final selling price − total investment. */
export function vehicleStatement(v: Vehicle, sale: Sale | undefined, options: { asOf?: string; campaigns?: readonly Campaign[] } = {}): VehicleStatement {
  const live = (v.expenses ?? []).filter((e) => !e.voided);
  const sum = (set: Set<string>) => live.filter((e) => set.has(e.category)).reduce((a, e) => a + e.amount, 0);
  const totalInvestment = landedCost(v.costs);
  const repairs = sum(REPAIR);
  const documentation = sum(DOCUMENTS);
  const completed = sale && sale.state === "Completed" ? sale : undefined;
  const finalPrice = completed ? completed.salePrice : null;
  const grossProfit = finalPrice === null ? null : finalPrice - totalInvestment;
  const marketingSpend = (options.campaigns ?? []).filter((c) => c.vehicleId === v.id).reduce((a, c) => a + (c.metrics?.spend ?? 0), 0);
  return {
    purchasePrice: v.costs.acquisition,
    // The lines below add up exactly to totalInvestment: itemised expenses were added to the ledger, so they are shown inside it, not on top.
    acquisitionExpenses: v.costs.transport + v.costs.inspection + v.costs.fees - documentation,
    repairExpenses: repairs, preparationExpenses: Math.max(0, v.costs.refurbishment - repairs), documentationExpenses: documentation,
    totalInvestment, asking: v.asking, finalPrice, directSellingCosts: completed ? completed.directCosts : null,
    grossProfit, marginPct: grossProfit === null || finalPrice === null ? null : marginPercent(grossProfit, finalPrice),
    daysInInventory: options.asOf ? stockAgeDays(v, options.asOf) : stockAgeDays(v), recordedExpenses: live.reduce((a, e) => a + e.amount, 0),
    marketingSpend, profitAfterMarketing: grossProfit === null ? null : grossProfit - marketingSpend,
  };
}

export type HistoryEntry = { at: string; kind: "Registered" | "Status" | "Inspection" | "Expense" | "Price" | "Campaign" | "Enquiry" | "Negotiation" | "Booking" | "Sale" | "Audit"; title: string; detail: string; ref?: string };

/** Every recorded event for one vehicle, newest first. */
export function vehicleHistory(state: WorkspaceState, id: string): HistoryEntry[] {
  const v = state.vehicles.find((x) => x.id === id);
  if (!v) return [];
  const out: HistoryEntry[] = [{ at: v.acquiredAt, kind: "Registered", title: "Acquired", detail: `${v.year} ${v.make} ${v.model} ${v.variant}. Purchase ${v.costs.acquisition / 100} rupees.` }];
  for (const s of v.statusLog ?? []) out.push({ at: s.at, kind: "Status", title: `${s.from} → ${s.to}`, detail: `${s.by}${s.note ? `: ${s.note}` : ""}` });
  for (const i of v.inspections ?? []) {
    out.push({ at: i.assignedAt, kind: "Inspection", title: `Inspection ${i.id} assigned`, detail: `To ${i.inspector} by ${i.assignedBy}`, ref: i.id });
    if (i.completedAt) out.push({ at: i.completedAt, kind: "Inspection", title: `Inspection ${i.id} completed`, detail: `${i.overall ?? ""}, ${i.items.filter((x) => x.condition === "Needs repair").length} issue(s)`, ref: i.id });
    if (i.decidedAt) out.push({ at: i.decidedAt, kind: "Inspection", title: `Inspection ${i.id} ${i.status.toLowerCase()}`, detail: `${i.decidedBy}${i.decisionNote ? `: ${i.decisionNote}` : ""}`, ref: i.id });
  }
  for (const e of v.expenses ?? []) out.push({ at: e.recordedAt, kind: "Expense", title: `${e.category}${e.voided ? " (removed)" : ""}`, detail: `${e.description}, ${e.vendor}, ${e.amount / 100} rupees`, ref: e.id });
  for (const r of state.priceRequests.filter((p) => p.vehicleId === id)) for (const h of r.history) out.push({ at: h.at, kind: "Price", title: `Price ${r.id}: ${h.action}`, detail: `${h.actor}${h.detail ? `: ${h.detail}` : ""}`, ref: r.id });
  for (const c of state.campaigns.filter((x) => x.vehicleId === id)) for (const h of c.history) out.push({ at: h.at, kind: "Campaign", title: `${c.name}: ${h.action}`, detail: h.actor, ref: c.id });
  for (const l of state.leads.filter((x) => x.vehicleId === id)) {
    out.push({ at: l.createdAt, kind: "Enquiry", title: `Enquiry ${l.id}`, detail: `${l.name} via ${l.source}, now ${l.stage}`, ref: l.id });
    for (const o of l.negotiation?.offers ?? []) out.push({ at: o.at, kind: "Negotiation", title: `${o.kind} (${l.id})`, detail: `${o.amount / 100} rupees by ${o.by}`, ref: l.id });
    if (l.booking) out.push({ at: l.booking.createdAt, kind: "Booking", title: `Booking ${l.booking.id} (${l.booking.status})`, detail: `${l.booking.amount / 100} rupees, ${l.booking.paymentMethod}`, ref: l.id });
  }
  for (const s of state.sales.filter((x) => x.vehicleId === id)) out.push({ at: s.closedAt, kind: "Sale", title: `Sale ${s.id} (${s.state})`, detail: `${s.salePrice / 100} rupees${s.salesperson ? ` by ${s.salesperson}` : ""}`, ref: s.id });
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/* ---------------------------------------------------------------- Customers (PRD 6) */

export type Customer = {
  id: string; name: string; phone: string; email?: string; branches: string[]; sources: string[];
  leads: Pick<Lead, "id" | "vehicleId" | "stage" | "owner" | "createdAt" | "source">[]; purchases: string[]; lastContactAt: string; marketingConsent: boolean;
};

const digits = (s: string) => s.replace(/\D/g, "").slice(-10);
/** A stable reference that does not reveal the phone number or email it was derived from (FNV-1a, 32-bit). */
const ref = (key: string) => { let h = 0x811c9dc5; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0; return `CU-${h.toString(16).toUpperCase().padStart(8, "0")}`; };

/**
 * One profile per customer, matched on phone number (then email), with every enquiry kept separate under it. Leads merged into
 * another record are not counted twice.
 */
export function customerDirectory(leads: readonly Lead[]): Customer[] {
  const byKey = new Map<string, Customer>();
  for (const l of [...leads].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (l.lostReason?.startsWith("Merged into")) continue;
    const key = digits(l.contactFull).length >= 8 ? `p:${digits(l.contactFull)}` : l.email ? `e:${l.email.toLowerCase()}` : `l:${l.id}`;
    const existing = byKey.get(key);
    const entry = { id: l.id, vehicleId: l.vehicleId, stage: l.stage, owner: l.owner, createdAt: l.createdAt, source: l.source };
    if (!existing) {
      byKey.set(key, { id: ref(key), name: l.name, phone: l.contactMasked, email: l.email, branches: [l.branchId], sources: [l.source], leads: [entry], purchases: l.saleId ? [l.saleId] : [], lastContactAt: l.lastTouchAt, marketingConsent: l.consent.marketing });
      continue;
    }
    existing.leads.push(entry);
    if (l.name && l.name !== "Unnamed lead") existing.name = l.name;
    if (l.email) existing.email = l.email;
    if (!existing.branches.includes(l.branchId)) existing.branches.push(l.branchId);
    if (!existing.sources.includes(l.source)) existing.sources.push(l.source);
    if (l.saleId) existing.purchases.push(l.saleId);
    if (l.lastTouchAt > existing.lastContactAt) existing.lastContactAt = l.lastTouchAt;
    existing.marketingConsent = l.consent.marketing;
  }
  return [...byKey.values()].sort((a, b) => b.lastContactAt.localeCompare(a.lastContactAt));
}
