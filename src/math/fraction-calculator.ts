import { formatNumber } from "../_num.js";

export type FractionOperation = "add" | "subtract" | "multiply" | "divide";

/** Page language: decides the decimal separator on input and output. */
export type FractionLang = "en" | "ru";

export interface Fraction {
  numerator: number;
  denominator: number;
}

/**
 * Why a calculation has no result:
 * - `empty`: an operand is blank.
 * - `bad-input`: an operand is not a number, fraction, mixed number or short decimal, or the
 *   operation is unknown.
 * - `zero-denominator`: an operand is written with a zero denominator, like 1/0.
 * - `divide-by-zero`: dividing by a zero fraction.
 * - `overflow`: an operand or the simplified result does not fit in a safe integer
 *   (±9 007 199 254 740 991), so it cannot be shown exactly.
 */
export type FractionErrorCode =
  | "empty"
  | "bad-input"
  | "zero-denominator"
  | "divide-by-zero"
  | "overflow";

/**
 * One line of the working, as data. Numbers are decimal strings (they may exceed 2^53 in the
 * middle of a calculation); `describeSteps` turns them into text in the page language.
 */
export type FractionStep =
  | { kind: "mixed"; text: string; whole: string; num: string; den: string; n: string }
  | { kind: "decimal"; text: string; n: string; d: string; sn: string; sd: string }
  | {
      kind: "repeating";
      text: string;
      /** The digits up to the end of the first period and before it, as whole numbers. */
      upTo: string;
      before: string;
      n: string;
      d: string;
      sn: string;
      sd: string;
    }
  | { kind: "whole"; text: string }
  | { kind: "lcd"; d1: string; d2: string; lcd: string }
  | { kind: "same-denominator"; d: string }
  | {
      kind: "rewrite";
      lcd: string;
      parts: { n: string; d: string; k: string; nn: string }[];
    }
  | {
      kind: "combine";
      op: "add" | "subtract";
      n1: string;
      n2: string;
      d: string;
      n: string;
    }
  | { kind: "reciprocal"; n1: string; d1: string; n2: string; d2: string; rn: string; rd: string }
  | {
      kind: "multiply";
      n1: string;
      d1: string;
      n2: string;
      d2: string;
      n: string;
      d: string;
    }
  | {
      kind: "factor";
      n: string;
      d: string;
      /** Prime factors with repeats, smallest first. */
      nf: string[];
      df: string[];
      common: string[];
      gcd: string;
    }
  | { kind: "simplify"; n: string; d: string; gcd: string; rn: string; rd: string }
  | { kind: "lowest"; n: string; d: string }
  | { kind: "mixed-result"; n: string; d: string; whole: string; rem: string };

/** How an operand was written. */
export type OperandKind = "whole" | "fraction" | "mixed" | "decimal" | "repeating";

export interface FractionResult {
  valid: boolean;
  /** Reason when invalid ({@link FractionErrorCode}), "" when valid. */
  error: FractionErrorCode | "";
  /** Simplified numerator; carries the sign. */
  numerator: number;
  /** Simplified denominator; always positive when valid. */
  denominator: number;
  /** Whole part of the mixed-number form (0 for proper fractions). */
  whole: number;
  /** Numerator of the fractional part of the mixed-number form. */
  mixedNumerator: number;
  decimal: number;
  /** Improper-fraction form, e.g. "7/4" or "3". */
  text: string;
  /** Mixed-number form, e.g. "1 3/4". Equals `text` when there is no whole part. */
  mixedText: string;
  /**
   * The decimal with a "." separator and no grouping: in full when it terminates within
   * {@link MAX_EXACT_PLACES} places ("0.0078125"), with the period in brackets when it repeats
   * and fits in {@link MAX_REPEAT_DIGITS} digits ("0.1(6)"), otherwise rounded to six places.
   */
  decimalText: string;
  /** True when `decimalText` is the exact value (no rounding). */
  decimalExact: boolean;
  /**
   * The operands as read, normalised: "1 1/2", "-3/4", "0.75", "0.(3)" ("½" becomes "1/2").
   * One operand when the result is {@link simplifyFraction}'s.
   */
  operands: string[];
  /** How each operand was written, in the order of `operands`. */
  kinds: OperandKind[];
  /** The working, first line to last. Empty when invalid. */
  steps: FractionStep[];
}

/** Terminating decimals up to this many places are shown in full; longer ones are rounded. */
export const MAX_EXACT_PLACES = 12;
/** Places a repeating (or very long) decimal is rounded to. */
export const ROUNDED_PLACES = 6;
/**
 * A repeating decimal is shown exactly, with its period in brackets, when the digits before
 * the period and one period fit in this many places: 1/7 = 0.(142857), 1/17 has a 16-digit
 * period; 1/23 (22 digits) is rounded.
 */
export const MAX_REPEAT_DIGITS = 20;
/** Decimal places accepted on input, the period included ("0.12(345)" has five). */
export const MAX_INPUT_PLACES = 9;
/** Prime factors are listed in the working for numbers up to this size. */
export const MAX_FACTOR = 1_000_000_000;

function invalidResult(error: FractionErrorCode): FractionResult {
  return {
    valid: false,
    error,
    numerator: 0,
    denominator: 1,
    whole: 0,
    mixedNumerator: 0,
    decimal: 0,
    text: "",
    mixedText: "",
    decimalText: "",
    decimalExact: false,
    operands: [],
    kinds: [],
    steps: [],
  };
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function gcdBig(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1n;
}

const absBig = (v: bigint) => (v < 0n ? -v : v);

export function simplify(fraction: Fraction): Fraction {
  let { numerator, denominator } = fraction;
  if (denominator < 0) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

/** An exact fraction with arbitrary-size parts, denominator > 0. */
interface BigFraction {
  n: bigint;
  d: bigint;
}

function simplifyBig(numerator: bigint, denominator: bigint): BigFraction {
  const n = denominator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const g = gcdBig(n, d);
  return { n: n / g, d: d / g };
}

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const isSafe = (v: bigint) => v <= MAX_SAFE && v >= -MAX_SAFE;

/** An operand as typed: the value used in the working (`n`/`d`, not reduced for a/b). */
interface Operand extends BigFraction {
  kind: OperandKind;
  /** Normalised text with a "." decimal separator. */
  text: string;
  /** Mixed numbers: the parts as typed. Decimals: the unreduced n/10^k (or n/99…900). */
  whole?: bigint;
  num?: bigint;
  rawN?: bigint;
  rawD?: bigint;
  /** Repeating decimals: the digits up to the end of the first period, and before it. */
  upTo?: bigint;
  before?: bigint;
}

type ParseOutcome = { ok: true; value: Operand } | { ok: false; error: FractionErrorCode };

const VULGAR: Record<string, string> = {
  "½": "1/2",
  "⅓": "1/3",
  "⅔": "2/3",
  "¼": "1/4",
  "¾": "3/4",
  "⅕": "1/5",
  "⅖": "2/5",
  "⅗": "3/5",
  "⅘": "4/5",
  "⅙": "1/6",
  "⅚": "5/6",
  "⅐": "1/7",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8",
  "⅑": "1/9",
  "⅒": "1/10",
};
const VULGAR_RE = /[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒]/g;
const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";

/**
 * Brings what people paste or type on a phone to plain ASCII: Unicode minus and dashes,
 * the fraction slash, super/subscript digits ("³⁄₄"), vulgar fractions ("1½" → "1 1/2"),
 * no-break and repeated spaces.
 */
function normalizeInput(input: string): string {
  let s = input.replace(/[    ]/g, " ");
  s = s.replace(/[−–—]/g, "-").replace(/[⁄∕]/g, "/");
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉]/g, (c) => {
    const i = SUPERSCRIPT.indexOf(c);
    return String(i >= 0 ? i : SUBSCRIPT.indexOf(c));
  });
  s = s.replace(VULGAR_RE, (c) => ` ${VULGAR[c]}`);
  return s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^([+-]) /, "$1");
}

/** Exact parse of one operand. */
function parseOperand(input: string, lang: FractionLang): ParseOutcome {
  if (typeof input !== "string") return { ok: false, error: "bad-input" };
  const text = normalizeInput(input);
  if (!text) return { ok: false, error: "empty" };

  const mixed = text.match(/^([+-]?)(\d+) (\d+) ?\/ ?(\d+)$/);
  if (mixed) {
    const sign = mixed[1] === "-" ? -1n : 1n;
    const whole = BigInt(mixed[2]);
    const num = BigInt(mixed[3]);
    const den = BigInt(mixed[4]);
    if (den === 0n) return { ok: false, error: "zero-denominator" };
    return {
      ok: true,
      value: {
        kind: "mixed",
        n: sign * (whole * den + num),
        d: den,
        whole,
        num,
        text: `${sign < 0n ? "-" : ""}${whole} ${num}/${den}`,
      },
    };
  }

  const fraction = text.match(/^([+-]?\d+) ?\/ ?([+-]?\d+)$/);
  if (fraction) {
    let n = BigInt(fraction[1]);
    let d = BigInt(fraction[2]);
    if (d === 0n) return { ok: false, error: "zero-denominator" };
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    return { ok: true, value: { kind: "fraction", n, d, text: `${n}/${d}` } };
  }

  // A repeating decimal in school notation: 0.(3), 0,1(6), 2.(142857).
  const repeating = text.match(/^([+-]?)(\d*)[.,](\d*) ?\( ?(\d+) ?\)$/);
  if (repeating) {
    const [, signText, intText, fixed, period] = repeating;
    if (fixed.length + period.length > MAX_INPUT_PLACES) return { ok: false, error: "bad-input" };
    const sign = signText === "-" ? -1n : 1n;
    const int = intText || "0";
    const upTo = BigInt(int + fixed + period);
    const before = BigInt(int + fixed);
    const rawD = BigInt("9".repeat(period.length) + "0".repeat(fixed.length));
    const rawN = sign * (upTo - before);
    const reduced = simplifyBig(rawN, rawD);
    const intPart = int.replace(/^0+(?=\d)/, "");
    const neg = sign < 0n && rawN !== 0n ? "-" : "";
    return {
      ok: true,
      value: {
        kind: "repeating",
        n: reduced.n,
        d: reduced.d,
        rawN,
        rawD,
        upTo,
        before,
        text: `${neg}${intPart}.${fixed}(${period})`,
      },
    };
  }

  const decimal = text.match(/^([+-]?)(\d*)([.,])(\d*)$/);
  if (decimal && (decimal[2] || decimal[4])) {
    const [, signText, intText, sep, fracText] = decimal;
    // "1,250" on an English page is one thousand two hundred fifty, as in the shared parser.
    if (
      sep === "," &&
      lang === "en" &&
      /^[1-9]\d{0,2}$/.test(intText) &&
      /^\d{3}$/.test(fracText)
    ) {
      const n = BigInt(signText === "-" ? `-${intText}${fracText}` : `${intText}${fracText}`);
      return { ok: true, value: { kind: "whole", n, d: 1n, text: String(n) } };
    }
    if (fracText.length > MAX_INPUT_PLACES) return { ok: false, error: "bad-input" };
    const sign = signText === "-" ? -1n : 1n;
    const rawD = 10n ** BigInt(fracText.length);
    const rawN = sign * (BigInt(intText || "0") * rawD + BigInt(fracText || "0"));
    if (!fracText)
      return { ok: true, value: { kind: "whole", n: rawN, d: 1n, text: String(rawN) } };
    const reduced = simplifyBig(rawN, rawD);
    const intPart = intText.replace(/^0+(?=\d)/, "") || "0";
    const neg = sign < 0n && rawN !== 0n ? "-" : "";
    return {
      ok: true,
      value: {
        kind: "decimal",
        n: reduced.n,
        d: reduced.d,
        rawN,
        rawD,
        text: `${neg}${intPart}.${fracText}`,
      },
    };
  }

  const whole = text.match(/^([+-]?)(\d+)$/);
  if (whole) {
    const n = BigInt(`${whole[1] === "-" ? "-" : ""}${whole[2]}`);
    return { ok: true, value: { kind: "whole", n, d: 1n, text: String(n) } };
  }

  return { ok: false, error: "bad-input" };
}

/**
 * Parse "3", "-3/4", "1 1/2", "-2 1/3", "0.75", ".5", "+1/2", "½" or "1½" into a simplified
 * fraction. `lang` "ru" (or "en" for "0,75") also reads a decimal comma. Returns null when
 * the text is not a recognisable number, has a zero denominator, or when the simplified
 * parts do not fit in a safe integer.
 */
export function parseFraction(input: string, lang: FractionLang = "en"): Fraction | null {
  const r = parseOperand(input, lang);
  if (!r.ok) return null;
  const big = simplifyBig(r.value.n, r.value.d);
  if (!isSafe(big.n) || !isSafe(big.d)) return null;
  return { numerator: Number(big.n), denominator: Number(big.d) };
}

/**
 * The decimal value of n/d (d > 0) with a "." separator, reduced first:
 * - exact when it terminates within {@link MAX_EXACT_PLACES} places: 1/128 = "0.0078125";
 * - exact with the period in brackets when the digits before the period and one period fit
 *   in {@link MAX_REPEAT_DIGITS} places: 1/6 = "0.1(6)", `repeating` is true;
 * - otherwise rounded half away from zero to {@link ROUNDED_PLACES} places, trailing zeros
 *   dropped, `exact` false.
 */
export function decimalExpansion(
  num: bigint,
  den: bigint,
): { text: string; exact: boolean; repeating: boolean } {
  const { n, d } = simplifyBig(num, den);
  let rest = d;
  let twos = 0;
  let fives = 0;
  while (rest % 2n === 0n) {
    rest /= 2n;
    twos++;
  }
  while (rest % 5n === 0n) {
    rest /= 5n;
    fives++;
  }
  const places = Math.max(twos, fives);
  const abs = absBig(n);
  const sign = n < 0n ? "-" : "";

  if (rest !== 1n) {
    const period = periodLength(rest, MAX_REPEAT_DIGITS - places);
    if (period > 0) {
      let rem = abs % d;
      let digits = "";
      for (let i = 0; i < places + period; i++) {
        rem *= 10n;
        digits += String(rem / d);
        rem %= d;
      }
      const text = `${sign}${abs / d}.${digits.slice(0, places)}(${digits.slice(places)})`;
      return { text, exact: true, repeating: true };
    }
  }

  const exact = rest === 1n && places <= MAX_EXACT_PLACES;
  const shown = exact ? places : ROUNDED_PLACES;
  const scale = 10n ** BigInt(shown);
  const a = abs * scale;
  // Exact division when `exact`; otherwise round half up on the absolute value.
  const q = exact ? a / d : (a * 2n + d) / (2n * d);
  const digits = q.toString().padStart(shown + 1, "0");
  const intPart = digits.slice(0, digits.length - shown);
  const fracPart = digits.slice(digits.length - shown).replace(/0+$/, "");
  const zero = intPart === "0" && fracPart === "";
  return {
    text: `${zero ? "" : sign}${intPart}${fracPart ? `.${fracPart}` : ""}`,
    exact,
    repeating: false,
  };
}

/** The length of the period of 1/m (m > 1, coprime to 10), or 0 when it exceeds `limit`. */
function periodLength(m: bigint, limit: number): number {
  let r = 10n % m;
  for (let k = 1; k <= limit; k++) {
    if (r === 1n) return k;
    r = (r * 10n) % m;
  }
  return 0;
}

/** Prime factors of a positive integer up to {@link MAX_FACTOR}, smallest first. */
export function primeFactors(value: number): number[] {
  const out: number[] = [];
  let v = value;
  for (let p = 2; p * p <= v; p += p === 2 ? 1 : 2) {
    while (v % p === 0) {
      out.push(p);
      v /= p;
    }
  }
  if (v > 1) out.push(v);
  return out;
}

/**
 * "-1234.5" → "-1,234.5" (EN) or "-1 234,5" (RU, no-break spaces); a period in brackets is
 * kept: "0.1(6)" → "0,1(6)" on RU.
 */
export function localizeDecimal(text: string, lang: FractionLang): string {
  const m = text.match(/^(-?)(\d+)(?:\.(\d*(?:\(\d+\))?))?$/);
  if (!m) return text;
  const int = formatNumber(Number(m[2]), lang, { maxDecimals: 0 });
  const sep = lang === "ru" ? "," : ".";
  return `${m[1]}${int}${m[3] ? sep + m[3] : ""}`;
}

/** An operand's text in the page language (only decimals change: 0.75 → 0,75 on RU). */
export function localizeOperand(text: string, lang: FractionLang): string {
  return lang === "ru" ? text.replace(".", ",") : text;
}

function frac(n: bigint, d: bigint): string {
  return d === 1n ? String(n) : `${n}/${d}`;
}

/** The steps that turn an operand into a fraction; `reduce` also simplifies a decimal there. */
function operandSteps(op: Operand, reduce = true): FractionStep[] {
  if (op.kind === "mixed") {
    return [
      {
        kind: "mixed",
        text: op.text,
        whole: String(op.whole),
        num: String(op.num),
        den: String(op.d),
        n: String(op.n),
      },
    ];
  }
  const sn = String(reduce ? op.n : op.rawN);
  const sd = String(reduce ? op.d : op.rawD);
  if (op.kind === "decimal") {
    return [{ kind: "decimal", text: op.text, n: String(op.rawN), d: String(op.rawD), sn, sd }];
  }
  if (op.kind === "repeating") {
    return [
      {
        kind: "repeating",
        text: op.text,
        upTo: String(op.upTo),
        before: String(op.before),
        n: String(op.rawN),
        d: String(op.rawD),
        sn,
        sd,
      },
    ];
  }
  if (op.kind === "whole") return [{ kind: "whole", text: op.text }];
  return [];
}

function finishSteps(steps: FractionStep[], n: bigint, d: bigint): BigFraction {
  const g = gcdBig(n, d);
  const r = { n: n / g, d: d / g };
  const an = absBig(n);
  // Factoring is shown when it explains something: 12/18 (2 · 2 · 3 and 2 · 3 · 3), not 5/10.
  const nf =
    g > 1n && an <= BigInt(MAX_FACTOR) && d <= BigInt(MAX_FACTOR) ? primeFactors(Number(an)) : [];
  const df = nf.length > 1 ? primeFactors(Number(d)) : [];
  if (df.length > 1) {
    const left = [...df];
    const common: number[] = [];
    for (const p of nf) {
      const i = left.indexOf(p);
      if (i >= 0) {
        common.push(p);
        left.splice(i, 1);
      }
    }
    steps.push({
      kind: "factor",
      n: String(an),
      d: String(d),
      nf: nf.map(String),
      df: df.map(String),
      common: common.map(String),
      gcd: String(g),
    });
  }
  if (g > 1n) {
    steps.push({
      kind: "simplify",
      n: String(n),
      d: String(d),
      gcd: String(g),
      rn: String(r.n),
      rd: String(r.d),
    });
  } else if (d !== 1n) {
    steps.push({ kind: "lowest", n: String(n), d: String(d) });
  }
  if (r.d !== 1n && absBig(r.n) > r.d) {
    steps.push({
      kind: "mixed-result",
      n: String(r.n),
      d: String(r.d),
      whole: String(r.n / r.d),
      rem: String(absBig(r.n % r.d)),
    });
  }
  return r;
}

function solve(a: Operand, operation: FractionOperation, b: Operand): FractionStep[] | null {
  const steps: FractionStep[] = [...operandSteps(a), ...operandSteps(b)];
  if (operation === "add" || operation === "subtract") {
    const lcd = (a.d / gcdBig(a.d, b.d)) * b.d;
    if (a.d === b.d) {
      steps.push({ kind: "same-denominator", d: String(a.d) });
    } else {
      steps.push({ kind: "lcd", d1: String(a.d), d2: String(b.d), lcd: String(lcd) });
    }
    const ka = lcd / a.d;
    const kb = lcd / b.d;
    const na = a.n * ka;
    const nb = b.n * kb;
    if (ka !== 1n || kb !== 1n) {
      steps.push({
        kind: "rewrite",
        lcd: String(lcd),
        parts: [
          { n: String(a.n), d: String(a.d), k: String(ka), nn: String(na) },
          { n: String(b.n), d: String(b.d), k: String(kb), nn: String(nb) },
        ],
      });
    }
    const n = operation === "add" ? na + nb : na - nb;
    steps.push({
      kind: "combine",
      op: operation,
      n1: String(na),
      n2: String(nb),
      d: String(lcd),
      n: String(n),
    });
    finishSteps(steps, n, lcd);
    return steps;
  }
  if (operation === "multiply" || operation === "divide") {
    let m = { n: b.n, d: b.d };
    if (operation === "divide") {
      m = b.n < 0n ? { n: -b.d, d: -b.n } : { n: b.d, d: b.n };
      steps.push({
        kind: "reciprocal",
        n1: String(a.n),
        d1: String(a.d),
        n2: String(b.n),
        d2: String(b.d),
        rn: String(m.n),
        rd: String(m.d),
      });
    }
    const n = a.n * m.n;
    const d = a.d * m.d;
    steps.push({
      kind: "multiply",
      n1: String(a.n),
      d1: String(a.d),
      n2: String(m.n),
      d2: String(m.d),
      n: String(n),
      d: String(d),
    });
    finishSteps(steps, n, d);
    return steps;
  }
  return null;
}

function buildResult(
  fraction: BigFraction,
  operands: Operand[],
  steps: FractionStep[],
): FractionResult {
  const { n, d } = simplifyBig(fraction.n, fraction.d);
  if (!isSafe(n) || !isSafe(d)) return invalidResult("overflow");
  const numerator = Number(n);
  const denominator = Number(d);

  const whole = Number(n / d);
  const mixedNumerator = Math.abs(Number(n % d));
  const decimal = numerator / denominator;
  const text = frac(n, d);

  let mixedText = text;
  if (denominator !== 1 && whole !== 0) {
    mixedText = `${whole} ${mixedNumerator}/${denominator}`;
  }
  const expansion = decimalExpansion(n, d);

  return {
    valid: true,
    error: "",
    numerator,
    denominator,
    whole,
    mixedNumerator,
    decimal,
    text,
    mixedText,
    decimalText: expansion.text,
    decimalExact: expansion.exact,
    operands: operands.map((o) => o.text),
    kinds: operands.map((o) => o.kind),
    steps,
  };
}

/**
 * Apply an arithmetic operation to two fraction strings.
 * Accepts whole numbers, fractions, mixed numbers, decimals and Unicode fractions in either
 * operand; `lang` decides how a comma is read (a decimal comma on RU). The arithmetic is exact
 * (BigInt); a result too large to show exactly is the `overflow` error.
 */
export function calculateFractions(
  first: string,
  operation: FractionOperation,
  second: string,
  lang: FractionLang = "en",
): FractionResult {
  if (typeof first !== "string" || typeof second !== "string") return invalidResult("bad-input");
  if (!first.trim() || !second.trim()) return invalidResult("empty");

  const pa = parseOperand(first, lang);
  const pb = parseOperand(second, lang);
  if (!pa.ok) return invalidResult(pa.error);
  if (!pb.ok) return invalidResult(pb.error);
  const a = pa.value;
  const b = pb.value;
  const sa = simplifyBig(a.n, a.d);
  const sb = simplifyBig(b.n, b.d);
  if (!isSafe(sa.n) || !isSafe(sa.d) || !isSafe(sb.n) || !isSafe(sb.d)) {
    return invalidResult("overflow");
  }

  if (operation === "divide" && b.n === 0n) return invalidResult("divide-by-zero");
  const steps = solve(a, operation, b);
  if (!steps) return invalidResult("bad-input");

  switch (operation) {
    case "add":
      return buildResult({ n: a.n * b.d + b.n * a.d, d: a.d * b.d }, [a, b], steps);
    case "subtract":
      return buildResult({ n: a.n * b.d - b.n * a.d, d: a.d * b.d }, [a, b], steps);
    case "multiply":
      return buildResult({ n: a.n * b.n, d: a.d * b.d }, [a, b], steps);
    default:
      return buildResult({ n: a.n * b.d, d: a.d * b.n }, [a, b], steps);
  }
}

/**
 * One number brought to lowest terms, with the working: a fraction ("12/18"), a mixed number,
 * a decimal ("0.75") or a repeating decimal ("0.(3)") becomes the simplified fraction, the
 * mixed number and the decimal. The GCD is found by prime factors when the numbers are small
 * enough to factor quickly ({@link MAX_FACTOR}).
 */
export function simplifyFraction(input: string, lang: FractionLang = "en"): FractionResult {
  if (typeof input !== "string") return invalidResult("bad-input");
  const parsed = parseOperand(input, lang);
  if (!parsed.ok) return invalidResult(parsed.error);
  const op = parsed.value;
  const n = op.rawN ?? op.n;
  const d = op.rawD ?? op.d;
  const steps = operandSteps(op, false);
  // A whole number needs no working beyond "5 = 5/1".
  if (op.kind !== "whole") finishSteps(steps, n, d);
  return buildResult({ n, d }, [op], steps);
}

const p = (v: string) => (v.startsWith("-") ? `(${v})` : v);

/** "2 · 2 · 3", or "2⁵ · 3" with `powers`. */
function factorText(primes: string[], powers: boolean): string {
  if (!powers) return primes.join(" · ");
  const sup = (k: number) => [...String(k)].map((c) => SUPERSCRIPT[Number(c)]).join("");
  const counts = new Map<string, number>();
  for (const x of primes) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts].map(([x, k]) => (k === 1 ? x : `${x}${sup(k)}`)).join(" · ");
}
const f = (n: string, d: string) => (d === "1" ? n : `${n}/${d}`);

/** The working as sentences in the page language, one string per step. */
export function describeSteps(steps: FractionStep[], lang: FractionLang): string[] {
  const ru = lang === "ru";
  return steps.map((s) => {
    switch (s.kind) {
      case "mixed": {
        const neg = s.n.startsWith("-") ? "-" : "";
        const expr = `${s.text} = ${neg}(${s.whole} × ${s.den} + ${s.num})/${s.den} = ${s.n}/${s.den}`;
        return ru
          ? `Смешанное число переводим в неправильную дробь: ${expr}`
          : `Mixed number to an improper fraction: ${expr}`;
      }
      case "decimal": {
        const reduced = s.n === s.sn ? "" : ` = ${f(s.sn, s.sd)}`;
        const expr = `${localizeOperand(s.text, lang)} = ${s.n}/${s.d}${reduced}`;
        return ru
          ? `Десятичную дробь записываем обыкновенной: ${expr}`
          : `Decimal to a fraction: ${expr}`;
      }
      case "repeating": {
        const neg = s.n.startsWith("-") ? "-" : "";
        const reduced = s.n === s.sn ? "" : ` = ${f(s.sn, s.sd)}`;
        const expr = `${localizeOperand(s.text, lang)} = ${neg}(${s.upTo} - ${s.before})/${s.d} = ${s.n}/${s.d}${reduced}`;
        return ru
          ? `Периодическую дробь записываем обыкновенной: ${expr}`
          : `Repeating decimal to a fraction: ${expr}`;
      }
      case "whole":
        return ru
          ? `Целое число как дробь: ${s.text} = ${s.text}/1`
          : `Whole number as a fraction: ${s.text} = ${s.text}/1`;
      case "lcd":
        return ru
          ? `Наименьший общий знаменатель (НОЗ) для ${s.d1} и ${s.d2}: ${s.lcd}`
          : `Least common denominator (LCD) of ${s.d1} and ${s.d2}: ${s.lcd}`;
      case "same-denominator":
        return ru
          ? `Знаменатели уже одинаковые: ${s.d}`
          : `The denominators are already the same: ${s.d}`;
      case "rewrite": {
        const parts = s.parts
          .filter((x) => x.k !== "1")
          .map((x) => `${f(x.n, x.d)} = (${x.n} × ${x.k})/(${x.d} × ${x.k}) = ${x.nn}/${s.lcd}`)
          .join("; ");
        return ru
          ? `Приводим к знаменателю ${s.lcd}: ${parts}`
          : `Rewrite with the denominator ${s.lcd}: ${parts}`;
      }
      case "combine": {
        const sign = s.op === "add" ? "+" : "-";
        const expr = `${s.n1}/${s.d} ${sign} ${p(s.n2)}/${s.d} = (${s.n1} ${sign} ${p(s.n2)})/${s.d} = ${s.n}/${s.d}`;
        if (ru) {
          return s.op === "add"
            ? `Складываем числители, знаменатель оставляем: ${expr}`
            : `Вычитаем числители, знаменатель оставляем: ${expr}`;
        }
        return s.op === "add"
          ? `Add the numerators, keep the denominator: ${expr}`
          : `Subtract the numerators, keep the denominator: ${expr}`;
      }
      case "reciprocal": {
        const expr = `${f(s.n1, s.d1)} ÷ ${p(f(s.n2, s.d2))} = ${f(s.n1, s.d1)} × ${p(`${s.rn}/${s.rd}`)}`;
        return ru
          ? `Деление заменяем умножением на обратную дробь ${s.rn}/${s.rd}: ${expr}`
          : `Dividing is multiplying by the reciprocal, ${s.rn}/${s.rd}: ${expr}`;
      }
      case "multiply": {
        const expr = `${p(`${s.n1}/${s.d1}`)} × ${p(`${s.n2}/${s.d2}`)} = (${s.n1} × ${p(s.n2)})/(${s.d1} × ${s.d2}) = ${s.n}/${s.d}`;
        return ru
          ? `Умножаем числитель на числитель, знаменатель на знаменатель: ${expr}`
          : `Multiply the numerators and the denominators: ${expr}`;
      }
      case "factor": {
        // Powers for the whole line once one list is long: 1024 = 2¹⁰, not ten 2s.
        const pw = Math.max(s.nf.length, s.df.length) > 6;
        const g = s.common.length > 1 ? `${factorText(s.common, pw)} = ${s.gcd}` : s.gcd;
        const expr = `${s.n} = ${factorText(s.nf, pw)}; ${s.d} = ${factorText(s.df, pw)}`;
        return ru
          ? `Раскладываем на простые множители: ${expr}; НОД = ${g}`
          : `Prime factors: ${expr}; GCD = ${g}`;
      }
      case "simplify": {
        const res = f(s.rn, s.rd);
        return ru
          ? `Сокращаем на НОД(${s.n}, ${s.d}) = ${s.gcd}: ${s.n}/${s.d} = ${res}`
          : `Simplify by the GCD(${s.n}, ${s.d}) = ${s.gcd}: ${s.n}/${s.d} = ${res}`;
      }
      case "lowest":
        return ru
          ? `Дробь ${s.n}/${s.d} несократимая: НОД(${s.n}, ${s.d}) = 1`
          : `${s.n}/${s.d} is already in lowest terms: GCD(${s.n}, ${s.d}) = 1`;
      case "mixed-result": {
        const div = `${s.n.replace(/^-/, "")} ÷ ${s.d}`;
        const quotient = s.whole.replace(/^-/, "");
        return ru
          ? `Выделяем целую часть: ${s.n}/${s.d} = ${s.whole} ${s.rem}/${s.d} (${div} = ${quotient}, остаток ${s.rem})`
          : `As a mixed number: ${s.n}/${s.d} = ${s.whole} ${s.rem}/${s.d} (${div} = ${quotient} remainder ${s.rem})`;
      }
      default:
        return "";
    }
  });
}
