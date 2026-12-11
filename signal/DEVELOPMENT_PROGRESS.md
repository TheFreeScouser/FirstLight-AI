# Signal: development progress

## Phase 1: status at the end of the phase

**Version 0.1.0, development build. Code signing is pending.**

### Implementation checklist

- [x] Scaffold `signal/` (Vite, React, TypeScript, Tailwind) beside the existing website, with a Tauri 2 shell in `src-tauri/`
- [x] Domain layer: UK dates, money in minor units, status and attention rules, finance calculations, risk scoring, rules engine
- [x] SQLite (sql.js engine) with versioned migrations, transactional writes, and immutability triggers for approved reports
- [x] Storage interface for desktop (Rust, app-data folder, atomic writes), browser preview (IndexedDB) and tests (in memory)
- [x] Workspaces: demo (seeded relative to the creation date, resettable) and empty customer workspaces, with a registry and switching
- [x] Overview matching the approved design: metrics, project table, Needs your decision, and a source/refresh/warnings footer
- [x] Projects: create, edit, search, filter, archive, duplicate (fresh IDs), confirmed delete, CSV export
- [x] Project views: Summary, Milestones (baseline, forecast and actual, with change history), Budget, Actions, Decisions, Risks, Activity
- [x] Actions and decisions registers, with overview updates
- [x] Finance: orders, invoices (matched, unmatched and credits), forecasts, budget revisions, exceptions; £10k/£4k regression test
- [x] Import wizard:
  - [x] file checks and limits
  - [x] worksheet and header row
  - [x] mapping suggestions and templates
  - [x] row preview (new, changed, unchanged, conflict, invalid)
  - [x] correct and exclude rows, conflict choices
  - [x] transactional confirm, history, rollback
- [x] Locally generated sample workbook (XLSX) and CSV
- [x] Rules engine findings with evidence, owner, dates and source links; data-quality warnings and how to resolve them
- [x] Weekly report: project and period selection, preview, commentary, approval to an immutable snapshot, PDF export, period-on-period comparison
- [x] Settings: profile, company, currency, reporting frequency, transparency modes, backups (automatic and manual), validated restore (new workspace by default, replace with confirmation)
- [x] Frosted glass: Mica on Windows 11, strength slider, reduced and opaque modes, system preference respected (Windows verification pending)
- [x] Tests: unit and integration (Vitest), UI journey (Playwright against the preview), Rust unit tests
- [x] Docs: README, PRODUCT_REQUIREMENTS, ROADMAP, ARCHITECTURE, DATABASE_SCHEMA, DESIGN_SYSTEM, TESTING, SECURITY, CHANGELOG, CLAUDE.md, customer data note

### What works

The whole Phase 1 demo journey works end to end in the browser preview, and is automated in `e2e/journey.mjs`:

1. Open the demo.
2. Review a project.
3. Move a milestone, with a reason.
4. Update an action.
5. Import the sample Excel tracker:
   - correct an invalid row;
   - make a choice where an edit made in Signal conflicts with the file;
   - import a second sheet.
6. Resolve a data-quality warning.
7. Inspect the changed figures.
8. Approve the weekly report and export it as PDF.
9. Reload, and find the same data.

The journey then:

- creates an empty customer workspace, where sample import is refused;
- backs up, rejects a corrupt backup and restores into a new workspace;
- checks viewports, keyboard focus and transparency modes.

All of this runs with external network access blocked.

The Tauri desktop build compiles, and on Linux (WebKitGTK) it launches, creates the demo workspace in the per-user app-data folder, takes its first automatic backup and reopens the same data on relaunch. The Windows-specific Rust code (Mica, registry reads) type-checks against the Windows target.

### How to launch

```bash
cd signal
npm install
npm run dev              # browser preview at http://127.0.0.1:1420
npm run desktop:dev      # desktop window (needs Rust; WebView2 on Windows)
npm run desktop:build    # Windows installers (unsigned), see below
```

### Where the build goes

- **Web build:** `signal/dist/`
- **Desktop binary:** `signal/src-tauri/target/{debug,release}/`
- **Windows installers (NSIS `.exe`, MSI):**
  - locally: `signal/src-tauri/target/release/bundle/` after running `npm run desktop:build` on Windows;
  - or from **Actions → "Signal — Windows development build" → Run workflow**, which uploads them as an artifact. The workflow runs only when started by hand.

### Tests

| Suite | Result |
|---|---|
| TypeScript type check | Passed |
| Vitest unit and integration | 62 of 62 passed |
| Rust | 9 of 9 passed; Windows target type-checks |
| UI journey (Chromium, network blocked) | 24 of 24 steps passed; 0 external requests |
| Desktop smoke test (Linux WebKitGTK) | Passed |
| `npm audit` | 0 vulnerabilities |

**Untested, pending a Windows 11 machine** (details in [docs/TESTING.md](docs/TESTING.md)):

- Mica rendering, and Windows "Transparency effects" off
- that a second Windows account cannot read the data
- a fully offline run with the network adapter disabled, and a network-monitored desktop run
- native dialogs, PDF save location, 125% and 150% scaling
- installer behaviour
- a screen reader pass

### Known defects and limitations

1. **Windows-only behaviour has not been run on Windows yet.** It compiles for Windows, but the backdrop, dialogs and installer still need a hands-on check on Windows 11.
2. **The installer is unsigned.** SmartScreen will warn until a code-signing certificate is available.
3. **Windows 10 has no Mica,** so Signal shows a solid background there. On Linux, which is not a target, the transparent window renders black without a compositor.
4. **Demo milestones can fall on weekends,** because demo dates are offsets from the creation date (for example "Supplier review" on a Sunday).
5. **Whole-file saves.** Each save writes the whole workspace file. This is fine at Phase 1 sizes (the demo is about 300 KB), but very large workspaces would need a native SQLite engine behind the same storage interface.
6. **Large lazy-loaded chunks.** The PDF engine (about 850 KB) and main bundle (about 1 MB) trigger Vite's size warning. Both load from disk, and the PDF engine loads only when exporting.
7. **Deletes cannot be undone** except by restoring a backup. Every delete asks for confirmation, and deleting a workspace keeps a final backup.
8. **Pixel-level comparison with the reference mockup is still to do.** The Drive image was too large to download here. Text, layout and figures were checked against the mockup's content.

### Next priority

1. Run the pending Windows 11 checks: build with the workflow, install, and work through the "Untested" rows in `docs/TESTING.md`.
2. Fix anything those checks find. Snap demo dates to working days.
3. Obtain a code-signing certificate, then sign the installer.
4. Start Phase 2 with the Gantt timeline, milestone dependencies and the risk matrix.
