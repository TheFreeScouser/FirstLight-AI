// Weekly report PDF. `reportDocument` is a pure function of the snapshot, so an approved report
// always produces the same content no matter what has changed in the live workspace since.

import { fmtDate, fmtDayMonth, fmtLong, fmtShort, fmtTimestamp } from "../domain/dates";
import { fmtMoney, fmtTotals } from "../domain/money";
import { statusTone } from "../domain/status";
import type { ReportSnapshot, SnapshotItem } from "./snapshot";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type DocDefinition = Record<string, any>;

const C = {
  ink: "#111827",
  slate: "#64748B",
  line: "#E5E7EB",
  blue: "#2563EB",
  green: "#15803D",
  amber: "#B45309",
  red: "#B91C1C",
  soft: "#F8FAFC",
};

const toneColour = { green: C.green, amber: C.amber, red: C.red, neutral: C.slate, blue: C.blue };

function sectionTitle(text: string) {
  return { text, style: "h2", margin: [0, 18, 0, 6] };
}

function emptyLine(text: string) {
  return { text, color: C.slate, italics: true, margin: [0, 0, 0, 4] };
}

function itemsTable(items: SnapshotItem[], dateLabel: string, empty: string) {
  if (items.length === 0) return emptyLine(empty);
  return {
    table: {
      headerRows: 1,
      widths: [70, "*", 80, 62, "*"],
      body: [
        ["Project", "Item", "Owner", dateLabel, "Detail"].map((h) => ({ text: h, style: "th" })),
        ...items.map((i) => [i.project, i.title, i.owner ?? "Not recorded", i.date ? fmtShort(i.date) : "—", { text: i.detail, color: C.slate }]),
      ],
    },
    layout: tableLayout,
  };
}

const tableLayout = {
  hLineWidth: (i: number) => (i === 0 ? 0 : 0.5),
  vLineWidth: () => 0,
  hLineColor: () => C.line,
  paddingLeft: () => 4,
  paddingRight: () => 4,
  paddingTop: () => 4,
  paddingBottom: () => 4,
};

export function reportDocument(s: ReportSnapshot): DocDefinition {
  const approved = !!s.approvedAt;
  const money = (m: number | null, c: Parameters<typeof fmtMoney>[1]) => ({ text: fmtMoney(m, c), alignment: "right" });
  const content: any[] = [];

  content.push({
    columns: [
      { stack: [{ text: "Signal", style: "brand" }, { text: "by FirstLight AI", style: "brandSub" }], width: "*" },
      {
        stack: [
          { text: s.workspace.companyName || s.workspace.name, alignment: "right", color: C.slate },
          { text: approved ? `Approved ${fmtTimestamp(s.approvedAt)} by ${s.approvedBy}` : "DRAFT — not approved", alignment: "right", color: approved ? C.slate : C.red, bold: !approved },
        ],
        width: "auto",
      },
    ],
  });
  if (s.workspace.kind === "demo") {
    content.push({
      table: { widths: ["*"], body: [[{ text: "Demonstration workspace — all names and figures are fictional.", color: C.amber, fillColor: "#FFFBEB", margin: [6, 4, 6, 4] }]] },
      layout: "noBorders",
      margin: [0, 10, 0, 0],
    });
  }
  content.push({ text: s.title, style: "h1", margin: [0, 16, 0, 2] });
  content.push({ text: `Reporting period ${fmtLong(s.periodStart)} to ${fmtLong(s.periodEnd)}`, color: C.slate });
  content.push({
    text: s.isFirstPeriod
      ? "First reporting period — there is no earlier approved report to compare against."
      : `Compared with: ${s.previous!.title} (approved ${fmtTimestamp(s.previous!.approvedAt)})`,
    color: C.slate,
    margin: [0, 2, 0, 0],
  });
  content.push({
    text: `Source: ${s.source.lastRefreshSource ?? "No data source recorded"} · Last successful refresh: ${s.source.lastRefreshAt ? fmtTimestamp(s.source.lastRefreshAt) : "never"}`,
    color: C.slate,
    margin: [0, 2, 0, 0],
  });

  // Headline metrics
  const metric = (label: string, value: string) => ({ stack: [{ text: value, style: "metric" }, { text: label, color: C.slate }], width: "*" });
  content.push({
    columns: [
      metric("Active projects", String(s.portfolio.activeCount)),
      metric("Need attention", String(s.portfolio.attentionCount)),
      metric("Committed expenditure", fmtTotals(s.portfolio.committed)),
      metric("Forecast final cost", fmtTotals(s.portfolio.forecastFinalCost)),
    ],
    margin: [0, 16, 0, 0],
  });
  content.push({ text: `Approved budgets: ${fmtTotals(s.portfolio.budget)}`, color: C.slate, margin: [0, 4, 0, 0] });

  if (s.commentary.summary.trim()) {
    content.push(sectionTitle("Summary"));
    content.push({ text: s.commentary.summary });
  }

  // Programme health
  content.push(sectionTitle("Programme health"));
  content.push({
    table: {
      headerRows: 1,
      widths: ["*", 58, 40, "*", 62, 62],
      body: [
        ["Project", "Status", "Done", "Next milestone", "Committed", "Last update"].map((h) => ({ text: h, style: "th" })),
        ...s.projects.map((p) => [
          { stack: [{ text: p.name, bold: true }, { text: [p.reference, p.manager].filter(Boolean).join(" · "), color: C.slate, fontSize: 8 }] },
          { text: p.status, color: toneColour[statusTone(p.status)], bold: true },
          p.completionPct === null ? { text: "—", color: C.slate } : `${p.completionPct}%`,
          p.nextMilestone ? `${p.nextMilestone.name}, ${fmtShort(p.nextMilestone.date)}` : { text: "None scheduled", color: C.slate },
          money(p.committedMinor, p.currency),
          { text: p.lastUpdateAt ? fmtDate(p.lastUpdateAt.slice(0, 10)) + (p.stale ? " (stale)" : "") : "Not recorded", color: p.stale ? C.amber : C.ink },
        ]),
      ],
    },
    layout: tableLayout,
  });
  const attention = s.projects.filter((p) => p.attention.length);
  if (attention.length) {
    content.push({
      margin: [0, 6, 0, 0],
      stack: attention.map((p) => ({
        text: [
          { text: `${p.name} needs attention: `, bold: true },
          p.attention.map((a) => `${a.label} (${a.source === "detected" ? "detected by Signal" : "recorded status"})`).join("; "),
        ],
        color: C.slate,
        fontSize: 8.5,
      })),
    });
  }
  const notes = Object.entries(s.commentary.projectNotes).filter(([, v]) => v.trim());
  for (const [pid, note] of notes) {
    const p = s.projects.find((x) => x.id === pid);
    if (p) content.push({ text: [{ text: `${p.name}: `, bold: true }, note], margin: [0, 4, 0, 0] });
  }

  // Changes
  content.push(sectionTitle("Changes since the last report"));
  if (s.isFirstPeriod) content.push(emptyLine("First reporting period — changes will be shown from the next approved report."));
  else if (s.changes.length === 0) content.push(emptyLine("No changes to status, milestone dates or costs since the last approved report."));
  else content.push({ ul: s.changes.map((c) => ({ text: [{ text: `${c.project}: `, bold: true }, c.text] })) });

  content.push(sectionTitle("Upcoming milestones (next four weeks)"));
  content.push(itemsTable(s.upcomingMilestones, "Forecast", "No milestones are forecast in the next four weeks."));

  // Financial position
  content.push(sectionTitle("Financial position"));
  content.push({
    table: {
      headerRows: 1,
      widths: ["*", 52, 52, 52, 52, 52, 52, 52],
      body: [
        ["Project", "Budget", "Committed", "Actual", "Outstanding", "Uncommitted forecast", "Forecast final cost", "Variance"].map((h) => ({ text: h, style: "th", alignment: h === "Project" ? "left" : "right" })),
        ...s.projects.map((p) => [
          p.name,
          money(p.budgetMinor, p.currency),
          money(p.committedMinor, p.currency),
          money(p.actualMinor, p.currency),
          money(p.outstandingMinor, p.currency),
          money(p.uncommittedForecastMinor, p.currency),
          money(p.forecastFinalCostMinor, p.currency),
          {
            text: p.varianceMinor === null ? "Not recorded" : fmtMoney(p.varianceMinor, p.currency),
            alignment: "right",
            color: p.varianceMinor !== null && p.varianceMinor < 0 ? C.red : C.ink,
            bold: p.varianceMinor !== null && p.varianceMinor < 0,
          },
        ]),
      ],
    },
    layout: tableLayout,
    fontSize: 8.5,
  });
  content.push({
    text: "Committed = approved purchase orders (including invoiced amounts). Forecast final cost = actual + outstanding commitments + uncommitted forecast. Variance = budget − forecast final cost; negative means a forecast overspend. Currencies are never combined.",
    color: C.slate,
    fontSize: 7.5,
    margin: [0, 4, 0, 0],
  });

  content.push(sectionTitle("Risks"));
  content.push(itemsTable(s.risks, "Due", "No open risks scored 10 or above."));
  content.push(sectionTitle("Overdue actions"));
  content.push(itemsTable(s.overdueActions, "Due", "No overdue actions."));
  content.push(sectionTitle("Decisions required"));
  content.push(itemsTable(s.decisionsRequired, "Required by", "No open decisions."));

  if (s.findings.length) {
    content.push(sectionTitle("Signal findings"));
    content.push({
      ul: s.findings.map((f) => ({
        text: [{ text: `${f.title}. `, bold: true }, f.text, f.owner ? { text: ` Owner: ${f.owner}.`, color: C.slate } : ""],
        margin: [0, 0, 0, 3],
      })),
    });
  }

  content.push(sectionTitle("Priorities for the next period"));
  if (s.commentary.nextPeriod.trim()) content.push({ text: s.commentary.nextPeriod, margin: [0, 0, 0, 6] });
  content.push(itemsTable(s.priorities, "Date", "No decisions, milestones or actions fall due in the next seven days."));

  content.push(sectionTitle("Data quality"));
  const dq: string[] = [];
  dq.push(`${s.dataQuality.openWarnings} outstanding data-quality warning${s.dataQuality.openWarnings === 1 ? "" : "s"} at the time of ${approved ? "approval" : "preview"}.`);
  if (s.dataQuality.staleProjects.length) dq.push(`Stale updates: ${s.dataQuality.staleProjects.join(", ")}.`);
  for (const m of s.dataQuality.missingInputs) dq.push(m + ".");
  content.push({ ul: dq, color: C.slate });

  return {
    pageSize: "A4",
    pageMargins: [40, 40, 40, 50],
    info: { title: s.title, author: "Signal by FirstLight AI", subject: `Weekly report ${s.periodStart} to ${s.periodEnd}`, creator: "Signal by FirstLight AI", producer: "Signal" },
    defaultStyle: { font: "Inter", fontSize: 9.5, color: C.ink, lineHeight: 1.2 },
    styles: {
      brand: { fontSize: 16, bold: true },
      brandSub: { fontSize: 8, color: C.slate },
      h1: { fontSize: 18, bold: true },
      h2: { fontSize: 12, bold: true },
      th: { bold: true, color: C.slate, fontSize: 8 },
      metric: { fontSize: 16, bold: true },
    },
    footer: (page: number, pages: number) => ({
      columns: [
        { text: `Signal by FirstLight AI · Report ${s.sequence} · ${fmtDayMonth(s.periodStart)}–${fmtDate(s.periodEnd)}${approved ? " · approved snapshot" : " · draft"}`, color: C.slate, fontSize: 7.5 },
        { text: `Page ${page} of ${pages}`, alignment: "right", color: C.slate, fontSize: 7.5 },
      ],
      margin: [40, 16, 40, 0],
    }),
    content,
  };
}

/** Sentinel file names used for the bundled Inter font in pdfmake's virtual file system. */
export const PDF_FONT_FILES = {
  normal: "Inter-Regular.woff",
  bold: "Inter-SemiBold.woff",
  italics: "Inter-Italic.woff",
  bolditalics: "Inter-SemiBoldItalic.woff",
};
