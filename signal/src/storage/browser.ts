// BROWSER PREVIEW ONLY. Stores workspaces in this browser profile's IndexedDB. It is not the
// desktop storage location and is not suitable for customer data. The interface labels it clearly.

import { assertSafeId, type BackupEntry, type StorageBackend, type WorkspaceEntry } from "./types";

const DB_NAME = "signal-preview";
const STORES = ["registry", "workspaces", "backups"] as const;

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function request<T>(store: (typeof STORES)[number], mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openIdb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => {
          resolve(req.result as T);
          db.close();
        };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export class BrowserStorage implements StorageBackend {
  readonly kind = "browser" as const;

  async describeLocation() {
    return "This browser's local storage (IndexedDB) — browser preview only";
  }
  async readRegistry() {
    return ((await request<WorkspaceEntry[] | undefined>("registry", "readonly", (s) => s.get("registry"))) ?? []) as WorkspaceEntry[];
  }
  async writeRegistry(entries: WorkspaceEntry[]) {
    await request("registry", "readwrite", (s) => s.put(entries, "registry"));
  }
  async readWorkspace(id: string) {
    assertSafeId(id);
    const v = await request<Uint8Array | undefined>("workspaces", "readonly", (s) => s.get(id));
    return v ? new Uint8Array(v) : null;
  }
  async writeWorkspace(id: string, bytes: Uint8Array) {
    assertSafeId(id);
    // A single IndexedDB put is atomic.
    await request("workspaces", "readwrite", (s) => s.put(bytes, id));
  }
  async deleteWorkspace(id: string) {
    await request("workspaces", "readwrite", (s) => s.delete(id));
  }
  async createBackup(e: Omit<BackupEntry, "id" | "sizeBytes" | "createdAt">, bytes: Uint8Array) {
    const entry: BackupEntry = { ...e, id: crypto.randomUUID(), sizeBytes: bytes.length, createdAt: new Date().toISOString() };
    await request("backups", "readwrite", (s) => s.put({ entry, bytes }, entry.id));
    return entry;
  }
  async listBackups(workspaceId?: string) {
    const all = await request<{ entry: BackupEntry }[]>("backups", "readonly", (s) => s.getAll());
    return all
      .map((b) => b.entry)
      .filter((b) => !workspaceId || b.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async readBackup(id: string) {
    const v = await request<{ bytes: Uint8Array } | undefined>("backups", "readonly", (s) => s.get(id));
    if (!v) throw new Error("Backup not found");
    return new Uint8Array(v.bytes);
  }
  async deleteBackup(id: string) {
    await request("backups", "readwrite", (s) => s.delete(id));
  }
}
