import { describe, expect, it, vi } from "vitest";
import { scriptedRandom, seededRandom } from "../_random.js";
import {
  type RandomNumberOptions,
  combinations,
  generateRandomNumbers,
  parseNumberList,
  repeatChance,
} from "./random-number-generator.js";

const opts = (over: Partial<RandomNumberOptions>): RandomNumberOptions => ({
  min: 1,
  max: 100,
  count: 1,
  unique: false,
  sort: "none",
  ...over,
});

describe("generateRandomNumbers", () => {
  it("maps random words into the inclusive range", () => {
    // span 100: 0 -> 1, 99 -> 100, 100 -> 1, 4294967199 % 100 = 99 -> 100
    const rng = scriptedRandom([0, 99, 100, 4_294_967_199]);
    expect(generateRandomNumbers(opts({ count: 4, rng }))).toEqual({
      numbers: [1, 100, 1, 100],
      error: "",
      errorCode: "",
      available: 100,
      excluded: 0,
    });
  });

  it("rejects words from the incomplete top block instead of wrapping them", () => {
    // 2^32 % 100 = 96: words 4294967200 .. 4294967295 would favour 1..96, so they are redrawn.
    const rng = vi.fn(scriptedRandom([4_294_967_295, 4_294_967_200, 41]));
    expect(generateRandomNumbers(opts({ rng })).numbers).toEqual([42]);
    expect(rng).toHaveBeenCalledTimes(3);
  });

  it("is reproducible with a seeded source", () => {
    const a = generateRandomNumbers(opts({ count: 20, rng: seededRandom(3) })).numbers;
    expect(generateRandomNumbers(opts({ count: 20, rng: seededRandom(3) })).numbers).toEqual(a);
  });

  it("includes both endpoints and stays in range (real randomness)", () => {
    const { numbers } = generateRandomNumbers(opts({ min: 1, max: 6, count: 600 }));
    expect(numbers).toHaveLength(600);
    expect(Math.min(...numbers)).toBe(1);
    expect(Math.max(...numbers)).toBe(6);
    expect(numbers.every(Number.isInteger)).toBe(true);
  });

  it("supports negative ranges and min == max", () => {
    const neg = generateRandomNumbers(opts({ min: -10, max: -5, count: 50 })).numbers;
    expect(neg.every((n) => n >= -10 && n <= -5)).toBe(true);
    expect(generateRandomNumbers(opts({ min: 7, max: 7, count: 3 })).numbers).toEqual([7, 7, 7]);
  });

  it("rounds fractional bounds inward and floors the count", () => {
    // min 1.2 -> 2, max 3.8 -> 3
    const r = generateRandomNumbers(opts({ min: 1.2, max: 3.8, count: 40.9 }));
    expect(r.numbers).toHaveLength(40);
    expect(r.numbers.every((n) => n === 2 || n === 3)).toBe(true);
  });

  it("draws unique numbers covering the whole range when count == range size", () => {
    const r = generateRandomNumbers(
      opts({ min: 1, max: 10, count: 10, unique: true, sort: "asc" }),
    );
    expect(r.numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("never repeats in unique mode", () => {
    const r = generateRandomNumbers(opts({ min: 1, max: 1000, count: 200, unique: true }));
    expect(new Set(r.numbers).size).toBe(200);
  });

  it("sorts ascending / descending on request", () => {
    const asc = generateRandomNumbers(
      opts({ count: 3, sort: "asc", rng: scriptedRandom([5, 1, 9]) }),
    );
    expect(asc.numbers).toEqual([2, 6, 10]);
    const desc = generateRandomNumbers(
      opts({ count: 3, sort: "desc", rng: scriptedRandom([5, 1, 9]) }),
    );
    expect(desc.numbers).toEqual([10, 6, 2]);
  });

  it("reports an error for min > max and for too many unique numbers", () => {
    expect(generateRandomNumbers(opts({ min: 10, max: 1 }))).toMatchObject({
      numbers: [],
      error: "Minimum must be less than or equal to maximum.",
      errorCode: "min-greater-than-max",
    });
    expect(generateRandomNumbers(opts({ min: 1, max: 5, count: 10, unique: true })).error).toBe(
      "Cannot generate 10 unique numbers from a range of only 5.",
    );
  });

  it("gives every error as a code plus the numbers a page needs for its own message", () => {
    expect(generateRandomNumbers(opts({ min: 1, max: 5, count: 10, unique: true }))).toMatchObject({
      errorCode: "not-enough-unique",
      errorParams: { count: 10, rangeSize: 5 },
    });
    expect(generateRandomNumbers(opts({ count: 20_000 }))).toMatchObject({
      errorCode: "too-many",
      errorParams: { max: 10_000 },
    });
    expect(generateRandomNumbers(opts({ min: -1e16, max: 0 })).errorCode).toBe("unsafe-range");
  });

  it("reports missing or non-finite inputs as invalid-input", () => {
    expect(generateRandomNumbers(opts({ min: Number.NaN })).errorCode).toBe("invalid-input");
    expect(generateRandomNumbers(opts({ count: Number.POSITIVE_INFINITY })).errorCode).toBe(
      "invalid-input",
    );
    const empty = generateRandomNumbers({} as RandomNumberOptions);
    expect(empty).toMatchObject({ numbers: [], errorCode: "invalid-input" });
    expect(empty.error).not.toBe("");
    expect(
      generateRandomNumbers({ min: "1", max: 5, count: 1 } as unknown as RandomNumberOptions)
        .errorCode,
    ).toBe("invalid-input");
  });

  it("names a count below 1 as an error instead of returning nothing silently", () => {
    for (const count of [0, -5, 0.5]) {
      expect(generateRandomNumbers(opts({ count }))).toMatchObject({
        numbers: [],
        errorCode: "bad-count",
        errorParams: { max: 10_000 },
      });
    }
    expect(generateRandomNumbers(opts({ count: 0 })).error).toMatch(/1 to 10,000/);
  });

  it("says there is no whole number between two fractions of the same unit", () => {
    const r = generateRandomNumbers(opts({ min: 0.2, max: 0.8 }));
    expect(r.errorCode).toBe("no-value-in-range");
    expect(r.error).toBe("There is no whole number between 0.2 and 0.8.");
    expect(generateRandomNumbers(opts({ min: 0.2, max: 0.8, decimals: 1 })).errorCode).toBe("");
  });

  it("draws decimals on the chosen step, both ends included", () => {
    const r = generateRandomNumbers(opts({ min: 0.2, max: 0.8, decimals: 1, count: 2000 }));
    const seen = new Set(r.numbers);
    expect(r.available).toBe(7);
    expect([...seen].sort()).toEqual([0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]);
    // 0.7 * 10 is 7.000000000000001 in floating point; the bound must still be 7.
    const t = generateRandomNumbers(opts({ min: 0.7, max: 0.7, decimals: 1, count: 3 }));
    expect(t.numbers).toEqual([0.7, 0.7, 0.7]);
    const c = generateRandomNumbers(
      opts({ min: 1, max: 2, decimals: 2, count: 101, unique: true, sort: "asc" }),
    );
    expect(c.numbers[0]).toBe(1);
    expect(c.numbers[1]).toBe(1.01);
    expect(c.numbers[100]).toBe(2);
  });

  it("rejects decimal places outside 0..6", () => {
    for (const decimals of [-1, 7, 1.5, Number.NaN]) {
      expect(generateRandomNumbers(opts({ decimals })).errorCode).toBe("bad-decimals");
    }
  });

  it("scales the safe-bound limit with the decimal places", () => {
    const r = generateRandomNumbers(opts({ min: 0, max: 1e12, decimals: 6 }));
    expect(r).toMatchObject({ errorCode: "unsafe-range", errorParams: { limit: 9_007_199_254 } });
  });

  it("never returns an excluded value, and maps indexes past every excluded span", () => {
    // 1..10 without 3 and 5..8 leaves 1, 2, 4, 9, 10.
    const exclude = [3, [5, 8] as const];
    const all = generateRandomNumbers(
      opts({ min: 1, max: 10, count: 5, unique: true, sort: "asc", exclude }),
    );
    expect(all).toMatchObject({ numbers: [1, 2, 4, 9, 10], available: 5, excluded: 5 });
    // Index 0..4 of the allowed values in order.
    const rng = scriptedRandom([0, 1, 2, 3, 4]);
    expect(
      generateRandomNumbers(opts({ min: 1, max: 10, count: 5, exclude, rng })).numbers,
    ).toEqual([1, 2, 4, 9, 10]);
    const many = generateRandomNumbers(opts({ min: 1, max: 10, count: 3000, exclude }));
    expect(new Set(many.numbers)).toEqual(new Set([1, 2, 4, 9, 10]));
  });

  it("merges overlapping exclusions, swaps reversed ranges and ignores values outside", () => {
    const r = generateRandomNumbers(
      opts({ min: 1, max: 20, count: 1, exclude: [[10, 4], [6, 12], 12, 100, -3, 7] }),
    );
    expect(r).toMatchObject({ available: 11, excluded: 9 });
  });

  it("counts only the values left after exclusions for unique draws", () => {
    expect(
      generateRandomNumbers(opts({ min: 1, max: 10, count: 9, unique: true, exclude: [[1, 2]] })),
    ).toMatchObject({ errorCode: "not-enough-unique", errorParams: { count: 9, rangeSize: 8 } });
    expect(generateRandomNumbers(opts({ min: 1, max: 3, exclude: [[0, 5]] })).errorCode).toBe(
      "all-excluded",
    );
  });

  it("excludes decimal values on the chosen step", () => {
    const r = generateRandomNumbers(
      opts({ min: 0, max: 1, decimals: 1, count: 500, exclude: [0.5, [0, 0.2]] }),
    );
    expect(r.available).toBe(7);
    expect(r.numbers.some((n) => n === 0.5 || n <= 0.2)).toBe(false);
  });

  it("refuses an exclusion list longer than the limit", () => {
    const exclude = Array.from({ length: 10_001 }, (_, i) => i);
    expect(generateRandomNumbers(opts({ exclude })).errorCode).toBe("too-many-exclusions");
  });

  it("stays fast with many exclusions in a big unique draw", () => {
    const exclude = Array.from({ length: 10_000 }, (_, i) => i * 2);
    const t0 = performance.now();
    const r = generateRandomNumbers(
      opts({ min: 0, max: 1_000_000, count: 10_000, unique: true, exclude }),
    );
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(new Set(r.numbers).size).toBe(10_000);
    expect(r.numbers.every((n) => n >= 20_000 || n % 2 === 1)).toBe(true);
  });

  it("defaults to not unique and unsorted when those options are left out", () => {
    const r = generateRandomNumbers({ min: 1, max: 3, count: 2, rng: scriptedRandom([2, 0]) });
    expect(r.numbers).toEqual([3, 1]);
  });

  it("covers the full width of a 2^40 range with two words per draw", () => {
    // High word 0x80 contributes 128 * 2^32; low word 7.
    const r = generateRandomNumbers(
      opts({ min: 0, max: 2 ** 40 - 1, rng: scriptedRandom([0x80, 7]) }),
    );
    expect(r.numbers).toEqual([128 * 2 ** 32 + 7]);
  });

  it("reports missing Web Crypto instead of throwing", () => {
    vi.stubGlobal("crypto", undefined);
    expect(generateRandomNumbers(opts({}))).toMatchObject({
      numbers: [],
      errorCode: "no-secure-random",
    });
    expect(generateRandomNumbers(opts({ rng: seededRandom(1) })).numbers).toHaveLength(1);
  });

  it("can reach the upper part of a range wider than 2^32", () => {
    const { numbers } = generateRandomNumbers(opts({ min: 0, max: 1e12, count: 50 }));
    expect(numbers.some((n) => n > 2 ** 32)).toBe(true);
    expect(numbers.every((n) => Number.isInteger(n) && n >= 0 && n <= 1e12)).toBe(true);
  });

  it("draws unique numbers from a range wider than 2^32", () => {
    const r = generateRandomNumbers(opts({ min: -1e15, max: 1e15, count: 100, unique: true }));
    expect(new Set(r.numbers).size).toBe(100);
    expect(r.numbers.every((n) => n >= -1e15 && n <= 1e15)).toBe(true);
  });

  it("rejects bounds outside the safe-integer range", () => {
    const r = generateRandomNumbers(opts({ min: 0, max: 1e20 }));
    expect(r.numbers).toEqual([]);
    expect(r.error).not.toBe("");
  });

  it("caps the count at a sane maximum instead of allocating count numbers", () => {
    const r = generateRandomNumbers(opts({ count: 1e9 }));
    expect(r.numbers).toEqual([]);
    expect(r.error).toMatch(/at most 10,000/);
    expect(generateRandomNumbers(opts({ count: 10_000 })).numbers).toHaveLength(10_000);
  });
});

describe("parseNumberList", () => {
  it("reads values and ranges in the usual separators", () => {
    expect(parseNumberList("7, 13; 20-25\n40..45 50 – 52 -3")).toEqual({
      items: [7, 13, [20, 25], [40, 45], [50, 52], -3],
      invalid: [],
    });
    expect(parseNumberList("5 - 8, 1.5, −2").items).toEqual([[5, 8], 1.5, -2]);
  });

  it("returns pieces that are not numbers as invalid", () => {
    expect(parseNumberList("4, abc, 7-x")).toEqual({ items: [4], invalid: ["abc", "7-x"] });
    expect(parseNumberList("   ")).toEqual({ items: [], invalid: [] });
  });
});

describe("combinations and repeatChance", () => {
  it("counts lottery tickets exactly", () => {
    expect(combinations(49, 6)).toBe(13_983_816);
    expect(combinations(45, 6)).toBe(8_145_060);
    expect(combinations(69, 5) * 26).toBe(292_201_338);
    expect(combinations(5, 6)).toBe(0);
  });

  it("gives the birthday-problem chance of a repeat", () => {
    expect(repeatChance(365, 23)).toBeCloseTo(0.5073, 4);
    expect(repeatChance(100, 1)).toBe(0);
    expect(repeatChance(5, 6)).toBe(1);
  });
});
