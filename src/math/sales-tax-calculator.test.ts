import { describe, expect, it } from "vitest";
import {
  MAX_AMOUNT,
  US_RATES_SOURCE,
  US_SALES_TAX_RATES,
  addSalesTax,
  calculateSalesTax,
  combineTaxRates,
  discountedSale,
  findUsState,
  isPlausibleRate,
  removeSalesTax,
  reverseTaxTable,
  round2,
  splitTaxAmount,
  taxRateFromPrices,
  usStateRange,
  usStatesByCombined,
} from "./sales-tax-calculator.js";

describe("addSalesTax", () => {
  it("adds 8.25% to $100", () => {
    expect(addSalesTax(100, 8.25)).toEqual({
      netAmount: 100,
      taxAmount: 8.25,
      grossAmount: 108.25,
      ratePercent: 8.25,
      valid: true,
    });
  });

  it("rounds half-cents up", () => {
    // 19.99 * 7% = 1.3993 -> 1.40 ; 10.10 * 5% = 0.505 -> 0.51
    expect(addSalesTax(19.99, 7).taxAmount).toBe(1.4);
    expect(addSalesTax(19.99, 7).grossAmount).toBe(21.39);
    expect(addSalesTax(10.1, 5).taxAmount).toBe(0.51);
  });

  it("supports three-decimal rates like New York City's 8.875%", () => {
    expect(addSalesTax(200, 8.875).taxAmount).toBe(17.75);
  });

  it("treats a negative or NaN rate as 0 and caps the rate at 1000%", () => {
    expect(addSalesTax(50, -5).taxAmount).toBe(0);
    expect(addSalesTax(50, Number.NaN).ratePercent).toBe(0);
    expect(addSalesTax(1, 5000).ratePercent).toBe(1000);
  });

  it("returns the invalid result for a negative or non-finite amount", () => {
    expect(addSalesTax(-1, 5).valid).toBe(false);
    expect(addSalesTax(Number.NaN, 5).valid).toBe(false);
    expect(addSalesTax(Number.POSITIVE_INFINITY, 5).grossAmount).toBe(0);
  });

  it("handles zero amounts", () => {
    expect(addSalesTax(0, 10)).toMatchObject({ valid: true, grossAmount: 0, taxAmount: 0 });
  });
});

describe("removeSalesTax", () => {
  it("divides by 1 + rate instead of subtracting the rate", () => {
    // 100 / 1.0825 = 92.3788 -> 92.38 ; tax 7.62
    const r = removeSalesTax(100, 8.25);
    expect(r.netAmount).toBe(92.38);
    expect(r.taxAmount).toBe(7.62);
    expect(r.grossAmount).toBe(100);
  });

  it("round-trips an add", () => {
    expect(removeSalesTax(108.25, 8.25).netAmount).toBe(100);
  });

  it("returns invalid for a negative gross", () => {
    expect(removeSalesTax(-10, 5).valid).toBe(false);
  });
});

describe("calculateSalesTax", () => {
  it("dispatches on mode, default add", () => {
    expect(calculateSalesTax(100, 10).grossAmount).toBe(110);
    expect(calculateSalesTax(110, 10, "remove").netAmount).toBe(100);
  });
});

describe("combineTaxRates", () => {
  it("adds stacked rates without compounding", () => {
    // California state 6% + county 0.25% + district 2.5% = 8.75
    expect(combineTaxRates(6, 0.25, 2.5)).toBe(8.75);
    expect(combineTaxRates(4, 4.5, 0.375)).toBe(8.875);
  });

  it("drops invalid parts and handles no rates", () => {
    expect(combineTaxRates(5, -2, Number.NaN)).toBe(5);
    expect(combineTaxRates()).toBe(0);
  });
});

describe("taxRateFromPrices", () => {
  it("recovers the rate from subtotal and total", () => {
    // (107.25 - 100) / 100 = 7.25%
    expect(taxRateFromPrices(100, 107.25)).toEqual({
      ratePercent: 7.25,
      taxAmount: 7.25,
      valid: true,
    });
  });

  it("is invalid when net is 0, gross < net, or either is bad", () => {
    expect(taxRateFromPrices(0, 10).valid).toBe(false);
    expect(taxRateFromPrices(100, 90).valid).toBe(false);
    expect(taxRateFromPrices(Number.NaN, 90).valid).toBe(false);
  });

  it("gives 0% when gross equals net", () => {
    expect(taxRateFromPrices(50, 50)).toMatchObject({ ratePercent: 0, valid: true });
  });
});

describe("splitTaxAmount", () => {
  it("splits tax across jurisdictions and the parts sum to the total", () => {
    // $100 at 6 + 1 + 0.25: 6.00, 1.00, 0.25 -> total 7.25
    expect(splitTaxAmount(100, [6, 1, 0.25])).toEqual([6, 1, 0.25]);
  });

  it("lets the last part absorb the rounding remainder", () => {
    // 33.33 at 3 x 3.333%: each 1.1109 -> 1.11 ; total 9.999% -> 3.3327 -> 3.33
    const parts = splitTaxAmount(33.33, [3.333, 3.333, 3.333]);
    const total = addSalesTax(33.33, 9.999).taxAmount;
    expect(Math.round(parts.reduce((a, b) => a + b, 0) * 100) / 100).toBe(total);
  });

  it("returns zeros for an invalid amount and [] for no rates", () => {
    expect(splitTaxAmount(-5, [1, 2])).toEqual([0, 0]);
    expect(splitTaxAmount(100, [])).toEqual([]);
  });
});

describe("rounding, reverse mode and rate checks", () => {
  it("rounds exact half-cent ties up despite float noise", () => {
    expect(addSalesTax(30, 7.25)).toMatchObject({ taxAmount: 2.18, grossAmount: 32.18 });
    expect(addSalesTax(110, 8.25)).toMatchObject({ taxAmount: 9.08, grossAmount: 119.08 });
    expect(addSalesTax(92, 8.875)).toMatchObject({
      netAmount: 92,
      taxAmount: 8.17,
      grossAmount: 100.17,
    });
    expect(round2(1.005)).toBe(1.01);
    expect(round2(2.675)).toBe(2.68);
  });

  it("keeps net + tax equal to the total for every cent amount at common rates", () => {
    for (const rate of [6.25, 7.25, 8.875, 10, 20, 22]) {
      for (let cents = 1; cents <= 20000; cents += 7) {
        const r = addSalesTax(cents / 100, rate);
        expect(Math.round(r.netAmount * 100) + Math.round(r.taxAmount * 100)).toBe(
          Math.round(r.grossAmount * 100),
        );
        const back = removeSalesTax(cents / 100, rate);
        expect(Math.round(back.netAmount * 100) + Math.round(back.taxAmount * 100)).toBe(cents);
      }
    }
  });

  it("matches exact decimal half-up rounding of the tax", () => {
    // Tax in cents with integer arithmetic: amount (cents) × rate (basis points).
    for (const [rate, bp] of [
      [7.25, 725],
      [6.25, 625],
      [22, 2200],
    ] as const) {
      for (let cents = 1; cents <= 100000; cents += 13) {
        const exact = Math.floor((cents * bp + 5000) / 10000);
        expect(Math.round(addSalesTax(cents / 100, rate).taxAmount * 100)).toBe(exact);
      }
    }
  });

  it("extracts Russian VAT 22% (22/122) from an amount including it", () => {
    expect(removeSalesTax(1220, 22)).toMatchObject({ netAmount: 1000, taxAmount: 220 });
    expect(removeSalesTax(10000, 22)).toMatchObject({ netAmount: 8196.72, taxAmount: 1803.28 });
    expect(removeSalesTax(100, 22)).toMatchObject({ netAmount: 81.97, taxAmount: 18.03 });
  });

  it("splits the tax shown in reverse mode so the parts add up to it", () => {
    const r = removeSalesTax(50.06, combineTaxRates(6.25, 2));
    const parts = splitTaxAmount(r.netAmount, [6.25, 2], r.taxAmount);
    expect(Math.round((parts[0] + parts[1]) * 100)).toBe(Math.round(r.taxAmount * 100));
  });

  it("refuses amounts too large to hold cents instead of printing Infinity", () => {
    expect(addSalesTax(1.7e308, 10).valid).toBe(false);
    expect(addSalesTax(MAX_AMOUNT * 10, 10).valid).toBe(false);
    expect(addSalesTax(MAX_AMOUNT, 10).valid).toBe(true);
  });

  it("keeps the cents of amounts of 10 billion and more", () => {
    expect(addSalesTax(12345678901.23, 0).netAmount).toBe(12345678901.23);
    // 98 765 432 109.87 × 22% = 21 728 395 064.1714
    expect(addSalesTax(98765432109.87, 22)).toMatchObject({
      netAmount: 98765432109.87,
      taxAmount: 21728395064.17,
      grossAmount: 120493827174.04,
    });
    expect(removeSalesTax(120493827174.04, 22)).toMatchObject({
      netAmount: 98765432109.87,
      taxAmount: 21728395064.17,
      grossAmount: 120493827174.04,
    });
    expect(addSalesTax(1234567890.12, 22).grossAmount).toBe(1506172825.95);
    expect(taxRateFromPrices(98765432109.87, 120493827174.04)).toMatchObject({
      ratePercent: 22,
      taxAmount: 21728395064.17,
    });
    const sale = discountedSale({
      price: 98765432109.87,
      discount: 0.01,
      discountIsPercent: false,
      kind: "store",
      ratePercent: 0,
    });
    expect(sale.netAmount).toBe(98765432109.86);
    expect(splitTaxAmount(98765432109.87, [10, 12])).toEqual([9876543210.99, 11851851853.18]);
  });

  it("is exact to the cent against integer arithmetic up to the declared limit", () => {
    for (let i = 1; i <= 2000; i++) {
      const cents = Math.floor((MAX_AMOUNT * 100 * i) / 2000) - 7 * i;
      const tax = Number((BigInt(cents) * 8875n + 50000n) / 100000n);
      const r = addSalesTax(cents / 100, 8.875);
      expect(Math.round(r.netAmount * 100)).toBe(cents);
      expect(Math.round(r.taxAmount * 100)).toBe(tax);
      expect(Math.round(r.grossAmount * 100)).toBe(cents + tax);
    }
  });

  it("tells plausible rates from typos", () => {
    expect(isPlausibleRate(22)).toBe(true);
    expect(isPlausibleRate(0)).toBe(true);
    expect(isPlausibleRate(100)).toBe(true);
    expect(isPlausibleRate(-5)).toBe(false);
    expect(isPlausibleRate(5000)).toBe(false);
    expect(isPlausibleRate(Number.NaN)).toBe(false);
  });
});

describe("US_SALES_TAX_RATES", () => {
  it("has the 50 states and D.C., each code once", () => {
    expect(US_SALES_TAX_RATES).toHaveLength(51);
    expect(new Set(US_SALES_TAX_RATES.map((s) => s.code)).size).toBe(51);
    expect(findUsState("dc")?.name).toBe("District of Columbia");
  });

  it("combined is state + average local, to the published two decimals", () => {
    for (const s of US_SALES_TAX_RATES) {
      // NJ: published local average is -0.02 (Salem County), stored as 0.
      const local = s.code === "NJ" ? -0.02 : s.avgLocal;
      expect(Math.abs(s.state + local - s.combined), s.code).toBeLessThanOrEqual(0.0051);
      expect(s.avgLocal, s.code).toBeGreaterThanOrEqual(0);
      expect(s.maxLocal, s.code).toBeGreaterThanOrEqual(s.avgLocal);
    }
  });

  it("keeps the statutory third decimal where a state has one", () => {
    expect(findUsState("MN")?.state).toBe(6.875);
    expect(findUsState("NJ")?.state).toBe(6.625);
    expect(findUsState("MO")?.state).toBe(4.225);
    expect(findUsState("NM")?.state).toBe(4.875);
    expect(findUsState("CA")?.state).toBe(7.25);
    expect(findUsState("TX")?.state).toBe(6.25);
  });

  it("the no-statewide-tax states are AK, DE, MT, NH, OR; only Alaska has local tax", () => {
    const zero = US_SALES_TAX_RATES.filter((s) => s.state === 0).map((s) => s.code);
    expect(zero.sort()).toEqual(["AK", "DE", "MT", "NH", "OR"]);
    expect(US_SALES_TAX_RATES.filter((s) => s.state === 0 && s.combined > 0)).toHaveLength(1);
  });

  it("ranks Louisiana highest combined and Tennessee second", () => {
    const ranked = usStatesByCombined();
    expect(ranked[0]?.code).toBe("LA");
    expect(ranked[1]?.code).toBe("TN");
    expect(ranked.at(-1)?.combined).toBe(0);
  });

  it("usStateRange spans state rate, average and local maximum", () => {
    const tx = findUsState("TX");
    expect(tx && usStateRange(tx)).toEqual({ min: 6.25, typical: 8.2, max: 8.25 });
    const mn = findUsState("MN");
    expect(mn && usStateRange(mn)).toEqual({ min: 6.875, typical: 8.135, max: 9.875 });
  });

  it("New Jersey: half the state rate in part of the state, never above the state rate", () => {
    // NJ Division of Taxation: 3.3125% in Salem County and Urban Enterprise Zones, 6.625% else.
    const nj = findUsState("NJ");
    expect(nj && usStateRange(nj)).toEqual({ min: 3.3125, typical: 6.625, max: 6.625 });
    expect(nj?.reduced).toBe((nj?.state ?? 0) / 2);
    const others = US_SALES_TAX_RATES.filter((s) => s.code !== "NJ");
    expect(others.filter((s) => s.reduced !== undefined)).toEqual([]);
    // Only New Jersey is published with an average below its state rate.
    expect(others.filter((s) => s.combined < s.state - 0.0051)).toEqual([]);
  });

  it("names its source and date", () => {
    expect(US_RATES_SOURCE.asOf).toBe("2026-07-01");
    expect(US_RATES_SOURCE.url).toMatch(/^https:\/\/taxfoundation\.org\//);
  });
});

describe("discountedSale", () => {
  const base = { price: 100, discount: 20, discountIsPercent: true, ratePercent: 8 } as const;

  it("store discount: tax on the reduced price (100, 20% off, 8% -> 86.40)", () => {
    expect(discountedSale({ ...base, kind: "store" })).toEqual({
      price: 100,
      discount: 20,
      netAmount: 80,
      taxableAmount: 80,
      taxAmount: 6.4,
      grossAmount: 86.4,
      ratePercent: 8,
      valid: true,
    });
  });

  it("manufacturer coupon: tax on the full price (-> 88.00)", () => {
    const r = discountedSale({ ...base, kind: "manufacturer" });
    expect([r.netAmount, r.taxableAmount, r.taxAmount, r.grossAmount]).toEqual([80, 100, 8, 88]);
  });

  it("an amount off works like a percent off", () => {
    const r = discountedSale({ ...base, discount: 15, discountIsPercent: false, kind: "store" });
    expect([r.discount, r.netAmount, r.taxAmount, r.grossAmount]).toEqual([15, 85, 6.8, 91.8]);
  });

  it("net + tax always equals the total, with half-cents rounded up", () => {
    // 19.99 with 15% off = 2.9985 -> 3.00 off, 16.99 net; tax 7.25% = 1.2318 -> 1.23
    const r = discountedSale({
      price: 19.99,
      discount: 15,
      discountIsPercent: true,
      kind: "store",
      ratePercent: 7.25,
    });
    expect([r.discount, r.netAmount, r.taxAmount, r.grossAmount]).toEqual([3, 16.99, 1.23, 18.22]);
  });

  it("no discount is the plain add-tax result", () => {
    const r = discountedSale({ ...base, discount: 0, kind: "store" });
    const plain = addSalesTax(100, 8);
    expect([r.netAmount, r.taxAmount, r.grossAmount]).toEqual([
      plain.netAmount,
      plain.taxAmount,
      plain.grossAmount,
    ]);
  });

  it("100% off a store item is free; a manufacturer coupon still leaves the tax", () => {
    expect(discountedSale({ ...base, discount: 100, kind: "store" }).grossAmount).toBe(0);
    expect(discountedSale({ ...base, discount: 100, kind: "manufacturer" }).grossAmount).toBe(8);
  });

  it("rejects typos instead of clamping them", () => {
    expect(discountedSale({ ...base, discount: 120, kind: "store" }).valid).toBe(false);
    expect(
      discountedSale({ ...base, discount: 150, discountIsPercent: false, kind: "store" }).valid,
    ).toBe(false);
    expect(discountedSale({ ...base, discount: -5, kind: "store" }).valid).toBe(false);
    expect(discountedSale({ ...base, discount: Number.NaN, kind: "store" }).valid).toBe(false);
    expect(discountedSale({ ...base, price: -1, kind: "store" }).valid).toBe(false);
  });
});

describe("reverseTaxTable", () => {
  it("each row is removeSalesTax and adds up", () => {
    const rows = reverseTaxTable([100, 107.25, 54.13], 8.25);
    expect(rows[0]).toEqual({ total: 100, net: 92.38, tax: 7.62 });
    expect(rows[2]).toEqual({ total: 54.13, net: 50, tax: 4.13 });
    for (const r of rows) expect(round2(r.net + r.tax)).toBe(r.total);
  });
});
