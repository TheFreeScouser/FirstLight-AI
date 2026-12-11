# Testing

## Suites

| Suite | Command | Covers |
|---|---|---|
| Domain | `npm test` (`tests/domain.test.ts`) | Finance (including the £10k order / £4k invoiced regression), over-invoicing, credits, cancelled and draft orders, unmatched invoices, currency isolation, unknown budget; money parsing and formatting; UK dates, ISO weeks, Excel serial dates; risk scoring; active and attention rules |
| Import | `npm test` (`tests/import.test.ts`) | File checks (macro-enabled, legacy, renamed and oversized files; VBA project inside .xlsx; ZIP bomb; DTD rejection; source bytes unchanged; external links not followed); mapping suggestions; header detection; preview statuses; repeat imports without duplicates; blank cells; missing rows; manual-edit conflicts; ambiguous matches; duplicates in a file; transactional failure; sample blocked in customer workspaces; invoice matching; CSV; rollback that keeps later edits; templates; formula-injection-safe export |
| Workspace | `npm test` (`tests/workspace.test.ts`) | Demo counts and reconciliation (£184,500 of £220,000); next milestones; finding wording; decisions and actions closing; milestone history; duplication; archive and delete; accepted findings; snapshot immutability (triggers and hash); comparison between snapshots; PDF content and reproducibility; customer report without demo data; persistence and reopen; failed-save retry; backup restore equality; corrupt, foreign and newer backups rejected; replace keeps a recovery copy; demo reset is demo-only |
| Rust | `npm run test:rust` | ID validation, path safety, atomic writes, registry, backup listing and filtering, size limits, errors without paths, file-name sanitising, header decoding, timestamps |
| UI journey | `npm run build && npm run preview` then `npm run e2e` | The full Phase 1 journey in Chromium against the production build, with non-local network blocked and every request recorded; viewports; keyboard focus; transparency modes. Screenshots and `results.json` go to `e2e/output/` |

## Verification record

**Version 0.1.0.** "Linux" means the Linux build container (Node 22, Rust 1.97, Chromium via Playwright, WebKitGTK 2.52 for the desktop smoke test).

| # | Check | OS / environment | Expected | Actual | Status |
|---|---|---|---|---|---|
| 1 | Type check (`tsc`) | Linux | No errors | No errors | Passed |
| 2 | Unit and integration tests | Linux, Node 22 | All pass | 62 of 62 passed | Passed |
| 3 | Rust tests | Linux, Rust 1.97 | All pass | 9 of 9 passed | Passed |
| 4 | Phase 1 UI journey (open demo → review project → move milestone → update action → import XLSX → correct a row → resolve conflict → resolve warning → inspect changes → approve and export PDF → reopen → same data) | Linux, Chromium, preview build | All steps pass | 24 of 24 steps passed | Passed |
| 5 | Empty customer workspace; sample import refused; no demo reports | Linux, Chromium | Empty state, no sample import | As expected | Passed |
| 6 | Network blocked and monitored during journey | Linux, Chromium | 0 external requests | 0 external, 22 local | Passed |
| 7 | Viewports 1366×768, 1536×864, 1920×1080 | Linux, Chromium | No horizontal overflow | None | Passed |
| 8 | Keyboard focus visible | Linux, Chromium | Visible outline | Visible outline | Passed |
| 9 | Transparency frosted / reduced / opaque switch | Linux, Chromium | Mode applied | Applied | Passed |
| 10 | Corrupt backup rejected (UI) and restore into a new workspace | Linux, Chromium | Rejected; restored | As expected | Passed |
| 11 | Restored workspace matches the original | Linux, unit test | Identical record counts and values | Identical | Passed |
| 12 | Desktop build compiles and launches; demo created in the app-data folder; automatic backup; relaunch reopens the same workspace | Linux, WebKitGTK (Xvfb) | As described | As described | Passed |
| 13 | Mica backdrop renders; strength slider; Windows "Transparency effects" off forces Reduced | Windows 11 | Native frosted glass | Not run | Untested (pending Windows) |
| 14 | Second Windows account cannot read the data folder | Windows 11 | Access denied | Not run | Untested (pending Windows) |
| 15 | Full workflow with the network adapter disabled | Windows 11 | Works fully | Not run | Untested (pending Windows) |
| 16 | Network-monitored desktop run (e.g. Resource Monitor or Wireshark) | Windows 11 | No connections from Signal | Not run | Untested (pending Windows) |
| 17 | Native Open/Save dialogs; PDF saved to the chosen folder | Windows 11 | Works | Not run | Untested (pending Windows) |
| 18 | Display scaling 125% and 150% | Windows 11 | Legible, no clipping | Not run | Untested (pending Windows) |
| 19 | Installer (NSIS/MSI), per-user install, unsigned warning | Windows 11 | Installs; SmartScreen warns (unsigned) | Not run | Untested (pending Windows) |
| 20 | Screen reader pass (Narrator/NVDA) | Windows 11 | Usable | Not run | Untested (Phase 3) |

The Windows installers are built by `.github/workflows/signal-windows-build.yml`. It is triggered manually only.
