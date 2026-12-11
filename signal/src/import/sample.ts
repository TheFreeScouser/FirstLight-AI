// Locally generated, entirely fictional sample tracker for the pilot demonstration. Its dates are
// relative to the demo workspace's anchor date so the story lines up with the demo data.
// It deliberately contains things a real tracker would: title rows above the header, different
// column names, a cached formula, an invalid date, a new project, changed values and an invoice
// that now quotes its order number.

import { addDays } from "../domain/dates";
import { SAMPLE_MARKER } from "./workbook";
import { toCsv, writeXlsx, type XCell } from "./xlsxWriter";

export const SAMPLE_XLSX_NAME = "Project tracker.xlsx";
export const SAMPLE_CSV_NAME = "Project tracker - actions.csv";

export function sampleWorkbook(anchor: string): Uint8Array {
  const D = (n: number) => ({ date: addDays(anchor, n) });
  const about: XCell[][] = [
    [{ bold: "Signal sample tracker" }],
    [`${SAMPLE_MARKER} — fictional data for demonstrating Signal. Do not import into a customer workspace.`],
  ];
  const projects: XCell[][] = [
    [{ bold: "Fernhill Engineering — programme tracker (fictional)" }],
    ["Weekly update"],
    [],
    ["Ref", "Programme", "Client", "PM", "Eng lead", "RAG status", "Budget (£)", "Start", "Planned finish", "Forecast finish", "% complete", "Last updated"].map((h) => ({ bold: h })),
    ["ATL-001", "Atlas", "Halden Motors", "Emma Clarke", "Daniel Hughes", "At risk", 70000, D(-120), D(60), D(74), { pct: 0.45 }, D(-1)],
    ["ORN-002", "Orion", "Carrow Rail Systems", "Priya Shah", "Tom Becker", "On track", 60000, D(-90), D(45), D(45), { pct: 0.65 }, D(0)],
    ["NOV-003", "Nova", "Halden Motors", "James Patel", "Sofia Marin", "Delayed", 50000, D(-75), D(56), D(70), { pct: 0.38 }, D(-2)],
    ["VTX-004", "Vertex", "Northgate Aerospace", "Laura Bennett", "Chris Doyle", "On track", { formula: "38000+2000", cached: 40000 }, D(-60), D(50), D(50), { pct: 0.55 }, D(0)],
    ["HLX-005", "Helix", "Carrow Rail Systems", "Priya Shah", "Tom Becker", "On track", 35000, D(-10), D(90), "TBC", { pct: 0.05 }, D(0)],
  ];
  const milestones: XCell[][] = [
    ["Project", "Milestone", "Owner", "Baseline", "Forecast", "Actual"].map((h) => ({ bold: h })),
    ["ATL-001", "Design review", "Emma Clarke", D(-6), D(8), null],
    ["ORN-002", "Build complete", "Tom Becker", D(12), D(15), null],
    ["ORN-002", "Functional test", "Tom Becker", D(30), D(30), null],
    ["NOV-003", "Test sign-off", "Sofia Marin", D(-9), D(1), null],
    ["VTX-004", "Supplier review", "Chris Doyle", D(10), D(10), null],
    ["HLX-005", "Rig design approved", "Tom Becker", D(20), D(20), null],
  ];
  const actions: XCell[][] = [
    ["Programme", "Action ID", "Action", "Assigned to", "Priority", "Required by", "Status"].map((h) => ({ bold: h })),
    ["ATL-001", "ATL-A12", "Confirm test slot with Kestrel", "Emma Clarke", "High", D(1), "Open"],
    ["ATL-001", "ATL-A13", "Issue updated test schedule", "Daniel Hughes", "Medium", D(3), "In progress"],
    ["NOV-003", "NOV-A05", "Replace failed sensor array", "Sofia Marin", "High", D(1), "In progress"],
    ["HLX-005", "HLX-A01", "Agree rig specification", "Tom Becker", "Medium", D(7), "Open"],
  ];
  const orders: XCell[][] = [
    ["Project", "PO number", "Supplier", "Category", "Description", "Value", "Status", "Order date"].map((h) => ({ bold: h })),
    ["ATL-001", "ATL-PO-1001", "Kestrel Test Services", "Test facilities", "Test cell hire", 36000, "Approved", D(-100)],
    ["ORN-002", "ORN-PO-2003", "Fenwick Composites", "Composites", "Body panels", 8000, "Approved", D(-30)],
    ["NOV-003", "NOV-PO-3003", "Kestrel Test Services", "Test facilities", "Chamber time extension", 4500, "Approved", D(-2)],
    ["HLX-005", "HLX-PO-5001", "Westfield Machining", "Machined parts", "Rig frame", 12000, "Approved", D(-3)],
  ];
  const invoices: XCell[][] = [
    ["Project", "Invoice", "PO number", "Supplier", "Amount", "Invoice date"].map((h) => ({ bold: h })),
    ["VTX-004", "MM-3391", "VTX-PO-4002", "Moorside Metrology", 1200, D(-1)],
    ["ORN-002", "FC-7720", "ORN-PO-2003", "Fenwick Composites", 3000, D(-1)],
  ];
  return writeXlsx([
    { name: "About this file", rows: about, widths: [90] },
    { name: "Projects", rows: projects, widths: [10, 14, 22, 16, 16, 12, 12, 12, 14, 15, 11, 13] },
    { name: "Milestones", rows: milestones, widths: [10, 24, 16, 12, 12, 12] },
    { name: "Actions", rows: actions, widths: [11, 10, 36, 16, 10, 12, 12] },
    { name: "Purchase orders", rows: orders, widths: [10, 14, 24, 16, 24, 10, 10, 12] },
    { name: "Invoices", rows: invoices, widths: [10, 10, 14, 22, 10, 12] },
  ]);
}

/** CSV export of the actions sheet, with different column names to exercise mapping. */
export function sampleCsv(anchor: string): string {
  const d = (n: number) => {
    const iso = addDays(anchor, n);
    return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  };
  return toCsv([
    [`${SAMPLE_MARKER} (fictional sample)`],
    ["Programme", "Action ID", "Task", "Assigned to", "Priority", "Required by", "Status"],
    ["ORN-002", "ORN-A07", "Book functional test bay", "Tom Becker", "Medium", d(5), "Done"],
    ["VTX-004", "VTX-A03", "Send audit questionnaire to suppliers", "Chris Doyle", "Medium", d(4), "In progress"],
    ["VTX-004", "VTX-A04", "Collect supplier capacity data", "Laura Bennett", "Low", d(9), "Open"],
  ]);
}
