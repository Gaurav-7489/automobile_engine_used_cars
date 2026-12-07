/** Finance and investor vocabulary shared by the server and the pages. No server code here. */
export const EXPENSE_CATEGORIES = ["Rent", "Salaries", "Utilities", "Marketing", "Workshop and reconditioning", "Transport", "Insurance", "Office and admin", "Loan interest", "Other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export type Expense = { id: string; branchId: string; category: string; description: string; amount: number; spentOn: string; createdBy: string; createdAt: string };
export type MonthFinance = { month: string; carsSold: number; revenue: number; carCost: number; sellingCost: number; grossFromSales: number; expenses: number; byCategory: Record<string, number>; afterExpenses: number; unreconciledSales: number };

export const INVESTOR_KINDS = ["Investor", "Partner", "Lender"] as const;
export const ENTRY_KINDS = ["Contribution", "Repayment", "Payout"] as const;
export type InvestorEntry = { id: string; kind: (typeof ENTRY_KINDS)[number]; amount: number; on: string; note: string; by: string };
export type Investor = { id: string; name: string; kind: string; phone: string; email: string; agreement: string; notes: string; entries: InvestorEntry[]; archived: boolean; updatedAt: string;
  /** Vehicle-linked investments with their terms and settlements (PRD 14.2). */
  investments: InvestmentView[] };

/** Totals of what was recorded, by kind. A sum of entries, not a return or balance owed. */
export const recordedTotals = (inv: Investor) => Object.fromEntries(ENTRY_KINDS.map((k) => [k, inv.entries.filter((e) => e.kind === k).reduce((a, e) => a + e.amount, 0)])) as Record<(typeof ENTRY_KINDS)[number], number>;

/* Vehicle-linked investments (PRD 14.2–14.4) ----------------------------------------------------------------------------- */

/** How an investor is paid when the vehicle sells. Terms are entered per investment; nothing assumes one rate for everyone. */
export const ARRANGEMENTS = ["Profit share", "Fixed return", "Capital only"] as const;
export type Arrangement = (typeof ARRANGEMENTS)[number];
export type Settlement = {
  saleId: string; salePrice: number; totalInvestment: number; grossProfit: number;
  capitalReturned: number; profitShare: number; total: number;
  paidOn?: string; method?: string; reference?: string; by?: string; at?: string;
};
export type VehicleInvestment = {
  id: string; vehicleId: string; amount: number; on: string; arrangement: Arrangement;
  /** Profit share: the investor's percentage of the vehicle's gross profit (and of a loss, when bearsLoss). */
  sharePercent: number;
  /** Fixed return: the agreed amount in paise paid on top of capital. */
  fixedReturn: number;
  bearsLoss: boolean;
  /** Share of the vehicle the investor funded, where the arrangement uses one. Informational. */
  allocationPercent: number | null;
  note: string; status: "Active" | "Settled" | "Cancelled"; createdBy: string; createdAt: string; settlement?: Settlement;
};
/** An investment as the page shows it: with its vehicle, and the settlement due once that vehicle has a completed sale. */
export type InvestmentView = VehicleInvestment & { vehicle: string; vehicleStatus: string; due: Settlement | null };

/**
 * The settlement an investment's agreed terms give for one completed sale. Gross profit is the final selling price less the
 * vehicle's total investment (PRD 13.1). A loss is shared only when the investor agreed to bear it, and then reduces the
 * capital returned; the investor never owes more than they put in.
 */
export function settlementFor(inv: Pick<VehicleInvestment, "amount" | "arrangement" | "sharePercent" | "fixedReturn" | "bearsLoss">, sale: { saleId: string; salePrice: number; totalInvestment: number }): Settlement {
  const grossProfit = sale.salePrice - sale.totalInvestment;
  let share = inv.arrangement === "Profit share" ? Math.round((grossProfit * inv.sharePercent) / 100) : inv.arrangement === "Fixed return" ? inv.fixedReturn : 0;
  if (share < 0 && !inv.bearsLoss) share = 0;
  const capitalReturned = Math.max(0, inv.amount + Math.min(0, share));
  const profitShare = Math.max(0, share);
  return { ...sale, grossProfit, capitalReturned, profitShare, total: capitalReturned + profitShare };
}

/** An investor's statement totals (PRD 14.1, 14.4). */
export function investorSummary(investments: readonly InvestmentView[]) {
  const live = investments.filter((i) => i.status !== "Cancelled");
  const settled = live.filter((i) => i.status === "Settled");
  return {
    contributed: live.reduce((a, i) => a + i.amount, 0),
    allocated: live.filter((i) => i.status === "Active").reduce((a, i) => a + i.amount, 0),
    completed: settled.length,
    capitalReturned: settled.reduce((a, i) => a + (i.settlement?.capitalReturned ?? 0), 0),
    returnsDistributed: settled.reduce((a, i) => a + (i.settlement?.profitShare ?? 0), 0),
    pendingSettlements: live.filter((i) => i.status === "Active" && i.due).length,
    pendingAmount: live.filter((i) => i.status === "Active" && i.due).reduce((a, i) => a + (i.due?.total ?? 0), 0),
  };
}
