import { type NumLang, formatNumber, normalizeLang, parseDecimal } from "../_num.js";

/**
 * Percentage calculations, the six tasks people search for:
 *
 *   of      P% of X                       X × P ÷ 100
 *   what    X is what percent of Y        X ÷ Y × 100
 *   whole   X is P% of what number        X × 100 ÷ P
 *   addsub  X plus / minus P%             X × (100 ± P) ÷ 100, and X ÷ (1 + P ÷ 100)
 *                                         for a number that already includes P%
 *   change  percentage change X → Y       (Y − X) ÷ |X| × 100, and the way back
 *   diff    percentage difference X, Y    |X − Y| ÷ ((|X| + |Y|) ÷ 2) × 100
 *
 * `solvePercent` takes the two fields as typed (EN or RU notation), returns every result
 * with the calculation written out, or a named error. `formatResult` shows a result the
 * way the page writes numbers: a real minus sign, no "+0 %", small values with six
 * significant digits instead of "0", huge ones as "1.5 × 10²⁴".
 */

/** What P% of X is. */
export function calcPercentOf(percent: number, value: number): number | null {
  if (!Number.isFinite(percent) || !Number.isFinite(value)) return null;
  // percent × value first: 8.5 × 1200 ÷ 100 is exactly 102, (8.5 ÷ 100) × 1200 is not.
  const product = percent * value;
  const r = Number.isFinite(product) ? product / 100 : (percent / 100) * value;
  return Number.isFinite(r) ? r : null;
}

/** X is what percent of Y. Null when Y is 0. */
export function calcWhatPercent(part: number, whole: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole === 0) return null;
  const r = (part / whole) * 100;
  return Number.isFinite(r) ? r : null;
}

/** X is P% of what number. Null when P is 0 (0 % of anything is 0). */
export function calcWhole(part: number, percent: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(percent) || percent === 0) return null;
  const product = part * 100;
  const r = Number.isFinite(product) ? product / percent : (part / percent) * 100;
  return Number.isFinite(r) ? r : null;
}

/** X increased by P%. */
export function addPercent(value: number, percent: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(percent)) return null;
  return calcPercentOf(100 + percent, value);
}

/** X decreased by P%. */
export function subtractPercent(value: number, percent: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(percent)) return null;
  return calcPercentOf(100 - percent, value);
}

/**
 * The number before P% was added to it: 122 with 22 % already in it was 100. Null when
 * P is −100 (nothing grows back from zero).
 */
export function removeAddedPercent(value: number, percent: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(percent) || percent === -100) return null;
  const product = value * 100;
  const r = Number.isFinite(product) ? product / (100 + percent) : value / (1 + percent / 100);
  return Number.isFinite(r) ? r : null;
}

/** Percentage change from X to Y. Divides by |X|, so −50 → −25 is a rise. Null when X is 0. */
export function calcPercentChange(from: number, to: number): number | null {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === 0) return null;
  const r = ((to - from) / Math.abs(from)) * 100;
  return Number.isFinite(r) ? r : null;
}

/**
 * Percentage difference: |X − Y| over the average of the two, for two numbers where neither
 * is the "before". Symmetric. Averages the absolute values, so a negative input still gives a
 * non-negative answer. 0 and 0 differ by 0 %.
 */
export function calcPercentDifference(a: number, b: number): number | null {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const avg = (Math.abs(a) + Math.abs(b)) / 2;
  if (avg === 0) return 0;
  const r = (Math.abs(a - b) / avg) * 100;
  return Number.isFinite(r) ? r : null;
}

/** Multiply by 10^exp by moving the decimal exponent, which is exact (1.005e2 is 100.5). */
function shiftDecimal(value: number, exp: number): number {
  const [mantissa, exponent] = String(value).split("e");
  return Number(`${mantissa}e${Number(exponent ?? 0) + exp}`);
}

export function roundTo(value: number, decimals: number): number {
  // value * 100 would give 100.49999999999999 for 1.005, so half-way cases rounded down.
  if (!Number.isFinite(value)) return value;
  return shiftDecimal(Math.round(shiftDecimal(value, decimals)), -decimals);
}

// ---------------------------------------------------------------------------------------
// Display

/** Results show at least this many decimals, and at least this many significant digits. */
export const RESULT_DIGITS = 6;
/** Values from this size up are written as "m × 10ⁿ" (a 25-digit number breaks the layout). */
export const SCIENTIFIC_FROM = 1e21;
/** Non-zero values below this size are written as "m × 10⁻ⁿ". */
export const SCIENTIFIC_BELOW = 1e-12;

const MINUS = "\u2212";
const NBSP = "\u00a0";
const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "-": "⁻",
};

export interface FormatResultOptions {
  /** Add the percent sign (EN "15%", RU "15 %"). */
  percent?: boolean;
  /** Write "+" before a positive value (a change). Zero never gets a sign. */
  signed?: boolean;
  /** Minimum significant digits / decimals. Default RESULT_DIGITS; operands use more. */
  digits?: number;
}

export interface FormattedResult {
  text: string;
  /** The text is rounded: the page puts "≈" before it. */
  approx: boolean;
}

function decimalsFor(abs: number, digits: number): number {
  if (abs >= 1) return digits;
  // At least `digits` significant digits for 0.0000015 and the like, never more than 20.
  const lead = Math.floor(Math.log10(abs));
  return Math.min(20, Math.max(digits, digits - 1 - lead));
}

function scientific(abs: number, lang: NumLang, digits: number) {
  const [m, e] = abs.toExponential(digits - 1).split("e");
  const mantissa = Number(m);
  const exp = String(Number(e))
    .split("")
    .map((ch) => SUPERSCRIPT[ch] ?? ch)
    .join("");
  const body = `${formatNumber(mantissa, lang, { maxDecimals: digits - 1 })} × 10${exp}`;
  return { body, rounded: Number(`${mantissa}e${e}`) };
}

/**
 * A result in the page's notation. `formatResult(-20, "en", { percent: true, signed: true })`
 * is "−20%"; `formatResult(1e-7, "ru", { percent: true })` is "0,0000001 %"; zero is "0".
 */
export function formatResult(
  value: number,
  lang: string | null | undefined,
  options: FormatResultOptions = {},
): FormattedResult {
  const l = normalizeLang(lang);
  if (!Number.isFinite(value)) return { text: "—", approx: false };
  const digits = options.digits ?? RESULT_DIGITS;
  const abs = Math.abs(value);
  let body: string;
  let rounded: number;
  if (abs === 0) {
    body = "0";
    rounded = 0;
  } else if (abs >= SCIENTIFIC_FROM || abs < SCIENTIFIC_BELOW) {
    ({ body, rounded } = scientific(abs, l, digits));
  } else {
    const decimals = decimalsFor(abs, digits);
    rounded = roundTo(abs, decimals);
    body = formatNumber(rounded, l, { maxDecimals: decimals });
  }
  const approx = Math.abs(rounded - abs) > abs * 1e-12;
  const sign = abs === 0 ? "" : value < 0 ? MINUS : options.signed ? "+" : "";
  const pct = options.percent ? (l === "ru" ? `${NBSP}%` : "%") : "";
  return { text: `${sign}${body}${pct}`, approx };
}

/** "≈ 14.285714%" or "30": a result as the page prints it. */
export function resultText(
  value: number,
  lang: string | null | undefined,
  options: FormatResultOptions = {},
): string {
  const r = formatResult(value, lang, options);
  return r.approx ? `≈${NBSP}${r.text}` : r.text;
}

// ---------------------------------------------------------------------------------------
// Solving the six tasks, with the calculation written out

export const PERCENT_MODES = ["of", "what", "whole", "addsub", "change", "diff"] as const;
export type PercentMode = (typeof PERCENT_MODES)[number];

/**
 * Why a task has no answer.
 * - `invalid`: a field is not a number (`field` says which).
 * - `zero-whole`: "X is what % of 0".
 * - `zero-percent`: "X is 0 % of what" (0 % of every number is 0).
 * - `zero-from`: a change from 0 has no percentage.
 * - `minus-100`: nothing had 100 % taken away and then added back (the "before" line only).
 * - `overflow`: the answer is beyond what a number can hold.
 */
export type PercentError =
  | "invalid"
  | "zero-whole"
  | "zero-percent"
  | "zero-from"
  | "minus-100"
  | "overflow";

/** Names of the result lines; the page has a label for each. */
export type PercentLineKey =
  | "result"
  | "plus"
  | "minus"
  | "before"
  | "included"
  | "difference"
  | "back";

export interface PercentLine {
  key: PercentLineKey;
  /** Present when the line has an answer. */
  value?: number;
  /** "≈ 22.222222%", "+25%", "230". */
  text?: string;
  /** The calculation: "200 × 15 ÷ 100 = 30". */
  working?: string;
  /** Set instead of `value` when this line alone has no answer. */
  error?: PercentError;
}

export type PercentSolution =
  | { ok: true; lines: PercentLine[] }
  | { ok: false; error: "empty" }
  | { ok: false; error: PercentError; field?: "a" | "b" };

/** The end of a calculation line: "= 30", or "≈ 22.222222%" when the answer is rounded. */
function tail(value: number, lang: NumLang, opts: FormatResultOptions): string {
  const r = formatResult(value, lang, opts);
  return `${r.approx ? "≈" : "="} ${r.text}`;
}

/** Operands are shown with more digits than results, so the working repeats what was typed. */
const OPERAND_DIGITS = 12;

function operand(v: number, lang: NumLang): string {
  const t = formatResult(v, lang, { digits: OPERAND_DIGITS }).text;
  return v < 0 ? `(${t})` : t;
}

function line(
  key: PercentLineKey,
  value: number | null,
  lang: NumLang,
  opts: FormatResultOptions,
  working: (answer: string) => string,
  nullError: PercentError = "overflow",
): PercentLine {
  if (value === null || !Number.isFinite(value)) return { key, error: nullError };
  return {
    key,
    value,
    text: resultText(value, lang, opts),
    working: working(tail(value, lang, opts)),
  };
}

/**
 * Solves one task from the two fields as typed. Field `a` and `b` follow the order on the
 * page: of (P, X), what (X, Y), whole (X, P), addsub (X, P), change (from, to), diff (X, Y).
 * Both fields empty or one of them empty is `{ ok: false, error: "empty" }`: nothing to say.
 */
export function solvePercent(
  mode: PercentMode,
  rawA: string | null | undefined,
  rawB: string | null | undefined,
  lang: string | null | undefined,
): PercentSolution {
  const l = normalizeLang(lang);
  const pa = parseDecimal(rawA, l);
  const pb = parseDecimal(rawB, l);
  if (!pa.ok && pa.error === "invalid") return { ok: false, error: "invalid", field: "a" };
  if (!pb.ok && pb.error === "invalid") return { ok: false, error: "invalid", field: "b" };
  if (!pa.ok || !pb.ok) return { ok: false, error: "empty" };
  const a = pa.value;
  const b = pb.value;
  const n = (v: number) => operand(v, l);

  const single = (value: number | null, opts: FormatResultOptions, working: string) => {
    if (value === null) return { ok: false as const, error: "overflow" as const };
    const answer = resultText(value, l, opts);
    return {
      ok: true as const,
      lines: [
        {
          key: "result" as const,
          value,
          text: answer,
          working: `${working} ${tail(value, l, opts)}`,
        },
      ],
    };
  };

  switch (mode) {
    case "of":
      return single(calcPercentOf(a, b), {}, `${n(b)} × ${n(a)} ÷ 100`);
    case "what":
      if (b === 0) return { ok: false, error: "zero-whole", field: "b" };
      return single(calcWhatPercent(a, b), { percent: true }, `${n(a)} ÷ ${n(b)} × 100`);
    case "whole":
      if (b === 0) return { ok: false, error: "zero-percent", field: "b" };
      return single(calcWhole(a, b), {}, `${n(a)} × 100 ÷ ${n(b)}`);
    case "addsub": {
      const plus = line("plus", addPercent(a, b), l, {}, (r) => {
        return `${n(a)} × (100 + ${n(b)}) ÷ 100 ${r}`;
      });
      const minus = line("minus", subtractPercent(a, b), l, {}, (r) => {
        return `${n(a)} × (100 − ${n(b)}) ÷ 100 ${r}`;
      });
      const beforeValue = removeAddedPercent(a, b);
      const before = line(
        "before",
        beforeValue,
        l,
        {},
        (r) => `${n(a)} × 100 ÷ (100 + ${n(b)}) ${r}`,
        b === -100 ? "minus-100" : "overflow",
      );
      const included =
        beforeValue === null
          ? ({ key: "included", error: b === -100 ? "minus-100" : "overflow" } as PercentLine)
          : line("included", a - beforeValue, l, {}, (r) => {
              return `${n(a)} × ${n(b)} ÷ (100 + ${n(b)}) ${r}`;
            });
      return { ok: true, lines: [plus, minus, before, included] };
    }
    case "change": {
      if (a === 0) return { ok: false, error: "zero-from", field: "a" };
      const change = calcPercentChange(a, b);
      if (change === null) return { ok: false, error: "overflow" };
      const absFrom = a < 0 ? `|${formatResult(a, l, { digits: OPERAND_DIGITS }).text}|` : n(a);
      const main = line("result", change, l, { percent: true, signed: true }, (r) => {
        return `(${n(b)} − ${n(a)}) ÷ ${absFrom} × 100 ${r}`;
      });
      const diff = b - a;
      const difference = line(
        "difference",
        Number.isFinite(diff) ? diff : null,
        l,
        {
          signed: true,
        },
        (r) => `${n(b)} − ${n(a)} ${r}`,
      );
      const backValue = b === 0 ? null : calcPercentChange(b, a);
      const absTo = b < 0 ? `|${formatResult(b, l, { digits: OPERAND_DIGITS }).text}|` : n(b);
      const back =
        b === 0
          ? ({ key: "back", error: "zero-from" } as PercentLine)
          : line("back", backValue, l, { percent: true, signed: true }, (r) => {
              return `(${n(a)} − ${n(b)}) ÷ ${absTo} × 100 ${r}`;
            });
      return { ok: true, lines: [main, difference, back] };
    }
    case "diff": {
      const value = calcPercentDifference(a, b);
      if (value === null) return { ok: false, error: "overflow" };
      const avg =
        a < 0 || b < 0
          ? `(|${formatResult(a, l, { digits: OPERAND_DIGITS }).text}| + |${formatResult(b, l, { digits: OPERAND_DIGITS }).text}|) ÷ 2`
          : `(${n(a)} + ${n(b)}) ÷ 2`;
      const answer = resultText(value, l, { percent: true });
      // 0 and 0: the formula would divide by a zero average; equal numbers differ by 0 %.
      const working =
        a === 0 && b === 0
          ? undefined
          : `|${n(a)} − ${n(b)}| ÷ (${avg}) × 100 ${tail(value, l, { percent: true })}`;
      return { ok: true, lines: [{ key: "result", value, text: answer, working }] };
    }
  }
}
