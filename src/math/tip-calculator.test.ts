import { describe, expect, it } from "vitest";
import {
  MAX_AMOUNT,
  MAX_PEOPLE,
  MAX_TIP_PERCENT,
  type TipOk,
  type TipOptions,
  calculateTip,
  computeTip,
} from "./tip-calculator.js";

function ok(bill: number, pct: number, options?: TipOptions): TipOk {
  const r = computeTip(bill, pct, options);
  if (!r.ok) throw new Error(`expected a result, got ${r.error}`);
  return r;
}

describe("computeTip: the tip and the total", () => {
  it("computes the tip and total for one person", () => {
    // 85.40 × 18% = 15.372 -> 15.37 ; total 100.77
    const r = ok(85.4, 18);
    expect(r.tip).toBe(15.37);
    expect(r.exactTip).toBe(15.37);
    expect(r.total).toBe(100.77);
    expect(r.base).toBe(85.4);
    expect(r.roundedUpBy).toBe(0);
    expect(r.perPerson).toMatchObject({ people: 1, low: 100.77, high: 100.77, even: true });
  });

  // Regression: Math.round(1.025 * 100) / 100 is 1.02.
  it("rounds an exact half cent up, whatever the float says", () => {
    expect(ok(10.25, 10)).toMatchObject({ tip: 1.03, total: 11.28 });
    expect(ok(1.15, 50)).toMatchObject({ tip: 0.58, total: 1.73 });
    expect(ok(33.5, 15)).toMatchObject({ tip: 5.03, total: 38.53 });
    expect(ok(1.005, 100)).toMatchObject({ tip: 1.01, total: 2.02 });
  });

  it("takes decimal tip rates exactly", () => {
    // 64.80 × 17.5% = 11.34
    expect(ok(64.8, 17.5).tip).toBe(11.34);
    // 0.1 + 0.2 style noise: 0.3 × 10% = 0.03
    expect(ok(0.3, 10).tip).toBe(0.03);
  });

  it("allows a 0% tip", () => {
    expect(ok(50, 0, { people: 2 })).toMatchObject({ tip: 0, total: 50, effectivePercent: 0 });
  });

  it("keeps cents on a bill near the limit", () => {
    const r = ok(999_999_999_999.99, 1000);
    expect(r.tip).toBe(9_999_999_999_999.9);
    expect(r.total).toBe(10_999_999_999_999.89);
  });
});

describe("computeTip: splitting", () => {
  it("splits an even total", () => {
    // 120 × 20% = 24 ; 144 / 3 = 48
    const r = ok(120, 20, { people: 3 });
    expect(r.perPerson).toEqual({
      people: 3,
      low: 48,
      high: 48,
      lowCount: 3,
      highCount: 0,
      even: true,
    });
    expect(r.tipPerPerson).toMatchObject({ low: 8, high: 8, even: true });
  });

  // Regression: 3 × 38.34 = 115.02, a cent more than the total.
  it("gives the leftover cents to some people so the shares add up to the total", () => {
    const r = ok(100.01, 15, { people: 3 });
    expect(r.total).toBe(115.01);
    expect(r.perPerson).toMatchObject({ low: 38.33, high: 38.34, lowCount: 1, highCount: 2 });
    const cents = r.perPerson.lowCount * 3833 + r.perPerson.highCount * 3834;
    expect(cents).toBe(11501);
    // The tip, 15.00, splits evenly even though the total does not.
    expect(r.tipPerPerson).toMatchObject({ low: 5, high: 5, even: true });
    expect(ok(10, 10, { people: 3 }).tipPerPerson).toMatchObject({ low: 0.33, high: 0.34 });
  });

  it("adds up for every party size", () => {
    for (let people = 1; people <= 40; people++) {
      const r = ok(1234.57, 18, { people });
      const p = r.perPerson;
      const sum = Math.round(p.low * 100) * p.lowCount + Math.round(p.high * 100) * p.highCount;
      expect(sum).toBe(Math.round(r.total * 100));
      expect(p.lowCount + p.highCount).toBe(people);
    }
  });

  it("rejects a party that is not a whole number from 1 up", () => {
    for (const people of [0, -3, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(computeTip(100, 10, { people })).toEqual({ ok: false, error: "people" });
    }
    expect(computeTip(100, 10, { people: MAX_PEOPLE + 1 })).toEqual({
      ok: false,
      error: "people-max",
    });
    expect(ok(100, 10, { people: MAX_PEOPLE }).perPerson.people).toBe(MAX_PEOPLE);
  });
});

describe("computeTip: rounding up", () => {
  it("rounds the total up to a whole step and puts the difference into the tip", () => {
    const r = ok(85.4, 18, { round: "total" });
    expect(r.exactTip).toBe(15.37);
    expect(r.total).toBe(101);
    expect(r.tip).toBe(15.6);
    expect(r.roundedUpBy).toBe(0.23);
    expect(r.effectivePercent).toBeCloseTo(18.267, 4);
  });

  it("rounds the total to 10 or 100", () => {
    expect(ok(3400, 10, { round: "total", roundStep: 100 }).total).toBe(3800);
    expect(ok(3400, 10, { round: "total", roundStep: 10 }).total).toBe(3740);
    expect(ok(3400, 10, { round: "total", roundStep: 10 }).roundedUpBy).toBe(0);
  });

  it("rounds each share up so everybody pays the same whole amount", () => {
    const r = ok(100.01, 15, { people: 3, round: "share" });
    expect(r.perPerson).toMatchObject({ low: 39, high: 39, even: true });
    expect(r.total).toBe(117);
    expect(r.tip).toBe(16.99);
    expect(r.roundedUpBy).toBe(1.99);
  });

  it("splits a rounded total with leftovers when the total, not the share, is rounded", () => {
    const r = ok(100.01, 15, { people: 3, round: "total" });
    expect(r.total).toBe(116);
    expect(r.perPerson).toMatchObject({ low: 38.66, high: 38.67, lowCount: 1, highCount: 2 });
  });

  it("does not change a total that is already a whole step", () => {
    expect(ok(100, 20, { round: "total" })).toMatchObject({ total: 120, roundedUpBy: 0 });
    expect(ok(100, 20, { round: "share", people: 4 })).toMatchObject({ total: 120 });
  });

  it("rejects a step that is not an amount of this currency", () => {
    expect(computeTip(50, 10, { round: "total", roundStep: 0 })).toEqual({
      ok: false,
      error: "step",
    });
    expect(computeTip(50, 10, { round: "total", roundStep: 0.001 })).toEqual({
      ok: false,
      error: "step",
    });
    expect(computeTip(5000, 10, { round: "total", roundStep: 0.5, decimals: 0 })).toEqual({
      ok: false,
      error: "step",
    });
    // Without rounding the step is not read.
    expect(computeTip(50, 10, { roundStep: 0 }).ok).toBe(true);
  });
});

describe("computeTip: tax", () => {
  it("takes the tip from the bill minus tax by default", () => {
    // $86.80 with $6.80 tax: 20% of 80 = 16.00, of 86.80 = 17.36
    const pre = ok(86.8, 20, { tax: 6.8 });
    expect(pre).toMatchObject({ base: 80, tip: 16, total: 102.8 });
    const post = ok(86.8, 20, { tax: 6.8, tipOn: "bill" });
    expect(post).toMatchObject({ base: 86.8, tip: 17.36, total: 104.16 });
  });

  it("rejects tax that is negative or not less than the bill", () => {
    expect(computeTip(50, 10, { tax: -1 })).toEqual({ ok: false, error: "tax" });
    expect(computeTip(50, 10, { tax: 50 })).toEqual({ ok: false, error: "tax-over" });
    expect(computeTip(50, 10, { tax: 60 })).toEqual({ ok: false, error: "tax-over" });
  });
});

describe("computeTip: currencies without cents", () => {
  it("works in whole yen", () => {
    // ¥4,850 × 15% = 727.5 -> 728
    const r = ok(4850, 15, { decimals: 0, people: 3 });
    expect(r.tip).toBe(728);
    expect(r.total).toBe(5578);
    expect(r.perPerson).toMatchObject({ low: 1859, high: 1860, highCount: 1 });
  });
});

describe("computeTip: errors", () => {
  it("names the field that is wrong", () => {
    expect(computeTip(0, 15)).toEqual({ ok: false, error: "bill" });
    expect(computeTip(-10, 15)).toEqual({ ok: false, error: "bill" });
    expect(computeTip(Number.NaN, 15)).toEqual({ ok: false, error: "bill" });
    expect(computeTip(0.001, 15)).toEqual({ ok: false, error: "bill" });
    expect(computeTip(MAX_AMOUNT * 10, 15)).toEqual({ ok: false, error: "bill-max" });
    expect(computeTip(50, -5)).toEqual({ ok: false, error: "tip" });
    expect(computeTip(50, Number.NaN)).toEqual({ ok: false, error: "tip" });
    expect(computeTip(50, MAX_TIP_PERCENT + 1)).toEqual({ ok: false, error: "tip-max" });
  });
});

describe("calculateTip (first API)", () => {
  it("keeps its shape and now rounds half cents up", () => {
    expect(calculateTip(85.4, 18, 1)).toEqual({
      tipAmount: 15.37,
      totalAmount: 100.77,
      tipPerPerson: 15.37,
      totalPerPerson: 100.77,
      billPerPerson: 85.4,
      valid: true,
    });
    expect(calculateTip(10.25, 10, 1).tipAmount).toBe(1.03);
  });

  it("counts a bad party as one person and floors fractions", () => {
    expect(calculateTip(100, 10, 2.9).totalPerPerson).toBe(55);
    expect(calculateTip(100, 10, 0).totalPerPerson).toBe(110);
    expect(calculateTip(100, 10, Number.NaN).totalPerPerson).toBe(110);
  });

  it("returns the invalid result for a bad bill or negative tip", () => {
    expect(calculateTip(0, 15, 1).valid).toBe(false);
    expect(calculateTip(50, -5, 1).valid).toBe(false);
  });
});
