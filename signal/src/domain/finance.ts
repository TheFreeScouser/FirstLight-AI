// Deterministic project financial position. See DATABASE_SCHEMA.md § "Financial definitions".
//
//   Committed expenditure      = Σ approved purchase-order values (including amounts already invoiced)
//   Outstanding commitment(PO) = max(0, approved value − matched actual expenditure)
//   Forecast final cost        = actual expenditure + outstanding commitments + remaining uncommitted forecast
//   Forecast variance          = approved budget − forecast final cost   (negative ⇒ forecast overspend)
//
// Treatment rules:
//   • Draft and Cancelled orders contribute nothing to committed or outstanding.
//   • Invoices matched to a Cancelled/Draft order still count as actual expenditure and are flagged.
//   • Credits are negative invoices; they reduce matched actuals on their order.
//   • If matched actuals exceed an order's value the excess is flagged (over-invoicing) and the
//     outstanding commitment is held at zero, so it can never reduce forecast final cost.
//   • Unmatched actuals (no order) count as actual expenditure and are flagged as unallocated.
//   • Records in a currency other than the project's are excluded from totals and flagged.

import type { ActualCost, CostForecast, Currency, Project, PurchaseOrder } from "./types";

export type FinanceExceptionKind =
  | "over-invoiced"
  | "unmatched-actual"
  | "invoice-on-cancelled-order"
  | "invoice-on-draft-order"
  | "currency-mismatch"
  | "duplicate-order-number"
  | "budget-not-recorded";

export interface FinanceException {
  kind: FinanceExceptionKind;
  entityType: "purchase_order" | "actual" | "forecast" | "project";
  entityId: string;
  amountMinor: number | null;
  message: string;
}

export interface OrderPosition {
  po: PurchaseOrder;
  matchedActualMinor: number;
  outstandingMinor: number;
  overInvoicedMinor: number;
}

export interface ProjectFinance {
  projectId: string;
  currency: Currency;
  approvedBudgetMinor: number | null;
  committedMinor: number;
  actualMinor: number;
  matchedActualMinor: number;
  unmatchedActualMinor: number;
  outstandingMinor: number;
  uncommittedForecastMinor: number;
  forecastFinalCostMinor: number;
  /** Budget − forecast final cost. Null when the budget is not recorded. */
  varianceMinor: number | null;
  /** Budget − committed. Null when the budget is not recorded. */
  uncommittedBudgetMinor: number | null;
  orders: OrderPosition[];
  exceptions: FinanceException[];
  /** Record IDs contributing to each total, for traceability. */
  trace: {
    committed: string[];
    actual: string[];
    outstanding: string[];
    forecast: string[];
  };
}

export function computeProjectFinance(
  project: Pick<Project, "id" | "currency" | "approvedBudgetMinor" | "name">,
  pos: PurchaseOrder[],
  actuals: ActualCost[],
  forecasts: CostForecast[],
): ProjectFinance {
  const cur = project.currency;
  const exceptions: FinanceException[] = [];
  const trace = { committed: [] as string[], actual: [] as string[], outstanding: [] as string[], forecast: [] as string[] };

  const myPos = pos.filter((p) => p.projectId === project.id);
  const myActuals = actuals.filter((a) => a.projectId === project.id);
  const myForecasts = forecasts.filter((f) => f.projectId === project.id);

  const seenNumbers = new Map<string, string>();
  for (const po of myPos) {
    const key = po.poNumber.trim().toUpperCase();
    if (seenNumbers.has(key)) {
      exceptions.push({
        kind: "duplicate-order-number",
        entityType: "purchase_order",
        entityId: po.id,
        amountMinor: po.valueMinor,
        message: `Order number ${po.poNumber} appears more than once on ${project.name}.`,
      });
    } else seenNumbers.set(key, po.id);
  }

  const validPos = myPos.filter((po) => {
    if (po.currency !== cur) {
      exceptions.push({
        kind: "currency-mismatch",
        entityType: "purchase_order",
        entityId: po.id,
        amountMinor: po.valueMinor,
        message: `Order ${po.poNumber} is in ${po.currency} but ${project.name} reports in ${cur}; it is excluded from totals until corrected.`,
      });
      return false;
    }
    return true;
  });
  const poById = new Map(validPos.map((p) => [p.id, p]));

  let actualMinor = 0;
  let matchedActualMinor = 0;
  let unmatchedActualMinor = 0;
  const matchedByPo = new Map<string, number>();

  for (const a of myActuals) {
    if (a.currency !== cur) {
      exceptions.push({
        kind: "currency-mismatch",
        entityType: "actual",
        entityId: a.id,
        amountMinor: a.amountMinor,
        message: `Invoice ${a.invoiceRef} is in ${a.currency} but ${project.name} reports in ${cur}; it is excluded from totals until corrected.`,
      });
      continue;
    }
    actualMinor += a.amountMinor;
    trace.actual.push(a.id);
    const po = a.poId ? poById.get(a.poId) : undefined;
    if (!po) {
      unmatchedActualMinor += a.amountMinor;
      exceptions.push({
        kind: "unmatched-actual",
        entityType: "actual",
        entityId: a.id,
        amountMinor: a.amountMinor,
        message: `Invoice ${a.invoiceRef}${a.supplier ? ` from ${a.supplier}` : ""} is not matched to an approved order.`,
      });
      continue;
    }
    matchedActualMinor += a.amountMinor;
    matchedByPo.set(po.id, (matchedByPo.get(po.id) ?? 0) + a.amountMinor);
    if (po.status === "Cancelled") {
      exceptions.push({
        kind: "invoice-on-cancelled-order",
        entityType: "actual",
        entityId: a.id,
        amountMinor: a.amountMinor,
        message: `Invoice ${a.invoiceRef} is matched to cancelled order ${po.poNumber}.`,
      });
    } else if (po.status === "Draft") {
      exceptions.push({
        kind: "invoice-on-draft-order",
        entityType: "actual",
        entityId: a.id,
        amountMinor: a.amountMinor,
        message: `Invoice ${a.invoiceRef} is matched to order ${po.poNumber}, which is not yet approved.`,
      });
    }
  }

  let committedMinor = 0;
  let outstandingMinor = 0;
  const orders: OrderPosition[] = [];
  for (const po of validPos) {
    const matched = matchedByPo.get(po.id) ?? 0;
    if (po.status !== "Approved") {
      orders.push({ po, matchedActualMinor: matched, outstandingMinor: 0, overInvoicedMinor: 0 });
      continue;
    }
    committedMinor += po.valueMinor;
    trace.committed.push(po.id);
    const raw = po.valueMinor - matched;
    const outstanding = Math.max(0, raw);
    const over = raw < 0 ? -raw : 0;
    if (over > 0) {
      exceptions.push({
        kind: "over-invoiced",
        entityType: "purchase_order",
        entityId: po.id,
        amountMinor: over,
        message: `Invoices matched to order ${po.poNumber} exceed its approved value.`,
      });
    }
    if (outstanding > 0) trace.outstanding.push(po.id);
    outstandingMinor += outstanding;
    orders.push({ po, matchedActualMinor: matched, outstandingMinor: outstanding, overInvoicedMinor: over });
  }

  let uncommittedForecastMinor = 0;
  for (const f of myForecasts) {
    if (f.currency !== cur) {
      exceptions.push({
        kind: "currency-mismatch",
        entityType: "forecast",
        entityId: f.id,
        amountMinor: f.amountMinor,
        message: `Forecast "${f.description}" is in ${f.currency} but ${project.name} reports in ${cur}; it is excluded from totals until corrected.`,
      });
      continue;
    }
    uncommittedForecastMinor += f.amountMinor;
    trace.forecast.push(f.id);
  }

  const forecastFinalCostMinor = actualMinor + outstandingMinor + uncommittedForecastMinor;
  const budget = project.approvedBudgetMinor;
  if (budget === null) {
    exceptions.push({
      kind: "budget-not-recorded",
      entityType: "project",
      entityId: project.id,
      amountMinor: null,
      message: `${project.name} has no approved budget recorded, so variance cannot be calculated.`,
    });
  }

  return {
    projectId: project.id,
    currency: cur,
    approvedBudgetMinor: budget,
    committedMinor,
    actualMinor,
    matchedActualMinor,
    unmatchedActualMinor,
    outstandingMinor,
    uncommittedForecastMinor,
    forecastFinalCostMinor,
    varianceMinor: budget === null ? null : budget - forecastFinalCostMinor,
    uncommittedBudgetMinor: budget === null ? null : budget - committedMinor,
    orders,
    exceptions,
    trace,
  };
}
