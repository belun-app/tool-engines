import { describe, expect, it } from "vitest";
import {
  MAX_YEARS,
  RU_KEY_RATE_MAX,
  calculateCompoundInterest,
  depositTax,
  errorField,
  yearsToDouble,
} from "./compound-interest-calculator.js";

const cents = (n: number) => Math.round(n * 100) / 100;

describe("calculateCompoundInterest", () => {
  it("matches P(1 + r/n)^(nt) for annual compounding", () => {
    // 1000 * 1.05^10 = 1628.894627
    const r = calculateCompoundInterest(1000, 5, 10, 1);
    expect(r.finalAmount).toBe(1628.89);
    expect(r.totalDeposits).toBe(1000);
    expect(r.totalInterest).toBe(628.89);
    expect(r.months).toBe(120);
    expect(r.schedule).toHaveLength(10);
  });

  it("matches the closed form for monthly, quarterly and daily compounding", () => {
    expect(calculateCompoundInterest(1000, 5, 10, 12).finalAmount).toBe(
      cents(1000 * (1 + 0.05 / 12) ** 120),
    ); // 1647.01
    expect(calculateCompoundInterest(5000, 6, 3, 4).finalAmount).toBe(
      cents(5000 * (1 + 0.06 / 4) ** 12),
    ); // 5978.09
    expect(calculateCompoundInterest(1000, 8, 2, 365).finalAmount).toBe(
      cents(1000 * (1 + 0.08 / 365) ** 730),
    ); // 1173.49
  });

  it("adds end-of-month contributions like an ordinary annuity", () => {
    // monthly compounding, i = 0.05/12: FV = 1000(1+i)^120 + 100((1+i)^120 - 1)/i = 17175.24
    const i = 0.05 / 12;
    const expected = 1000 * (1 + i) ** 120 + (100 * ((1 + i) ** 120 - 1)) / i;
    const r = calculateCompoundInterest(1000, 5, 10, 12, 100);
    expect(r.finalAmount).toBe(cents(expected));
    expect(r.totalDeposits).toBe(1000 + 100 * 120);
    expect(r.totalInterest).toBe(cents(r.finalAmount - r.totalDeposits));
  });

  it("allows a zero principal with contributions", () => {
    const r = calculateCompoundInterest(0, 0, 1, 12, 50);
    expect(r.finalAmount).toBe(600);
    expect(r.totalInterest).toBe(0);
  });

  it("returns principal unchanged at 0%", () => {
    expect(calculateCompoundInterest(1234.56, 0, 5, 12).finalAmount).toBe(1234.56);
  });

  it("builds a yearly schedule whose rows add up", () => {
    const r = calculateCompoundInterest(1000, 10, 2, 1, 0);
    // year 1: 1000 -> 1100 ; year 2: -> 1210
    expect(r.schedule).toEqual([
      { year: 1, deposits: 1000, interest: 100, balance: 1100 },
      { year: 2, deposits: 0, interest: 110, balance: 1210 },
    ]);
  });

  it("adds a partial final year for fractional terms", () => {
    const r = calculateCompoundInterest(1000, 12, 1.5, 12);
    expect(r.months).toBe(18);
    expect(r.schedule.map((s) => s.year)).toEqual([1, 2]);
    expect(r.finalAmount).toBe(cents(1000 * 1.01 ** 18));
  });

  it("returns the empty result for invalid input", () => {
    const bad: Array<[number, number, number, number, number?]> = [
      [-1, 5, 10, 12],
      [1000, -100, 10, 12], // a negative rate above −100 % is calculated
      [1000, 5, 0, 12],
      [1000, 5, -1, 12],
      [1000, 5, 10, 0],
      [1000, 5, 10, 12, -10],
      [0, 5, 10, 12, 0],
      [Number.NaN, 5, 10, 12],
      [1000, 5, Number.POSITIVE_INFINITY, 12],
      [1000, 5, 0.01, 12], // rounds to 0 months
    ];
    for (const args of bad) {
      const r = calculateCompoundInterest(...args);
      expect(r).toMatchObject({
        finalAmount: 0,
        totalDeposits: 0,
        totalInterest: 0,
        months: 0,
        schedule: [],
      });
      expect(r.error).not.toBeNull();
    }
  });
});

describe("a reason for every rejected input", () => {
  const code = (...args: Parameters<typeof calculateCompoundInterest>) =>
    calculateCompoundInterest(...args).error;

  it("names the field and the problem", () => {
    expect(code(Number.NaN, 5, 10, 12)).toBe("principal-invalid");
    expect(code(-1000, 5, 10, 12)).toBe("principal-negative");
    expect(code(1000, Number.NaN, 10, 12)).toBe("rate-invalid");
    expect(code(1000, 5, Number.NaN, 12)).toBe("term-invalid");
    expect(code(1000, 5, 0, 12)).toBe("term-too-short");
    expect(code(1000, 5, -3, 12)).toBe("term-too-short");
    expect(code(1000, 5, 10, 12, Number.NaN)).toBe("contribution-invalid");
    expect(code(1000, 5, 10, 12, -50)).toBe("contribution-negative");
    expect(code(0, 5, 10, 12, 0)).toBe("nothing-to-grow");
    expect(code(1000, 5, 10, 12, 0, { inflationPct: Number.NaN })).toBe("inflation-invalid");
    expect(code(1000, 5, 10, 12, 0, { inflationPct: -100 })).toBe("inflation-invalid");
  });

  it("reports the first wrong field in the order of the form", () => {
    expect(code(-1, Number.NaN, 0, 12, -5)).toBe("principal-negative");
    expect(code(1000, Number.NaN, 0, 12, -5)).toBe("rate-invalid");
    expect(code(1000, 5, 0, 12, -5)).toBe("term-too-short");
  });

  it("maps each code to its input field", () => {
    expect(errorField("principal-negative")).toBe("principal");
    expect(errorField("nothing-to-grow")).toBe("principal");
    expect(errorField("rate-too-low")).toBe("rate");
    expect(errorField("term-too-long")).toBe("years");
    expect(errorField("contribution-invalid")).toBe("contribution");
    expect(errorField("inflation-invalid")).toBe("inflation");
    expect(errorField("overflow")).toBeNull();
    expect(errorField(null)).toBeNull();
  });
});

describe("inflation and doubling time", () => {
  it("gives the final amount in today's money", () => {
    const r = calculateCompoundInterest(10000, 7, 10, 12, 0, { inflationPct: 3 });
    expect(r.finalAmount).toBe(20096.61);
    expect(r.realFinalAmount).toBe(cents(20096.61 / 1.03 ** 10));
    expect(calculateCompoundInterest(10000, 7, 10, 12).realFinalAmount).toBeNull();
    // Over a fractional term the discount uses the same whole months as the growth.
    const half = calculateCompoundInterest(1000, 0, 2.5, 12, 0, { inflationPct: 10 });
    expect(half.realFinalAmount).toBe(cents(1000 / 1.1 ** 2.5));
  });

  it("a deposit that matches inflation keeps its value", () => {
    const r = calculateCompoundInterest(100000, 8, 5, 1, 0, { inflationPct: 8 });
    expect(r.realFinalAmount).toBe(100000);
  });

  it("counts the years to double", () => {
    // 1.07^t = 2 → t = ln 2 / ln 1.07 = 10.24
    expect(yearsToDouble(7, 1)).toBeCloseTo(10.2448, 3);
    const monthly = yearsToDouble(12, 12) ?? 0;
    expect(calculateCompoundInterest(1, 12, monthly, 12).months).toBe(70);
    expect((1 + 0.12 / 12) ** (12 * monthly)).toBeCloseTo(2, 10);
    expect(yearsToDouble(0, 12)).toBeNull();
    expect(yearsToDouble(-3, 12)).toBeNull();
  });
});

describe("negative rates, limits, contribution timing and tax", () => {
  it("calculates a negative rate above −100 %", () => {
    const r = calculateCompoundInterest(10000, -3, 5, 12);
    expect(r.error).toBeNull();
    expect(r.finalAmount).toBe(8605.46);
    expect(calculateCompoundInterest(10000, -100, 5, 12).error).toBe("rate-too-low");
  });

  it("explains a term under half a month and refuses more than 100 years", () => {
    expect(calculateCompoundInterest(10000, 5, 0.04, 12).error).toBe("term-too-short");
    // Refused up front: no schedule is built for the 100,000 years.
    const r = calculateCompoundInterest(1000, 5, 100000, 12);
    expect(r.error).toBe("term-too-long");
    expect(r.schedule).toEqual([]);
    expect(calculateCompoundInterest(1000, 5, MAX_YEARS, 12).schedule).toHaveLength(MAX_YEARS);
  });

  it("reports overflow instead of Infinity", () => {
    expect(calculateCompoundInterest(1e300, 50, 100, 12).error).toBe("overflow");
    expect(calculateCompoundInterest(1000, 1_000_000, 100, 12).error).toBe("overflow");
  });

  it("monthly contributions are unchanged by the new options", () => {
    expect(calculateCompoundInterest(10000, 7, 10, 12, 500).finalAmount).toBe(106639.02);
    expect(
      calculateCompoundInterest(10000, 7, 10, 12, 500, { contributionEvery: 1 }).finalAmount,
    ).toBe(106639.02);
  });

  it("contributes quarterly or yearly at the end of the period", () => {
    // 0 % rate: only the count of contributions matters.
    const q = calculateCompoundInterest(0, 0, 1, 12, 1000, { contributionEvery: 3 });
    expect(q.totalDeposits).toBe(4000);
    const y = calculateCompoundInterest(1000, 10, 2, 1, 1000, { contributionEvery: 12 });
    // 1000 → 1100 + 1000 = 2100 → 2310 + 1000 = 3310
    expect(y.finalAmount).toBe(3310);
    expect(y.totalDeposits).toBe(3000);
  });

  it("a contribution at the start of the period earns that period's interest", () => {
    const end = calculateCompoundInterest(0, 10, 1, 1, 1000, { contributionEvery: 12 });
    const start = calculateCompoundInterest(0, 10, 1, 1, 1000, {
      contributionEvery: 12,
      contributionTiming: "start",
    });
    expect(end.finalAmount).toBe(1000);
    expect(start.finalAmount).toBe(1100);
  });

  it("returns the effective annual rate (APY)", () => {
    expect(calculateCompoundInterest(1000, 5, 1, 365).effectiveRate).toBeCloseTo(5.1267, 3);
    expect(calculateCompoundInterest(1000, 12, 1, 12).effectiveRate).toBeCloseTo(12.6825, 3);
  });
});

describe("depositTax (Russian NDFL on deposit interest)", () => {
  it("taxes only interest above 1 000 000 × key rate, at 13 %", () => {
    const r = calculateCompoundInterest(3_000_000, 16, 1, 12);
    const tax = depositTax(r.schedule, 16);
    expect(tax.allowance).toBe(160000);
    const interest = r.schedule[0].interest;
    expect(tax.totalTax).toBeCloseTo((interest - 160000) * 0.13, 1);
    expect(tax.netInterest).toBeCloseTo(interest - tax.totalTax, 1);
  });

  it("the current year's key rate gives the 160 000 ₽ allowance of 2026", () => {
    expect(RU_KEY_RATE_MAX.year).toBeGreaterThanOrEqual(2026);
    const r = calculateCompoundInterest(100000, 16, 1, 12);
    expect(depositTax(r.schedule, RU_KEY_RATE_MAX.ratePct).allowance).toBe(
      RU_KEY_RATE_MAX.ratePct * 10000,
    );
  });

  it("is zero below the allowance", () => {
    const r = calculateCompoundInterest(100000, 16, 1, 12);
    expect(depositTax(r.schedule, 16).totalTax).toBe(0);
  });

  it("uses 15 % on the part above 2.4 million", () => {
    const tax = depositTax([{ year: 1, deposits: 0, interest: 3_000_000, balance: 0 }], 10);
    // taxable 2 900 000: 2 400 000 × 13 % + 500 000 × 15 %
    expect(tax.totalTax).toBe(312000 + 75000);
  });
});
