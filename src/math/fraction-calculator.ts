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
  | { kind: "simplify"; n: string; d: string; gcd: string; rn: string; rd: string }
  | { kind: "lowest"; n: string; d: string }
  | { kind: "mixed-result"; n: string; d: string; whole: string; rem: string };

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
   * {@link MAX_EXACT_PLACES} places ("0.0078125"), otherwise rounded to six places.
   */
  decimalText: string;
  /** True when `decimalText` is the exact value (no rounding). */
  decimalExact: boolean;
  /** The two operands as read, normalised: "1 1/2", "-3/4", "0.75" ("½" becomes "1/2"). */
  operands: [string, string];
  /** The working, first line to last. Empty when invalid. */
  steps: FractionStep[];
}

/** Terminating decimals up to this many places are shown in full; longer ones are rounded. */
export const MAX_EXACT_PLACES = 12;
/** Places a repeating (or very long) decimal is rounded to. */
export const ROUNDED_PLACES = 6;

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
    operands: ["", ""],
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
  kind: "whole" | "fraction" | "mixed" | "decimal";
  /** Normalised text with a "." decimal separator. */
  text: string;
  /** Mixed numbers: the parts as typed. Decimals: the unreduced n/10^k. */
  whole?: bigint;
  num?: bigint;
  rawN?: bigint;
  rawD?: bigint;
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
    if (fracText.length > 9) return { ok: false, error: "bad-input" };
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
 * The decimal value of n/d (d > 0) with a "." separator: exact when the fraction terminates
 * within `MAX_EXACT_PLACES` places, otherwise rounded half away from zero to
 * `ROUNDED_PLACES` places with trailing zeros dropped.
 */
export function decimalExpansion(n: bigint, d: bigint): { text: string; exact: boolean } {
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
  const terminating = rest === 1n;
  const places = Math.max(twos, fives);
  const exact = terminating && places <= MAX_EXACT_PLACES;
  const shown = exact ? places : ROUNDED_PLACES;
  const scale = 10n ** BigInt(shown);
  const a = absBig(n) * scale;
  // Exact division when `exact`; otherwise round half up on the absolute value.
  const q = exact ? a / d : (a * 2n + d) / (2n * d);
  const digits = q.toString().padStart(shown + 1, "0");
  const intPart = digits.slice(0, digits.length - shown);
  const fracPart = digits.slice(digits.length - shown).replace(/0+$/, "");
  const zero = intPart === "0" && fracPart === "";
  const sign = n < 0n && !zero ? "-" : "";
  return { text: `${sign}${intPart}${fracPart ? `.${fracPart}` : ""}`, exact };
}

/** "-1234.5" → "-1,234.5" (EN) or "-1 234,5" (RU, no-break spaces). */
export function localizeDecimal(text: string, lang: FractionLang): string {
  const m = text.match(/^(-?)(\d+)(?:\.(\d+))?$/);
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

function operandSteps(op: Operand): FractionStep[] {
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
  if (op.kind === "decimal") {
    return [
      {
        kind: "decimal",
        text: op.text,
        n: String(op.rawN),
        d: String(op.rawD),
        sn: String(op.n),
        sd: String(op.d),
      },
    ];
  }
  if (op.kind === "whole") return [{ kind: "whole", text: op.text }];
  return [];
}

function finishSteps(steps: FractionStep[], n: bigint, d: bigint): BigFraction {
  const g = gcdBig(n, d);
  const r = { n: n / g, d: d / g };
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
  operands: [Operand, Operand],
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
    operands: [operands[0].text, operands[1].text],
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

const p = (v: string) => (v.startsWith("-") ? `(${v})` : v);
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
