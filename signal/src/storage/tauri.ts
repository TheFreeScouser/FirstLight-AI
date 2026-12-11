// Desktop storage. All filesystem access happens in the Rust backend, confined to the user's
// private application-data directory. The frontend can only address workspaces and backups by
// validated ID; it never sees or chooses arbitrary paths.

import { invoke } from "@tauri-apps/api/core";
import { assertSafeId, type BackupEntry, type StorageBackend, type WorkspaceEntry } from "./types";

function bytesOf(v: ArrayBuffer | Uint8Array | number[]): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return Uint8Array.from(v);
}

export class TauriStorage implements StorageBackend {
  readonly kind = "desktop" as const;

  async describeLocation() {
    return invoke<string>("storage_location");
  }
  async readRegistry() {
    return invoke<WorkspaceEntry[]>("registry_read");
  }
  async writeRegistry(entries: WorkspaceEntry[]) {
    await invoke("registry_write", { entries });
  }
  async readWorkspace(id: string) {
    assertSafeId(id);
    const exists = await invoke<boolean>("workspace_exists", { id });
    if (!exists) return null;
    return bytesOf(await invoke<ArrayBuffer>("workspace_read", { id }));
  }
  async writeWorkspace(id: string, bytes: Uint8Array) {
    assertSafeId(id);
    await invoke("workspace_write", bytes, { headers: { "x-signal-id": id } });
  }
  async deleteWorkspace(id: string) {
    assertSafeId(id);
    await invoke("workspace_delete", { id });
  }
  async createBackup(e: Omit<BackupEntry, "id" | "sizeBytes" | "createdAt">, bytes: Uint8Array) {
    assertSafeId(e.workspaceId);
    const meta = JSON.stringify(e);
    return invoke<BackupEntry>("backup_create", bytes, { headers: { "x-signal-meta": encodeURIComponent(meta) } });
  }
  async listBackups(workspaceId?: string) {
    return invoke<BackupEntry[]>("backup_list", { workspaceId: workspaceId ?? null });
  }
  async readBackup(id: string) {
    assertSafeId(id);
    return bytesOf(await invoke<ArrayBuffer>("backup_read", { id }));
  }
  async deleteBackup(id: string) {
    assertSafeId(id);
    await invoke("backup_delete", { id });
  }
}
