import { describe, expect, it } from "vitest";
import {
  addPercent,
  calcPercentChange,
  calcPercentDifference,
  calcPercentOf,
  calcWhatPercent,
  calcWhole,
  formatResult,
  removeAddedPercent,
  resultText,
  roundTo,
  solvePercent,
  subtractPercent,
} from "./percentage-calculator.js";

const NBSP = "\u00a0";
const MINUS = "\u2212";

describe("percentage calculator: formulas", () => {
  it("X% of Y", () => {
    expect(calcPercentOf(20, 150)).toBe(30);
    expect(calcPercentOf(-10, 50)).toBe(-5);
    expect(calcPercentOf(0, 50)).toBe(0);
    expect(calcPercentOf(Number.NaN, 50)).toBeNull();
    // 8.5 / 100 * 1200 is 102.00000000000001; multiplying first is exact.
    expect(calcPercentOf(8.5, 1200)).toBe(102);
  });

  it("X is what percent of Y", () => {
    expect(calcWhatPercent(30, 150)).toBe(20);
    expect(calcWhatPercent(150, 100)).toBe(150);
    expect(calcWhatPercent(5, 0)).toBeNull();
    expect(calcWhatPercent(5, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("X is P% of what number", () => {
    expect(calcWhole(30, 15)).toBe(200);
    expect(calcWhole(102, 8.5)).toBe(1200);
    expect(calcWhole(30, 0)).toBeNull();
    expect(calcWhole(-5, 10)).toBe(-50);
  });

  it("adds and subtracts a percentage", () => {
    expect(addPercent(200, 15)).toBe(230);
    expect(subtractPercent(200, 15)).toBe(170);
    expect(addPercent(100, -100)).toBe(0);
    expect(subtractPercent(50, 150)).toBe(-25);
  });

  it("removes a percentage that was already added (not the same as subtracting it)", () => {
    expect(removeAddedPercent(12_200, 22)).toBe(10_000);
    expect(removeAddedPercent(120, 20)).toBe(100);
    expect(subtractPercent(120, 20)).toBe(96);
    expect(removeAddedPercent(50, -100)).toBeNull();
  });

  it("percentage change uses |from| so a negative start keeps the right direction", () => {
    expect(calcPercentChange(50, 75)).toBe(50);
    expect(calcPercentChange(80, 60)).toBe(-25);
    expect(calcPercentChange(-50, -25)).toBe(50);
    expect(calcPercentChange(0, 10)).toBeNull();
  });

  it("percentage difference is symmetric over the mean", () => {
    expect(calcPercentDifference(10, 20)).toBeCloseTo(66.6667, 4);
    expect(calcPercentDifference(20, 10)).toBe(calcPercentDifference(10, 20));
    expect(calcPercentDifference(0, 0)).toBe(0);
    expect(calcPercentDifference(Number.NaN, 0)).toBeNull();
  });

  it("overflow is null, never Infinity", () => {
    expect(calcPercentOf(1e300, 1e300)).toBeNull();
    expect(calcWhatPercent(1e300, 1e-300)).toBeNull();
    expect(calcWhole(1e300, 1e-300)).toBeNull();
  });

  it("roundTo rounds half-way decimals up", () => {
    expect(roundTo(66.666666, 2)).toBe(66.67);
    expect(roundTo(2.5, 0)).toBe(3);
    expect(roundTo(1.005, 2)).toBe(1.01);
  });
});

describe("percentage calculator: formatResult", () => {
  it("shows a small non-zero result instead of 0", () => {
    // 0.001 is what % of 1 000 000 = 0.0000001 %
    expect(formatResult(1e-7, "en", { percent: true }).text).toBe("0.0000001%");
    // 0.0000001 % of 0.0000001 = 1e-16
    expect(formatResult(1e-16, "en").text).toBe(`1 × 10${"⁻¹⁶"}`);
    expect(formatResult(0.0000015, "en").text).toBe("0.0000015");
    expect(formatResult(1 / 3000000, "en")).toEqual({ text: "0.000000333333", approx: true });
  });

  it("zero has no sign, a change gets + or a real minus", () => {
    expect(formatResult(0, "en", { percent: true, signed: true }).text).toBe("0%");
    expect(formatResult(-0, "en", { signed: true }).text).toBe("0");
    expect(formatResult(25, "en", { percent: true, signed: true }).text).toBe("+25%");
    expect(formatResult(-20, "en", { percent: true, signed: true }).text).toBe(`${MINUS}20%`);
    expect(formatResult(-20, "ru", { percent: true }).text).toBe(`${MINUS}20${NBSP}%`);
  });

  it("marks rounded results, not float noise", () => {
    expect(resultText(100 / 7, "en", { percent: true })).toBe(`≈${NBSP}14.285714%`);
    expect(resultText(100 / 7, "ru", { percent: true })).toBe(`≈${NBSP}14,285714${NBSP}%`);
    expect(resultText(0.1 + 0.2, "en")).toBe("0.3");
    expect(resultText(30, "en")).toBe("30");
  });

  it("writes huge values in powers of ten", () => {
    expect(formatResult(1.5e24, "en").text).toBe(`1.5 × 10${"²⁴"}`);
    expect(formatResult(1.5e24, "ru").text).toBe(`1,5 × 10${"²⁴"}`);
    expect(formatResult(123_456_789_012, "en").text).toBe("123,456,789,012");
  });
});

describe("percentage calculator: solvePercent", () => {
  const main = (s: ReturnType<typeof solvePercent>) => {
    if (!s.ok) throw new Error(`expected ok, got ${s.error}`);
    return s.lines[0];
  };

  it("P% of X with the calculation", () => {
    const r = main(solvePercent("of", "15", "200", "en"));
    expect(r.text).toBe("30");
    expect(r.working).toBe("200 × 15 ÷ 100 = 30");
    expect(main(solvePercent("of", "8,5", "1 200", "ru")).working).toBe(
      `1${NBSP}200 × 8,5 ÷ 100 = 102`,
    );
  });

  it("X is what percent of Y; 0 as the whole is an error in words", () => {
    expect(main(solvePercent("what", "1", "7", "en")).text).toBe(`≈${NBSP}14.285714%`);
    expect(solvePercent("what", "5", "0", "en")).toEqual({
      ok: false,
      error: "zero-whole",
      field: "b",
    });
  });

  it("X is P% of what", () => {
    const r = main(solvePercent("whole", "30", "15", "en"));
    expect(r.text).toBe("200");
    expect(r.working).toBe("30 × 100 ÷ 15 = 200");
    expect(solvePercent("whole", "30", "0", "en")).toMatchObject({ error: "zero-percent" });
  });

  it("add / subtract P% and the number before P% was added", () => {
    const s = solvePercent("addsub", "12200", "22", "ru");
    if (!s.ok) throw new Error(s.error);
    const byKey = Object.fromEntries(s.lines.map((l) => [l.key, l]));
    expect(byKey.plus.value).toBe(14_884);
    expect(byKey.minus.value).toBe(9_516);
    expect(byKey.before.value).toBe(10_000);
    expect(byKey.included.value).toBe(2_200);
    expect(byKey.before.working).toBe(`12${NBSP}200 × 100 ÷ (100 + 22) = 10${NBSP}000`);
    const minus100 = solvePercent("addsub", "50", "-100", "en");
    if (!minus100.ok) throw new Error(minus100.error);
    expect(minus100.lines.find((l) => l.key === "before")?.error).toBe("minus-100");
    expect(minus100.lines.find((l) => l.key === "plus")?.value).toBe(0);
  });

  it("change shows the way back, which is a different percentage", () => {
    const s = solvePercent("change", "80", "100", "en");
    if (!s.ok) throw new Error(s.error);
    expect(s.lines.map((l) => l.text)).toEqual(["+25%", "+20", `${MINUS}20%`]);
    expect(s.lines[0].working).toBe("(100 − 80) ÷ 80 × 100 = +25%");
    // −50 → −25: the divisor is |−50|.
    const neg = solvePercent("change", "-50", "-25", "en");
    if (!neg.ok) throw new Error(neg.error);
    expect(neg.lines[0].working).toBe(`((${MINUS}25) − (${MINUS}50)) ÷ |${MINUS}50| × 100 = +50%`);
    // No change is 0 %, not +0 %.
    const same = solvePercent("change", "100", "100", "en");
    if (!same.ok) throw new Error(same.error);
    expect(same.lines[0].text).toBe("0%");
    expect(solvePercent("change", "0", "10", "en")).toMatchObject({ error: "zero-from" });
    const toZero = solvePercent("change", "10", "0", "en");
    if (!toZero.ok) throw new Error(toZero.error);
    expect(toZero.lines[0].text).toBe(`${MINUS}100%`);
    expect(toZero.lines[2].error).toBe("zero-from");
  });

  it("difference over the average, with the formula", () => {
    const r = main(solvePercent("diff", "80", "100", "en"));
    expect(r.text).toBe(`≈${NBSP}22.222222%`);
    // A rounded answer ends the line with "≈", not "= ≈".
    expect(r.working).toBe("|80 − 100| ÷ ((80 + 100) ÷ 2) × 100 ≈ 22.222222%");
    expect(main(solvePercent("diff", "0", "0", "en")).text).toBe("0%");
    expect(main(solvePercent("diff", "-10", "10", "en")).text).toBe("200%");
  });

  it("empty is silent, junk is named, huge results are an error", () => {
    expect(solvePercent("of", "", "200", "en")).toEqual({ ok: false, error: "empty" });
    expect(solvePercent("of", "15", "abc", "en")).toEqual({
      ok: false,
      error: "invalid",
      field: "b",
    });
    const big = "9".repeat(300);
    expect(solvePercent("of", big, big, "en")).toMatchObject({ ok: false, error: "overflow" });
    // A typed percent sign is fine.
    expect(main(solvePercent("of", "15%", "200", "en")).value).toBe(30);
  });
});
