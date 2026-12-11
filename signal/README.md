# Signal by FirstLight AI

Signal turns the project spreadsheets an engineering business already keeps into a reliable weekly management report. In about 30 seconds a manager can see:

- which projects need attention
- what changed since the last report
- which milestone is slipping, and by how much
- committed spend and forecast overspend
- which decision is needed, who owns it and when it is due
- where each figure came from, and how recent it is

Signal is a Windows desktop application. It works entirely offline: no accounts, no cloud services and no telemetry.

**Status:** Phase 1, development build. Code signing is pending; see [docs/SECURITY.md](docs/SECURITY.md).

## Quick start

Requirements: Node.js 22 or later. The desktop build also needs Rust (stable) and, on Windows, the WebView2 runtime, which Windows 11 already includes.

```bash
cd signal
npm install

# Browser preview (data is stored in the browser; the frosted backdrop is simulated)
npm run dev                 # http://127.0.0.1:1420

# Desktop app (Windows)
npm run desktop:dev         # development window
npm run desktop:build       # installers in src-tauri/target/release/bundle/ (unsigned)
```

On first launch Signal creates a **Demo workspace** with four fictional projects. To start real work, open **Settings → Workspaces → New customer workspace**. That creates an empty workspace, kept separate from the demo.

## The demo journey

1. **Overview.** Four active projects, two need attention and £184.5k is committed. Select any figure to see the records behind it.
2. **Projects → Atlas.** Review the milestones (baseline, forecast, actual and date history), budget, actions and decisions.
3. **Move a milestone.** Use Edit on a milestone and give a reason. Slippage is shown in calendar days, and the overview updates immediately.
4. **Actions.** Change an action's status in place.
5. **Import data → Import sample workbook.** Signal suggests the worksheet, header row and column mapping. The preview marks each row as new, changed, unchanged, conflict or needs correction. Correct the "TBC" date in the file, then confirm.
6. **Resolve a warning.** Use the footer's **Review** link and confirm the imported formula value.
7. **Overview → Since the last report.** Shows what moved since the last approved report.
8. **Create report.** Preview the report, add commentary, approve it (this saves a fixed snapshot), then export the PDF.
9. **Close and reopen Signal.** Everything is where you left it.

Sample files can also be saved from the Import page. They are generated on the computer and contain only fictional data. Signal refuses to import them into a customer workspace.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Browser preview with hot reload |
| `npm run build` | Type check and production build into `dist/` |
| `npm run preview` | Serve the production build on port 4173 |
| `npm test` | Unit and integration tests (Vitest) |
| `npm run test:rust` | Rust backend tests |
| `npm run e2e` | Phase 1 UI journey in Chromium against `npm run preview` (network blocked) |
| `npm run desktop:dev` / `desktop:build` | Tauri desktop app |

## Documentation

| Document | Contents |
|---|---|
| [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) | Phase status, checks, defects and the next priority |
| [docs/PRODUCT_REQUIREMENTS.md](docs/PRODUCT_REQUIREMENTS.md) | Scope, status and attention rules, import rules |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Phases 2 and 3 and future capabilities |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layers, storage and the desktop/preview split |
| [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | Tables, provenance and financial definitions |
| [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) | Colours, type, glass finish and components |
| [docs/TESTING.md](docs/TESTING.md) | Test suites and the verification record |
| [docs/SECURITY.md](docs/SECURITY.md) | Data protection, import security, limits and release |
| [docs/CUSTOMER_DATA_NOTE.md](docs/CUSTOMER_DATA_NOTE.md) | Plain-English note for customers |
| [CHANGELOG.md](CHANGELOG.md) | Version history |
