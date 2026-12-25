/**
 * Tip and total for a bill, split between people, with optional round-up and tipping on the
 * amount before tax.
 *
 * All money is worked out in whole minor units (cents, kopecks; yen has none) with exact
 * decimal arithmetic, so a tip that ends in exactly half a cent rounds up: 10% of 10.25 is
 * 1.03, not the 1.02 that `Math.round(1.025 * 100)` gives. When a total does not divide
 * evenly, some people pay one minor unit more, so the shares always add up to the total.
 */

/** Largest bill accepted: a trillion with its cents still fits a double exactly at 1000 %. */
export const MAX_AMOUNT = 1e12;
/** Largest tip percentage accepted. */
export const MAX_TIP_PERCENT = 1000;
/** Largest party the bill can be split between. */
export const MAX_PEOPLE = 1000;

/** What gets rounded up to a whole step: nothing, the total, or each person's share. */
export type TipRound = "none" | "total" | "share";
/** The tip is taken from the bill minus the tax ("pretax") or from the whole bill. */
export type TipBase = "pretax" | "bill";

export interface TipOptions {
  /** Number of people, a whole number from 1 to MAX_PEOPLE. Default 1. */
  people?: number;
  /** Tax included in the bill, in money. Default 0. */
  tax?: number;
  /** Default "pretax": with no tax entered both bases are the same. */
  tipOn?: TipBase;
  round?: TipRound;
  /** Round up to a multiple of this amount (1 = whole dollars). Default 1. */
  roundStep?: number;
  /** Decimals of the currency: 2 for most, 0 for yen. Default 2. */
  decimals?: 0 | 2;
}

export type TipError =
  | "bill"
  | "bill-max"
  | "tip"
  | "tip-max"
  | "people"
  | "people-max"
  | "tax"
  | "tax-over"
  | "step";

/** A sum divided between people: `highCount` pay `high`, the rest pay `low`. */
export interface TipSplit {
  people: number;
  low: number;
  high: number;
  lowCount: number;
  highCount: number;
  /** True when everybody pays the same. */
  even: boolean;
}

export interface TipOk {
  ok: true;
  /** The amount the tip is taken from (the bill, or the bill minus tax). */
  base: number;
  tipPercent: number;
  /** base × percent, rounded half up to the currency's minor unit. */
  exactTip: number;
  /** The tip actually left: exactTip plus whatever rounding up added. */
  tip: number;
  total: number;
  /** What rounding up added to the total (0 without rounding). */
  roundedUpBy: number;
  /** tip ÷ base × 100, exact; differs from tipPercent only after rounding up. */
  effectivePercent: number;
  perPerson: TipSplit;
  tipPerPerson: TipSplit;
  decimals: 0 | 2;
}

export type TipOutcome = TipOk | { ok: false; error: TipError };

/** A non-negative decimal as an exact fraction: `units` / 10^`scale`. */
interface Dec {
  units: bigint;
  scale: number;
}

function pow10(n: number): bigint {
  return 10n ** BigInt(n);
}

/**
 * The decimal a person typed, exactly. `String(n)` is the shortest text that reads back as
 * the same double, so up to 15 significant digits it is the typed number itself.
 */
function toDec(n: number): Dec {
  const [mantissa = "0", exp = "0"] = String(n).split("e");
  const [int = "0", frac = ""] = mantissa.split(".");
  const scale = frac.length - Number(exp);
  const units = BigInt(int + frac);
  return scale >= 0 ? { units, scale } : { units: units * pow10(-scale), scale: 0 };
}

/** `num / den` rounded half up; both non-negative. */
function divHalfUp(num: bigint, den: bigint): bigint {
  return (num * 2n + den) / (den * 2n);
}

/** `num / den` rounded up; both non-negative. */
function divCeil(num: bigint, den: bigint): bigint {
  return (num + den - 1n) / den;
}

/** A typed non-negative amount in whole minor units, half up. */
function toMinor(n: number, decimals: number): bigint {
  const d = toDec(n);
  return divHalfUp(d.units * pow10(decimals), pow10(d.scale));
}

/** `percent`% of `minor` minor units, half up. */
function percentOf(minor: bigint, percent: number): bigint {
  const p = toDec(percent);
  return divHalfUp(minor * p.units, pow10(p.scale) * 100n);
}

function toMajor(minor: bigint, decimals: number): number {
  return Number(minor) / 10 ** decimals;
}

function split(minor: bigint, people: number, decimals: number): TipSplit {
  const n = BigInt(people);
  const low = minor / n;
  const highCount = Number(minor % n);
  const high = highCount > 0 ? low + 1n : low;
  return {
    people,
    low: toMajor(low, decimals),
    high: toMajor(high, decimals),
    lowCount: people - highCount,
    highCount,
    even: highCount === 0,
  };
}

/** Rejects a value that is not a finite number from `min` up (inclusive unless `above`). */
function bad(n: number, min: number, above = false): boolean {
  return !Number.isFinite(n) || (above ? n <= min : n < min);
}

/**
 * The tip, total and shares for a bill. `bill` is what the bill says before the tip (tax
 * included, if any); `tipPercent` is the rate; the rest is in `options`.
 */
export function computeTip(bill: number, tipPercent: number, options: TipOptions = {}): TipOutcome {
  const people = options.people ?? 1;
  const tax = options.tax ?? 0;
  const tipOn = options.tipOn ?? "pretax";
  const round = options.round ?? "none";
  const step = options.roundStep ?? 1;
  const decimals = options.decimals ?? 2;

  if (bad(bill, 0, true)) return { ok: false, error: "bill" };
  if (bill > MAX_AMOUNT) return { ok: false, error: "bill-max" };
  if (bad(tipPercent, 0)) return { ok: false, error: "tip" };
  if (tipPercent > MAX_TIP_PERCENT) return { ok: false, error: "tip-max" };
  if (bad(people, 1) || !Number.isInteger(people)) return { ok: false, error: "people" };
  if (people > MAX_PEOPLE) return { ok: false, error: "people-max" };
  if (bad(tax, 0)) return { ok: false, error: "tax" };

  const billMinor = toMinor(bill, decimals);
  if (billMinor === 0n) return { ok: false, error: "bill" };
  const taxMinor = toMinor(tax, decimals);
  if (taxMinor >= billMinor) return { ok: false, error: "tax-over" };

  const unit = pow10(decimals);
  let stepMinor = 1n;
  if (round !== "none") {
    if (bad(step, 0, true) || step > MAX_AMOUNT) return { ok: false, error: "step" };
    stepMinor = toMinor(step, decimals);
    // A step finer than the currency allows (0.001, or 0.5 yen) is not a step.
    if (stepMinor === 0n || stepMinor * pow10(toDec(step).scale) !== toDec(step).units * unit) {
      return { ok: false, error: "step" };
    }
  }

  const baseMinor = tipOn === "pretax" ? billMinor - taxMinor : billMinor;
  const exactTipMinor = percentOf(baseMinor, tipPercent);
  const exactTotal = billMinor + exactTipMinor;
  const n = BigInt(people);

  let totalMinor = exactTotal;
  if (round === "total") totalMinor = divCeil(exactTotal, stepMinor) * stepMinor;
  if (round === "share") totalMinor = divCeil(exactTotal, stepMinor * n) * stepMinor * n;
  const tipMinor = totalMinor - billMinor;

  // (tip / base) × 100 in integers, cut at 12 decimals: no float noise like 18.000000000000004.
  const effectivePercent = Number((tipMinor * 10n ** 12n * 100n) / baseMinor) / 1e12;

  return {
    ok: true,
    base: toMajor(baseMinor, decimals),
    tipPercent,
    exactTip: toMajor(exactTipMinor, decimals),
    tip: toMajor(tipMinor, decimals),
    total: toMajor(totalMinor, decimals),
    roundedUpBy: toMajor(totalMinor - exactTotal, decimals),
    effectivePercent,
    perPerson: split(totalMinor, people, decimals),
    tipPerPerson: split(tipMinor, people, decimals),
    decimals,
  };
}

/** The result shape of the first version of this engine. */
export interface TipResult {
  tipAmount: number;
  totalAmount: number;
  tipPerPerson: number;
  totalPerPerson: number;
  billPerPerson: number;
  valid: boolean;
}

/**
 * The first version's API, kept for existing callers: exact half-up cents now, and a party
 * that does not split evenly gets the larger share (nobody pays less than their part).
 * `people` below 1 or not a number counts as one person; a fraction is cut to a whole number.
 */
export function calculateTip(bill: number, tipPercent: number, people: number): TipResult {
  const split = Number.isFinite(people) && people >= 1 ? Math.floor(people) : 1;
  const r = computeTip(bill, tipPercent, { people: Math.min(split, MAX_PEOPLE) });
  if (!r.ok) {
    return {
      tipAmount: 0,
      totalAmount: 0,
      tipPerPerson: 0,
      totalPerPerson: 0,
      billPerPerson: 0,
      valid: false,
    };
  }
  const billShare = computeTip(bill, 0, { people: r.perPerson.people });
  return {
    tipAmount: r.tip,
    totalAmount: r.total,
    tipPerPerson: r.tipPerPerson.high,
    totalPerPerson: r.perPerson.high,
    billPerPerson: billShare.ok ? billShare.perPerson.high : 0,
    valid: true,
  };
}
