import { describe, expect, it } from "vitest";
import { computeProjectFinance } from "../src/domain/finance";
import { addDays, describeDue, diffDays, excelSerialToIso, fmtLong, isoToExcelSerial, isoWeek, parseFlexibleDate, startOfIsoWeek } from "../src/domain/dates";
import { fmtMoney, fmtMoneyCompact, fmtTotals, parseMoney } from "../src/domain/money";
import { riskBand, riskScore } from "../src/domain/risk";
import { isActive, needsAttention } from "../src/domain/status";
import type { ActualCost, CostForecast, PurchaseOrder } from "../src/domain/types";

const T = "2026-01-01T00:00:00Z";
const project = { id: "p1", name: "Test", currency: "GBP" as const, approvedBudgetMinor: 1_200_000 };
const po = (id: string, value: number, status: PurchaseOrder["status"] = "Approved", currency: PurchaseOrder["currency"] = "GBP"): PurchaseOrder => ({
  id, projectId: "p1", poNumber: id.toUpperCase(), supplier: null, category: null, description: null, valueMinor: value, currency, status, orderDate: null, createdAt: T, updatedAt: T,
});
const inv = (id: string, poId: string | null, amount: number): ActualCost => ({
  id, projectId: "p1", poId, invoiceRef: id, supplier: null, amountMinor: amount, currency: "GBP", invoiceDate: null, category: null, description: null, createdAt: T, updatedAt: T,
});
const fc = (id: string, amount: number): CostForecast => ({ id, projectId: "p1", description: id, category: null, amountMinor: amount, currency: "GBP", expectedMonth: null, createdAt: T, updatedAt: T });

describe("financial definitions", () => {
  it("REGRESSION: £10,000 order with £4,000 invoiced", () => {
    const f = computeProjectFinance(project, [po("po1", 1_000_000)], [inv("i1", "po1", 400_000)], []);
    expect(f.committedMinor).toBe(1_000_000); // overview committed = full approved order value
    expect(f.outstandingMinor).toBe(600_000); // outstanding = order − matched actual
    expect(f.actualMinor).toBe(400_000);
    expect(f.forecastFinalCostMinor).toBe(1_000_000); // actual + outstanding + uncommitted
    expect(f.varianceMinor).toBe(200_000);
  });

  it("over-invoicing is flagged and cannot reduce forecast final cost", () => {
    const f = computeProjectFinance(project, [po("po1", 1_000_000)], [inv("i1", "po1", 1_100_000)], []);
    expect(f.outstandingMinor).toBe(0);
    expect(f.forecastFinalCostMinor).toBe(1_100_000);
    expect(f.exceptions.map((e) => e.kind)).toContain("over-invoiced");
  });

  it("negative variance means forecast overspend", () => {
    const f = computeProjectFinance(project, [po("po1", 1_000_000)], [], [fc("f1", 300_000)]);
    expect(f.forecastFinalCostMinor).toBe(1_300_000);
    expect(f.varianceMinor).toBe(-100_000);
  });

  it("draft and cancelled orders are not committed; invoices against them are flagged but still actual", () => {
    const f = computeProjectFinance(project, [po("d", 500_000, "Draft"), po("c", 300_000, "Cancelled")], [inv("i1", "c", 50_000), inv("i2", "d", 10_000)], []);
    expect(f.committedMinor).toBe(0);
    expect(f.actualMinor).toBe(60_000);
    expect(f.forecastFinalCostMinor).toBe(60_000);
    expect(f.exceptions.map((e) => e.kind).sort()).toEqual(["invoice-on-cancelled-order", "invoice-on-draft-order"]);
  });

  it("credits reduce matched actuals; unmatched actuals are flagged", () => {
    const f = computeProjectFinance(project, [po("po1", 1_000_000)], [inv("i1", "po1", 400_000), inv("cr", "po1", -100_000), inv("u", null, 25_000)], []);
    expect(f.matchedActualMinor).toBe(300_000);
    expect(f.outstandingMinor).toBe(700_000);
    expect(f.unmatchedActualMinor).toBe(25_000);
    expect(f.forecastFinalCostMinor).toBe(1_025_000);
    expect(f.exceptions.map((e) => e.kind)).toEqual(["unmatched-actual"]);
  });

  it("never adds a different currency into the project total", () => {
    const f = computeProjectFinance(project, [po("po1", 1_000_000), po("eur", 999_999, "Approved", "EUR")], [], []);
    expect(f.committedMinor).toBe(1_000_000);
    expect(f.exceptions[0].kind).toBe("currency-mismatch");
  });

  it("an unknown budget is not zero", () => {
    const f = computeProjectFinance({ ...project, approvedBudgetMinor: null }, [po("po1", 1000)], [], []);
    expect(f.varianceMinor).toBeNull();
    expect(f.exceptions.map((e) => e.kind)).toContain("budget-not-recorded");
  });

  it("traces each total to its records", () => {
    const f = computeProjectFinance(project, [po("a", 100), po("b", 200, "Draft")], [inv("x", "a", 50)], [fc("y", 10)]);
    expect(f.trace).toEqual({ committed: ["a"], actual: ["x"], outstanding: ["a"], forecast: ["y"] });
  });
});

describe("money", () => {
  it("formats and parses in minor units", () => {
    expect(fmtMoney(18_450_000, "GBP")).toBe("£184,500");
    expect(fmtMoney(-250_000, "GBP")).toBe("−£2,500");
    expect(fmtMoney(12_345, "EUR")).toBe("€123.45");
    expect(fmtMoney(null, "GBP")).toBe("Not recorded");
    expect(fmtMoneyCompact(18_450_000, "GBP")).toBe("£184.5k");
    expect(fmtMoneyCompact(150_000_000, "USD")).toBe("$1.5m");
    expect(parseMoney("£62,000")).toBe(6_200_000);
    expect(parseMoney("(1,200.50)")).toBe(-120_050);
    expect(parseMoney("1.2k")).toBe(120_000);
    expect(parseMoney(0.1 + 0.2)).toBe(30);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("TBC")).toBeNull();
  });
  it("shows separate currency totals", () => {
    expect(fmtTotals({ GBP: 100_000, EUR: 50_000 })).toBe("£1,000 · €500");
  });
});

describe("dates", () => {
  it("does calendar arithmetic and ISO weeks", () => {
    expect(diffDays("2026-03-04", "2026-03-18")).toBe(14);
    expect(addDays("2026-03-29", 1)).toBe("2026-03-30"); // across UK clock change
    expect(startOfIsoWeek("2026-12-10")).toBe("2026-12-07");
    expect(isoWeek("2026-12-10")).toEqual({ year: 2026, week: 50 });
    expect(isoWeek("2027-01-01")).toEqual({ year: 2026, week: 53 });
    expect(fmtLong("2026-12-10")).toBe("Thursday 10 December 2026");
  });
  it("parses UK day-first dates and Excel serials", () => {
    expect(parseFlexibleDate("04/03/2026")).toBe("2026-03-04");
    expect(parseFlexibleDate("18 Mar 2026")).toBe("2026-03-18");
    expect(parseFlexibleDate("31/02/2026")).toBeNull();
    expect(parseFlexibleDate("TBC")).toBeNull();
    expect(excelSerialToIso(46000)).toBe("2025-12-09");
    expect(isoToExcelSerial("2025-12-09")).toBe(46000);
  });
  it("describes due dates", () => {
    expect(describeDue("2026-12-08", "2026-12-10")).toBe("2 days overdue");
    expect(describeDue("2026-12-11", "2026-12-10")).toBe("due tomorrow");
    expect(describeDue("2026-12-14", "2026-12-10")).toBe("due Monday");
  });
});

describe("risk scoring", () => {
  it("scores probability × impact on a 5×5 matrix", () => {
    expect(riskScore(4, 4)).toBe(16);
    expect(riskBand(16)).toBe("Critical");
    expect(riskBand(12)).toBe("High");
    expect(riskBand(6)).toBe("Medium");
    expect(riskBand(4)).toBe("Low");
    expect(() => riskScore(0, 3)).toThrow();
    expect(() => riskScore(6, 3)).toThrow();
  });
});

describe("status rules", () => {
  it("counts active projects and attention correctly", () => {
    expect(isActive({ status: "On track", archivedAt: null })).toBe(true);
    expect(isActive({ status: "On hold", archivedAt: null })).toBe(false);
    expect(isActive({ status: "Completed", archivedAt: null })).toBe(false);
    expect(isActive({ status: "Delayed", archivedAt: T })).toBe(false);
    expect(needsAttention({ status: "At risk", archivedAt: null }, [])).toBe(true);
    expect(needsAttention({ status: "On track", archivedAt: null }, [])).toBe(false);
    expect(needsAttention({ status: "On track", archivedAt: null }, ["forecast overspend"])).toBe(true);
    expect(needsAttention({ status: "On hold", archivedAt: null }, ["forecast overspend"])).toBe(false);
  });
});
