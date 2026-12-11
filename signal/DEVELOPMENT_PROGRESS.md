# Signal — Development progress

## Phase 1 implementation checklist

- [ ] Scaffold `signal/` (Vite + React + TypeScript + Tailwind) beside the existing website; Tauri 2 shell in `src-tauri/`
- [ ] Domain layer: UK dates, money in minor units, status/attention rules, finance calculations, risk scoring, rules engine
- [ ] SQLite (sql.js engine) with versioned migrations, transactional writes, immutability triggers for approved reports
- [ ] Storage interface: desktop (Rust, app-data dir, atomic writes) and browser preview (IndexedDB), plus in-memory for tests
- [ ] Workspaces: demo (seeded relative to creation date, resettable) and empty customer workspaces, registry and switching
- [ ] Overview matching the approved design: metrics, project table, Needs your decision, source/refresh/warnings footer
- [ ] Projects: create, edit, search, filter, archive, duplicate (fresh IDs), confirmed delete, CSV export
- [ ] Project views: Summary, Milestones (baseline/forecast/actual + change history), Budget, Actions, Decisions, Risks, Activity
- [ ] Actions and decisions registers with overview updates
- [ ] Finance: POs, invoices (matched/unmatched/credits), forecasts, budget revisions, exceptions; £10k/£4k regression test
- [ ] Import wizard: file checks and limits, worksheet + header row, mapping suggestions + templates, row preview (new/changed/unchanged/conflict/invalid), correct/exclude, conflicts, transactional confirm, history, rollback
- [ ] Locally generated sample workbook (XLSX) and CSV
- [ ] Rules engine findings with evidence, owner, dates and source links; data-quality warnings and resolution
- [ ] Weekly report: project/period selection, preview, commentary, approval → immutable snapshot, PDF export, period-on-period comparison
- [ ] Settings: profile, company, currency, reporting frequency, transparency modes, backups (auto + manual), validated restore (new workspace by default, replace with confirmation)
- [ ] Frosted glass: Mica/Acrylic on Windows 11, transparency slider, reduced and opaque modes, system preference respected
- [ ] Tests: unit + integration (vitest), UI journey (Playwright against preview), Rust unit tests
- [ ] Docs: README, PRODUCT_REQUIREMENTS, ROADMAP, ARCHITECTURE, DATABASE_SCHEMA, DESIGN_SYSTEM, TESTING, SECURITY, CHANGELOG, CLAUDE.md, customer data note

Status details are filled in below as work completes.
