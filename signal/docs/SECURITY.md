# Security

This document states what protects Signal's data and what does not. It makes no certification claims.

## Data at rest

- Each workspace is a **standard SQLite database file** in the signed-in user's local application-data folder (`%LOCALAPPDATA%\uk.firstlight.signal\`). **Signal does not encrypt this file.**
- The file is protected by:
  - **Windows account permissions.** The folder is inside the user's profile, which other standard users on the same PC cannot read by default.
  - **Device encryption,** where the organisation has enabled it (BitLocker or Windows device encryption).
- Backups sit in the same protected folder. Exported backups and reports go wherever the user saves them, and take on that location's protection.
- Signal runs as a standard user and needs no administrator rights. The installer installs for the current user only.

## Network

- Signal makes **no network requests.** There are no accounts, licence checks, update checks, analytics, telemetry or crash uploads.
- The webview's Content Security Policy allows only the application's own bundled resources. Fonts, the SQLite engine (WebAssembly) and the PDF engine are all bundled.
- The PDF engine is configured to refuse any URL resource.
- The end-to-end test blocks all non-local traffic and records every request. It finds none.

## Frontend permissions (desktop)

- The webview can call only Signal's 17 named commands (`src-tauri/capabilities/default.json`). No shell, HTTP, general filesystem or plugin APIs are exposed to it.
- The frontend never supplies file paths:
  - workspaces and backups are addressed by IDs matching `^[a-z0-9][a-z0-9-]{0,63}$`;
  - user files are reached only through native Open and Save dialogs;
  - a picked file is read once, by token, after a size check.
- Suggested export names are cut down to a plain file name. Every export needs an explicit destination.
- Error messages from the file store never include paths, which can contain the user's name.

## Logging

Signal writes no diagnostic logs. Project names, financial values and spreadsheet contents are never logged. The in-app activity history is part of the workspace data, and is visible only to the user.

## Import security

- **Read-only.** Source files are opened read-only and never modified.
- **Structure checks.** XLSX must be a valid ZIP with an OOXML workbook. CSV must not be a ZIP or contain NUL bytes. Legacy/OLE files (`.xls`, encrypted workbooks) are detected and rejected.
- **Macro and binary formats rejected.** `.xlsm`, `.xltm`, `.xlam`, `.xlsb`, `vbaProject.bin` and macro-enabled content types are all refused.
- **Nothing is executed.** Macros are never run, formulas are never evaluated, external links are never followed (they are noted), and XML containing a DTD or entity declaration is rejected.
- **Formula results.** A formula's saved result is labelled for review. A missing saved result stays unknown.
- **Limits enforced before data is expanded:**
  - file size 20 MB;
  - total decompressed size 120 MB, and 60 MB per part;
  - compression ratio 200:1 for parts over 1 MB;
  - 5,000 ZIP entries, with no ZIP64, encryption or unsafe names;
  - 50 sheets, 20,000 rows per sheet, 200 columns and 32,767 characters per cell;
  - 20-second parse time.

  Decompression streams in small blocks and stops as soon as a limit is passed.
- **Imported content is data.** All SQL is parameterised. Text from files is never evaluated or rendered as HTML.
- **Failure changes nothing.** A rejected or failed import leaves both the source file and the workspace unchanged, because the change is applied in a single transaction.

## Export safety

- CSV and XLSX exports neutralise formula injection: text starting with `=`, `+`, `-`, `@`, tab or carriage return is prefixed with `'`, while genuine numbers stay numeric.
- The XLSX writer stores text as inline strings, so text can never become a formula.

## Backup and recovery

- **When backups are taken:** automatically once a day, before every import, restore or demo reset, before schema migrations, and on request. The latest 10 per workspace are kept.
- **Validation before restore:**
  - SQLite header;
  - `PRAGMA integrity_check`;
  - the required tables are present;
  - the schema version is supported, so newer backups are refused.
- **Restoring:**
  - The default is a **new, separate workspace**.
  - Replacing the open workspace needs explicit confirmation, and saves its current contents as a recovery backup first.
  - A failed restore leaves the live workspace untouched and usable.
- **Saving:** workspace saves are atomic (write to a temporary file, flush, rename).

## Credentials

Signal stores no credentials. If credentials are introduced in future, they will be kept in Windows Credential Manager, never in the repository, workspace files or build artefacts.

## Release status

- The current build is a **development build. Code signing is pending** until a signing certificate is obtained. Windows SmartScreen will warn about an unsigned installer.
- Signing keys will never be committed or included in build artefacts.
- **Supported platforms:** Windows 11 (primary). Windows 10 with WebView2 runs without the Mica backdrop.
- **Updates:** Signal never updates itself. New versions are announced by FirstLight AI and installed manually. Back up first; workspaces upgrade on first open, after an automatic pre-migration backup.
- **Dependency review:** `npm audit` reports 0 known vulnerabilities at the time of writing. Rust dependencies are limited to Tauri, its dialog plugin, serde, uuid and winreg. Re-run `npm audit` and `cargo audit` (if installed) before each release.
- **Security fixes:** a fix is released as a new version with a CHANGELOG entry, and customers are told directly.
