import { describe, expect, it } from "vitest";
import {
  MAX_ABS_VALUE,
  calculateStatistics,
  calculateStatisticsFromText,
  parseNumberInput,
  parseNumberList,
  percentile,
} from "./statistics-calculator.js";

describe("parseNumberList", () => {
  it("splits on commas, semicolons and whitespace and skips junk", () => {
    expect(parseNumberList("1, 2; 3\n4\t5")).toEqual([1, 2, 3, 4, 5]);
    expect(parseNumberList("-1.5 abc 2e3")).toEqual([-1.5, 2000]);
    expect(parseNumberList("")).toEqual([]);
    expect(parseNumberList(" ,, ; ")).toEqual([]);
  });
});

describe("parseNumberInput — decimal commas, grouping and skipped entries", () => {
  it("RU reads a comma between digits as the decimal comma", () => {
    expect(parseNumberInput("3,5 4,5 5,5", "ru").values).toEqual([3.5, 4.5, 5.5]);
    expect(parseNumberInput("3,5; 4,5; 5,5", "ru").values).toEqual([3.5, 4.5, 5.5]);
    expect(parseNumberInput("3,5\n4,5\n5,5", "ru").values).toEqual([3.5, 4.5, 5.5]);
    // A comma followed by a space separates numbers.
    expect(parseNumberInput("3,5, 4,5", "ru").values).toEqual([3.5, 4.5]);
    // The page's own sample and its own sorted-list output read back.
    expect(parseNumberList("12, 15, 15, 18", "ru")).toEqual([12, 15, 15, 18]);
    expect(parseNumberList("3,5; 4,5; 12", "ru")).toEqual([3.5, 4.5, 12]);
    const r = calculateStatisticsFromText("3,5 4,5 5,5", "ru");
    expect(r).toMatchObject({ count: 3, mean: 4.5, median: 4.5, mode: [], outliers: [] });
  });

  it("RU: several commas without spaces are a list, with a note", () => {
    const r = parseNumberInput("1,5,2", "ru");
    expect(r.values).toEqual([1, 5, 2]);
    expect(r.notes).toContain("commaList");
  });

  it("RU: grouped thousands copied with no-break spaces, or one per line", () => {
    expect(parseNumberList("1\u00a0000 2\u00a0500", "ru")).toEqual([1000, 2500]);
    expect(parseNumberList("1 000\n2 500,5", "ru")).toEqual([1000, 2500.5]);
    expect(parseNumberList("1 000; 2 500", "ru")).toEqual([1000, 2500]);
    // On one line ordinary spaces separate numbers, and the tool says so.
    const r = parseNumberInput("1 000 2 500", "ru");
    expect(r.values).toEqual([1, 0, 2, 500]);
    expect(r.notes).toContain("spaceGroups");
  });

  it("EN reads 1,000-style numbers and currency signs", () => {
    expect(parseNumberList("1,000 2,000 3,000")).toEqual([1000, 2000, 3000]);
    expect(parseNumberList("$40,000 $50,000")).toEqual([40000, 50000]);
    expect(parseNumberList("$40,000\n$5,000,000")).toEqual([40000, 5000000]);
    expect(parseNumberList("1,000, 2,000")).toEqual([1000, 2000]);
    expect(parseNumberList("1,234.5")).toEqual([1234.5]);
    expect(parseNumberList("€12 £7 15%")).toEqual([12, 7, 15]);
    const r = calculateStatisticsFromText("1,000 2,000 3,000");
    expect(r).toMatchObject({ count: 3, mean: 2000 });
  });

  it("EN keeps comma lists as lists and says when 1,000-style was not assumed", () => {
    expect(parseNumberList("1,2,3,4")).toEqual([1, 2, 3, 4]);
    expect(parseNumberList("12, 15, 15, 18")).toEqual([12, 15, 15, 18]);
    expect(parseNumberList("3,5 4,5")).toEqual([3, 5, 4, 5]);
    const r = parseNumberInput("100,200,300");
    expect(r.values).toEqual([100, 200, 300]);
    expect(r.notes).toEqual(["commasAsSeparators"]);
  });

  it("accepts the typographic minus and reports every skipped entry", () => {
    for (const lang of ["en", "ru"] as const) {
      const minus = parseNumberInput("\u22125 \u22123 0 3 5", lang);
      expect(minus.values).toEqual([-5, -3, 0, 3, 5]);
      expect(minus.ignored).toEqual([]);
      expect(calculateStatistics(minus.values)).toMatchObject({ count: 5, mean: 0 });

      const junk = parseNumberInput("12abc 15kg 7%", lang);
      expect(junk.values).toEqual([7]);
      expect(junk.ignored).toEqual(["12abc", "15kg"]);
    }
    const dots = parseNumberInput("1.2.3 4");
    expect(dots.values).toEqual([4]);
    expect(dots.ignored).toEqual(["1.2.3"]);
    expect(parseNumberInput("-0").values).toEqual([0]);
    expect(Object.is(parseNumberInput("-0").values[0], -0)).toBe(false);
    expect(parseNumberInput("--5 5-").ignored).toEqual(["--5", "5-"]);
  });

  it("skips values too large to square, with a note, so the mean stays finite", () => {
    const r = parseNumberInput("1e308 1e308 1e308 2");
    expect(r.values).toEqual([2]);
    expect(r.ignored).toEqual(["1e308", "1e308", "1e308"]);
    expect(r.notes).toEqual(["tooLarge"]);
    expect(parseNumberInput(`${MAX_ABS_VALUE}`).values).toEqual([MAX_ABS_VALUE]);
    const big = calculateStatisticsFromText("1e150 -1e150 1e150");
    expect(Number.isFinite(big.mean)).toBe(true);
    expect(Number.isFinite(big.sampleVariance)).toBe(true);
  });
});

describe("percentile (QUARTILE.INC)", () => {
  it("interpolates linearly", () => {
    expect(percentile([1, 2, 3, 4], 0.25)).toBe(1.75);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(percentile([7], 0.9)).toBe(7);
    expect(percentile([], 0.5)).toBe(0);
    expect(percentile([1, 2], 2)).toBe(2); // clamped
  });
});

describe("calculateStatistics", () => {
  it("computes the textbook data set 2,4,4,4,5,5,7,9", () => {
    const r = calculateStatistics([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(r.count).toBe(8);
    expect(r.sum).toBe(40);
    expect(r.mean).toBe(5);
    expect(r.median).toBe(4.5);
    expect(r.mode).toEqual([4]);
    expect(r.modeFrequency).toBe(3);
    expect(r.min).toBe(2);
    expect(r.max).toBe(9);
    expect(r.range).toBe(7);
    // squared deviations: 9+1+1+1+0+0+4+16 = 32
    expect(r.populationVariance).toBe(4);
    expect(r.populationStdDev).toBe(2);
    expect(r.sampleVariance).toBeCloseTo(32 / 7, 12);
    expect(r.sampleStdDev).toBeCloseTo(Math.sqrt(32 / 7), 12);
    // |dev|: 3+1+1+1+0+0+2+4 = 12 / 8
    expect(r.meanAbsoluteDeviation).toBe(1.5);
    // Q1 pos 1.75 -> 4 ; Q3 pos 5.25 -> 5 + 0.25*2 = 5.5
    expect(r.q1).toBe(4);
    expect(r.q3).toBe(5.5);
    expect(r.iqr).toBe(1.5);
    // fences 4 - 2.25 = 1.75 and 5.5 + 2.25 = 7.75 -> 9 is an outlier
    expect(r.outliers).toEqual([9]);
  });

  it("finds outliers beyond 1.5 IQR", () => {
    // Q1 2, Q3 4, IQR 2, fences -1 and 7
    const r = calculateStatistics([1, 2, 3, 4, 100]);
    expect(r.outliers).toEqual([100]);
    expect(r.median).toBe(3);
  });

  it("reports every tied mode and no mode when nothing repeats", () => {
    expect(calculateStatistics([3, 1, 3, 1, 2]).mode).toEqual([1, 3]);
    const none = calculateStatistics([1, 2, 3]);
    expect(none.mode).toEqual([]);
    expect(none.modeFrequency).toBe(1);
  });

  it("handles a single value (sample variance 0)", () => {
    const r = calculateStatistics([42]);
    expect(r).toMatchObject({ count: 1, mean: 42, median: 42, sampleVariance: 0, range: 0 });
  });

  it("sorts numerically, not lexically, and drops non-finite values", () => {
    const r = calculateStatistics([10, 9, 100, Number.NaN, Number.POSITIVE_INFINITY, -1]);
    expect(r.sorted).toEqual([-1, 9, 10, 100]);
    expect(r.count).toBe(4);
  });

  it("returns the empty result for no numbers", () => {
    const r = calculateStatistics([]);
    expect(r.valid).toBe(false);
    expect(r.count).toBe(0);
    expect(calculateStatisticsFromText("no numbers here").valid).toBe(false);
  });

  it("parses text end to end", () => {
    expect(calculateStatisticsFromText("1,2,3,4").mean).toBe(2.5);
  });
});

describe("shape, precision and frequencies", () => {
  it("matches Excel SKEW and KURT on Microsoft's documented example", () => {
    // SKEW(3,4,5,2,3,4,5,6,4,7) = 0.359543, KURT(...) = -0.151799637
    const r = calculateStatistics([3, 4, 5, 2, 3, 4, 5, 6, 4, 7]);
    expect(r.skewness).toBeCloseTo(0.359543, 6);
    expect(r.kurtosis).toBeCloseTo(-0.151799637, 9);
  });

  it("gives the standard error, the coefficient of variation and the sum of squares", () => {
    const r = calculateStatistics([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(r.sumOfSquares).toBe(32);
    expect(r.standardError).toBeCloseTo(Math.sqrt(32 / 7) / Math.sqrt(8), 12);
    expect(r.coefficientOfVariation).toBeCloseTo(Math.sqrt(32 / 7) / 5, 12);
    // A negative mean does not flip the sign of a spread measure.
    const neg = calculateStatistics([-2, -4, -4, -4, -5, -5, -7, -9]);
    expect(neg.coefficientOfVariation).toBeCloseTo(r.coefficientOfVariation ?? 0, 12);
    expect(neg.skewness).toBeCloseTo(-(r.skewness ?? 0), 12);
  });

  it("leaves a measure empty when the data cannot define it", () => {
    expect(calculateStatistics([5])).toMatchObject({
      standardError: null,
      coefficientOfVariation: null,
      skewness: null,
      kurtosis: null,
    });
    // Two values: a standard error, but no skewness (needs 3) and no kurtosis (needs 4).
    expect(calculateStatistics([1, 3])).toMatchObject({ skewness: null, kurtosis: null });
    expect(calculateStatistics([1, 2, 6]).skewness).not.toBeNull();
    expect(calculateStatistics([1, 2, 6]).kurtosis).toBeNull();
    // Mean 0: the coefficient of variation has no value.
    expect(calculateStatistics([-1, 1]).coefficientOfVariation).toBeNull();
    // Equal values, also equal only up to floating-point rounding: no shape.
    expect(calculateStatistics([7, 7, 7, 7]).skewness).toBeNull();
    expect(calculateStatistics([0.1, 0.1, 0.1, 0.1]).kurtosis).toBeNull();
    expect(calculateStatistics([]).frequencies).toEqual([]);
  });

  it("counts every distinct value in ascending order", () => {
    const r = calculateStatistics([3, 1, 3, 2, 3, 1]);
    expect(r.frequencies).toEqual([
      { value: 1, count: 2 },
      { value: 2, count: 1 },
      { value: 3, count: 3 },
    ]);
    expect(r.mode).toEqual([3]);
    expect(r.modeFrequency).toBe(3);
  });

  it("reads and summarises 200,000 values quickly", () => {
    const text = Array.from({ length: 200_000 }, (_, i) => ((i * 7919) % 1000) / 10).join("\n");
    const start = performance.now();
    const r = calculateStatistics(parseNumberInput(text).values);
    expect(r.count).toBe(200_000);
    expect(r.frequencies.length).toBe(1000);
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});
