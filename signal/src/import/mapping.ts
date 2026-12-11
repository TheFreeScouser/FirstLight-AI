// Column mapping: which spreadsheet column feeds which Signal field, with suggestions for
// common tracker headings, and typed parsing of each cell.

import { isIsoDate, parseFlexibleDate } from "../domain/dates";
import { parseMoney } from "../domain/money";
import {
  ACTION_STATUSES,
  CURRENCIES,
  MILESTONE_STATUSES,
  PO_STATUSES,
  PRIORITIES,
  PROJECT_STATUSES,
  REPORTING_FREQUENCIES,
} from "../domain/types";
import { cellText, type Cell } from "./workbook";

export type RecordType = "project" | "milestone" | "action" | "purchase_order" | "actual";

export const RECORD_TYPE_LABELS: Record<RecordType, string> = {
  project: "Projects",
  milestone: "Milestones",
  action: "Actions",
  purchase_order: "Purchase orders",
  actual: "Invoices and actual costs",
};

export type FieldType = "text" | "date" | "money" | "percent" | "enum" | "currency" | "day-timestamp";

export interface TargetField {
  key: string; // field on the Signal record ("projectRef" is special: resolves to projectId)
  label: string;
  type: FieldType;
  required?: boolean;
  options?: readonly string[];
  synonyms: string[];
}

const PROJECT_REF: TargetField = {
  key: "projectRef",
  label: "Project (reference or name)",
  type: "text",
  required: true,
  synonyms: ["project", "project ref", "project reference", "project id", "project code", "programme", "program", "job", "job number", "ref"],
};

export const TARGETS: Record<RecordType, TargetField[]> = {
  project: [
    { key: "reference", label: "Reference", type: "text", required: true, synonyms: ["ref", "reference", "project ref", "project id", "project code", "code", "job number", "job no", "id", "number"] },
    { key: "name", label: "Project name", type: "text", required: true, synonyms: ["programme", "program", "project", "project name", "name", "programme name", "title"] },
    { key: "description", label: "Description", type: "text", synonyms: ["description", "scope", "summary", "type", "workstream"] },
    { key: "customer", label: "Customer", type: "text", synonyms: ["customer", "client", "account", "end customer", "sponsor"] },
    { key: "manager", label: "Project manager", type: "text", synonyms: ["pm", "project manager", "manager", "programme manager", "owner", "lead", "project lead"] },
    { key: "engineeringLead", label: "Engineering lead", type: "text", synonyms: ["eng lead", "engineering lead", "technical lead", "chief engineer", "lead engineer"] },
    { key: "status", label: "Status", type: "enum", options: PROJECT_STATUSES, synonyms: ["status", "rag", "rag status", "health", "overall status"] },
    { key: "approvedBudgetMinor", label: "Approved budget", type: "money", synonyms: ["budget", "approved budget", "budget (£)", "budget gbp", "budget £", "total budget", "bac"] },
    { key: "currency", label: "Currency", type: "currency", synonyms: ["currency", "ccy"] },
    { key: "startDate", label: "Start date", type: "date", synonyms: ["start", "start date", "kick off", "kickoff"] },
    { key: "plannedFinish", label: "Planned finish", type: "date", synonyms: ["planned finish", "planned end", "baseline finish", "baseline end", "end date", "finish"] },
    { key: "forecastFinish", label: "Forecast finish", type: "date", synonyms: ["forecast finish", "forecast end", "forecast completion", "expected finish", "eac date"] },
    { key: "actualFinish", label: "Actual finish", type: "date", synonyms: ["actual finish", "actual end", "completed on"] },
    { key: "completionPct", label: "Completion %", type: "percent", synonyms: ["% complete", "percent complete", "complete", "progress", "completion", "% done"] },
    { key: "reportingFrequency", label: "Reporting frequency", type: "enum", options: REPORTING_FREQUENCIES, synonyms: ["reporting frequency", "frequency", "reporting"] },
    { key: "lastUpdateAt", label: "Last update", type: "day-timestamp", synonyms: ["last updated", "last update", "updated", "status date", "as at", "as of"] },
    { key: "notes", label: "Notes", type: "text", synonyms: ["notes", "comments", "commentary", "remarks"] },
  ],
  milestone: [
    PROJECT_REF,
    { key: "name", label: "Milestone", type: "text", required: true, synonyms: ["milestone", "milestone name", "gate", "deliverable", "activity", "task", "name"] },
    { key: "owner", label: "Owner", type: "text", synonyms: ["owner", "assigned to", "responsible", "lead", "who"] },
    { key: "baselineDate", label: "Baseline date", type: "date", synonyms: ["baseline", "baseline date", "planned", "planned date", "original date", "plan"] },
    { key: "forecastDate", label: "Forecast date", type: "date", synonyms: ["forecast", "forecast date", "expected", "current date", "revised date", "due", "due date"] },
    { key: "actualDate", label: "Actual date", type: "date", synonyms: ["actual", "actual date", "achieved", "completed", "date achieved"] },
    { key: "status", label: "Status", type: "enum", options: MILESTONE_STATUSES, synonyms: ["status", "state"] },
    { key: "notes", label: "Notes", type: "text", synonyms: ["notes", "comments"] },
  ],
  action: [
    PROJECT_REF,
    { key: "reference", label: "Action ID", type: "text", synonyms: ["action id", "id", "ref", "action ref", "action no", "number"] },
    { key: "title", label: "Action", type: "text", required: true, synonyms: ["action", "task", "description", "title", "item"] },
    { key: "owner", label: "Owner", type: "text", synonyms: ["assigned to", "owner", "responsible", "actionee", "who", "assignee"] },
    { key: "priority", label: "Priority", type: "enum", options: PRIORITIES, synonyms: ["priority", "importance", "urgency"] },
    { key: "dueDate", label: "Due date", type: "date", synonyms: ["required by", "due", "due date", "deadline", "target date", "by when", "date due"] },
    { key: "status", label: "Status", type: "enum", options: ACTION_STATUSES, synonyms: ["status", "state", "progress"] },
    { key: "evidence", label: "Evidence", type: "text", synonyms: ["evidence", "closure evidence", "link"] },
    { key: "comments", label: "Comments", type: "text", synonyms: ["comments", "notes", "update", "remarks"] },
  ],
  purchase_order: [
    PROJECT_REF,
    { key: "poNumber", label: "Order number", type: "text", required: true, synonyms: ["po number", "po", "po no", "order number", "purchase order", "order", "po ref"] },
    { key: "supplier", label: "Supplier", type: "text", synonyms: ["supplier", "vendor", "subcontractor"] },
    { key: "category", label: "Cost category", type: "text", synonyms: ["category", "cost category", "cost type", "type", "nominal"] },
    { key: "description", label: "Description", type: "text", synonyms: ["description", "details", "item"] },
    { key: "valueMinor", label: "Order value", type: "money", required: true, synonyms: ["value", "po value", "order value", "amount", "net value", "total", "committed"] },
    { key: "currency", label: "Currency", type: "currency", synonyms: ["currency", "ccy"] },
    { key: "status", label: "Order status", type: "enum", options: PO_STATUSES, synonyms: ["status", "approval status", "state"] },
    { key: "orderDate", label: "Order date", type: "date", synonyms: ["order date", "date", "raised", "po date", "date raised"] },
  ],
  actual: [
    PROJECT_REF,
    { key: "invoiceRef", label: "Invoice reference", type: "text", required: true, synonyms: ["invoice", "invoice ref", "invoice number", "invoice no", "reference", "inv"] },
    { key: "poNumber", label: "Order number", type: "text", synonyms: ["po number", "po", "po no", "order number", "purchase order", "po ref"] },
    { key: "supplier", label: "Supplier", type: "text", synonyms: ["supplier", "vendor"] },
    { key: "amountMinor", label: "Amount", type: "money", required: true, synonyms: ["amount", "value", "net", "net amount", "invoice value", "cost", "actual"] },
    { key: "currency", label: "Currency", type: "currency", synonyms: ["currency", "ccy"] },
    { key: "invoiceDate", label: "Invoice date", type: "date", synonyms: ["invoice date", "date", "posted", "posting date"] },
    { key: "description", label: "Description", type: "text", synonyms: ["description", "details", "narrative"] },
  ],
};

export type Mapping = Record<string, number | null>; // target key → column index

export function normaliseHeader(h: string): string {
  return h.toLowerCase().replace(/[_\s]+/g, " ").replace(/[.:]/g, "").trim();
}

/** Suggests a mapping from header text. Each column is used at most once; exact synonyms win. */
export function suggestMapping(type: RecordType, headers: string[]): Mapping {
  const targets = TARGETS[type];
  const norm = headers.map(normaliseHeader);
  const scored: { key: string; col: number; score: number }[] = [];
  targets.forEach((t, ti) => {
    norm.forEach((h, col) => {
      if (!h) return;
      let score = 0;
      const label = normaliseHeader(t.label);
      if (h === label) score = 100;
      const idx = t.synonyms.indexOf(h);
      if (idx >= 0) score = Math.max(score, 90 - idx);
      else if (t.synonyms.some((s) => s.length > 3 && h.includes(s))) score = Math.max(score, 40);
      if (score > 0) scored.push({ key: t.key, col, score: score - ti * 0.01 });
    });
  });
  scored.sort((a, b) => b.score - a.score);
  const mapping: Mapping = Object.fromEntries(targets.map((t) => [t.key, null]));
  const usedCols = new Set<number>();
  for (const s of scored) {
    if (mapping[s.key] !== null || usedCols.has(s.col)) continue;
    mapping[s.key] = s.col;
    usedCols.add(s.col);
  }
  return mapping;
}

export function headerSignature(headers: string[]): string {
  return headers.map(normaliseHeader).filter(Boolean).join("|");
}

/** Index of the most likely header row (0-based) in the first 20 rows. */
export function guessHeaderRow(rows: Cell[][], type: RecordType): number {
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const r = rows[i] ?? [];
    const texts = r.map(cellText);
    const nonEmpty = texts.filter(Boolean).length;
    if (nonEmpty < 2) continue;
    const m = suggestMapping(type, texts);
    const matched = Object.values(m).filter((v) => v !== null).length;
    const allText = r.filter((c) => c.kind !== "empty").every((c) => c.kind === "string");
    const score = matched * 10 + (allText ? 5 : 0) + nonEmpty * 0.1;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

export interface ParsedValue {
  value: string | number | null;
  error?: string;
  /** The value came from a formula's cached result. */
  cached?: boolean;
  /** The source had a formula with no saved result: value is unknown. */
  unknown?: boolean;
}

function matchEnum(raw: string, options: readonly string[]): string | null {
  const r = raw.trim().toLowerCase();
  const direct = options.find((o) => o.toLowerCase() === r);
  if (direct) return direct;
  const aliases: Record<string, string> = {
    green: "On track", g: "On track", "on-track": "On track", ok: "On track",
    amber: "At risk", a: "At risk", "at-risk": "At risk", yellow: "At risk",
    red: "Delayed", r: "Delayed", late: "Delayed", behind: "Delayed",
    "on-hold": "On hold", paused: "On hold", hold: "On hold",
    complete: "Completed", closed: "Completed", done: "Done", finished: "Completed",
    "in-progress": "In progress", wip: "In progress", started: "In progress", ongoing: "In progress",
    open: "Open", "not started": "Open", new: "Open", todo: "Open",
    cancelled: "Cancelled", canceled: "Cancelled",
    h: "High", high: "High", m: "Medium", med: "Medium", medium: "Medium", l: "Low", low: "Low",
    "1": "High", "2": "Medium", "3": "Low",
    approved: "Approved", raised: "Approved", issued: "Approved", draft: "Draft", pending: "Draft",
    planned: "Planned", "not due": "Planned", achieved: "Complete", met: "Complete",
  };
  const a = aliases[r];
  if (a && options.includes(a)) return a;
  if (a === "Completed" && options.includes("Complete")) return "Complete";
  if (a === "Done" && options.includes("Completed")) return "Completed";
  if (a === "Completed" && options.includes("Done")) return "Done";
  return null;
}

export function parseCell(field: TargetField, cell: Cell | undefined, override?: string): ParsedValue {
  if (override !== undefined) {
    return parseCell(field, override.trim() === "" ? { kind: "empty", value: null } : { kind: "string", value: override });
  }
  if (!cell || (cell.kind === "empty" && !cell.formula)) return { value: null };
  if (cell.cachedMissing) return { value: null, unknown: true, cached: true };
  const cached = cell.formula === true;
  if (cell.kind === "error") return { value: null, error: `${field.label}: the cell shows an error (${cell.value})`, cached };
  const text = cellText(cell).trim();
  switch (field.type) {
    case "text":
      return { value: text || null, cached };
    case "date":
    case "day-timestamp": {
      if (cell.kind === "date" && isIsoDate(String(cell.value))) return { value: String(cell.value), cached };
      const d = parseFlexibleDate(cell.kind === "number" ? cell.value : text, cell.kind === "number");
      if (!d) return { value: null, error: `${field.label}: "${text}" is not a date`, cached };
      return { value: d, cached };
    }
    case "money": {
      const m = parseMoney(cell.kind === "number" ? cell.value : text);
      if (m === null) return { value: null, error: `${field.label}: "${text}" is not an amount`, cached };
      return { value: m, cached };
    }
    case "percent": {
      let n: number | null = null;
      if (cell.kind === "number") n = (cell.value as number) <= 1 ? (cell.value as number) * 100 : (cell.value as number);
      else {
        const m = /^(-?\d+(?:\.\d+)?)\s*%?$/.exec(text);
        if (m) n = Number(m[1]);
      }
      if (n === null || n < 0 || n > 100) return { value: null, error: `${field.label}: "${text}" is not a percentage from 0 to 100`, cached };
      return { value: Math.round(n), cached };
    }
    case "currency": {
      const c = text.toUpperCase().replace("£", "GBP").replace("€", "EUR").replace("$", "USD");
      if (!(CURRENCIES as readonly string[]).includes(c)) return { value: null, error: `${field.label}: "${text}" is not GBP, EUR or USD`, cached };
      return { value: c, cached };
    }
    case "enum": {
      const v = matchEnum(text, field.options ?? []);
      if (!v) return { value: null, error: `${field.label}: "${text}" is not one of ${field.options?.join(", ")}`, cached };
      return { value: v, cached };
    }
  }
}
