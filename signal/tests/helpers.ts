import initSqlJs from "sql.js";
import { setSqlEngineFactory, Db } from "../src/db/db";
import { seedDemo } from "../src/db/seed";
import { setMeta } from "../src/db/repo";

setSqlEngineFactory(() => initSqlJs());

/** A fixed Thursday, matching the approved mockup's date. */
export const ANCHOR = "2026-12-10";

export async function demoDb(anchor = ANCHOR) {
  const db = await Db.create();
  db.tx(() => {
    setMeta(db, "kind", "demo");
    setMeta(db, "name", "Demo workspace");
  });
  const ids = await seedDemo(db, anchor);
  return { db, ids };
}

export const USER = { actor: "Test user", origin: "manual" as const };
