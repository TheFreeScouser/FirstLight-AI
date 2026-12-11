# Product requirements: Signal Phase 1

## Purpose

Signal is for UK engineering SMEs with 10–100 staff. Its users are programme managers, project leads and directors. It turns the spreadsheets they already keep into a weekly management report they can trust. Every number on screen can be traced to the records that produced it.

## Phase 1 scope (implemented)

- Application shell with separate demo and customer workspaces, stored in SQLite.
- Overview: three text metrics, the project table, "Needs your decision" and a footer showing source, refresh time and warnings.
- Projects: create, edit, search, filter, archive, duplicate, confirmed delete and CSV export.
- Project views: Summary, Milestones, Budget, Actions, Decisions, Risks and Activity. Timeline and Issues are Phase 2.
- Import from XLSX and CSV, with a wizard, preview, corrections, conflict choices, history and rollback.
- Rules engine findings, each with evidence and a link to its source.
- Weekly report: preview, commentary, approval to an immutable snapshot, and PDF export.
- Settings, automatic and manual backups, and validated restore.

## Definitions

### Project status

The **recorded status** is what the project team set: On track, At risk, Delayed, On hold or Completed. Signal never changes it.

**Detected findings** come from the rules engine. They are shown separately, labelled "Signal: …", and are never merged into the recorded status.

### Active projects

A project is **active** when it is not archived and its recorded status is On track, At risk or Delayed. On hold and Completed projects are not active.

### Needs attention

An active project **needs attention** when either:

1. its recorded status is **At risk** or **Delayed**, or
2. Signal has detected a **critical** schedule or finance finding: a milestone slip of at least the critical threshold (default 14 calendar days), or a forecast overspend.

Each reason is listed and tagged *Recorded status* or *Detected by Signal*. Selecting a metric on the overview shows the projects and reasons behind it.

### Committed expenditure

Committed expenditure on the overview is the sum of approved purchase orders on active projects. Different currencies are shown side by side and never added together. See [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md#financial-definitions).

### Slippage

Slippage is measured in calendar days from the baseline date to the actual date (or to the forecast date if there is no actual date).

### Next milestone

The next milestone is the earliest milestone with a forecast date that is not complete, cancelled or achieved. Its slip against baseline is shown as "+N days".

### Last successful refresh

The last successful refresh is the time data was last imported. Opening Signal is not a refresh. The demo workspace shows the time the demo data was created.

## Rules engine

All thresholds can be set in Settings → Finding rules.

| Rule | Raised when | Severity |
|---|---|---|
| Milestone slip | Forecast or actual date is after baseline by at least the slip threshold. One finding per project, on the earliest slipped milestone; later slips are listed as evidence. | Critical at or above the critical threshold, otherwise warning |
| Incomplete prerequisite | An open action is linked to a milestone due within the decision window | Warning |
| Forecast overspend | Forecast final cost is more than the budget | Critical |
| Significant change | Forecast final cost has moved by more than N% of budget since the last approved report | Warning |
| Reconciliation | Over-invoicing, an unmatched invoice, an invoice on a cancelled or draft order, a currency mismatch, a duplicate order number or a missing budget | Data quality |
| Overdue priority action | A High-priority action is past its due date | Warning |
| Decision due | An open decision is due within the window (warning) or overdue (critical) | Warning or critical |
| Stale update | The project has not been updated for N days | Freshness |
| Risk overdue | A High or Critical risk is past its due date | Warning |
| Imported value review | A value came from a spreadsheet formula's saved result, or the formula had no saved result | Data quality |

Each finding gives what changed, why it matters, the owner, a date, the evidence, the next action and a link to the source record. Findings are deduplicated by key.

Accepting a finding hides it only until its evidence changes, which is tracked by a fingerprint. The arithmetic is deterministic, and the wording is assembled only from stored values.

## Import rules

- **Formats:** `.xlsx` and `.csv`. The file's structure is checked as well as its extension.
- **Rejected formats:** `.xlsm`, `.xltm`, `.xlam`, `.xlsb`, `.xls`, encrypted files and macro content types.
- **Limits:** 20 MB per file, 50 sheets, 20,000 rows per sheet, 200 columns and 32,767 characters per cell. Decompressed size is limited to 120 MB, with compression-ratio checks. Parsing has a 20-second time limit. Size limits are checked before data is expanded.
- **Steps:** worksheet, then header row (detected automatically, adjustable), then record type, then column mapping (suggested from synonyms; templates can be saved), then match key, then row preview, then confirm.
- **Matching:** rows match on the chosen key only. If a key matches more than one record, the row is a conflict and Signal does not guess. Duplicate keys within the file are conflicts.
- **Missing rows and cells:** a row missing from the file is not a deletion, and a blank cell never clears a value.
- **Your edits are kept:** if a field was edited in Signal after it was imported, the preview shows both values and you must choose one.
- **Formulas:** formulas are never evaluated. A formula's saved result is used and flagged for review; a formula with no saved result is left unknown.
- **Sample files** (marked `SIGNAL-SAMPLE-DATA`) cannot be imported into a customer workspace.
- **Transactions:** confirmation re-plans against the current data and applies everything in one transaction. A backup is taken first. Each value records its provenance: file, sheet, row, time and mapping.
- **Rollback:** a field is restored only if it still holds the imported value. Records the import created are removed only if unchanged and nothing depends on them. Anything kept is reported.

## Reports

A weekly report covers selected projects over a period (an ISO week, Monday to Sunday, by default). Its sections are:

- programme health
- progress and changes
- upcoming milestones (four weeks)
- financial position
- risks (score 10 or more)
- overdue actions
- decisions required
- findings
- priorities
- data quality

The first report says there is no previous period to compare with. Later reports are compared with the latest approved report. Approval stores a snapshot and its SHA-256 hash. Database triggers stop an approved report from being changed or deleted, and reopening or exporting always uses the snapshot.

Demo reports carry a banner saying all names and figures are fictional. Customer workspaces contain no demo data.
