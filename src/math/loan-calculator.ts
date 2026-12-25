import { parseDecimal } from "../_num.js";

/**
 * Fixed-rate loan: annuity (equal payments) or differentiated (equal principal, declining
 * payments), with optional extra payments that shorten the term or lower the payment.
 *
 * Interest for a month is the balance × annual rate ÷ 12, rounded to the cent. Banks that
 * accrue interest by the day (most Russian banks, actual/365) differ from this by a few units
 * of currency a month.
 */

export interface AmortizationEntry {
  /** 1-based payment number */
  period: number;
  /** Scheduled payment for this month: principal + interest (without the extra payment). */
  payment: number;
  /** Portion of the scheduled payment that went to principal */
  principal: number;
  /** Portion of the payment that went to interest */
  interest: number;
  /** Extra principal paid this month on top of the payment (0 when none). */
  extra: number;
  /** Remaining balance after this month's payment and extra */
  balance: number;
}

export type PaymentType = "annuity" | "differentiated";

/** What an extra payment reduces: the number of payments, or the payment that follows. */
export type ExtraMode = "term" | "payment";

export interface LumpSum {
  /** 1-based month the extra amount is paid in, together with that month's payment. */
  month: number;
  amount: number;
}

export interface LoanOptions {
  /** Default "annuity". */
  type?: PaymentType;
  /** Extra principal paid every month, from month 1. Default 0. */
  extraMonthly?: number;
  /** One-off extra payments. */
  lumpSums?: LumpSum[];
  /** Default "term": the payment stays and the loan ends sooner. */
  extraMode?: ExtraMode;
}

export type LoanErrorCode =
  | "invalid-principal"
  | "principal-too-large"
  | "invalid-rate"
  | "rate-too-high"
  | "invalid-term"
  | "term-too-long"
  | "invalid-extra";

/** Input limits. The term cap keeps the monthly table to 600 rows. */
export const LOAN_LIMITS = {
  maxPrincipal: 1e12,
  /** Per year. Russian law caps consumer loans at 0.8% a day (292% a year); this is above it. */
  maxRatePct: 500,
  maxMonths: 600,
  maxYears: 50,
} as const;

export interface LoanResult {
  type: PaymentType;
  /**
   * Annuity: the equal monthly payment as first set (it changes after an extra payment in
   * "payment" mode). Differentiated: the first, largest payment.
   */
  monthlyPayment: number;
  /** First and last scheduled payment (the last settles rounding, so it can differ by cents). */
  firstPayment: number;
  lastPayment: number;
  /** Sum of every payment and extra payment. */
  totalPayment: number;
  totalInterest: number;
  /** Term asked for, in months. */
  months: number;
  /** Payments actually made: fewer than `months` when extra payments clear the loan early. */
  payments: number;
  /** Sum of the extra payments. */
  totalExtra: number;
  /**
   * With extra payments only: the same loan without them, and what the extras saved.
   * `null` when there are no extra payments.
   */
  withoutExtra: { totalInterest: number; payments: number; monthlyPayment: number } | null;
  interestSaved: number;
  monthsSaved: number;
  schedule: AmortizationEntry[];
  /** Set when nothing could be calculated; every number is then 0 and the schedule empty. */
  error?: LoanErrorCode;
}

const fail = (error: LoanErrorCode, type: PaymentType = "annuity"): LoanResult => ({
  type,
  monthlyPayment: 0,
  firstPayment: 0,
  lastPayment: 0,
  totalPayment: 0,
  totalInterest: 0,
  months: 0,
  payments: 0,
  totalExtra: 0,
  withoutExtra: null,
  interestSaved: 0,
  monthsSaved: 0,
  schedule: [],
  error,
});

function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** The equal monthly payment that repays `principal` in `months` at `monthlyRate`, unrounded. */
export function annuityPayment(principal: number, monthlyRate: number, months: number): number {
  if (monthlyRate === 0) return principal / months;
  const factor = (1 + monthlyRate) ** months;
  return (principal * monthlyRate * factor) / (factor - 1);
}

function validate(
  principal: number,
  annualRatePct: number,
  months: number,
  options: LoanOptions,
): LoanErrorCode | null {
  if (!isNum(principal) || principal <= 0) return "invalid-principal";
  if (principal > LOAN_LIMITS.maxPrincipal) return "principal-too-large";
  if (!isNum(annualRatePct) || annualRatePct < 0) return "invalid-rate";
  if (annualRatePct > LOAN_LIMITS.maxRatePct) return "rate-too-high";
  if (!isNum(months) || !Number.isInteger(months) || months < 1) return "invalid-term";
  if (months > LOAN_LIMITS.maxMonths) return "term-too-long";
  const extra = options.extraMonthly ?? 0;
  if (!isNum(extra) || extra < 0) return "invalid-extra";
  for (const l of options.lumpSums ?? []) {
    if (!isNum(l.amount) || l.amount < 0 || !Number.isInteger(l.month) || l.month < 1) {
      return "invalid-extra";
    }
  }
  return null;
}

function run(
  principal: number,
  annualRatePct: number,
  months: number,
  type: PaymentType,
  extraMonthly: number,
  lumps: Map<number, number>,
  mode: ExtraMode,
) {
  const r = annualRatePct / 100 / 12;
  let payment = roundCents(annuityPayment(principal, r, months));
  let principalStep = roundCents(principal / months);
  let balance = roundCents(principal);
  let totalInterest = 0;
  let totalPayment = 0;
  let totalExtra = 0;
  const schedule: AmortizationEntry[] = [];

  for (let period = 1; period <= months && balance > 0; period++) {
    const interest = roundCents(balance * r);
    let principalPart = type === "annuity" ? roundCents(payment - interest) : principalStep;
    // The last month, or a payment that would overshoot, settles what is left exactly.
    if (period === months || principalPart >= balance) principalPart = balance;
    balance = roundCents(balance - principalPart);

    const wanted = extraMonthly + (lumps.get(period) ?? 0);
    const extra = roundCents(Math.min(balance, wanted));
    balance = roundCents(balance - extra);

    const thisPayment = roundCents(principalPart + interest);
    totalInterest = roundCents(totalInterest + interest);
    totalPayment = roundCents(totalPayment + thisPayment + extra);
    totalExtra = roundCents(totalExtra + extra);
    schedule.push({
      period,
      payment: thisPayment,
      principal: principalPart,
      interest,
      extra,
      balance,
    });

    if (extra > 0 && mode === "payment" && balance > 0 && period < months) {
      const left = months - period;
      if (type === "annuity") payment = roundCents(annuityPayment(balance, r, left));
      else principalStep = roundCents(balance / left);
    }
  }

  return { schedule, totalInterest, totalPayment, totalExtra };
}

/**
 * Calculate a fixed-rate loan with a term in whole months.
 *
 * @param principal     Loan amount.
 * @param annualRatePct Annual interest rate in percent (5.5 for 5.5%).
 * @param months        Term in whole months, 1 to 600.
 */
export function calculateLoanMonths(
  principal: number,
  annualRatePct: number,
  months: number,
  options: LoanOptions = {},
): LoanResult {
  const type: PaymentType = options.type === "differentiated" ? "differentiated" : "annuity";
  const error = validate(principal, annualRatePct, months, options);
  if (error) return fail(error, type);

  const mode: ExtraMode = options.extraMode === "payment" ? "payment" : "term";
  const extraMonthly = options.extraMonthly ?? 0;
  const lumps = new Map<number, number>();
  for (const l of options.lumpSums ?? []) {
    if (l.amount > 0 && l.month <= months) lumps.set(l.month, (lumps.get(l.month) ?? 0) + l.amount);
  }
  const hasExtra = extraMonthly > 0 || lumps.size > 0;

  const main = run(principal, annualRatePct, months, type, extraMonthly, lumps, mode);
  const s = main.schedule;
  const result: LoanResult = {
    type,
    monthlyPayment: s[0].payment,
    firstPayment: s[0].payment,
    lastPayment: s[s.length - 1].payment,
    totalPayment: main.totalPayment,
    totalInterest: main.totalInterest,
    months,
    payments: s.length,
    totalExtra: main.totalExtra,
    withoutExtra: null,
    interestSaved: 0,
    monthsSaved: 0,
    schedule: s,
  };
  if (type === "annuity") {
    result.monthlyPayment = roundCents(annuityPayment(principal, annualRatePct / 1200, months));
  }
  if (hasExtra) {
    const base = run(principal, annualRatePct, months, type, 0, new Map(), mode);
    result.withoutExtra = {
      totalInterest: base.totalInterest,
      payments: base.schedule.length,
      monthlyPayment: base.schedule[0].payment,
    };
    result.interestSaved = roundCents(base.totalInterest - main.totalInterest);
    result.monthsSaved = base.schedule.length - s.length;
  }
  return result;
}

/**
 * Calculate a fixed-rate loan with the term in years. A fractional term is rounded to whole
 * months (1.5 → 18); use `termToMonths` to tell the user when that happened.
 */
export function calculateLoan(
  principal: number,
  annualRatePct: number,
  years: number,
  options: LoanOptions = {},
): LoanResult {
  const type: PaymentType = options.type === "differentiated" ? "differentiated" : "annuity";
  if (!isNum(years) || years <= 0) {
    // Report an earlier field first, as calculateLoanMonths does.
    return fail(validate(principal, annualRatePct, 1, options) ?? "invalid-term", type);
  }
  return calculateLoanMonths(principal, annualRatePct, Math.round(years * 12), options);
}

export type TermUnit = "years" | "months";

export interface TermMonths {
  /** Whole months, or NaN when the value is not a usable term. */
  months: number;
  /** True when a fractional number of years was rounded to whole months. */
  rounded: boolean;
}

/** Converts a term typed in years or months to whole months. Fractional months are invalid. */
export function termToMonths(value: number, unit: TermUnit): TermMonths {
  if (!isNum(value) || value <= 0) return { months: Number.NaN, rounded: false };
  if (unit === "months") {
    return { months: Number.isInteger(value) ? value : Number.NaN, rounded: false };
  }
  const exact = value * 12;
  const months = Math.round(exact);
  return { months, rounded: Math.abs(exact - months) > 1e-9 };
}

export type MoneyParse =
  | { ok: true; value: number; grouped: boolean }
  | { ok: false; error: "empty" | "invalid" };

/**
 * Reads a money amount. On top of `parseDecimal`, a single comma or dot followed by exactly
 * three digits ("25,000", "25.000") is thousands grouping, in both languages: money has two
 * decimals, so "25,000" cannot mean 25 roubles. `grouped` is true when that rule changed the
 * result, so the caller can say how the number was read.
 */
export function parseMoney(input: string | null | undefined, lang: string): MoneyParse {
  const s = String(input ?? "")
    .trim()
    .replace(/^[$€£¥₽₸₴₹]+|[$€£¥₽₸₴₹]+$/g, "")
    .trim();
  const m = /^([1-9]\d{0,2})[.,](\d{3})$/.exec(s);
  if (m) {
    const value = Number(m[1] + m[2]);
    const plain = parseDecimal(s, lang);
    return { ok: true, value, grouped: !(plain.ok && plain.value === value) };
  }
  const r = parseDecimal(input, lang);
  return r.ok ? { ok: true, value: r.value, grouped: false } : r;
}

export interface YearRow {
  year: number;
  payment: number;
  principal: number;
  interest: number;
  extra: number;
  balance: number;
}

/** Sums the schedule by loan year (months 1–12 are year 1). */
export function scheduleByYear(schedule: AmortizationEntry[]): YearRow[] {
  const rows: YearRow[] = [];
  for (const e of schedule) {
    const i = Math.floor((e.period - 1) / 12);
    let row = rows[i];
    if (!row) {
      row = { year: i + 1, payment: 0, principal: 0, interest: 0, extra: 0, balance: e.balance };
      rows[i] = row;
    }
    row.payment = roundCents(row.payment + e.payment);
    row.principal = roundCents(row.principal + e.principal);
    row.interest = roundCents(row.interest + e.interest);
    row.extra = roundCents(row.extra + e.extra);
    row.balance = e.balance;
  }
  return rows;
}

export interface TableOptions {
  /** Column headers: period, payment, principal, interest, extra, balance. */
  headers: [string, string, string, string, string, string];
  /** "ru" writes decimal commas and, for CSV, separates fields with ";" (Russian Excel). */
  lang: "en" | "ru";
}

function cell(n: number, lang: "en" | "ru"): string {
  const s = n.toFixed(2);
  return lang === "ru" ? s.replace(".", ",") : s;
}

function quote(s: string, sep: string): string {
  return s.includes(sep) || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
}

function table(rows: Array<YearRow | AmortizationEntry>, opts: TableOptions, sep: string): string {
  const hasExtra = rows.some((r) => r.extra > 0);
  const head = opts.headers.filter((_, i) => i !== 4 || hasExtra);
  const lines = [head.map((h) => quote(h, sep)).join(sep)];
  for (const r of rows) {
    const label = "year" in r ? r.year : r.period;
    const cols = [String(label), cell(r.payment, opts.lang), cell(r.principal, opts.lang)];
    cols.push(cell(r.interest, opts.lang));
    if (hasExtra) cols.push(cell(r.extra, opts.lang));
    cols.push(cell(r.balance, opts.lang));
    lines.push(cols.join(sep));
  }
  return lines.join("\r\n");
}

/** The schedule as CSV: "," on EN, ";" with decimal commas on RU. The Extra column only when used. */
export function scheduleCsv(rows: Array<YearRow | AmortizationEntry>, opts: TableOptions): string {
  return `${table(rows, opts, opts.lang === "ru" ? ";" : ",")}\r\n`;
}

/** The schedule as tab-separated text, which pastes into a spreadsheet as columns. */
export function scheduleTsv(rows: Array<YearRow | AmortizationEntry>, opts: TableOptions): string {
  return table(rows, opts, "\t");
}
