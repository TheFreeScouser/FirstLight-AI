# Database schema

Each workspace is a single SQLite database. The schema is created and upgraded by numbered migrations in `src/db/schema.ts`; the current version is 1.

- Applied migrations are recorded in `schema_migrations`.
- Opening a workspace made by a newer version of Signal is refused rather than risked.
- A backup is taken before any migration.
- Foreign keys are enforced.

## Conventions

- **IDs** are UUIDs and never reused. Duplicating a project gives every copied record a fresh ID.
- **Money** is stored as integer minor units (pence or cents) in `*_minor` columns, with the currency on the same row. `NULL` means not recorded, which is distinct from zero.
- **Dates** are ISO calendar dates (`YYYY-MM-DD`). Timestamps are ISO 8601 UTC.
- **Reports** are kept for life: an approved report cannot be updated or deleted.

## Tables

| Table | Purpose |
|---|---|
| `schema_migrations` | Applied migration versions |
| `workspace_meta` | Key/value: kind (demo/customer), name, settings JSON, created/opened times, last refresh and its source, demo anchor date |
| `projects` | Reference (unique, case-insensitive), name, customer, manager, engineering lead, description, dates, approved budget, currency, completion %, reporting frequency, status, last update, notes, archived time |
| `milestones` | Baseline, forecast and actual dates, status, owner, order |
| `milestone_date_changes` | Every date change: field, old/new value, who, source (user/import/seed/rollback), when, reason |
| `actions` | Reference, title, owner, priority, due date, status, evidence, comments, linked milestone, completed time |
| `decisions` | Background, options, recommendation, financial and timing impact, owner, required-by date, context, status, final decision, decided by/at, linked milestone |
| `decision_events` | Decision history |
| `purchase_orders` | Order number, supplier, category, value, currency, status (Approved/Draft/Cancelled), order date |
| `actuals` | Invoices and other actual costs; `po_id` NULL means unmatched; negative amounts are credits |
| `forecasts` | Remaining uncommitted forecast spend |
| `budget_revisions` | Every change to a project's approved budget |
| `risks` | Probability and impact 1–5, mitigation, residual P/I, due date, status |
| `activity_log` | Human-readable history of every change |
| `field_provenance` | Per field: origin (manual/import/seed/rollback), import ID, source file/sheet/row, whether the value is a cached formula result, review status |
| `imports`, `import_changes` | Import header (file name, size, SHA-256, sheet, header row, mapping, match key, summary) and every field it changed or record it created, for rollback |
| `mapping_templates` | Saved column mappings |
| `finding_acks` | Accepted findings and the evidence fingerprint they were accepted against |
| `reports` | Draft or approved; period, project IDs, commentary; when approved, the snapshot JSON, its SHA-256, and who approved it and when |

### Triggers

- `reports_no_update_after_approval` and `reports_no_delete_after_approval`: approved reports are immutable.
- `reports_approval_requires_snapshot`: a report cannot be marked approved without a snapshot and an approval time.

## Financial definitions

| Term | Definition |
|---|---|
| Committed expenditure | Sum of **approved** purchase-order values, including amounts already invoiced |
| Actual expenditure | Sum of invoices and other actual costs (credits are negative) |
| Outstanding commitment | For each approved order: value − matched actuals, never below zero |
| Uncommitted forecast | Remaining forecast spend not yet on an approved order |
| Forecast final cost (FFC) | Actual + outstanding commitments + uncommitted forecast |
| Variance | Approved budget − FFC. A negative value is a forecast overspend |

The regression test covers this case: a £10,000 order with £4,000 invoiced gives £10,000 committed, £6,000 outstanding and £10,000 FFC.

### Treatment of special cases

- **Draft and cancelled orders** are not committed and have no outstanding amount. An invoice matched to one still counts as actual expenditure, and is flagged.
- **Credits** are negative invoices. They reduce the matched actuals on their order.
- **Over-invoicing:** if matched actuals exceed an order's value, the excess is flagged. Outstanding is held at zero, so over-invoicing can never reduce FFC.
- **Unmatched actuals** (no order) count as actual expenditure, and are flagged as unallocated until matched. A later import can match them.
- **Currencies:** GBP, EUR and USD are supported. A record in a currency other than its project's currency is left out of that project's totals and flagged. Portfolio totals are shown per currency and never added together.
- **Unknown budget:** if no budget is recorded, the variance is shown as unknown, not zero, and the gap is flagged.
- **Duplicate order numbers** within a project are flagged.

Every total carries a trace: the list of records and amounts that make it up. The overview's "Show the records behind this figure" uses this trace.
