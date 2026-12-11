// Report lifecycle: draft (editable, previewed from live data) → approved (immutable snapshot).

import { localToday, startOfIsoWeek, addDays, isoWeek } from "../domain/dates";
import { buildSnapshot, type ReportCommentary, type ReportSnapshot } from "../report/snapshot";
import type { Db } from "./db";
import { getSettings, getWorkspaceInfo, logActivity, newId } from "./repo";
import { listAcks, loadPortfolio } from "./portfolio";

export interface ReportRecord {
  id: string;
  sequence: number;
  title: string;
  periodStart: string;
  periodEnd: string;
  status: "draft" | "approved";
  projectIds: string[];
  commentary: ReportCommentary;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  snapshotSha256: string | null;
  previousReportId: string | null;
}

interface Row {
  id: string; sequence: number; title: string; period_start: string; period_end: string; status: "draft" | "approved";
  project_ids_json: string; commentary_json: string; created_at: string; updated_at: string; approved_at: string | null;
  approved_by: string | null; snapshot_json: string | null; snapshot_sha256: string | null; previous_report_id: string | null;
}

function toRecord(r: Row): ReportRecord {
  return {
    id: r.id,
    sequence: r.sequence,
    title: r.title,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    status: r.status,
    projectIds: JSON.parse(r.project_ids_json),
    commentary: JSON.parse(r.commentary_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    approvedAt: r.approved_at,
    approvedBy: r.approved_by,
    snapshotSha256: r.snapshot_sha256,
    previousReportId: r.previous_report_id,
  };
}

export function listReports(db: Db): ReportRecord[] {
  return db.all<Row>("SELECT * FROM reports ORDER BY sequence DESC").map(toRecord);
}

export function getReport(db: Db, id: string): ReportRecord | undefined {
  const r = db.get<Row>("SELECT * FROM reports WHERE id = ?", [id]);
  return r ? toRecord(r) : undefined;
}

export function getApprovedSnapshot(db: Db, id: string): ReportSnapshot | null {
  const r = db.get<{ snapshot_json: string | null; status: string }>("SELECT snapshot_json, status FROM reports WHERE id = ?", [id]);
  if (!r || r.status !== "approved" || !r.snapshot_json) return null;
  return JSON.parse(r.snapshot_json) as ReportSnapshot;
}

export function latestApprovedReport(db: Db, before?: string): ReportSnapshot | null {
  const r = before
    ? db.get<{ snapshot_json: string }>(
        "SELECT snapshot_json FROM reports WHERE status = 'approved' AND approved_at < ? ORDER BY approved_at DESC LIMIT 1",
        [before],
      )
    : db.get<{ snapshot_json: string }>("SELECT snapshot_json FROM reports WHERE status = 'approved' ORDER BY approved_at DESC LIMIT 1");
  return r ? (JSON.parse(r.snapshot_json) as ReportSnapshot) : null;
}

export function defaultPeriod(today: string = localToday()): { start: string; end: string } {
  const start = startOfIsoWeek(today);
  return { start, end: addDays(start, 6) };
}

export function weeklyTitle(periodStart: string): string {
  const w = isoWeek(periodStart);
  return `Weekly management report — week ${w.week}, ${w.year}`;
}

export function createDraftReport(
  db: Db,
  opts: { periodStart: string; periodEnd: string; projectIds: string[]; title?: string },
  actor: string,
): string {
  return db.tx(() => {
    const id = newId();
    const seq = (db.get<{ s: number | null }>("SELECT max(sequence) AS s FROM reports")?.s ?? 0) + 1;
    const now = new Date().toISOString();
    const commentary: ReportCommentary = { summary: "", nextPeriod: "", projectNotes: {} };
    db.run(
      "INSERT INTO reports (id, sequence, title, period_start, period_end, status, project_ids_json, commentary_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [id, seq, opts.title ?? weeklyTitle(opts.periodStart), opts.periodStart, opts.periodEnd, "draft", JSON.stringify(opts.projectIds), JSON.stringify(commentary), now, now],
    );
    logActivity(db, { actor, entityType: "report", entityId: id, projectId: null, action: "create", summary: `Started report draft "${opts.title ?? weeklyTitle(opts.periodStart)}"` });
    return id;
  });
}

export function updateDraftReport(
  db: Db,
  id: string,
  patch: Partial<Pick<ReportRecord, "title" | "periodStart" | "periodEnd" | "projectIds" | "commentary">>,
): void {
  const cur = getReport(db, id);
  if (!cur) throw new Error("Report not found");
  if (cur.status !== "draft") throw new Error("Approved reports are immutable");
  const next = { ...cur, ...patch };
  db.tx(() => {
    db.run(
      "UPDATE reports SET title = ?, period_start = ?, period_end = ?, project_ids_json = ?, commentary_json = ?, updated_at = ? WHERE id = ?",
      [next.title, next.periodStart, next.periodEnd, JSON.stringify(next.projectIds), JSON.stringify(next.commentary), new Date().toISOString(), id],
    );
  });
}

export function deleteDraftReport(db: Db, id: string, actor: string): void {
  const cur = getReport(db, id);
  if (!cur) return;
  if (cur.status !== "draft") throw new Error("Approved reports are immutable");
  db.tx(() => {
    db.run("DELETE FROM reports WHERE id = ?", [id]);
    logActivity(db, { actor, entityType: "report", entityId: id, projectId: null, action: "delete", summary: `Deleted report draft "${cur.title}"` });
  });
}

/** Builds the snapshot for a draft from current live data (used for preview and for approval). */
export function previewSnapshot(db: Db, id: string, today: string = localToday(), generatedAt = new Date().toISOString()): ReportSnapshot {
  const r = getReport(db, id);
  if (!r) throw new Error("Report not found");
  if (r.status === "approved") return getApprovedSnapshot(db, id)!;
  const info = getWorkspaceInfo(db);
  const settings = getSettings(db);
  const acks = listAcks(db);
  const data = loadPortfolio(db, today);
  const previous = latestApprovedReport(db);
  return buildSnapshot(data, {
    reportId: r.id,
    sequence: r.sequence,
    title: r.title,
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    projectIds: r.projectIds,
    commentary: r.commentary,
    generatedAt,
    workspace: { name: info.name, kind: info.kind, companyName: settings.companyName },
    source: { lastRefreshAt: info.lastRefreshAt, lastRefreshSource: info.lastRefreshSource },
    previous,
    acceptedFindings: acks,
  });
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Freezes the report: stores the snapshot, approval time and approver. Irreversible. */
export async function approveReport(db: Db, id: string, actor: string, today: string = localToday(), approvedAt = new Date().toISOString()): Promise<ReportSnapshot> {
  const r = getReport(db, id);
  if (!r) throw new Error("Report not found");
  if (r.status === "approved") throw new Error("This report is already approved");
  if (r.projectIds.length === 0) throw new Error("Select at least one project");
  const snap = previewSnapshot(db, id, today, approvedAt);
  snap.approvedAt = approvedAt;
  snap.approvedBy = actor;
  const json = JSON.stringify(snap);
  const hash = await sha256Hex(json);
  db.tx(() => {
    db.run(
      "UPDATE reports SET status = 'approved', snapshot_json = ?, snapshot_sha256 = ?, approved_at = ?, approved_by = ?, previous_report_id = ?, updated_at = ? WHERE id = ? AND status = 'draft'",
      [json, hash, approvedAt, actor, snap.previous?.reportId ?? null, approvedAt, id],
    );
    if (db.changes() !== 1) throw new Error("Report could not be approved");
    logActivity(db, { actor, entityType: "report", entityId: id, projectId: null, action: "approve", summary: `Approved "${r.title}"`, at: approvedAt });
  });
  return snap;
}

/** Verifies a stored snapshot still matches the hash recorded at approval. */
export async function verifySnapshot(db: Db, id: string): Promise<boolean> {
  const r = db.get<{ snapshot_json: string | null; snapshot_sha256: string | null }>("SELECT snapshot_json, snapshot_sha256 FROM reports WHERE id = ?", [id]);
  if (!r?.snapshot_json || !r.snapshot_sha256) return false;
  return (await sha256Hex(r.snapshot_json)) === r.snapshot_sha256;
}
