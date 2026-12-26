/**
 * Credit card number validation.
 *
 * Pure arithmetic and pattern matching — no DOM, no network. The Luhn checksum catches
 * typos and transpositions; the brand rules come from published IIN (issuer identification
 * number) ranges. A number that passes both is well-formed, not necessarily a live account.
 *
 * Range sources: the IIN table of the Wikipedia article "Payment card number" (checked
 * 2026-12-24) for the networks and lengths, bindb.com card schemes for Belkart 9112, and
 * the Elo ranges of braintree/credit-card-type (MIT).
 */

export type CardBrand =
  | "visa"
  | "mastercard"
  | "amex"
  | "discover"
  | "jcb"
  | "diners"
  | "unionpay"
  | "maestro"
  | "mir"
  | "elo"
  | "verve"
  | "troy"
  | "belkart"
  | "uzcard"
  | "humo"
  | "unknown";

export interface BrandInfo {
  brand: CardBrand;
  label: string;
  /** Valid total digit lengths for this brand. */
  lengths: number[];
  /** Length of the CVV / CVC / CID security code; 0 when the tool does not know it. */
  cvvLength: number;
  /** Digit grouping used when the number is formatted for display. */
  gaps: number[];
}

/** One IIN range: every number whose first `digits` digits fall in [from, to]. */
export interface PrefixRule {
  brand: CardBrand;
  from: number;
  to: number;
  /** How many leading digits the range is written in. */
  digits: number;
  /** Network the card is also accepted on (UnionPay cards routed over Discover). */
  acceptedOn?: CardBrand;
}

export interface CardValidationResult {
  /** The card digits (ASCII, at most 19), with every separator and other character removed. */
  digits: string;
  /** Digits regrouped for display, e.g. "4111 1111 1111 1111". */
  formatted: string;
  brand: CardBrand;
  brandLabel: string;
  /** Second network the card is accepted on, or "" (e.g. UnionPay 622126–622925 on Discover). */
  acceptedOn: CardBrand | "";
  /** True when the Luhn check digit matches. */
  luhnValid: boolean;
  /** True when the digit count is valid for the detected brand (12–19 for an unknown one). */
  lengthValid: boolean;
  /** Luhn passes, length fits the brand, and the brand is recognised. */
  valid: boolean;
  /**
   * "valid" — passes everything; "unrecognised" — the checksum and length are fine but the
   * prefix is in none of the known ranges (a regional network, not an error); "invalid";
   * "empty" — no digits at all.
   */
  status: "valid" | "unrecognised" | "invalid" | "empty";
  length: number;
  /** Expected lengths for the detected brand; 12–19 when the brand is unknown. */
  expectedLengths: number[];
  cvvLength: number;
  /** The first 6 digits, which identify the issuer. Empty if fewer than 6 digits. */
  iin: string;
  /** Machine-readable reason the number was not accepted, or "" when valid. */
  issue: "" | "empty" | "non-digits" | "unknown-brand" | "bad-length" | "luhn";
  /** Characters dropped because they are neither digits nor spaces / dashes. */
  ignored: number;
  /** Digits dropped beyond the 19-digit maximum. */
  truncated: number;
}

/** ISO/IEC 7812 caps a card number at 19 digits. */
export const MAX_CARD_DIGITS = 19;
/** Lengths accepted for a number whose network is not recognised. */
const ANY_CARD_LENGTHS = [12, 13, 14, 15, 16, 17, 18, 19];
const GAPS_4444 = [4, 8, 12, 16];
const GAPS_465 = [4, 10];

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

const BRANDS: BrandInfo[] = [
  { brand: "visa", label: "Visa", lengths: [13, 16, 19], cvvLength: 3, gaps: GAPS_4444 },
  { brand: "mastercard", label: "Mastercard", lengths: [16], cvvLength: 3, gaps: GAPS_4444 },
  { brand: "amex", label: "American Express", lengths: [15], cvvLength: 4, gaps: GAPS_465 },
  { brand: "discover", label: "Discover", lengths: range(16, 19), cvvLength: 3, gaps: GAPS_4444 },
  { brand: "jcb", label: "JCB", lengths: range(16, 19), cvvLength: 3, gaps: GAPS_4444 },
  { brand: "diners", label: "Diners Club", lengths: range(14, 19), cvvLength: 3, gaps: GAPS_465 },
  { brand: "unionpay", label: "UnionPay", lengths: range(16, 19), cvvLength: 3, gaps: GAPS_4444 },
  { brand: "maestro", label: "Maestro", lengths: range(12, 19), cvvLength: 3, gaps: GAPS_4444 },
  { brand: "mir", label: "Mir", lengths: range(16, 19), cvvLength: 3, gaps: GAPS_4444 },
  { brand: "elo", label: "Elo", lengths: [16], cvvLength: 3, gaps: GAPS_4444 },
  { brand: "verve", label: "Verve", lengths: [16, 18, 19], cvvLength: 3, gaps: GAPS_4444 },
  { brand: "troy", label: "Troy", lengths: [16], cvvLength: 3, gaps: GAPS_4444 },
  { brand: "belkart", label: "Belkart", lengths: [16], cvvLength: 0, gaps: GAPS_4444 },
  { brand: "uzcard", label: "Uzcard", lengths: [16], cvvLength: 0, gaps: GAPS_4444 },
  { brand: "humo", label: "Humo", lengths: [16], cvvLength: 0, gaps: GAPS_4444 },
];

const UNKNOWN: BrandInfo = {
  brand: "unknown",
  label: "Unknown",
  lengths: ANY_CARD_LENGTHS,
  cvvLength: 0,
  gaps: GAPS_4444,
};

/** `[from, to]` pairs written as numbers; a single number means from === to. */
type Span = number | [number, number];

function rules(brand: CardBrand, spans: Span[], acceptedOn?: CardBrand): PrefixRule[] {
  return spans.map((span) => {
    const [from, to] = typeof span === "number" ? [span, span] : span;
    const rule: PrefixRule = { brand, from, to, digits: String(from).length };
    if (acceptedOn) rule.acceptedOn = acceptedOn;
    return rule;
  });
}

/**
 * The longest matching prefix wins, so a narrow range (Elo 650031–650033, Verve 506099–506198)
 * overrides the wide one it sits in (Discover 65, Maestro 50).
 */
const PREFIX_RULES: PrefixRule[] = [
  ...rules("visa", [4]),
  ...rules("mastercard", [
    [51, 55],
    [2221, 2720],
  ]),
  ...rules("amex", [34, 37]),
  ...rules("discover", [6011, [644, 649], 65]),
  ...rules("unionpay", [62, 81]),
  ...rules("unionpay", [[622126, 622925]], "discover"),
  ...rules("jcb", [[3528, 3589]]),
  ...rules("diners", [[300, 305], 3095, 36, [38, 39]]),
  ...rules("maestro", [50, [56, 58], 6304, 67]),
  ...rules("mir", [[2200, 2204]]),
  ...rules("elo", [
    401178,
    401179,
    431274,
    438935,
    451416,
    457393,
    457631,
    457632,
    504175,
    [506699, 506778],
    [509000, 509999],
    627780,
    636297,
    636368,
    [650031, 650033],
    [650035, 650051],
    [650405, 650439],
    [650485, 650538],
    [650541, 650598],
    [650700, 650718],
    [650720, 650727],
    [650901, 650978],
    [651652, 651679],
    [655000, 655019],
    [655021, 655058],
  ]),
  ...rules("verve", [
    [506099, 506198],
    [507865, 507964],
    [650002, 650027],
  ]),
  ...rules("troy", [9792]),
  ...rules("belkart", [9112]),
  ...rules("uzcard", [8600, 5614]),
  ...rules("humo", [9860]),
];

export function getBrandInfo(brand: CardBrand): BrandInfo {
  return BRANDS.find((entry) => entry.brand === brand) ?? UNKNOWN;
}

export function listBrands(): BrandInfo[] {
  return BRANDS.map((entry) => ({ ...entry, lengths: [...entry.lengths], gaps: [...entry.gaps] }));
}

/** Every IIN range the detector knows, for reference tables. */
export function listPrefixRules(): PrefixRule[] {
  return PREFIX_RULES.map((rule) => ({ ...rule }));
}

export interface FirstDigitRow {
  digit: string;
  networks: { brand: CardBrand; label: string; ranges: string[] }[];
}

/** The known ranges grouped by first digit (ISO/IEC 7812 major industry identifier). */
export function prefixesByFirstDigit(): FirstDigitRow[] {
  const rows = new Map<string, FirstDigitRow>();
  for (const rule of PREFIX_RULES) {
    const digit = String(rule.from)[0];
    const row = rows.get(digit) ?? { digit, networks: [] };
    rows.set(digit, row);
    let network = row.networks.find((entry) => entry.brand === rule.brand);
    if (!network) {
      network = { brand: rule.brand, label: getBrandInfo(rule.brand).label, ranges: [] };
      row.networks.push(network);
    }
    network.ranges.push(rule.from === rule.to ? String(rule.from) : `${rule.from}–${rule.to}`);
  }
  return [...rows.values()].sort((a, b) => a.digit.localeCompare(b.digit));
}

/** The rule with the longest prefix that the digits fully match, or null. */
function matchRule(digits: string): PrefixRule | null {
  let best: PrefixRule | null = null;
  for (const rule of PREFIX_RULES) {
    if (digits.length < rule.digits) continue;
    const value = Number(digits.slice(0, rule.digits));
    if (value >= rule.from && value <= rule.to && (!best || rule.digits > best.digits)) {
      best = rule;
    }
  }
  if (best) return best;

  // Too few digits typed for any full match: name the brand only if every range that
  // could still match belongs to one network ("35" can only become JCB).
  let only: PrefixRule | null = null;
  for (const rule of PREFIX_RULES) {
    if (digits.length >= rule.digits) continue;
    const scale = 10 ** (rule.digits - digits.length);
    const low = Number(digits) * scale;
    const high = low + scale - 1;
    if (rule.to < low || rule.from > high) continue;
    if (only && (only.brand !== rule.brand || only.acceptedOn !== rule.acceptedOn)) return null;
    only = rule;
  }
  return only;
}

/**
 * Detect the card brand from its IIN prefix. Works on partial input so the UI can
 * show a brand while the user is still typing.
 */
export function detectBrand(digits: string): CardBrand {
  if (!/^\d+$/.test(digits)) return "unknown";
  return matchRule(digits)?.brand ?? "unknown";
}

/**
 * Luhn (mod 10) checksum. Doubles every second digit from the right, subtracts 9 from
 * any result above 9, and requires the total to be divisible by 10.
 */
export function luhnCheck(digits: string): boolean {
  if (digits.length < 2 || !/^\d+$/.test(digits)) return false;
  return luhnSum(digits, false) % 10 === 0;
}

/** One digit of the Luhn calculation, in the order the digits were entered. */
export interface LuhnStep {
  digit: number;
  /** True for every second digit counted from the right (the check digit itself is not doubled). */
  doubled: boolean;
  /** What the digit adds to the sum: the digit, or its double minus 9 when the double is over 9. */
  value: number;
}

export interface LuhnBreakdown {
  steps: LuhnStep[];
  sum: number;
  /** The sum divides by 10 (and there are at least two digits). */
  valid: boolean;
  /** The last digit that would make the number pass, given every digit before it. */
  expectedCheckDigit: number;
  /** The digit to append after all the digits so that the longer number passes. */
  appendDigit: number;
}

function assertDigits(digits: string): void {
  if (!/^\d*$/.test(digits)) throw new TypeError("Luhn input must contain ASCII digits only");
}

/** Sum of the digits with every second one from the right doubled, starting with the last. */
function luhnSum(digits: string, doubleLast: boolean): number {
  let sum = 0;
  let double = doubleLast;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = digits.charCodeAt(i) - 48;
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum;
}

/**
 * The Luhn check digit for a payload: the digit that, appended at the right, makes the whole
 * number pass. "7992739871" -> 3.
 */
export function luhnCheckDigit(payload: string): number {
  assertDigits(payload);
  return (10 - (luhnSum(payload, true) % 10)) % 10;
}

/** Every step of the Luhn check, for showing the calculation. */
export function luhnBreakdown(digits: string): LuhnBreakdown {
  assertDigits(digits);
  const steps: LuhnStep[] = [];
  let sum = 0;
  const last = digits.length - 1;
  for (let i = 0; i < digits.length; i += 1) {
    const digit = digits.charCodeAt(i) - 48;
    const doubled = (last - i) % 2 === 1;
    let value = doubled ? digit * 2 : digit;
    if (value > 9) value -= 9;
    steps.push({ digit, doubled, value });
    sum += value;
  }
  return {
    steps,
    sum,
    valid: digits.length >= 2 && sum % 10 === 0,
    expectedCheckDigit: digits ? luhnCheckDigit(digits.slice(0, -1)) : 0,
    appendDigit: luhnCheckDigit(digits),
  };
}

export function formatCardNumber(digits: string, gaps: number[]): string {
  if (digits.length === 0) return "";
  const parts: string[] = [];
  let start = 0;
  for (const gap of gaps) {
    if (gap >= digits.length) break;
    parts.push(digits.slice(start, gap));
    start = gap;
  }
  parts.push(digits.slice(start));
  return parts.filter(Boolean).join(" ");
}

const ANY_DIGIT = /\p{Nd}/u;
const SEPARATOR = /[\s\-\u2010-\u2015\u2212]/u;

/** ASCII value of a Unicode decimal digit (Unicode keeps each 0–9 set contiguous). */
function digitValue(char: string): number {
  const code = char.codePointAt(0) ?? 48;
  if (code >= 48 && code <= 57) return code - 48;
  let start = code;
  while (ANY_DIGIT.test(String.fromCodePoint(start - 1))) start -= 1;
  return (code - start) % 10;
}

/**
 * Turn raw input into ASCII digits: decimal digits of any script (full-width ４, Arabic-Indic ٤)
 * count, spaces and dashes are separators, anything else is counted in `ignored`.
 */
export function normalizeCardInput(input: string): { digits: string; ignored: number } {
  let digits = "";
  let ignored = 0;
  for (const char of input) {
    if (ANY_DIGIT.test(char)) digits += String(digitValue(char));
    else if (!SEPARATOR.test(char)) ignored += 1;
  }
  return { digits, ignored };
}

export function validateCardNumber(input: string): CardValidationResult {
  const normalized = normalizeCardInput(input);
  const digits = normalized.digits.slice(0, MAX_CARD_DIGITS);
  const truncated = normalized.digits.length - digits.length;
  const rule = digits ? matchRule(digits) : null;
  const brand = rule?.brand ?? "unknown";
  const info = getBrandInfo(brand);
  const gaps = brand === "diners" && digits.length > 14 ? GAPS_4444 : info.gaps;

  const base = {
    digits,
    formatted: formatCardNumber(digits, gaps),
    brand,
    brandLabel: info.label,
    acceptedOn: rule?.acceptedOn ?? ("" as const),
    length: digits.length,
    expectedLengths: [...info.lengths],
    cvvLength: info.cvvLength,
    iin: digits.length >= 6 ? digits.slice(0, 6) : "",
    ignored: normalized.ignored,
    truncated,
  };

  if (digits.length === 0) {
    return {
      ...base,
      luhnValid: false,
      lengthValid: false,
      valid: false,
      status: "empty",
      issue: normalized.ignored > 0 ? "non-digits" : "empty",
    };
  }

  const luhnValid = luhnCheck(digits);
  const lengthValid = info.lengths.includes(digits.length);
  const valid = luhnValid && lengthValid && brand !== "unknown";

  let issue: CardValidationResult["issue"] = "";
  if (!lengthValid) issue = "bad-length";
  else if (!luhnValid) issue = "luhn";
  else if (brand === "unknown") issue = "unknown-brand";

  const status = valid ? "valid" : issue === "unknown-brand" ? "unrecognised" : "invalid";
  return { ...base, luhnValid, lengthValid, valid, status, issue };
}

/** A Luhn number that is not a card (IMEI, SIN, NPI…) may be longer; this keeps the page fast. */
export const MAX_LUHN_DIGITS = 100;

export interface LuhnNumberResult {
  /** The digits (ASCII, at most MAX_LUHN_DIGITS). */
  digits: string;
  length: number;
  /** "too-short" — a single digit, which has nothing to check. */
  status: "valid" | "invalid" | "too-short" | "empty";
  /** Characters dropped because they are neither digits nor spaces / dashes. */
  ignored: number;
  /** Digits dropped beyond MAX_LUHN_DIGITS. */
  truncated: number;
  breakdown: LuhnBreakdown;
}

/** Luhn check of any digit string, without card-network rules. */
export function checkLuhnNumber(input: string): LuhnNumberResult {
  const normalized = normalizeCardInput(input);
  const digits = normalized.digits.slice(0, MAX_LUHN_DIGITS);
  const breakdown = luhnBreakdown(digits);
  let status: LuhnNumberResult["status"] = breakdown.valid ? "valid" : "invalid";
  if (digits.length === 0) status = "empty";
  else if (digits.length === 1) status = "too-short";
  return {
    digits,
    length: digits.length,
    status,
    ignored: normalized.ignored,
    truncated: normalized.digits.length - digits.length,
    breakdown,
  };
}
