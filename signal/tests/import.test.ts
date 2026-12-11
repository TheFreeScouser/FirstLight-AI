import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { ANCHOR, demoDb, USER } from "./helpers";
import { parseFile, sniff } from "../src/import/workbook";
import { sampleCsv, sampleWorkbook, SAMPLE_XLSX_NAME } from "../src/import/sample";
import { guessHeaderRow, suggestMapping, TARGETS, type RecordType } from "../src/import/mapping";
import { buildPlan, canConfirm, defaultMatchKey, type ImportSettings } from "../src/import/plan";
import { applyTemplate, confirmImport, listImports, rollbackImport, saveTemplate, listTemplates } from "../src/import/apply";
import { ImportRejected } from "../src/import/limits";
import { cellText } from "../src/import/workbook";
import { getRecord, listActions, listProjects, updateRecord, getProvenance } from "../src/db/repo";
import { Db } from "../src/db/db";
import { computeOverview } from "../src/db/portfolio";
import { writeXlsx, toCsv, neutraliseFormula } from "../src/import/xlsxWriter";
import type { Project } from "../src/domain/types";

async function sample() {
  return parseFile(SAMPLE_XLSX_NAME, sampleWorkbook(ANCHOR));
}

function settingsFor(file: Awaited<ReturnType<typeof sample>>, sheetName: string, type: RecordType): ImportSettings {
  const sheetIndex = file.sheets.findIndex((s) => s.name === sheetName);
  const rows = file.sheets[sheetIndex].rows;
  const headerRow = guessHeaderRow(rows, type);
  const mapping = suggestMapping(type, (rows[headerRow] ?? []).map(cellText));
  return { recordType: type, sheetIndex, headerRow, mapping, matchKey: defaultMatchKey(type, mapping), overrides: {}, excluded: [], resolutions: {} };
}

describe("file checks", () => {
  it("accepts xlsx and csv by structure, not just extension", () => {
    expect(sniff("a.xlsx", sampleWorkbook(ANCHOR))).toBe("xlsx");
    expect(sniff("a.csv", strToU8("a,b\n1,2"))).toBe("csv");
  });
  it("rejects macro-enabled, legacy, renamed and oversized files", () => {
    expect(() => sniff("a.xlsm", sampleWorkbook(ANCHOR))).toThrow(/Macro-enabled/);
    expect(() => sniff("a.xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toThrow(/Legacy/);
    expect(() => sniff("a.xlsx", strToU8("not a zip"))).toThrow(/not an Excel workbook/);
    expect(() => sniff("a.csv", sampleWorkbook(ANCHOR))).toThrow(/compressed package/);
    expect(() => sniff("a.exe", strToU8("MZ"))).toThrow(/Only .xlsx and .csv/);
    expect(() => sniff("a.xlsx", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toThrow(/password-protected/);
    expect(() => sniff("a.csv", new Uint8Array(21 * 1024 * 1024).fill(65))).toThrow(/larger than/);
  });
  it("rejects a workbook containing a VBA project even when named .xlsx", async () => {
    const base = sampleWorkbook(ANCHOR);
    const { unzipSync } = await import("fflate");
    const files = unzipSync(base);
    files["xl/vbaProject.bin"] = new Uint8Array([1, 2, 3]);
    await expect(parseFile("evil.xlsx", zipSync(files))).rejects.toThrow(/macros/);
  });
  it("rejects XML with a DTD (entity expansion attack)", async () => {
    const { unzipSync } = await import("fflate");
    const files = unzipSync(sampleWorkbook(ANCHOR));
    files["xl/worksheets/sheet2.xml"] = strToU8('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><worksheet><sheetData/></worksheet>');
    await expect(parseFile("bomb.xlsx", zipSync(files))).rejects.toBeInstanceOf(ImportRejected);
  });
  it("rejects a zip bomb before expanding it", async () => {
    const big = new Uint8Array(80 * 1024 * 1024); // 80 MB of zeros compresses to ~80 KB
    const bomb = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "xl/workbook.xml": big }, { level: 9 });
    await expect(parseFile("bomb.xlsx", bomb)).rejects.toThrow(/larger than Signal accepts|compression ratio|expands/);
  });
  it("labels cached formula values and never evaluates formulas", async () => {
    const f = await sample();
    const projects = f.sheets.find((s) => s.name === "Projects")!;
    const vertexRow = projects.rows.find((r) => cellText(r[0]) === "VTX-004")!;
    expect(vertexRow[6]).toMatchObject({ kind: "number", value: 40000, formula: true });
  });
  it("keeps a formula without a cached value unknown", async () => {
    const wb = writeXlsx([{ name: "P", rows: [["Ref", "Programme", "Budget"], ["X-1", "X", { formula: "A1*2", cached: null }]] }]);
    const f = await parseFile("f.xlsx", wb);
    expect(f.sheets[0].rows[1][2]).toMatchObject({ value: null, formula: true, cachedMissing: true });
  });
  it("does not modify the source bytes", async () => {
    const bytes = sampleWorkbook(ANCHOR);
    const copy = bytes.slice();
    await parseFile(SAMPLE_XLSX_NAME, bytes);
    expect(bytes).toEqual(copy);
  });
  it("reports external links without following them", async () => {
    const { unzipSync } = await import("fflate");
    const files = unzipSync(sampleWorkbook(ANCHOR));
    files["xl/externalLinks/externalLink1.xml"] = strToU8('<externalLink><externalBook r:id="rId1"/></externalLink>');
    const f = await parseFile("links.xlsx", zipSync(files));
    expect(f.notes.join(" ")).toMatch(/not followed/);
  });
});

describe("mapping suggestions", () => {
  it("maps common tracker headings", () => {
    const m = suggestMapping("project", ["Ref", "Programme", "Client", "PM", "RAG status", "Budget (£)", "% complete"]);
    expect(m).toMatchObject({ reference: 0, name: 1, customer: 2, manager: 3, status: 4, approvedBudgetMinor: 5, completionPct: 6 });
    const a = suggestMapping("action", ["Programme", "Task", "Assigned to", "Required by"]);
    expect(a).toMatchObject({ projectRef: 0, title: 1, owner: 2, dueDate: 3 });
  });
  it("finds a header row below title rows", async () => {
    const f = await sample();
    const rows = f.sheets.find((s) => s.name === "Projects")!.rows;
    expect(guessHeaderRow(rows, "project")).toBe(3);
  });
});

describe("import preview and confirmation", () => {
  it("classifies new, changed, unchanged and invalid rows", async () => {
    const { db } = await demoDb();
    const f = await sample();
    const s = settingsFor(f, "Projects", "project");
    const plan = buildPlan(db, f, s, "demo");
    const byRef = Object.fromEntries(plan.rows.map((r) => [r.display.reference, r]));
    expect(byRef["ATL-001"].status).toBe("unchanged");
    expect(byRef["ORN-002"].status).toBe("changed");
    expect(byRef["ORN-002"].diffs.map((d) => d.field)).toContain("completionPct");
    expect(byRef["HLX-005"].status).toBe("invalid");
    expect(byRef["HLX-005"].errors.join()).toMatch(/TBC/);
    expect(byRef["VTX-004"].cachedFields).toContain("approvedBudgetMinor");
    expect(canConfirm(plan).ok).toBe(false);
  });

  it("imports after correcting a row, flags cached values, and repeat import creates no duplicates", async () => {
    const { db } = await demoDb();
    const f = await sample();
    const s = settingsFor(f, "Projects", "project");
    const helix = buildPlan(db, f, s, "demo").rows.find((r) => r.display.reference === "HLX-005")!;
    s.overrides[helix.rowIndex] = { forecastFinish: "2027-03-10" };
    const before = listProjects(db).length;
    const sum = confirmImport(db, f, s, "Tester", "demo");
    expect(sum.created).toBe(1);
    expect(sum.updated).toBeGreaterThanOrEqual(1);
    expect(listProjects(db).length).toBe(before + 1);
    // cached formula → data-quality finding pending review
    const o = computeOverview(db, ANCHOR);
    expect(o.openFindings.some((x) => x.rule === "imported-value-review")).toBe(true);
    // Repeat the same import: nothing new, nothing changed.
    const again = buildPlan(db, f, s, "demo");
    expect(again.counts.new).toBe(0);
    expect(again.counts.changed).toBe(0);
    confirmImport(db, f, s, "Tester", "demo");
    expect(listProjects(db).length).toBe(before + 1);
    // Provenance records the source sheet and row.
    const orion = listProjects(db).find((p) => p.reference === "ORN-002")!;
    const prov = getProvenance(db, "project", orion.id).find((p) => p.field === "completionPct")!;
    expect(prov).toMatchObject({ origin: "import", sourceFile: SAMPLE_XLSX_NAME, sourceSheet: "Projects", sourceRow: 6 });
  });

  it("never treats a missing row as a deletion and a blank cell never erases a value", async () => {
    const { db } = await demoDb();
    const wb = writeXlsx([{ name: "P", rows: [["Ref", "Programme", "PM"], ["ATL-001", "Atlas", ""]] }]);
    const f = await parseFile("partial.xlsx", wb);
    const s = settingsFor(f, "P", "project");
    confirmImport(db, f, s, "Tester", "demo");
    expect(listProjects(db).length).toBe(4);
    expect(listProjects(db).find((p) => p.reference === "ATL-001")!.manager).toBe("Emma Clarke");
  });

  it("requires an explicit choice when a manual edit conflicts with the file", async () => {
    const { db, ids } = await demoDb();
    updateRecord(db, "action", ids.actions.atlasSlot, { status: "Done" }, USER);
    const f = await sample();
    const s = settingsFor(f, "Actions", "action");
    let plan = buildPlan(db, f, s, "demo");
    const row = plan.rows.find((r) => r.display.reference === "ATL-A12")!;
    expect(row.status).toBe("conflict");
    expect(row.diffs.find((d) => d.field === "status")).toMatchObject({ manualEdit: true, current: "Done", incoming: "Open" });
    // The Helix action refers to a project not imported yet: invalid until excluded.
    s.excluded = plan.rows.filter((r) => r.status === "invalid").map((r) => r.rowIndex);
    expect(s.excluded.length).toBe(1);
    expect(() => confirmImport(db, f, s, "Tester", "demo")).toThrow(/Resolve or exclude/);
    s.resolutions[row.rowIndex] = { status: "signal" };
    plan = buildPlan(db, f, s, "demo");
    expect(plan.rows.find((r) => r.rowIndex === row.rowIndex)!.status).not.toBe("conflict");
    confirmImport(db, f, s, "Tester", "demo");
    expect(getRecord<{ status: string }>(db, "action", ids.actions.atlasSlot)!.status).toBe("Done");
  });

  it("never guesses between ambiguous matches", async () => {
    const { db } = await demoDb();
    // Two projects with the same name: matching by name must be a conflict.
    db.tx(() => db.run("UPDATE projects SET name = 'Atlas' WHERE reference = 'ORN-002'"));
    const wb = writeXlsx([{ name: "P", rows: [["Programme", "Ref", "RAG"], ["Atlas", "ZZZ-1", "Delayed"]] }]);
    const f = await parseFile("amb.xlsx", wb);
    const s = settingsFor(f, "P", "project");
    s.matchKey = "name";
    const plan = buildPlan(db, f, s, "demo");
    expect(plan.rows[0].status).toBe("conflict");
    expect(plan.rows[0].conflicts[0]).toMatch(/will not guess/);
  });

  it("flags duplicate keys inside the file", async () => {
    const { db } = await demoDb();
    const wb = writeXlsx([{ name: "P", rows: [["Ref", "Programme"], ["NEW-1", "One"], ["new-1", "One again"]] }]);
    const f = await parseFile("dup.xlsx", wb);
    const s = settingsFor(f, "P", "project");
    const plan = buildPlan(db, f, s, "demo");
    expect(plan.counts.conflict).toBe(2);
    s.excluded = [plan.rows[1].rowIndex];
    expect(buildPlan(db, f, s, "demo").counts).toMatchObject({ new: 1, excluded: 1, conflict: 0 });
  });

  it("is transactional: a failure leaves the workspace unchanged", async () => {
    const { db } = await demoDb();
    const f = await sample();
    const s = settingsFor(f, "Projects", "project");
    const helix = buildPlan(db, f, s, "demo").rows.find((r) => r.display.reference === "HLX-005")!;
    s.overrides[helix.rowIndex] = { forecastFinish: "2027-03-10" };
    const before = db.export();
    // Force a failure part-way through by breaking the imports table.
    db.tx(() => db.run("CREATE TRIGGER fail_import BEFORE INSERT ON imports BEGIN SELECT RAISE(ABORT, 'disk full'); END"));
    expect(() => confirmImport(db, f, s, "Tester", "demo")).toThrow(/disk full/);
    db.tx(() => db.run("DROP TRIGGER fail_import"));
    const after = await Db.open(db.export());
    const orig = await Db.open(before);
    expect(after.all("SELECT * FROM projects ORDER BY id")).toEqual(orig.all("SELECT * FROM projects ORDER BY id"));
    expect(after.all("SELECT count(*) n FROM imports")).toEqual([{ n: 0 }]);
  });

  it("blocks the sample tracker in a customer workspace", async () => {
    const { db } = await demoDb();
    const f = await sample();
    expect(f.isSignalSample).toBe(true);
    const plan = buildPlan(db, f, settingsFor(f, "Projects", "project"), "customer");
    expect(plan.blockers.length).toBe(1);
    expect(canConfirm(plan).ok).toBe(false);
  });

  it("imports child records, matches invoices to orders and clears the reconciliation warning", async () => {
    const { db } = await demoDb();
    const f = await sample();
    const before = computeOverview(db, ANCHOR).openFindings.filter((x) => x.rule === "finance-unmatched-actual").length;
    expect(before).toBe(1);
    confirmImport(db, f, settingsFor(f, "Invoices", "actual"), "Tester", "demo");
    const after = computeOverview(db, ANCHOR);
    expect(after.openFindings.filter((x) => x.rule === "finance-unmatched-actual").length).toBe(0);
  });

  it("imports the CSV sample with Programme / Required by / Assigned to headings", async () => {
    const { db } = await demoDb();
    const f = await parseFile("actions.csv", strToU8(sampleCsv(ANCHOR)));
    const s = settingsFor(f, f.sheets[0].name, "action");
    expect(s.headerRow).toBe(1);
    const plan = buildPlan(db, f, s, "demo");
    expect(plan.counts).toMatchObject({ new: 1, changed: 2 });
    confirmImport(db, f, s, "Tester", "demo");
    expect(listActions(db).some((a) => a.reference === "VTX-A04" && a.owner === "Laura Bennett")).toBe(true);
  });

  it("rolls back an import without reversing later user edits", async () => {
    const { db } = await demoDb();
    const f = await sample();
    const s = settingsFor(f, "Projects", "project");
    const helix = buildPlan(db, f, s, "demo").rows.find((r) => r.display.reference === "HLX-005")!;
    s.overrides[helix.rowIndex] = { forecastFinish: "2027-03-10" };
    const sum = confirmImport(db, f, s, "Tester", "demo");
    const orion = listProjects(db).find((p) => p.reference === "ORN-002")!;
    expect(orion.completionPct).toBe(65);
    const atlas = listProjects(db).find((p) => p.reference === "ATL-001")!;
    // A later manual edit to a field the import also wrote must survive rollback.
    updateRecord(db, "project", orion.id, { completionPct: 70 }, USER);
    const r = rollbackImport(db, sum.importId, "Tester");
    expect(getRecord<Project>(db, "project", orion.id)!.completionPct).toBe(70);
    expect(r.keptLaterEdits.length).toBeGreaterThan(0);
    expect(listProjects(db).some((p) => p.reference === "HLX-005")).toBe(false);
    expect(getRecord<Project>(db, "project", atlas.id)).toBeTruthy();
    expect(listImports(db)[0].status).toBe("rolled_back");
    expect(() => rollbackImport(db, sum.importId, "Tester")).toThrow(/already/);
  });

  it("saves and reapplies a mapping template", async () => {
    const { db } = await demoDb();
    const f = await sample();
    const s = settingsFor(f, "Actions", "action");
    const headers = f.sheets[s.sheetIndex].rows[s.headerRow].map(cellText);
    saveTemplate(db, "Weekly tracker actions", "action", headers, s.mapping, s.matchKey);
    const t = listTemplates(db, "action")[0];
    expect(applyTemplate(t, headers)).toEqual(s.mapping);
    expect(applyTemplate(t, ["Something else"])).toBeNull();
  });

  it("covers every target field with a label", () => {
    for (const fields of Object.values(TARGETS)) for (const f of fields) expect(f.label.length).toBeGreaterThan(0);
  });
});

describe("spreadsheet export safety", () => {
  it("neutralises formula-like text but keeps numbers", () => {
    expect(neutraliseFormula("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")");
    expect(neutraliseFormula("+44 1234")).toBe("'+44 1234");
    expect(neutraliseFormula("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(neutraliseFormula("-1200")).toBe("-1200");
    expect(neutraliseFormula("-1200.50")).toBe("-1200.50");
    expect(neutraliseFormula("Atlas")).toBe("Atlas");
    expect(toCsv([["=1+1", 5, "a,b"]])).toBe("'=1+1,5,\"a,b\"");
  });
  it("writes user text as inline strings, never formulas", async () => {
    const wb = writeXlsx([{ name: "S", rows: [["=cmd|' /C calc'!A0", 12.5]] }]);
    const f = await parseFile("x.xlsx", wb);
    expect(f.sheets[0].rows[0][0]).toMatchObject({ kind: "string", value: "=cmd|' /C calc'!A0" });
    expect(f.sheets[0].rows[0][0].formula).toBeUndefined();
    expect(f.sheets[0].rows[0][1]).toMatchObject({ kind: "number", value: 12.5 });
  });
});

describe("last update dates", () => {
  it("an older spreadsheet never moves a project's last update backwards", async () => {
    const { db } = await demoDb();
    const nova = db.get<{ id: string }>("SELECT id FROM projects WHERE reference = 'NOV-003'")!;
    updateRecord(db, "project", nova.id, { lastUpdateAt: `${ANCHOR}T12:00:00.000Z` }, USER);
    const file = await parseFile("Project tracker.xlsx", sampleWorkbook(ANCHOR));
    const sheetIndex = file.sheets.findIndex((sh) => sh.name === "Projects");
    const headerRow = guessHeaderRow(file.sheets[sheetIndex].rows, "project");
    const headers = file.sheets[sheetIndex].rows[headerRow].map(cellText);
    const mapping = suggestMapping("project", headers);
    const plan = buildPlan(db, file, { recordType: "project", sheetIndex, headerRow, mapping, matchKey: "reference", overrides: {}, excluded: [], resolutions: {} }, "demo");
    const row = plan.rows.find((r) => r.targetId === nova.id)!;
    expect(row.diffs.find((d) => d.field === "lastUpdateAt")).toBeUndefined();
  });
});
