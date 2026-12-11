# Architecture

## Overview

```
┌──────────────────────── Webview (React, TypeScript) ────────────────────────┐
│ ui/            presentation: pages, components, app state                    │
│ report/        report snapshot builder, comparison, PDF document definition  │
│ import/        file checks, ZIP/XLSX/CSV parsing, mapping, plan, apply       │
│ domain/        pure calculations: dates, money, finance, status, risk, rules │
│ db/            SQLite access (sql.js/WASM), schema, repository, reports      │
│ storage/       StorageBackend interface: tauri | browser (IndexedDB) | memory│
│ platform/      file dialogs, backdrop, version: desktop or browser           │
└───────────────┬──────────────────────────────────────────────────────────────┘
                │ Tauri IPC (17 named commands, nothing else permitted)
┌───────────────▼──────────── Rust (src-tauri) ────────────────────────────────┐
│ store.rs  per-user app-data folder, validated IDs, atomic writes, backups    │
│ lib.rs    commands, native Open/Save dialogs, Mica backdrop, Windows prefs   │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Layers

- **`domain/`** is pure TypeScript with no I/O. Finance totals, status, attention and findings are deterministic functions of the records passed in, so they are easy to test.
- **`db/`** owns the SQLite database. All SQL is parameterised. `Db.tx()` runs `BEGIN IMMEDIATE … COMMIT`, nests savepoints, and rolls back on any error. Repository writes record field provenance, milestone date history, budget revisions, decision events and an activity log in the same transaction.
- **`import/`** never changes the database until confirmation. `buildPlan` is read-only. `confirmImport` re-plans against current data and applies everything in one transaction.
- **`report/`** builds a self-contained `ReportSnapshot`. The PDF is generated from the snapshot alone, never from live data.
- **`ui/`** reads through the repository and the domain functions. After every committed transaction `version` increments, so the screens recalculate. Closing an action therefore updates the overview at once.

## Why SQLite runs in the webview

The SQLite engine is sql.js, compiled to WebAssembly and bundled locally. Running it in the webview gives the desktop app, the browser preview and the tests the same engine and the same SQL. Rust stores and loads the database as a file, and never interprets it.

- **Saving.** `WorkspaceSession` listens for commits and writes the whole database image through the storage backend. Writes are queued, failures are retried, and the UI shows a save error. Saving is also forced when the window is hidden or closed.
- **Atomic writes.** The Rust store writes a temporary file, flushes it to disk and renames it over the target. A crash leaves either the old file or the new one, never a mixture.
- **Trade-off.** Each save writes the whole file. Workspaces are small (the demo is about 300 KB), so this is fast. Very large workspaces would move to a native SQLite engine behind the same `StorageBackend` interface.

## Storage locations

| Build | Location |
|---|---|
| Windows desktop | `%LOCALAPPDATA%\uk.firstlight.signal\` (`registry.json`, `workspaces\<id>.sqlite`, `backups\<id>.sqlite` and `.json`) |
| Browser preview | The IndexedDB database `signal-preview` (preview only) |
| Tests | In memory |

## Desktop command surface

The frontend can call only these commands. The capability file `src-tauri/capabilities/default.json` grants exactly them; no plugin APIs are exposed to the frontend.

| Command | Purpose |
|---|---|
| `storage_location` | Show the data folder in Settings |
| `registry_read`, `registry_write` | List of workspaces (IDs validated) |
| `workspace_exists`, `workspace_read`, `workspace_write`, `workspace_delete` | Workspace files by validated ID; writes must be SQLite images |
| `backup_create`, `backup_list`, `backup_read`, `backup_delete` | Backups by validated ID |
| `export_file` | Native Save dialog, then an atomic write to the chosen file |
| `pick_file`, `read_picked_file` | Native Open dialog, a size check, then a one-time token read |
| `set_backdrop`, `system_reduced_transparency` | Mica backdrop; Windows "Transparency effects" setting |
| `app_version` | Version label |

## Browser preview

`platform.kind === "browser"` when the page is not running inside Tauri. In that case:

- a banner says the data is stored only in the browser;
- the frosted backdrop is a built-in gradient rather than the native Mica effect;
- files are saved as downloads and opened with a file input.

Everything else is identical.

## Key flows

- **Import.** `parseFile` (sniff, limits, parse) → `suggestMapping`/`guessHeaderRow` → `buildPlan` (preview) → backup `before-import` → `confirmImport` (one transaction) → `rollbackImport` if needed.
- **Report.** `createDraftReport` → `previewSnapshot` (live) → `approveReport` (stores the snapshot JSON and its SHA-256; triggers make it immutable) → `renderReportPdf(snapshot)`.
- **Restore.** `validateBackup` checks the header, runs an integrity check, then checks for the required tables and a supported schema version. The default restore is `restoreAsNewWorkspace`. Replacing a workspace uses `restoreReplacingWorkspace`, which saves a recovery backup first.
