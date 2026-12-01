/**
 * Sales tax both ways: the tax and total from a pre-tax price and rate, or the pre-tax price
 * and tax contained in a total.
 */

export type SalesTaxMode = "add" | "remove";

export interface SalesTaxResult {
  /** Price before tax. */
  netAmount: number;
  /** Tax charged on the net amount. */
  taxAmount: number;
  /** What the customer actually pays. */
  grossAmount: number;
  /** Combined rate used for the calculation. */
  ratePercent: number;
  valid: boolean;
}

export interface TaxRateFromPricesResult {
  ratePercent: number;
  taxAmount: number;
  valid: boolean;
}

const EMPTY: SalesTaxResult = {
  netAmount: 0,
  taxAmount: 0,
  grossAmount: 0,
  ratePercent: 0,
  valid: false,
};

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

/** `num / den` rounded half up to an integer; both non-negative. */
function divHalfUp(num: bigint, den: bigint): number {
  return Number((num * 2n + den) / (den * 2n));
}

/** A typed (non-negative) number in whole cents. */
function toCents(n: number): number {
  const d = toDec(n);
  return divHalfUp(d.units * 100n, pow10(d.scale));
}

/** `rate`% of `amount` in whole cents. */
function percentCents(amount: number, rate: number): number {
  const a = toDec(amount);
  const r = toDec(rate);
  // amount × rate ÷ 100 in money is amount × rate in cents.
  return divHalfUp(a.units * r.units, pow10(a.scale + r.scale));
}

/** The pre-tax part of a tax-inclusive `gross`, in whole cents: gross ÷ (1 + rate). */
function netCents(gross: number, rate: number): number {
  const g = toDec(gross);
  const r = toDec(rate);
  const one = pow10(r.scale);
  return divHalfUp(g.units * one * 10000n, pow10(g.scale) * (one * 100n + r.units));
}

/**
 * Rounds a computed value half-up to `places` decimals as decimal arithmetic would: 15
 * significant digits trim the float noise, so 2.175 × 100 = 217.49999999999997 is 217.5.
 * Amounts that have to keep their cents at any size go through the exact helpers above.
 */
function roundTo(n: number, places: number): number {
  if (!Number.isFinite(n)) return n;
  const factor = 10 ** places;
  return Math.round(Number((n * factor).toPrecision(15))) / factor;
}

export function round2(n: number): number {
  return roundTo(n, 2);
}

/** Rates carry three decimals in the wild (New York City is 8.875%), so keep four. */
function round4(n: number): number {
  return roundTo(n, 4);
}

/**
 * Largest amount the calculator accepts. An amount under ten trillion with its cents has at
 * most 15 significant digits, which a double always holds; further up cents start to merge.
 */
export const MAX_AMOUNT = 1e13;

function cleanRate(rate: number): number {
  if (!Number.isFinite(rate) || rate < 0) return 0;
  return Math.min(rate, 1000);
}

function cleanAmount(amount: number): number | null {
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_AMOUNT) return null;
  return amount;
}

/** A rate a person could mean: 0–100%. Anything else should be flagged, not clamped. */
export function isPlausibleRate(ratePercent: number): boolean {
  return Number.isFinite(ratePercent) && ratePercent >= 0 && ratePercent <= 100;
}

/**
 * US sales tax stacks: state rate, then county, then city, then any special
 * transit or stadium district. They add together, they do not compound.
 */
export function combineTaxRates(...rates: number[]): number {
  let total = 0;
  for (const rate of rates) {
    total += cleanRate(rate);
  }
  return round4(Math.min(total, 1000));
}

/** Forward calculation: a shelf price plus tax. */
export function addSalesTax(netAmount: number, ratePercent: number): SalesTaxResult {
  const net = cleanAmount(netAmount);
  if (net === null) return EMPTY;

  const rate = cleanRate(ratePercent);
  const netC = toCents(net);
  const taxC = percentCents(net, rate);

  return {
    netAmount: netC / 100,
    taxAmount: taxC / 100,
    // Total = the two figures shown, so net + tax always equals the total on screen.
    grossAmount: (netC + taxC) / 100,
    ratePercent: rate,
    valid: true,
  };
}

/**
 * Reverse (tax-inclusive) calculation: a receipt total back to the pre-tax price.
 * Dividing by 1 + rate is the part people get wrong — subtracting the rate from
 * the gross gives a different, smaller number.
 */
export function removeSalesTax(grossAmount: number, ratePercent: number): SalesTaxResult {
  const gross = cleanAmount(grossAmount);
  if (gross === null) return EMPTY;

  const rate = cleanRate(ratePercent);
  const grossC = toCents(gross);
  const netC = netCents(gross, rate);

  return {
    netAmount: netC / 100,
    // The tax is what is left of the total once the net is taken out, so the three
    // figures always add up.
    taxAmount: (grossC - netC) / 100,
    grossAmount: grossC / 100,
    ratePercent: rate,
    valid: true,
  };
}

export function calculateSalesTax(
  amount: number,
  ratePercent: number,
  mode: SalesTaxMode = "add",
): SalesTaxResult {
  return mode === "remove" ? removeSalesTax(amount, ratePercent) : addSalesTax(amount, ratePercent);
}

/** Works the rate back out of a receipt that shows both a subtotal and a total. */
export function taxRateFromPrices(netAmount: number, grossAmount: number): TaxRateFromPricesResult {
  const net = cleanAmount(netAmount);
  const gross = cleanAmount(grossAmount);

  if (net === null || gross === null || net === 0 || gross < net) {
    return { ratePercent: 0, taxAmount: 0, valid: false };
  }

  return {
    ratePercent: round4(((gross - net) / net) * 100),
    taxAmount: (toCents(gross) - toCents(net)) / 100,
    valid: true,
  };
}

/**
 * Splits the tax across the jurisdictions that levy it, so a $107.25 receipt can
 * show how much went to the state and how much to the city. The last entry absorbs
 * the rounding remainder, which is how the cents stay consistent with the total.
 * Pass `totalTax` — the tax actually shown — so the parts add up to it in reverse
 * mode too, where the net is itself a rounded result.
 */
export function splitTaxAmount(netAmount: number, rates: number[], totalTax?: number): number[] {
  const net = cleanAmount(netAmount);
  const cleaned = (rates ?? []).map(cleanRate);
  if (net === null || cleaned.length === 0) return cleaned.map(() => 0);

  const total =
    totalTax !== undefined && Number.isFinite(totalTax) && totalTax >= 0
      ? toCents(totalTax)
      : percentCents(net, combineTaxRates(...cleaned));
  const parts = cleaned.map((rate) => percentCents(net, rate));
  const sum = parts.reduce((a, b) => a + b, 0);

  const lastIndex = parts.length - 1;
  parts[lastIndex] += total - sum;
  return parts.map((cents) => cents / 100);
}

// ---------------------------------------------------------------------------
// US state rates
// ---------------------------------------------------------------------------

export interface UsStateRate {
  /** Two-letter USPS code. */
  code: string;
  name: string;
  /** Statewide rate, %. Mandatory statewide local add-ons (CA, UT, VA) are included. */
  state: number;
  /** Population-weighted average of local rates, %. Never below 0 here (see NJ). */
  avgLocal: number;
  /** State + average local, %, as Tax Foundation publishes it (two decimals). */
  combined: number;
  /** Highest local rate added to the state rate anywhere in the state, %. */
  maxLocal: number;
  /** A lower rate charged instead of the state rate in part of the state, %. */
  reduced?: number;
}

/** Where the numbers in US_SALES_TAX_RATES come from. */
export const US_RATES_SOURCE = {
  publisher: "Tax Foundation",
  title: "State and Local Sales Tax Rates, Midyear 2026",
  url: "https://taxfoundation.org/data/all/state/2026-sales-tax-rates-midyear/",
  asOf: "2026-07-01",
  localAsOf: "2026-01-01",
  /** Population-weighted national average of the combined rate, %. */
  nationalAverage: 7.53,
} as const;

/**
 * Tax Foundation, midyear 2026 (rates as of July 1, 2026; local averages population-weighted
 * as of January 1, 2026). It prints state rates to two decimals; the four states whose
 * statutory rate has a third decimal keep it here (MN 6.875, NJ 6.625, MO 4.225, NM 4.875),
 * because that is what a till charges. New Jersey has no local add-on: Salem County and the
 * Urban Enterprise Zones charge 3.3125%, half the state rate, instead of it (NJ Division of
 * Taxation, https://www.nj.gov/treasury/taxation/ratechange/su-urban.shtml). The source prints
 * that as a local average of -0.02% and a highest local rate of 3.31%; here it is `reduced`,
 * and both local columns are 0. The 2-decimal `combined` column is copied as published.
 */
export const US_SALES_TAX_RATES: readonly UsStateRate[] = [
  { code: "AL", name: "Alabama", state: 4, avgLocal: 5.46, combined: 9.46, maxLocal: 8 },
  { code: "AK", name: "Alaska", state: 0, avgLocal: 1.82, combined: 1.82, maxLocal: 7.85 },
  { code: "AZ", name: "Arizona", state: 5.6, avgLocal: 2.94, combined: 8.54, maxLocal: 5.3 },
  { code: "AR", name: "Arkansas", state: 6.5, avgLocal: 2.98, combined: 9.48, maxLocal: 6.13 },
  { code: "CA", name: "California", state: 7.25, avgLocal: 1.78, combined: 9.03, maxLocal: 5.25 },
  { code: "CO", name: "Colorado", state: 2.9, avgLocal: 4.99, combined: 7.89, maxLocal: 9.1 },
  { code: "CT", name: "Connecticut", state: 6.35, avgLocal: 0, combined: 6.35, maxLocal: 0 },
  { code: "DE", name: "Delaware", state: 0, avgLocal: 0, combined: 0, maxLocal: 0 },
  { code: "DC", name: "District of Columbia", state: 6, avgLocal: 0, combined: 6, maxLocal: 0 },
  { code: "FL", name: "Florida", state: 6, avgLocal: 0.98, combined: 6.98, maxLocal: 2 },
  { code: "GA", name: "Georgia", state: 4, avgLocal: 3.56, combined: 7.56, maxLocal: 5 },
  { code: "HI", name: "Hawaii", state: 4, avgLocal: 0.5, combined: 4.5, maxLocal: 0.5 },
  { code: "ID", name: "Idaho", state: 6, avgLocal: 0.03, combined: 6.03, maxLocal: 3 },
  { code: "IL", name: "Illinois", state: 6.25, avgLocal: 2.73, combined: 8.98, maxLocal: 4.75 },
  { code: "IN", name: "Indiana", state: 7, avgLocal: 0, combined: 7, maxLocal: 0 },
  { code: "IA", name: "Iowa", state: 6, avgLocal: 0.94, combined: 6.94, maxLocal: 1 },
  { code: "KS", name: "Kansas", state: 6.5, avgLocal: 2.21, combined: 8.71, maxLocal: 4.25 },
  { code: "KY", name: "Kentucky", state: 6, avgLocal: 0, combined: 6, maxLocal: 0 },
  { code: "LA", name: "Louisiana", state: 5, avgLocal: 5.13, combined: 10.13, maxLocal: 7 },
  { code: "ME", name: "Maine", state: 5.5, avgLocal: 0, combined: 5.5, maxLocal: 0 },
  { code: "MD", name: "Maryland", state: 6, avgLocal: 0, combined: 6, maxLocal: 0 },
  { code: "MA", name: "Massachusetts", state: 6.25, avgLocal: 0, combined: 6.25, maxLocal: 0 },
  { code: "MI", name: "Michigan", state: 6, avgLocal: 0, combined: 6, maxLocal: 0 },
  { code: "MN", name: "Minnesota", state: 6.875, avgLocal: 1.26, combined: 8.14, maxLocal: 3 },
  { code: "MS", name: "Mississippi", state: 7, avgLocal: 0.06, combined: 7.06, maxLocal: 1 },
  { code: "MO", name: "Missouri", state: 4.225, avgLocal: 4.22, combined: 8.44, maxLocal: 6.25 },
  { code: "MT", name: "Montana", state: 0, avgLocal: 0, combined: 0, maxLocal: 0 },
  { code: "NE", name: "Nebraska", state: 5.5, avgLocal: 1.48, combined: 6.98, maxLocal: 2 },
  { code: "NV", name: "Nevada", state: 6.85, avgLocal: 1.39, combined: 8.24, maxLocal: 1.53 },
  { code: "NH", name: "New Hampshire", state: 0, avgLocal: 0, combined: 0, maxLocal: 0 },
  {
    code: "NJ",
    name: "New Jersey",
    state: 6.625,
    avgLocal: 0,
    combined: 6.6,
    maxLocal: 0,
    reduced: 3.3125,
  },
  { code: "NM", name: "New Mexico", state: 4.875, avgLocal: 2.8, combined: 7.68, maxLocal: 4.56 },
  { code: "NY", name: "New York", state: 4, avgLocal: 4.54, combined: 8.54, maxLocal: 4.88 },
  { code: "NC", name: "North Carolina", state: 4.75, avgLocal: 2.35, combined: 7.1, maxLocal: 3.5 },
  { code: "ND", name: "North Dakota", state: 5, avgLocal: 2.09, combined: 7.09, maxLocal: 3.75 },
  { code: "OH", name: "Ohio", state: 5.75, avgLocal: 1.54, combined: 7.29, maxLocal: 2.25 },
  { code: "OK", name: "Oklahoma", state: 4.5, avgLocal: 4.56, combined: 9.06, maxLocal: 7 },
  { code: "OR", name: "Oregon", state: 0, avgLocal: 0, combined: 0, maxLocal: 0 },
  { code: "PA", name: "Pennsylvania", state: 6, avgLocal: 0.34, combined: 6.34, maxLocal: 2 },
  { code: "RI", name: "Rhode Island", state: 7, avgLocal: 0, combined: 7, maxLocal: 0 },
  { code: "SC", name: "South Carolina", state: 6, avgLocal: 1.49, combined: 7.49, maxLocal: 3 },
  { code: "SD", name: "South Dakota", state: 4.2, avgLocal: 1.91, combined: 6.11, maxLocal: 4.5 },
  { code: "TN", name: "Tennessee", state: 7, avgLocal: 2.61, combined: 9.61, maxLocal: 2.75 },
  { code: "TX", name: "Texas", state: 6.25, avgLocal: 1.95, combined: 8.2, maxLocal: 2 },
  { code: "UT", name: "Utah", state: 6.1, avgLocal: 1.32, combined: 7.42, maxLocal: 4.7 },
  { code: "VT", name: "Vermont", state: 6, avgLocal: 0.43, combined: 6.43, maxLocal: 1 },
  { code: "VA", name: "Virginia", state: 5.3, avgLocal: 0.47, combined: 5.77, maxLocal: 2.7 },
  { code: "WA", name: "Washington", state: 6.5, avgLocal: 3.07, combined: 9.57, maxLocal: 4.2 },
  { code: "WV", name: "West Virginia", state: 6, avgLocal: 0.6, combined: 6.6, maxLocal: 1.4 },
  { code: "WI", name: "Wisconsin", state: 5, avgLocal: 0.72, combined: 5.72, maxLocal: 2.9 },
  { code: "WY", name: "Wyoming", state: 4, avgLocal: 1.39, combined: 5.39, maxLocal: 3 },
];

export function findUsState(code: string): UsStateRate | undefined {
  const key = code.trim().toUpperCase();
  return US_SALES_TAX_RATES.find((s) => s.code === key);
}

export interface UsStateRange {
  /** Lowest rate a buyer can meet in the state: the state rate, or a reduced one. */
  min: number;
  /** State + population-weighted average local rate. */
  typical: number;
  /** State + the highest local rate in the state. */
  max: number;
}

/** The span of rates a buyer can meet in one state, from the lowest to the local maximum. */
export function usStateRange(s: UsStateRate): UsStateRange {
  return {
    min: s.reduced ?? s.state,
    typical: combineTaxRates(s.state, s.avgLocal),
    max: combineTaxRates(s.state, s.maxLocal),
  };
}

/** States (and D.C.) ranked by the published combined rate, highest first; ties by name. */
export function usStatesByCombined(): UsStateRate[] {
  return [...US_SALES_TAX_RATES].sort(
    (a, b) => b.combined - a.combined || a.name.localeCompare(b.name, "en"),
  );
}

// ---------------------------------------------------------------------------
// Discounts and coupons
// ---------------------------------------------------------------------------

/**
 * How a price reduction meets the tax. A store discount or store coupon lowers the price the
 * tax is charged on. A manufacturer coupon is paid back to the store by the manufacturer, so
 * many states tax the full pre-coupon price, and the coupon comes off after tax.
 */
export type DiscountKind = "store" | "manufacturer";

export interface DiscountedSaleInput {
  /** Shelf price before any reduction. */
  price: number;
  /** Size of the reduction: a percent of the price, or an amount of money. */
  discount: number;
  discountIsPercent: boolean;
  kind: DiscountKind;
  ratePercent: number;
}

export interface DiscountedSale {
  /** Shelf price, rounded to cents. */
  price: number;
  /** Money taken off, never more than the price. */
  discount: number;
  /** Price after the reduction: what the "price before tax" card shows. */
  netAmount: number;
  /** The amount the tax is charged on. */
  taxableAmount: number;
  taxAmount: number;
  /** What the buyer pays: netAmount + taxAmount. */
  grossAmount: number;
  ratePercent: number;
  valid: boolean;
}

const EMPTY_SALE: DiscountedSale = {
  price: 0,
  discount: 0,
  netAmount: 0,
  taxableAmount: 0,
  taxAmount: 0,
  grossAmount: 0,
  ratePercent: 0,
  valid: false,
};

/**
 * A shelf price with a discount or coupon, then sales tax. $100 with 20% off at 8%: a store
 * discount gives 80 + 6.40 = 86.40; a manufacturer coupon is taxed on the full 100, so
 * 80 + 8.00 = 88.00. A percent above 100 or a reduction bigger than the price is invalid,
 * not clamped, so a typo shows up instead of a free item.
 */
export function discountedSale(input: DiscountedSaleInput): DiscountedSale {
  const price = cleanAmount(input.price);
  if (price === null) return EMPTY_SALE;
  const d = input.discount;
  if (!Number.isFinite(d) || d < 0) return EMPTY_SALE;
  if (input.discountIsPercent ? d > 100 : d > price) return EMPTY_SALE;

  const rate = cleanRate(input.ratePercent);
  const priceC = toCents(price);
  const discountC = input.discountIsPercent ? percentCents(price, d) : toCents(d);
  const netC = Math.max(0, priceC - discountC);
  const taxableAmount = (input.kind === "manufacturer" ? priceC : netC) / 100;
  const taxC = percentCents(taxableAmount, rate);
  return {
    price: priceC / 100,
    discount: discountC / 100,
    netAmount: netC / 100,
    taxableAmount,
    taxAmount: taxC / 100,
    grossAmount: (netC + taxC) / 100,
    ratePercent: rate,
    valid: true,
  };
}

/**
 * Price before tax for a list of tax-inclusive totals at one rate: the answer to
 * "how much of $100 is tax at 8.25%". Each row is removeSalesTax, so it matches the tool.
 */
export function reverseTaxTable(
  totals: number[],
  ratePercent: number,
): { total: number; net: number; tax: number }[] {
  return totals.map((t) => {
    const r = removeSalesTax(t, ratePercent);
    return { total: r.grossAmount, net: r.netAmount, tax: r.taxAmount };
  });
}
