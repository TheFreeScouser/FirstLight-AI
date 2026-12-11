// Workspace lifecycle: create, open, save, back up, restore and reset.

import { localToday } from "../domain/dates";
import type { WorkspaceKind } from "../domain/types";
import { Db, SchemaError } from "../db/db";
import { REQUIRED_TABLES, SCHEMA_VERSION } from "../db/schema";
import { defaultSettings, getMeta, getWorkspaceInfo, logActivity, setMeta } from "../db/repo";
import { seedDemo } from "../db/seed";
import type { BackupEntry, StorageBackend, WorkspaceEntry } from "./types";

export const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const BACKUPS_TO_KEEP = 10;
const SQLITE_HEADER = "SQLite format 3\0";

function newWorkspaceId(): string {
  return crypto.randomUUID();
}

export async function createWorkspace(
  storage: StorageBackend,
  opts: { kind: WorkspaceKind; name: string; companyName?: string; userName?: string; anchor?: string },
): Promise<{ entry: WorkspaceEntry; db: Db }> {
  const db = await Db.create();
  const now = new Date().toISOString();
  db.tx(() => {
    setMeta(db, "kind", opts.kind);
    setMeta(db, "name", opts.name);
    setMeta(db, "created_at", now);
    setMeta(db, "settings", JSON.stringify({ ...defaultSettings(), companyName: opts.companyName ?? "", userName: opts.userName ?? "" }));
  });
  if (opts.kind === "demo") {
    await seedDemo(db, opts.anchor ?? localToday());
    db.tx(() => setMeta(db, "name", opts.name));
  } else {
    db.tx(() =>
      logActivity(db, { actor: opts.userName || "Signal user", entityType: "workspace", entityId: null, projectId: null, action: "create", summary: "Created an empty customer workspace" }),
    );
  }
  const entry: WorkspaceEntry = { id: newWorkspaceId(), name: opts.name, kind: opts.kind, createdAt: now };
  await storage.writeWorkspace(entry.id, db.export());
  const reg = await storage.readRegistry();
  await storage.writeRegistry([...reg, entry]);
  return { entry, db };
}

/** First launch: a demo workspace so there is something to explore. */
export async function ensureWorkspaces(storage: StorageBackend): Promise<WorkspaceEntry[]> {
  const reg = await storage.readRegistry();
  if (reg.length > 0) return reg;
  const { entry, db } = await createWorkspace(storage, { kind: "demo", name: "Demo workspace" });
  db.close();
  return [entry];
}

export async function openWorkspace(storage: StorageBackend, id: string): Promise<Db> {
  const bytes = await storage.readWorkspace(id);
  if (!bytes) throw new Error("Workspace file not found");
  const db = await Db.open(bytes, { migrate: false });
  const before = db.schemaVersion();
  db.migrate(); // throws SchemaError for files from a newer version
  // Opening is not a refresh: record it separately from last_refresh_at.
  db.tx(() => setMeta(db, "last_opened_at", new Date().toISOString()));
  if (before !== SCHEMA_VERSION) {
    // Keep a copy of the pre-migration file before saving the upgraded one.
    const reg = await storage.readRegistry();
    await storage.createBackup({ workspaceId: id, workspaceName: reg.find((r) => r.id === id)?.name ?? "Workspace", reason: "automatic" }, bytes);
  }
  await storage.writeWorkspace(id, db.export());
  return db;
}

/**
 * Keeps an open workspace saved. Each committed transaction is persisted in order; failures are
 * reported to `onError` and retried on the next commit, and the in-memory state is never lost.
 */
export class WorkspaceSession {
  private queue: Promise<void> = Promise.resolve();
  private unsub: () => void;
  dirty = false;
  lastSavedAt: string | null = null;
  lastError: string | null = null;
  constructor(
    readonly storage: StorageBackend,
    readonly id: string,
    readonly db: Db,
    private onStatus: () => void = () => {},
  ) {
    this.unsub = db.onCommit(() => this.schedule());
  }
  private schedule(): void {
    this.dirty = true;
    this.queue = this.queue.then(async () => {
      if (!this.dirty) return;
      this.dirty = false;
      try {
        await this.storage.writeWorkspace(this.id, this.db.export());
        this.lastSavedAt = new Date().toISOString();
        this.lastError = null;
      } catch (e) {
        this.dirty = true;
        this.lastError = e instanceof Error ? e.message : String(e);
      }
      this.onStatus();
    });
  }
  /** Resolves once everything committed so far has been written. */
  async flush(): Promise<void> {
    if (this.dirty) this.schedule();
    await this.queue;
    if (this.lastError) throw new Error(this.lastError);
  }
  close(): void {
    this.unsub();
  }
}

export async function maybeAutoBackup(storage: StorageBackend, entry: WorkspaceEntry, db: Db): Promise<BackupEntry | null> {
  const last = getMeta(db, "last_auto_backup_at");
  if (last && Date.now() - Date.parse(last) < AUTO_BACKUP_INTERVAL_MS) return null;
  db.tx(() => setMeta(db, "last_auto_backup_at", new Date().toISOString()));
  const b = await backupNow(storage, entry, db, "automatic");
  return b;
}

export async function backupNow(storage: StorageBackend, entry: WorkspaceEntry, db: Db, reason: BackupEntry["reason"]): Promise<BackupEntry> {
  const b = await storage.createBackup({ workspaceId: entry.id, workspaceName: entry.name, reason }, db.export());
  await pruneBackups(storage, entry.id);
  return b;
}

async function pruneBackups(storage: StorageBackend, workspaceId: string): Promise<void> {
  const list = await storage.listBackups(workspaceId);
  for (const old of list.slice(BACKUPS_TO_KEEP)) await storage.deleteBackup(old.id);
}

export interface BackupValidation {
  ok: boolean;
  errors: string[];
  info?: { kind: WorkspaceKind; name: string; schemaVersion: number; projects: number; milestones: number; approvedReports: number; createdAt: string };
}

/** Checks format, integrity and schema compatibility without touching any live workspace. */
export async function validateBackup(bytes: Uint8Array): Promise<BackupValidation> {
  const errors: string[] = [];
  if (bytes.length < 512) return { ok: false, errors: ["The file is too small to be a Signal backup."] };
  const header = new TextDecoder("latin1").decode(bytes.slice(0, 16));
  if (header !== SQLITE_HEADER) return { ok: false, errors: ["The file is not a Signal backup (unrecognised format)."] };
  let db: Db | null = null;
  try {
    db = await Db.open(bytes, { migrate: false });
    const integrity = db.integrityCheck();
    if (integrity.length !== 1 || integrity[0] !== "ok") errors.push("The backup failed its integrity check and may be corrupt.");
    const tables = new Set(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name));
    const missing = REQUIRED_TABLES.filter((t) => !tables.has(t));
    if (missing.length) errors.push(`The file is not a Signal workspace (missing ${missing.join(", ")}).`);
    let version = 0;
    if (tables.has("schema_migrations")) version = db.schemaVersion();
    if (version > SCHEMA_VERSION) errors.push(`The backup was made by a newer version of Signal (schema ${version}; this build supports ${SCHEMA_VERSION}).`);
    if (version < 1) errors.push("The backup has no recognised schema version.");
    if (errors.length) return { ok: false, errors };
    const info = getWorkspaceInfo(db);
    const count = (sql: string) => db!.get<{ n: number }>(sql)?.n ?? 0;
    return {
      ok: true,
      errors: [],
      info: {
        kind: info.kind,
        name: info.name,
        schemaVersion: version,
        projects: count("SELECT count(*) AS n FROM projects"),
        milestones: count("SELECT count(*) AS n FROM milestones"),
        approvedReports: count("SELECT count(*) AS n FROM reports WHERE status = 'approved'"),
        createdAt: info.createdAt,
      },
    };
  } catch (e) {
    if (e instanceof SchemaError) return { ok: false, errors: [e.message] };
    return { ok: false, errors: ["The backup could not be read. It may be corrupt or not a Signal backup."] };
  } finally {
    db?.close();
  }
}

/** Default restore: into a new, separate workspace. The live workspace is untouched. */
export async function restoreAsNewWorkspace(storage: StorageBackend, bytes: Uint8Array, name?: string): Promise<WorkspaceEntry> {
  const v = await validateBackup(bytes);
  if (!v.ok || !v.info) throw new Error(v.errors.join(" "));
  const db = await Db.open(bytes);
  const entryName = name ?? `${v.info.name} (restored ${localToday()})`;
  db.tx(() => {
    setMeta(db, "name", entryName);
    logActivity(db, { actor: "Signal", entityType: "workspace", entityId: null, projectId: null, action: "restore", summary: "Workspace restored from a backup" });
  });
  const entry: WorkspaceEntry = { id: newWorkspaceId(), name: entryName, kind: v.info.kind, createdAt: new Date().toISOString() };
  await storage.writeWorkspace(entry.id, db.export());
  db.close();
  const reg = await storage.readRegistry();
  await storage.writeRegistry([...reg, entry]);
  return entry;
}

/**
 * Replaces an existing workspace with a backup. Requires explicit confirmation in the UI.
 * The current contents are saved as a recoverable backup first. Returns the recovery backup.
 */
export async function restoreReplacingWorkspace(
  storage: StorageBackend,
  target: WorkspaceEntry,
  currentBytes: Uint8Array,
  backupBytes: Uint8Array,
): Promise<BackupEntry> {
  const v = await validateBackup(backupBytes);
  if (!v.ok || !v.info) throw new Error(v.errors.join(" "));
  const recovery = await storage.createBackup({ workspaceId: target.id, workspaceName: target.name, reason: "before-restore" }, currentBytes);
  const db = await Db.open(backupBytes);
  db.tx(() => {
    setMeta(db, "name", target.name);
    logActivity(db, { actor: "Signal", entityType: "workspace", entityId: null, projectId: null, action: "restore", summary: "Workspace replaced from a backup (previous contents kept as a recovery backup)" });
  });
  await storage.writeWorkspace(target.id, db.export());
  db.close();
  const reg = await storage.readRegistry();
  await storage.writeRegistry(reg.map((r) => (r.id === target.id ? { ...r, kind: v.info!.kind } : r)));
  return recovery;
}

/** Re-creates the demo data with today's dates. Refuses to touch a customer workspace. */
export async function resetDemoWorkspace(storage: StorageBackend, target: WorkspaceEntry, currentDb: Db, anchor = localToday()): Promise<Db> {
  if (target.kind !== "demo" || getMeta(currentDb, "kind") !== "demo") throw new Error("Only the demo workspace can be reset");
  await storage.createBackup({ workspaceId: target.id, workspaceName: target.name, reason: "before-reset" }, currentDb.export());
  const db = await Db.create();
  db.tx(() => {
    setMeta(db, "kind", "demo");
    setMeta(db, "name", target.name);
    setMeta(db, "created_at", new Date().toISOString());
  });
  await seedDemo(db, anchor);
  db.tx(() => setMeta(db, "name", target.name));
  await storage.writeWorkspace(target.id, db.export());
  return db;
}

export async function renameWorkspace(storage: StorageBackend, id: string, name: string, db?: Db): Promise<void> {
  const reg = await storage.readRegistry();
  await storage.writeRegistry(reg.map((r) => (r.id === id ? { ...r, name } : r)));
  if (db) db.tx(() => setMeta(db, "name", name));
}

export async function deleteWorkspace(storage: StorageBackend, id: string): Promise<void> {
  const reg = await storage.readRegistry();
  await storage.writeRegistry(reg.filter((r) => r.id !== id));
  await storage.deleteWorkspace(id);
}
