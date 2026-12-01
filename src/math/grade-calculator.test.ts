import { describe, expect, it, vi } from "vitest";
import {
  CUSTOM_FIVE_POINT,
  GRADE_SCALES,
  MAX_CHART_ROWS,
  annualBands,
  annualMark,
  buildGradeChart,
  calculateGrade,
  customScale,
  gradeChartLength,
  gradeFromPercent,
  gradeThresholds,
  nextMark,
  parseMarks,
  parseScore,
  parseWorks,
  quarterMark,
  requiredFinal,
  roundPercent,
  roundedMean,
  wholePercentMark,
} from "./grade-calculator.js";

describe("calculateGrade", () => {
  it("scores 20 questions with 3 wrong as 85% B", () => {
    // 17 / 20 = 0.85 -> 85% -> B on the standard 90/80/70/60 scale
    const r = calculateGrade({ total: 20, wrong: 3 });
    expect(r.valid).toBe(true);
    expect(r.correct).toBe(17);
    expect(r.rawPercent).toBe(85);
    expect(r.percent).toBe(85);
    expect(r.letter).toBe("B");
    expect(r.gradePoints).toBe(3);
    expect(r.passed).toBe(true);
    expect(r.clamped).toBe(false);
  });

  it("rounds the percentage to the requested decimals", () => {
    // 2 / 3 = 66.666...%
    expect(calculateGrade({ total: 3, wrong: 1 }).percent).toBe(66.67);
    expect(calculateGrade({ total: 3, wrong: 1, decimals: 0 }).percent).toBe(67);
    expect(calculateGrade({ total: 3, wrong: 1, decimals: 1 }).percent).toBe(66.7);
  });

  it("puts band edges in the higher band (min is inclusive)", () => {
    expect(calculateGrade({ total: 10, wrong: 1 }).letter).toBe("A"); // 90%
    expect(calculateGrade({ total: 10, wrong: 4 }).letter).toBe("D"); // 60%
    expect(calculateGrade({ total: 10, wrong: 5 }).letter).toBe("F"); // 50%
    expect(calculateGrade({ total: 10, wrong: 5 }).passed).toBe(false);
  });

  it("applies a curve and caps the curved percentage at 100", () => {
    const r = calculateGrade({ total: 10, wrong: 2, curve: 5 }); // 80 + 5
    expect(r.rawPercent).toBe(80);
    expect(r.percent).toBe(85);
    expect(r.letter).toBe("B");
    expect(calculateGrade({ total: 10, wrong: 0, curve: 10 }).percent).toBe(100);
  });

  it("ignores a non-finite curve", () => {
    expect(calculateGrade({ total: 10, wrong: 2, curve: Number.NaN }).percent).toBe(80);
  });

  it("clamps wrong answers into 0…total and flags it", () => {
    const over = calculateGrade({ total: 10, wrong: 15 });
    expect(over.wrong).toBe(10);
    expect(over.correct).toBe(0);
    expect(over.percent).toBe(0);
    expect(over.clamped).toBe(true);
    const under = calculateGrade({ total: 10, wrong: -2 });
    expect(under.wrong).toBe(0);
    expect(under.percent).toBe(100);
    expect(under.clamped).toBe(true);
  });

  it("returns the invalid result for zero, negative or non-finite input", () => {
    for (const input of [
      { total: 0, wrong: 0 },
      { total: -5, wrong: 1 },
      { total: Number.NaN, wrong: 1 },
      { total: Number.POSITIVE_INFINITY, wrong: 1 },
      { total: 10, wrong: Number.NaN },
    ]) {
      const r = calculateGrade(input);
      expect(r.valid).toBe(false);
      expect(r.letter).toBe("—");
      expect(r.percent).toBe(0);
    }
  });

  it("uses the plus/minus scale and its grade points", () => {
    const bands = GRADE_SCALES["plus-minus"];
    expect(calculateGrade({ total: 100, wrong: 2, bands }).letter).toBe("A+"); // 98
    expect(calculateGrade({ total: 100, wrong: 12, bands }).letter).toBe("B+"); // 88
    expect(calculateGrade({ total: 100, wrong: 12, bands }).gradePoints).toBe(3.3);
    expect(calculateGrade({ total: 100, wrong: 38, bands }).letter).toBe("D-"); // 62
  });

  it("uses the seven-point scale", () => {
    const bands = GRADE_SCALES["seven-point"];
    expect(calculateGrade({ total: 100, wrong: 8, bands }).letter).toBe("B"); // 92
    expect(calculateGrade({ total: 100, wrong: 31, bands }).letter).toBe("F"); // 69
  });

  it("uses the Russian five-point scale (no 4.0 grade points)", () => {
    const bands = GRADE_SCALES["five-point"];
    const r = calculateGrade({ total: 20, wrong: 3, bands }); // 85%
    expect(r.letter).toBe("5");
    expect(r.gradePoints).toBe(0);
    expect(calculateGrade({ total: 20, wrong: 10, bands }).letter).toBe("3"); // 50%
    expect(calculateGrade({ total: 20, wrong: 11, bands }).passed).toBe(false); // 45% -> 2
  });

  it("uses pass/fail", () => {
    const bands = GRADE_SCALES["pass-fail"];
    expect(calculateGrade({ total: 10, wrong: 4, bands }).letter).toBe("Pass");
    expect(calculateGrade({ total: 10, wrong: 5, bands }).letter).toBe("Fail");
  });

  it("sorts custom bands and falls back to 60% pass with a single band", () => {
    const r = calculateGrade({
      total: 10,
      wrong: 3,
      bands: [
        { letter: "Low", min: 0 },
        { letter: "High", min: 50 },
      ],
    });
    expect(r.letter).toBe("High");
    expect(r.passed).toBe(true);
    const single = calculateGrade({ total: 10, wrong: 5, bands: [{ letter: "X", min: 0 }] });
    expect(single.letter).toBe("X");
    expect(single.passed).toBe(false); // 50 < 60
  });

  it("handles fractional point totals", () => {
    // 47.5 points possible, 2.5 lost -> 45 / 47.5 = 94.7368...%
    expect(calculateGrade({ total: 47.5, wrong: 2.5 }).percent).toBe(94.74);
  });
});

describe("gradeFromPercent", () => {
  it("returns the lowest band below every minimum and F for no bands", () => {
    expect(gradeFromPercent(-10, GRADE_SCALES.standard)).toBe("F");
    expect(gradeFromPercent(50, [])).toBe("F");
    expect(gradeFromPercent(10, [{ letter: "Z", min: 20 }])).toBe("Z");
  });
});

describe("buildGradeChart", () => {
  it("has one row per possible number of wrong answers", () => {
    const rows = buildGradeChart({ total: 4 });
    expect(rows.map((r) => r.percent)).toEqual([100, 75, 50, 25, 0]);
    expect(rows.map((r) => r.letter)).toEqual(["A", "C", "F", "F", "F"]);
    expect(rows[1]).toEqual({ wrong: 1, correct: 3, percent: 75, letter: "C" });
  });

  it("stops at MAX_CHART_ROWS rows", () => {
    expect(buildGradeChart({ total: 500 })).toHaveLength(MAX_CHART_ROWS);
  });

  it("returns no rows for invalid totals", () => {
    expect(buildGradeChart({ total: 0 })).toEqual([]);
    expect(buildGradeChart({ total: Number.NaN })).toEqual([]);
  });
});

describe("gradeThresholds", () => {
  it("gives fewest correct and most wrong for every letter", () => {
    // 20 questions: A >= 18, B >= 16, C >= 14, D >= 12, F >= 0
    const t = gradeThresholds({ total: 20 });
    expect(t.map((x) => [x.letter, x.minCorrect, x.maxWrong])).toEqual([
      ["A", 18, 2],
      ["B", 16, 4],
      ["C", 14, 6],
      ["D", 12, 8],
      ["F", 0, 20],
    ]);
  });

  it("takes the curve into account", () => {
    // +10 curve: A needs 80% raw -> 16 of 20
    expect(gradeThresholds({ total: 20, curve: 10 })[0].minCorrect).toBe(16);
  });

  it("marks a letter that cannot be reached with maxWrong null", () => {
    const t = gradeThresholds({ total: 10, curve: -20 }); // max 80%
    expect(t[0]).toEqual({ letter: "A", minPercent: 90, minCorrect: 10, maxWrong: null });
  });

  it("returns nothing for an invalid total", () => {
    expect(gradeThresholds({ total: -1 })).toEqual([]);
  });
});

describe("rounding, scales and threshold search", () => {
  it("rounds an exact .5 up even when the float is just below it", () => {
    // 23 / 40 * 100 = 57.49999999999999 in a double
    expect(calculateGrade({ total: 40, wrong: 17, decimals: 0 }).percent).toBe(58);
    expect(calculateGrade({ total: 80, wrong: 57, decimals: 1 }).percent).toBe(28.8);
    expect(roundPercent(89.5, 0)).toBe(90);
    expect(roundPercent(84.49, 0)).toBe(84);
  });

  it("agrees with exact integer rounding for every small test", () => {
    for (let total = 1; total <= 120; total++) {
      for (let correct = 0; correct <= total; correct++) {
        // exact half-up on integers: round(correct * 100 / total)
        const exact = Math.floor((correct * 200 + total) / (2 * total));
        expect(calculateGrade({ total, wrong: total - correct, decimals: 0 }).percent).toBe(exact);
      }
    }
  });

  it("has the Kazakhstan SOR/SOCh scale (85/65/40)", () => {
    const bands = GRADE_SCALES["kz-sor-soch"];
    // 13 of 20 = 65% is a 4 here and a 3 on the 85/70/50 norm
    expect(calculateGrade({ total: 20, wrong: 7, bands }).letter).toBe("4");
    expect(calculateGrade({ total: 20, wrong: 7, bands: GRADE_SCALES["five-point"] }).letter).toBe(
      "3",
    );
    expect(calculateGrade({ total: 20, wrong: 12, bands }).letter).toBe("3"); // 40%
    expect(calculateGrade({ total: 20, wrong: 13, bands }).letter).toBe("2"); // 35%
    expect(gradeThresholds({ total: 20, wrong: 0, bands }).map((t) => t.minCorrect)).toEqual([
      17, 13, 8, 0,
    ]);
  });

  it("finds thresholds for a huge total exactly, by binary search", () => {
    // Math.floor runs once per search step (and a few times per score); a linear scan over
    // 100 000 000 answers would call it hundreds of millions of times.
    const floor = vi.spyOn(Math, "floor");
    // 2 decimals: 89.995% already rounds to 90.00%
    const t = gradeThresholds({ total: 100_000_000, wrong: 0, decimals: 2 });
    expect(floor.mock.calls.length).toBeLessThan(10_000);
    floor.mockRestore();
    expect(t.map((r) => r.minCorrect)).toEqual([89_995_000, 79_995_000, 69_995_000, 59_995_000, 0]);
  });

  it("binary-searched thresholds match a linear scan", () => {
    for (const total of [7, 13, 20, 33, 40, 97]) {
      for (const curve of [0, 4.5, -10]) {
        for (const decimals of [0, 1, 2]) {
          const fast = gradeThresholds({ total, wrong: 0, curve, decimals });
          for (const row of fast) {
            let linear: number | null = null;
            for (let c = 0; c <= total; c++) {
              const p = calculateGrade({ total, wrong: total - c, curve, decimals }).percent;
              if (p >= row.minPercent) {
                linear = c;
                break;
              }
            }
            expect(row.maxWrong === null ? null : row.minCorrect).toBe(linear);
          }
        }
      }
    }
  });
});

describe("half-point chart and thresholds (Rewrite-A 2026-11-23)", () => {
  it("has a row for every half point lost, without float drift", () => {
    const rows = buildGradeChart({ total: 15, step: 0.5 });
    expect(rows).toHaveLength(31);
    expect(rows[3]).toEqual({ wrong: 1.5, correct: 13.5, percent: 90, letter: "A" });
    expect(rows.at(-1)).toEqual({ wrong: 15, correct: 0, percent: 0, letter: "F" });
    // 0.1 steps would drift with a running sum: 0.30000000000000004
    expect(buildGradeChart({ total: 1, step: 0.1 })[3].wrong).toBe(0.3);
  });

  it("caps half-point charts at MAX_CHART_ROWS and reports the full length", () => {
    expect(buildGradeChart({ total: 60, step: 0.5 })).toHaveLength(MAX_CHART_ROWS);
    expect(gradeChartLength(60, 0.5)).toBe(121);
    expect(gradeChartLength(20)).toBe(21);
    expect(gradeChartLength(0)).toBe(0);
  });

  it("falls back to whole steps for a bad step", () => {
    expect(buildGradeChart({ total: 4, step: 0 })).toHaveLength(5);
    expect(buildGradeChart({ total: 4, step: Number.NaN })).toHaveLength(5);
    expect(buildGradeChart({ total: 4, step: -1 })).toHaveLength(5);
  });

  it("counts misses in half points: 15 questions, A allows 1.5 off", () => {
    const t = gradeThresholds({ total: 15, step: 0.5 });
    expect(t.map((x) => [x.letter, x.minCorrect, x.maxWrong])).toEqual([
      ["A", 13.5, 1.5],
      ["B", 12, 3],
      ["C", 10.5, 4.5],
      ["D", 9, 6],
      ["F", 0, 15],
    ]);
    // whole questions: 13.5 is not possible, so an A needs 14
    expect(gradeThresholds({ total: 15 })[0]).toMatchObject({ minCorrect: 14, maxWrong: 1 });
  });

  it("half-point thresholds match a linear scan of the half-point chart", () => {
    for (const total of [7, 13, 15, 22, 37, 50]) {
      for (const curve of [0, 4]) {
        const chart = buildGradeChart({ total, curve, step: 0.5 });
        for (const t of gradeThresholds({ total, curve, step: 0.5 })) {
          const reach = chart.filter((r) => r.percent >= t.minPercent);
          const most = reach.length ? Math.max(...reach.map((r) => r.wrong)) : null;
          expect(t.maxWrong, `${total}/${curve}/${t.letter}`).toBe(most);
        }
      }
    }
  });

  it("uses total minus whole misses for a fractional points total", () => {
    // 42.5 points: an A (90%) needs 38.25, so 4 whole points can go (38.5 = 90.59%)
    const a = gradeThresholds({ total: 42.5 })[0];
    expect(a).toMatchObject({ maxWrong: 4, minCorrect: 38.5 });
  });
});

describe("customScale", () => {
  it("builds A-D bands from the teacher's cut-offs with F at 0", () => {
    const { bands, invalid } = customScale({ A: 94, B: 86, C: 75, D: 65 });
    expect(invalid).toEqual([]);
    expect(bands.map((b) => [b.letter, b.min])).toEqual([
      ["A", 94],
      ["B", 86],
      ["C", 75],
      ["D", 65],
      ["F", 0],
    ]);
    expect(calculateGrade({ total: 20, wrong: 2, bands }).letter).toBe("B"); // 90%
    expect(calculateGrade({ total: 20, wrong: 7, bands }).letter).toBe("D"); // 65%, edge
    expect(calculateGrade({ total: 20, wrong: 8, bands }).letter).toBe("F"); // 60%
  });

  it("skips cut-offs that are empty, out of range or not below the letter above", () => {
    const r = customScale({ A: 90, B: 95, C: Number.NaN, D: 101 });
    expect(r.invalid).toEqual(["B", "C", "D"]);
    expect(r.bands.map((b) => b.letter)).toEqual(["A", "F"]);
    expect(customScale({ A: 0, B: 80 }).invalid).toEqual(["A", "C", "D"]);
    expect(customScale({ A: 90, B: 90 }).invalid).toEqual(["B", "C", "D"]);
  });

  it("says why each cut-off was skipped, and names the mark above", () => {
    expect(customScale({ A: 94, B: 99, C: 70, D: 60 }).problems).toEqual([
      { letter: "B", reason: "order", above: { letter: "A", min: 94 } },
    ]);
    // C is compared with A, because B is out.
    expect(customScale({ A: 80, B: 95, C: 85, D: 101 }).problems).toEqual([
      { letter: "B", reason: "order", above: { letter: "A", min: 80 } },
      { letter: "C", reason: "order", above: { letter: "A", min: 80 } },
      { letter: "D", reason: "range" },
    ]);
    expect(customScale({ A: Number.NaN, B: 0, C: 70 }).problems).toEqual([
      { letter: "A", reason: "empty" },
      { letter: "B", reason: "range" },
      { letter: "D", reason: "empty" },
    ]);
    expect(customScale({ A: 94, B: 86, C: 75, D: 65 }).problems).toEqual([]);
  });
});

describe("parseScore", () => {
  it.each([
    ["12/15", 15, 3],
    ["12 / 15", 15, 3],
    ["12 out of 15", 15, 3],
    ["12 of 15", 15, 3],
    ["I got 12 out of 15 questions", 15, 3],
    ["what is 13 out of 16?", null, null],
    ["42.5 of 50 points", 50, 7.5],
    ["42,5/50", 50, 7.5],
    ["-3/20", 20, 3],
    ["− 3 out of 20", 20, 3],
    ["3 wrong out of 20", 20, 3],
    ["4 missed of 15", 15, 4],
    ["missed 7 out of 40", 40, 7],
    ["13 из 20", 20, 7],
    ["3 ошибки из 20", 20, 3],
    ["  32/37  ", 37, 5],
    ["12/15 =", 15, 3],
  ])("%s", (text, total, wrong) => {
    const r = parseScore(text);
    if (total === null) {
      expect(r.ok).toBe(false);
      return;
    }
    expect(r).toEqual({ ok: true, total, wrong, correct: total - (wrong as number) });
  });

  it("explains why a score could not be read", () => {
    expect(parseScore("")).toEqual({ ok: false, reason: "empty" });
    expect(parseScore("   ")).toEqual({ ok: false, reason: "empty" });
    expect(parseScore("abc")).toEqual({ ok: false, reason: "format" });
    expect(parseScore("12/")).toEqual({ ok: false, reason: "format" });
    expect(parseScore("16/15")).toEqual({ ok: false, reason: "range" });
    expect(parseScore("5 wrong out of 4")).toEqual({ ok: false, reason: "wrong-range" });
    expect(parseScore("-5/4")).toEqual({ ok: false, reason: "wrong-range" });
  });

  it.each(["5/0", "0/0", "13 из 0", "-3/0", "3 wrong out of 0", "0 questions, 3 wrong", "13 0"])(
    "a zero total is its own problem, not a score above the total: %s",
    (text) => {
      expect(parseScore(text)).toEqual({ ok: false, reason: "zero" });
    },
  );

  it("keeps 0 out of a real total as a score", () => {
    expect(parseScore("0/20")).toEqual({ ok: true, total: 20, wrong: 20, correct: 0 });
  });

  it("gives the same grade as the two-field form", () => {
    const p = parseScore("12/15");
    if (!p.ok) throw new Error("not parsed");
    const r = calculateGrade({ total: p.total, wrong: p.wrong });
    expect(r.percent).toBe(80);
    expect(r.letter).toBe("B");
  });
});

describe("Rewrite-A RU 2026-11-24: scores written in Russian, percentages", () => {
  it.each([
    ["13 из 20 какая оценка", 20, 7],
    ["13 из 20 - это какая оценка?", 20, 7],
    ["14 баллов из 20", 20, 6],
    ["14 из 20 баллов", 20, 6],
    ["7 правильных ответов из 10", 10, 3],
    ["4 правильных из 6", 6, 2],
    ["3 ошибки из 10 какая оценка", 10, 3],
    ["5 неправильных ответов из 30", 30, 5],
    ["из 10 вопросов 3 ошибки", 10, 3],
    ["тест 12 вопросов, 2 ошибки", 12, 2],
    ["20 questions, 3 wrong", 20, 3],
    ["из 20 баллов 13", 20, 7],
    ["из 10 вопросов 7 правильных", 10, 3],
    ["13 20 это какая оценка", 20, 7],
    ["12,5 20", 20, 7.5],
    ["65%", 100, 35],
    ["64,5 %", 100, 35.5],
    ["86 процентов какая оценка", 100, 14],
    ["85 процентов из 100", 100, 15],
    ["83 процента", 100, 17],
    ["80 percent", 100, 20],
  ])("%s", (text, total, wrong) => {
    expect(parseScore(text)).toEqual({ ok: true, total, wrong, correct: total - wrong });
  });

  it("does not read a lone number, junk or an impossible score", () => {
    expect(parseScore("65")).toEqual({ ok: false, reason: "format" });
    expect(parseScore("какая оценка")).toEqual({ ok: false, reason: "format" });
    expect(parseScore("13 из")).toEqual({ ok: false, reason: "format" });
    expect(parseScore("13 20 25")).toEqual({ ok: false, reason: "format" });
    expect(parseScore("101%")).toEqual({ ok: false, reason: "range" });
    expect(parseScore("20 13")).toEqual({ ok: false, reason: "range" });
    expect(parseScore("из 10 вопросов 13 ошибок")).toEqual({ ok: false, reason: "wrong-range" });
  });
});

describe("custom five-point scale", () => {
  it("grades with the teacher's own 5/4/3 cut-offs and «2» below", () => {
    const { bands, invalid } = customScale({ 5: 90, 4: 70, 3: 50 }, CUSTOM_FIVE_POINT, "2");
    expect(invalid).toEqual([]);
    expect(bands.map((b) => b.letter)).toEqual(["5", "4", "3", "2"]);
    expect(calculateGrade({ total: 20, wrong: 3, bands }).letter).toBe("4");
    expect(calculateGrade({ total: 20, wrong: 11, bands }).letter).toBe("2");
    expect(customScale({ 5: 70, 4: 70 }, CUSTOM_FIVE_POINT, "2").invalid).toEqual(["4", "3"]);
  });
});

describe("school scales of Russia", () => {
  it.each([
    [90, "5", "5"],
    [89.99, "5", "4"],
    [85, "5", "4"],
    [84.99, "4", "4"],
    [70, "4", "4"],
    [69.99, "3", "3"],
    [50, "3", "3"],
    [49.99, "2", "2"],
  ])("%s%%: «%s» on 85/70/50, «%s» on 90/70/50", (percent, lax, strict) => {
    expect(gradeFromPercent(percent, GRADE_SCALES["five-point"])).toBe(lax);
    expect(gradeFromPercent(percent, GRADE_SCALES["five-point-90"])).toBe(strict);
  });
});

describe("nextMark and wholePercentMark", () => {
  const five = GRADE_SCALES["five-point"];
  const kz = GRADE_SCALES["kz-sor-soch"];

  it("13 of 20 is one point short of «4» on 85/70/50 and four short of «5» on СОР/СОЧ", () => {
    expect(nextMark({ total: 20, wrong: 7, bands: five })).toEqual({
      letter: "4",
      minPercent: 70,
      needed: 14,
      missing: 1,
    });
    expect(nextMark({ total: 20, wrong: 7, bands: kz })).toMatchObject({
      letter: "5",
      needed: 17,
      missing: 4,
    });
  });

  it("counts half points with step 0.5 and from a fractional score", () => {
    expect(nextMark({ total: 15, wrong: 5, bands: five, step: 0.5 })).toMatchObject({
      needed: 10.5,
      missing: 0.5,
    });
    expect(nextMark({ total: 20, wrong: 7.5, bands: five })).toMatchObject({
      needed: 14,
      missing: 1.5,
    });
  });

  it("is null at the top mark, for a mark out of reach and for invalid input", () => {
    expect(nextMark({ total: 20, wrong: 0, bands: five })).toBeNull();
    expect(nextMark({ total: 20, wrong: 0, curve: -20, bands: five })).toBeNull();
    expect(nextMark({ total: 0, wrong: 0, bands: five })).toBeNull();
  });

  it("reaching `needed` really gives the next mark, and one point less does not", () => {
    for (let total = 1; total <= 60; total++) {
      for (let wrong = 0; wrong <= total; wrong++) {
        const n = nextMark({ total, wrong, bands: kz });
        if (!n) continue;
        const pct = (correct: number) =>
          calculateGrade({ total, wrong: total - correct, bands: kz }).percent;
        expect(pct(n.needed)).toBeGreaterThanOrEqual(n.minPercent);
        expect(pct(n.needed - 1)).toBeLessThan(n.minPercent);
      }
    }
  });

  it("11 of 13 is 84.62%: «4», and «5» when the gradebook rounds to whole percents", () => {
    expect(calculateGrade({ total: 13, wrong: 2, bands: five }).letter).toBe("4");
    expect(wholePercentMark({ total: 13, wrong: 2, bands: five })).toBe("5");
    expect(wholePercentMark({ total: 13, wrong: 2, bands: five, decimals: 0 })).toBeNull();
    expect(wholePercentMark({ total: 20, wrong: 7, bands: five })).toBeNull();
    expect(wholePercentMark({ total: 0, wrong: 0 })).toBeNull();
  });
});

describe("Kazakhstan exam scale (order No. 125, appendix 4)", () => {
  // Official minimums for «3», «4», «5»; the 85/65/40 scale must give the same points.
  it.each([
    [30, 12, 20, 26],
    [40, 16, 26, 34],
    [50, 20, 33, 43],
    [60, 24, 39, 51],
  ])("maximum %i", (total, three, four, five) => {
    const t = gradeThresholds({ total, bands: GRADE_SCALES["kz-sor-soch"] });
    const min = (letter: string) => t.find((r) => r.letter === letter)?.minCorrect;
    expect([min("3"), min("4"), min("5")]).toEqual([three, four, five]);
  });
});

describe("quarterMark", () => {
  it("grades 5–11: 25% formative, 25% СОР, 50% СОЧ, СОР pooled by points", () => {
    const r = quarterMark({
      scheme: "5-11",
      formative: [9, 8, 10, 9],
      works: [
        { score: 13, max: 20 },
        { score: 15, max: 20 },
      ],
      final: { score: 20, max: 25 },
    });
    expect(r).toEqual({
      missing: [],
      formativePercent: 90,
      worksPercent: 70,
      finalPercent: 80,
      contribution: { formative: 22.5, works: 17.5, final: 40 },
      percent: 80,
      letter: "4",
      roundedLetter: null,
    });
  });

  it("pools works of different size instead of averaging their percentages", () => {
    const r = quarterMark({
      scheme: "5-11",
      formative: [9],
      works: [
        { score: 8, max: 10 },
        { score: 12, max: 15 },
        { score: 15, max: 20 },
      ],
      final: { score: 20, max: 25 },
    });
    expect(r.worksPercent).toBe(77.78); // 35 of 45, not (80 + 80 + 75) / 3
    expect(r.percent).toBe(81.94);
  });

  it("grades 2–4: Q = F/2 + P/2, no СОЧ needed", () => {
    const r = quarterMark({
      scheme: "2-4",
      formative: [8, 9],
      works: [
        { score: 12, max: 14 },
        { score: 11, max: 14 },
      ],
      final: { score: 0, max: 20 },
    });
    expect(r.missing).toEqual([]);
    expect(r.formativePercent).toBe(85);
    expect(r.worksPercent).toBe(82.14);
    expect(r.percent).toBe(83.57);
    expect(r.letter).toBe("4");
    expect(r.finalPercent).toBeNull();
    expect(r.contribution.final).toBeNull();
  });

  it("gives no mark while a part is missing or impossible", () => {
    const base = { scheme: "5-11" as const, formative: [9], works: [{ score: 8, max: 10 }] };
    expect(quarterMark(base)).toMatchObject({ missing: ["final"], percent: null, letter: null });
    expect(
      quarterMark({ ...base, formative: [], works: [], final: { score: 1, max: 0 } }).missing,
    ).toEqual(["formative", "works", "final"]);
    expect(quarterMark({ ...base, formative: [11] }).missing).toContain("formative");
    expect(quarterMark({ ...base, formative: [0] }).missing).toContain("formative");
    expect(quarterMark({ ...base, works: [{ score: 11, max: 10 }] }).missing).toContain("works");
    expect(quarterMark({ ...base, final: { score: -1, max: 10 } }).missing).toContain("final");
  });

  it("band edges belong to the higher mark; near misses say what rounding would do", () => {
    const at = (score: number) =>
      quarterMark({ scheme: "2-4", formative: [10], works: [{ score, max: 1000 }] });
    expect(at(700)).toMatchObject({ percent: 85, letter: "5", roundedLetter: null });
    expect(at(695)).toMatchObject({ percent: 84.75, letter: "4", roundedLetter: "5" });
    expect(at(690)).toMatchObject({ percent: 84.5, letter: "4", roundedLetter: "5" });
    expect(at(689)).toMatchObject({ percent: 84.45, letter: "4", roundedLetter: null });
  });
});

describe("requiredFinal", () => {
  const base = {
    formative: [9, 8, 10, 9],
    works: [
      { score: 13, max: 20 },
      { score: 15, max: 20 },
    ],
  };

  it("says how many СОЧ points each mark needs", () => {
    expect(requiredFinal({ ...base, finalMax: 25 })).toEqual([
      { letter: "5", minPercent: 85, minScore: 23 },
      { letter: "4", minPercent: 65, minScore: 13 },
      { letter: "3", minPercent: 40, minScore: 0 },
    ]);
  });

  it("marks an unreachable mark as null", () => {
    const r = requiredFinal({ formative: [3], works: [{ score: 2, max: 20 }], finalMax: 30 });
    // 7.5 + 2.5 = 10 points before the СОЧ, 60 with a perfect one: only «3» is left.
    expect(r.map((x) => x.minScore)).toEqual([null, null, 18]);
  });

  it("agrees with quarterMark one point above and below", () => {
    for (const finalMax of [20, 25, 30, 40]) {
      for (const r of requiredFinal({ ...base, finalMax })) {
        if (r.minScore === null) continue;
        const pct = (score: number) =>
          quarterMark({ ...base, scheme: "5-11", final: { score, max: finalMax } }).percent ?? 0;
        expect(pct(r.minScore)).toBeGreaterThanOrEqual(r.minPercent);
        if (r.minScore > 0) expect(pct(r.minScore - 1)).toBeLessThan(r.minPercent);
      }
    }
  });

  it("is empty without the other parts or a usable maximum", () => {
    expect(requiredFinal({ formative: [], works: base.works, finalMax: 25 })).toEqual([]);
    for (const finalMax of [0, 0.5, Number.NaN, 1001]) {
      expect(requiredFinal({ ...base, finalMax })).toEqual([]);
    }
  });
});

describe("parseMarks and parseWorks", () => {
  it.each([
    ["9 8 10", [9, 8, 10]],
    ["9, 8, 10", [9, 8, 10]],
    ["9,8,10", [9, 8, 10]],
    ["9; 8;10", [9, 8, 10]],
    ["8,5", [8.5]],
    ["8.5", [8.5]],
    ["8,5 9", [8.5, 9]],
    ["", []],
  ])("marks %j", (text, marks) => {
    expect(parseMarks(text)).toEqual({ marks, invalid: [] });
  });

  it("reports marks outside 1…10 and junk", () => {
    expect(parseMarks("9 0 11 abc 8")).toEqual({ marks: [9, 8], invalid: ["0", "11", "abc"] });
  });

  it.each([
    ["13/20", "13/20"],
    ["13/20, 15/20", "13/20 15/20"],
    ["13 из 20; 15 из 20", "13/20 15/20"],
    ["12,5/15 8/10", "12.5/15 8/10"],
    ["13 / 20,15 / 20", "13/20 15/20"],
  ])("works %j", (text, want) => {
    const r = parseWorks(text);
    expect(r.works.map((w) => `${w.score}/${w.max}`).join(" ")).toBe(want);
    expect(r.invalid).toEqual([]);
  });

  it("reports a score above the maximum and leftovers", () => {
    expect(parseWorks("21/20, 15")).toEqual({
      works: [],
      invalid: ["21/20", "15"],
      over: ["21/20"],
      zero: [],
    });
    expect(parseWorks("13/20, 5/0")).toEqual({
      works: [{ score: 13, max: 20 }],
      invalid: ["5/0"],
      over: [],
      zero: ["5/0"],
    });
  });
});

describe("annualMark (order No. 125, point 30)", () => {
  it("is the mean of four quarter marks rounded to the nearest whole, half up", () => {
    expect(annualMark([4, 4, 5, 5])).toEqual({
      marks: [4, 4, 5, 5],
      remaining: 0,
      mean: 4.5,
      mark: 5,
      half: true,
      needs: [],
    });
    expect(annualMark([4, 4, 4, 5])).toMatchObject({ mean: 4.25, mark: 4, half: false });
    expect(annualMark([4, 5, 5, 5])).toMatchObject({ mean: 4.75, mark: 5 });
    expect(annualMark([3, 3, 4, 4])).toMatchObject({ mean: 3.5, mark: 4, half: true });
    expect(annualMark([2, 2, 3, 3])).toMatchObject({ mean: 2.5, mark: 3 });
    expect(annualMark([2, 2, 2, 3])).toMatchObject({ mean: 2.25, mark: 2 });
  });

  it("agrees with exact rounding for every set of four marks", () => {
    for (let a = 2; a <= 5; a++)
      for (let b = 2; b <= 5; b++)
        for (let c = 2; c <= 5; c++)
          for (let d = 2; d <= 5; d++) {
            const sum = a + b + c + d;
            // sum / 4 ≥ mark − 0.5 ⇔ sum ≥ 4 × mark − 2, all in whole numbers.
            const expected = [5, 4, 3].find((m) => sum >= 4 * m - 2) ?? 2;
            expect(annualMark([a, b, c, d]).mark).toBe(expected);
          }
  });

  it("says what the quarters still to come need for each mark", () => {
    const r = annualMark([4, 5, null, null]);
    expect(r).toMatchObject({ marks: [4, 5], remaining: 2, mean: 4.5, mark: null });
    expect(r.needs).toEqual([
      { mark: 5, minSum: 9, example: [5, 4], any: false },
      { mark: 4, minSum: 5, example: [3, 2], any: false },
      { mark: 3, minSum: 4, example: [2, 2], any: true },
    ]);
  });

  it("checks every need against the mark it promises, one point above and below", () => {
    const knowns: number[][] = [[], [2], [5], [3, 4], [2, 2, 2], [5, 5, 5], [4, 3, 5]];
    for (const known of knowns) {
      const r = annualMark(known);
      for (const need of r.needs) {
        if (need.minSum === null) {
          const best = annualMark([...known, ...Array(r.remaining).fill(5)]).mark ?? 0;
          expect(best).toBeLessThan(need.mark);
          continue;
        }
        expect(need.example.reduce((a, b) => a + b, 0)).toBe(need.minSum);
        expect(annualMark([...known, ...need.example]).mark).toBeGreaterThanOrEqual(need.mark);
        if (!need.any) {
          // One point less in total never reaches the mark, whichever quarter loses it.
          const less = [...need.example];
          const i = less.findIndex((m) => m > 2);
          less[i] = (less[i] ?? 3) - 1;
          expect(annualMark([...known, ...less]).mark).toBeLessThan(need.mark);
        }
      }
    }
  });

  it("marks what is out of reach as null: after 2, 2, 2 only a «3» is left", () => {
    expect(annualMark([2, 2, 2]).needs).toEqual([
      { mark: 5, minSum: null, example: [], any: false },
      { mark: 4, minSum: null, example: [], any: false },
      { mark: 3, minSum: 4, example: [4], any: false },
    ]);
  });

  it("with no marks yet, «5» for the year needs 18 points over four quarters", () => {
    const r = annualMark([]);
    expect(r).toMatchObject({ marks: [], remaining: 4, mean: null, mark: null, half: false });
    expect(r.needs[0]).toEqual({ mark: 5, minSum: 18, example: [5, 5, 4, 4], any: false });
  });

  it("skips empty and impossible quarters and reads at most four", () => {
    expect(annualMark([null, 5, undefined, 4]).marks).toEqual([5, 4]);
    expect(annualMark([1, 6, 4.5, Number.NaN, 5]).marks).toEqual([]);
    expect(annualMark([5, 5, 5, 5, 2]).mark).toBe(5);
  });
});

describe("annualBands and roundedMean", () => {
  it("lists the sums of four quarter marks for each annual mark", () => {
    expect(annualBands()).toEqual([
      { mark: 5, fromMean: 4.5, fromSum: 18, toSum: 20 },
      { mark: 4, fromMean: 3.5, fromSum: 14, toSum: 17 },
      { mark: 3, fromMean: 2.5, fromSum: 10, toSum: 13 },
      { mark: 2, fromMean: 2, fromSum: 8, toSum: 9 },
    ]);
  });

  it("rounds an exact half up and everything else to the nearest", () => {
    expect(roundedMean(18, 4)).toBe(5);
    expect(roundedMean(17, 4)).toBe(4);
    expect(roundedMean(13, 3)).toBe(4);
    expect(roundedMean(7, 2)).toBe(4);
  });
});
