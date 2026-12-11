import { assertSafeId, type BackupEntry, type StorageBackend, type WorkspaceEntry } from "./types";

/** In-memory backend for tests. Optionally fails writes to simulate disk errors. */
export class MemoryStorage implements StorageBackend {
  readonly kind = "memory" as const;
  registry: WorkspaceEntry[] = [];
  files = new Map<string, Uint8Array>();
  backups = new Map<string, { entry: BackupEntry; bytes: Uint8Array }>();
  failWrites = false;
  writeCount = 0;

  async describeLocation() {
    return "Memory (tests only)";
  }
  async readRegistry() {
    return structuredClone(this.registry);
  }
  async writeRegistry(entries: WorkspaceEntry[]) {
    this.registry = structuredClone(entries);
  }
  async readWorkspace(id: string) {
    assertSafeId(id);
    const b = this.files.get(id);
    return b ? b.slice() : null;
  }
  async writeWorkspace(id: string, bytes: Uint8Array) {
    assertSafeId(id);
    if (this.failWrites) throw new Error("Simulated write failure");
    this.writeCount++;
    this.files.set(id, bytes.slice());
  }
  async deleteWorkspace(id: string) {
    this.files.delete(id);
  }
  async createBackup(e: Omit<BackupEntry, "id" | "sizeBytes" | "createdAt">, bytes: Uint8Array) {
    const entry: BackupEntry = { ...e, id: crypto.randomUUID(), sizeBytes: bytes.length, createdAt: new Date().toISOString() };
    this.backups.set(entry.id, { entry, bytes: bytes.slice() });
    return entry;
  }
  async listBackups(workspaceId?: string) {
    return [...this.backups.values()]
      .map((b) => b.entry)
      .filter((b) => !workspaceId || b.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async readBackup(id: string) {
    const b = this.backups.get(id);
    if (!b) throw new Error("Backup not found");
    return b.bytes.slice();
  }
  async deleteBackup(id: string) {
    this.backups.delete(id);
  }
}
