// Assembles live workspace data for the rules engine, overview and reports.

import { localToday } from "../domain/dates";
import { addTo, type CurrencyTotals } from "../domain/money";
import { criticalTitlesByProject, runRules, type Finding, type PendingReview, type PortfolioData } from "../domain/rules";
import { attentionReasons, isActive, type AttentionReason } from "../domain/status";
import type { Decision, Milestone, Project } from "../domain/types";
import type { ProjectFinance } from "../domain/finance";
import type { Db } from "./db";
import {
  FIELD_LABELS,
  ENTITIES,
  getSettings,
  listActions,
  listActuals,
  listDateChanges,
  listDecisions,
  listForecasts,
  listMilestones,
  listProjects,
  listPurchaseOrders,
  listRisks,
  logActivity,
  type EntityType,
} from "./repo";
import { latestApprovedReport } from "./reports";

export function loadPortfolio(db: Db, today: string = localToday()): PortfolioData {
  const settings = getSettings(db);
  const pendingRows = db.all<{
    entity_type: string; entity_id: string; field: string; source_file: string | null; source_sheet: string | null; source_row: number | null;
  }>("SELECT * FROM field_provenance WHERE review_status = 'pending'");
  const pendingReviews: PendingReview[] = [];
  for (const r of pendingRows) {
    const def = ENTITIES[r.entity_type as EntityType];
    if (!def) continue;
    const rec = db.get<Record<string, unknown>>(`SELECT * FROM ${def.table} WHERE id = ?`, [r.entity_id]);
    if (!rec) continue;
    const value = rec[r.field.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())];
    pendingReviews.push({
      entityType: r.entity_type,
      entityId: r.entity_id,
      projectId: r.entity_type === "project" ? r.entity_id : (rec.project_id as string),
      field: r.field,
      label: `${def.label} ${(FIELD_LABELS[r.field] ?? r.field).toLowerCase()}`,
      sourceFile: r.source_file,
      sourceSheet: r.source_sheet,
      sourceRow: r.source_row,
      reason: value === null ? "unknown-formula-value" : "cached-formula",
    });
  }
  const prev = latestApprovedReport(db);
  const previousFfc: Record<string, number> | undefined = prev
    ? Object.fromEntries(prev.projects.map((p) => [p.id, p.forecastFinalCostMinor]))
    : undefined;
  return {
    today,
    thresholds: settings.thresholds,
    projects: listProjects(db),
    milestones: listMilestones(db),
    dateChanges: listDateChanges(db),
    actions: listActions(db),
    decisions: listDecisions(db),
    purchaseOrders: listPurchaseOrders(db),
    actuals: listActuals(db),
    forecasts: listForecasts(db),
    risks: listRisks(db),
    pendingReviews,
    previousFfc,
  };
}

export interface FindingAck {
  key: string;
  fingerprint: string;
}

export function listAcks(db: Db): Map<string, string> {
  return new Map(db.all<{ key: string; fingerprint: string }>("SELECT key, fingerprint FROM finding_acks").map((r) => [r.key, r.fingerprint]));
}

/** Accept a finding. It stays hidden until its evidence (fingerprint) changes. */
export function acceptFinding(db: Db, f: Finding, actor: string, note: string | null = null): void {
  db.tx(() => {
    db.run(
      "INSERT INTO finding_acks (key, fingerprint, acked_at, acked_by, note) VALUES (?,?,?,?,?) ON CONFLICT (key) DO UPDATE SET fingerprint = excluded.fingerprint, acked_at = excluded.acked_at, acked_by = excluded.acked_by, note = excluded.note",
      [f.key, f.fingerprint, new Date().toISOString(), actor, note],
    );
    logActivity(db, { actor, entityType: f.source.entityType, entityId: f.source.entityId, projectId: f.projectId, action: "accept-finding", summary: `Accepted finding: ${f.title}` });
  });
}

export interface OverviewRow {
  project: Project;
  active: boolean;
  attention: AttentionReason[];
  nextMilestone: Milestone | null;
  finance: ProjectFinance | undefined;
}

export interface Overview {
  today: string;
  rows: OverviewRow[];
  activeCount: number;
  attentionCount: number;
  committed: CurrencyTotals;
  committedTrace: string[];
  findings: Finding[];
  /** Findings not accepted by the user. */
  openFindings: Finding[];
  dataQualityCount: number;
  decisions: (Decision & { projectName: string })[];
  data: PortfolioData;
}

export function computeOverview(db: Db, today: string = localToday()): Overview {
  const data = loadPortfolio(db, today);
  const { findings, finance } = runRules(data);
  const acks = listAcks(db);
  const openFindings = findings.filter((f) => acks.get(f.key) !== f.fingerprint);
  const critical = criticalTitlesByProject(findings);
  const nextByProject = new Map<string, Milestone>();
  for (const m of data.milestones) {
    if (m.actualDate || m.status === "Complete" || m.status === "Cancelled" || !m.forecastDate) continue;
    const cur = nextByProject.get(m.projectId);
    if (!cur || m.forecastDate < cur.forecastDate!) nextByProject.set(m.projectId, m);
  }
  const rows: OverviewRow[] = data.projects
    .filter((p) => !p.archivedAt)
    .map((p) => ({
      project: p,
      active: isActive(p),
      attention: attentionReasons(p, critical.get(p.id) ?? []),
      nextMilestone: nextByProject.get(p.id) ?? null,
      finance: finance.get(p.id),
    }));
  const committed: CurrencyTotals = {};
  const committedTrace: string[] = [];
  for (const r of rows) {
    if (!r.active || !r.finance) continue;
    addTo(committed, r.project.currency, r.finance.committedMinor);
    committedTrace.push(...r.finance.trace.committed);
  }
  const projName = new Map(data.projects.map((p) => [p.id, p]));
  const decisions = data.decisions
    .filter((d) => d.status === "Open" && projName.get(d.projectId) && !projName.get(d.projectId)!.archivedAt)
    .map((d) => ({ ...d, projectName: projName.get(d.projectId)!.name }));
  return {
    today,
    rows,
    activeCount: rows.filter((r) => r.active).length,
    attentionCount: rows.filter((r) => r.attention.length > 0).length,
    committed,
    committedTrace,
    findings,
    openFindings,
    dataQualityCount: openFindings.filter((f) => f.category === "data-quality").length,
    decisions,
    data,
  };
}
