// Money is stored and summed as integer minor units. Formatting is the only place where
// minor units become decimals. Different currencies are never added together.

import type { Currency } from "./types";

const SYMBOL: Record<Currency, string> = { GBP: "£", EUR: "€", USD: "$" };

export function currencySymbol(c: Currency): string {
  return SYMBOL[c];
}

function groupThousands(n: number): string {
  return Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** £62,000 or £62,000.50 — pence shown only when non-zero. Null → "Not recorded". */
export function fmtMoney(minor: number | null | undefined, currency: Currency, opts: { pence?: boolean } = {}): string {
  if (minor === null || minor === undefined) return "Not recorded";
  const sign = minor < 0 ? "−" : "";
  const abs = Math.abs(minor);
  const units = Math.floor(abs / 100);
  const pence = abs % 100;
  const showPence = opts.pence ?? pence !== 0;
  return `${sign}${SYMBOL[currency]}${groupThousands(units)}${showPence ? "." + String(pence).padStart(2, "0") : ""}`;
}

/** Compact form for headline metrics: £184.5k, £1.2m. */
export function fmtMoneyCompact(minor: number | null | undefined, currency: Currency): string {
  if (minor === null || minor === undefined) return "Not recorded";
  const sign = minor < 0 ? "−" : "";
  const units = Math.abs(minor) / 100;
  const sym = SYMBOL[currency];
  if (units >= 1_000_000) return `${sign}${sym}${trim(units / 1_000_000)}m`;
  if (units >= 1_000) return `${sign}${sym}${trim(units / 1_000)}k`;
  return `${sign}${sym}${Math.round(units)}`;
}

function trim(n: number): string {
  // One decimal place, dropping a trailing ".0"; rounding is half-up on the displayed digit.
  const r = Math.round(n * 10) / 10;
  return r.toFixed(1).replace(/\.0$/, "");
}

/**
 * Parse a user- or spreadsheet-supplied amount into minor units. Accepts "£62,000", "62000.5",
 * "(1,200)" for negatives, "1.2k". Returns null for blank/unknown, NaN-safe.
 */
export function parseMoney(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.round(raw * 100) : null;
  let s = String(raw).trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[£€$\s,]|GBP|EUR|USD/gi, "");
  if (s.startsWith("-") || s.startsWith("−")) {
    negative = !negative;
    s = s.slice(1);
  }
  let mult = 1;
  if (/k$/i.test(s)) {
    mult = 1000;
    s = s.slice(0, -1);
  } else if (/m$/i.test(s)) {
    mult = 1_000_000;
    s = s.slice(0, -1);
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  // Work in strings to avoid binary floating point for the pence part.
  const [whole, frac = ""] = s.split(".");
  let minor = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (frac.length > 2 && Number(frac[2]) >= 5) minor += 1;
  minor = minor * mult;
  return negative ? -minor : minor;
}

/** Sums per currency. Never mixes currencies. */
export type CurrencyTotals = Partial<Record<Currency, number>>;

export function addTo(totals: CurrencyTotals, currency: Currency, minor: number): void {
  totals[currency] = (totals[currency] ?? 0) + minor;
}

export function fmtTotals(totals: CurrencyTotals, compact = false): string {
  const entries = (Object.keys(totals) as Currency[]).filter((c) => totals[c] !== undefined);
  if (entries.length === 0) return compact ? fmtMoneyCompact(0, "GBP") : fmtMoney(0, "GBP");
  return entries.map((c) => (compact ? fmtMoneyCompact(totals[c]!, c) : fmtMoney(totals[c]!, c))).join(" · ");
}
