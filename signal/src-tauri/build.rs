fn main() {
    // Every command the frontend may call is listed here, so each needs an explicit
    // permission in capabilities/default.json. Nothing else is exposed.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "storage_location",
        "registry_read",
        "registry_write",
        "workspace_exists",
        "workspace_read",
        "workspace_write",
        "workspace_delete",
        "backup_create",
        "backup_list",
        "backup_read",
        "backup_delete",
        "export_file",
        "pick_file",
        "read_picked_file",
        "set_backdrop",
        "system_reduced_transparency",
        "app_version",
    ])))
    .expect("failed to run tauri-build");
}
