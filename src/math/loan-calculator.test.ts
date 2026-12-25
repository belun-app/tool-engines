import { describe, expect, it } from "vitest";
import {
  LOAN_LIMITS,
  annuityPayment,
  calculateLoan,
  calculateLoanMonths,
  parseMoney,
  scheduleByYear,
  scheduleCsv,
  scheduleTsv,
  termToMonths,
} from "./loan-calculator.js";

const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

describe("annuity payments", () => {
  it("matches the standard amortization payment (200k, 6%, 30 y = $1,199.10)", () => {
    // r = 0.005, n = 360: P r (1+r)^n / ((1+r)^n - 1) = 1199.1011
    const r = calculateLoan(200_000, 6, 30);
    expect(r.monthlyPayment).toBe(1199.1);
    expect(r.months).toBe(360);
    expect(r.payments).toBe(360);
    expect(r.schedule).toHaveLength(360);
    // first month: interest 200000 * 0.005 = 1000, principal 199.10
    expect(r.schedule[0]).toEqual({
      period: 1,
      payment: 1199.1,
      principal: 199.1,
      interest: 1000,
      extra: 0,
      balance: 199_800.9,
    });
    expect(r.schedule[359].balance).toBe(0);
    expect(Math.abs(r.totalInterest - 231_676)).toBeLessThan(5);
    expect(r.totalPayment).toBeCloseTo(200_000 + r.totalInterest, 2);
    expect(r.withoutExtra).toBeNull();
  });

  it("agrees with Excel PMT: 1,000,000 at 20% for 36 months = 37,163.58", () => {
    // =PMT(20%/12; 36; -1000000) = 37 163,58
    const r = calculateLoanMonths(1_000_000, 20, 36);
    expect(r.monthlyPayment).toBe(37_163.58);
    expect(r.firstPayment).toBe(37_163.58);
    expect(Math.abs(r.lastPayment - 37_163.58)).toBeLessThan(0.5);
    expect(sum(r.schedule.map((e) => e.principal))).toBe(1_000_000);
  });

  it("divides evenly at 0% and settles the remainder on the last payment", () => {
    // 10000 / 12 = 833.33 ; 11 * 833.33 = 9166.63 ; last = 833.37
    const r = calculateLoan(10_000, 0, 1);
    expect(r.monthlyPayment).toBe(833.33);
    expect(r.totalInterest).toBe(0);
    expect(r.schedule[11].payment).toBe(833.37);
    expect(r.lastPayment).toBe(833.37);
    expect(r.totalPayment).toBe(10_000);
  });

  it("a shorter term costs a higher payment and less interest (3 vs 5 years)", () => {
    const five = calculateLoan(25_000, 6.5, 5);
    const three = calculateLoan(25_000, 6.5, 3);
    expect(five.monthlyPayment).toBe(489.15);
    expect(three.monthlyPayment).toBe(766.23);
    expect(three.totalInterest).toBeLessThan(five.totalInterest);
  });

  it("annuityPayment is the unrounded formula", () => {
    expect(annuityPayment(1200, 0, 12)).toBe(100);
    expect(annuityPayment(200_000, 0.005, 360)).toBeCloseTo(1199.1011, 4);
  });
});

describe("differentiated payments", () => {
  it("pays equal principal, so the payment falls every month", () => {
    const r = calculateLoanMonths(1_000_000, 20, 36, { type: "differentiated" });
    expect(r.type).toBe("differentiated");
    // 1,000,000 / 36 = 27,777.78 principal; first interest 1,000,000 × 20% / 12 = 16,666.67
    expect(r.firstPayment).toBe(44_444.45);
    expect(r.monthlyPayment).toBe(44_444.45);
    expect(r.schedule[1].payment).toBeLessThan(r.schedule[0].payment);
    expect(r.lastPayment).toBeLessThan(28_300);
    // Total interest = P × r × (n + 1) / 2 = 308,333.33 (rounding per month: within a few cents)
    expect(Math.abs(r.totalInterest - 308_333.33)).toBeLessThan(0.1);
    expect(sum(r.schedule.map((e) => e.principal))).toBe(1_000_000);
    expect(r.schedule[35].balance).toBe(0);
  });

  it("costs less interest than annuity on the same loan", () => {
    const a = calculateLoanMonths(1_000_000, 20, 36);
    const d = calculateLoanMonths(1_000_000, 20, 36, { type: "differentiated" });
    expect(d.totalInterest).toBeLessThan(a.totalInterest);
  });
});

describe("extra payments", () => {
  it("an extra every month shortens the term and reports the saving", () => {
    const r = calculateLoanMonths(1_000_000, 20, 36, { extraMonthly: 10_000 });
    expect(r.payments).toBe(27);
    expect(r.monthsSaved).toBe(9);
    expect(r.withoutExtra?.payments).toBe(36);
    expect(r.interestSaved).toBeGreaterThan(90_000);
    expect(r.interestSaved).toBe(
      Math.round(((r.withoutExtra?.totalInterest ?? 0) - r.totalInterest) * 100) / 100,
    );
    expect(r.schedule[0].extra).toBe(10_000);
    expect(r.totalPayment).toBeCloseTo(1_000_000 + r.totalInterest, 2);
    expect(r.schedule.at(-1)?.balance).toBe(0);
  });

  it("a one-off payment in 'payment' mode keeps the term and lowers the payment", () => {
    const r = calculateLoanMonths(1_000_000, 20, 36, {
      lumpSums: [{ month: 12, amount: 200_000 }],
      extraMode: "payment",
    });
    expect(r.payments).toBe(36);
    expect(r.monthsSaved).toBe(0);
    expect(r.schedule[11].extra).toBe(200_000);
    expect(r.schedule[12].payment).toBeLessThan(r.schedule[11].payment);
    // the new payment is the annuity on the balance over the 24 months left
    const r12 = r.schedule[11];
    expect(r.schedule[12].payment).toBe(
      Math.round(annuityPayment(r12.balance, 20 / 1200, 24) * 100) / 100,
    );
    expect(r.interestSaved).toBeGreaterThan(0);
    expect(r.schedule[35].balance).toBe(0);
  });

  it("the same one-off payment in 'term' mode keeps the payment and ends sooner", () => {
    const r = calculateLoanMonths(1_000_000, 20, 36, {
      lumpSums: [{ month: 12, amount: 200_000 }],
    });
    expect(r.schedule[12].payment).toBe(r.schedule[11].payment);
    expect(r.payments).toBeLessThan(36);
    const pay = calculateLoanMonths(1_000_000, 20, 36, {
      lumpSums: [{ month: 12, amount: 200_000 }],
      extraMode: "payment",
    });
    // Shortening the term saves more interest than lowering the payment.
    expect(r.interestSaved).toBeGreaterThan(pay.interestSaved);
  });

  it("differentiated, payment mode: the principal step is recomputed over the months left", () => {
    const r = calculateLoanMonths(120_000, 12, 12, {
      type: "differentiated",
      lumpSums: [{ month: 6, amount: 30_000 }],
      extraMode: "payment",
    });
    // 120,000 / 12 = 10,000; after month 6: 60,000 − 30,000 = 30,000 over 6 months = 5,000
    expect(r.schedule[5].balance).toBe(30_000);
    expect(r.schedule[6].principal).toBe(5_000);
    expect(r.payments).toBe(12);
  });

  it("an extra larger than the balance only pays off what is left", () => {
    const r = calculateLoanMonths(10_000, 5, 12, { lumpSums: [{ month: 1, amount: 1e9 }] });
    expect(r.payments).toBe(1);
    expect(r.schedule[0].balance).toBe(0);
    expect(r.totalPayment).toBe(Math.round((10_000 + r.totalInterest) * 100) / 100);
  });

  it("a one-off payment after the term is ignored", () => {
    const r = calculateLoanMonths(10_000, 5, 12, { lumpSums: [{ month: 13, amount: 500 }] });
    expect(r.withoutExtra).toBeNull();
    expect(r.totalExtra).toBe(0);
  });
});

describe("term", () => {
  it("whole months pass through; fractional months are refused", () => {
    expect(termToMonths(18, "months")).toEqual({ months: 18, rounded: false });
    expect(termToMonths(18.5, "months").months).toBeNaN();
  });

  it("years are converted and a rounded value is flagged", () => {
    expect(termToMonths(1.5, "years")).toEqual({ months: 18, rounded: false });
    expect(termToMonths(5.3, "years")).toEqual({ months: 64, rounded: true });
    expect(termToMonths(0, "years").months).toBeNaN();
  });

  it("calculateLoan still rounds a fractional number of years", () => {
    expect(calculateLoan(1000, 5, 1.5).months).toBe(18);
  });

  it("calculateLoanMonths needs whole months", () => {
    expect(calculateLoanMonths(1000, 5, 18.5).error).toBe("invalid-term");
    expect(calculateLoanMonths(1000, 5, 18).months).toBe(18);
  });
});

describe("invalid input and limits", () => {
  it("returns zeros and an error code", () => {
    const bad: Array<[number, number, number, string]> = [
      [0, 5, 10, "invalid-principal"],
      [-1, 5, 10, "invalid-principal"],
      [1000, -1, 10, "invalid-rate"],
      [1000, 5, 0, "invalid-term"],
      [1000, 5, -3, "invalid-term"],
      [1000, 5, 0.02, "invalid-term"], // rounds to 0 months
      [Number.NaN, 5, 10, "invalid-principal"],
      [1000, Number.POSITIVE_INFINITY, 10, "invalid-rate"],
      ["1000" as unknown as number, 5, 10, "invalid-principal"],
      [1000, 5, 51, "term-too-long"],
      [1000, 501, 10, "rate-too-high"],
      [2e12, 5, 10, "principal-too-large"],
    ];
    for (const [p, r, y, error] of bad) {
      const res = calculateLoan(p, r, y);
      expect(res.error, `${p} ${r} ${y}`).toBe(error);
      expect(res.schedule).toEqual([]);
      expect(res.monthlyPayment).toBe(0);
      expect(res.payments).toBe(0);
    }
  });

  it("caps the term at 600 months (50 years)", () => {
    expect(LOAN_LIMITS.maxMonths).toBe(600);
    expect(calculateLoanMonths(1000, 5, 600).payments).toBe(600);
    expect(calculateLoanMonths(1000, 5, 601).error).toBe("term-too-long");
    expect(calculateLoan(1000, 5, 1000).schedule).toHaveLength(0);
  });

  it("rejects a negative or non-numeric extra payment", () => {
    expect(calculateLoanMonths(1000, 5, 12, { extraMonthly: -5 }).error).toBe("invalid-extra");
    expect(calculateLoanMonths(1000, 5, 12, { lumpSums: [{ month: 0, amount: 100 }] }).error).toBe(
      "invalid-extra",
    );
  });

  it("the highest allowed rate and term still give finite numbers", () => {
    const r = calculateLoanMonths(1e12, 500, 600);
    expect(Number.isFinite(r.monthlyPayment)).toBe(true);
    expect(r.schedule.at(-1)?.balance).toBe(0);
  });

  it("has no error field on success", () => {
    expect(calculateLoan(1000, 5, 1)).not.toHaveProperty("error");
  });
});

describe("parseMoney", () => {
  it("reads '25,000' as twenty-five thousand on a Russian page and says so", () => {
    expect(parseMoney("25,000", "ru")).toEqual({ ok: true, value: 25_000, grouped: true });
    expect(parseMoney("25.000", "ru")).toEqual({ ok: true, value: 25_000, grouped: true });
  });

  it("EN already reads '25,000' as grouping, so nothing is flagged", () => {
    expect(parseMoney("25,000", "en")).toEqual({ ok: true, value: 25_000, grouped: false });
    expect(parseMoney("$25,000", "en")).toEqual({ ok: true, value: 25_000, grouped: false });
  });

  it("keeps kopecks, spaces and full grouping as parseDecimal reads them", () => {
    expect(parseMoney("25,50", "ru")).toEqual({ ok: true, value: 25.5, grouped: false });
    expect(parseMoney("1 000 000", "ru")).toEqual({ ok: true, value: 1_000_000, grouped: false });
    expect(parseMoney("0,500", "ru")).toEqual({ ok: true, value: 0.5, grouped: false });
    expect(parseMoney("abc", "ru")).toEqual({ ok: false, error: "invalid" });
    expect(parseMoney("", "en")).toEqual({ ok: false, error: "empty" });
  });
});

describe("schedule tables", () => {
  const r = calculateLoanMonths(12_000, 12, 24, { lumpSums: [{ month: 3, amount: 1000 }] });

  it("sums by loan year, the balance at the year's end", () => {
    const years = scheduleByYear(r.schedule);
    expect(years).toHaveLength(Math.ceil(r.payments / 12));
    expect(years[0].year).toBe(1);
    expect(years[0].extra).toBe(1000);
    expect(years[0].balance).toBe(r.schedule[11].balance);
    expect(sum(years.map((y) => y.interest))).toBe(r.totalInterest);
    expect(sum(years.map((y) => y.principal + y.extra))).toBe(12_000);
  });

  it("writes CSV with dots on EN and semicolons with decimal commas on RU", () => {
    const headers = ["Month", "Payment", "Principal", "Interest", "Extra", "Balance"] as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const en = scheduleCsv(r.schedule, { headers, lang: "en" }).split("\r\n");
    expect(en[0]).toBe("Month,Payment,Principal,Interest,Extra,Balance");
    expect(en[1]).toBe(
      `1,${r.schedule[0].payment.toFixed(2)},${r.schedule[0].principal.toFixed(2)},120.00,0.00,${r.schedule[0].balance.toFixed(2)}`,
    );
    expect(en).toHaveLength(r.payments + 2); // header, rows, trailing newline
    const ru = scheduleCsv(r.schedule, { headers, lang: "ru" }).split("\r\n");
    expect(ru[1]).toMatch(/^1;\d+,\d\d;\d+,\d\d;120,00;0,00;\d+,\d\d$/);
  });

  it("drops the Extra column when nothing extra was paid; TSV uses tabs", () => {
    const plain = calculateLoanMonths(1200, 0, 12);
    const tsv = scheduleTsv(plain.schedule, {
      headers: ["Month", "Payment", "Principal", "Interest", "Extra", "Balance"],
      lang: "en",
    }).split("\r\n");
    expect(tsv[0]).toBe("Month\tPayment\tPrincipal\tInterest\tBalance");
    expect(tsv[1]).toBe("1\t100.00\t100.00\t0.00\t1100.00");
    expect(tsv).toHaveLength(13);
  });
});
