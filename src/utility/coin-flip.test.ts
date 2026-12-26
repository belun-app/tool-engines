import { afterEach, describe, expect, it, vi } from "vitest";
import { SecureRandomUnavailableError, scriptedRandom, seededRandom } from "../_random.js";
import {
  type CoinSide,
  MAX_BEST_OF,
  addFlips,
  bestOfLengths,
  computeStats,
  emptyTally,
  flipCoin,
  flipCoins,
  isValidBestOf,
  playBestOf,
  restoreTally,
  runChance,
  tallyStats,
} from "./coin-flip.js";

/** Make crypto.getRandomValues fill byte arrays from a fixed sequence. */
function stubBytes(bytes: number[]) {
  let i = 0;
  return vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(((arr: Uint8Array) => {
    for (let k = 0; k < arr.length; k++) arr[k] = bytes[i++ % bytes.length];
    return arr;
  }) as typeof crypto.getRandomValues);
}

afterEach(() => vi.restoreAllMocks());

describe("flipCoin / flipCoins", () => {
  it("uses the lowest bit of a random byte: even -> heads, odd -> tails", () => {
    stubBytes([0, 1, 254, 255]);
    expect([flipCoin(), flipCoin(), flipCoin(), flipCoin()]).toEqual([
      "heads",
      "tails",
      "heads",
      "tails",
    ]);
  });

  it("flips the requested number of coins and floors fractions", () => {
    stubBytes([2, 3]);
    expect(flipCoins(3)).toEqual(["heads", "tails", "heads"]);
    expect(flipCoins(2.9)).toHaveLength(2);
  });

  it("returns [] for zero, negative or invalid counts", () => {
    expect(flipCoins(0)).toEqual([]);
    expect(flipCoins(-4)).toEqual([]);
    expect(flipCoins(Number.NaN)).toEqual([]);
    expect(flipCoins(0.5)).toEqual([]);
  });

  it("produces both sides with real randomness (sanity, 400 flips)", () => {
    const flips = flipCoins(400);
    const heads = flips.filter((s) => s === "heads").length;
    // P(heads outside 120..280) for a fair coin is ~1e-15
    expect(heads).toBeGreaterThan(120);
    expect(heads).toBeLessThan(280);
  });
});

describe("computeStats", () => {
  it("returns zeroes for an empty or invalid history", () => {
    const empty = {
      total: 0,
      heads: 0,
      tails: 0,
      headsPercent: 0,
      tailsPercent: 0,
      streak: 0,
      streakSide: null,
      longest: 0,
      longestSide: null,
    };
    expect(computeStats([])).toEqual(empty);
    expect(computeStats(null as unknown as CoinSide[])).toEqual(empty);
    expect(computeStats(["edge" as CoinSide])).toEqual(empty);
  });

  it("computes percentages to one decimal and the trailing streak", () => {
    // 1 heads / 3 = 33.3 %, 2 tails = 66.7 %; ends with two tails
    expect(computeStats(["heads", "tails", "tails"])).toEqual({
      total: 3,
      heads: 1,
      tails: 2,
      headsPercent: 33.3,
      tailsPercent: 66.7,
      streak: 2,
      streakSide: "tails",
      longest: 2,
      longestSide: "tails",
    });
  });

  it("counts a streak over the whole history when all sides match", () => {
    expect(computeStats(["heads", "heads", "heads", "heads"])).toMatchObject({
      streak: 4,
      streakSide: "heads",
      headsPercent: 100,
      tailsPercent: 0,
    });
  });

  it("skips invalid entries before computing", () => {
    const r = computeStats(["heads", "x" as CoinSide, "heads"]);
    expect(r.total).toBe(2);
    expect(r.streak).toBe(2);
  });
});

describe("coin flip randomness", () => {
  it("uses an injected source", () => {
    expect(flipCoins(4, scriptedRandom([7, 8, 2 ** 32 - 1, 0]))).toEqual([
      "tails",
      "heads",
      "tails",
      "heads",
    ]);
  });

  it("throws a typed error without Web Crypto", () => {
    vi.stubGlobal("crypto", undefined);
    expect(() => flipCoin()).toThrow(SecureRandomUnavailableError);
    expect(flipCoin(scriptedRandom([1]))).toBe("tails");
  });
});

/** Longest run of identical results in a sequence given as bits. */
function longestRunOfBits(bits: number, n: number): number {
  let best = 0;
  let cur = 0;
  for (let i = 0; i < n; i++) {
    const same = i > 0 && ((bits >> i) & 1) === ((bits >> (i - 1)) & 1);
    cur = same ? cur + 1 : 1;
    best = Math.max(best, cur);
  }
  return best;
}

describe("longest run", () => {
  it("keeps the longest run when the current one is shorter", () => {
    const r = computeStats(["tails", "heads", "heads", "heads", "tails"]);
    expect(r).toMatchObject({ streak: 1, streakSide: "tails", longest: 3, longestSide: "heads" });
  });

  it("the first side to reach the longest length keeps it on a tie", () => {
    const r = computeStats(["heads", "heads", "tails", "tails"]);
    expect(r).toMatchObject({ longest: 2, longestSide: "heads", streak: 2, streakSide: "tails" });
  });

  it("a tally built in batches equals one built from the whole history", () => {
    const flips = flipCoins(500, seededRandom(7));
    let t = emptyTally();
    for (let i = 0; i < flips.length; i += 37) t = addFlips(t, flips.slice(i, i + 37));
    expect(tallyStats(t)).toEqual(computeStats(flips));
    // the run continues across the batch border
    const a = addFlips(addFlips(emptyTally(), ["heads", "heads"]), ["heads", "tails"]);
    expect(a).toMatchObject({ longest: 3, longestSide: "heads", streak: 1, streakSide: "tails" });
  });

  it("does not change the tally it was given", () => {
    const t = emptyTally();
    addFlips(t, ["heads"]);
    expect(t).toEqual(emptyTally());
  });
});

describe("restoreTally", () => {
  it("restores a valid stored tally", () => {
    const t = addFlips(emptyTally(), ["heads", "tails", "tails", "heads"]);
    expect(restoreTally(JSON.parse(JSON.stringify(t)))).toEqual(t);
  });

  it("gives an empty tally for junk or inconsistent data", () => {
    const good = {
      heads: 3,
      tails: 1,
      streak: 1,
      streakSide: "tails",
      longest: 2,
      longestSide: "heads",
    };
    expect(restoreTally(good)).toEqual(good);
    for (const bad of [
      null,
      "x",
      42,
      { ...good, heads: -1 },
      { ...good, heads: 1.5 },
      { ...good, heads: "3" },
      { ...good, longest: 9 },
      { ...good, streak: 3 },
      { ...good, streakSide: null },
      { ...good, longestSide: "edge" },
      { ...good, streak: 2, streakSide: "tails" },
      { heads: 0, tails: 0, streak: 1, streakSide: "heads", longest: 1, longestSide: "heads" },
    ]) {
      expect(restoreTally(bad)).toEqual(emptyTally());
    }
  });
});

describe("runChance", () => {
  it("matches a count over every sequence of up to 14 flips", () => {
    for (let n = 1; n <= 14; n++) {
      const counts = new Array(n + 2).fill(0);
      for (let bits = 0; bits < 2 ** n; bits++) counts[longestRunOfBits(bits, n)]++;
      for (let k = 1; k <= n + 1; k++) {
        let atLeast = 0;
        for (let r = k; r <= n; r++) atLeast += counts[r];
        expect(runChance(n, k)).toBeCloseTo(atLeast / 2 ** n, 12);
      }
    }
  });

  it("gives the known values for 100 flips", () => {
    // a run of 6+ in 100 fair flips: 0.807; 7+: 0.542
    expect(runChance(100, 6)).toBeCloseTo(0.8068, 3);
    expect(runChance(100, 7)).toBeCloseTo(0.5423, 3);
  });

  it("handles the edges and rejects invalid input", () => {
    expect(runChance(0, 3)).toBe(0);
    expect(runChance(5, 1)).toBe(1);
    expect(runChance(5, 0)).toBe(1);
    expect(runChance(5, 6)).toBe(0);
    expect(runChance(2, 2)).toBe(0.5);
    expect(runChance(1.5, 2)).toBeNaN();
    expect(runChance(-1, 2)).toBeNaN();
    expect(runChance(10, 2.5)).toBeNaN();
    expect(runChance(20_000_000, 5)).toBeNaN();
  });

  it("stays a probability for a million flips and is fast", () => {
    const start = performance.now();
    const p = runChance(1_000_000, 20);
    expect(performance.now() - start).toBeLessThan(2000);
    // about 1 - exp(-n / 2^run) = 0.615
    expect(p).toBeGreaterThan(0.6);
    expect(p).toBeLessThan(0.63);
    expect(runChance(1_000_000, 10)).toBe(1);
  });
});

describe("best of N", () => {
  it("stops as soon as one side has the majority", () => {
    // heads, tails, heads -> heads wins 2-1
    const r = playBestOf(3, scriptedRandom([0, 1, 0, 1, 1]));
    expect(r).toEqual({
      bestOf: 3,
      target: 2,
      flips: ["heads", "tails", "heads"],
      heads: 2,
      tails: 1,
      winner: "heads",
    });
    // tails, tails -> over after two flips
    expect(playBestOf(3, scriptedRandom([1, 1, 0])).flips).toHaveLength(2);
    expect(playBestOf(1, scriptedRandom([1])).winner).toBe("tails");
  });

  it("never needs more than N flips", () => {
    for (let i = 0; i < 200; i++) {
      const r = playBestOf(7);
      expect(r.flips.length).toBeGreaterThanOrEqual(4);
      expect(r.flips.length).toBeLessThanOrEqual(7);
      expect(Math.max(r.heads, r.tails)).toBe(4);
    }
  });

  it("rejects even, fractional and out-of-range lengths", () => {
    for (const n of [0, 2, 4, -3, 3.5, Number.NaN, MAX_BEST_OF + 2]) {
      expect(isValidBestOf(n)).toBe(false);
      expect(() => playBestOf(n)).toThrow(RangeError);
      expect(() => bestOfLengths(n)).toThrow(RangeError);
    }
    expect(isValidBestOf(MAX_BEST_OF)).toBe(true);
  });

  it("gives the chance of each match length", () => {
    expect(bestOfLengths(1)).toEqual([[1, 1]]);
    expect(bestOfLengths(3)).toEqual([
      [2, 0.5],
      [3, 0.5],
    ]);
    expect(bestOfLengths(5)).toEqual([
      [3, 0.25],
      [4, 0.375],
      [5, 0.375],
    ]);
    // best of 7: 4 flips 1/8, 5 flips 1/4, 6 and 7 flips 5/16 each
    expect(bestOfLengths(7)).toEqual([
      [4, 0.125],
      [5, 0.25],
      [6, 0.3125],
      [7, 0.3125],
    ]);
    const sum = bestOfLengths(MAX_BEST_OF).reduce((s, [, p]) => s + p, 0);
    expect(sum).toBeCloseTo(1, 12);
  });
});
