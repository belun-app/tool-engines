/**
 * Fair coin flips: single flips, batches, best-of-N matches, a running tally that keeps the
 * current and the longest run, and the exact chance of a run of a given length in n flips.
 */
import { type RandomSource, randomInt } from "../_random.js";

export type CoinSide = "heads" | "tails";

/** The most coins one call of the tool flips at once. */
export const MAX_COINS_PER_FLIP = 10_000;

/** Longest best-of-N match the tool plays (odd numbers only). */
export const MAX_BEST_OF = 99;

export interface CoinFlipStats {
  total: number;
  heads: number;
  tails: number;
  headsPercent: number;
  tailsPercent: number;
  /** Length of the current run of identical results at the end of the history */
  streak: number;
  streakSide: CoinSide | null;
  /** Longest run of identical results anywhere in the history */
  longest: number;
  longestSide: CoinSide | null;
}

/**
 * A running tally: everything the statistics need, without keeping every flip.
 * `streak` is the run at the end; `longest` the longest run so far (the first one to reach
 * that length keeps `longestSide`).
 */
export interface CoinTally {
  heads: number;
  tails: number;
  streak: number;
  streakSide: CoinSide | null;
  longest: number;
  longestSide: CoinSide | null;
}

const isSide = (x: unknown): x is CoinSide => x === "heads" || x === "tails";

/**
 * Flip a fair coin from crypto.getRandomValues or `rng`. The lowest bit of a random
 * word decides the side, so heads and tails are exactly equally likely.
 * @throws SecureRandomUnavailableError without Web Crypto and without `rng`.
 */
export function flipCoin(rng?: RandomSource): CoinSide {
  return randomInt(2, rng) === 0 ? "heads" : "tails";
}

/**
 * Flip several coins at once. A non-positive or invalid count yields an empty array.
 * @throws SecureRandomUnavailableError without Web Crypto and without `rng`.
 */
export function flipCoins(count: number, rng?: RandomSource): CoinSide[] {
  const n = Number.isFinite(count) ? Math.floor(count) : 0;
  if (n < 1) return [];
  return Array.from({ length: n }, () => flipCoin(rng));
}

/** A tally with no flips. */
export function emptyTally(): CoinTally {
  return { heads: 0, tails: 0, streak: 0, streakSide: null, longest: 0, longestSide: null };
}

/** Add flips to a tally (a new object is returned; invalid entries are skipped). */
export function addFlips(tally: CoinTally, flips: readonly CoinSide[]): CoinTally {
  const t = { ...tally };
  for (const side of flips) {
    if (!isSide(side)) continue;
    if (side === "heads") t.heads++;
    else t.tails++;
    if (side === t.streakSide) t.streak++;
    else {
      t.streakSide = side;
      t.streak = 1;
    }
    if (t.streak > t.longest) {
      t.longest = t.streak;
      t.longestSide = side;
    }
  }
  return t;
}

/**
 * Read a tally back from storage. Anything malformed or inconsistent (negative counts, a run
 * longer than the flips, a run without a side) gives an empty tally.
 */
export function restoreTally(value: unknown): CoinTally {
  if (!value || typeof value !== "object") return emptyTally();
  const v = value as Record<string, unknown>;
  const count = (x: unknown) =>
    typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : -1;
  const heads = count(v.heads);
  const tails = count(v.tails);
  const streak = count(v.streak);
  const longest = count(v.longest);
  const total = heads + tails;
  const streakSide = isSide(v.streakSide) ? v.streakSide : null;
  const longestSide = isSide(v.longestSide) ? v.longestSide : null;
  const ok =
    heads >= 0 &&
    tails >= 0 &&
    streak >= 0 &&
    longest >= streak &&
    longest <= total &&
    (total === 0
      ? streak === 0 && longest === 0
      : streak >= 1 && streakSide !== null && longestSide !== null) &&
    (streakSide === null || streak <= (streakSide === "heads" ? heads : tails)) &&
    (longestSide === null || longest <= (longestSide === "heads" ? heads : tails));
  if (!ok) return emptyTally();
  return { heads, tails, streak, streakSide, longest, longestSide };
}

/** Totals, percentages (one decimal) and runs of a tally. */
export function tallyStats(tally: CoinTally): CoinFlipStats {
  const total = tally.heads + tally.tails;
  const pct = (n: number) => (total === 0 ? 0 : Math.round((n / total) * 1000) / 10);
  return {
    total,
    heads: tally.heads,
    tails: tally.tails,
    headsPercent: pct(tally.heads),
    tailsPercent: pct(tally.tails),
    streak: tally.streak,
    streakSide: total === 0 ? null : tally.streakSide,
    longest: tally.longest,
    longestSide: total === 0 ? null : tally.longestSide,
  };
}

/** Compute totals, percentages, the current and the longest run from a flip history. */
export function computeStats(history: CoinSide[]): CoinFlipStats {
  const list = Array.isArray(history) ? history : [];
  return tallyStats(addFlips(emptyTally(), list));
}

/**
 * Chance (0..1) that `flips` fair flips contain at least one run of `run` or more identical
 * results, heads or tails. Exact, by recurrence over the length of the last run, in
 * O(flips) time and O(run) memory. `run` ≤ 1 gives 1 for any flips ≥ 1; `run` > `flips` gives 0.
 * Invalid input (non-integers, negatives, more than 10 million flips) gives NaN.
 */
export function runChance(flips: number, run: number): number {
  if (!Number.isInteger(flips) || !Number.isInteger(run) || flips < 0 || flips > 10_000_000) {
    return Number.NaN;
  }
  if (flips === 0) return 0;
  if (run <= 1) return 1;
  if (run > flips) return 0;
  // f[m] = P(no run of `run` or more in m flips). A sequence without such a run ends with a
  // run of exactly i (1 ≤ i < run): the flips before it are such a sequence of m − i flips and
  // the last i flips happen with probability 2^-i; or the whole sequence is one run (m < run),
  // probability 2^-(m-1). T(m) is the sum over i, kept as a sliding window:
  // T(m+1) = f(m)/2 + (T(m) − 2^-(run-1)·f(m−run+1)) / 2.
  // Only the last `run` values of f are needed: a ring buffer, f[m] in slot m % run.
  const k = run;
  const ring = new Float64Array(k); // f[j] = 0 for j ≤ 0: no term for an empty prefix
  const tail = 2 ** -(k - 1);
  let t = 0; // T(1) = 0
  let last = 0;
  for (let m = 1; m <= flips; m++) {
    const slot = m % k;
    if (m > 1) {
      const drop = m - k >= 1 ? ring[slot] : 0; // still f[m - k]
      t = (last + (t - tail * drop)) / 2;
    }
    last = t + (m <= k - 1 ? 2 ** -(m - 1) : 0);
    ring[slot] = last;
  }
  return Math.min(1, Math.max(0, 1 - last));
}

export interface BestOfResult {
  bestOf: number;
  /** Wins needed: (bestOf + 1) / 2 */
  target: number;
  flips: CoinSide[];
  heads: number;
  tails: number;
  winner: CoinSide;
}

/** True for the match lengths the tool plays: odd integers from 1 to MAX_BEST_OF. */
export function isValidBestOf(bestOf: number): boolean {
  return Number.isInteger(bestOf) && bestOf >= 1 && bestOf <= MAX_BEST_OF && bestOf % 2 === 1;
}

/**
 * Play a best-of-N match: flip until one side has (N + 1) / 2 wins, so the match ends after
 * (N + 1) / 2 to N flips.
 * @throws RangeError when `bestOf` is not an odd integer from 1 to MAX_BEST_OF.
 * @throws SecureRandomUnavailableError without Web Crypto and without `rng`.
 */
export function playBestOf(bestOf: number, rng?: RandomSource): BestOfResult {
  if (!isValidBestOf(bestOf)) {
    throw new RangeError(`playBestOf: bestOf must be an odd integer from 1 to ${MAX_BEST_OF}`);
  }
  const target = (bestOf + 1) / 2;
  const flips: CoinSide[] = [];
  let heads = 0;
  let tails = 0;
  while (heads < target && tails < target) {
    const side = flipCoin(rng);
    flips.push(side);
    if (side === "heads") heads++;
    else tails++;
  }
  return { bestOf, target, flips, heads, tails, winner: heads === target ? "heads" : "tails" };
}

/**
 * How long a fair best-of-N match lasts: `[flips, chance]` for every possible length, from
 * (N + 1) / 2 to N flips. The chance of ending after exactly m flips is
 * 2 · C(m − 1, target − 1) · 2^-m. Throws RangeError like `playBestOf`.
 */
export function bestOfLengths(bestOf: number): Array<[number, number]> {
  if (!isValidBestOf(bestOf)) {
    throw new RangeError(`bestOfLengths: bestOf must be an odd integer from 1 to ${MAX_BEST_OF}`);
  }
  const target = (bestOf + 1) / 2;
  const out: Array<[number, number]> = [];
  for (let m = target; m <= bestOf; m++) {
    // C(m-1, target-1) · 2^-(m-1), built as a product to stay within floating range
    let p = 1;
    for (let i = 1; i <= target - 1; i++) p *= (m - target + i) / i;
    p *= 2 ** -(m - 1);
    out.push([m, p]);
  }
  return out;
}
