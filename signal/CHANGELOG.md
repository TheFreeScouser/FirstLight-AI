# Changelog

## 0.1.0: Phase 1 development build (unreleased, unsigned)

### Added

- **Workspaces:** a demo workspace with four fictional projects (Atlas, Orion, Nova, Vertex), dated relative to when it is created and resettable. Empty customer workspaces can be created alongside it.
- **Overview:** active, attention and committed metrics, each explainable; the project table with recorded status and detected reasons; "Needs your decision"; "Since the last report"; a footer with source, last successful refresh and data-quality warnings.
- **Projects:** create, edit, search, filter, archive, duplicate with fresh IDs, confirmed delete and CSV export.
- **Project views:** Summary (with field provenance), Milestones (baseline, forecast and actual, slip in calendar days, date history with reasons), Budget (order, invoice and forecast lists, chart, budget revisions), Actions, Decisions, Risks and Activity.
- **Finance:** committed, actual, outstanding, forecast final cost and variance, calculated in minor units with traces and reconciliation exceptions. GBP, EUR and USD are supported and never added together.
- **Rules engine:** findings for slipping milestones, incomplete prerequisites, forecast overspend, significant cost changes, reconciliation problems, overdue priority actions, due decisions, stale updates, overdue risks and imported values to review. Thresholds are configurable.
- **Import:**
  - XLSX and CSV import wizard: worksheet, header row, mapping suggestions and templates, match key.
  - Row preview with corrections, exclusions and conflict choices.
  - Transactional confirm with a pre-import backup.
  - History and rollback that keeps later edits.
  - Locally generated sample workbook and CSV.
- **Reports:** weekly report with project and period selection, live preview, commentary, approval to an immutable snapshot (database triggers and SHA-256), PDF export, and comparison with the previous approved report.
- **Settings:** profile and company, workspaces, transparency (frosted, reduced, opaque, strength), backup and validated restore, finding thresholds, and privacy information.
- **Desktop shell:** Tauri 2 with a per-user app-data store, atomic writes, native dialogs, Mica backdrop and the Windows transparency preference.
- **Tests:** 62 unit and integration tests, 9 Rust tests, and a 24-step end-to-end journey with the network blocked.
- **Documentation set and customer data note.**

### Known limitations

See [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md#known-defects-and-limitations).
