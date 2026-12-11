# Signal: notes for coding agents

This folder is the **Signal desktop application** (Vite + React + TypeScript + Tailwind 4 + Tauri 2). It is **not** the Next.js website at the repository root. The root `AGENTS.md` note about a non-standard Next.js does not apply here.

## Ground rules

- Fictional data only in demos and tests. Sample data must never reach a customer workspace or report.
- No network calls, telemetry, crash uploads or remote assets. Keep the CSP in `vite.config.ts` and `src-tauri/tauri.conf.json` in step.
- Never log project names, money values or spreadsheet contents.
- Do not describe SQLite storage as encrypted. Make no certification claims.
- Credentials, if ever added, go in Windows Credential Manager, never in the repository or build output.
- All database writes go through `db/repo.ts` (or `Db.tx`), so provenance, history and saving stay correct. SQL must be parameterised.
- Money is integer minor units, and `null` means unknown. Never add different currencies together.
- Approved reports are immutable. Render and export them only from the stored snapshot.
- Add a new desktop command in four places: `src-tauri/build.rs`, `capabilities/default.json`, `generate_handler!`, and `docs/ARCHITECTURE.md`.

## Checks before committing

```bash
npm run typecheck && npm test && npm run test:rust
npm run build && (npm run preview &) && npm run e2e
```

Update `DEVELOPMENT_PROGRESS.md`, `docs/TESTING.md` and `CHANGELOG.md` when behaviour changes.
