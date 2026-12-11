// Data access. Every mutation records who/what changed it (field provenance), keeps milestone
// date history, and writes the workspace activity log. Callers wrap work in `db.tx()`.

import type {
  Action,
  ActivityEntry,
  ActualCost,
  BudgetRevision,
  CostForecast,
  Decision,
  DecisionEvent,
  Milestone,
  MilestoneDateChange,
  Project,
  PurchaseOrder,
  Risk,
  WorkspaceKind,
  WorkspaceSettings,
} from "../domain/types";
import { DEFAULT_THRESHOLDS } from "../domain/types";
import { camelToSnake, toCamel, type Db, type Param } from "./db";

export type EntityType = "project" | "milestone" | "action" | "decision" | "purchase_order" | "actual" | "forecast" | "risk";

interface EntityDef {
  table: string;
  label: string;
  fields: string[]; // camelCase, excluding id/createdAt/updatedAt
  title: (r: Record<string, unknown>) => string;
}

export const ENTITIES: Record<EntityType, EntityDef> = {
  project: {
    table: "projects",
    label: "Project",
    fields: [
      "reference", "name", "customer", "manager", "engineeringLead", "description", "startDate", "plannedFinish",
      "forecastFinish", "actualFinish", "approvedBudgetMinor", "currency", "completionPct", "reportingFrequency",
      "status", "lastUpdateAt", "notes", "archivedAt",
    ],
    title: (r) => String(r.name),
  },
  milestone: {
    table: "milestones",
    label: "Milestone",
    fields: ["projectId", "name", "owner", "baselineDate", "forecastDate", "actualDate", "status", "notes", "sortOrder"],
    title: (r) => String(r.name),
  },
  action: {
    table: "actions",
    label: "Action",
    fields: ["projectId", "reference", "title", "owner", "priority", "dueDate", "status", "evidence", "comments", "milestoneId", "completedAt"],
    title: (r) => String(r.title),
  },
  decision: {
    table: "decisions",
    label: "Decision",
    fields: [
      "projectId", "title", "background", "options", "recommendation", "financialImpactMinor", "timingImpactDays",
      "owner", "requiredBy", "context", "status", "finalDecision", "decidedAt", "decidedBy", "milestoneId",
    ],
    title: (r) => String(r.title),
  },
  purchase_order: {
    table: "purchase_orders",
    label: "Purchase order",
    fields: ["projectId", "poNumber", "supplier", "category", "description", "valueMinor", "currency", "status", "orderDate"],
    title: (r) => `Order ${r.poNumber}`,
  },
  actual: {
    table: "actuals",
    label: "Invoice",
    fields: ["projectId", "poId", "invoiceRef", "supplier", "amountMinor", "currency", "invoiceDate", "category", "description"],
    title: (r) => `Invoice ${r.invoiceRef}`,
  },
  forecast: {
    table: "forecasts",
    label: "Forecast",
    fields: ["projectId", "description", "category", "amountMinor", "currency", "expectedMonth"],
    title: (r) => String(r.description),
  },
  risk: {
    table: "risks",
    label: "Risk",
    fields: [
      "projectId", "description", "owner", "probability", "impact", "mitigation", "residualProbability",
      "residualImpact", "dueDate", "status",
    ],
    title: (r) => String(r.description),
  },
};

export const FIELD_LABELS: Record<string, string> = {
  reference: "Reference", name: "Name", customer: "Customer", manager: "Project manager", engineeringLead: "Engineering lead",
  description: "Description", startDate: "Start date", plannedFinish: "Planned finish", forecastFinish: "Forecast finish",
  actualFinish: "Actual finish", approvedBudgetMinor: "Approved budget", currency: "Currency", completionPct: "Completion",
  reportingFrequency: "Reporting frequency", status: "Status", lastUpdateAt: "Last update", notes: "Notes",
  owner: "Owner", baselineDate: "Baseline date", forecastDate: "Forecast date", actualDate: "Actual date", title: "Title",
  priority: "Priority", dueDate: "Due date", evidence: "Evidence", comments: "Comments", requiredBy: "Required by",
  poNumber: "Order number", supplier: "Supplier", category: "Category", valueMinor: "Order value", amountMinor: "Amount",
  invoiceRef: "Invoice reference", invoiceDate: "Invoice date", orderDate: "Order date", probability: "Probability",
  impact: "Impact", mitigation: "Mitigation", recommendation: "Recommendation", finalDecision: "Final decision",
};

export type Origin = "manual" | "import" | "seed" | "rollback";

export interface WriteContext {
  actor: string;
  origin: Origin;
  now?: string;
  importId?: string;
  sourceFile?: string;
  sourceSheet?: string;
  sourceRow?: number;
  /** Fields whose values came from cached spreadsheet formula results. */
  cachedFields?: Set<string>;
  reason?: string;
  /** Skip the activity log (used by bulk seed). */
  quiet?: boolean;
}

export function newId(): string {
  return crypto.randomUUID();
}

const nowIso = (ctx: WriteContext) => ctx.now ?? new Date().toISOString();

// ---------- generic reads ----------

export function getRecord<T>(db: Db, type: EntityType, id: string): T | undefined {
  const row = db.get(`SELECT * FROM ${ENTITIES[type].table} WHERE id = ?`, [id]);
  return row ? toCamel<T>(row) : undefined;
}

export function listRecords<T>(db: Db, type: EntityType, where = "", params: Param[] = [], order = ""): T[] {
  const sql = `SELECT * FROM ${ENTITIES[type].table}${where ? ` WHERE ${where}` : ""}${order ? ` ORDER BY ${order}` : ""}`;
  return db.all(sql, params).map((r) => toCamel<T>(r));
}

export const listProjects = (db: Db, includeArchived = true) =>
  listRecords<Project>(db, "project", includeArchived ? "" : "archived_at IS NULL", [], "name COLLATE NOCASE");
export const listMilestones = (db: Db, projectId?: string) =>
  projectId
    ? listRecords<Milestone>(db, "milestone", "project_id = ?", [projectId], "sort_order, forecast_date")
    : listRecords<Milestone>(db, "milestone", "", [], "project_id, sort_order, forecast_date");
export const listActions = (db: Db, projectId?: string) =>
  projectId
    ? listRecords<Action>(db, "action", "project_id = ?", [projectId], "due_date IS NULL, due_date")
    : listRecords<Action>(db, "action", "", [], "due_date IS NULL, due_date");
export const listDecisions = (db: Db, projectId?: string) =>
  projectId
    ? listRecords<Decision>(db, "decision", "project_id = ?", [projectId], "required_by IS NULL, required_by")
    : listRecords<Decision>(db, "decision", "", [], "required_by IS NULL, required_by");
export const listPurchaseOrders = (db: Db, projectId?: string) =>
  projectId
    ? listRecords<PurchaseOrder>(db, "purchase_order", "project_id = ?", [projectId], "po_number")
    : listRecords<PurchaseOrder>(db, "purchase_order", "", [], "po_number");
export const listActuals = (db: Db, projectId?: string) =>
  projectId
    ? listRecords<ActualCost>(db, "actual", "project_id = ?", [projectId], "invoice_date")
    : listRecords<ActualCost>(db, "actual", "", [], "invoice_date");
export const listForecasts = (db: Db, projectId?: string) =>
  projectId
    ? listRecords<CostForecast>(db, "forecast", "project_id = ?", [projectId], "expected_month")
    : listRecords<CostForecast>(db, "forecast", "", [], "expected_month");
export const listRisks = (db: Db, projectId?: string) =>
  projectId
    ? listRecords<Risk>(db, "risk", "project_id = ?", [projectId], "probability * impact DESC")
    : listRecords<Risk>(db, "risk", "", [], "probability * impact DESC");

export function listDateChanges(db: Db, milestoneId?: string): MilestoneDateChange[] {
  const rows = milestoneId
    ? db.all("SELECT * FROM milestone_date_changes WHERE milestone_id = ? ORDER BY changed_at DESC", [milestoneId])
    : db.all("SELECT * FROM milestone_date_changes ORDER BY changed_at DESC");
  return rows.map((r) => toCamel<MilestoneDateChange>(r));
}

export function listDecisionEvents(db: Db, decisionId: string): DecisionEvent[] {
  return db.all("SELECT * FROM decision_events WHERE decision_id = ? ORDER BY at DESC", [decisionId]).map((r) => toCamel<DecisionEvent>(r));
}

export function listBudgetRevisions(db: Db, projectId: string): BudgetRevision[] {
  return db
    .all("SELECT * FROM budget_revisions WHERE project_id = ? ORDER BY revised_at DESC", [projectId])
    .map((r) => toCamel<BudgetRevision>(r));
}

export function listActivity(db: Db, projectId?: string, limit = 200): ActivityEntry[] {
  const rows = projectId
    ? db.all("SELECT * FROM activity_log WHERE project_id = ? ORDER BY at DESC, rowid DESC LIMIT ?", [projectId, limit])
    : db.all("SELECT * FROM activity_log ORDER BY at DESC, rowid DESC LIMIT ?", [limit]);
  return rows.map((r) => toCamel<ActivityEntry>(r));
}

// ---------- provenance ----------

export interface Provenance {
  entityType: string;
  entityId: string;
  field: string;
  origin: Origin;
  importId: string | null;
  sourceFile: string | null;
  sourceSheet: string | null;
  sourceRow: number | null;
  cachedFormula: number;
  reviewStatus: "none" | "pending" | "confirmed";
  updatedAt: string;
}

export function getProvenance(db: Db, type: EntityType, id: string): Provenance[] {
  return db
    .all("SELECT * FROM field_provenance WHERE entity_type = ? AND entity_id = ?", [type, id])
    .map((r) => toCamel<Provenance>(r));
}

function writeProvenance(db: Db, type: EntityType, id: string, field: string, ctx: WriteContext): void {
  const cached = ctx.cachedFields?.has(field) ? 1 : 0;
  db.run(
    `INSERT INTO field_provenance (entity_type, entity_id, field, origin, import_id, source_file, source_sheet, source_row, cached_formula, review_status, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (entity_type, entity_id, field) DO UPDATE SET
       origin = excluded.origin, import_id = excluded.import_id, source_file = excluded.source_file,
       source_sheet = excluded.source_sheet, source_row = excluded.source_row, cached_formula = excluded.cached_formula,
       review_status = excluded.review_status, updated_at = excluded.updated_at`,
    [
      type, id, field, ctx.origin, ctx.importId ?? null, ctx.sourceFile ?? null, ctx.sourceSheet ?? null,
      ctx.sourceRow ?? null, cached, cached ? "pending" : "none", nowIso(ctx),
    ],
  );
}

export function confirmReviewedValue(db: Db, type: string, id: string, field: string, actor: string): void {
  db.tx(() => {
    db.run(
      "UPDATE field_provenance SET review_status = 'confirmed' WHERE entity_type = ? AND entity_id = ? AND field = ?",
      [type, id, field],
    );
    const rec = ENTITIES[type as EntityType] ? getRecord<Record<string, unknown>>(db, type as EntityType, id) : undefined;
    logActivity(db, {
      actor,
      entityType: type,
      entityId: id,
      projectId: (rec?.projectId as string) ?? (type === "project" ? id : null),
      action: "review",
      summary: `Confirmed imported ${FIELD_LABELS[field] ?? field}${rec ? ` on ${ENTITIES[type as EntityType].title(rec)}` : ""}`,
    });
  });
}

// ---------- activity ----------

export function logActivity(
  db: Db,
  e: { actor: string; entityType: string; entityId: string | null; projectId: string | null; action: string; summary: string; at?: string },
): void {
  db.run(
    "INSERT INTO activity_log (id, at, actor, entity_type, entity_id, project_id, action, summary) VALUES (?,?,?,?,?,?,?,?)",
    [newId(), e.at ?? new Date().toISOString(), e.actor, e.entityType, e.entityId, e.projectId, e.action, e.summary],
  );
}

function projectIdOf(type: EntityType, rec: Record<string, unknown>): string | null {
  return type === "project" ? (rec.id as string) : ((rec.projectId as string) ?? null);
}

function describeValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "blank";
  if (field.endsWith("Minor") && typeof v === "number") return `£${(v / 100).toLocaleString("en-GB")}`;
  return String(v);
}

// ---------- generic writes ----------

function insertRecordInner<T extends { id: string }>(
  db: Db,
  type: EntityType,
  values: Partial<T> & Record<string, unknown>,
  ctx: WriteContext,
): string {
  const def = ENTITIES[type];
  const id = (values.id as string) ?? newId();
  const now = nowIso(ctx);
  const cols = ["id", ...def.fields, "createdAt", "updatedAt"];
  const vals: Param[] = cols.map((c) => {
    if (c === "id") return id;
    if (c === "createdAt" || c === "updatedAt") return (values[c] as string) ?? now;
    const v = values[c];
    return v === undefined ? defaultFor(type, c) : (v as Param);
  });
  db.run(
    `INSERT INTO ${def.table} (${cols.map(camelToSnake).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
    vals,
  );
  for (const f of def.fields) {
    if (values[f] !== undefined && values[f] !== null) writeProvenance(db, type, id, f, ctx);
  }
  if (type === "milestone") {
    for (const f of ["baseline", "forecast", "actual"] as const) {
      const v = values[`${f}Date`] as string | null | undefined;
      if (v) recordDateChange(db, id, f, null, v, ctx);
    }
  }
  if (type === "decision") addDecisionEvent(db, id, ctx.actor, "Raised", (values.title as string) ?? null, now);
  const full = { ...values, id };
  if (!ctx.quiet) {
    logActivity(db, {
      actor: ctx.actor,
      at: now,
      entityType: type,
      entityId: id,
      projectId: projectIdOf(type, full),
      action: "create",
      summary: `${ctx.origin === "import" ? "Imported" : "Added"} ${def.label.toLowerCase()} "${def.title(full)}"`,
    });
  }
  if (ctx.origin === "manual" && type !== "project") touchProject(db, projectIdOf(type, full), now);
  return id;
}

function defaultFor(type: EntityType, field: string): Param {
  if (field === "currency") return "GBP";
  if (field === "status") {
    return ({ project: "On track", milestone: "Planned", action: "Open", decision: "Open", purchase_order: "Approved", risk: "Open" } as Record<string, string>)[type] ?? null;
  }
  if (field === "priority") return "Medium";
  if (field === "reportingFrequency") return "Weekly";
  if (field === "sortOrder") return 0;
  return null;
}

export interface FieldChange {
  field: string;
  oldValue: unknown;
  newValue: unknown;
}

/** Applies `patch`, returning the fields that actually changed. No-op patches write nothing. */
function updateRecordInner(
  db: Db,
  type: EntityType,
  id: string,
  patch: Record<string, unknown>,
  ctx: WriteContext,
): FieldChange[] {
  const def = ENTITIES[type];
  const current = getRecord<Record<string, unknown>>(db, type, id);
  if (!current) throw new Error(`${def.label} not found`);
  const now = nowIso(ctx);
  const changes: FieldChange[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (!def.fields.includes(k) || v === undefined) continue;
    const old = current[k] ?? null;
    const nv = v === "" ? null : v;
    if (old === nv) {
      // Same value re-confirmed by an import still refreshes its provenance.
      if (ctx.origin === "import") writeProvenance(db, type, id, k, ctx);
      continue;
    }
    changes.push({ field: k, oldValue: old, newValue: nv });
  }
  // Completing an action stamps its completion time.
  if (type === "action") {
    const st = changes.find((c) => c.field === "status");
    if (st) {
      const done = st.newValue === "Done";
      const completed = done ? now : null;
      if ((current.completedAt ?? null) !== completed) changes.push({ field: "completedAt", oldValue: current.completedAt ?? null, newValue: completed });
    }
  }
  if (changes.length === 0) return [];
  const sets = changes.map((c) => `${camelToSnake(c.field)} = ?`).join(", ");
  db.run(`UPDATE ${def.table} SET ${sets}, updated_at = ? WHERE id = ?`, [
    ...changes.map((c) => c.newValue as Param),
    now,
    id,
  ]);
  for (const c of changes) writeProvenance(db, type, id, c.field, ctx);

  if (type === "milestone") {
    for (const c of changes) {
      const m = /^(baseline|forecast|actual)Date$/.exec(c.field);
      if (m) recordDateChange(db, id, m[1] as "baseline" | "forecast" | "actual", c.oldValue as string | null, c.newValue as string | null, ctx);
    }
  }
  if (type === "project") {
    const b = changes.find((c) => c.field === "approvedBudgetMinor");
    if (b) {
      db.run(
        "INSERT INTO budget_revisions (id, project_id, previous_minor, new_minor, reason, revised_at, revised_by) VALUES (?,?,?,?,?,?,?)",
        [newId(), id, b.oldValue as Param, b.newValue as Param, ctx.reason ?? null, now, ctx.actor],
      );
    }
  }
  if (type === "decision") {
    const st = changes.find((c) => c.field === "status");
    if (st) addDecisionEvent(db, id, ctx.actor, `Status: ${st.newValue}`, (patch.finalDecision as string) ?? null, now);
    else addDecisionEvent(db, id, ctx.actor, "Updated", changes.map((c) => FIELD_LABELS[c.field] ?? c.field).join(", "), now);
  }

  const merged = { ...current, ...Object.fromEntries(changes.map((c) => [c.field, c.newValue])) };
  if (!ctx.quiet) {
    const verb = ctx.origin === "import" ? "Import updated" : ctx.origin === "rollback" ? "Rollback restored" : "Updated";
    const detail = changes
      .filter((c) => c.field !== "completedAt" && c.field !== "lastUpdateAt")
      .map((c) => `${FIELD_LABELS[c.field] ?? c.field}: ${describeValue(c.field, c.oldValue)} → ${describeValue(c.field, c.newValue)}`)
      .join("; ");
    logActivity(db, {
      actor: ctx.actor,
      at: now,
      entityType: type,
      entityId: id,
      projectId: projectIdOf(type, merged),
      action: "update",
      summary: `${verb} ${def.label.toLowerCase()} "${def.title(merged)}"${detail ? ` — ${detail}` : ""}`,
    });
  }
  if (ctx.origin === "manual") touchProject(db, projectIdOf(type, merged), now);
  return changes;
}

function deleteRecordInner(db: Db, type: EntityType, id: string, ctx: WriteContext): void {
  const def = ENTITIES[type];
  const current = getRecord<Record<string, unknown>>(db, type, id);
  if (!current) return;
  db.run(`DELETE FROM ${def.table} WHERE id = ?`, [id]);
  db.run("DELETE FROM field_provenance WHERE entity_type = ? AND entity_id = ?", [type, id]);
  if (type === "project") {
    db.run("DELETE FROM field_provenance WHERE entity_id NOT IN (SELECT id FROM projects UNION SELECT id FROM milestones UNION SELECT id FROM actions UNION SELECT id FROM decisions UNION SELECT id FROM purchase_orders UNION SELECT id FROM actuals UNION SELECT id FROM forecasts UNION SELECT id FROM risks)");
  }
  logActivity(db, {
    actor: ctx.actor,
    entityType: type,
    entityId: id,
    projectId: type === "project" ? null : (current.projectId as string),
    action: "delete",
    summary: `Deleted ${def.label.toLowerCase()} "${def.title(current)}"`,
  });
  if (ctx.origin === "manual" && type !== "project") touchProject(db, current.projectId as string, nowIso(ctx));
}

/** A manual change to any of a project's records counts as a project update. */
function touchProject(db: Db, projectId: string | null, now: string): void {
  if (!projectId) return;
  db.run("UPDATE projects SET last_update_at = ? WHERE id = ?", [now, projectId]);
}

function recordDateChange(
  db: Db,
  milestoneId: string,
  field: "baseline" | "forecast" | "actual",
  oldDate: string | null,
  newDate: string | null,
  ctx: WriteContext,
): void {
  db.run(
    "INSERT INTO milestone_date_changes (id, milestone_id, field, old_date, new_date, changed_by, change_source, changed_at, reason) VALUES (?,?,?,?,?,?,?,?,?)",
    [newId(), milestoneId, field, oldDate, newDate, ctx.actor, ctx.origin === "manual" ? "user" : ctx.origin, nowIso(ctx), ctx.reason ?? null],
  );
}

function addDecisionEvent(db: Db, decisionId: string, by: string, event: string, detail: string | null, at: string): void {
  db.run("INSERT INTO decision_events (id, decision_id, at, by, event, detail) VALUES (?,?,?,?,?,?)", [newId(), decisionId, at, by, event, detail]);
}

/** Each record write is atomic (record + provenance + history + activity) and triggers a save. */
export function insertRecord<T extends { id: string }>(db: Db, type: EntityType, values: Partial<T> & Record<string, unknown>, ctx: WriteContext): string {
  return db.tx(() => insertRecordInner<T>(db, type, values, ctx));
}
export function updateRecord(db: Db, type: EntityType, id: string, patch: Record<string, unknown>, ctx: WriteContext): FieldChange[] {
  return db.tx(() => updateRecordInner(db, type, id, patch, ctx));
}
export function deleteRecord(db: Db, type: EntityType, id: string, ctx: WriteContext): void {
  db.tx(() => deleteRecordInner(db, type, id, ctx));
}

// ---------- project-level operations ----------

/**
 * Copies a project and its milestones, actions, decisions, risks, orders, invoices and forecasts
 * with fresh IDs. Approved reports, activity and import history are NOT copied.
 */
export function duplicateProject(db: Db, projectId: string, actor: string): string {
  return db.tx(() => {
    const p = getRecord<Project>(db, "project", projectId);
    if (!p) throw new Error("Project not found");
    const ctx: WriteContext = { actor, origin: "manual" };
    let ref = `${p.reference}-COPY`;
    for (let i = 2; db.get("SELECT 1 FROM projects WHERE reference = ? COLLATE NOCASE", [ref]); i++) ref = `${p.reference}-COPY${i}`;
    const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = p;
    const newPid = insertRecord<Project>(db, "project", { ...rest, reference: ref, name: `${p.name} (copy)`, archivedAt: null }, ctx);
    const msMap = new Map<string, string>();
    for (const m of listMilestones(db, projectId)) {
      const { id, createdAt: _a, updatedAt: _b, ...r } = m;
      msMap.set(id, insertRecord<Milestone>(db, "milestone", { ...r, projectId: newPid }, { ...ctx, quiet: true }));
    }
    const poMap = new Map<string, string>();
    for (const po of listPurchaseOrders(db, projectId)) {
      const { id, createdAt: _a, updatedAt: _b, ...r } = po;
      poMap.set(id, insertRecord<PurchaseOrder>(db, "purchase_order", { ...r, projectId: newPid }, { ...ctx, quiet: true }));
    }
    for (const a of listActions(db, projectId)) {
      const { id: _x, createdAt: _a, updatedAt: _b, ...r } = a;
      insertRecord<Action>(db, "action", { ...r, projectId: newPid, milestoneId: r.milestoneId ? msMap.get(r.milestoneId) ?? null : null }, { ...ctx, quiet: true });
    }
    for (const d of listDecisions(db, projectId)) {
      const { id: _x, createdAt: _a, updatedAt: _b, ...r } = d;
      insertRecord<Decision>(db, "decision", { ...r, projectId: newPid, milestoneId: r.milestoneId ? msMap.get(r.milestoneId) ?? null : null }, { ...ctx, quiet: true });
    }
    for (const a of listActuals(db, projectId)) {
      const { id: _x, createdAt: _a, updatedAt: _b, ...r } = a;
      insertRecord<ActualCost>(db, "actual", { ...r, projectId: newPid, poId: r.poId ? poMap.get(r.poId) ?? null : null }, { ...ctx, quiet: true });
    }
    for (const f of listForecasts(db, projectId)) {
      const { id: _x, createdAt: _a, updatedAt: _b, ...r } = f;
      insertRecord<CostForecast>(db, "forecast", { ...r, projectId: newPid }, { ...ctx, quiet: true });
    }
    for (const r0 of listRisks(db, projectId)) {
      const { id: _x, createdAt: _a, updatedAt: _b, ...r } = r0;
      insertRecord<Risk>(db, "risk", { ...r, projectId: newPid }, { ...ctx, quiet: true });
    }
    return newPid;
  });
}

// ---------- workspace meta and settings ----------

export function getMeta(db: Db, key: string): string | null {
  return db.get<{ value: string | null }>("SELECT value FROM workspace_meta WHERE key = ?", [key])?.value ?? null;
}

export function setMeta(db: Db, key: string, value: string | null): void {
  db.run("INSERT INTO workspace_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [key, value]);
}

export function defaultSettings(): WorkspaceSettings {
  return {
    userName: "",
    userRole: "Programme manager",
    companyName: "",
    defaultCurrency: "GBP",
    reportingFrequency: "Weekly",
    transparency: "frosted",
    transparencyLevel: 55,
    thresholds: { ...DEFAULT_THRESHOLDS },
  };
}

export function getSettings(db: Db): WorkspaceSettings {
  const raw = getMeta(db, "settings");
  const base = defaultSettings();
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceSettings>;
    return { ...base, ...parsed, thresholds: { ...base.thresholds, ...(parsed.thresholds ?? {}) } };
  } catch {
    return base;
  }
}

export function saveSettings(db: Db, s: WorkspaceSettings, actor: string): void {
  db.tx(() => {
    setMeta(db, "settings", JSON.stringify(s));
    logActivity(db, { actor, entityType: "settings", entityId: null, projectId: null, action: "update", summary: "Updated workspace settings" });
  });
}

export interface WorkspaceInfo {
  kind: WorkspaceKind;
  name: string;
  createdAt: string;
  demoAnchor: string | null;
  lastRefreshAt: string | null;
  lastRefreshSource: string | null;
  lastOpenedAt: string | null;
}

export function getWorkspaceInfo(db: Db): WorkspaceInfo {
  return {
    kind: (getMeta(db, "kind") as WorkspaceKind) ?? "customer",
    name: getMeta(db, "name") ?? "Workspace",
    createdAt: getMeta(db, "created_at") ?? "",
    demoAnchor: getMeta(db, "demo_anchor"),
    lastRefreshAt: getMeta(db, "last_refresh_at"),
    lastRefreshSource: getMeta(db, "last_refresh_source"),
    lastOpenedAt: getMeta(db, "last_opened_at"),
  };
}

/** Display name for whoever is acting (falls back to a neutral label). */
export function actorName(db: Db): string {
  const s = getSettings(db);
  return s.userName.trim() || "Signal user";
}
