import { describe, expect, it } from "vitest";
import { ANCHOR, demoDb, USER } from "./helpers";
import { computeOverview, acceptFinding } from "../src/db/portfolio";
import { deleteRecord, duplicateProject, getRecord, insertRecord, listDateChanges, listMilestones, listProjects, updateRecord, listActivity } from "../src/db/repo";
import { approveReport, createDraftReport, getApprovedSnapshot, listReports, previewSnapshot, updateDraftReport, verifySnapshot, deleteDraftReport } from "../src/db/reports";
import { MemoryStorage } from "../src/storage/memory";
import {
  createWorkspace,
  ensureWorkspaces,
  openWorkspace,
  resetDemoWorkspace,
  restoreAsNewWorkspace,
  restoreReplacingWorkspace,
  validateBackup,
  WorkspaceSession,
  backupNow,
} from "../src/storage/workspaces";
import { Db } from "../src/db/db";
import { renderPdfNode, pdfText } from "./pdfNode";
import type { Milestone, Project } from "../src/domain/types";
import { DEMO_PROJECT_REFS } from "../src/db/seed";

describe("demo workspace", () => {
  it("shows four active projects, two needing attention and £184,500 committed against £220,000", async () => {
    const { db } = await demoDb();
    const o = computeOverview(db, ANCHOR);
    expect(o.activeCount).toBe(4);
    expect(o.attentionCount).toBe(2);
    expect(o.committed).toEqual({ GBP: 18_450_000 });
    const budgets = listProjects(db).reduce((s, p) => s + (p.approvedBudgetMinor ?? 0), 0);
    expect(budgets).toBe(22_000_000);
    const byName = Object.fromEntries(o.rows.map((r) => [r.project.name, r]));
    expect(byName.Atlas.finance!.committedMinor).toBe(6_200_000);
    expect(byName.Orion.finance!.committedMinor).toBe(4_800_000);
    expect(byName.Nova.finance!.committedMinor).toBe(4_450_000);
    expect(byName.Vertex.finance!.committedMinor).toBe(3_000_000);
    expect(byName.Atlas.project.status).toBe("At risk");
    expect(byName.Nova.project.status).toBe("Delayed");
    // Each count is explainable from records: the attention list names its reasons.
    expect(byName.Atlas.attention.some((a) => a.source === "recorded-status")).toBe(true);
    expect(byName.Orion.attention).toEqual([]);
    // The committed total traces to exactly the approved orders.
    expect(o.committedTrace.length).toBe(11);
  });

  it("dates are relative to the anchor and the next milestones match the approved design", async () => {
    const { db } = await demoDb();
    const o = computeOverview(db, ANCHOR);
    const next = Object.fromEntries(o.rows.map((r) => [r.project.name, `${r.nextMilestone?.name} ${r.nextMilestone?.forecastDate}`]));
    expect(next).toEqual({
      Atlas: "Design review 2026-12-18",
      Orion: "Build complete 2026-12-22",
      Nova: "Test sign-off 2026-12-11",
      Vertex: "Supplier review 2026-12-20",
    });
    const other = await demoDb("2027-05-03");
    const o2 = computeOverview(other.db, "2027-05-03");
    expect(o2.rows.find((r) => r.project.name === "Atlas")!.nextMilestone!.forecastDate).toBe("2027-05-11");
  });

  it("explains the Atlas slip with the linked decision", async () => {
    const { db } = await demoDb();
    const f = computeOverview(db, ANCHOR).findings.find((x) => x.rule === "milestone-slip" && x.title.startsWith("Atlas"))!;
    expect(f.whatChanged).toBe("Atlas design review moved from 4 December to 18 December.");
    expect(f.whyItMatters).toBe("The supplier booking closes on 11 December.");
    expect(f.nextAction).toBe("Emma Clarke needs to decide: approve Atlas test slot.");
    expect(f.source.entityType).toBe("milestone");
  });

  it("lists outstanding decisions with owner and deadline", async () => {
    const { db } = await demoDb();
    const d = computeOverview(db, ANCHOR).decisions.map((x) => `${x.title}|${x.projectName}|${x.owner}|${x.requiredBy}`);
    expect(d).toEqual(["Resolve Nova test delay|Nova|James Patel|2026-12-08", "Approve Atlas test slot|Atlas|Emma Clarke|2026-12-11"]);
  });
});

describe("records and history", () => {
  it("moving a milestone records who changed which date, keeps the baseline and updates slippage", async () => {
    const { db, ids } = await demoDb();
    updateRecord(db, "milestone", ids.milestones.orionBuild, { forecastDate: "2026-12-29" }, { ...USER, reason: "Harness late" });
    const m = getRecord<Milestone>(db, "milestone", ids.milestones.orionBuild)!;
    expect(m.baselineDate).toBe("2026-12-22");
    const ch = listDateChanges(db, m.id)[0];
    expect(ch).toMatchObject({ field: "forecast", oldDate: "2026-12-22", newDate: "2026-12-29", changedBy: "Test user", changeSource: "user", reason: "Harness late" });
    const f = computeOverview(db, ANCHOR).findings.find((x) => x.source.entityId === m.id)!;
    expect(f.title).toBe("Orion: Build complete slipped 7 days");
    expect(listActivity(db, ids.projects.orion)[0].summary).toMatch(/Forecast date: 2026-12-22 → 2026-12-29/);
  });

  it("closing a decision updates the overview immediately", async () => {
    const { db, ids } = await demoDb();
    updateRecord(db, "decision", ids.decisions.atlasSlot, { status: "Decided", finalDecision: "Retain the slot", decidedBy: "Emma Clarke" }, USER);
    expect(computeOverview(db, ANCHOR).decisions.map((d) => d.title)).toEqual(["Resolve Nova test delay"]);
  });

  it("completing an action stamps completion and clears its finding", async () => {
    const { db, ids } = await demoDb();
    expect(computeOverview(db, ANCHOR).findings.some((f) => f.source.entityId === ids.actions.novaSchedule)).toBe(true);
    updateRecord(db, "action", ids.actions.novaSchedule, { status: "Done" }, USER);
    expect(getRecord<{ completedAt: string | null }>(db, "action", ids.actions.novaSchedule)!.completedAt).toBeTruthy();
    expect(computeOverview(db, ANCHOR).findings.some((f) => f.source.entityId === ids.actions.novaSchedule)).toBe(false);
  });

  it("duplicating a project creates fresh IDs and does not inherit approved reports", async () => {
    const { db, ids } = await demoDb();
    const copyId = duplicateProject(db, ids.projects.atlas, "Test user");
    expect(copyId).not.toBe(ids.projects.atlas);
    const copy = getRecord<Project>(db, "project", copyId)!;
    expect(copy.reference).toBe("ATL-001-COPY");
    const origMs = listMilestones(db, ids.projects.atlas).map((m) => m.id);
    const copyMs = listMilestones(db, copyId).map((m) => m.id);
    expect(copyMs.length).toBe(origMs.length);
    expect(copyMs.some((id) => origMs.includes(id))).toBe(false);
    // Original untouched
    expect(getRecord<Project>(db, "project", ids.projects.atlas)!.name).toBe("Atlas");
    // Approved snapshots never mention the copy
    for (const r of listReports(db).filter((r) => r.status === "approved")) {
      expect(getApprovedSnapshot(db, r.id)!.projects.some((p) => p.id === copyId)).toBe(false);
    }
  });

  it("archiving removes a project from active counts; deletion cascades", async () => {
    const { db, ids } = await demoDb();
    updateRecord(db, "project", ids.projects.vertex, { archivedAt: new Date().toISOString() }, USER);
    expect(computeOverview(db, ANCHOR).activeCount).toBe(3);
    db.tx(() => deleteRecord(db, "project", ids.projects.vertex, USER));
    expect(db.get<{ n: number }>("SELECT count(*) n FROM purchase_orders WHERE project_id = ?", [ids.projects.vertex])!.n).toBe(0);
  });

  it("accepting a finding hides it until its evidence changes", async () => {
    const { db, ids } = await demoDb();
    const f = computeOverview(db, ANCHOR).openFindings.find((x) => x.rule === "finance-unmatched-actual")!;
    acceptFinding(db, f, "Test user", "Known — PO to follow");
    expect(computeOverview(db, ANCHOR).openFindings.some((x) => x.key === f.key)).toBe(false);
    const inv = db.get<{ id: string }>("SELECT id FROM actuals WHERE invoice_ref = 'MM-3391'")!;
    updateRecord(db, "actual", inv.id, { amountMinor: 150_000 }, USER);
    expect(computeOverview(db, ANCHOR).openFindings.some((x) => x.key === f.key)).toBe(true);
    void ids;
  });
});

describe("reports and snapshots", () => {
  it("the demo has an approved previous report and the first report of a new workspace is labelled", async () => {
    const { db } = await demoDb();
    const approved = listReports(db).filter((r) => r.status === "approved");
    expect(approved.length).toBe(1);
    const storage = new MemoryStorage();
    const { db: cust } = await createWorkspace(storage, { kind: "customer", name: "Customer" });
    const id = createDraftReport(cust, { periodStart: "2026-12-07", periodEnd: "2026-12-13", projectIds: [] }, "U");
    expect(previewSnapshot(cust, id, ANCHOR).isFirstPeriod).toBe(true);
  });

  it("approval freezes the snapshot; later live edits do not change it", async () => {
    const { db, ids } = await demoDb();
    const id = createDraftReport(db, { periodStart: "2026-12-07", periodEnd: "2026-12-13", projectIds: Object.values(ids.projects) }, "U");
    updateDraftReport(db, id, { commentary: { summary: "Two projects need attention.", nextPeriod: "Decide on the Atlas slot.", projectNotes: {} } });
    const snap = await approveReport(db, id, "Alex Morgan", ANCHOR);
    expect(snap.isFirstPeriod).toBe(false);
    expect(snap.changes.some((c) => c.text.startsWith("Design review moved from 4 December to 18 December"))).toBe(true);
    expect(snap.changes.some((c) => c.project === "Atlas" && c.text === "Status changed from On track to At risk.")).toBe(true);
    const before = JSON.stringify(getApprovedSnapshot(db, id));
    updateRecord(db, "project", ids.projects.orion, { status: "Delayed", name: "Orion renamed" }, USER);
    updateRecord(db, "milestone", ids.milestones.atlasReview, { forecastDate: "2027-01-15" }, USER);
    expect(JSON.stringify(getApprovedSnapshot(db, id))).toBe(before);
    expect(await verifySnapshot(db, id)).toBe(true);
    // Database-level immutability
    expect(() => db.tx(() => db.run("UPDATE reports SET title = 'x' WHERE id = ?", [id]))).toThrow(/immutable/);
    expect(() => db.tx(() => db.run("DELETE FROM reports WHERE id = ?", [id]))).toThrow(/immutable/);
    expect(() => updateDraftReport(db, id, { title: "x" })).toThrow(/immutable/);
    expect(() => deleteDraftReport(db, id, "U")).toThrow(/immutable/);
    await expect(approveReport(db, id, "U", ANCHOR)).rejects.toThrow(/already approved/);
  });

  it("the PDF agrees with the project figures and is reproducible after a live edit", async () => {
    const { db, ids } = await demoDb();
    const id = createDraftReport(db, { periodStart: "2026-12-07", periodEnd: "2026-12-13", projectIds: Object.values(ids.projects) }, "U");
    const snap = await approveReport(db, id, "Alex Morgan", ANCHOR, "2026-12-10T15:00:00.000Z");
    const text1 = await pdfText(await renderPdfNode(getApprovedSnapshot(db, id)!));
    for (const s of ["Atlas", "Orion", "Nova", "Vertex", "£62,000", "£48,000", "£44,500", "£30,000", "£184,500", "At risk", "Delayed", "On track", "Approve Atlas test slot", "Resolve Nova test delay", "Demonstration workspace", "Emma Clarke", "−£2,500"]) {
      expect(text1).toContain(s);
    }
    expect(text1).toMatch(/Design review moved from 4 December to 18 December/);
    expect(snap.portfolio.committed).toEqual({ GBP: 18_450_000 });
    updateRecord(db, "purchase_order", db.get<{ id: string }>("SELECT id FROM purchase_orders WHERE po_number='ORN-PO-2003'")!.id, { valueMinor: 999_900 }, USER);
    const text2 = await pdfText(await renderPdfNode(getApprovedSnapshot(db, id)!));
    expect(text2).toBe(text1);
    expect(text2).not.toContain("£9,999");
  });

  it("a customer report never contains demo data", async () => {
    const storage = new MemoryStorage();
    const { db } = await createWorkspace(storage, { kind: "customer", name: "Acme pilot" });
    expect(listProjects(db).length).toBe(0);
    const pid = insertRecord<Project>(db, "project", { reference: "C-1", name: "Customer project", status: "On track", approvedBudgetMinor: 1_000_000 }, USER);
    const id = createDraftReport(db, { periodStart: "2026-12-07", periodEnd: "2026-12-13", projectIds: [pid] }, "U");
    const snap = await approveReport(db, id, "U", ANCHOR);
    const text = await pdfText(await renderPdfNode(snap));
    for (const n of ["Atlas", "Orion", "Nova", "Vertex", "Kestrel", "184,500", "Demonstration", ...DEMO_PROJECT_REFS]) expect(text).not.toContain(n);
    expect(text).toContain("First reporting period");
  });
});

describe("persistence, backup and restore", () => {
  it("reopening a workspace finds the same data and dates", async () => {
    const storage = new MemoryStorage();
    const [entry] = await ensureWorkspaces(storage);
    const db1 = await openWorkspace(storage, entry.id);
    const session = new WorkspaceSession(storage, entry.id, db1);
    const ms = listMilestones(db1).find((m) => m.name === "Build complete")!;
    updateRecord(db1, "milestone", ms.id, { forecastDate: "2027-02-01" }, USER);
    await session.flush();
    const db2 = await openWorkspace(storage, entry.id);
    expect(getRecord<Milestone>(db2, "milestone", ms.id)!.forecastDate).toBe("2027-02-01");
    expect(listProjects(db2).length).toBe(4);
    // Reopening never re-seeds or shifts demo dates.
    expect(computeOverview(db2).rows.length).toBe(4);
  });

  it("a failed save keeps working state and retries", async () => {
    const storage = new MemoryStorage();
    const [entry] = await ensureWorkspaces(storage);
    const db = await openWorkspace(storage, entry.id);
    const s = new WorkspaceSession(storage, entry.id, db);
    storage.failWrites = true;
    updateRecord(db, "project", listProjects(db)[0].id, { notes: "x" }, USER);
    await expect(s.flush()).rejects.toThrow(/Simulated/);
    storage.failWrites = false;
    await s.flush();
    const again = await openWorkspace(storage, entry.id);
    expect(listProjects(again)[0].notes).toBe("x");
  });

  it("a valid backup restores with matching counts, dates, totals and snapshots", async () => {
    const storage = new MemoryStorage();
    const [entry] = await ensureWorkspaces(storage);
    const db = await openWorkspace(storage, entry.id);
    const b = await backupNow(storage, entry, db, "manual");
    const bytes = await storage.readBackup(b.id);
    const v = await validateBackup(bytes);
    expect(v).toMatchObject({ ok: true, info: { projects: 4, approvedReports: 1, kind: "demo" } });
    const restored = await restoreAsNewWorkspace(storage, bytes);
    expect(restored.id).not.toBe(entry.id);
    const rdb = await openWorkspace(storage, restored.id);
    const sig = (d: Db) => ({
      projects: d.all("SELECT id, name, status FROM projects ORDER BY id"),
      milestones: d.all("SELECT id, baseline_date, forecast_date, actual_date FROM milestones ORDER BY id"),
      committed: computeOverview(d).committed,
      snapshots: d.all("SELECT id, snapshot_json, snapshot_sha256 FROM reports WHERE status='approved' ORDER BY id"),
    });
    expect(sig(rdb)).toEqual(sig(db));
    expect((await storage.readRegistry()).length).toBe(2);
  });

  it("corrupt, foreign and newer backups are rejected without touching the active workspace", async () => {
    const storage = new MemoryStorage();
    const [entry] = await ensureWorkspaces(storage);
    const live = await storage.readWorkspace(entry.id);
    const db = await openWorkspace(storage, entry.id);
    const good = db.export();
    const corrupt = good.slice();
    for (let i = 4096; i < 8192; i++) corrupt[i] = 0xff;
    const truncated = good.slice(0, 3000);
    const notSqlite = new TextEncoder().encode("x".repeat(4096));
    const foreign = await Db.create();
    foreign.tx(() => foreign.run("DROP TABLE projects"));
    const newer = await Db.open(good);
    newer.tx(() => newer.run("INSERT INTO schema_migrations VALUES (999, 'future', 'x')"));
    for (const bad of [corrupt, truncated, notSqlite, foreign.export(), newer.export()]) {
      const v = await validateBackup(bad);
      expect(v.ok).toBe(false);
      await expect(restoreAsNewWorkspace(storage, bad)).rejects.toThrow();
      await expect(restoreReplacingWorkspace(storage, entry, good, bad)).rejects.toThrow();
    }
    expect((await storage.readRegistry()).length).toBe(1);
    const after = await storage.readWorkspace(entry.id);
    expect(after!.length).toBeGreaterThan(0);
    const reopened = await openWorkspace(storage, entry.id);
    expect(listProjects(reopened).length).toBe(4);
    void live;
  });

  it("replacing a workspace keeps a recoverable copy", async () => {
    const storage = new MemoryStorage();
    const [entry] = await ensureWorkspaces(storage);
    const db = await openWorkspace(storage, entry.id);
    const backup = db.export();
    updateRecord(db, "project", listProjects(db)[0].id, { name: "Changed after backup" }, USER);
    const current = db.export();
    await storage.writeWorkspace(entry.id, current);
    const recovery = await restoreReplacingWorkspace(storage, entry, current, backup);
    const replaced = await openWorkspace(storage, entry.id);
    expect(listProjects(replaced).some((p) => p.name === "Changed after backup")).toBe(false);
    const rec = await Db.open(await storage.readBackup(recovery.id));
    expect(listProjects(rec).some((p) => p.name === "Changed after backup")).toBe(true);
  });

  it("demo reset affects only the demo workspace", async () => {
    const storage = new MemoryStorage();
    const [demo] = await ensureWorkspaces(storage);
    const { entry: cust, db: cdb } = await createWorkspace(storage, { kind: "customer", name: "Customer" });
    insertRecord(cdb, "project", { reference: "C-1", name: "Keep me", status: "On track" }, USER);
    await storage.writeWorkspace(cust.id, cdb.export());
    const ddb = await openWorkspace(storage, demo.id);
    updateRecord(ddb, "project", listProjects(ddb)[0].id, { name: "Edited demo" }, USER);
    const fresh = await resetDemoWorkspace(storage, demo, ddb, "2027-01-04");
    expect(listProjects(fresh).map((p) => p.name).sort()).toEqual(["Atlas", "Nova", "Orion", "Vertex"]);
    expect(listProjects(await openWorkspace(storage, cust.id)).map((p) => p.name)).toEqual(["Keep me"]);
    await expect(resetDemoWorkspace(storage, cust, cdb)).rejects.toThrow(/Only the demo/);
  });
});
