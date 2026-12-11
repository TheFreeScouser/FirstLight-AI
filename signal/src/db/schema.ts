// Versioned migrations. Never edit a released migration: add a new one.
// See DATABASE_SCHEMA.md for the meaning of each table and column.

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

const V1 = `
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE workspace_meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL,
  name TEXT NOT NULL,
  customer TEXT,
  manager TEXT,
  engineering_lead TEXT,
  description TEXT,
  start_date TEXT,
  planned_finish TEXT,
  forecast_finish TEXT,
  actual_finish TEXT,
  approved_budget_minor INTEGER,
  currency TEXT NOT NULL DEFAULT 'GBP' CHECK (currency IN ('GBP','EUR','USD')),
  completion_pct INTEGER CHECK (completion_pct IS NULL OR (completion_pct BETWEEN 0 AND 100)),
  reporting_frequency TEXT NOT NULL DEFAULT 'Weekly',
  status TEXT NOT NULL CHECK (status IN ('On track','At risk','Delayed','On hold','Completed')),
  last_update_at TEXT,
  notes TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX projects_reference ON projects (reference COLLATE NOCASE);

CREATE TABLE milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  owner TEXT,
  baseline_date TEXT,
  forecast_date TEXT,
  actual_date TEXT,
  status TEXT NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned','In progress','Complete','Cancelled')),
  notes TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX milestones_project ON milestones (project_id);

CREATE TABLE milestone_date_changes (
  id TEXT PRIMARY KEY,
  milestone_id TEXT NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN ('baseline','forecast','actual')),
  old_date TEXT,
  new_date TEXT,
  changed_by TEXT NOT NULL,
  change_source TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  reason TEXT
);
CREATE INDEX mdc_milestone ON milestone_date_changes (milestone_id);

CREATE TABLE actions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  reference TEXT,
  title TEXT NOT NULL,
  owner TEXT,
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('High','Medium','Low')),
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','In progress','Done','Cancelled')),
  evidence TEXT,
  comments TEXT,
  milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX actions_project ON actions (project_id);

CREATE TABLE decisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  background TEXT,
  options TEXT,
  recommendation TEXT,
  financial_impact_minor INTEGER,
  timing_impact_days INTEGER,
  owner TEXT,
  required_by TEXT,
  context TEXT,
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Decided','Withdrawn')),
  final_decision TEXT,
  decided_at TEXT,
  decided_by TEXT,
  milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX decisions_project ON decisions (project_id);

CREATE TABLE decision_events (
  id TEXT PRIMARY KEY,
  decision_id TEXT NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  by TEXT NOT NULL,
  event TEXT NOT NULL,
  detail TEXT
);

CREATE TABLE purchase_orders (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  po_number TEXT NOT NULL,
  supplier TEXT,
  category TEXT,
  description TEXT,
  value_minor INTEGER NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('GBP','EUR','USD')),
  status TEXT NOT NULL DEFAULT 'Approved' CHECK (status IN ('Approved','Draft','Cancelled')),
  order_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX po_project ON purchase_orders (project_id);

CREATE TABLE actuals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  po_id TEXT REFERENCES purchase_orders(id) ON DELETE SET NULL,
  invoice_ref TEXT NOT NULL,
  supplier TEXT,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('GBP','EUR','USD')),
  invoice_date TEXT,
  category TEXT,
  description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX actuals_project ON actuals (project_id);

CREATE TABLE forecasts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  category TEXT,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('GBP','EUR','USD')),
  expected_month TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE budget_revisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  previous_minor INTEGER,
  new_minor INTEGER,
  reason TEXT,
  revised_at TEXT NOT NULL,
  revised_by TEXT NOT NULL
);

CREATE TABLE risks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  owner TEXT,
  probability INTEGER NOT NULL CHECK (probability BETWEEN 1 AND 5),
  impact INTEGER NOT NULL CHECK (impact BETWEEN 1 AND 5),
  mitigation TEXT,
  residual_probability INTEGER CHECK (residual_probability IS NULL OR residual_probability BETWEEN 1 AND 5),
  residual_impact INTEGER CHECK (residual_impact IS NULL OR residual_impact BETWEEN 1 AND 5),
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE activity_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  project_id TEXT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL
);
CREATE INDEX activity_project ON activity_log (project_id, at);

-- Where each field's current value came from, so imports can respect manual edits.
CREATE TABLE field_provenance (
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  field TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('manual','import','seed','rollback')),
  import_id TEXT,
  source_file TEXT,
  source_sheet TEXT,
  source_row INTEGER,
  cached_formula INTEGER NOT NULL DEFAULT 0,
  review_status TEXT NOT NULL DEFAULT 'none' CHECK (review_status IN ('none','pending','confirmed')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id, field)
);

CREATE TABLE imports (
  id TEXT PRIMARY KEY,
  record_type TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  file_sha256 TEXT NOT NULL,
  sheet_name TEXT,
  header_row INTEGER,
  mapping_json TEXT NOT NULL,
  match_key TEXT NOT NULL,
  template_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('confirmed','rolled_back')),
  confirmed_at TEXT NOT NULL,
  confirmed_by TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  rolled_back_at TEXT,
  rollback_summary_json TEXT
);

CREATE TABLE import_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  import_id TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('insert','update')),
  field TEXT,
  old_value TEXT,
  new_value TEXT,
  source_row INTEGER
);
CREATE INDEX import_changes_import ON import_changes (import_id);

CREATE TABLE mapping_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  record_type TEXT NOT NULL,
  mapping_json TEXT NOT NULL,
  header_signature TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE finding_acks (
  key TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  acked_at TEXT NOT NULL,
  acked_by TEXT NOT NULL,
  note TEXT
);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  sequence INTEGER NOT NULL,
  title TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','approved')),
  project_ids_json TEXT NOT NULL,
  commentary_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_at TEXT,
  approved_by TEXT,
  snapshot_json TEXT,
  snapshot_sha256 TEXT,
  previous_report_id TEXT
);

-- Approved reports are immutable: the snapshot is the record of what was approved.
CREATE TRIGGER reports_no_update_after_approval BEFORE UPDATE ON reports
WHEN OLD.status = 'approved'
BEGIN
  SELECT RAISE(ABORT, 'Approved reports are immutable');
END;
CREATE TRIGGER reports_no_delete_after_approval BEFORE DELETE ON reports
WHEN OLD.status = 'approved'
BEGIN
  SELECT RAISE(ABORT, 'Approved reports are immutable');
END;
CREATE TRIGGER reports_approval_requires_snapshot BEFORE UPDATE ON reports
WHEN NEW.status = 'approved' AND (NEW.snapshot_json IS NULL OR NEW.approved_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Approval requires a snapshot and timestamp');
END;
`;

export const MIGRATIONS: Migration[] = [{ version: 1, name: "initial schema", sql: V1 }];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/** Tables a valid Signal workspace must contain (used when validating backups). */
export const REQUIRED_TABLES = [
  "schema_migrations",
  "workspace_meta",
  "projects",
  "milestones",
  "actions",
  "decisions",
  "purchase_orders",
  "actuals",
  "forecasts",
  "reports",
  "imports",
];
