// Storage is kept behind this small interface so the same application logic runs against the
// desktop file store (Rust, per-user app-data directory), the browser preview (IndexedDB) and
// tests (memory). A hosted database could implement the same interface later.

import type { WorkspaceKind } from "../domain/types";

export interface WorkspaceEntry {
  id: string;
  name: string;
  kind: WorkspaceKind;
  createdAt: string;
}

export interface BackupEntry {
  id: string;
  workspaceId: string;
  workspaceName: string;
  createdAt: string;
  reason: "automatic" | "before-import" | "before-restore" | "before-reset" | "manual";
  sizeBytes: number;
}

export interface StorageBackend {
  readonly kind: "desktop" | "browser" | "memory";
  /** Human-readable description of where data lives (shown in Settings). */
  describeLocation(): Promise<string>;
  readRegistry(): Promise<WorkspaceEntry[]>;
  writeRegistry(entries: WorkspaceEntry[]): Promise<void>;
  readWorkspace(id: string): Promise<Uint8Array | null>;
  /** Must be atomic: either the previous or the new image survives a crash, never a partial file. */
  writeWorkspace(id: string, bytes: Uint8Array): Promise<void>;
  deleteWorkspace(id: string): Promise<void>;
  createBackup(entry: Omit<BackupEntry, "id" | "sizeBytes" | "createdAt">, bytes: Uint8Array): Promise<BackupEntry>;
  listBackups(workspaceId?: string): Promise<BackupEntry[]>;
  readBackup(id: string): Promise<Uint8Array>;
  deleteBackup(id: string): Promise<void>;
}

/** Workspace and backup IDs are restricted so they can never form a path outside the data directory. */
export const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function assertSafeId(id: string): void {
  if (!SAFE_ID.test(id)) throw new Error("Invalid identifier");
}
