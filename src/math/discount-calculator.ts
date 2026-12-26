/**
 * Discount arithmetic: the sale price from a price and one or two percentages off, the
 * percentage from an old and a new price, and the price before a discount from the sale
 * price. Money is worked out in exact decimals (whole cents, or whole yen with
 * `decimals: 0`) and rounded half up once per line of the receipt, so the parts always add
 * up: price − first discount − coupon = sale price.
 *
 * Out-of-range input is never clamped: it comes back as an `error` naming the field.
 */

/** Largest price the calculator takes (a trillion); beyond it doubles lose the cents. */
export const MAX_PRICE = 1e12;

export type DiscountField = "price" | "percent" | "coupon" | "was" | "now" | "sale";

export type DiscountErrorCode =
  /** Not a finite number. */
  | "not-a-number"
  /** Below zero. */
  | "negative"
  /** Zero where only a price above zero makes sense. */
  | "zero"
  /** Above MAX_PRICE. */
  | "too-large"
  /** A percentage above 100. */
  | "over-100"
  /** The discounts add up to 100 %: a sale price of 0 says nothing about the old price. */
  | "full-discount";

export interface DiscountError {
  field: DiscountField;
  code: DiscountErrorCode;
}

export interface DiscountResult {
  valid: boolean;
  error?: DiscountError;
  /** Price before any discount, rounded to the currency's decimals. */
  originalPrice: number;
  /** Money taken off by the first discount. */
  firstDiscountAmount: number;
  /** Price after the first discount, before the coupon. */
  priceAfterFirst: number;
  /** Money taken off by the second (stacked) discount. */
  secondDiscountAmount: number;
  /** Price after every discount. */
  finalPrice: number;
  /** originalPrice − finalPrice, exactly. */
  savings: number;
  /** Combined discount in percent of the original price: 100 − (100 − a)(100 − b) / 100. */
  effectivePercent: number;
}

export type PriceChange = "discount" | "increase" | "none";

export interface PercentOffResult {
  valid: boolean;
  error?: DiscountError;
  /** Whether the new price is lower, higher or the same. */
  change: PriceChange;
  /** Size of the change in percent of the old price (always ≥ 0). */
  percent: number;
  /** Size of the change in money (always ≥ 0). */
  amount: number;
  /**
   * For a discount: how much the new price has to rise, in percent, to get back to the old
   * one. `null` when the new price is 0 or the price did not go down.
   */
  restorePercent: number | null;
}

export interface OriginalPriceResult {
  valid: boolean;
  error?: DiscountError;
  /** The price before the discount(s), rounded to the currency's decimals. */
  originalPrice: number;
  /** originalPrice − sale price. */
  savings: number;
  /** Combined discount in percent. */
  effectivePercent: number;
}

export interface DiscountOptions {
  /** Decimals the currency is paid in: 2 (cents, kopecks) or 0 (yen). Default 2. */
  decimals?: 0 | 2;
}

// ---------------------------------------------------------------------------- exact decimals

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

/** `num / den` rounded half up; both non-negative, `den` > 0. */
function divHalfUp(num: bigint, den: bigint): bigint {
  return (num * 2n + den) / (den * 2n);
}

/** A non-negative amount in whole minor units, half up. */
function toMinor(n: number, decimals: number): bigint {
  const d = toDec(n);
  return divHalfUp(d.units * pow10(decimals), pow10(d.scale));
}

function toMajor(minor: bigint, decimals: number): number {
  return Number(minor) / 10 ** decimals;
}

/** (100 − percent) as an exact fraction `num / den`, for 0 ≤ percent ≤ 100. */
function keptShare(percent: number): { num: bigint; den: bigint } {
  const p = toDec(percent);
  const den = pow10(p.scale) * 100n;
  return { num: den - p.units, den };
}

/** `minor` with `percent` % taken off, rounded half up to a whole minor unit. */
function takeOff(minor: bigint, percent: number): bigint {
  const k = keptShare(percent);
  return divHalfUp(minor * k.num, k.den);
}

/** Rounds away float noise such as 35.00000000000001 (six decimals is plenty for a percent). */
function clean(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

// ---------------------------------------------------------------------------- validation

/**
 * Why a price is not usable, or null when it is. A price of 0 is allowed only where it
 * means something (a 100 % sale price, "now 0").
 */
export function checkPrice(n: number, allowZero = false): DiscountErrorCode | null {
  if (!Number.isFinite(n)) return "not-a-number";
  if (n < 0) return "negative";
  if (n === 0 && !allowZero) return "zero";
  if (n > MAX_PRICE) return "too-large";
  return null;
}

/** Why a percentage off is not usable (it must be 0–100), or null when it is. */
export function checkPercent(n: number): DiscountErrorCode | null {
  if (!Number.isFinite(n)) return "not-a-number";
  if (n < 0) return "negative";
  if (n > 100) return "over-100";
  return null;
}

// ---------------------------------------------------------------------------- calculators

/** Combined effect of two discounts taken one after the other, in percent. */
export function stackedPercent(first: number, second: number): number {
  return clean(100 - ((100 - first) * (100 - second)) / 100);
}

/**
 * How much a price has to rise, in percent, to undo a discount of `percent` %:
 * percent / (100 − percent) × 100. 20 % off needs +25 %. NaN for 100 % and above.
 */
export function restorePercent(percent: number): number {
  if (!(percent >= 0 && percent < 100)) return Number.NaN;
  return clean((percent / (100 - percent)) * 100);
}

function invalidDiscount(error: DiscountError): DiscountResult {
  return {
    valid: false,
    error,
    originalPrice: 0,
    firstDiscountAmount: 0,
    priceAfterFirst: 0,
    secondDiscountAmount: 0,
    finalPrice: 0,
    savings: 0,
    effectivePercent: 0,
  };
}

/**
 * Sale price, discount amounts and savings for a price and a percentage off. An optional
 * second percentage (a coupon) is taken off the already reduced price, which is how
 * "extra 20 % off sale items" offers behave: 20 % + 20 % is 36 %, not 40 %.
 */
export function calculateDiscount(
  originalPrice: number,
  discountPercent: number,
  secondPercent = 0,
  options: DiscountOptions = {},
): DiscountResult {
  const decimals = options.decimals ?? 2;
  const priceErr = checkPrice(originalPrice);
  if (priceErr) return invalidDiscount({ field: "price", code: priceErr });
  const percentErr = checkPercent(discountPercent);
  if (percentErr) return invalidDiscount({ field: "percent", code: percentErr });
  const couponErr = checkPercent(secondPercent);
  if (couponErr) return invalidDiscount({ field: "coupon", code: couponErr });

  const price = toMinor(originalPrice, decimals);
  if (price === 0n) return invalidDiscount({ field: "price", code: "zero" });
  const afterFirst = takeOff(price, discountPercent);
  const final = takeOff(afterFirst, secondPercent);

  return {
    valid: true,
    originalPrice: toMajor(price, decimals),
    firstDiscountAmount: toMajor(price - afterFirst, decimals),
    priceAfterFirst: toMajor(afterFirst, decimals),
    secondDiscountAmount: toMajor(afterFirst - final, decimals),
    finalPrice: toMajor(final, decimals),
    savings: toMajor(price - final, decimals),
    effectivePercent: stackedPercent(discountPercent, secondPercent),
  };
}

/**
 * The percentage between an old and a new price. A lower new price is a discount; a higher
 * one is reported as an increase (a "sale" that is not one), never as a blank.
 */
export function calculatePercentOff(
  was: number,
  now: number,
  options: DiscountOptions = {},
): PercentOffResult {
  const decimals = options.decimals ?? 2;
  const invalid = (error: DiscountError): PercentOffResult => ({
    valid: false,
    error,
    change: "none",
    percent: 0,
    amount: 0,
    restorePercent: null,
  });
  const wasErr = checkPrice(was);
  if (wasErr) return invalid({ field: "was", code: wasErr });
  const nowErr = checkPrice(now, true);
  if (nowErr) return invalid({ field: "now", code: nowErr });

  const a = toMinor(was, decimals);
  const b = toMinor(now, decimals);
  if (a === 0n) return invalid({ field: "was", code: "zero" });
  const diff = a > b ? a - b : b - a;
  const change: PriceChange = b < a ? "discount" : b > a ? "increase" : "none";

  return {
    valid: true,
    change,
    percent: clean((Number(diff) / Number(a)) * 100),
    amount: toMajor(diff, decimals),
    restorePercent:
      change === "discount" && b > 0n ? clean((Number(diff) / Number(b)) * 100) : null,
  };
}

/**
 * The price before the discount(s), from the sale price: sale ÷ (1 − a/100) ÷ (1 − b/100).
 * A 25 % discount that left 74.99 started from 99.99.
 */
export function calculateOriginalPrice(
  salePrice: number,
  discountPercent: number,
  secondPercent = 0,
  options: DiscountOptions = {},
): OriginalPriceResult {
  const decimals = options.decimals ?? 2;
  const invalid = (error: DiscountError): OriginalPriceResult => ({
    valid: false,
    error,
    originalPrice: 0,
    savings: 0,
    effectivePercent: 0,
  });
  const saleErr = checkPrice(salePrice);
  if (saleErr) return invalid({ field: "sale", code: saleErr });
  const percentErr = checkPercent(discountPercent);
  if (percentErr) return invalid({ field: "percent", code: percentErr });
  const couponErr = checkPercent(secondPercent);
  if (couponErr) return invalid({ field: "coupon", code: couponErr });

  const first = keptShare(discountPercent);
  const second = keptShare(secondPercent);
  if (first.num === 0n || second.num === 0n) {
    return invalid({
      field: first.num === 0n ? "percent" : "coupon",
      code: "full-discount",
    });
  }
  const sale = toMinor(salePrice, decimals);
  if (sale === 0n) return invalid({ field: "sale", code: "zero" });
  const original = divHalfUp(sale * first.den * second.den, first.num * second.num);
  if (toMajor(original, decimals) > MAX_PRICE) {
    return invalid({ field: "sale", code: "too-large" });
  }

  return {
    valid: true,
    originalPrice: toMajor(original, decimals),
    savings: toMajor(original - sale, decimals),
    effectivePercent: stackedPercent(discountPercent, secondPercent),
  };
}
