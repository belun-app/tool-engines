/**
 * Burn rate and cash runway: gross and net burn, months of runway, the month revenue
 * catches up with spend, and what it takes to reach a target runway.
 *
 * Revenue and spend each grow by their own month-over-month rate, and the cash balance
 * is carried month by month. The table shows up to 60 months; the verdict (break-even,
 * spend overtaking revenue, the month the cash ends) is followed for up to 50 years so a
 * break-even in month 75 is reported as month 75, not as "never".
 */

import { type NumLang, normalizeLang, parseDecimal } from "../_num.js";

export interface RunwayMonth {
  /** 1-based month index. Month 1 runs from today to the same day next month. */
  month: number;
  /** Cash in during the month */
  revenue: number;
  /** Cash out during the month */
  spend: number;
  /** spend − revenue. Negative once the month is cash-flow positive. */
  netBurn: number;
  /** Cash left at the end of the month (never below 0) */
  cash: number;
}

/**
 * - `profitable`: revenue covers spend now and keeps covering it.
 * - `alive`: burning now; revenue catches up before the cash runs out.
 * - `late`: revenue would catch up, but only after the cash has run out.
 * - `never`: at these growth rates revenue does not catch up with spend within 50 years.
 * - `costs-outgrow`: revenue covers spend now, but spend grows faster and overtakes it.
 */
export type RunwayVerdict = "profitable" | "alive" | "late" | "never" | "costs-outgrow";

export type RunwayError = "invalid" | "negative" | "growth-range" | "no-flows" | "too-large";

export interface BurnRateResult {
  /** Total monthly cash out in month 1, ignoring revenue */
  grossBurn: number;
  /** Month-1 spend − revenue. Negative when the month is cash-flow positive. */
  netBurn: number;
  /** Months until the balance hits zero, to one decimal. Infinity when not within 60 months. */
  runwayMonths: number;
  /** True when the balance reaches zero within the 60-month table */
  outOfCash: boolean;
  /** First month where revenue covers spend (1 when it already does); null within 50 years */
  breakEvenMonth: number | null;
  /** Revenue covers spend in month 1 but spend overtakes it in this month; null otherwise */
  costsOvertakeMonth: number | null;
  /** The month in which the balance reaches zero, followed for up to 50 years; null if never */
  cashOutMonth: number | null;
  verdict: RunwayVerdict | null;
  /** The company reaches or stays at break-even without running out of cash */
  defaultAlive: boolean;
  /** Month-by-month projection, ending with the month the cash runs out or month 60 */
  schedule: RunwayMonth[];
  /** Rows in the schedule. 0 signals invalid or empty input. */
  months: number;
  /** Why the input was rejected; null for a valid result */
  error: RunwayError | null;
}

/** Five years: the length of the month-by-month table. */
export const MAX_MONTHS = 60;
/** Fifty years: how far break-even and the cash-out month are followed for the verdict. */
export const MAX_VERDICT_MONTHS = 600;
/** Growth rates are accepted in (−100 %, 1000 %] a month. */
export const MAX_GROWTH_PCT = 1000;
/** Amounts above a quadrillion are rejected as typos. */
export const MAX_AMOUNT = 1e15;

function empty(error: RunwayError | null): BurnRateResult {
  return {
    grossBurn: 0,
    netBurn: 0,
    runwayMonths: 0,
    outOfCash: false,
    breakEvenMonth: null,
    costsOvertakeMonth: null,
    cashOutMonth: null,
    verdict: null,
    defaultAlive: false,
    schedule: [],
    months: 0,
    error,
  };
}

function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function validate(
  cash: number,
  revenue: number,
  spend: number,
  revenueGrowthPct: number,
  spendGrowthPct: number,
): RunwayError | null {
  const all = [cash, revenue, spend, revenueGrowthPct, spendGrowthPct];
  if (!all.every(Number.isFinite)) return "invalid";
  if (cash < 0 || revenue < 0 || spend < 0) return "negative";
  if (cash > MAX_AMOUNT || revenue > MAX_AMOUNT || spend > MAX_AMOUNT) return "too-large";
  for (const g of [revenueGrowthPct, spendGrowthPct]) {
    if (g <= -100 || g > MAX_GROWTH_PCT) return "growth-range";
  }
  if (revenue === 0 && spend === 0) return "no-flows";
  return null;
}

/**
 * Project cash runway from a balance, monthly revenue and monthly spend.
 *
 * Month n has revenue = revenue × (1 + g_r)^(n−1) and spend = spend × (1 + g_s)^(n−1);
 * the difference comes off the balance. Runway is where the balance crosses zero,
 * interpolated inside that month.
 *
 * @param cash            Cash in the bank today.
 * @param monthlyRevenue  Cash collected in month 1 (MRR for a subscription business).
 * @param monthlySpend    Total cash out in month 1: payroll, rent, tools, taxes.
 * @param revenueGrowthPct Month-over-month revenue growth in percent. Negative = shrinking.
 * @param spendGrowthPct   Month-over-month spend growth in percent. Negative = cutting costs.
 */
export function calculateRunway(
  cash: number,
  monthlyRevenue: number,
  monthlySpend: number,
  revenueGrowthPct = 0,
  spendGrowthPct = 0,
): BurnRateResult {
  const error = validate(cash, monthlyRevenue, monthlySpend, revenueGrowthPct, spendGrowthPct);
  if (error) return empty(error);

  const revenueFactor = 1 + revenueGrowthPct / 100;
  const spendFactor = 1 + spendGrowthPct / 100;
  const coversNow = monthlyRevenue >= monthlySpend;

  const schedule: RunwayMonth[] = [];
  let balance = cash;
  let runwayMonths = Number.POSITIVE_INFINITY;
  let breakEvenMonth: number | null = null;
  let costsOvertakeMonth: number | null = null;
  let cashOutMonth: number | null = null;
  // Revenue and spend grow geometrically, so they cross at most once: find that month first,
  // independent of the cash (break-even can come after the cash is gone).
  let revenue = monthlyRevenue;
  let spend = monthlySpend;
  for (let month = 1; month <= MAX_VERDICT_MONTHS; month++) {
    if (month > 1) {
      revenue *= revenueFactor;
      spend *= spendFactor;
    }
    if (!coversNow && revenue >= spend) {
      breakEvenMonth = month;
      break;
    }
    if (coversNow && spend > revenue) {
      costsOvertakeMonth = month;
      break;
    }
  }
  if (coversNow) breakEvenMonth = 1;

  revenue = monthlyRevenue;
  spend = monthlySpend;
  for (let month = 1; month <= MAX_VERDICT_MONTHS; month++) {
    if (month > 1) {
      revenue *= revenueFactor;
      spend *= spendFactor;
    }
    const netBurn = spend - revenue;
    const opening = balance;
    balance -= netBurn;

    if (month <= MAX_MONTHS) {
      schedule.push({
        month,
        revenue: roundCents(revenue),
        spend: roundCents(spend),
        netBurn: roundCents(netBurn),
        cash: roundCents(Math.max(balance, 0)),
      });
    }

    if (balance <= 0) {
      cashOutMonth = month;
      // How much of the month the opening balance paid for.
      runwayMonths = netBurn > 0 ? month - 1 + Math.max(opening, 0) / netBurn : month - 1;
      break;
    }

    // Past the table, follow the balance only while it can still fall.
    if (month >= MAX_MONTHS && netBurn <= 0 && revenueFactor >= spendFactor) break;
  }

  const outOfCash = cashOutMonth !== null && cashOutMonth <= MAX_MONTHS;

  let verdict: RunwayVerdict;
  if (coversNow) {
    verdict = costsOvertakeMonth === null ? "profitable" : "costs-outgrow";
  } else if (breakEvenMonth === null) {
    verdict = "never";
  } else if (cashOutMonth !== null && cashOutMonth < breakEvenMonth) {
    verdict = "late";
  } else {
    verdict = "alive";
  }

  return {
    grossBurn: roundCents(monthlySpend),
    netBurn: roundCents(monthlySpend - monthlyRevenue),
    runwayMonths: outOfCash ? Math.round(runwayMonths * 10) / 10 : Number.POSITIVE_INFINITY,
    outOfCash,
    breakEvenMonth,
    costsOvertakeMonth,
    cashOutMonth,
    verdict,
    defaultAlive: verdict === "profitable" || verdict === "alive",
    schedule,
    months: schedule.length,
    error: null,
  };
}

export interface TargetRunway {
  /** Target in whole months */
  months: number;
  /** The cash already lasts the target */
  reached: boolean;
  /** Cash to add today to last the target; 0 when it already lasts */
  extraCash: number;
  /** Month-1 spend (same growth rate) at which today's cash lasts the target */
  maxSpend: number;
}

/**
 * What it takes for the cash to last `targetMonths`: how much to add to the bank,
 * or how low month-1 spend has to go with the same growth rates.
 *
 * The balance must stay above zero through every month up to the target, so the
 * cash needed is the largest cumulative net burn of those months. Cumulative burn is
 * linear in month-1 spend, which gives the spend ceiling in closed form.
 * Returns null for invalid input or a target outside 1–60 months.
 */
export function targetRunway(
  cash: number,
  monthlyRevenue: number,
  monthlySpend: number,
  revenueGrowthPct: number,
  spendGrowthPct: number,
  targetMonths: number,
): TargetRunway | null {
  if (validate(cash, monthlyRevenue, monthlySpend, revenueGrowthPct, spendGrowthPct)) return null;
  if (!Number.isInteger(targetMonths) || targetMonths < 1 || targetMonths > MAX_MONTHS) return null;

  const revenueFactor = 1 + revenueGrowthPct / 100;
  const spendFactor = 1 + spendGrowthPct / 100;
  let revenue = monthlyRevenue;
  let spendUnit = 1;
  let cumRevenue = 0;
  let cumSpendUnits = 0;
  let needed = 0;
  let maxSpend = Number.POSITIVE_INFINITY;

  for (let month = 1; month <= targetMonths; month++) {
    if (month > 1) {
      revenue *= revenueFactor;
      spendUnit *= spendFactor;
    }
    cumRevenue += revenue;
    cumSpendUnits += spendUnit;
    needed = Math.max(needed, monthlySpend * cumSpendUnits - cumRevenue);
    maxSpend = Math.min(maxSpend, (cash + cumRevenue) / cumSpendUnits);
  }

  const extraCash = Math.max(0, needed - cash);
  return {
    months: targetMonths,
    reached: extraCash === 0,
    extraCash: roundCents(extraCash),
    // Rounded down so the suggested spend really lasts the target.
    maxSpend: Math.floor(maxSpend * 100) / 100,
  };
}

export interface BalanceBurn {
  /** Average net burn a month; negative when the balance grew */
  netBurn: number;
  /** Months the current balance lasts at that burn; Infinity when it is not burning */
  runwayMonths: number;
}

/**
 * Average monthly net burn from two bank balances: (earlier − current) ÷ months.
 * Returns null when a balance is negative or not a number, or months is not above 0.
 */
export function burnFromBalances(
  earlierBalance: number,
  currentBalance: number,
  months: number,
): BalanceBurn | null {
  if (![earlierBalance, currentBalance, months].every(Number.isFinite)) return null;
  if (earlierBalance < 0 || currentBalance < 0 || months <= 0) return null;
  if (earlierBalance > MAX_AMOUNT || currentBalance > MAX_AMOUNT || months > 1200) return null;
  const netBurn = (earlierBalance - currentBalance) / months;
  return {
    netBurn: roundCents(netBurn),
    runwayMonths:
      netBurn > 0 ? Math.round((currentBalance / netBurn) * 10) / 10 : Number.POSITIVE_INFINITY,
  };
}

export type ParseAmountResult =
  | {
      ok: true;
      value: number;
      /** A Russian "500,000" was read as 500 000, not as 500.0 */
      commaGrouping: boolean;
    }
  | { ok: false; error: "empty" | "invalid" };

const SUFFIXES: Array<[RegExp, number]> = [
  [/(?:k|к|тыс\.?)$/i, 1e3],
  [/(?:m|mm|mln|млн\.?|м)$/i, 1e6],
  [/(?:b|bn|млрд\.?)$/i, 1e9],
];

/**
 * Reads a money amount the way founders type it: "500000", "500,000", "500 000",
 * "$500k", "1.5m", "1,5 млн", "500 тыс.", "2 млрд".
 *
 * On a Russian page "500,000" would be a decimal 500.0 by the general rule, which is
 * never a sensible bank balance: a single comma followed by exactly three digits is read
 * as thousands grouping and flagged with `commaGrouping` so the page can say so.
 */
export function parseAmount(
  input: string | null | undefined,
  lang: string | null | undefined,
): ParseAmountResult {
  const raw = String(input ?? "").trim();
  if (raw === "") return { ok: false, error: "empty" };

  let body = raw;
  let multiplier = 1;
  for (const [re, mult] of SUFFIXES) {
    if (re.test(body)) {
      body = body.replace(re, "").trim();
      multiplier = mult;
      break;
    }
  }
  if (body === "") return { ok: false, error: "invalid" };

  const pageLang: NumLang = normalizeLang(lang);
  let commaGrouping = false;
  const bare = body.replace(/^[$€£¥₽₸₴₹]+|[$€£¥₽₸₴₹]+$/g, "").trim();
  if (pageLang === "ru" && multiplier === 1 && /^[-−]?[1-9]\d{0,2},\d{3}$/.test(bare)) {
    body = bare.replace(",", "");
    commaGrouping = true;
  }

  const parsed = parseDecimal(body, lang);
  if (!parsed.ok) return { ok: false, error: "invalid" };
  const value = Math.round(parsed.value * multiplier * 100) / 100;
  if (!Number.isFinite(value)) return { ok: false, error: "invalid" };
  return { ok: true, value, commaGrouping };
}

/** Adds whole months to a date; a day that does not exist (31 Feb) becomes the month's last. */
export function addMonths(start: Date, months: number): Date {
  const y = start.getFullYear();
  const m = start.getMonth() + months;
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(start.getDate(), last));
}

/**
 * The calendar day a fractional runway ends on: whole months from `start`, then the
 * fraction of the following month in days. Month n of the table ends on addMonths(start, n).
 */
export function cashOutDate(start: Date, runwayMonths: number): Date {
  const whole = Math.floor(runwayMonths);
  const from = addMonths(start, whole);
  const to = addMonths(start, whole + 1);
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  const d = new Date(from);
  d.setDate(d.getDate() + Math.round((runwayMonths - whole) * days));
  return d;
}
