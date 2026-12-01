/**
 * Odds behind the wheel: weighted draws, knockout rounds and the numbers quoted around them.
 * All weights here are whole numbers (see `resolveWeights`), so draws are exact.
 */
import { type RandomSource, randomInt } from "../_random.js";

const sumOf = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);

/** Index drawn with probability `units[i] / sum`; -1 when every weight is zero. */
export function pickWeighted(units: readonly number[], rng?: RandomSource): number {
  const total = sumOf(units);
  if (total <= 0) return -1;
  let ticket = randomInt(total, rng);
  return units.findIndex((u) => {
    ticket -= u;
    return ticket < 0;
  });
}

/**
 * Sector sizes for a knockout round, where the entry under the pointer is OUT.
 *
 * With sizes `total - w` the last entry standing is entry i with probability exactly
 * `w[i] / total`: the chance to drop out now is (1 - p) / (n - 1), and the shares of the
 * others keep their proportions. (Sizes equal to the tickets would do the opposite: the more
 * tickets, the sooner out.) Entries with weight 0 take no part.
 */
export function knockoutUnits(units: readonly number[]): number[] {
  const total = sumOf(units);
  const playing = units.filter((u) => u > 0).length;
  if (playing < 2) return units.map((u) => (u > 0 ? 1 : 0));
  return units.map((u) => (u > 0 ? total - u : 0));
}

/** The plain wheel used as a knockout: sector = tickets, and the one it lands on is out. */
export function ticketUnits(units: readonly number[]): readonly number[] {
  return units;
}

/**
 * Exact chance of being the last one standing when the entry under the pointer drops out and
 * the sectors are resized from the remaining entries on every spin. Walks every subset, so it
 * is for examples and tests (n ≤ 16).
 */
export function knockoutChances(
  units: readonly number[],
  sizes: (units: readonly number[]) => readonly number[] = knockoutUnits,
): number[] {
  const n = units.length;
  if (n === 0 || n > 16) return [];
  const all = 2 ** n - 1;
  const reach = new Float64Array(all + 1);
  reach[all] = 1;
  const result = new Array<number>(n).fill(0);
  for (let mask = all; mask > 0; mask--) {
    if (reach[mask] === 0) continue;
    const left = units.map((_, i) => i).filter((i) => mask & (1 << i));
    if (left.length === 1) {
      result[left[0]] += reach[mask];
      continue;
    }
    const round = sizes(left.map((i) => units[i]));
    const total = sumOf(round);
    for (const [k, i] of left.entries()) {
      reach[mask ^ (1 << i)] += (reach[mask] * round[k]) / total;
    }
  }
  return result;
}

/** How often each entry comes up in `spins` independent spins. */
export function simulateSpins(
  units: readonly number[],
  spins: number,
  rng?: RandomSource,
): number[] {
  const counts = new Array<number>(units.length).fill(0);
  if (sumOf(units) <= 0) return counts;
  for (let k = 0; k < spins; k++) counts[pickWeighted(units, rng)]++;
  return counts;
}

/** How often each entry is the last one standing in `games` knockout games. */
export function simulateKnockout(
  units: readonly number[],
  games: number,
  rng?: RandomSource,
): number[] {
  const counts = new Array<number>(units.length).fill(0);
  if (sumOf(units) <= 0) return counts;
  for (let g = 0; g < games; g++) {
    const left = units.slice();
    let playing = left.filter((u) => u > 0).length;
    for (; playing > 1; playing--) left[pickWeighted(knockoutUnits(left), rng)] = 0;
    counts[left.findIndex((u) => u > 0)]++;
  }
  return counts;
}

export interface FairnessRow {
  index: number;
  /** Promised share, 0–1. */
  expected: number;
  count: number;
  /** Measured share, 0–1. */
  actual: number;
  /** Where about 95 of 100 honest runs of this length land (normal approximation), 0–1. */
  low: number;
  high: number;
  inRange: boolean;
}

/** Compare counted results with promised weights, entry by entry. */
export function fairnessReport(units: readonly number[], counts: readonly number[]): FairnessRow[] {
  const total = sumOf(units);
  const n = sumOf(counts);
  if (total <= 0 || n <= 0) return [];
  return units.map((u, index) => {
    const expected = u / total;
    const spread = 1.96 * Math.sqrt((expected * (1 - expected)) / n);
    const actual = counts[index] / n;
    const low = Math.max(0, expected - spread);
    const high = Math.min(1, expected + spread);
    // Half a spin of slack: shares move in steps of 1/n.
    const slack = 0.5 / n;
    const inRange = actual >= low - slack && actual <= high + slack;
    return { index, expected, count: counts[index], actual, low, high, inRange };
  });
}

/** Chance that an entry with share `p` comes up at least once in `spins` spins. */
export function atLeastOnce(p: number, spins: number): number {
  return 1 - (1 - p) ** spins;
}

/** Spins needed for an entry with share `p` to come up at least once with chance `confidence`. */
export function spinsFor(p: number, confidence: number): number {
  if (!(p > 0) || !(confidence > 0) || confidence >= 1) return Number.POSITIVE_INFINITY;
  if (p >= 1) return 1;
  return Math.max(1, Math.ceil(Math.log(1 - confidence) / Math.log(1 - p) - 1e-9));
}

/** Average number of spins until each of `n` equal entries has come up at least once. */
export function spinsUntilAll(n: number): number {
  let sum = 0;
  for (let k = 1; k <= n; k++) sum += n / k;
  return sum;
}
