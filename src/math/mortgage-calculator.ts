import {
  type AmortizationEntry,
  type ExtraMode,
  LOAN_LIMITS,
  type LumpSum,
  type PaymentType,
  calculateLoanMonths,
  scheduleByYear,
} from "./loan-calculator.js";

/**
 * Fixed-rate mortgage from home price, down payment, rate and term: the loan schedule of
 * `math/loan-calculator` (equal or declining payments, extra payments that shorten the term or
 * lower the payment) plus what a mortgage adds on top.
 *
 * - US costs: property tax, home insurance and HOA (flat monthly amounts) and PMI. PMI ends the
 *   way the Homeowners Protection Act ends it automatically: once the balance is scheduled to
 *   reach 78% of the home's original value, or after the payment at the midpoint of the term,
 *   whichever comes first (12 U.S.C. § 4902(b)–(c); CFPB, "When can I remove PMI from my
 *   loan?"). The test uses the initial schedule, so extra payments do not move it. The
 *   borrower may ask to cancel earlier, once the balance reaches 80% (§ 4902(a)): that
 *   payment is `pmiRequestMonth`, and extra payments bring it forward. PMI applies while the
 *   loan is above 80% of the price. The home price stands in for the original value.
 * - A grant (Russian maternity capital) paid with the down payment (month 0) or later as an
 *   extra payment.
 * - Insurance charged once a year as a percentage of the balance at the start of that loan
 *   year (optionally of the balance plus a margin), the way Russian banks require the pledge
 *   and life to be insured.
 */

/** One month of the schedule: payment, principal, interest, extra payment and balance. */
export type MortgageAmortizationEntry = AmortizationEntry;

export type { ExtraMode, LumpSum, PaymentType };

export interface MortgageGrant {
  amount: number;
  /** 0: paid with the down payment, lowering the loan. 1…: an extra payment in that month. */
  month: number;
}

export interface MortgageInput {
  /** Purchase price of the home */
  homePrice: number;
  /** Down payment, in the same currency as homePrice (not a percentage) */
  downPayment: number;
  /** Annual mortgage interest rate as a percentage (e.g. 6.5 for 6.5%) */
  annualRatePct: number;
  /** Loan term in years; rounded to whole months (max 50 years). */
  years: number;
  /** Annual property tax, in currency (0 if unknown) */
  annualPropertyTax?: number;
  /** Annual homeowners insurance, in currency (0 if unknown) */
  annualHomeInsurance?: number;
  /** Monthly HOA / condo fees, in currency (0 if none) */
  monthlyHoa?: number;
  /** Annual private mortgage insurance rate, as a percentage of the loan amount; only applied when the down payment is below 20% */
  pmiAnnualRatePct?: number;
  /** "annuity" (equal payments, default) or "differentiated" (equal principal). */
  type?: PaymentType;
  /** Extra principal paid every month, from month 1. */
  extraMonthly?: number;
  /** One-off extra payments. */
  lumpSums?: LumpSum[];
  /** What the extra payments reduce: "term" (default) or "payment". */
  extraMode?: ExtraMode;
  /** A grant such as maternity capital. */
  grant?: MortgageGrant;
  /** Insurance, % a year of the balance at the start of each loan year. */
  insuranceRatePct?: number;
  /** The sum insured as % of the balance, e.g. 110 when the bank wants balance + 10%. Default 100. */
  insuranceCoverPct?: number;
}

export type MortgageErrorCode =
  | "invalid-price"
  | "price-too-large"
  | "invalid-down"
  | "down-too-large"
  | "grant-too-large"
  | "no-loan"
  | "invalid-rate"
  | "rate-too-high"
  | "invalid-term"
  | "term-too-long"
  | "invalid-cost"
  | "invalid-pmi"
  | "invalid-extra"
  | "lump-month"
  | "invalid-grant"
  | "grant-month"
  | "invalid-insurance";

/** Input limits; the price, rate and term caps are the loan calculator's. */
export const MORTGAGE_LIMITS = {
  maxPrice: LOAN_LIMITS.maxPrincipal,
  maxRatePct: LOAN_LIMITS.maxRatePct,
  maxYears: LOAN_LIMITS.maxYears,
  /** PMI and insurance rates, % a year. */
  maxPmiPct: 10,
  maxInsurancePct: 10,
  /** The sum insured, % of the balance. */
  minCoverPct: 100,
  maxCoverPct: 200,
} as const;

/** Why PMI stops: the 78% balance point, or the midpoint of the term if that comes first. */
export type PmiEnd = "ltv78" | "midpoint" | "";

export interface MortgageResult {
  loanAmount: number;
  /** Down payment (with a grant paid at purchase) as % of the price, one decimal. */
  downPaymentPercent: number;
  /**
   * The scheduled monthly principal and interest: the equal payment, or for declining
   * payments the first one.
   */
  monthlyPrincipalInterest: number;
  type: PaymentType;
  /** First and last scheduled principal-and-interest payment. */
  firstPayment: number;
  lastPayment: number;
  monthlyPropertyTax: number;
  monthlyHomeInsurance: number;
  /** PMI in each of the first `pmiMonths` payments; 0 when no PMI applies. */
  monthlyPmi: number;
  /** Number of monthly payments that include PMI. */
  pmiMonths: number;
  /** PMI paid over the life of the loan: monthlyPmi × pmiMonths. */
  totalPmi: number;
  pmiEnd: PmiEnd;
  /**
   * The payment after which the balance actually paid down (extra payments included) is at or
   * below 80% of the price, when that comes before PMI ends by itself: from then the borrower
   * may ask to cancel PMI. 0 otherwise.
   */
  pmiRequestMonth: number;
  monthlyHoa: number;
  /** The first month's payment: principal and interest, tax, home insurance, PMI and HOA. */
  monthlyTotal: number;
  /**
   * The first payment's total without PMI (equal to monthlyTotal when there is no PMI). With
   * declining payments or extra payments that lower the payment, see `paymentAfterPmi`.
   */
  monthlyTotalAfterPmi: number;
  /**
   * The total of the first payment without PMI (payment pmiMonths + 1, as scheduled with the
   * extra payments); 0 when PMI lasts as long as the loan or there is none.
   */
  paymentAfterPmi: number;
  totalInterest: number;
  /** Principal and interest paid over the loan, extra payments included. */
  totalPrincipalInterest: number;
  /** Term asked for, in months. */
  months: number;
  /** Payments actually made: fewer than `months` when extra payments clear the loan early. */
  payments: number;
  /** Extra payments, a later grant included. */
  totalExtra: number;
  /** With extra payments: interest and months saved against the same loan without them. */
  interestSaved: number;
  monthsSaved: number;
  /** Interest and payments of the same loan without extra payments; null when there are none. */
  withoutExtra: { totalInterest: number; payments: number } | null;
  /** The grant paid at purchase (lowering the loan); 0 when none or paid later. */
  grantAtPurchase: number;
  /** Insurance premium for each loan year, paid at the start of the year; empty when none. */
  insuranceByYear: number[];
  totalInsurance: number;
  schedule: MortgageAmortizationEntry[];
  /** Set when nothing could be calculated; every number is then 0 and the schedule empty. */
  error?: MortgageErrorCode;
}

function empty(error: MortgageErrorCode, type: PaymentType = "annuity"): MortgageResult {
  return {
    loanAmount: 0,
    downPaymentPercent: 0,
    monthlyPrincipalInterest: 0,
    type,
    firstPayment: 0,
    lastPayment: 0,
    monthlyPropertyTax: 0,
    monthlyHomeInsurance: 0,
    monthlyPmi: 0,
    pmiMonths: 0,
    totalPmi: 0,
    pmiEnd: "",
    pmiRequestMonth: 0,
    paymentAfterPmi: 0,
    monthlyHoa: 0,
    monthlyTotal: 0,
    monthlyTotalAfterPmi: 0,
    totalInterest: 0,
    totalPrincipalInterest: 0,
    months: 0,
    payments: 0,
    totalExtra: 0,
    interestSaved: 0,
    monthsSaved: 0,
    withoutExtra: null,
    grantAtPurchase: 0,
    insuranceByYear: [],
    totalInsurance: 0,
    schedule: [],
    error,
  };
}

function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

const nonNegative = (v: number | undefined) => v === undefined || (isNum(v) && v >= 0);

function validate(input: MortgageInput): MortgageErrorCode | null {
  const { homePrice, downPayment, annualRatePct, years, grant } = input;
  if (!isNum(homePrice) || homePrice <= 0) return "invalid-price";
  if (homePrice > MORTGAGE_LIMITS.maxPrice) return "price-too-large";
  if (!isNum(downPayment) || downPayment < 0) return "invalid-down";
  if (grant && (!isNum(grant.amount) || grant.amount < 0)) return "invalid-grant";
  if (grant && (!Number.isInteger(grant.month) || grant.month < 0)) return "grant-month";
  const atPurchase = grant && grant.month === 0 ? grant.amount : 0;
  const upFront = roundCents(downPayment + atPurchase);
  if (downPayment > homePrice) return "down-too-large";
  if (upFront > homePrice) return "grant-too-large";
  if (upFront === roundCents(homePrice)) return "no-loan";
  if (!isNum(annualRatePct) || annualRatePct < 0) return "invalid-rate";
  if (annualRatePct > MORTGAGE_LIMITS.maxRatePct) return "rate-too-high";
  if (!isNum(years) || Math.round(years * 12) < 1) return "invalid-term";
  if (Math.round(years * 12) > MORTGAGE_LIMITS.maxYears * 12) return "term-too-long";
  if (grant && grant.month > Math.round(years * 12)) return "grant-month";
  const { annualPropertyTax, annualHomeInsurance, monthlyHoa } = input;
  if (![annualPropertyTax, annualHomeInsurance, monthlyHoa].every(nonNegative)) {
    return "invalid-cost";
  }
  const pmi = input.pmiAnnualRatePct;
  if (!nonNegative(pmi) || (pmi ?? 0) > MORTGAGE_LIMITS.maxPmiPct) return "invalid-pmi";
  if (!nonNegative(input.extraMonthly)) return "invalid-extra";
  for (const l of input.lumpSums ?? []) {
    if (!isNum(l.amount) || l.amount < 0) return "invalid-extra";
    const outside = !Number.isInteger(l.month) || l.month < 1 || l.month > Math.round(years * 12);
    if (l.amount > 0 && outside) return "lump-month";
  }
  const rate = input.insuranceRatePct;
  const cover = input.insuranceCoverPct ?? 100;
  if (
    !nonNegative(rate) ||
    (rate ?? 0) > MORTGAGE_LIMITS.maxInsurancePct ||
    !isNum(cover) ||
    cover < MORTGAGE_LIMITS.minCoverPct ||
    cover > MORTGAGE_LIMITS.maxCoverPct
  ) {
    return "invalid-insurance";
  }
  return null;
}

/**
 * Premium for each loan year: the balance at the start of the year × cover% × rate%. Year 1
 * starts from the loan amount; a year starts only while something is still owed.
 */
function insurancePremiums(
  loanAmount: number,
  schedule: AmortizationEntry[],
  ratePct: number,
  coverPct: number,
): number[] {
  if (ratePct <= 0) return [];
  const out: number[] = [];
  for (let k = 0; k * 12 < schedule.length; k++) {
    const opening = k === 0 ? loanAmount : schedule[k * 12 - 1].balance;
    if (opening <= 0) break;
    out.push(roundCents((opening * coverPct * ratePct) / 10000));
  }
  return out;
}

export function calculateMortgage(input: MortgageInput): MortgageResult {
  const type: PaymentType = input.type === "differentiated" ? "differentiated" : "annuity";
  const error = validate(input);
  if (error) return empty(error, type);

  const { homePrice, downPayment, annualRatePct, years, grant } = input;
  const grantAtPurchase = grant && grant.month === 0 ? roundCents(grant.amount) : 0;
  const loanAmount = roundCents(homePrice - downPayment - grantAtPurchase);
  const months = Math.round(years * 12);
  // validate() let through only empty one-offs (amount 0) without a valid month: drop them.
  const lumpSums = (input.lumpSums ?? []).filter((l) => l.amount > 0);
  if (grant && grant.month > 0 && grant.amount > 0) {
    lumpSums.push({ month: grant.month, amount: grant.amount });
  }

  const loan = calculateLoanMonths(loanAmount, annualRatePct, months, {
    type,
    extraMonthly: input.extraMonthly ?? 0,
    lumpSums,
    extraMode: input.extraMode,
  });
  // validate() checked every input calculateLoanMonths checks.
  const schedule = loan.schedule;
  const hasExtra = loan.withoutExtra !== null;
  // PMI's automatic end follows the initial schedule, without the extra payments.
  const initial = hasExtra
    ? calculateLoanMonths(loanAmount, annualRatePct, months, { type }).schedule
    : schedule;

  const downPaymentPercent = Math.round(((downPayment + grantAtPurchase) / homePrice) * 1000) / 10;
  const monthlyPropertyTax = roundCents((input.annualPropertyTax ?? 0) / 12);
  const monthlyHomeInsurance = roundCents((input.annualHomeInsurance ?? 0) / 12);
  const monthlyHoa = roundCents(input.monthlyHoa ?? 0);
  const pmiRate = input.pmiAnnualRatePct ?? 0;
  // PMI while the loan is above 80% of the price, compared in cents (19.99% down still pays it).
  const monthlyPmi =
    loanAmount > roundCents(homePrice * 0.8) && pmiRate > 0
      ? roundCents((loanAmount * pmiRate) / 100 / 12)
      : 0;
  const first = schedule[0].payment;
  const monthlyTotalAfterPmi = roundCents(
    first + monthlyPropertyTax + monthlyHomeInsurance + monthlyHoa,
  );
  const monthlyTotal = roundCents(monthlyTotalAfterPmi + monthlyPmi);

  // A payment carries PMI while the balance it starts from is above 78% of the original value;
  // the midpoint rule stops it after payment ceil(months / 2) in any case.
  let pmiMonths = 0;
  let pmiEnd: PmiEnd = "";
  let pmiRequestMonth = 0;
  if (monthlyPmi > 0) {
    const stopBalance = homePrice * 0.78;
    const midpoint = Math.ceil(months / 2);
    let opening = loanAmount;
    while (pmiMonths < midpoint && opening > stopBalance) {
      opening = initial[pmiMonths].balance;
      pmiMonths++;
    }
    pmiEnd = opening <= stopBalance ? "ltv78" : "midpoint";
    // A loan paid off early carries PMI only while it lasts.
    pmiMonths = Math.min(pmiMonths, schedule.length);
    const at80 = schedule.findIndex((e) => e.balance <= homePrice * 0.8) + 1;
    if (at80 > 0 && at80 < pmiMonths) pmiRequestMonth = at80;
  }
  const costs = monthlyPropertyTax + monthlyHomeInsurance + monthlyHoa;
  const next = monthlyPmi > 0 ? schedule[pmiMonths] : undefined;
  const paymentAfterPmi = next ? roundCents(next.payment + costs) : 0;

  const insuranceByYear = insurancePremiums(
    loanAmount,
    schedule,
    input.insuranceRatePct ?? 0,
    input.insuranceCoverPct ?? 100,
  );

  return {
    loanAmount,
    downPaymentPercent,
    monthlyPrincipalInterest: loan.monthlyPayment,
    type,
    firstPayment: loan.firstPayment,
    lastPayment: loan.lastPayment,
    monthlyPropertyTax,
    monthlyHomeInsurance,
    monthlyPmi,
    pmiMonths,
    totalPmi: roundCents(monthlyPmi * pmiMonths),
    pmiEnd,
    pmiRequestMonth,
    paymentAfterPmi,
    monthlyHoa,
    monthlyTotal,
    monthlyTotalAfterPmi,
    totalInterest: loan.totalInterest,
    totalPrincipalInterest: loan.totalPayment,
    months,
    payments: loan.payments,
    totalExtra: loan.totalExtra,
    interestSaved: loan.interestSaved,
    monthsSaved: loan.monthsSaved,
    withoutExtra: loan.withoutExtra
      ? { totalInterest: loan.withoutExtra.totalInterest, payments: loan.withoutExtra.payments }
      : null,
    grantAtPurchase,
    insuranceByYear,
    totalInsurance: roundCents(insuranceByYear.reduce((a, b) => a + b, 0)),
    schedule,
  };
}

/** One row of the schedule table: a month or a loan year. */
export interface MortgageRow {
  /** Month number or year number. */
  label: number;
  payment: number;
  principal: number;
  interest: number;
  extra: number;
  /** Insurance premium paid in this month (the first month of a loan year) or year. */
  insurance: number;
  balance: number;
}

/** The schedule by month or by loan year, with the insurance premiums placed in it. */
export function mortgageRows(result: MortgageResult, view: "monthly" | "yearly"): MortgageRow[] {
  const ins = result.insuranceByYear;
  if (view === "yearly") {
    return scheduleByYear(result.schedule).map((r) => ({
      label: r.year,
      payment: r.payment,
      principal: r.principal,
      interest: r.interest,
      extra: r.extra,
      insurance: ins[r.year - 1] ?? 0,
      balance: r.balance,
    }));
  }
  return result.schedule.map((e) => ({
    label: e.period,
    payment: e.payment,
    principal: e.principal,
    interest: e.interest,
    extra: e.extra,
    insurance: (e.period - 1) % 12 === 0 ? (ins[(e.period - 1) / 12] ?? 0) : 0,
    balance: e.balance,
  }));
}

export interface MortgageTableOptions {
  /** Headers: period, payment, principal, interest, extra, insurance, balance. */
  headers: [string, string, string, string, string, string, string];
  /** "ru" writes decimal commas and, for CSV, separates fields with ";" (Russian Excel). */
  lang: "en" | "ru";
}

/** Which optional columns a set of rows needs: extra and insurance appear only when used. */
export function mortgageColumns(rows: MortgageRow[]): { extra: boolean; insurance: boolean } {
  return {
    extra: rows.some((r) => r.extra > 0),
    insurance: rows.some((r) => r.insurance > 0),
  };
}

function quote(s: string, sep: string): string {
  return s.includes(sep) || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
}

function table(rows: MortgageRow[], opts: MortgageTableOptions, sep: string): string {
  const cols = mortgageColumns(rows);
  const keep = (i: number) => (i !== 4 || cols.extra) && (i !== 5 || cols.insurance);
  const cell = (n: number) => {
    const s = n.toFixed(2);
    return opts.lang === "ru" ? s.replace(".", ",") : s;
  };
  const lines = [
    opts.headers
      .filter((_, i) => keep(i))
      .map((h) => quote(h, sep))
      .join(sep),
  ];
  for (const r of rows) {
    const values = [r.payment, r.principal, r.interest, r.extra, r.insurance, r.balance];
    const cells = [String(r.label)];
    values.forEach((v, i) => {
      if (keep(i + 1)) cells.push(cell(v));
    });
    lines.push(cells.join(sep));
  }
  return lines.join("\r\n");
}

/** The table as CSV: "," on EN, ";" with decimal commas on RU. */
export function mortgageCsv(rows: MortgageRow[], opts: MortgageTableOptions): string {
  return `${table(rows, opts, opts.lang === "ru" ? ";" : ",")}\r\n`;
}

/** The table as tab-separated text, which pastes into a spreadsheet as columns. */
export function mortgageTsv(rows: MortgageRow[], opts: MortgageTableOptions): string {
  return table(rows, opts, "\t");
}
