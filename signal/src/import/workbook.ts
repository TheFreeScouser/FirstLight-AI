// Reads XLSX and CSV files into a plain grid of cells. Never executes macros, never evaluates
// formulas (cached results are labelled), never reads external-link parts, and rejects XML with
// DTDs/entities. The original bytes are only read, never modified.

import { excelSerialToIso } from "../domain/dates";
import { ACCEPTED_EXTENSIONS, ImportRejected, LIMITS } from "./limits";
import { ZipReader } from "./zip";

export type CellKind = "empty" | "string" | "number" | "boolean" | "date" | "error";

export interface Cell {
  kind: CellKind;
  /** string | number | boolean, or ISO date for kind "date"; null when empty or unknown. */
  value: string | number | boolean | null;
  /** The cell holds a formula; `value` is the workbook's last saved (cached) result. */
  formula?: boolean;
  /** A formula with no saved result: the value is unknown. */
  cachedMissing?: boolean;
}

export interface Sheet {
  name: string;
  hidden: boolean;
  rows: Cell[][]; // rows[0] is spreadsheet row 1
  columnCount: number;
}

export interface ParsedFile {
  fileName: string;
  format: "xlsx" | "csv";
  size: number;
  sha256: string;
  sheets: Sheet[];
  notes: string[];
  isSignalSample: boolean;
}

export const SAMPLE_MARKER = "SIGNAL-SAMPLE-DATA";

const EMPTY: Cell = { kind: "empty", value: null };

export function extensionOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
}

/** Checks the name and the file's actual structure before any parsing. */
export function sniff(fileName: string, bytes: Uint8Array): "xlsx" | "csv" {
  const ext = extensionOf(fileName);
  if ([".xlsm", ".xltm", ".xlam", ".xlsb", ".docm", ".pptm"].includes(ext)) {
    throw new ImportRejected("Macro-enabled and binary workbooks are not accepted. Save the file as .xlsx (Excel Workbook) and try again.", "macro-enabled");
  }
  if (ext === ".xls") throw new ImportRejected("Legacy .xls workbooks are not accepted. Save the file as .xlsx and try again.", "unsupported-format");
  if (!ACCEPTED_EXTENSIONS.includes(ext)) throw new ImportRejected("Only .xlsx and .csv files can be imported.", "unsupported-format");
  if (bytes.length > LIMITS.maxFileBytes) throw new ImportRejected(`The file is larger than ${LIMITS.maxFileBytes / 1024 / 1024} MB.`, "too-large");
  if (bytes.length === 0) throw new ImportRejected("The file is empty.", "corrupt");
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  const isOle = bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (isOle) throw new ImportRejected("This file is password-protected or in a legacy Office format. Save an unprotected .xlsx copy and try again.", "encrypted");
  if (ext === ".xlsx") {
    if (!isZip) throw new ImportRejected("The file is named .xlsx but is not an Excel workbook.", "unsupported-format");
    return "xlsx";
  }
  if (isZip) throw new ImportRejected("The file is named .csv but contains a compressed package.", "unsupported-format");
  const probe = bytes.subarray(0, Math.min(bytes.length, 65536));
  if (probe.includes(0)) throw new ImportRejected("The file is named .csv but contains binary data.", "unsupported-format");
  return "csv";
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function parseFile(fileName: string, bytes: Uint8Array): Promise<ParsedFile> {
  const format = sniff(fileName, bytes);
  const hash = await sha256(bytes);
  const deadline = Date.now() + LIMITS.maxParseMs;
  const { sheets, notes } = format === "xlsx" ? parseXlsx(bytes, deadline) : parseCsv(bytes, fileName, deadline);
  const isSignalSample = sheets.some((s) => s.rows.slice(0, 5).some((r) => r.some((c) => c.kind === "string" && String(c.value).includes(SAMPLE_MARKER))));
  return { fileName, format, size: bytes.length, sha256: hash, sheets, notes, isSignalSample };
}

// ---------- XML helpers (no DTDs, no entity expansion beyond the five predefined + numeric) ----------

function guardXml(xml: string): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ImportRejected("The workbook contains a document type declaration and was rejected.", "unsafe-content");
}

export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e === "amp") return "&";
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    const code = e.startsWith("#x") ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = decodeXml(m[2]);
  return out;
}

const P = "(?:[\\w]+:)?"; // optional namespace prefix

/** Concatenated text of <t> runs, ignoring phonetic (<rPh>) runs. */
function textRuns(xml: string): string {
  const cleaned = xml.replace(new RegExp(`<${P}rPh\\b[\\s\\S]*?</${P}rPh>`, "g"), "");
  let out = "";
  for (const m of cleaned.matchAll(new RegExp(`<${P}t(?:\\s[^>]*)?>([\\s\\S]*?)</${P}t>`, "g"))) out += decodeXml(m[1]);
  return out;
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

function isDateFormatCode(code: string): boolean {
  const stripped = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
  return /[dmyhs]/i.test(stripped) && !/^general$/i.test(stripped.trim());
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

function parseXlsx(bytes: Uint8Array, deadline: number): { sheets: Sheet[]; notes: string[] } {
  const zip = new ZipReader(bytes);
  const notes: string[] = [];
  const names = zip.names();
  if (names.some((n) => /vbaProject\.bin$/i.test(n))) {
    throw new ImportRejected("The workbook contains macros. Macro-enabled workbooks are not accepted; save a copy as .xlsx without macros.", "macro-enabled");
  }
  if (!zip.has("[Content_Types].xml")) throw new ImportRejected("The file is not a valid Excel workbook.", "corrupt");
  const ct = zip.readText("[Content_Types].xml");
  guardXml(ct);
  if (/macroEnabled|vbaProject/i.test(ct)) throw new ImportRejected("The workbook is macro-enabled and was not accepted.", "macro-enabled");
  const wbOverride = [...ct.matchAll(/<Override\b([^>]*)\/?>/g)].map((m) => attrs(m[1])).find((a) => /spreadsheetml\.(sheet|template)\.main\+xml/.test(a.ContentType ?? ""));
  const wbPath = wbOverride?.PartName ? wbOverride.PartName.replace(/^\//, "") : "xl/workbook.xml";
  if (!zip.has(wbPath)) throw new ImportRejected("The file is not a valid Excel workbook (no workbook part).", "corrupt");
  const externalLinks = names.filter((n) => /externalLinks\/externalLink\d*\.xml$/i.test(n)).length;
  if (externalLinks > 0) {
    notes.push(`This workbook links to ${externalLinks} external workbook${externalLinks === 1 ? "" : "s"}. Links were not followed; affected cells show their last saved values.`);
  }

  const wbXml = zip.readText(wbPath);
  guardXml(wbXml);
  const relsPath = resolvePath(wbPath, "_rels/" + wbPath.split("/").pop() + ".rels");
  const rels = new Map<string, { target: string; type: string; external: boolean }>();
  if (zip.has(relsPath)) {
    const relsXml = zip.readText(relsPath);
    guardXml(relsXml);
    for (const m of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      const a = attrs(m[1]);
      rels.set(a.Id, { target: a.Target, type: a.Type ?? "", external: a.TargetMode === "External" });
    }
  }

  // Shared strings
  const shared: string[] = [];
  const ssRel = [...rels.values()].find((r) => r.type.endsWith("/sharedStrings"));
  const ssPath = ssRel ? resolvePath(wbPath, ssRel.target) : "xl/sharedStrings.xml";
  if (zip.has(ssPath)) {
    const ss = zip.readText(ssPath);
    guardXml(ss);
    for (const m of ss.matchAll(new RegExp(`<${P}si>([\\s\\S]*?)</${P}si>|<${P}si/>`, "g"))) shared.push(m[1] ? textRuns(m[1]).slice(0, LIMITS.maxCellChars) : "");
  }

  // Styles: which cell formats are dates
  const dateStyles = new Set<number>();
  const stRel = [...rels.values()].find((r) => r.type.endsWith("/styles"));
  const stPath = stRel ? resolvePath(wbPath, stRel.target) : "xl/styles.xml";
  if (zip.has(stPath)) {
    const st = zip.readText(stPath);
    guardXml(st);
    const custom = new Map<number, string>();
    for (const m of st.matchAll(new RegExp(`<${P}numFmt\\b([^>]*)/?>`, "g"))) {
      const a = attrs(m[1]);
      custom.set(Number(a.numFmtId), a.formatCode ?? "");
    }
    const xfs = new RegExp(`<${P}cellXfs\\b[^>]*>([\\s\\S]*?)</${P}cellXfs>`).exec(st)?.[1] ?? "";
    let i = 0;
    for (const m of xfs.matchAll(new RegExp(`<${P}xf\\b([^>]*?)(?:/>|>)`, "g"))) {
      const id = Number(attrs(m[1]).numFmtId ?? 0);
      if (BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && isDateFormatCode(custom.get(id)!))) dateStyles.add(i);
      i++;
    }
  }

  const sheetDefs = [...wbXml.matchAll(new RegExp(`<${P}sheet\\b([^>]*)/?>`, "g"))].map((m) => attrs(m[1]));
  if (sheetDefs.length > LIMITS.maxSheets) throw new ImportRejected(`The workbook has more than ${LIMITS.maxSheets} sheets.`, "limit-exceeded");
  const sheets: Sheet[] = [];
  for (const def of sheetDefs) {
    const relId = Object.entries(def).find(([k]) => k.endsWith(":id"))?.[1] ?? "";
    const rel = rels.get(relId);
    if (!rel || rel.external || !rel.type.endsWith("/worksheet")) continue; // chartsheets, dialog sheets, external
    const path = resolvePath(wbPath, rel.target);
    if (!zip.has(path)) continue;
    const xml = zip.readText(path);
    guardXml(xml);
    sheets.push(parseSheetXml(def.name ?? "Sheet", def.state === "hidden" || def.state === "veryHidden", xml, shared, dateStyles, deadline));
  }
  if (sheets.length === 0) throw new ImportRejected("The workbook has no worksheets that Signal can read.", "corrupt");
  return { sheets, notes };
}

function parseSheetXml(name: string, hidden: boolean, xml: string, shared: string[], dateStyles: Set<number>, deadline: number): Sheet {
  const rows: Cell[][] = [];
  let columnCount = 0;
  let n = 0;
  const rowRe = new RegExp(`<${P}row\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${P}row>)`, "g");
  const cellRe = new RegExp(`<${P}c\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${P}c>)`, "g");
  const vRe = new RegExp(`<${P}v>([\\s\\S]*?)</${P}v>`);
  const fRe = new RegExp(`<${P}f\\b`);
  const isRe = new RegExp(`<${P}is>([\\s\\S]*?)</${P}is>`);
  let implicitRow = 0;
  for (const rm of xml.matchAll(rowRe)) {
    if (++n % 500 === 0 && Date.now() > deadline) throw new ImportRejected("The workbook took too long to read.", "timeout");
    const ra = attrs(rm[1]);
    const rowNum = ra.r ? Number(ra.r) : implicitRow + 1;
    implicitRow = rowNum;
    if (!Number.isInteger(rowNum) || rowNum < 1) continue;
    if (rowNum > LIMITS.maxRowsPerSheet) {
      if (rm[2] && /<(?:\w+:)?v>|<(?:\w+:)?is>/.test(rm[2])) {
        throw new ImportRejected(`Sheet "${name}" has more than ${LIMITS.maxRowsPerSheet.toLocaleString("en-GB")} rows.`, "limit-exceeded");
      }
      continue;
    }
    if (!rm[2]) continue;
    const row: Cell[] = [];
    let implicitCol = -1;
    for (const cm of rm[2].matchAll(cellRe)) {
      const ca = attrs(cm[1]);
      const ci = ca.r ? colIndex(ca.r) : implicitCol + 1;
      implicitCol = ci;
      if (ci >= LIMITS.maxColumns) continue;
      const body = cm[2] ?? "";
      const hasFormula = fRe.test(body);
      const vMatch = vRe.exec(body);
      const raw = vMatch ? decodeXml(vMatch[1]) : null;
      const t = ca.t ?? "n";
      let cell: Cell;
      if (t === "inlineStr") {
        const is = isRe.exec(body);
        const s = is ? textRuns(is[1]) : "";
        cell = s ? { kind: "string", value: s.slice(0, LIMITS.maxCellChars) } : EMPTY;
      } else if (raw === null) {
        cell = hasFormula ? { kind: "empty", value: null, formula: true, cachedMissing: true } : EMPTY;
      } else if (t === "s") {
        const s = shared[Number(raw)] ?? "";
        cell = s ? { kind: "string", value: s } : EMPTY;
      } else if (t === "str") {
        cell = { kind: "string", value: raw.slice(0, LIMITS.maxCellChars) };
      } else if (t === "b") {
        cell = { kind: "boolean", value: raw === "1" };
      } else if (t === "e") {
        cell = { kind: "error", value: raw };
      } else if (t === "d") {
        cell = { kind: "date", value: raw.slice(0, 10) };
      } else {
        const num = Number(raw);
        if (!Number.isFinite(num)) cell = { kind: "string", value: raw };
        else if (ca.s && dateStyles.has(Number(ca.s))) {
          const iso = excelSerialToIso(num);
          cell = iso ? { kind: "date", value: iso } : { kind: "number", value: num };
        } else cell = { kind: "number", value: num };
      }
      if (hasFormula) cell = { ...cell, formula: true };
      row[ci] = cell;
      if (cell.kind !== "empty" || cell.formula) columnCount = Math.max(columnCount, ci + 1);
    }
    for (let i = 0; i < row.length; i++) if (!row[i]) row[i] = EMPTY;
    rows[rowNum - 1] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  // Trim trailing empty rows.
  while (rows.length && rows[rows.length - 1].every((c) => c.kind === "empty" && !c.formula)) rows.pop();
  return { name, hidden, rows, columnCount };
}

// ---------- CSV ----------

function decodeText(bytes: Uint8Array): string {
  let b = bytes;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return new TextDecoder("windows-1252").decode(b);
  }
}

export function parseCsvText(text: string, deadline = Date.now() + LIMITS.maxParseMs): string[][] {
  const firstLines = text.split(/\r?\n/, 5).join("\n");
  const counts = [",", ";", "\t"].map((d) => ({ d, n: firstLines.split(d).length }));
  const delim = counts.sort((a, b) => b.n - a.n)[0].d;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const pushRow = () => {
    row.push(field);
    field = "";
    if (rows.length >= LIMITS.maxRowsPerSheet) throw new ImportRejected(`The file has more than ${LIMITS.maxRowsPerSheet.toLocaleString("en-GB")} rows.`, "limit-exceeded");
    if (row.length > LIMITS.maxColumns) row = row.slice(0, LIMITS.maxColumns);
    rows.push(row);
    row = [];
    if (rows.length % 1000 === 0 && Date.now() > deadline) throw new ImportRejected("The file took too long to read.", "timeout");
  };
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      i++;
    } else if (ch === delim) {
      row.push(field);
      field = "";
      i++;
    } else if (ch === "\r" || ch === "\n") {
      pushRow();
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
    } else {
      field += ch;
      i++;
    }
    if (field.length > LIMITS.maxCellChars) field = field.slice(0, LIMITS.maxCellChars);
  }
  if (field !== "" || row.length) pushRow();
  return rows;
}

function parseCsv(bytes: Uint8Array, fileName: string, deadline: number): { sheets: Sheet[]; notes: string[] } {
  const rows = parseCsvText(decodeText(bytes), deadline).map((r) =>
    r.map<Cell>((v) => (v.trim() === "" ? EMPTY : { kind: "string", value: v })),
  );
  while (rows.length && rows[rows.length - 1].every((c) => c.kind === "empty")) rows.pop();
  const columnCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const name = fileName.replace(/\.csv$/i, "");
  return { sheets: [{ name, hidden: false, rows, columnCount }], notes: ["CSV values are read as plain text. Text that looks like a formula is kept as text and never evaluated."] };
}

export function cellText(c: Cell | undefined): string {
  if (!c || c.value === null) return "";
  if (typeof c.value === "boolean") return c.value ? "TRUE" : "FALSE";
  return String(c.value);
}
