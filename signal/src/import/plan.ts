// Builds a row-by-row import preview. Nothing is written here.
//
// Rules (see PRODUCT_REQUIREMENTS.md § "Import"):
//  • Rows are matched to existing records by a stable key the user confirms (e.g. project reference).
//  • Ambiguous matches (two candidate records) and duplicate keys within the file are conflicts —
//    Signal never guesses. The user corrects or excludes the row.
//  • A blank cell never erases a value already in Signal.
//  • A record missing from the file is left alone (absence is not a deletion).
//  • If a field was edited by hand in Signal since it was imported and the file disagrees, the user
//    must choose which value to keep.
//  • Cached formula results are labelled; formulas without a saved result are treated as unknown.

import type { Db } from "../db/db";
import { getProvenance, getSettings, listActions, listActuals, listMilestones, listProjects, listPurchaseOrders } from "../db/repo";
import type { WorkspaceKind } from "../domain/types";
import { parseCell, TARGETS, type Mapping, type ParsedValue, type RecordType } from "./mapping";
import { cellText, type ParsedFile } from "./workbook";

export type MatchKey = "reference" | "name" | "project+name" | "project+title" | "poNumber" | "invoiceRef";

export const MATCH_KEYS: Record<RecordType, { key: MatchKey; label: string }[]> = {
  project: [
    { key: "reference", label: "Project reference" },
    { key: "name", label: "Project name" },
  ],
  milestone: [{ key: "project+name", label: "Project and milestone name" }],
  action: [
    { key: "reference", label: "Action ID" },
    { key: "project+title", label: "Project and action text" },
  ],
  purchase_order: [{ key: "poNumber", label: "Order number" }],
  actual: [{ key: "invoiceRef", label: "Project and invoice reference" }],
};

export interface ImportSettings {
  recordType: RecordType;
  sheetIndex: number;
  headerRow: number; // 0-based
  mapping: Mapping;
  matchKey: MatchKey;
  /** Corrected cell text: rowIndex → field key → text. */
  overrides: Record<number, Record<string, string>>;
  excluded: number[];
  /** Field-level choices for manual-edit conflicts: rowIndex → field → keep "signal" or use "file". */
  resolutions: Record<number, Record<string, "file" | "signal">>;
}

export type RowStatus = "new" | "changed" | "unchanged" | "conflict" | "invalid" | "excluded";

export interface FieldDiff {
  field: string;
  label: string;
  current: unknown;
  incoming: unknown;
  manualEdit: boolean;
  resolution?: "file" | "signal";
}

export interface RowPlan {
  rowIndex: number;
  rowNumber: number;
  status: RowStatus;
  key: string;
  targetId: string | null;
  values: Record<string, unknown>;
  display: Record<string, string>;
  diffs: FieldDiff[];
  errors: string[];
  conflicts: string[];
  warnings: string[];
  cachedFields: string[];
}

export interface ImportPlan {
  rows: RowPlan[];
  headers: string[];
  blockers: string[];
  counts: Record<RowStatus, number>;
  missingRequired: string[];
}

export function defaultMatchKey(type: RecordType, mapping: Mapping): MatchKey {
  if (type === "action") return mapping.reference !== null && mapping.reference !== undefined ? "reference" : "project+title";
  return MATCH_KEYS[type][0].key;
}

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

interface Lookup {
  byKey: Map<string, string[]>;
  records: Map<string, Record<string, unknown>>;
}

function buildLookup(db: Db, type: RecordType, matchKey: MatchKey): Lookup {
  const byKey = new Map<string, string[]>();
  const records = new Map<string, Record<string, unknown>>();
  const add = (k: string, rec: Record<string, unknown>) => {
    records.set(rec.id as string, rec);
    if (!k) return;
    const arr = byKey.get(k) ?? [];
    arr.push(rec.id as string);
    byKey.set(k, arr);
  };
  if (type === "project") for (const p of listProjects(db)) add(matchKey === "name" ? norm(p.name) : norm(p.reference), p as unknown as Record<string, unknown>);
  if (type === "milestone") for (const m of listMilestones(db)) add(`${m.projectId}|${norm(m.name)}`, m as unknown as Record<string, unknown>);
  if (type === "action")
    for (const a of listActions(db)) add(matchKey === "reference" ? (a.reference ? `${a.projectId}|${norm(a.reference)}` : "") : `${a.projectId}|${norm(a.title)}`, a as unknown as Record<string, unknown>);
  if (type === "purchase_order") for (const po of listPurchaseOrders(db)) add(norm(po.poNumber), po as unknown as Record<string, unknown>);
  if (type === "actual") for (const a of listActuals(db)) add(`${a.projectId}|${norm(a.invoiceRef)}`, a as unknown as Record<string, unknown>);
  return { byKey, records };
}

export function buildPlan(db: Db, file: ParsedFile, s: ImportSettings, workspaceKind: WorkspaceKind): ImportPlan {
  const sheet = file.sheets[s.sheetIndex];
  const blockers: string[] = [];
  if (file.isSignalSample && workspaceKind === "customer") {
    blockers.push("This is Signal's fictional sample tracker. Sample data cannot be imported into a customer workspace; switch to the demo workspace to try it.");
  }
  const headers = (sheet?.rows[s.headerRow] ?? []).map(cellText);
  const targets = TARGETS[s.recordType];
  const missingRequired = targets.filter((t) => t.required && (s.mapping[t.key] === null || s.mapping[t.key] === undefined)).map((t) => t.label);
  if (s.recordType === "action" && s.matchKey === "reference" && (s.mapping.reference === null || s.mapping.reference === undefined)) {
    missingRequired.push("Action ID (needed to match by Action ID)");
  }
  const counts: Record<RowStatus, number> = { new: 0, changed: 0, unchanged: 0, conflict: 0, invalid: 0, excluded: 0 };
  if (!sheet || missingRequired.length) return { rows: [], headers, blockers, counts, missingRequired };

  const settings = getSettings(db);
  const projects = listProjects(db);
  const projByRef = new Map<string, string[]>();
  const projByName = new Map<string, string[]>();
  for (const p of projects) {
    projByRef.set(norm(p.reference), [...(projByRef.get(norm(p.reference)) ?? []), p.id]);
    projByName.set(norm(p.name), [...(projByName.get(norm(p.name)) ?? []), p.id]);
  }
  const projCurrency = new Map(projects.map((p) => [p.id, p.currency]));
  const pos = listPurchaseOrders(db);
  const posByNumber = new Map<string, typeof pos>();
  for (const po of pos) posByNumber.set(norm(po.poNumber), [...(posByNumber.get(norm(po.poNumber)) ?? []), po]);
  const lookup = buildLookup(db, s.recordType, s.matchKey);
  const excluded = new Set(s.excluded);

  const rows: RowPlan[] = [];
  for (let ri = s.headerRow + 1; ri < sheet.rows.length; ri++) {
    const r = sheet.rows[ri] ?? [];
    const ov = s.overrides[ri] ?? {};
    const mappedCells = targets.map((t) => (s.mapping[t.key] !== null && s.mapping[t.key] !== undefined ? r[s.mapping[t.key]!] : undefined));
    const hasOverride = Object.keys(ov).length > 0;
    if (!hasOverride && mappedCells.every((c) => !c || (c.kind === "empty" && !c.formula))) continue; // blank row

    const plan: RowPlan = {
      rowIndex: ri,
      rowNumber: ri + 1,
      status: "new",
      key: "",
      targetId: null,
      values: {},
      display: {},
      diffs: [],
      errors: [],
      conflicts: [],
      warnings: [],
      cachedFields: [],
    };
    const parsed: Record<string, ParsedValue> = {};
    targets.forEach((t, i) => {
      if (s.mapping[t.key] === null || s.mapping[t.key] === undefined) return;
      const cell = mappedCells[i];
      const pv = parseCell(t, cell, ov[t.key]);
      parsed[t.key] = pv;
      plan.display[t.key] = ov[t.key] !== undefined ? ov[t.key] : cellText(cell);
      if (pv.error) plan.errors.push(pv.error);
      if (pv.unknown) plan.warnings.push(`${t.label}: formula has no saved value, so it is left unknown`);
      else if (pv.cached && pv.value !== null && ov[t.key] === undefined) plan.cachedFields.push(t.key);
    });
    if (plan.cachedFields.length) {
      plan.warnings.push(`Cached formula result used for ${plan.cachedFields.map((k) => targets.find((t) => t.key === k)!.label).join(", ")} — flagged for review after import`);
    }

    // Resolve the parent project for child records.
    let projectId: string | null = null;
    if (s.recordType !== "project") {
      const ref = parsed.projectRef?.value;
      if (ref === null || ref === undefined) plan.errors.push("Project is blank");
      else {
        const byRef = projByRef.get(norm(ref)) ?? [];
        const byName = projByName.get(norm(ref)) ?? [];
        const candidates = byRef.length ? byRef : byName;
        if (candidates.length === 1) projectId = candidates[0];
        else if (candidates.length > 1) plan.conflicts.push(`"${ref}" matches ${candidates.length} projects. Correct it to a unique project reference.`);
        else plan.errors.push(`Project "${ref}" is not in this workspace. Import the projects sheet first, or correct the value.`);
      }
    }

    // Build the values to write.
    const v: Record<string, unknown> = {};
    for (const t of targets) {
      if (t.key === "projectRef") continue;
      const pv = parsed[t.key];
      if (!pv || pv.value === null) continue;
      v[t.key] = pv.value;
    }
    if (projectId) v.projectId = projectId;
    if (s.recordType === "actual") {
      delete v.poNumber;
      const poNum = parsed.poNumber?.value;
      if (poNum !== null && poNum !== undefined) {
        const cands = posByNumber.get(norm(poNum)) ?? [];
        if (cands.length === 1) {
          if (projectId && cands[0].projectId !== projectId) plan.errors.push(`Order ${poNum} belongs to a different project.`);
          else v.poId = cands[0].id;
        } else if (cands.length > 1) plan.conflicts.push(`Order number ${poNum} matches more than one order.`);
        else plan.errors.push(`Order ${poNum} is not in this workspace. Import purchase orders first, or clear the order number to record the invoice as unmatched.`);
      }
    }

    // Match key.
    switch (s.matchKey) {
      case "reference":
        if (s.recordType === "project") plan.key = norm(v.reference);
        else plan.key = v.reference && projectId ? `${projectId}|${norm(v.reference)}` : "";
        if (!v.reference) plan.errors.push(s.recordType === "project" ? "Reference is blank" : "Action ID is blank");
        break;
      case "name":
        plan.key = norm(v.name);
        break;
      case "project+name":
        plan.key = projectId && v.name ? `${projectId}|${norm(v.name)}` : "";
        break;
      case "project+title":
        plan.key = projectId && v.title ? `${projectId}|${norm(v.title)}` : "";
        break;
      case "poNumber":
        plan.key = norm(v.poNumber);
        break;
      case "invoiceRef":
        plan.key = projectId && v.invoiceRef ? `${projectId}|${norm(v.invoiceRef)}` : "";
        break;
    }

    const matches = plan.key ? lookup.byKey.get(plan.key) ?? [] : [];
    if (matches.length > 1) plan.conflicts.push(`Matches ${matches.length} existing records. Signal will not guess which one; correct the key or exclude the row.`);
    else if (matches.length === 1) plan.targetId = matches[0];

    if (plan.targetId) {
      const current = lookup.records.get(plan.targetId)!;
      if (s.recordType === "purchase_order" && projectId && current.projectId !== projectId) {
        plan.conflicts.push(`Order ${v.poNumber} already exists on a different project.`);
      }
      const prov = new Map(getProvenance(db, s.recordType, plan.targetId).map((p) => [p.field, p]));
      const res = s.resolutions[ri] ?? {};
      for (const [field, incoming] of Object.entries(v)) {
        if (field === "projectId") continue;
        let cur = current[field] ?? null;
        let inc: unknown = incoming;
        const t = targets.find((x) => x.key === field);
        if (t?.type === "day-timestamp" && typeof cur === "string") cur = cur.slice(0, 10);
        if (cur === inc) continue;
        // A "last update" date never moves backwards: an older spreadsheet must not make a
        // project look less recently updated than it is in Signal.
        if (field === "lastUpdateAt" && typeof cur === "string" && typeof inc === "string" && inc.slice(0, 10) < cur) continue;
        if (t?.type === "day-timestamp") inc = incoming;
        const manual = prov.get(field)?.origin === "manual";
        plan.diffs.push({ field, label: t?.label ?? field, current: cur, incoming: inc, manualEdit: manual, resolution: manual ? res[field] : "file" });
      }
    } else if (!plan.conflicts.length) {
      for (const t of targets) {
        if (!t.required || t.key === "projectRef") continue;
        if (v[t.key] === undefined && !plan.errors.some((e) => e.startsWith(t.label))) plan.errors.push(`${t.label} is required for a new record`);
      }
      // New records take the project's currency (child records) or the workspace default (projects).
      if (v.currency === undefined) v.currency = projectId ? projCurrency.get(projectId) : settings.defaultCurrency;
    }
    plan.values = v;
    rows.push(plan);
  }

  // Duplicate keys within the file.
  const byKey = new Map<string, RowPlan[]>();
  for (const p of rows) {
    if (!p.key || excluded.has(p.rowIndex)) continue;
    byKey.set(p.key, [...(byKey.get(p.key) ?? []), p]);
  }
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    for (const p of group) p.conflicts.push(`The same key appears on ${group.length} rows (${group.map((g) => g.rowNumber).join(", ")}). Exclude all but one.`);
  }

  for (const p of rows) {
    if (excluded.has(p.rowIndex)) p.status = "excluded";
    else if (p.errors.length) p.status = "invalid";
    else if (p.conflicts.length || p.diffs.some((d) => d.manualEdit && !d.resolution)) p.status = "conflict";
    else if (!p.targetId) p.status = "new";
    else if (p.diffs.some((d) => d.resolution === "file")) p.status = "changed";
    else p.status = "unchanged";
    counts[p.status]++;
  }
  return { rows, headers, blockers, counts, missingRequired };
}

export function canConfirm(plan: ImportPlan): { ok: boolean; reason?: string } {
  if (plan.blockers.length) return { ok: false, reason: plan.blockers[0] };
  if (plan.missingRequired.length) return { ok: false, reason: `Map the required columns: ${plan.missingRequired.join(", ")}` };
  if (plan.counts.invalid) return { ok: false, reason: `Correct or exclude ${plan.counts.invalid} invalid row${plan.counts.invalid === 1 ? "" : "s"}` };
  if (plan.counts.conflict) return { ok: false, reason: `Resolve or exclude ${plan.counts.conflict} conflicting row${plan.counts.conflict === 1 ? "" : "s"}` };
  if (!plan.counts.new && !plan.counts.changed && !plan.rows.some((r) => r.status === "unchanged" && r.cachedFields.length)) {
    return { ok: true, reason: "Nothing to change — confirming records the refresh only" };
  }
  return { ok: true };
}
