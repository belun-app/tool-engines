import { describe, expect, it } from "vitest";
import {
  MAX_MONTHS,
  addMonths,
  burnFromBalances,
  calculateRunway,
  cashOutDate,
  parseAmount,
  targetRunway,
} from "./burn-rate-calculator.js";

describe("calculateRunway", () => {
  it("runs out exactly after cash / burn months with flat numbers", () => {
    // 100 000 / 10 000 = 10 months
    const r = calculateRunway(100_000, 0, 10_000);
    expect(r.runwayMonths).toBe(10);
    expect(r.outOfCash).toBe(true);
    expect(r.grossBurn).toBe(10_000);
    expect(r.netBurn).toBe(10_000);
    expect(r.breakEvenMonth).toBeNull();
    expect(r.defaultAlive).toBe(false);
    expect(r.months).toBe(10);
    expect(r.schedule[9]).toEqual({
      month: 10,
      revenue: 0,
      spend: 10_000,
      netBurn: 10_000,
      cash: 0,
    });
  });

  it("interpolates the runway inside the last month", () => {
    // 25 000 at net 10 000/month: 2 full months then half of the third
    const r = calculateRunway(25_000, 2_000, 12_000);
    expect(r.netBurn).toBe(10_000);
    expect(r.runwayMonths).toBe(2.5);
    expect(r.schedule).toHaveLength(3);
    expect(r.schedule[2].cash).toBe(0);
  });

  it("reports zero runway with no cash", () => {
    expect(calculateRunway(0, 0, 5_000).runwayMonths).toBe(0);
  });

  it("is default alive when revenue already covers spend", () => {
    const r = calculateRunway(10_000, 10_000, 5_000);
    expect(r.runwayMonths).toBe(Number.POSITIVE_INFINITY);
    expect(r.outOfCash).toBe(false);
    expect(r.breakEvenMonth).toBe(1);
    expect(r.defaultAlive).toBe(true);
    expect(r.months).toBe(MAX_MONTHS);
    expect(r.netBurn).toBe(-5_000);
  });

  it("finds the break-even month from compounding growth", () => {
    // revenue 1 000 doubling monthly vs flat spend 5 000: month 4 revenue = 8 000 >= 5 000
    // burn: m1 4000, m2 3000, m3 1000 -> needs 8 000 to survive
    const r = calculateRunway(100_000, 1_000, 5_000, 100, 0);
    expect(r.breakEvenMonth).toBe(4);
    expect(r.defaultAlive).toBe(true);
    expect(r.schedule[1].revenue).toBe(2_000);
    expect(r.schedule[3].netBurn).toBe(-3_000);
  });

  it("runs out before break-even when cash is too short", () => {
    const r = calculateRunway(5_000, 1_000, 5_000, 100, 0);
    // m1 burns 4 000 (1 000 left), m2 burns 3 000 -> runs out 1/3 into month 2
    expect(r.outOfCash).toBe(true);
    expect(r.runwayMonths).toBe(1.3);
    expect(r.breakEvenMonth).toBe(4);
    expect(r.verdict).toBe("late");
    expect(r.defaultAlive).toBe(false);
  });

  it("grows spend by its own rate", () => {
    const r = calculateRunway(1_000_000, 0, 10_000, 0, 10);
    expect(r.schedule[1].spend).toBe(11_000);
    expect(r.schedule[2].spend).toBe(12_100);
  });

  it("returns the empty result for invalid input", () => {
    const bad: Array<[number, number, number, number?, number?]> = [
      [-1, 0, 100],
      [100, -1, 100],
      [100, 0, -1],
      [100, 0, 0],
      [100, 0, 100, -100],
      [100, 0, 100, 0, -150],
      [Number.NaN, 0, 100],
      [100, 0, Number.POSITIVE_INFINITY],
    ];
    for (const args of bad) {
      const r = calculateRunway(...args);
      expect(r.months).toBe(0);
      expect(r.schedule).toEqual([]);
    }
  });
});

describe("verdict", () => {
  it("says revenue catches up after the cash ends, not that it never does", () => {
    // 20 000 × 1.1^14 ≈ 75 950 > 70 000: revenue covers spend in month 15,
    // but 100 000 only pays for two months of a ~50 000 burn.
    const r = calculateRunway(100_000, 20_000, 70_000, 10, 0);
    expect(r.verdict).toBe("late");
    expect(r.breakEvenMonth).toBe(15);
    expect(r.cashOutMonth).toBe(3);
    expect(r.outOfCash).toBe(true);
    expect(r.defaultAlive).toBe(false);
  });

  it("reports spend overtaking revenue when costs grow faster", () => {
    // 50 000 × 1.1^5 ≈ 80 526 > 80 000: spend passes revenue in month 6.
    const r = calculateRunway(100_000, 80_000, 50_000, 0, 10);
    expect(r.verdict).toBe("costs-outgrow");
    expect(r.breakEvenMonth).toBe(1);
    expect(r.costsOvertakeMonth).toBe(6);
    expect(r.defaultAlive).toBe(false);
    expect(r.cashOutMonth).not.toBeNull();
  });

  it("says never when revenue grows no faster than spend", () => {
    const r = calculateRunway(100_000, 20_000, 70_000, 5, 5);
    expect(r.verdict).toBe("never");
    expect(r.breakEvenMonth).toBeNull();
  });

  it("says never when there is no revenue at all", () => {
    expect(calculateRunway(100_000, 0, 10_000, 50, 0).verdict).toBe("never");
  });

  it("follows break-even past the 60-month table", () => {
    // Huge cash, slow growth: revenue passes spend in month 71.
    const r = calculateRunway(1e9, 50_000, 100_000, 1, 0);
    // 50 000 × 1.01^69 ≈ 99 160 < 100 000 ≤ 50 000 × 1.01^70 ≈ 100 680
    expect(r.breakEvenMonth).toBe(71);
    expect(r.outOfCash).toBe(false);
    expect(r.months).toBe(MAX_MONTHS);
    expect(r.verdict).toBe("alive");
  });

  it("finds a cash-out month past the table when the cash ends there", () => {
    // 100 000 burn a month, 7 000 000 in the bank: the cash ends in month 70.
    const r = calculateRunway(7_000_000, 0, 100_000);
    expect(r.outOfCash).toBe(false);
    expect(r.runwayMonths).toBe(Number.POSITIVE_INFINITY);
    expect(r.cashOutMonth).toBe(70);
    expect(r.verdict).toBe("never");
  });

  it("is profitable when revenue covers spend and grows at least as fast", () => {
    const r = calculateRunway(0, 10_000, 9_000, 2, 1);
    expect(r.verdict).toBe("profitable");
    expect(r.cashOutMonth).toBeNull();
    expect(r.defaultAlive).toBe(true);
  });

  it("names the reason for rejected input", () => {
    expect(calculateRunway(-1, 0, 100).error).toBe("negative");
    expect(calculateRunway(100, 0, 100, -100).error).toBe("growth-range");
    expect(calculateRunway(100, 0, 100, 0, 1001).error).toBe("growth-range");
    expect(calculateRunway(100, 0, 0).error).toBe("no-flows");
    expect(calculateRunway(Number.NaN, 0, 100).error).toBe("invalid");
    expect(calculateRunway(1e16, 0, 100).error).toBe("too-large");
    expect(calculateRunway(100, 0, 100).error).toBeNull();
  });
});

describe("targetRunway", () => {
  it("gives the cash to add and the spend ceiling for flat numbers", () => {
    // 500 000 at a 50 000 net burn lasts 10 months; 18 months need 900 000.
    const t = targetRunway(500_000, 20_000, 70_000, 0, 0, 18);
    expect(t?.reached).toBe(false);
    expect(t?.extraCash).toBe(400_000);
    // spend s with 18 × (s − 20 000) = 500 000 → s = 47 777.77…
    expect(t?.maxSpend).toBe(47_777.77);
    expect(calculateRunway(500_000, 20_000, t?.maxSpend ?? 0).runwayMonths).toBeGreaterThanOrEqual(
      18,
    );
    const funded = calculateRunway(500_000 + (t?.extraCash ?? 0), 20_000, 70_000);
    expect(funded.runwayMonths).toBe(18);
  });

  it("uses the worst month, not the last, when revenue grows", () => {
    // Revenue doubles: burn 4 000, 3 000, 1 000, then a surplus. Peak cumulative burn 8 000.
    const t = targetRunway(5_000, 1_000, 5_000, 100, 0, 12);
    expect(t?.extraCash).toBe(3_000);
  });

  it("reports a target already reached", () => {
    const t = targetRunway(1_000_000, 0, 10_000, 0, 0, 18);
    expect(t?.reached).toBe(true);
    expect(t?.extraCash).toBe(0);
  });

  it("rejects a target outside 1–60 months", () => {
    expect(targetRunway(1, 0, 1, 0, 0, 0)).toBeNull();
    expect(targetRunway(1, 0, 1, 0, 0, 61)).toBeNull();
    expect(targetRunway(1, 0, 1, 0, 0, 1.5)).toBeNull();
  });
});

describe("burnFromBalances", () => {
  it("averages the fall of the balance over the months", () => {
    const b = burnFromBalances(800_000, 500_000, 6);
    expect(b?.netBurn).toBe(50_000);
    expect(b?.runwayMonths).toBe(10);
  });

  it("returns a negative burn when the balance grew", () => {
    const b = burnFromBalances(400_000, 500_000, 4);
    expect(b?.netBurn).toBe(-25_000);
    expect(b?.runwayMonths).toBe(Number.POSITIVE_INFINITY);
  });

  it("rejects zero months and negative balances", () => {
    expect(burnFromBalances(1, 0, 0)).toBeNull();
    expect(burnFromBalances(-1, 0, 3)).toBeNull();
  });
});

describe("parseAmount", () => {
  const ok = (s: string, lang: string) => {
    const r = parseAmount(s, lang);
    return r.ok ? r.value : Number.NaN;
  };

  it("accepts k, m and Russian suffixes", () => {
    expect(ok("500k", "en")).toBe(500_000);
    expect(ok("$20K", "en")).toBe(20_000);
    expect(ok("1.5m", "en")).toBe(1_500_000);
    expect(ok("2 mln", "en")).toBe(2_000_000);
    expect(ok("500к", "ru")).toBe(500_000);
    expect(ok("500 тыс.", "ru")).toBe(500_000);
    expect(ok("1,5 млн", "ru")).toBe(1_500_000);
    expect(ok("2 млрд", "ru")).toBe(2_000_000_000);
  });

  it("reads a Russian 500,000 as thousands and flags it", () => {
    const r = parseAmount("500,000", "ru");
    expect(r).toEqual({ ok: true, value: 500_000, commaGrouping: true });
    expect(parseAmount("500,50", "ru")).toEqual({ ok: true, value: 500.5, commaGrouping: false });
    expect(parseAmount("500,000", "en")).toEqual({
      ok: true,
      value: 500_000,
      commaGrouping: false,
    });
  });

  it("keeps grouped and plain numbers", () => {
    expect(ok("5 000 000", "ru")).toBe(5_000_000);
    expect(ok("1,000,000", "en")).toBe(1_000_000);
    expect(ok("-200", "en")).toBe(-200);
  });

  it("rejects text it cannot read", () => {
    expect(parseAmount("", "en")).toEqual({ ok: false, error: "empty" });
    expect(parseAmount("abc", "en")).toEqual({ ok: false, error: "invalid" });
    expect(parseAmount("k", "en")).toEqual({ ok: false, error: "invalid" });
    expect(parseAmount("12 5", "en")).toEqual({ ok: false, error: "invalid" });
  });
});

describe("dates", () => {
  it("clamps the day when adding months", () => {
    const d = addMonths(new Date(2027, 0, 31), 1);
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2027, 1, 28]);
  });

  it("puts a whole-month runway on the same day as the table row", () => {
    const start = new Date(2026, 11, 24);
    const out = cashOutDate(start, 10);
    expect(out.getTime()).toBe(addMonths(start, 10).getTime());
    expect([out.getFullYear(), out.getMonth(), out.getDate()]).toEqual([2027, 9, 24]);
  });

  it("spreads the fraction over the days of the following month", () => {
    // Half of 24 Oct – 24 Nov 2027 (31 days) → 16 days (rounded from 15.5).
    const out = cashOutDate(new Date(2026, 11, 24), 10.5);
    expect([out.getMonth(), out.getDate()]).toEqual([10, 9]);
  });
});
