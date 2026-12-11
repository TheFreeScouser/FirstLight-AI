//! Signal desktop backend.
//!
//! All file access happens here, confined to:
//!   * the per-user local application-data directory (workspaces, backups, registry), and
//!   * files the user explicitly chooses in a native Open or Save dialog.
//! The frontend never supplies a path. Workspaces and backups are addressed by validated IDs,
//! picked files by a one-time token. No shell, network or general filesystem API is exposed.
//! Nothing here logs business data.

mod store;
mod time;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use store::{BackupMeta, Store, StoreError};

/// Largest spreadsheet Signal will read (matches the frontend import limit).
const MAX_SPREADSHEET_BYTES: u64 = 20 * 1024 * 1024;
/// Largest backup file Signal will read.
const MAX_BACKUP_BYTES: u64 = 512 * 1024 * 1024;

struct AppState {
    store: Store,
    /// One-time tokens for files the user picked in an Open dialog.
    picked: Mutex<HashMap<String, (PathBuf, u64)>>,
}

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn header<'a>(req: &'a Request<'_>, name: &str) -> Option<&'a str> {
    req.headers().get(name).and_then(|v| v.to_str().ok())
}

fn raw_body(req: &Request<'_>) -> CmdResult<Vec<u8>> {
    match req.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(_) => Err("Expected binary data".into()),
    }
}

fn decode_uri_component(s: &str) -> CmdResult<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("Malformed header".into());
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(err)?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| "Malformed header".to_string())?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(err)
}

impl From<StoreError> for String {
    fn from(e: StoreError) -> Self {
        e.to_string()
    }
}

// ---------------------------------------------------------------- storage

#[tauri::command]
fn storage_location(state: State<AppState>) -> String {
    state.store.root().display().to_string()
}

#[tauri::command]
fn registry_read(state: State<AppState>) -> CmdResult<Vec<Value>> {
    Ok(state.store.read_registry()?)
}

#[tauri::command]
fn registry_write(state: State<AppState>, entries: Vec<Value>) -> CmdResult<()> {
    Ok(state.store.write_registry(&entries)?)
}

#[tauri::command]
fn workspace_exists(state: State<AppState>, id: String) -> CmdResult<bool> {
    Ok(state.store.workspace_exists(&id)?)
}

#[tauri::command]
fn workspace_read(state: State<AppState>, id: String) -> CmdResult<Response> {
    Ok(Response::new(state.store.read_workspace(&id)?))
}

#[tauri::command]
fn workspace_write(state: State<AppState>, request: Request<'_>) -> CmdResult<()> {
    let id = header(&request, "x-signal-id").ok_or("Missing workspace id")?.to_string();
    let bytes = raw_body(&request)?;
    Ok(state.store.write_workspace(&id, &bytes)?)
}

#[tauri::command]
fn workspace_delete(state: State<AppState>, id: String) -> CmdResult<()> {
    Ok(state.store.delete_workspace(&id)?)
}

#[tauri::command]
fn backup_create(state: State<AppState>, request: Request<'_>) -> CmdResult<BackupMeta> {
    let meta = header(&request, "x-signal-meta").ok_or("Missing backup details")?;
    let meta: Value = serde_json::from_str(&decode_uri_component(meta)?).map_err(err)?;
    let workspace_id = meta.get("workspaceId").and_then(Value::as_str).ok_or("Missing workspace id")?;
    let workspace_name = meta.get("workspaceName").and_then(Value::as_str).unwrap_or("Workspace");
    let reason = meta.get("reason").and_then(Value::as_str).unwrap_or("manual");
    let bytes = raw_body(&request)?;
    Ok(state.store.create_backup(workspace_id, workspace_name, reason, &bytes)?)
}

#[tauri::command]
fn backup_list(state: State<AppState>, workspace_id: Option<String>) -> CmdResult<Vec<BackupMeta>> {
    Ok(state.store.list_backups(workspace_id.as_deref())?)
}

#[tauri::command]
fn backup_read(state: State<AppState>, id: String) -> CmdResult<Response> {
    Ok(Response::new(state.store.read_backup(&id)?))
}

#[tauri::command]
fn backup_delete(state: State<AppState>, id: String) -> CmdResult<()> {
    Ok(state.store.delete_backup(&id)?)
}

// ---------------------------------------------------------------- user-chosen files

fn filter_for(kind: &str) -> (&'static str, &'static [&'static str]) {
    match kind {
        "pdf" => ("PDF document", &["pdf"]),
        "csv" => ("CSV file", &["csv"]),
        "xlsx" => ("Excel workbook", &["xlsx"]),
        "backup" => ("Signal backup", &["signal-backup"]),
        "spreadsheet" => ("Excel or CSV tracker", &["xlsx", "csv"]),
        _ => ("File", &[]),
    }
}

/// Only a plain file name may be suggested; anything path-like is reduced to its last part.
fn safe_file_name(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or("export");
    let cleaned: String = last.chars().filter(|c| !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|') && !c.is_control()).collect();
    let trimmed = cleaned.trim().trim_start_matches('.');
    if trimmed.is_empty() { "export".into() } else { trimmed.chars().take(150).collect() }
}

/// Asks the user where to save, then writes the bytes there. Returns the chosen path, or None if cancelled.
#[tauri::command]
async fn export_file(app: AppHandle, request: Request<'_>) -> CmdResult<Option<String>> {
    let name = safe_file_name(&decode_uri_component(header(&request, "x-signal-name").unwrap_or("export"))?);
    let kind = header(&request, "x-signal-kind").unwrap_or("").to_string();
    let (label, exts) = filter_for(&kind);
    let bytes = raw_body(&request)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_file_name(&name);
        if !exts.is_empty() {
            dialog = dialog.add_filter(label, exts);
        }
        let Some(choice) = dialog.blocking_save_file() else { return Ok(None) };
        let path = choice.into_path().map_err(err)?;
        store::atomic_write(&path, &bytes).map_err(err)?;
        Ok(Some(path.display().to_string()))
    })
    .await
    .map_err(err)?
}

#[derive(Serialize)]
struct Picked {
    token: String,
    name: String,
}

/// Shows an Open dialog. The file's size is checked before anything is read.
#[tauri::command]
async fn pick_file(app: AppHandle, state: State<'_, AppState>, kind: String) -> CmdResult<Option<Picked>> {
    let (label, exts) = filter_for(&kind);
    let max = if kind == "backup" { MAX_BACKUP_BYTES } else { MAX_SPREADSHEET_BYTES };
    let app2 = app.clone();
    let choice = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app2.dialog().file();
        if !exts.is_empty() {
            dialog = dialog.add_filter(label, exts);
        }
        dialog.blocking_pick_file()
    })
    .await
    .map_err(err)?;
    let Some(choice) = choice else { return Ok(None) };
    let path = choice.into_path().map_err(err)?;
    let meta = std::fs::metadata(&path).map_err(|_| "The file could not be opened.".to_string())?;
    if !meta.is_file() {
        return Err("Choose a file, not a folder.".into());
    }
    if meta.len() > max {
        return Err(format!("The file is larger than {} MB and was not read.", max / 1024 / 1024));
    }
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let token = uuid::Uuid::new_v4().to_string();
    state.picked.lock().map_err(err)?.insert(token.clone(), (path, max));
    Ok(Some(Picked { token, name }))
}

/// Reads a file the user picked. Each token can be used once. The file is opened read-only.
#[tauri::command]
fn read_picked_file(state: State<AppState>, token: String) -> CmdResult<Response> {
    let (path, max) = state.picked.lock().map_err(err)?.remove(&token).ok_or("That file is no longer available. Choose it again.")?;
    let bytes = store::read_limited(&path, max).map_err(err)?;
    Ok(Response::new(bytes))
}

// ---------------------------------------------------------------- window and system

#[derive(Serialize)]
struct BackdropResult {
    supported: bool,
}

/// Applies the native Windows 11 Mica backdrop. The app never captures the screen;
/// the effect is drawn by Windows itself.
#[tauri::command]
fn set_backdrop(app: AppHandle, mode: String) -> CmdResult<BackdropResult> {
    let Some(window) = app.get_webview_window("main") else { return Ok(BackdropResult { supported: false }) };
    #[cfg(windows)]
    {
        use tauri::window::{Effect, EffectsBuilder};
        if !windows_supports_mica() {
            let _ = window.set_effects(None);
            return Ok(BackdropResult { supported: false });
        }
        if mode == "opaque" {
            let _ = window.set_effects(None);
            return Ok(BackdropResult { supported: true });
        }
        let ok = window.set_effects(EffectsBuilder::new().effect(Effect::Mica).build()).is_ok();
        Ok(BackdropResult { supported: ok })
    }
    #[cfg(not(windows))]
    {
        let _ = (window, mode);
        Ok(BackdropResult { supported: false })
    }
}

#[cfg(windows)]
fn windows_supports_mica() -> bool {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion")
        .and_then(|k| k.get_value::<String, _>("CurrentBuildNumber"))
        .ok()
        .and_then(|b| b.parse::<u32>().ok())
        .is_some_and(|b| b >= 22000)
}

/// True when Windows "Transparency effects" is switched off.
#[tauri::command]
fn system_reduced_transparency() -> bool {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize")
            .and_then(|k| k.get_value::<u32, _>("EnableTransparency"))
            .map(|v| v == 0)
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    format!("{} (development build)", app.package_info().version)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let root = app.path().app_local_data_dir()?;
            let store = Store::open(root)?;
            app.manage(AppState { store, picked: Mutex::new(HashMap::new()) });
            // Apply the backdrop before the page loads so the window never flashes see-through.
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                use tauri::window::{Effect, EffectsBuilder};
                if windows_supports_mica() {
                    let _ = window.set_effects(EffectsBuilder::new().effect(Effect::Mica).build());
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            storage_location,
            registry_read,
            registry_write,
            workspace_exists,
            workspace_read,
            workspace_write,
            workspace_delete,
            backup_create,
            backup_list,
            backup_read,
            backup_delete,
            export_file,
            pick_file,
            read_picked_file,
            set_backdrop,
            system_reduced_transparency,
            app_version,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Signal");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_uri_components() {
        assert_eq!(decode_uri_component("Signal%20report%20%E2%80%94%20week.pdf").unwrap(), "Signal report — week.pdf");
        assert!(decode_uri_component("%zz").is_err());
    }

    #[test]
    fn suggested_names_cannot_be_paths() {
        assert_eq!(safe_file_name("..\\..\\Windows\\evil.pdf"), "evil.pdf");
        assert_eq!(safe_file_name("/etc/passwd"), "passwd");
        assert_eq!(safe_file_name("a:b*c?.pdf"), "abc.pdf");
        assert_eq!(safe_file_name("..."), "export");
    }
}
