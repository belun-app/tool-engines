import { describe, expect, it } from "vitest";
import {
  MAX_PRICE,
  calculateDiscount,
  calculateOriginalPrice,
  calculatePercentOff,
  checkPercent,
  checkPrice,
  restorePercent,
  stackedPercent,
} from "./discount-calculator.js";

describe("calculateDiscount", () => {
  it("takes a single percentage off", () => {
    // 59.99 × 0.75 = 44.9925 -> 44.99, so 15.00 off
    const r = calculateDiscount(59.99, 25);
    expect(r.valid).toBe(true);
    expect(r.firstDiscountAmount).toBe(15);
    expect(r.finalPrice).toBe(44.99);
    expect(r.savings).toBe(15);
    expect(r.effectivePercent).toBe(25);
    expect(r.secondDiscountAmount).toBe(0);
  });

  it("stacks a coupon on the reduced price (20% + 10% = 28%, not 30%)", () => {
    const r = calculateDiscount(100, 20, 10);
    expect(r.priceAfterFirst).toBe(80);
    expect(r.secondDiscountAmount).toBe(8);
    expect(r.finalPrice).toBe(72);
    expect(r.savings).toBe(28);
    expect(r.effectivePercent).toBe(28);
  });

  it("rounds each receipt line half up, and the lines add up to the price", () => {
    // 129.99 × 0.75 = 97.4925 -> 97.49; 97.49 × 0.9 = 87.741 -> 87.74
    const r = calculateDiscount(129.99, 25, 10);
    expect(r.priceAfterFirst).toBe(97.49);
    expect(r.firstDiscountAmount).toBe(32.5);
    expect(r.secondDiscountAmount).toBe(9.75);
    expect(r.finalPrice).toBe(87.74);
    expect(r.savings).toBe(42.25);
    expect(r.effectivePercent).toBe(32.5);
    // exact half cent: 10.25 × 0.9 = 9.225 -> 9.23
    expect(calculateDiscount(10.25, 10).finalPrice).toBe(9.23);
  });

  it("never shows a saving and a price that add up to more than the price", () => {
    // 0.01 at 50% is half a cent: the price rounds to 0.01 and nothing is saved
    const r = calculateDiscount(0.01, 50);
    expect(r.finalPrice).toBe(0.01);
    expect(r.savings).toBe(0);
    for (const [p, a, b] of [
      [19.99, 33, 0],
      [4990, 15, 7],
      [12999, 17.5, 3],
      [0.03, 50, 50],
    ]) {
      const x = calculateDiscount(p, a, b);
      expect(Math.round((x.finalPrice + x.savings) * 100)).toBe(Math.round(p * 100));
      expect(Math.round((x.firstDiscountAmount + x.secondDiscountAmount) * 100)).toBe(
        Math.round(x.savings * 100),
      );
    }
  });

  it("works in whole yen when the currency has no decimals", () => {
    // 1999 × 0.85 = 1699.15 -> 1699
    const r = calculateDiscount(1999, 15, 0, { decimals: 0 });
    expect(r.finalPrice).toBe(1699);
    expect(r.savings).toBe(300);
  });

  it("reports a percentage outside 0–100 instead of clamping it", () => {
    expect(calculateDiscount(50, 150).error).toEqual({ field: "percent", code: "over-100" });
    expect(calculateDiscount(50, 150).valid).toBe(false);
    expect(calculateDiscount(50, -10).error).toEqual({ field: "percent", code: "negative" });
    expect(calculateDiscount(50, Number.NaN).error).toEqual({
      field: "percent",
      code: "not-a-number",
    });
    expect(calculateDiscount(50, 10, 101).error).toEqual({ field: "coupon", code: "over-100" });
    expect(calculateDiscount(50, 10, -1).error).toEqual({ field: "coupon", code: "negative" });
  });

  it("accepts the edges 0% and 100%", () => {
    expect(calculateDiscount(50, 0).finalPrice).toBe(50);
    const all = calculateDiscount(50, 100);
    expect(all.valid).toBe(true);
    expect(all.finalPrice).toBe(0);
    expect(all.savings).toBe(50);
  });

  it("reports a zero, negative, junk or huge price by name", () => {
    expect(calculateDiscount(0, 10).error).toEqual({ field: "price", code: "zero" });
    expect(calculateDiscount(-5, 10).error).toEqual({ field: "price", code: "negative" });
    expect(calculateDiscount(Number.NaN, 10).error).toEqual({
      field: "price",
      code: "not-a-number",
    });
    expect(calculateDiscount(MAX_PRICE * 2, 10).error).toEqual({
      field: "price",
      code: "too-large",
    });
    // a price that rounds to nothing in the currency
    expect(calculateDiscount(0.004, 10).error).toEqual({ field: "price", code: "zero" });
    expect(calculateDiscount(0.4, 10, 0, { decimals: 0 }).error).toEqual({
      field: "price",
      code: "zero",
    });
  });

  it("matches the worked examples on the methodology page", () => {
    const en = calculateDiscount(120, 25, 10);
    expect(en.finalPrice).toBe(81);
    expect(en.effectivePercent).toBe(32.5);
    const ru = calculateDiscount(5000, 30, 10);
    expect(ru.finalPrice).toBe(3150);
    expect(ru.effectivePercent).toBe(37);
  });
});

describe("calculatePercentOff", () => {
  it("works out the percentage off from the old and the new price", () => {
    const r = calculatePercentOff(80, 60);
    expect(r).toMatchObject({ valid: true, change: "discount", percent: 25, amount: 20 });
    // to undo 25% off, 60 has to rise by 20 / 60 = 33.33%
    expect(r.restorePercent).toBeCloseTo(33.3333, 4);
    expect(calculatePercentOff(29.99, 19.99).percent).toBeCloseTo(33.3444, 4);
    expect(calculatePercentOff(10, 0)).toMatchObject({
      change: "discount",
      percent: 100,
      restorePercent: null,
    });
  });

  it("calls a higher new price an increase, not a blank", () => {
    const r = calculatePercentOff(60, 80);
    expect(r.valid).toBe(true);
    expect(r.change).toBe("increase");
    expect(r.percent).toBeCloseTo(33.3333, 4);
    expect(r.amount).toBe(20);
    expect(r.restorePercent).toBeNull();
    expect(calculatePercentOff(10, 10)).toMatchObject({ change: "none", percent: 0, amount: 0 });
  });

  it("names the field that is wrong", () => {
    expect(calculatePercentOff(0, 0).error).toEqual({ field: "was", code: "zero" });
    expect(calculatePercentOff(10, -1).error).toEqual({ field: "now", code: "negative" });
    expect(calculatePercentOff(Number.NaN, 5).error).toEqual({
      field: "was",
      code: "not-a-number",
    });
  });
});

describe("calculateOriginalPrice", () => {
  it("finds the price before the discount from the sale price", () => {
    // 74.99 / 0.75 = 99.9867 -> 99.99
    const r = calculateOriginalPrice(74.99, 25);
    expect(r.valid).toBe(true);
    expect(r.originalPrice).toBe(99.99);
    expect(r.savings).toBe(25);
    expect(calculateOriginalPrice(9749.25, 25).originalPrice).toBe(12999);
  });

  it("undoes two stacked discounts", () => {
    // 72 / 0.8 / 0.9 = 100
    const r = calculateOriginalPrice(72, 20, 10);
    expect(r.originalPrice).toBe(100);
    expect(r.effectivePercent).toBe(28);
  });

  it("is a round trip with calculateDiscount", () => {
    for (const [p, a] of [
      [12999, 25],
      [4990, 30],
      [129.99, 15],
    ]) {
      const sale = calculateDiscount(p, a).finalPrice;
      expect(calculateOriginalPrice(sale, a).originalPrice).toBe(p);
    }
  });

  it("refuses a 100% discount, which leaves nothing to work back from", () => {
    expect(calculateOriginalPrice(10, 100).error).toEqual({
      field: "percent",
      code: "full-discount",
    });
    expect(calculateOriginalPrice(10, 50, 100).error).toEqual({
      field: "coupon",
      code: "full-discount",
    });
    expect(calculateOriginalPrice(0, 20).error).toEqual({ field: "sale", code: "zero" });
    expect(calculateOriginalPrice(10, 120).error).toEqual({
      field: "percent",
      code: "over-100",
    });
    expect(calculateOriginalPrice(MAX_PRICE, 99.9).error).toEqual({
      field: "sale",
      code: "too-large",
    });
  });
});

describe("reference helpers", () => {
  it("combines stacked discounts multiplicatively", () => {
    expect(stackedPercent(20, 20)).toBe(36);
    expect(stackedPercent(10, 10)).toBe(19);
    expect(stackedPercent(50, 20)).toBe(60);
    expect(stackedPercent(30, 0)).toBe(30);
    expect(stackedPercent(20, 30)).toBe(stackedPercent(30, 20));
  });

  it("gives the rise that undoes a discount", () => {
    expect(restorePercent(20)).toBe(25);
    expect(restorePercent(50)).toBe(100);
    expect(restorePercent(25)).toBeCloseTo(33.3333, 4);
    expect(restorePercent(0)).toBe(0);
    expect(restorePercent(100)).toBeNaN();
  });

  it("checks prices and percentages", () => {
    expect(checkPrice(0)).toBe("zero");
    expect(checkPrice(0, true)).toBeNull();
    expect(checkPrice(Number.POSITIVE_INFINITY)).toBe("not-a-number");
    expect(checkPercent(100)).toBeNull();
    expect(checkPercent(100.01)).toBe("over-100");
  });
});
