// Thin, synchronous wrapper over the SQLite engine (sql.js — SQLite compiled to WebAssembly).
// All statements are parameterised. Writes go through `tx()` so each user operation is atomic.

import type { Database, SqlJsStatic, SqlValue } from "sql.js";
import { MIGRATIONS, SCHEMA_VERSION } from "./schema";

export type Param = string | number | null;

let sqlFactory: (() => Promise<SqlJsStatic>) | null = null;
let sqlStatic: Promise<SqlJsStatic> | null = null;

/** The platform entry point registers how to load the engine (browser: bundled .wasm URL). */
export function setSqlEngineFactory(factory: () => Promise<SqlJsStatic>): void {
  sqlFactory = factory;
  sqlStatic = null;
}

export async function getSqlEngine(): Promise<SqlJsStatic> {
  if (!sqlFactory) throw new Error("SQLite engine not configured");
  if (!sqlStatic) sqlStatic = sqlFactory();
  return sqlStatic;
}

export class SchemaError extends Error {}

export class Db {
  private depth = 0;
  private listeners = new Set<() => void>();

  private constructor(private raw: Database) {
    this.pragmas();
  }

  static async create(): Promise<Db> {
    const SQL = await getSqlEngine();
    const db = new Db(new SQL.Database());
    db.migrate();
    return db;
  }

  /** Opens existing bytes. Throws SchemaError if the file is newer than this build supports. */
  static async open(bytes: Uint8Array, opts: { migrate?: boolean } = {}): Promise<Db> {
    const SQL = await getSqlEngine();
    const db = new Db(new SQL.Database(bytes));
    if (opts.migrate !== false) db.migrate();
    return db;
  }

  private pragmas(): void {
    this.raw.run("PRAGMA foreign_keys = ON");
  }

  schemaVersion(): number {
    const hasTable = this.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='schema_migrations'");
    if (!hasTable || hasTable.n === 0) return 0;
    return this.get<{ v: number | null }>("SELECT max(version) AS v FROM schema_migrations")?.v ?? 0;
  }

  migrate(): void {
    const current = this.schemaVersion();
    if (current > SCHEMA_VERSION) {
      throw new SchemaError(
        `This workspace was saved by a newer version of Signal (schema ${current}; this build supports ${SCHEMA_VERSION}).`,
      );
    }
    for (const m of MIGRATIONS) {
      if (m.version <= current) continue;
      this.tx(() => {
        this.raw.exec(m.sql);
        this.run("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)", [
          m.version,
          m.name,
          new Date().toISOString(),
        ]);
      });
    }
  }

  all<T = Record<string, unknown>>(sql: string, params: Param[] = []): T[] {
    const stmt = this.raw.prepare(sql);
    try {
      stmt.bind(params as SqlValue[]);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      return rows;
    } finally {
      stmt.free();
    }
  }

  get<T = Record<string, unknown>>(sql: string, params: Param[] = []): T | undefined {
    return this.all<T>(sql, params)[0];
  }

  run(sql: string, params: Param[] = []): void {
    this.raw.run(sql, params as SqlValue[]);
  }

  changes(): number {
    return this.raw.getRowsModified();
  }

  /**
   * Runs `fn` atomically. Nested calls use savepoints. If `fn` throws, every write it made is
   * rolled back and the error is re-thrown. Listeners are notified after the outermost commit.
   */
  tx<T>(fn: () => T): T {
    const outer = this.depth === 0;
    const sp = `sp_${this.depth}`;
    this.raw.run(outer ? "BEGIN IMMEDIATE" : `SAVEPOINT ${sp}`);
    this.depth++;
    try {
      const result = fn();
      if (result instanceof Promise) throw new Error("Transactions must be synchronous");
      this.depth--;
      this.raw.run(outer ? "COMMIT" : `RELEASE ${sp}`);
      if (outer) this.listeners.forEach((l) => l());
      return result;
    } catch (e) {
      this.depth--;
      this.raw.run(outer ? "ROLLBACK" : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      throw e;
    }
  }

  onCommit(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Consistent byte image of the database (a valid SQLite 3 file). */
  export(): Uint8Array {
    if (this.depth > 0) throw new Error("Cannot export during a transaction");
    const bytes = this.raw.export();
    // sql.js re-opens the database on export, which resets connection pragmas.
    this.pragmas();
    return bytes;
  }

  integrityCheck(): string[] {
    return this.all<{ integrity_check: string }>("PRAGMA integrity_check").map((r) => r.integrity_check);
  }

  close(): void {
    this.raw.close();
  }
}

// ---------- row mapping ----------

export function snakeToCamel(s: string): string {
  return s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

export function camelToSnake(s: string): string {
  return s.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
}

export function toCamel<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(row)) out[snakeToCamel(k)] = row[k];
  return out as T;
}
