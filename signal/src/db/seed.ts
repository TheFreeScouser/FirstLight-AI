// Fictional demonstration workspace. All people, customers, suppliers and figures are invented.
// Dates are relative to the anchor date (the day the demo workspace is created or reset), so the
// story always reads correctly. Reopening an existing workspace never re-runs the seed.
//
// Reconciliation: approved purchase orders total £184,500 against £220,000 of approved budgets.
//   Atlas  £70,000 budget | £62,000 committed | At risk
//   Orion  £60,000 budget | £48,000 committed | On track
//   Nova   £50,000 budget | £44,500 committed | Delayed
//   Vertex £40,000 budget | £30,000 committed | On track

import { addDays, nextWeekday } from "../domain/dates";
import type { Db } from "./db";
import { insertRecord, logActivity, setMeta, updateRecord, defaultSettings, type WriteContext } from "./repo";
import { approveReport, createDraftReport, updateDraftReport, weeklyTitle } from "./reports";
import { startOfIsoWeek } from "../domain/dates";

export const DEMO_PROJECT_REFS = ["ATL-001", "ORN-002", "NOV-003", "VTX-004"];

const gbp = (pounds: number) => pounds * 100;

/** Local wall-clock time on a day offset from the anchor, as an ISO timestamp. */
function at(anchor: string, dayOffset: number, hh = 9, mm = 0): string {
  const [y, m, d] = anchor.split("-").map(Number);
  return new Date(y, m - 1, d + dayOffset, hh, mm).toISOString();
}

export interface SeedIds {
  projects: Record<string, string>;
  milestones: Record<string, string>;
  actions: Record<string, string>;
  decisions: Record<string, string>;
}

export async function seedDemo(db: Db, anchor: string): Promise<SeedIds> {
  const ids: SeedIds = { projects: {}, milestones: {}, actions: {}, decisions: {} };
  const D = (n: number) => addDays(anchor, n);

  // ---- Stage 1: the position as it stood at last week's report ----
  const lastWeekCtx = (actor: string, dayOffset: number, hh = 10): WriteContext => ({
    actor,
    origin: "seed",
    now: at(anchor, dayOffset, hh),
    quiet: false,
  });
  const seedCtx = lastWeekCtx("Signal demo", -30);

  db.tx(() => {
    setMeta(db, "settings", JSON.stringify({ ...defaultSettings(), userName: "Alex Morgan", userRole: "Programme manager", companyName: "Fernhill Engineering (demo)" }));

    const project = (key: string, v: Record<string, unknown>) => {
      ids.projects[key] = insertRecord(db, "project", { currency: "GBP", reportingFrequency: "Weekly", ...v }, { ...seedCtx, quiet: true });
      return ids.projects[key];
    };
    const milestone = (key: string, v: Record<string, unknown>) => {
      ids.milestones[key] = insertRecord(db, "milestone", v, { ...seedCtx, quiet: true });
      return ids.milestones[key];
    };
    const po = (projectId: string, poNumber: string, supplier: string, category: string, value: number, orderDay: number, description: string) =>
      insertRecord(db, "purchase_order", { projectId, poNumber, supplier, category, valueMinor: gbp(value), currency: "GBP", status: "Approved", orderDate: D(orderDay), description }, { ...seedCtx, quiet: true });
    const invoice = (projectId: string, poId: string | null, invoiceRef: string, supplier: string, amount: number, day: number) =>
      insertRecord(db, "actual", { projectId, poId, invoiceRef, supplier, amountMinor: gbp(amount), currency: "GBP", invoiceDate: D(day) }, { ...seedCtx, quiet: true });
    const forecast = (projectId: string, description: string, amount: number, month: string) =>
      insertRecord(db, "forecast", { projectId, description, amountMinor: gbp(amount), currency: "GBP", expectedMonth: month, category: "Labour" }, { ...seedCtx, quiet: true });
    const month = (n: number) => D(n).slice(0, 7);

    // Atlas — Test programme
    const atlas = project("atlas", {
      reference: "ATL-001", name: "Atlas", description: "Test programme", customer: "Halden Motors", manager: "Emma Clarke",
      engineeringLead: "Daniel Hughes", startDate: D(-120), plannedFinish: D(60), forecastFinish: D(60), approvedBudgetMinor: gbp(70000),
      completionPct: 40, status: "On track", lastUpdateAt: at(anchor, -7, 16),
    });
    milestone("atlasPlan", { projectId: atlas, name: "Test plan approved", owner: "Emma Clarke", baselineDate: D(-60), forecastDate: D(-58), actualDate: D(-58), status: "Complete", sortOrder: 1 });
    milestone("atlasRig", { projectId: atlas, name: "Rig commissioning", owner: "Daniel Hughes", baselineDate: D(-20), forecastDate: D(-18), actualDate: D(-18), status: "Complete", sortOrder: 2 });
    milestone("atlasReview", { projectId: atlas, name: "Design review", owner: "Emma Clarke", baselineDate: D(-6), forecastDate: D(-6), status: "Planned", sortOrder: 3 });
    milestone("atlasDurability", { projectId: atlas, name: "Durability testing complete", owner: "Daniel Hughes", baselineDate: D(40), forecastDate: D(40), status: "Planned", sortOrder: 4 });
    milestone("atlasReport", { projectId: atlas, name: "Final test report", owner: "Emma Clarke", baselineDate: D(60), forecastDate: D(60), status: "Planned", sortOrder: 5 });
    const a1 = po(atlas, "ATL-PO-1001", "Kestrel Test Services", "Test facilities", 36000, -100, "Test cell hire");
    const a2 = po(atlas, "ATL-PO-1002", "Brightline Instrumentation", "Instrumentation", 14500, -95, "Data acquisition system");
    const a3 = po(atlas, "ATL-PO-1003", "Marlow Fixtures", "Fixtures", 11500, -70, "Test fixtures");
    invoice(atlas, a1, "KTS-2231", "Kestrel Test Services", 18000, -40);
    invoice(atlas, a2, "BLI-0917", "Brightline Instrumentation", 14500, -60);
    invoice(atlas, a3, "MF-4410", "Marlow Fixtures", 4000, -25);
    forecast(atlas, "Additional test shifts", 6000, month(30));
    ids.actions.atlasSlot = insertRecord(db, "action", { projectId: atlas, reference: "ATL-A12", title: "Confirm test slot with Kestrel", owner: "Emma Clarke", priority: "High", dueDate: D(1), status: "Open", milestoneId: ids.milestones.atlasReview }, { ...seedCtx, quiet: true });
    ids.actions.atlasSchedule = insertRecord(db, "action", { projectId: atlas, reference: "ATL-A13", title: "Issue updated test schedule", owner: "Daniel Hughes", priority: "Medium", dueDate: D(3), status: "Open" }, { ...seedCtx, quiet: true });
    insertRecord(db, "action", { projectId: atlas, reference: "ATL-A09", title: "Close out rig snag list", owner: "Daniel Hughes", priority: "Low", dueDate: D(-15), status: "Done", completedAt: at(anchor, -16, 15) }, { ...seedCtx, quiet: true });
    insertRecord(db, "risk", { projectId: atlas, description: "Test cell availability lost if the booking lapses", owner: "Emma Clarke", probability: 4, impact: 4, mitigation: "Confirm the slot before the booking closes", dueDate: D(1), status: "Open" }, { ...seedCtx, quiet: true });

    // Orion — Prototype build
    const orion = project("orion", {
      reference: "ORN-002", name: "Orion", description: "Prototype build", customer: "Carrow Rail Systems", manager: "Priya Shah",
      engineeringLead: "Tom Becker", startDate: D(-90), plannedFinish: D(45), forecastFinish: D(45), approvedBudgetMinor: gbp(60000),
      completionPct: 55, status: "On track", lastUpdateAt: at(anchor, -7, 11),
    });
    milestone("orionFreeze", { projectId: orion, name: "Design freeze", owner: "Tom Becker", baselineDate: D(-45), forecastDate: D(-45), actualDate: D(-45), status: "Complete", sortOrder: 1 });
    milestone("orionParts", { projectId: orion, name: "Long-lead parts received", owner: "Priya Shah", baselineDate: D(-5), forecastDate: D(-5), status: "In progress", sortOrder: 2 });
    milestone("orionBuild", { projectId: orion, name: "Build complete", owner: "Tom Becker", baselineDate: D(12), forecastDate: D(12), status: "Planned", sortOrder: 3 });
    milestone("orionTest", { projectId: orion, name: "Functional test", owner: "Tom Becker", baselineDate: D(30), forecastDate: D(30), status: "Planned", sortOrder: 4 });
    const o1 = po(orion, "ORN-PO-2001", "Westfield Machining", "Machined parts", 28000, -80, "Chassis and brackets");
    const o2 = po(orion, "ORN-PO-2002", "Apex Electronics", "Electronics", 12000, -75, "Control electronics");
    po(orion, "ORN-PO-2003", "Fenwick Composites", "Composites", 8000, -30, "Body panels");
    invoice(orion, o1, "WM-88213", "Westfield Machining", 20000, -35);
    invoice(orion, o2, "AE-55102", "Apex Electronics", 12000, -50);
    forecast(orion, "Build labour", 9000, month(10));
    insertRecord(db, "action", { projectId: orion, reference: "ORN-A07", title: "Book functional test bay", owner: "Tom Becker", priority: "Medium", dueDate: D(5), status: "Open" }, { ...seedCtx, quiet: true });
    insertRecord(db, "action", { projectId: orion, reference: "ORN-A08", title: "Confirm wiring harness delivery", owner: "Priya Shah", priority: "High", dueDate: D(2), status: "In progress", milestoneId: ids.milestones.orionBuild }, { ...seedCtx, quiet: true });
    insertRecord(db, "risk", { projectId: orion, description: "Late wiring harness delivery", owner: "Priya Shah", probability: 2, impact: 3, mitigation: "Weekly supplier call", dueDate: D(10), status: "Open" }, { ...seedCtx, quiet: true });

    // Nova — Reliability trials
    const nova = project("nova", {
      reference: "NOV-003", name: "Nova", description: "Reliability trials", customer: "Halden Motors", manager: "James Patel",
      engineeringLead: "Sofia Marin", startDate: D(-75), plannedFinish: D(56), forecastFinish: D(56), approvedBudgetMinor: gbp(50000),
      completionPct: 35, status: "At risk", lastUpdateAt: at(anchor, -7, 14),
    });
    milestone("novaPlan", { projectId: nova, name: "Trial plan signed off", owner: "James Patel", baselineDate: D(-50), forecastDate: D(-50), actualDate: D(-49), status: "Complete", sortOrder: 1 });
    milestone("novaSignoff", { projectId: nova, name: "Test sign-off", owner: "Sofia Marin", baselineDate: D(-9), forecastDate: D(-2), status: "In progress", sortOrder: 2 });
    milestone("novaTrials", { projectId: nova, name: "Trials complete", owner: "Sofia Marin", baselineDate: D(35), forecastDate: D(35), status: "Planned", sortOrder: 3 });
    milestone("novaReport", { projectId: nova, name: "Reliability report", owner: "James Patel", baselineDate: D(56), forecastDate: D(56), status: "Planned", sortOrder: 4 });
    const n1 = po(nova, "NOV-PO-3001", "Kestrel Test Services", "Test facilities", 30000, -70, "Environmental chamber time");
    const n2 = po(nova, "NOV-PO-3002", "Brightline Instrumentation", "Instrumentation", 10000, -65, "Sensor arrays");
    invoice(nova, n1, "KTS-2207", "Kestrel Test Services", 22000, -20);
    invoice(nova, n2, "BLI-0933", "Brightline Instrumentation", 6000, -30);
    forecast(nova, "Additional trial weeks", 8000, month(20));
    ids.actions.novaSchedule = insertRecord(db, "action", { projectId: nova, reference: "NOV-A04", title: "Agree revised trial schedule with Kestrel", owner: "James Patel", priority: "High", dueDate: D(-2), status: "Open", milestoneId: ids.milestones.novaSignoff }, { ...seedCtx, quiet: true });
    ids.actions.novaSensor = insertRecord(db, "action", { projectId: nova, reference: "NOV-A05", title: "Replace failed sensor array", owner: "Sofia Marin", priority: "High", dueDate: D(1), status: "In progress", milestoneId: ids.milestones.novaSignoff }, { ...seedCtx, quiet: true });
    insertRecord(db, "risk", { projectId: nova, description: "Sensor failures recur during trials", owner: "Sofia Marin", probability: 3, impact: 4, mitigation: "Fit replacement array and add pre-trial checks", dueDate: D(5), status: "Open" }, { ...seedCtx, quiet: true });

    // Vertex — Supplier readiness
    const vertex = project("vertex", {
      reference: "VTX-004", name: "Vertex", description: "Supplier readiness", customer: "Northgate Aerospace", manager: "Laura Bennett",
      engineeringLead: "Chris Doyle", startDate: D(-60), plannedFinish: D(50), forecastFinish: D(50), approvedBudgetMinor: gbp(40000),
      completionPct: 50, status: "On track", lastUpdateAt: at(anchor, -7, 15),
    });
    milestone("vertexShortlist", { projectId: vertex, name: "Supplier shortlist agreed", owner: "Laura Bennett", baselineDate: D(-30), forecastDate: D(-30), actualDate: D(-31), status: "Complete", sortOrder: 1 });
    milestone("vertexReview", { projectId: vertex, name: "Supplier review", owner: "Chris Doyle", baselineDate: D(10), forecastDate: D(10), status: "Planned", sortOrder: 2 });
    milestone("vertexFai", { projectId: vertex, name: "First article inspection", owner: "Chris Doyle", baselineDate: D(40), forecastDate: D(40), status: "Planned", sortOrder: 3 });
    const v1 = po(vertex, "VTX-PO-4001", "Calder Quality Services", "Audits", 18000, -50, "Supplier audits");
    const v2 = po(vertex, "VTX-PO-4002", "Moorside Metrology", "Metrology", 12000, -40, "Gauge studies");
    invoice(vertex, v1, "CQS-1102", "Calder Quality Services", 9000, -20);
    invoice(vertex, v2, "MM-3307", "Moorside Metrology", 4800, -15);
    forecast(vertex, "Second-round audits", 5000, month(25));
    insertRecord(db, "action", { projectId: vertex, reference: "VTX-A03", title: "Send audit questionnaire to suppliers", owner: "Chris Doyle", priority: "Medium", dueDate: D(4), status: "Open" }, { ...seedCtx, quiet: true });

    // Decisions
    ids.decisions.atlasSlot = insertRecord(db, "decision", {
      projectId: atlas, title: "Approve Atlas test slot", owner: "Emma Clarke", requiredBy: nextWeekday(D(1), 5),
      context: "The supplier booking closes",
      background: "Kestrel Test Services is holding a test-cell slot for the Atlas durability phase.",
      options: "1. Retain the slot and pay the holding fee. 2. Release the slot and rebook later at the supplier's next availability.",
      recommendation: "Retain the slot", financialImpactMinor: gbp(3500), timingImpactDays: 21, status: "Open", milestoneId: ids.milestones.atlasReview,
    }, { ...seedCtx, quiet: true });
    setMeta(db, "kind", "demo");
    setMeta(db, "demo_anchor", anchor);
    setMeta(db, "last_refresh_source", "Demo dataset (fictional)");
    setMeta(db, "last_refresh_at", at(anchor, -7, 9, 5));
  });

  // Last week's approved report — gives the demo a reporting history to compare against.
  const lastWeekStart = startOfIsoWeek(addDays(anchor, -7));
  const prevId = createDraftReport(db, { periodStart: lastWeekStart, periodEnd: addDays(lastWeekStart, 6), projectIds: Object.values(ids.projects), title: weeklyTitle(lastWeekStart) }, "Alex Morgan");
  updateDraftReport(db, prevId, {
    commentary: {
      summary: "Four projects active. Nova's sign-off is behind baseline while a sensor array is replaced; other projects are on plan.",
      nextPeriod: "Confirm the Nova recovery plan and hold the Atlas design review date.",
      projectNotes: {},
    },
  });
  await approveReport(db, prevId, "Alex Morgan", addDays(anchor, -4), at(anchor, -4, 16, 30));

  // ---- Stage 2: this week's changes ----
  db.tx(() => {
    const c = (actor: string, day: number, hh: number, origin: WriteContext["origin"] = "seed"): WriteContext => ({ actor, origin, now: at(anchor, day, hh) });
    // Atlas: design review moved 14 days; recorded status At risk.
    updateRecord(db, "milestone", ids.milestones.atlasReview, { forecastDate: D(8) }, { ...c("Emma Clarke", -3, 11), reason: "Fixture rework after rig commissioning" });
    updateRecord(db, "project", ids.projects.atlas, { status: "At risk", completionPct: 45, forecastFinish: D(74), lastUpdateAt: at(anchor, -1, 16) }, c("Emma Clarke", -1, 16));
    updateRecord(db, "milestone", ids.milestones.atlasDurability, { forecastDate: D(54) }, c("Emma Clarke", -3, 11));
    updateRecord(db, "milestone", ids.milestones.atlasReport, { forecastDate: D(74) }, c("Emma Clarke", -3, 11));
    // Orion: parts received; steady progress.
    updateRecord(db, "milestone", ids.milestones.orionParts, { actualDate: D(-4), forecastDate: D(-4), status: "Complete" }, c("Priya Shah", -4, 10));
    updateRecord(db, "project", ids.projects.orion, { completionPct: 62, lastUpdateAt: at(anchor, -1, 10) }, c("Priya Shah", -1, 10));
    // Nova: sign-off slipped again, order extended, status Delayed.
    updateRecord(db, "milestone", ids.milestones.novaSignoff, { forecastDate: D(1) }, { ...c("James Patel", -2, 9), reason: "Sensor array failure" });
    updateRecord(db, "milestone", ids.milestones.novaTrials, { forecastDate: D(49) }, c("James Patel", -2, 9));
    updateRecord(db, "milestone", ids.milestones.novaReport, { forecastDate: D(70) }, c("James Patel", -2, 9));
    insertRecord(db, "purchase_order", { projectId: ids.projects.nova, poNumber: "NOV-PO-3003", supplier: "Kestrel Test Services", category: "Test facilities", valueMinor: gbp(4500), currency: "GBP", status: "Approved", orderDate: D(-2), description: "Chamber time extension" }, c("James Patel", -2, 12));
    updateRecord(db, "project", ids.projects.nova, { status: "Delayed", completionPct: 38, forecastFinish: D(70), lastUpdateAt: at(anchor, -2, 12) }, c("James Patel", -2, 12));
    ids.decisions.novaDelay = insertRecord(db, "decision", {
      projectId: ids.projects.nova, title: "Resolve Nova test delay", owner: "James Patel", requiredBy: D(-2),
      background: "Test sign-off has moved 10 days beyond baseline after a sensor array failure.",
      options: "1. Extend trials by two weeks (about £8,000). 2. Reduce the test matrix and keep the end date.",
      recommendation: "Extend trials by two weeks", financialImpactMinor: gbp(8000), timingImpactDays: 14, status: "Open", milestoneId: ids.milestones.novaSignoff,
    }, c("James Patel", -3, 15));
    // Vertex: an invoice arrived without an order reference.
    insertRecord(db, "actual", { projectId: ids.projects.vertex, poId: null, invoiceRef: "MM-3391", supplier: "Moorside Metrology", amountMinor: gbp(1200), currency: "GBP", invoiceDate: D(-1), description: "Additional gauge calibration" }, c("Laura Bennett", -1, 14));
    updateRecord(db, "project", ids.projects.vertex, { completionPct: 55, lastUpdateAt: at(anchor, -1, 15) }, c("Laura Bennett", -1, 15));
    // Orion and Vertex updates were recorded through the tracker this morning.
    setMeta(db, "last_refresh_source", "Demo dataset (fictional)");
    // Never record a refresh time later than the moment the workspace was actually created.
    const refreshedAt = new Date(Math.min(Date.now(), Date.parse(at(anchor, 0, 9, 15)))).toISOString();
    setMeta(db, "last_refresh_at", refreshedAt);
    logActivity(db, { actor: "Signal demo", entityType: "workspace", entityId: null, projectId: null, action: "seed", summary: "Demo workspace created with fictional data", at: refreshedAt });
  });
  return ids;
}
