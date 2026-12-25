import { describe, expect, it } from "vitest";
import { calculateLoanMonths } from "./loan-calculator.js";
import {
  type MortgageErrorCode,
  type MortgageInput,
  type MortgageTableOptions,
  calculateMortgage,
  mortgageCsv,
  mortgageRows,
  mortgageTsv,
} from "./mortgage-calculator.js";

const base: MortgageInput = {
  homePrice: 400_000,
  downPayment: 80_000,
  annualRatePct: 6.5,
  years: 30,
};

describe("calculateMortgage", () => {
  it("computes principal and interest on the loan amount", () => {
    // loan 320 000, r = 0.065/12, n = 360 -> 2022.62
    const r = calculateMortgage(base);
    expect(r.loanAmount).toBe(320_000);
    expect(r.downPaymentPercent).toBe(20);
    expect(r.monthlyPrincipalInterest).toBe(2022.62);
    expect(r.months).toBe(360);
    expect(r.schedule[359].balance).toBe(0);
    expect(r.monthlyPmi).toBe(0);
    expect(r.monthlyTotal).toBe(2022.62);
    // ~ 360 * 2022.62 - 320000 = 408 143
    expect(Math.abs(r.totalInterest - 408_143)).toBeLessThan(5);
  });

  it("adds tax, insurance, HOA and PMI below 20% down", () => {
    // 10% down: loan 360 000 ; PMI 0.5%: 360000 * 0.005 / 12 = 150
    // tax 4800/12 = 400, insurance 1200/12 = 100, HOA 50
    const r = calculateMortgage({
      ...base,
      downPayment: 40_000,
      annualPropertyTax: 4800,
      annualHomeInsurance: 1200,
      monthlyHoa: 50,
      pmiAnnualRatePct: 0.5,
    });
    expect(r.downPaymentPercent).toBe(10);
    expect(r.monthlyPmi).toBe(150);
    expect(r.monthlyPropertyTax).toBe(400);
    expect(r.monthlyHomeInsurance).toBe(100);
    expect(r.monthlyHoa).toBe(50);
    expect(r.monthlyTotal).toBeCloseTo(r.monthlyPrincipalInterest + 700, 2);
  });

  it("ends PMI once the balance is scheduled to reach 78% of the home's value", () => {
    // Loan 360 000 on a 400 000 home: 78% is 312 000. With 2275.44 a month at 6.5% the
    // balance first falls to or below it after payment 109 (311 822), so PMI is in 109 payments.
    const r = calculateMortgage({
      ...base,
      downPayment: 40_000,
      annualPropertyTax: 4800,
      annualHomeInsurance: 1200,
      pmiAnnualRatePct: 0.5,
    });
    expect(r.pmiMonths).toBe(109);
    expect(r.pmiEnd).toBe("ltv78");
    expect(r.schedule[107].balance).toBeGreaterThan(312_000);
    expect(r.schedule[108].balance).toBeLessThanOrEqual(312_000);
    expect(r.totalPmi).toBe(16_350); // 150 * 109
    expect(r.monthlyTotal).toBeCloseTo(r.monthlyPrincipalInterest + 650, 2);
    expect(r.monthlyTotalAfterPmi).toBeCloseTo(r.monthlyPrincipalInterest + 500, 2);
  });

  it("ends PMI at the midpoint of the term when 78% comes later", () => {
    // 3% down at 10%: the balance reaches 78% of 400 000 only after payment 187, so the
    // midpoint rule stops PMI after payment 180.
    const r = calculateMortgage({
      ...base,
      downPayment: 12_000,
      annualRatePct: 10,
      pmiAnnualRatePct: 0.6,
    });
    expect(r.schedule[179].balance).toBeGreaterThan(312_000);
    expect(r.pmiMonths).toBe(180);
    expect(r.pmiEnd).toBe("midpoint");
    // 388 000 * 0.6% / 12 = 194
    expect(r.monthlyPmi).toBe(194);
    expect(r.totalPmi).toBe(34_920);
  });

  it("drops PMI at exactly 20% down", () => {
    const r = calculateMortgage({ ...base, pmiAnnualRatePct: 0.5 });
    expect(r.monthlyPmi).toBe(0);
    expect(r.pmiMonths).toBe(0);
    expect(r.totalPmi).toBe(0);
    expect(r.pmiEnd).toBe("");
    expect(r.monthlyTotalAfterPmi).toBe(r.monthlyTotal);
    expect(r.monthlyHoa).toBe(0);
  });

  it("handles a 0% rate", () => {
    const r = calculateMortgage({ ...base, annualRatePct: 0, years: 10 });
    // 320000 / 120 = 2666.666 -> 2666.67
    expect(r.monthlyPrincipalInterest).toBe(2666.67);
    expect(r.totalInterest).toBe(0);
    expect(r.totalPrincipalInterest).toBe(320_000);
  });

  it("matches the loan calculator for the principal and interest", () => {
    const r = calculateMortgage({ ...base, type: "differentiated" });
    const loan = calculateLoanMonths(320_000, 6.5, 360, { type: "differentiated" });
    expect(r.type).toBe("differentiated");
    expect(r.firstPayment).toBe(loan.firstPayment);
    expect(r.lastPayment).toBe(loan.lastPayment);
    expect(r.totalInterest).toBe(loan.totalInterest);
    // 320 000 / 360 = 888.89 principal + 320 000 × 6.5% / 12 = 1733.33 interest
    expect(r.firstPayment).toBe(2622.22);
    expect(r.monthlyTotal).toBe(2622.22);
  });
});

describe("calculateMortgage: invalid input is named, not silently empty", () => {
  const cases: Array<[Partial<MortgageInput>, MortgageErrorCode]> = [
    [{ homePrice: 0 }, "invalid-price"],
    [{ homePrice: Number.NaN }, "invalid-price"],
    [{ homePrice: 1e20 }, "price-too-large"],
    [{ downPayment: -1 }, "invalid-down"],
    [{ downPayment: Number.NaN }, "invalid-down"],
    [{ downPayment: 500_000 }, "down-too-large"],
    [{ downPayment: 400_000 }, "no-loan"],
    [{ annualRatePct: -5 }, "invalid-rate"],
    [{ annualRatePct: Number.NaN }, "invalid-rate"],
    [{ annualRatePct: 501 }, "rate-too-high"],
    [{ years: 0 }, "invalid-term"],
    [{ years: 0.01 }, "invalid-term"],
    [{ years: 1000 }, "term-too-long"],
    [{ annualPropertyTax: -100 }, "invalid-cost"],
    [{ annualHomeInsurance: Number.NaN }, "invalid-cost"],
    [{ monthlyHoa: -1 }, "invalid-cost"],
    [{ pmiAnnualRatePct: -0.5 }, "invalid-pmi"],
    [{ pmiAnnualRatePct: 11 }, "invalid-pmi"],
    [{ extraMonthly: -1 }, "invalid-extra"],
    [{ lumpSums: [{ month: 1, amount: -1 }] }, "invalid-extra"],
    [{ lumpSums: [{ month: 0, amount: 1000 }] }, "lump-month"],
    // A one-off amount with the month field cleared asks for the month.
    [{ lumpSums: [{ month: Number.NaN, amount: 1000 }] }, "lump-month"],
    [{ lumpSums: [{ month: 361, amount: 1000 }] }, "lump-month"],
    [{ grant: { amount: -1, month: 0 } }, "invalid-grant"],
    [{ grant: { amount: 1000, month: 361 } }, "grant-month"],
    [{ grant: { amount: 1000, month: 1.5 } }, "grant-month"],
    [{ downPayment: 300_000, grant: { amount: 100_000, month: 0 } }, "no-loan"],
    // The grant pushes the down payment over the price: a separate message from down > price.
    [{ downPayment: 300_000, grant: { amount: 150_000, month: 0 } }, "grant-too-large"],
    [{ insuranceRatePct: -1 }, "invalid-insurance"],
    [{ insuranceRatePct: 0.5, insuranceCoverPct: 90 }, "invalid-insurance"],
  ];
  it.each(cases)("%o → %s", (patch, code) => {
    const r = calculateMortgage({ ...base, ...patch });
    expect(r.error).toBe(code);
    expect(r.months).toBe(0);
    expect(r.monthlyTotal).toBe(0);
    expect(r.schedule).toEqual([]);
  });

  it("accepts the edges of the limits", () => {
    expect(calculateMortgage({ ...base, years: 50 }).months).toBe(600);
    expect(calculateMortgage({ ...base, annualRatePct: 500 }).error).toBeUndefined();
    expect(calculateMortgage({ ...base, homePrice: 1e12, downPayment: 0 }).error).toBeUndefined();
    // An empty one-off (amount 0) needs no month.
    const noLump = calculateMortgage({ ...base, lumpSums: [{ month: Number.NaN, amount: 0 }] });
    expect(noLump.error).toBeUndefined();
  });
});

describe("calculateMortgage: extra payments", () => {
  // $350,000, 10% down at 7% for 30 years, PMI 0.5%: the page's opening example.
  const ex: MortgageInput = {
    homePrice: 350_000,
    downPayment: 35_000,
    annualRatePct: 7,
    years: 30,
    annualPropertyTax: 3500,
    annualHomeInsurance: 1500,
    pmiAnnualRatePct: 0.5,
  };

  it("computes the opening example", () => {
    const r = calculateMortgage(ex);
    expect(r.monthlyPrincipalInterest).toBe(2095.7);
    expect(r.monthlyPmi).toBe(131.25);
    expect(r.monthlyTotal).toBe(2643.62);
    expect(r.monthlyTotalAfterPmi).toBe(2512.37);
    expect(r.pmiMonths).toBe(115);
    expect(r.pmiEnd).toBe("ltv78");
    // Without extra payments the borrower may still ask at 80% (12 U.S.C. 4902(a)).
    expect(r.pmiRequestMonth).toBe(101);
    expect(r.schedule[99].balance).toBeGreaterThan(280_000);
    expect(r.schedule[100].balance).toBeLessThanOrEqual(280_000);
    expect(r.paymentAfterPmi).toBe(2512.37);
  });

  it("charges PMI on 19.99% down: the loan is above 80% of the price", () => {
    const r = calculateMortgage({ ...ex, downPayment: 69_965 });
    expect(r.downPaymentPercent).toBe(20);
    expect(r.monthlyPmi).toBeGreaterThan(0);
    expect(calculateMortgage({ ...ex, downPayment: 70_000 }).monthlyPmi).toBe(0);
  });

  it("'lower the payment' reports the lower payment once PMI ends", () => {
    const r = calculateMortgage({ ...ex, extraMonthly: 200, extraMode: "payment" });
    const next = r.schedule[r.pmiMonths].payment;
    expect(next).toBeLessThan(r.monthlyPrincipalInterest);
    expect(r.paymentAfterPmi).toBe(Math.round((next + 291.67 + 125) * 100) / 100);
    expect(r.paymentAfterPmi).toBeLessThan(r.monthlyTotalAfterPmi);
  });

  it("$200 a month extra shortens the loan, keeps PMI's automatic end, brings 80% forward", () => {
    const r = calculateMortgage({ ...ex, extraMonthly: 200 });
    expect(r.payments).toBe(278);
    expect(r.monthsSaved).toBe(82);
    expect(r.interestSaved).toBe(118_408.41);
    expect(r.withoutExtra).toEqual({ totalInterest: 439_455.48, payments: 360 });
    // The 78% date follows the initial schedule (12 U.S.C. 4902(b)).
    expect(r.pmiMonths).toBe(115);
    // The actual balance reaches 80% of 350 000 (280 000) after payment 64.
    expect(r.pmiRequestMonth).toBe(64);
    expect(r.schedule[62].balance).toBeGreaterThan(280_000);
    expect(r.schedule[63].balance).toBeLessThanOrEqual(280_000);
  });

  it("charges PMI only while the loan lasts", () => {
    const r = calculateMortgage({ ...ex, lumpSums: [{ month: 10, amount: 400_000 }] });
    expect(r.payments).toBe(10);
    expect(r.pmiMonths).toBe(10);
    expect(r.totalPmi).toBe(1312.5);
  });

  it("'lower the payment' keeps the term", () => {
    const r = calculateMortgage({
      ...ex,
      lumpSums: [{ month: 12, amount: 50_000 }],
      extraMode: "payment",
    });
    expect(r.payments).toBe(360);
    expect(r.schedule[12].payment).toBeLessThan(r.schedule[11].payment);
  });
});

describe("calculateMortgage: grant and insurance", () => {
  // 7 000 000 ₽ flat, 20% down, 19% for 25 years: the RU page's example.
  const ru: MortgageInput = {
    homePrice: 7_000_000,
    downPayment: 1_400_000,
    annualRatePct: 19,
    years: 25,
  };

  it("computes the RU example", () => {
    const r = calculateMortgage(ru);
    expect(r.loanAmount).toBe(5_600_000);
    expect(r.monthlyPrincipalInterest).toBe(89_470.08);
    expect(r.totalInterest).toBe(21_241_040.44);
  });

  it("a grant at purchase lowers the loan and counts toward the down payment", () => {
    const r = calculateMortgage({ ...ru, grant: { amount: 728_921.9, month: 0 } });
    expect(r.grantAtPurchase).toBe(728_921.9);
    expect(r.loanAmount).toBe(4_871_078.1);
    expect(r.downPaymentPercent).toBe(30.4);
    expect(r.totalExtra).toBe(0);
  });

  it("a later grant is an extra payment in that month", () => {
    const r = calculateMortgage({ ...ru, grant: { amount: 728_921.9, month: 12 } });
    expect(r.schedule[11].extra).toBe(728_921.9);
    expect(r.payments).toBe(138);
    expect(r.interestSaved).toBe(13_834_051.76);
    const byPayment = calculateMortgage({
      ...ru,
      grant: { amount: 728_921.9, month: 12 },
      extraMode: "payment",
    });
    expect(byPayment.payments).toBe(300);
    expect(byPayment.schedule[12].payment).toBeLessThan(89_470.08);
  });

  it("insurance is charged yearly on the balance at the start of the year", () => {
    const r = calculateMortgage({ ...ru, insuranceRatePct: 0.5, insuranceCoverPct: 110 });
    // Year 1: 5 600 000 × 110% × 0.5% = 30 800.
    expect(r.insuranceByYear[0]).toBe(30_800);
    // Year 2: on the balance after payment 12.
    const b12 = r.schedule[11].balance;
    expect(r.insuranceByYear[1]).toBe(Math.round(b12 * 1.1 * 0.005 * 100) / 100);
    expect(r.insuranceByYear).toHaveLength(25);
    expect(r.insuranceByYear[24]).toBeLessThan(r.insuranceByYear[0] / 5);
    const sum = r.insuranceByYear.reduce((a, b) => a + b, 0);
    expect(r.totalInsurance).toBeCloseTo(sum, 2);
    // The bank's payment itself does not change.
    expect(r.monthlyPrincipalInterest).toBe(89_470.08);
  });

  it("insurance stops when an early payoff ends the loan", () => {
    const r = calculateMortgage({
      ...ru,
      insuranceRatePct: 0.5,
      grant: { amount: 728_921.9, month: 12 },
    });
    expect(r.insuranceByYear).toHaveLength(Math.ceil(138 / 12));
  });
});

describe("mortgageRows / mortgageCsv / mortgageTsv", () => {
  const r = calculateMortgage({
    homePrice: 7_000_000,
    downPayment: 1_400_000,
    annualRatePct: 19,
    years: 25,
    insuranceRatePct: 0.5,
  });
  const headers: MortgageTableOptions["headers"] = [
    "Год",
    "Платёж",
    "Основной долг",
    "Проценты",
    "Досрочно",
    "Страховка",
    "Остаток",
  ];

  it("places the premium in the first month of each loan year", () => {
    const rows = mortgageRows(r, "monthly");
    expect(rows).toHaveLength(300);
    expect(rows[0].insurance).toBe(28_000);
    expect(rows[1].insurance).toBe(0);
    expect(rows[12].insurance).toBe(r.insuranceByYear[1]);
    const years = mortgageRows(r, "yearly");
    expect(years).toHaveLength(25);
    expect(years[1].insurance).toBe(r.insuranceByYear[1]);
    expect(years[24].balance).toBe(0);
  });

  it("writes RU CSV with ';', decimal commas and only the columns in use", () => {
    const csv = mortgageCsv(mortgageRows(r, "yearly").slice(0, 2), { headers, lang: "ru" });
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe("Год;Платёж;Основной долг;Проценты;Страховка;Остаток");
    expect(lines[1]).toMatch(/^1;1073640,96;\d+,\d\d;\d+,\d\d;28000,00;\d+,\d\d$/);
  });

  it("writes EN TSV without the insurance column when there is none", () => {
    const plain = calculateMortgage(base);
    const tsv = mortgageTsv(mortgageRows(plain, "yearly"), {
      headers: ["Year", "Payment", "Principal", "Interest", "Extra", "Insurance", "Balance"],
      lang: "en",
    });
    const lines = tsv.split("\r\n");
    expect(lines[0]).toBe("Year\tPayment\tPrincipal\tInterest\tBalance");
    expect(lines).toHaveLength(31);
    expect(lines[30].endsWith("\t0.00")).toBe(true);
  });
});
