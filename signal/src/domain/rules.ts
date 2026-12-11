// Local rules engine. Produces findings that are fully supported by the records passed in:
// every sentence is assembled from stored values, and every finding links to its source record.
// Findings have a stable `key` (one finding per rule per record, so no duplicates) and a
// `fingerprint` of the evidence, so an accepted finding reappears only if the evidence changes.

import { addDays, describeDue, diffDays, fmtDayMonth, fmtShort } from "./dates";
import { computeProjectFinance, type ProjectFinance } from "./finance";
import { fmtMoney } from "./money";
import { isActive } from "./status";
import type {
  Action,
  ActualCost,
  CostForecast,
  Decision,
  Milestone,
  MilestoneDateChange,
  Project,
  PurchaseOrder,
  Risk,
  RuleThresholds,
} from "./types";
import { riskBand, riskScore } from "./risk";

export type Severity = "critical" | "warning" | "info";
export type FindingCategory = "schedule" | "finance" | "actions" | "decisions" | "freshness" | "data-quality";

export interface Finding {
  key: string;
  fingerprint: string;
  rule: string;
  severity: Severity;
  category: FindingCategory;
  projectId: string | null;
  title: string;
  whatChanged: string;
  whyItMatters: string;
  owner: string | null;
  date: string | null;
  evidence: string[];
  nextAction: string;
  source: { entityType: string; entityId: string };
}

export interface PendingReview {
  entityType: string;
  entityId: string;
  projectId: string | null;
  field: string;
  label: string;
  sourceFile: string | null;
  sourceSheet: string | null;
  sourceRow: number | null;
  reason: "cached-formula" | "unknown-formula-value";
}

export interface PortfolioData {
  today: string;
  thresholds: RuleThresholds;
  projects: Project[];
  milestones: Milestone[];
  dateChanges: MilestoneDateChange[];
  actions: Action[];
  decisions: Decision[];
  purchaseOrders: PurchaseOrder[];
  actuals: ActualCost[];
  forecasts: CostForecast[];
  risks: Risk[];
  pendingReviews: PendingReview[];
  /** Forecast final cost per project in the last approved report, for change detection. */
  previousFfc?: Record<string, number>;
}

export interface RulesResult {
  findings: Finding[];
  finance: Map<string, ProjectFinance>;
}

function fp(parts: unknown[]): string {
  // Small deterministic hash (FNV-1a) of the evidence values.
  let h = 0x811c9dc5;
  const s = JSON.stringify(parts);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

export function runRules(data: PortfolioData): RulesResult {
  const t = data.thresholds;
  const today = data.today;
  const findings: Finding[] = [];
  const finance = new Map<string, ProjectFinance>();
  const projById = new Map(data.projects.map((p) => [p.id, p]));
  const live = data.projects.filter((p) => !p.archivedAt);
  const liveIds = new Set(live.map((p) => p.id));
  const activeIds = new Set(live.filter(isActive).map((p) => p.id));

  for (const p of live) {
    finance.set(p.id, computeProjectFinance(p, data.purchaseOrders, data.actuals, data.forecasts));
  }

  // 1. Milestone slippage (forecast vs baseline) and linked decisions. One finding per project,
  //    on the earliest slipped milestone; later knock-on slips are listed as evidence, not repeated.
  const slippedByProject = new Map<string, Milestone[]>();
  for (const m of data.milestones) {
    const p = projById.get(m.projectId);
    if (!p || !activeIds.has(p.id)) continue;
    if (m.status === "Complete" || m.status === "Cancelled" || m.actualDate) continue;
    if (!m.baselineDate || !m.forecastDate) continue;
    if (diffDays(m.baselineDate, m.forecastDate) < t.slipDays) continue;
    const arr = slippedByProject.get(p.id) ?? [];
    arr.push(m);
    slippedByProject.set(p.id, arr);
  }
  for (const [pid, slipped] of slippedByProject) {
    slipped.sort((a, b) => a.forecastDate!.localeCompare(b.forecastDate!));
    const m = slipped[0];
    const later = slipped.slice(1);
    const p = projById.get(pid)!;
    if (!m.baselineDate || !m.forecastDate) continue;
    const slip = diffDays(m.baselineDate, m.forecastDate);
    const lastChange = data.dateChanges
      .filter((c) => c.milestoneId === m.id && c.field === "forecast" && c.newDate === m.forecastDate && c.oldDate)
      .sort((a, b) => b.changedAt.localeCompare(a.changedAt))[0];
    const from = lastChange?.oldDate ?? m.baselineDate;
    const whatChanged = `${p.name} ${lowerFirst(m.name)} moved from ${fmtDayMonth(from)} to ${fmtDayMonth(m.forecastDate)}.`;
    const linked = data.decisions.filter((d) => d.milestoneId === m.id && d.status === "Open");
    const blockingActions = data.actions.filter(
      (a) => a.milestoneId === m.id && (a.status === "Open" || a.status === "In progress"),
    );
    const evidence = [
      `Baseline ${fmtShort(m.baselineDate)}, forecast ${fmtShort(m.forecastDate)} (${slip} calendar day${slip === 1 ? "" : "s"} later)`,
    ];
    if (lastChange) evidence.push(`Changed by ${lastChange.changedBy} on ${fmtShort(lastChange.changedAt.slice(0, 10))} (${lastChange.changeSource})`);
    for (const l of later) {
      evidence.push(`Also later than baseline: ${l.name}, ${fmtShort(l.baselineDate)} → ${fmtShort(l.forecastDate)} (${diffDays(l.baselineDate!, l.forecastDate!)} days)`);
    }
    let why = `The milestone is ${slip} calendar day${slip === 1 ? "" : "s"} behind its baseline.`;
    let next = `${m.owner ?? p.manager ?? "The project manager"} should confirm the revised date and its knock-on effects.`;
    let owner = m.owner ?? p.manager;
    if (linked.length > 0) {
      const d = linked[0];
      why = d.requiredBy
        ? d.context
          ? `${d.context.replace(/\.$/, "")} on ${fmtDayMonth(d.requiredBy)}.`
          : `The decision "${d.title}" is required by ${fmtDayMonth(d.requiredBy)}.`
        : `The decision "${d.title}" is still open.`;
      next = `${d.owner ?? "The decision owner"} needs to decide: ${lowerFirst(d.title)}.`;
      owner = d.owner ?? owner;
      evidence.push(`Linked decision: ${d.title}${d.requiredBy ? `, required by ${fmtShort(d.requiredBy)}` : ""}`);
    }
    findings.push({
      key: `milestone-slip:${m.id}`,
      fingerprint: fp([m.baselineDate, m.forecastDate, linked.map((d) => d.id), later.map((l) => l.forecastDate)]),
      rule: "milestone-slip",
      severity: slipped.some((x) => diffDays(x.baselineDate!, x.forecastDate!) >= t.criticalSlipDays) ? "critical" : "warning",
      category: "schedule",
      projectId: p.id,
      title: `${p.name}: ${m.name} slipped ${slip} day${slip === 1 ? "" : "s"}${later.length ? ` (${later.length} later milestone${later.length === 1 ? "" : "s"} also moved)` : ""}`,
      whatChanged,
      whyItMatters: why,
      owner,
      date: m.forecastDate,
      evidence,
      nextAction: next,
      source: { entityType: "milestone", entityId: m.id },
    });

    // Incomplete prerequisite actions for a milestone that is close or overdue.
    const window = addDays(today, t.decisionWindowDays);
    if (m.forecastDate <= window) {
      for (const a of blockingActions) {
        findings.push(prerequisiteFinding(p, m, a, today));
      }
    }
  }
  // Prerequisites on non-slipping milestones too.
  for (const m of data.milestones) {
    const p = projById.get(m.projectId);
    if (!p || !activeIds.has(p.id) || m.actualDate || m.status === "Complete" || m.status === "Cancelled") continue;
    if (!m.forecastDate || m.forecastDate > addDays(today, t.decisionWindowDays)) continue;
    if (slippedByProject.get(p.id)?.[0]?.id === m.id) continue; // handled with its slip finding
    for (const a of data.actions.filter((x) => x.milestoneId === m.id && (x.status === "Open" || x.status === "In progress"))) {
      findings.push(prerequisiteFinding(p, m, a, today));
    }
  }

  // 2. Finance: forecast overspend, reconciliation exceptions, significant change.
  for (const p of live) {
    const f = finance.get(p.id)!;
    if (activeIds.has(p.id) && f.varianceMinor !== null && f.varianceMinor < 0) {
      findings.push({
        key: `forecast-overspend:${p.id}`,
        fingerprint: fp([f.forecastFinalCostMinor, f.approvedBudgetMinor]),
        rule: "forecast-overspend",
        severity: "critical",
        category: "finance",
        projectId: p.id,
        title: `${p.name}: forecast overspend of ${fmtMoney(-f.varianceMinor, p.currency)}`,
        whatChanged: `Forecast final cost is ${fmtMoney(f.forecastFinalCostMinor, p.currency)} against an approved budget of ${fmtMoney(f.approvedBudgetMinor, p.currency)}.`,
        whyItMatters: `The project is forecast to exceed its approved budget by ${fmtMoney(-f.varianceMinor, p.currency)}.`,
        owner: p.manager,
        date: null,
        evidence: [
          `Actual expenditure ${fmtMoney(f.actualMinor, p.currency)}`,
          `Outstanding commitments ${fmtMoney(f.outstandingMinor, p.currency)}`,
          `Remaining uncommitted forecast ${fmtMoney(f.uncommittedForecastMinor, p.currency)}`,
        ],
        nextAction: `${p.manager ?? "The project manager"} should review the cost forecast or request a budget revision.`,
        source: { entityType: "project", entityId: p.id },
      });
    }
    for (const ex of f.exceptions) {
      if (ex.kind === "budget-not-recorded" && !activeIds.has(p.id)) continue;
      findings.push({
        key: `finance-${ex.kind}:${ex.entityId}`,
        fingerprint: fp([ex.amountMinor, ex.message]),
        rule: `finance-${ex.kind}`,
        severity: "warning",
        category: "data-quality",
        projectId: p.id,
        title: `${p.name}: ${exceptionTitle(ex.kind)}`,
        whatChanged: ex.message,
        whyItMatters: exceptionWhy(ex.kind),
        owner: p.manager,
        date: null,
        evidence: ex.amountMinor !== null ? [`Amount ${fmtMoney(ex.amountMinor, p.currency)}`] : [],
        nextAction: exceptionNext(ex.kind),
        source: { entityType: ex.entityType, entityId: ex.entityId },
      });
    }
    const prev = data.previousFfc?.[p.id];
    if (prev !== undefined && f.approvedBudgetMinor && activeIds.has(p.id)) {
      const delta = f.forecastFinalCostMinor - prev;
      if (Math.abs(delta) * 100 >= t.significantChangePct * f.approvedBudgetMinor) {
        findings.push({
          key: `significant-change:${p.id}`,
          fingerprint: fp([prev, f.forecastFinalCostMinor]),
          rule: "significant-change",
          severity: "info",
          category: "finance",
          projectId: p.id,
          title: `${p.name}: forecast final cost ${delta > 0 ? "rose" : "fell"} by ${fmtMoney(Math.abs(delta), p.currency)}`,
          whatChanged: `Forecast final cost moved from ${fmtMoney(prev, p.currency)} at the last approved report to ${fmtMoney(f.forecastFinalCostMinor, p.currency)}.`,
          whyItMatters: `The change is at least ${t.significantChangePct}% of the approved budget.`,
          owner: p.manager,
          date: null,
          evidence: [`Approved budget ${fmtMoney(f.approvedBudgetMinor, p.currency)}`],
          nextAction: "Explain the change in the next report commentary.",
          source: { entityType: "project", entityId: p.id },
        });
      }
    }
  }

  // 3. Overdue priority actions.
  for (const a of data.actions) {
    const p = projById.get(a.projectId);
    if (!p || !liveIds.has(p.id)) continue;
    if (a.status === "Done" || a.status === "Cancelled" || !a.dueDate || a.dueDate >= today) continue;
    if (a.priority !== "High") continue;
    findings.push({
      key: `overdue-action:${a.id}`,
      fingerprint: fp([a.dueDate, a.status, a.owner]),
      rule: "overdue-action",
      severity: "warning",
      category: "actions",
      projectId: p.id,
      title: `${p.name}: high-priority action ${describeDue(a.dueDate, today)}`,
      whatChanged: `"${a.title}" was due on ${fmtDayMonth(a.dueDate)} and is still ${a.status.toLowerCase()}.`,
      whyItMatters: "High-priority actions that slip tend to move milestones.",
      owner: a.owner,
      date: a.dueDate,
      evidence: [`Priority ${a.priority}`, `Status ${a.status}`],
      nextAction: `${a.owner ?? "The action owner"} should complete it or agree a new date.`,
      source: { entityType: "action", entityId: a.id },
    });
  }

  // 4. Decisions approaching or overdue.
  for (const d of data.decisions) {
    const p = projById.get(d.projectId);
    if (!p || !liveIds.has(p.id) || d.status !== "Open" || !d.requiredBy) continue;
    const delta = diffDays(today, d.requiredBy);
    if (delta > t.decisionWindowDays) continue;
    findings.push({
      key: `decision-due:${d.id}`,
      fingerprint: fp([d.requiredBy, d.owner]),
      rule: "decision-due",
      severity: delta < 0 ? "critical" : "warning",
      category: "decisions",
      projectId: p.id,
      title: `${p.name}: decision ${describeDue(d.requiredBy, today)}`,
      whatChanged: `"${d.title}" is required by ${fmtDayMonth(d.requiredBy)}.`,
      whyItMatters: d.context
        ? `${d.context.replace(/\.$/, "")} on ${fmtDayMonth(d.requiredBy)}.`
        : d.recommendation
          ? `Recommendation: ${d.recommendation}`
          : "An open decision can hold up the programme.",
      owner: d.owner,
      date: d.requiredBy,
      evidence: [d.recommendation ? `Recommendation recorded` : `No recommendation recorded`],
      nextAction: `${d.owner ?? "The decision owner"} needs to record the decision.`,
      source: { entityType: "decision", entityId: d.id },
    });
  }

  // 5. Stale or missing updates on active projects.
  for (const p of live.filter(isActive)) {
    if (!p.lastUpdateAt) {
      findings.push({
        key: `stale-update:${p.id}`,
        fingerprint: fp(["none"]),
        rule: "stale-update",
        severity: "warning",
        category: "freshness",
        projectId: p.id,
        title: `${p.name}: no update recorded`,
        whatChanged: "No progress update has been recorded for this project.",
        whyItMatters: "Reports for this project cannot show how recent its status is.",
        owner: p.manager,
        date: null,
        evidence: [],
        nextAction: `${p.manager ?? "The project manager"} should record an update.`,
        source: { entityType: "project", entityId: p.id },
      });
      continue;
    }
    const age = diffDays(p.lastUpdateAt.slice(0, 10), today);
    if (age > t.staleUpdateDays) {
      findings.push({
        key: `stale-update:${p.id}`,
        fingerprint: fp([p.lastUpdateAt]),
        rule: "stale-update",
        severity: "warning",
        category: "freshness",
        projectId: p.id,
        title: `${p.name}: last update ${age} days ago`,
        whatChanged: `The last recorded update was on ${fmtDayMonth(p.lastUpdateAt.slice(0, 10))}.`,
        whyItMatters: `Updates older than ${t.staleUpdateDays} days are treated as stale.`,
        owner: p.manager,
        date: p.lastUpdateAt.slice(0, 10),
        evidence: [],
        nextAction: `${p.manager ?? "The project manager"} should confirm status, dates and costs.`,
        source: { entityType: "project", entityId: p.id },
      });
    }
  }

  // 6. High and critical open risks past their due date.
  for (const r of data.risks) {
    const p = projById.get(r.projectId);
    if (!p || !liveIds.has(p.id) || r.status !== "Open" || !r.dueDate || r.dueDate >= today) continue;
    const band = riskBand(riskScore(r.probability, r.impact));
    if (band !== "High" && band !== "Critical") continue;
    findings.push({
      key: `risk-overdue:${r.id}`,
      fingerprint: fp([r.dueDate, r.probability, r.impact]),
      rule: "risk-overdue",
      severity: "warning",
      category: "actions",
      projectId: p.id,
      title: `${p.name}: ${band.toLowerCase()} risk mitigation ${describeDue(r.dueDate, today)}`,
      whatChanged: `Mitigation for "${r.description}" was due on ${fmtDayMonth(r.dueDate)}.`,
      whyItMatters: `Risk score ${riskScore(r.probability, r.impact)} (${band}).`,
      owner: r.owner,
      date: r.dueDate,
      evidence: [`Probability ${r.probability}, impact ${r.impact}`],
      nextAction: `${r.owner ?? "The risk owner"} should update the mitigation.`,
      source: { entityType: "risk", entityId: r.id },
    });
  }

  // 7. Imported values that need review (cached formula results / unknown values).
  for (const r of data.pendingReviews) {
    const p = r.projectId ? projById.get(r.projectId) : undefined;
    if (r.projectId && (!p || !liveIds.has(p.id))) continue;
    const where = [r.sourceFile, r.sourceSheet, r.sourceRow ? `row ${r.sourceRow}` : null].filter(Boolean).join(" › ");
    findings.push({
      key: `review:${r.entityType}:${r.entityId}:${r.field}`,
      fingerprint: fp([where]),
      rule: "imported-value-review",
      severity: "warning",
      category: "data-quality",
      projectId: r.projectId,
      title: `${p ? p.name + ": " : ""}${r.label} needs review`,
      whatChanged:
        r.reason === "cached-formula"
          ? `This value was imported from a spreadsheet formula's last saved result. Signal does not recalculate formulas.`
          : `The spreadsheet cell holds a formula with no saved result, so the value is unknown.`,
      whyItMatters: "A cached result can be out of date if the workbook was not recalculated before saving.",
      owner: p?.manager ?? null,
      date: null,
      evidence: where ? [`Source: ${where}`] : [],
      nextAction: "Confirm the value is correct, or enter the right value.",
      source: { entityType: r.entityType, entityId: r.entityId },
    });
  }

  // Deduplicate by key (a rule might reach the same record twice).
  const seen = new Set<string>();
  const unique = findings.filter((f) => (seen.has(f.key) ? false : (seen.add(f.key), true)));
  const order: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  unique.sort((a, b) => order[a.severity] - order[b.severity] || (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  return { findings: unique, finance };
}

function prerequisiteFinding(p: Project, m: Milestone, a: Action, today: string): Finding {
  return {
    key: `prerequisite:${a.id}`,
    fingerprint: fp([a.status, m.forecastDate, a.dueDate]),
    rule: "prerequisite-incomplete",
    severity: "warning",
    category: "actions",
    projectId: p.id,
    title: `${p.name}: prerequisite for ${m.name} not complete`,
    whatChanged: `"${a.title}" is still ${a.status.toLowerCase()} and ${m.name} is forecast for ${fmtDayMonth(m.forecastDate!)}.`,
    whyItMatters: `The milestone is ${describeDue(m.forecastDate, today).replace(/^due /, "due ")} and depends on this action.`,
    owner: a.owner,
    date: a.dueDate,
    evidence: [`Action due ${fmtShort(a.dueDate)}`, `Milestone forecast ${fmtShort(m.forecastDate)}`],
    nextAction: `${a.owner ?? "The action owner"} should complete the action or flag the milestone at risk.`,
    source: { entityType: "action", entityId: a.id },
  };
}

function lowerFirst(s: string): string {
  // Keep acronyms ("PDR") as written.
  if (/^[A-Z]{2,}/.test(s)) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function exceptionTitle(kind: string): string {
  return (
    {
      "over-invoiced": "order over-invoiced",
      "unmatched-actual": "invoice not matched to an order",
      "invoice-on-cancelled-order": "invoice against a cancelled order",
      "invoice-on-draft-order": "invoice against an unapproved order",
      "currency-mismatch": "record in a different currency",
      "duplicate-order-number": "duplicate order number",
      "budget-not-recorded": "approved budget not recorded",
    } as Record<string, string>
  )[kind];
}

function exceptionWhy(kind: string): string {
  return (
    {
      "over-invoiced": "Excess invoices are counted as actual cost; the order's outstanding commitment is held at zero.",
      "unmatched-actual": "The cost is included in actual expenditure but cannot be traced to an approved order.",
      "invoice-on-cancelled-order": "Cost has been incurred against an order that no longer counts as committed.",
      "invoice-on-draft-order": "Cost has been incurred before the order was approved.",
      "currency-mismatch": "Signal will not add amounts in different currencies without an exchange rate.",
      "duplicate-order-number": "Duplicate orders can double-count committed expenditure.",
      "budget-not-recorded": "Without a budget, Signal cannot show variance or forecast overspend.",
    } as Record<string, string>
  )[kind];
}

function exceptionNext(kind: string): string {
  return (
    {
      "over-invoiced": "Check the invoices and raise an order variation if the extra cost is valid.",
      "unmatched-actual": "Match the invoice to its order, or record why it has none.",
      "invoice-on-cancelled-order": "Confirm whether the order should be reinstated or the invoice disputed.",
      "invoice-on-draft-order": "Approve the order or query the invoice.",
      "currency-mismatch": "Correct the currency or record the amount in the project currency.",
      "duplicate-order-number": "Remove or renumber the duplicate order.",
      "budget-not-recorded": "Record the approved budget on the project.",
    } as Record<string, string>
  )[kind];
}

/** Critical findings that put a project on the attention list (overspend, critical slip). */
export function criticalTitlesByProject(findings: Finding[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const f of findings) {
    if (!f.projectId || f.severity !== "critical") continue;
    if (f.rule !== "forecast-overspend" && f.rule !== "milestone-slip") continue;
    const arr = map.get(f.projectId) ?? [];
    arr.push(f.title.replace(/^[^:]+:\s*/, ""));
    map.set(f.projectId, arr);
  }
  return map;
}
