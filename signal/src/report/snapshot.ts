// Weekly report content. `buildSnapshot` turns live workspace data into a self-contained,
// serialisable snapshot. An approved report stores this snapshot and is ALWAYS rendered from it,
// so later live edits can never change what was approved.

import { addDays, diffDays, fmtDayMonth, fmtShort } from "../domain/dates";
import { addTo, fmtMoney, type CurrencyTotals } from "../domain/money";
import { runRules, criticalTitlesByProject, type PortfolioData } from "../domain/rules";
import { attentionReasons, isActive } from "../domain/status";
import { riskBand, riskScore } from "../domain/risk";
import type { Currency, ProjectStatus } from "../domain/types";

export const SNAPSHOT_SCHEMA = 1;

export interface ReportCommentary {
  summary: string;
  nextPeriod: string;
  projectNotes: Record<string, string>;
}

export interface SnapshotMilestone {
  id: string;
  name: string;
  owner: string | null;
  baselineDate: string | null;
  forecastDate: string | null;
  actualDate: string | null;
  status: string;
  slipDays: number | null;
}

export interface SnapshotProject {
  id: string;
  reference: string;
  name: string;
  customer: string | null;
  manager: string | null;
  status: ProjectStatus;
  completionPct: number | null;
  lastUpdateAt: string | null;
  stale: boolean;
  attention: { source: "recorded-status" | "detected"; label: string }[];
  currency: Currency;
  budgetMinor: number | null;
  committedMinor: number;
  actualMinor: number;
  outstandingMinor: number;
  uncommittedForecastMinor: number;
  forecastFinalCostMinor: number;
  varianceMinor: number | null;
  nextMilestone: { name: string; date: string } | null;
  milestones: SnapshotMilestone[];
}

export interface SnapshotItem {
  projectId: string;
  project: string;
  title: string;
  owner: string | null;
  date: string | null;
  detail: string;
}

export interface SnapshotChange {
  projectId: string;
  project: string;
  kind: "status" | "milestone" | "finance" | "new-project" | "removed-project" | "decision";
  text: string;
}

export interface ReportSnapshot {
  schema: number;
  reportId: string;
  sequence: number;
  title: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  workspace: { name: string; kind: "demo" | "customer"; companyName: string };
  source: { lastRefreshAt: string | null; lastRefreshSource: string | null };
  isFirstPeriod: boolean;
  previous: { reportId: string; title: string; periodEnd: string; approvedAt: string | null } | null;
  commentary: ReportCommentary;
  portfolio: {
    projectCount: number;
    activeCount: number;
    attentionCount: number;
    committed: CurrencyTotals;
    budget: CurrencyTotals;
    forecastFinalCost: CurrencyTotals;
  };
  projects: SnapshotProject[];
  changes: SnapshotChange[];
  upcomingMilestones: SnapshotItem[];
  overdueActions: SnapshotItem[];
  decisionsRequired: SnapshotItem[];
  risks: SnapshotItem[];
  findings: { severity: string; projectId: string | null; title: string; text: string; owner: string | null }[];
  dataQuality: { openWarnings: number; staleProjects: string[]; missingInputs: string[] };
  priorities: SnapshotItem[];
}

export interface BuildInput {
  reportId: string;
  sequence: number;
  title: string;
  periodStart: string;
  periodEnd: string;
  projectIds: string[];
  commentary: ReportCommentary;
  generatedAt: string;
  workspace: ReportSnapshot["workspace"];
  source: ReportSnapshot["source"];
  previous: ReportSnapshot | null;
  /** Accepted findings (key → evidence fingerprint); hidden only while the evidence is unchanged. */
  acceptedFindings?: Map<string, string>;
}

export function buildSnapshot(data: PortfolioData, input: BuildInput): ReportSnapshot {
  const selected = new Set(input.projectIds);
  const today = data.today;
  const { findings, finance } = runRules(data);
  const critical = criticalTitlesByProject(findings);
  const projects = data.projects.filter((p) => selected.has(p.id));
  const byId = new Map(projects.map((p) => [p.id, p]));

  const snapProjects: SnapshotProject[] = projects.map((p) => {
    const f = finance.get(p.id);
    const ms = data.milestones
      .filter((m) => m.projectId === p.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.forecastDate ?? "").localeCompare(b.forecastDate ?? ""));
    const next = ms
      .filter((m) => !m.actualDate && m.status !== "Complete" && m.status !== "Cancelled" && m.forecastDate)
      .sort((a, b) => a.forecastDate!.localeCompare(b.forecastDate!))[0];
    const stale = !p.lastUpdateAt || diffDays(p.lastUpdateAt.slice(0, 10), today) > data.thresholds.staleUpdateDays;
    return {
      id: p.id,
      reference: p.reference,
      name: p.name,
      customer: p.customer,
      manager: p.manager,
      status: p.status,
      completionPct: p.completionPct,
      lastUpdateAt: p.lastUpdateAt,
      stale,
      attention: attentionReasons(p, critical.get(p.id) ?? []),
      currency: p.currency,
      budgetMinor: p.approvedBudgetMinor,
      committedMinor: f?.committedMinor ?? 0,
      actualMinor: f?.actualMinor ?? 0,
      outstandingMinor: f?.outstandingMinor ?? 0,
      uncommittedForecastMinor: f?.uncommittedForecastMinor ?? 0,
      forecastFinalCostMinor: f?.forecastFinalCostMinor ?? 0,
      varianceMinor: f?.varianceMinor ?? null,
      nextMilestone: next ? { name: next.name, date: next.forecastDate! } : null,
      milestones: ms.map((m) => ({
        id: m.id,
        name: m.name,
        owner: m.owner,
        baselineDate: m.baselineDate,
        forecastDate: m.forecastDate,
        actualDate: m.actualDate,
        status: m.status,
        slipDays: m.baselineDate && (m.actualDate ?? m.forecastDate) ? diffDays(m.baselineDate, (m.actualDate ?? m.forecastDate)!) : null,
      })),
    };
  });

  const committed: CurrencyTotals = {};
  const budget: CurrencyTotals = {};
  const ffc: CurrencyTotals = {};
  for (const sp of snapProjects) {
    if (!byId.get(sp.id) || byId.get(sp.id)!.archivedAt) continue;
    addTo(committed, sp.currency, sp.committedMinor);
    if (sp.budgetMinor !== null) addTo(budget, sp.currency, sp.budgetMinor);
    addTo(ffc, sp.currency, sp.forecastFinalCostMinor);
  }

  const horizon = addDays(input.periodEnd, 28);
  const upcoming: SnapshotItem[] = [];
  for (const sp of snapProjects) {
    for (const m of sp.milestones) {
      if (m.actualDate || m.status === "Complete" || m.status === "Cancelled" || !m.forecastDate) continue;
      if (m.forecastDate > horizon) continue;
      upcoming.push({
        projectId: sp.id,
        project: sp.name,
        title: m.name,
        owner: m.owner,
        date: m.forecastDate,
        detail:
          m.slipDays && m.slipDays > 0
            ? `${m.slipDays} days later than baseline (${fmtShort(m.baselineDate)})`
            : m.forecastDate < today
              ? "Past forecast date with no actual date recorded"
              : "On baseline",
      });
    }
  }
  upcoming.sort((a, b) => a.date!.localeCompare(b.date!));

  const overdueActions: SnapshotItem[] = data.actions
    .filter((a) => selected.has(a.projectId) && (a.status === "Open" || a.status === "In progress") && a.dueDate && a.dueDate < today)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
    .map((a) => ({
      projectId: a.projectId,
      project: byId.get(a.projectId)?.name ?? "",
      title: a.title,
      owner: a.owner,
      date: a.dueDate,
      detail: `${a.priority} priority, ${diffDays(a.dueDate!, today)} days overdue`,
    }));

  const decisionsRequired: SnapshotItem[] = data.decisions
    .filter((d) => selected.has(d.projectId) && d.status === "Open")
    .sort((a, b) => (a.requiredBy ?? "9999").localeCompare(b.requiredBy ?? "9999"))
    .map((d) => ({
      projectId: d.projectId,
      project: byId.get(d.projectId)?.name ?? "",
      title: d.title,
      owner: d.owner,
      date: d.requiredBy,
      detail: [d.recommendation ? `Recommendation: ${d.recommendation}` : null, d.context].filter(Boolean).join(" · ") || "No recommendation recorded",
    }));

  const risks: SnapshotItem[] = data.risks
    .filter((r) => selected.has(r.projectId) && r.status === "Open")
    .map((r) => ({ r, score: riskScore(r.probability, r.impact) }))
    .filter((x) => x.score >= 10)
    .sort((a, b) => b.score - a.score)
    .map(({ r, score }) => ({
      projectId: r.projectId,
      project: byId.get(r.projectId)?.name ?? "",
      title: r.description,
      owner: r.owner,
      date: r.dueDate,
      detail: `Score ${score} (${riskBand(score)})${r.mitigation ? ` · Mitigation: ${r.mitigation}` : ""}`,
    }));

  const relevant = findings.filter((f) => !f.projectId || selected.has(f.projectId));
  const acks = input.acceptedFindings ?? new Map<string, string>();
  const isAccepted = (f: { key: string; fingerprint: string }) => acks.get(f.key) === f.fingerprint;
  const dq = relevant.filter((f) => (f.category === "data-quality" || f.category === "freshness") && !isAccepted(f));

  const nextEnd = addDays(input.periodEnd, 7);
  const priorities: SnapshotItem[] = [
    ...decisionsRequired.filter((d) => d.date && d.date <= nextEnd),
    ...upcoming.filter((m) => m.date! <= nextEnd).map((m) => ({ ...m, detail: `Milestone due ${fmtDayMonth(m.date!)}` })),
    ...data.actions
      .filter((a) => selected.has(a.projectId) && (a.status === "Open" || a.status === "In progress") && a.dueDate && a.dueDate >= today && a.dueDate <= nextEnd)
      .map((a) => ({
        projectId: a.projectId,
        project: byId.get(a.projectId)?.name ?? "",
        title: a.title,
        owner: a.owner,
        date: a.dueDate,
        detail: `${a.priority} priority action`,
      })),
  ].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));

  const snap: ReportSnapshot = {
    schema: SNAPSHOT_SCHEMA,
    reportId: input.reportId,
    sequence: input.sequence,
    title: input.title,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    generatedAt: input.generatedAt,
    approvedAt: null,
    approvedBy: null,
    workspace: input.workspace,
    source: input.source,
    isFirstPeriod: input.previous === null,
    previous: input.previous
      ? { reportId: input.previous.reportId, title: input.previous.title, periodEnd: input.previous.periodEnd, approvedAt: input.previous.approvedAt }
      : null,
    commentary: input.commentary,
    portfolio: {
      projectCount: snapProjects.length,
      activeCount: projects.filter(isActive).length,
      attentionCount: snapProjects.filter((p) => p.attention.length > 0).length,
      committed,
      budget,
      forecastFinalCost: ffc,
    },
    projects: snapProjects,
    changes: [],
    upcomingMilestones: upcoming,
    overdueActions,
    decisionsRequired,
    risks,
    findings: relevant
      .filter((f) => f.severity !== "info" || f.rule === "significant-change")
      .filter((f) => !isAccepted(f))
      .map((f) => ({ severity: f.severity, projectId: f.projectId, title: f.title, text: `${f.whatChanged} ${f.whyItMatters}`.trim(), owner: f.owner })),
    dataQuality: {
      openWarnings: dq.length,
      staleProjects: snapProjects.filter((p) => p.stale && isActive({ status: p.status, archivedAt: null })).map((p) => p.name),
      missingInputs: missingInputs(snapProjects),
    },
    priorities,
  };
  snap.changes = input.previous ? compareSnapshots(input.previous, snap) : [];
  return snap;
}

function missingInputs(projects: SnapshotProject[]): string[] {
  const out: string[] = [];
  for (const p of projects) {
    if (p.budgetMinor === null) out.push(`${p.name}: approved budget not recorded`);
    if (!p.manager) out.push(`${p.name}: project manager not recorded`);
    if (!p.nextMilestone && p.status !== "Completed") out.push(`${p.name}: no upcoming milestone with a forecast date`);
    if (p.completionPct === null) out.push(`${p.name}: completion not recorded`);
  }
  return out;
}

/** Period-on-period changes between two snapshots (previous → current). */
export function compareSnapshots(prev: ReportSnapshot, curr: ReportSnapshot): SnapshotChange[] {
  const changes: SnapshotChange[] = [];
  const prevById = new Map(prev.projects.map((p) => [p.id, p]));
  const currIds = new Set(curr.projects.map((p) => p.id));
  for (const p of curr.projects) {
    const o = prevById.get(p.id);
    if (!o) {
      changes.push({ projectId: p.id, project: p.name, kind: "new-project", text: `${p.name} is included for the first time.` });
      continue;
    }
    if (o.status !== p.status) {
      changes.push({ projectId: p.id, project: p.name, kind: "status", text: `Status changed from ${o.status} to ${p.status}.` });
    }
    const oms = new Map(o.milestones.map((m) => [m.id, m]));
    for (const m of p.milestones) {
      const om = oms.get(m.id);
      if (!om) {
        if (!m.actualDate) changes.push({ projectId: p.id, project: p.name, kind: "milestone", text: `New milestone: ${m.name}${m.forecastDate ? `, forecast ${fmtDayMonth(m.forecastDate)}` : ""}.` });
        continue;
      }
      if (!om.actualDate && m.actualDate) {
        changes.push({ projectId: p.id, project: p.name, kind: "milestone", text: `${m.name} achieved on ${fmtDayMonth(m.actualDate)}.` });
      } else if (om.forecastDate !== m.forecastDate && m.forecastDate && om.forecastDate) {
        const d = diffDays(om.forecastDate, m.forecastDate);
        changes.push({
          projectId: p.id,
          project: p.name,
          kind: "milestone",
          text: `${m.name} moved from ${fmtDayMonth(om.forecastDate)} to ${fmtDayMonth(m.forecastDate)} (${d > 0 ? "+" : "−"}${Math.abs(d)} days).`,
        });
      }
    }
    if (o.currency === p.currency) {
      if (o.committedMinor !== p.committedMinor) {
        const d = p.committedMinor - o.committedMinor;
        changes.push({
          projectId: p.id,
          project: p.name,
          kind: "finance",
          text: `Committed expenditure ${d > 0 ? "rose" : "fell"} by ${fmtMoney(Math.abs(d), p.currency)} to ${fmtMoney(p.committedMinor, p.currency)}.`,
        });
      }
      if (o.forecastFinalCostMinor !== p.forecastFinalCostMinor) {
        const d = p.forecastFinalCostMinor - o.forecastFinalCostMinor;
        changes.push({
          projectId: p.id,
          project: p.name,
          kind: "finance",
          text: `Forecast final cost ${d > 0 ? "rose" : "fell"} by ${fmtMoney(Math.abs(d), p.currency)} to ${fmtMoney(p.forecastFinalCostMinor, p.currency)}.`,
        });
      }
    }
  }
  for (const o of prev.projects) {
    if (!currIds.has(o.id)) changes.push({ projectId: o.id, project: o.name, kind: "removed-project", text: `${o.name} is no longer included.` });
  }
  const prevDecisions = new Set(prev.decisionsRequired.map((d) => `${d.projectId}:${d.title}`));
  const currDecisions = new Set(curr.decisionsRequired.map((d) => `${d.projectId}:${d.title}`));
  for (const d of prev.decisionsRequired) {
    if (!currDecisions.has(`${d.projectId}:${d.title}`) && currIds.has(d.projectId)) {
      changes.push({ projectId: d.projectId, project: d.project, kind: "decision", text: `Decision closed: ${d.title}.` });
    }
  }
  for (const d of curr.decisionsRequired) {
    if (!prevDecisions.has(`${d.projectId}:${d.title}`)) {
      changes.push({ projectId: d.projectId, project: d.project, kind: "decision", text: `New decision required: ${d.title}.` });
    }
  }
  return changes;
}
