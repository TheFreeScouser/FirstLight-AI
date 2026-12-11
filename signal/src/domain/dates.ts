// Calendar-date helpers. All arithmetic is done on UTC midnight so that daylight-saving
// transitions can never shift a date. "Today" is the user's local calendar date.

import type { IsoDate } from "./types";

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string") return false;
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function toUtc(date: IsoDate): Date {
  const m = ISO_RE.exec(date);
  if (!m) throw new Error(`Invalid date: ${date}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

export function fromUtc(d: Date): IsoDate {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function localToday(now: Date = new Date()): IsoDate {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtc(d);
}

/** Calendar days from `a` to `b` (positive when b is later). */
export function diffDays(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

/** ISO weekday: Monday = 1 … Sunday = 7. */
export function isoWeekday(date: IsoDate): number {
  const wd = toUtc(date).getUTCDay();
  return wd === 0 ? 7 : wd;
}

export function startOfIsoWeek(date: IsoDate): IsoDate {
  return addDays(date, 1 - isoWeekday(date));
}

/** ISO-8601 week number and week-year. */
export function isoWeek(date: IsoDate): { year: number; week: number } {
  const d = toUtc(date);
  const thursday = new Date(d);
  thursday.setUTCDate(d.getUTCDate() + 4 - isoWeekday(date));
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return { year: thursday.getUTCFullYear(), week };
}

/** Next occurrence of an ISO weekday on or after `date`. */
export function nextWeekday(date: IsoDate, weekday: number): IsoDate {
  const delta = (weekday - isoWeekday(date) + 7) % 7;
  return addDays(date, delta);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "18 Dec" */
export function fmtShort(date: IsoDate | null | undefined): string {
  if (!date || !isIsoDate(date)) return "—";
  const d = toUtc(date);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "18 Dec 2026" */
export function fmtDate(date: IsoDate | null | undefined): string {
  if (!date || !isIsoDate(date)) return "—";
  const d = toUtc(date);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "18 March" — used in plain-English findings. */
export function fmtDayMonth(date: IsoDate): string {
  const d = toUtc(date);
  return `${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]}`;
}

/** "Thursday 10 December 2026" */
export function fmtLong(date: IsoDate): string {
  const d = toUtc(date);
  return `${DAYS_LONG[isoWeekday(date) - 1]} ${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function weekdayName(date: IsoDate): string {
  return DAYS_LONG[isoWeekday(date) - 1];
}

/** UK local date-time for timestamps, e.g. "11 Dec 2026, 09:15". */
export function fmtTimestamp(ts: string | null | undefined): string {
  if (!ts) return "—";
  if (isIsoDate(ts)) return fmtDate(ts);
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  const day = localToday(d);
  return `${fmtDate(day)}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** "today, 09:15" / "yesterday, 16:02" / "3 days ago" relative to `today`. */
export function fmtRelativeTimestamp(ts: string | null | undefined, today: IsoDate): string {
  if (!ts) return "never";
  if (isIsoDate(ts)) {
    // A date without a time (e.g. "Last updated" from a spreadsheet).
    const ago = diffDays(ts, today);
    if (ago === 0) return "today";
    if (ago === 1) return "yesterday";
    if (ago > 1 && ago < 14) return `${ago} days ago`;
    return fmtDate(ts);
  }
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "unknown";
  const day = localToday(d);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const ago = diffDays(day, today);
  if (ago === 0) return `today, ${hm}`;
  if (ago === 1) return `yesterday, ${hm}`;
  if (ago > 1 && ago < 14) return `${ago} days ago`;
  return fmtDate(day);
}

/** Describes a due date relative to today: "2 days overdue", "due today", "due Friday", "due 18 Dec". */
export function describeDue(due: IsoDate | null, today: IsoDate): string {
  if (!due) return "no date set";
  const delta = diffDays(today, due);
  if (delta < 0) return `${-delta} day${delta === -1 ? "" : "s"} overdue`;
  if (delta === 0) return "due today";
  if (delta === 1) return "due tomorrow";
  if (delta < 7) return `due ${weekdayName(due)}`;
  return `due ${fmtShort(due)}`;
}

/**
 * Parse a date typed by a user or found in a spreadsheet. Accepts ISO, UK day-first
 * (dd/mm/yyyy, dd-mm-yy, dd.mm.yyyy), "18 Dec 2026", and Excel serial numbers when
 * `allowSerial` is set. Returns null when the value cannot be read unambiguously.
 */
export function parseFlexibleDate(raw: unknown, allowSerial = false): IsoDate | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : fromUtc(raw);
  if (typeof raw === "number") {
    if (!allowSerial || !Number.isFinite(raw)) return null;
    return excelSerialToIso(raw);
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (isIsoDate(s)) return s;
  const isoTime = /^(\d{4}-\d{2}-\d{2})[T ]/.exec(s);
  if (isoTime && isIsoDate(isoTime[1])) return isoTime[1];
  const uk = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (uk) {
    let y = +uk[3];
    if (uk[3].length === 2) y += 2000;
    const iso = `${y}-${uk[2].padStart(2, "0")}-${uk[1].padStart(2, "0")}`;
    return isIsoDate(iso) ? iso : null;
  }
  const named = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(s);
  if (named) {
    const mi = MONTHS.findIndex((m) => named[2].slice(0, 3).toLowerCase() === m.toLowerCase());
    if (mi >= 0) {
      const iso = `${named[3]}-${String(mi + 1).padStart(2, "0")}-${named[1].padStart(2, "0")}`;
      return isIsoDate(iso) ? iso : null;
    }
  }
  if (allowSerial && /^\d{5}(\.\d+)?$/.test(s)) return excelSerialToIso(Number(s));
  return null;
}

/** Excel 1900 date system serial → ISO date (ignores the time fraction). */
export function excelSerialToIso(serial: number): IsoDate | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  const whole = Math.floor(serial);
  // Excel incorrectly treats 1900 as a leap year; serial 60 is the phantom 29 Feb 1900.
  const offset = whole > 59 ? whole - 1 : whole;
  const d = new Date(Date.UTC(1899, 11, 31));
  d.setUTCDate(d.getUTCDate() + offset);
  return fromUtc(d);
}

export function isoToExcelSerial(date: IsoDate): number {
  const days = diffDays("1899-12-31", date);
  return days >= 60 ? days + 1 : days;
}
