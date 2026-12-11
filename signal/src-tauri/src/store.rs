//! File store for workspaces and backups, confined to one directory in the user's profile.
//!
//! Layout:
//!   <root>/registry.json              list of workspaces
//!   <root>/workspaces/<id>.sqlite     one SQLite database per workspace
//!   <root>/backups/<id>.sqlite        backup image
//!   <root>/backups/<id>.json          backup details
//!
//! IDs are validated against `^[a-z0-9][a-z0-9-]{0,63}$`, so they can never form a path
//! outside these folders. Every write goes to a temporary file that is flushed and then
//! renamed over the target, so a crash leaves either the old or the new file, never a mix.

use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const SQLITE_HEADER: &[u8] = b"SQLite format 3\0";
const MAX_REGISTRY_BYTES: u64 = 1024 * 1024;
const MAX_WORKSPACE_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Debug)]
pub enum StoreError {
    InvalidId,
    NotFound,
    NotADatabase,
    TooLarge,
    Io(std::io::Error),
    Json(serde_json::Error),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StoreError::InvalidId => write!(f, "Invalid identifier"),
            StoreError::NotFound => write!(f, "Not found"),
            StoreError::NotADatabase => write!(f, "The data is not a Signal workspace"),
            StoreError::TooLarge => write!(f, "The file is too large"),
            // Paths are not included: they can contain the user's name.
            StoreError::Io(e) => write!(f, "File error: {}", e.kind()),
            StoreError::Json(_) => write!(f, "The stored data could not be read"),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<std::io::Error> for StoreError {
    fn from(e: std::io::Error) -> Self {
        if e.kind() == std::io::ErrorKind::NotFound {
            StoreError::NotFound
        } else {
            StoreError::Io(e)
        }
    }
}

impl From<serde_json::Error> for StoreError {
    fn from(e: serde_json::Error) -> Self {
        StoreError::Json(e)
    }
}

pub type Result<T> = std::result::Result<T, StoreError>;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupMeta {
    pub id: String,
    pub workspace_id: String,
    pub workspace_name: String,
    pub created_at: String,
    pub reason: String,
    pub size_bytes: u64,
}

pub fn valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

fn check_id(id: &str) -> Result<()> {
    if valid_id(id) {
        Ok(())
    } else {
        Err(StoreError::InvalidId)
    }
}

/// Writes `bytes` to `path` atomically: temporary file in the same folder, flush to disk, rename.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = path.parent().ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "no parent folder"))?;
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let tmp = dir.join(format!(".{}.{}.tmp", name, uuid::Uuid::new_v4().simple()));
    let result = (|| {
        let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        // On Windows, std::fs::rename replaces an existing file (MoveFileEx with REPLACE_EXISTING).
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Reads a file, refusing it if it is larger than `max` bytes (checked before and while reading).
pub fn read_limited(path: &Path, max: u64) -> Result<Vec<u8>> {
    let f = File::open(path)?;
    if f.metadata()?.len() > max {
        return Err(StoreError::TooLarge);
    }
    let mut buf = Vec::new();
    f.take(max + 1).read_to_end(&mut buf)?;
    if buf.len() as u64 > max {
        return Err(StoreError::TooLarge);
    }
    Ok(buf)
}

pub struct Store {
    root: PathBuf,
}

impl Store {
    pub fn open(root: PathBuf) -> Result<Store> {
        fs::create_dir_all(root.join("workspaces"))?;
        fs::create_dir_all(root.join("backups"))?;
        // Remove temporary files left by an interrupted write.
        for sub in ["", "workspaces", "backups"] {
            if let Ok(entries) = fs::read_dir(root.join(sub)) {
                for e in entries.flatten() {
                    let n = e.file_name().to_string_lossy().to_string();
                    if n.starts_with('.') && n.ends_with(".tmp") {
                        let _ = fs::remove_file(e.path());
                    }
                }
            }
        }
        Ok(Store { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn workspace_path(&self, id: &str) -> Result<PathBuf> {
        check_id(id)?;
        Ok(self.root.join("workspaces").join(format!("{id}.sqlite")))
    }

    fn backup_paths(&self, id: &str) -> Result<(PathBuf, PathBuf)> {
        check_id(id)?;
        let dir = self.root.join("backups");
        Ok((dir.join(format!("{id}.sqlite")), dir.join(format!("{id}.json"))))
    }

    pub fn read_registry(&self) -> Result<Vec<Value>> {
        let path = self.root.join("registry.json");
        match read_limited(&path, MAX_REGISTRY_BYTES) {
            Ok(bytes) => {
                let entries: Vec<Value> = serde_json::from_slice(&bytes)?;
                Ok(entries.into_iter().filter(|e| e.get("id").and_then(Value::as_str).is_some_and(valid_id)).collect())
            }
            Err(StoreError::NotFound) => Ok(vec![]),
            Err(e) => Err(e),
        }
    }

    pub fn write_registry(&self, entries: &[Value]) -> Result<()> {
        for e in entries {
            check_id(e.get("id").and_then(Value::as_str).unwrap_or(""))?;
        }
        atomic_write(&self.root.join("registry.json"), &serde_json::to_vec_pretty(entries)?)?;
        Ok(())
    }

    pub fn workspace_exists(&self, id: &str) -> Result<bool> {
        Ok(self.workspace_path(id)?.is_file())
    }

    pub fn read_workspace(&self, id: &str) -> Result<Vec<u8>> {
        read_limited(&self.workspace_path(id)?, MAX_WORKSPACE_BYTES)
    }

    pub fn write_workspace(&self, id: &str, bytes: &[u8]) -> Result<()> {
        let path = self.workspace_path(id)?;
        if !bytes.starts_with(SQLITE_HEADER) {
            return Err(StoreError::NotADatabase);
        }
        atomic_write(&path, bytes)?;
        Ok(())
    }

    pub fn delete_workspace(&self, id: &str) -> Result<()> {
        match fs::remove_file(self.workspace_path(id)?) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        }
    }

    pub fn create_backup(&self, workspace_id: &str, workspace_name: &str, reason: &str, bytes: &[u8]) -> Result<BackupMeta> {
        check_id(workspace_id)?;
        if !bytes.starts_with(SQLITE_HEADER) {
            return Err(StoreError::NotADatabase);
        }
        let reason = match reason {
            "automatic" | "before-import" | "before-restore" | "before-reset" | "manual" => reason,
            _ => "manual",
        };
        let id = uuid::Uuid::new_v4().to_string();
        let (data, meta_path) = self.backup_paths(&id)?;
        let meta = BackupMeta {
            id,
            workspace_id: workspace_id.into(),
            workspace_name: workspace_name.chars().take(200).collect(),
            created_at: crate::time::now_iso(),
            reason: reason.into(),
            size_bytes: bytes.len() as u64,
        };
        atomic_write(&data, bytes)?;
        atomic_write(&meta_path, &serde_json::to_vec_pretty(&meta)?)?;
        Ok(meta)
    }

    pub fn list_backups(&self, workspace_id: Option<&str>) -> Result<Vec<BackupMeta>> {
        let mut out = vec![];
        for e in fs::read_dir(self.root.join("backups"))?.flatten() {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) != Some("json") {
                continue;
            }
            let Ok(bytes) = read_limited(&path, 64 * 1024) else { continue };
            let Ok(meta) = serde_json::from_slice::<BackupMeta>(&bytes) else { continue };
            if !valid_id(&meta.id) || !self.backup_paths(&meta.id)?.0.is_file() {
                continue;
            }
            if workspace_id.is_none_or(|w| w == meta.workspace_id) {
                out.push(meta);
            }
        }
        out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        Ok(out)
    }

    pub fn read_backup(&self, id: &str) -> Result<Vec<u8>> {
        read_limited(&self.backup_paths(id)?.0, MAX_WORKSPACE_BYTES)
    }

    pub fn delete_backup(&self, id: &str) -> Result<()> {
        let (data, meta) = self.backup_paths(id)?;
        for p in [meta, data] {
            match fs::remove_file(p) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn db_bytes(fill: u8) -> Vec<u8> {
        let mut b = SQLITE_HEADER.to_vec();
        b.extend(std::iter::repeat_n(fill, 1000));
        b
    }

    #[test]
    fn ids_are_restricted() {
        assert!(valid_id("demo-1"));
        assert!(valid_id("0f8c2b1e-1234-4abc-9def-001122334455"));
        for bad in ["", "-x", "A", "../x", "a/b", "a\\b", "a.b", "con:", &"a".repeat(65)] {
            assert!(!valid_id(bad), "{bad} should be rejected");
        }
    }

    #[test]
    fn workspace_round_trip_and_path_safety() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path().to_path_buf()).unwrap();
        assert!(!s.workspace_exists("w1").unwrap());
        s.write_workspace("w1", &db_bytes(1)).unwrap();
        assert!(s.workspace_exists("w1").unwrap());
        assert_eq!(s.read_workspace("w1").unwrap(), db_bytes(1));
        s.write_workspace("w1", &db_bytes(2)).unwrap();
        assert_eq!(s.read_workspace("w1").unwrap(), db_bytes(2));
        assert!(matches!(s.write_workspace("../evil", &db_bytes(1)), Err(StoreError::InvalidId)));
        assert!(matches!(s.write_workspace("w2", b"not sqlite"), Err(StoreError::NotADatabase)));
        s.delete_workspace("w1").unwrap();
        assert!(!s.workspace_exists("w1").unwrap());
        // No temporary files left behind.
        let leftovers: Vec<_> = fs::read_dir(dir.path().join("workspaces")).unwrap().flatten().collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn registry_round_trip_rejects_bad_ids() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path().to_path_buf()).unwrap();
        assert!(s.read_registry().unwrap().is_empty());
        let entries = vec![json!({"id": "demo", "name": "Demo", "kind": "demo", "createdAt": "2026-12-10T09:00:00Z"})];
        s.write_registry(&entries).unwrap();
        assert_eq!(s.read_registry().unwrap(), entries);
        assert!(s.write_registry(&[json!({"id": "../x"})]).is_err());
    }

    #[test]
    fn backups_are_listed_newest_first_and_filtered() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path().to_path_buf()).unwrap();
        let a = s.create_backup("w1", "One", "manual", &db_bytes(1)).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let b = s.create_backup("w2", "Two", "before-import", &db_bytes(2)).unwrap();
        let all = s.list_backups(None).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(s.list_backups(Some("w1")).unwrap(), vec![a.clone()]);
        assert_eq!(s.read_backup(&b.id).unwrap(), db_bytes(2));
        assert_eq!(s.create_backup("w1", "One", "weird", &db_bytes(3)).unwrap().reason, "manual");
        s.delete_backup(&a.id).unwrap();
        assert!(s.list_backups(Some("w1")).unwrap().iter().all(|m| m.id != a.id));
        assert!(matches!(s.read_backup("../../x"), Err(StoreError::InvalidId)));
    }

    #[test]
    fn size_limit_is_enforced() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("big.bin");
        fs::write(&p, vec![0u8; 2048]).unwrap();
        assert!(matches!(read_limited(&p, 1024), Err(StoreError::TooLarge)));
        assert_eq!(read_limited(&p, 4096).unwrap().len(), 2048);
    }

    #[test]
    fn errors_do_not_reveal_paths() {
        let e = StoreError::Io(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "C:\\Users\\someone\\secret"));
        assert!(!e.to_string().contains("someone"));
    }
}
