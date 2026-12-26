/**
 * Random numbers in an inclusive range: whole numbers or numbers with up to six decimal
 * places, optionally unique, sorted and with some values or ranges excluded. Every value
 * that can come up is equally likely: draws use rejection sampling over ranges up to
 * 2^53 values wide, and exclusions are skipped by index, never by redrawing.
 */
import { type RandomSource, hasSecureRandom, randomInt } from "../_random.js";

export type SortOrder = "none" | "asc" | "desc";

/** One excluded value, or an inclusive range of excluded values `[from, to]`. */
export type ExcludeItem = number | readonly [number, number];

export interface RandomNumberOptions {
  min: number;
  max: number;
  count: number;
  /** No value twice (default false). */
  unique?: boolean;
  /** Order of the result (default "none": draw order). */
  sort?: SortOrder;
  /** Decimal places, 0 to 6 (default 0: whole numbers). 2 draws from 0.00, 0.01, 0.02… */
  decimals?: number;
  /** Values that must not come up (see `parseNumberList` for text input). */
  exclude?: readonly ExcludeItem[];
  /** Source of random 32-bit words; defaults to `crypto.getRandomValues` (see `_random`). */
  rng?: RandomSource;
}

export type RandomNumberErrorCode =
  | ""
  | "invalid-input"
  | "no-secure-random"
  | "min-greater-than-max"
  | "bad-count"
  | "bad-decimals"
  | "no-value-in-range"
  | "too-many"
  | "unsafe-range"
  | "range-too-wide"
  | "too-many-exclusions"
  | "all-excluded"
  | "not-enough-unique";

export interface RandomNumberErrorParams {
  /** The requested count. */
  count?: number;
  /** How many different values can come up (the range minus exclusions). */
  rangeSize?: number;
  /** The upper limit that was crossed (count, exclusions or decimals). */
  max?: number;
  /** The largest allowed absolute value of a bound, for "unsafe-range". */
  limit?: number;
}

export interface RandomNumberResult {
  /** The drawn numbers; with decimals they are the nearest doubles (format with toFixed). */
  numbers: number[];
  /** English message, kept for callers without page texts; prefer `errorCode`. */
  error: string;
  /** What went wrong as a code; the page maps it to its own words. */
  errorCode: RandomNumberErrorCode;
  /** Values the message needs. */
  errorParams?: RandomNumberErrorParams;
  /** How many different values could come up (0 on error). */
  available: number;
  /** How many values of the range the exclusions removed (0 on error). */
  excluded: number;
}

/** Upper bound on how many numbers one click may produce (keeps the tab responsive). */
export const MAX_COUNT = 10_000;
/** Most decimal places a draw may have. */
export const MAX_DECIMALS = 6;
/** Most items (values or ranges) the exclusion list may have. */
export const MAX_EXCLUDE_ITEMS = 10_000;
const TWO_53 = 2 ** 53;

const fail = (
  errorCode: Exclude<RandomNumberErrorCode, "">,
  error: string,
  errorParams?: RandomNumberErrorParams,
): RandomNumberResult => ({
  numbers: [],
  error,
  errorCode,
  ...(errorParams ? { errorParams } : {}),
  available: 0,
  excluded: 0,
});

/** `x * scale` with the floating-point noise of the multiplication removed (0.7 * 10 is 7). */
function scaled(x: number, scale: number): number {
  return scale === 1 ? x : Number((x * scale).toPrecision(15));
}

/** Number of k-element subsets of an n-element set, exact up to 2^53. */
export function combinations(n: number, k: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || k < 0 || n < 0 || k > n) return 0;
  const r = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= r; i++) result = (result * (n - r + i)) / i;
  return Math.round(result);
}

/**
 * Chance that `count` independent draws from `rangeSize` equally likely values contain at
 * least one repeat (the birthday problem): 1 − (N−1)/N · (N−2)/N · … . 1 when count > N.
 */
export function repeatChance(rangeSize: number, count: number): number {
  if (count > rangeSize) return 1;
  let none = 1;
  for (let i = 1; i < count; i++) none *= (rangeSize - i) / rangeSize;
  return 1 - none;
}

/**
 * Draw `count` numbers from [min, max] in steps of 10^-decimals, both ends included.
 * Bounds are rounded inward to that step (whole numbers: 1.5 to 4.5 draws from 2, 3, 4).
 * `unique` uses a partial Fisher–Yates over the allowed values, so it never loops.
 * Problems come back as `errorCode` (plus an English `error`), never as an exception.
 */
export function generateRandomNumbers(options: RandomNumberOptions): RandomNumberResult {
  const o = (options ?? {}) as Partial<RandomNumberOptions>;
  const num = (v: unknown) => (typeof v === "number" ? v : Number.NaN);
  const rawMin = num(o.min);
  const rawMax = num(o.max);
  const count = Math.floor(num(o.count));
  const decimals = o.decimals === undefined ? 0 : num(o.decimals);
  const rng = o.rng;

  if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax) || !Number.isFinite(count)) {
    return fail("invalid-input", "Minimum, maximum and count must be finite numbers.");
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    return fail(
      "bad-decimals",
      `Decimal places must be a whole number from 0 to ${MAX_DECIMALS}.`,
      { max: MAX_DECIMALS },
    );
  }
  if (count < 1 || count > MAX_COUNT) {
    return fail(
      count < 1 ? "bad-count" : "too-many",
      count < 1
        ? `Enter how many numbers to draw: 1 to ${MAX_COUNT.toLocaleString("en-US")}.`
        : `You can generate at most ${MAX_COUNT.toLocaleString("en-US")} numbers at a time.`,
      { max: MAX_COUNT },
    );
  }
  if (rawMin > rawMax) {
    return fail("min-greater-than-max", "Minimum must be less than or equal to maximum.");
  }

  const scale = 10 ** decimals;
  const limit = Math.floor(Number.MAX_SAFE_INTEGER / scale);
  if (Math.abs(rawMin) > limit || Math.abs(rawMax) > limit) {
    return fail("unsafe-range", `Minimum and maximum must be between -${limit} and ${limit}.`, {
      limit,
    });
  }

  // Work in whole units of the step: with 2 decimals, 0.05 to 1 is 5 to 100.
  const lo = Math.ceil(scaled(rawMin, scale));
  const hi = Math.floor(scaled(rawMax, scale));
  if (lo > hi) {
    return fail(
      "no-value-in-range",
      decimals === 0
        ? `There is no whole number between ${rawMin} and ${rawMax}.`
        : `There is no number with ${decimals} decimal places between ${rawMin} and ${rawMax}.`,
    );
  }
  const rangeSize = hi - lo + 1;
  if (rangeSize > TWO_53) {
    return fail("range-too-wide", "The range is too wide: at most 2^53 different values.");
  }

  // Exclusions as sorted, merged offsets [a, b] from `lo`, clipped to the range.
  const exclude = Array.isArray(o.exclude) ? o.exclude : [];
  if (exclude.length > MAX_EXCLUDE_ITEMS) {
    return fail(
      "too-many-exclusions",
      `At most ${MAX_EXCLUDE_ITEMS.toLocaleString("en-US")} excluded values or ranges.`,
      { max: MAX_EXCLUDE_ITEMS },
    );
  }
  const spans: [number, number][] = [];
  for (const item of exclude) {
    const [from, to] = typeof item === "number" ? [item, item] : [num(item?.[0]), num(item?.[1])];
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    const a = Math.max(Math.ceil(scaled(Math.min(from, to), scale)), lo);
    const b = Math.min(Math.floor(scaled(Math.max(from, to), scale)), hi);
    if (a <= b) spans.push([a - lo, b - lo]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1] + 1) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  // Index i of the allowed values maps to offset i + (length of every span before it).
  // starts[k] is the first allowed index at or after span k; skipped[k] is the total
  // length of spans 0..k.
  const starts: number[] = [];
  const skipped: number[] = [];
  let excluded = 0;
  for (const [a, b] of merged) {
    starts.push(a - excluded);
    excluded += b - a + 1;
    skipped.push(excluded);
  }
  const available = rangeSize - excluded;
  if (available === 0) {
    return fail("all-excluded", "Every number in the range is excluded.");
  }
  if (o.unique && count > available) {
    return fail(
      "not-enough-unique",
      `Cannot generate ${count} unique numbers from a range of only ${available}.`,
      { count, rangeSize: available },
    );
  }
  if (!rng && !hasSecureRandom()) {
    return fail("no-secure-random", "Secure random numbers are not available in this environment.");
  }

  const toOffset = (index: number): number => {
    // Last span whose first allowed index is <= index (binary search).
    let left = 0;
    let right = starts.length;
    while (left < right) {
      const mid = (left + right) >> 1;
      if (starts[mid] <= index) left = mid + 1;
      else right = mid;
    }
    return left === 0 ? index : index + skipped[left - 1];
  };

  const units: number[] = [];
  if (o.unique) {
    // Partial Fisher–Yates over the allowed indexes: exact, no retry on duplicates.
    const pool = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      const j = i + randomInt(available - i, rng);
      const valI = pool.get(i) ?? i;
      const valJ = pool.get(j) ?? j;
      units.push(lo + toOffset(valJ));
      pool.set(j, valI);
    }
  } else {
    for (let i = 0; i < count; i++) units.push(lo + toOffset(randomInt(available, rng)));
  }

  if (o.sort === "asc") units.sort((a, b) => a - b);
  else if (o.sort === "desc") units.sort((a, b) => b - a);

  const numbers = scale === 1 ? units : units.map((u) => u / scale);
  return { numbers, error: "", errorCode: "", available, excluded };
}

export interface ParsedNumberList {
  items: ExcludeItem[];
  /** Pieces of the text that are neither a number nor a range, as typed. */
  invalid: string[];
}

/**
 * Read a list such as "7, 13, 20-25; 40..45 -3" into values and ranges. Items are
 * separated by commas, semicolons, line breaks or spaces; a range is two numbers joined by
 * "-", "–", "—" or "..". Decimals use a point. "5 -3" is two numbers (5 and −3), "5 - 8"
 * and "5-8" are a range.
 */
export function parseNumberList(text: string): ParsedNumberList {
  const items: ExcludeItem[] = [];
  const invalid: string[] = [];
  const n = "[-−]?\\d+(?:\\.\\d+)?";
  const single = new RegExp(`^${n}$`);
  const range = new RegExp(`^(${n})(?:-|–|—|\\.\\.)(${n})$`);
  const toNum = (s: string) => Number(s.replace("−", "-"));
  const joined = String(text ?? "")
    .replace(/(\d)\s*(–|—|\.\.)\s*/g, "$1$2")
    .replace(/(\d)\s+-\s+/g, "$1-");
  for (const token of joined.split(/[,;\s]+/)) {
    if (!token) continue;
    if (single.test(token)) {
      items.push(toNum(token));
      continue;
    }
    const m = range.exec(token);
    if (m) items.push([toNum(m[1]), toNum(m[2])]);
    else invalid.push(token);
  }
  return { items, invalid };
}
