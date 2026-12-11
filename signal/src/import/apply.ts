// Confirms an import in a single transaction, records every change for rollback and provenance,
// and supports rollback that never silently reverses later user edits.

import type { Db } from "../db/db";
import {
  getProvenance,
  getRecord,
  insertRecord,
  logActivity,
  newId,
  setMeta,
  updateRecord,
  ENTITIES,
  deleteRecord,
  type EntityType,
} from "../db/repo";
import type { WorkspaceKind } from "../domain/types";
import { RECORD_TYPE_LABELS, TARGETS, headerSignature, normaliseHeader, type Mapping, type RecordType } from "./mapping";
import { buildPlan, canConfirm, type ImportPlan, type ImportSettings, type MatchKey } from "./plan";
import type { ParsedFile } from "./workbook";

export interface ImportSummary {
  importId: string;
  recordType: RecordType;
  created: number;
  updated: number;
  unchanged: number;
  excluded: number;
  keptSignalValues: number;
  flaggedForReview: number;
}

export function confirmImport(db: Db, file: ParsedFile, s: ImportSettings, actor: string, workspaceKind: WorkspaceKind, templateId: string | null = null): ImportSummary {
  // Always re-plan against the current database so a stale preview can never be applied.
  const plan: ImportPlan = buildPlan(db, file, s, workspaceKind);
  const check = canConfirm(plan);
  if (!check.ok) throw new Error(check.reason);
  const sheet = file.sheets[s.sheetIndex];
  const importId = newId();
  const now = new Date().toISOString();
  const summary: ImportSummary = { importId, recordType: s.recordType, created: 0, updated: 0, unchanged: 0, excluded: plan.counts.excluded, keptSignalValues: 0, flaggedForReview: 0 };

  db.tx(() => {
    const changes: { entityType: string; entityId: string; op: "insert" | "update"; field: string | null; oldValue: unknown; newValue: unknown; row: number }[] = [];
    for (const row of plan.rows) {
      if (row.status === "excluded") continue;
      const ctx = {
        actor,
        origin: "import" as const,
        now,
        importId,
        sourceFile: file.fileName,
        sourceSheet: sheet.name,
        sourceRow: row.rowNumber,
        cachedFields: new Set(row.cachedFields),
      };
      if (row.status === "new") {
        const values = { ...row.values };
        if (s.recordType === "project" && values.lastUpdateAt === undefined) values.lastUpdateAt = now;
        const id = insertRecord(db, s.recordType as EntityType, values, ctx);
        changes.push({ entityType: s.recordType, entityId: id, op: "insert", field: null, oldValue: null, newValue: values, row: row.rowNumber });
        summary.created++;
        summary.flaggedForReview += row.cachedFields.length;
        continue;
      }
      if (!row.targetId) continue;
      const keep = new Set(row.diffs.filter((d) => d.resolution === "signal").map((d) => d.field));
      summary.keptSignalValues += keep.size;
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row.values)) if (!keep.has(k) && k !== "projectId") patch[k] = v;
      const applied = updateRecord(db, s.recordType as EntityType, row.targetId, patch, ctx);
      if (applied.length && s.recordType === "project" && patch.lastUpdateAt === undefined) {
        const touched = updateRecord(db, "project", row.targetId, { lastUpdateAt: now }, { ...ctx, quiet: true });
        applied.push(...touched);
      }
      for (const c of applied) {
        changes.push({ entityType: s.recordType, entityId: row.targetId, op: "update", field: c.field, oldValue: c.oldValue, newValue: c.newValue, row: row.rowNumber });
      }
      if (applied.length) summary.updated++;
      else summary.unchanged++;
      summary.flaggedForReview += row.cachedFields.filter((f) => !keep.has(f)).length;
    }
    db.run(
      "INSERT INTO imports (id, record_type, file_name, file_size, file_sha256, sheet_name, header_row, mapping_json, match_key, template_id, status, confirmed_at, confirmed_by, summary_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [importId, s.recordType, file.fileName, file.size, file.sha256, sheet.name, s.headerRow + 1, JSON.stringify(mappingByHeader(plan.headers, s.mapping)), s.matchKey, templateId, "confirmed", now, actor, JSON.stringify(summary)],
    );
    for (const c of changes) {
      db.run("INSERT INTO import_changes (import_id, entity_type, entity_id, op, field, old_value, new_value, source_row) VALUES (?,?,?,?,?,?,?,?)", [
        importId, c.entityType, c.entityId, c.op, c.field, JSON.stringify(c.oldValue ?? null), JSON.stringify(c.newValue ?? null), c.row,
      ]);
    }
    setMeta(db, "last_refresh_at", now);
    setMeta(db, "last_refresh_source", sheet.name && file.format === "xlsx" ? `${file.fileName} › ${sheet.name}` : file.fileName);
    logActivity(db, {
      actor,
      at: now,
      entityType: "import",
      entityId: importId,
      projectId: null,
      action: "import",
      summary: `Imported ${RECORD_TYPE_LABELS[s.recordType].toLowerCase()} from ${file.fileName} (${sheet.name}): ${summary.created} new, ${summary.updated} updated, ${summary.unchanged} unchanged, ${summary.excluded} excluded`,
    });
  });
  return summary;
}

function mappingByHeader(headers: string[], mapping: Mapping): Record<string, string | null> {
  return Object.fromEntries(Object.entries(mapping).map(([k, col]) => [k, col === null || col === undefined ? null : headers[col] ?? null]));
}

export interface ImportRecord {
  id: string;
  recordType: RecordType;
  fileName: string;
  fileSize: number;
  fileSha256: string;
  sheetName: string | null;
  headerRow: number | null;
  mapping: Record<string, string | null>;
  matchKey: string;
  status: "confirmed" | "rolled_back";
  confirmedAt: string;
  confirmedBy: string;
  summary: ImportSummary;
  rolledBackAt: string | null;
  rollbackSummary: RollbackSummary | null;
}

export function listImports(db: Db): ImportRecord[] {
  return db
    .all<Record<string, unknown>>("SELECT * FROM imports ORDER BY confirmed_at DESC")
    .map((r) => ({
      id: r.id as string,
      recordType: r.record_type as RecordType,
      fileName: r.file_name as string,
      fileSize: r.file_size as number,
      fileSha256: r.file_sha256 as string,
      sheetName: r.sheet_name as string | null,
      headerRow: r.header_row as number | null,
      mapping: JSON.parse(r.mapping_json as string),
      matchKey: r.match_key as string,
      status: r.status as "confirmed" | "rolled_back",
      confirmedAt: r.confirmed_at as string,
      confirmedBy: r.confirmed_by as string,
      summary: JSON.parse(r.summary_json as string),
      rolledBackAt: r.rolled_back_at as string | null,
      rollbackSummary: r.rollback_summary_json ? JSON.parse(r.rollback_summary_json as string) : null,
    }));
}

export interface RollbackSummary {
  reverted: number;
  removed: number;
  keptLaterEdits: string[];
}

/**
 * Reverses an import. A field is restored only if it still holds the value this import wrote;
 * a record this import created is removed only if nothing has changed it since and nothing else
 * depends on it. Everything skipped is reported, never silently overwritten.
 */
export function rollbackImport(db: Db, importId: string, actor: string): RollbackSummary {
  const imp = db.get<{ status: string; file_name: string }>("SELECT status, file_name FROM imports WHERE id = ?", [importId]);
  if (!imp) throw new Error("Import not found");
  if (imp.status !== "confirmed") throw new Error("This import has already been rolled back");
  const result: RollbackSummary = { reverted: 0, removed: 0, keptLaterEdits: [] };
  const rows = db.all<{ entity_type: string; entity_id: string; op: string; field: string | null; old_value: string; new_value: string }>(
    "SELECT * FROM import_changes WHERE import_id = ? ORDER BY seq DESC",
    [importId],
  );
  db.tx(() => {
    const ctx = { actor, origin: "rollback" as const };
    for (const c of rows) {
      const type = c.entity_type as EntityType;
      const def = ENTITIES[type];
      const rec = getRecord<Record<string, unknown>>(db, type, c.entity_id);
      if (!rec) continue;
      const title = def.title(rec);
      if (c.op === "update" && c.field) {
        const now = rec[c.field] ?? null;
        const written = JSON.parse(c.new_value);
        if (now !== written) {
          result.keptLaterEdits.push(`${def.label} "${title}": ${c.field} was changed after the import and was kept`);
          continue;
        }
        updateRecord(db, type, c.entity_id, { [c.field]: JSON.parse(c.old_value) }, ctx);
        result.reverted++;
      } else if (c.op === "insert") {
        const prov = getProvenance(db, type, c.entity_id);
        const changedSince = prov.some((p) => p.importId !== importId);
        const dependants = type === "project" ? countDependants(db, c.entity_id, importId) : type === "purchase_order" ? countPoDependants(db, c.entity_id, importId) : 0;
        if (changedSince || dependants > 0) {
          result.keptLaterEdits.push(`${def.label} "${title}" was kept because it was edited or has related records added since the import`);
          continue;
        }
        deleteRecord(db, type, c.entity_id, ctx);
        result.removed++;
      }
    }
    db.run("UPDATE imports SET status = 'rolled_back', rolled_back_at = ?, rollback_summary_json = ? WHERE id = ?", [new Date().toISOString(), JSON.stringify(result), importId]);
    logActivity(db, {
      actor,
      entityType: "import",
      entityId: importId,
      projectId: null,
      action: "rollback",
      summary: `Rolled back import of ${imp.file_name}: ${result.reverted} values restored, ${result.removed} records removed, ${result.keptLaterEdits.length} later edits kept`,
    });
  });
  return result;
}

function countDependants(db: Db, projectId: string, importId: string): number {
  let n = 0;
  for (const t of ["milestones", "actions", "decisions", "purchase_orders", "actuals", "forecasts", "risks"]) {
    n +=
      db.get<{ n: number }>(
        `SELECT count(*) AS n FROM ${t} WHERE project_id = ? AND id NOT IN (SELECT entity_id FROM import_changes WHERE import_id = ? AND op = 'insert')`,
        [projectId, importId],
      )?.n ?? 0;
  }
  return n;
}

function countPoDependants(db: Db, poId: string, importId: string): number {
  return (
    db.get<{ n: number }>(
      "SELECT count(*) AS n FROM actuals WHERE po_id = ? AND id NOT IN (SELECT entity_id FROM import_changes WHERE import_id = ? AND op = 'insert')",
      [poId, importId],
    )?.n ?? 0
  );
}

// ---------- reusable mapping templates ----------

export interface MappingTemplate {
  id: string;
  name: string;
  recordType: RecordType;
  mapping: Record<string, string | null>; // target → header text
  matchKey: MatchKey;
  headerSignature: string;
}

export function saveTemplate(db: Db, name: string, recordType: RecordType, headers: string[], mapping: Mapping, matchKey: MatchKey): string {
  const id = newId();
  const now = new Date().toISOString();
  db.tx(() => {
    db.run("INSERT INTO mapping_templates (id, name, record_type, mapping_json, header_signature, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", [
      id, name, recordType, JSON.stringify({ mapping: mappingByHeader(headers, mapping), matchKey }), headerSignature(headers), now, now,
    ]);
  });
  return id;
}

export function listTemplates(db: Db, recordType?: RecordType): MappingTemplate[] {
  const rows = recordType
    ? db.all<Record<string, string>>("SELECT * FROM mapping_templates WHERE record_type = ? ORDER BY name", [recordType])
    : db.all<Record<string, string>>("SELECT * FROM mapping_templates ORDER BY name");
  return rows.map((r) => {
    const j = JSON.parse(r.mapping_json);
    return { id: r.id, name: r.name, recordType: r.record_type as RecordType, mapping: j.mapping, matchKey: j.matchKey, headerSignature: r.header_signature };
  });
}

export function deleteTemplate(db: Db, id: string): void {
  db.tx(() => db.run("DELETE FROM mapping_templates WHERE id = ?", [id]));
}

/** Applies a template to a sheet's headers. Returns null if any mapped header is missing. */
export function applyTemplate(t: MappingTemplate, headers: string[]): Mapping | null {
  const norm = headers.map(normaliseHeader);
  const m: Mapping = Object.fromEntries(TARGETS[t.recordType].map((f) => [f.key, null]));
  for (const [key, header] of Object.entries(t.mapping)) {
    if (header === null) continue;
    const idx = norm.indexOf(normaliseHeader(header));
    if (idx < 0) return null;
    m[key] = idx;
  }
  return m;
}
