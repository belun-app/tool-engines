import { describe, expect, it } from "vitest";
import {
  LEVEL_BONUS,
  calculateGpa,
  creditsToReach,
  cumulativeGpa,
  gpaToLetter,
  isAboveScale,
  letterScaleTable,
  letterToPoints,
  normalizeLetter,
  parseGrade,
  percentToLetter,
  requiredGpa,
  weightedPoints,
  weightedScaleTable,
} from "./gpa-calculator.js";

describe("letter helpers", () => {
  it("normalises case, spaces and unicode minus/dash", () => {
    expect(normalizeLetter(" b + ")).toBe("B+");
    expect(normalizeLetter("a−")).toBe("A-");
    expect(normalizeLetter("c–")).toBe("C-");
  });

  it("maps letters to the standard 4.0 points and A+ to 4.3 on the 4.3 scale", () => {
    expect(letterToPoints("A+")).toBe(4);
    expect(letterToPoints("A+", "4.3")).toBe(4.3);
    expect(letterToPoints("A-")).toBe(3.7);
    expect(letterToPoints("b+")).toBe(3.3);
    expect(letterToPoints("D-")).toBe(0.7);
    expect(letterToPoints("E")).toBe(0);
    expect(letterToPoints("Z")).toBeNull();
  });

  it("maps percentages to US letters at the floors", () => {
    expect(percentToLetter(100)).toBe("A+");
    expect(percentToLetter(93)).toBe("A");
    expect(percentToLetter(92.99)).toBe("A-");
    expect(percentToLetter(60)).toBe("D-");
    expect(percentToLetter(59.9)).toBe("F");
    expect(percentToLetter(-5)).toBe("F");
  });

  it("maps a GPA back to a letter", () => {
    expect(gpaToLetter(4)).toBe("A");
    expect(gpaToLetter(3.5)).toBe("A-");
    expect(gpaToLetter(3.49)).toBe("B+");
    expect(gpaToLetter(0.49)).toBe("F");
    expect(gpaToLetter(-1)).toBe("F");
  });
});

describe("parseGrade", () => {
  it("accepts letters, grade points and percentages", () => {
    expect(parseGrade("B-")).toEqual({ points: 2.7, letter: "B-" });
    expect(parseGrade("3.2")).toEqual({ points: 3.2, letter: "B+" });
    expect(parseGrade("3,5")).toEqual({ points: 3.5, letter: "A-" });
    expect(parseGrade("92%")).toEqual({ points: 3.7, letter: "A-" });
    // above 4.0 can only be a percentage
    expect(parseGrade("85")).toEqual({ points: 3, letter: "B" });
  });

  it("treats 4.2 as a grade point on the 4.3 scale and refuses it on 4.0", () => {
    expect(parseGrade("4.2", "4.3")).toEqual({ points: 4.2, letter: "A" });
    // Must be refused, not read as 4.2 % (an F).
    expect(parseGrade("4.2", "4.0")).toBeNull();
    expect(parseGrade("4.2%", "4.0")?.letter).toBe("F");
  });

  it("rejects empty, negative, >100 and garbage", () => {
    for (const v of ["", "  ", "-1", "101", "abc", "150%"]) {
      expect(parseGrade(v)).toBeNull();
    }
  });
});

describe("calculateGpa", () => {
  it("weights grade points by credits (hand-calculated)", () => {
    // A (4 x 3) + B (3 x 4) + C+ (2.3 x 2) = 12 + 12 + 4.6 = 28.6 over 9 credits = 3.1778
    const r = calculateGpa([
      { name: "Math", grade: "A", credits: 3 },
      { name: "Bio", grade: "B", credits: "4" },
      { name: "Art", grade: "C+", credits: 2 },
    ]);
    expect(r.valid).toBe(true);
    expect(r.totalCredits).toBe(9);
    expect(r.totalQualityPoints).toBeCloseTo(28.6, 10);
    expect(r.gpa).toBeCloseTo(28.6 / 9, 10);
    expect(r.unweightedGpa).toBeCloseTo(28.6 / 9, 10);
    expect(r.weighted).toBe(false);
  });

  it("adds 0.5 for honors and 1.0 for AP in the weighted GPA only", () => {
    // weighted: (4+1)*3 + (3+0.5)*3 = 15 + 10.5 = 25.5 / 6 = 4.25 ; unweighted: (12 + 9) / 6 = 3.5
    const r = calculateGpa([
      { name: "AP Calc", grade: "A", credits: 3, level: "ap" },
      { name: "Hon Eng", grade: "B", credits: 3, level: "honors" },
    ]);
    expect(r.weighted).toBe(true);
    expect(r.gpa).toBeCloseTo(4.25, 10);
    expect(r.unweightedGpa).toBeCloseTo(3.5, 10);
    expect(r.courses[0].points).toBe(5);
    expect(r.courses[0].basePoints).toBe(4);
  });

  it("accepts decimal-comma credits", () => {
    expect(calculateGpa([{ name: "x", grade: "B", credits: "1,5" }]).totalCredits).toBe(1.5);
  });

  it("skips invalid rows and keeps them marked invalid", () => {
    const r = calculateGpa([
      { name: "ok", grade: "A", credits: 3 },
      { name: "bad grade", grade: "?", credits: 3 },
      { name: "no credits", grade: "B", credits: "" },
      { name: "neg credits", grade: "B", credits: -2 },
    ]);
    expect(r.totalCredits).toBe(3);
    expect(r.gpa).toBe(4);
    expect(r.courses.map((c) => c.valid)).toEqual([true, false, false, false]);
    expect(r.courses[1].credits).toBe(3);
    expect(r.courses[3].credits).toBe(0);
  });

  it("returns the invalid result when nothing counts", () => {
    expect(calculateGpa([])).toMatchObject({ valid: false, gpa: 0, totalCredits: 0 });
    expect(calculateGpa([{ name: "", grade: "", credits: "" }]).valid).toBe(false);
  });

  it("uses 4.3 for A+ on the 4.3 scale", () => {
    expect(calculateGpa([{ name: "x", grade: "A+", credits: 1 }], "4.3").gpa).toBe(4.3);
  });
});

describe("cumulativeGpa", () => {
  it("blends prior and term GPA by credits", () => {
    // (3.2 * 60 + 3.8 * 15) / 75 = (192 + 57) / 75 = 3.32
    const r = cumulativeGpa(3.2, 60, 3.8, 15);
    expect(r.gpa).toBeCloseTo(3.32, 10);
    expect(r.credits).toBe(75);
    expect(r.valid).toBe(true);
  });

  it("falls back to whichever half is valid", () => {
    expect(cumulativeGpa(Number.NaN, 0, 3.5, 12)).toMatchObject({
      gpa: 3.5,
      credits: 12,
      valid: true,
    });
    expect(cumulativeGpa(3.1, 30, 4, 0)).toMatchObject({ gpa: 3.1, credits: 30, valid: true });
    expect(cumulativeGpa(0, 0, 0, 0)).toMatchObject({ gpa: 0, credits: 0, valid: false });
  });
});

describe("grade scales, excluded rows and credits", () => {
  it("does not read 4.5, 5 or 10 as a percentage (a silent F)", () => {
    expect(parseGrade("5")).toBeNull();
    expect(parseGrade("4.5")).toBeNull();
    expect(parseGrade("10")).toBeNull();
    expect(parseGrade("4.2", "4.3")).toEqual({ points: 4.2, letter: "A" });
    expect(parseGrade("59")?.letter).toBe("F"); // a real percentage
    expect(parseGrade("3abc")).toBeNull();
  });

  it("converts Russian marks 5/4/3/2 to 4.0/3.0/2.0/0 in the ru5 system", () => {
    expect(parseGrade("5", "4.0", "ru5")).toMatchObject({ points: 4, ruMark: 5 });
    expect(parseGrade("4", "4.0", "ru5")).toMatchObject({ points: 3, ruMark: 4 });
    expect(parseGrade("3", "4.0", "ru5")).toMatchObject({ points: 2, ruMark: 3 });
    expect(parseGrade("2", "4.0", "ru5")).toMatchObject({ points: 0, ruMark: 2 });
    expect(parseGrade("отл.", "4.0", "ru5")).toMatchObject({ ruMark: 5 });
    expect(parseGrade("Хорошо", "4.0", "ru5")).toMatchObject({ ruMark: 4 });
    // Letters, decimals and percentages keep working.
    expect(parseGrade("A-", "4.0", "ru5")?.points).toBe(3.7);
    expect(parseGrade("3.7", "4.0", "ru5")?.points).toBe(3.7);
    expect(parseGrade("92", "4.0", "ru5")?.letter).toBe("A-");
  });

  it("ru5: marks without credits weigh the same, and the 5-point average is reported", () => {
    const r = calculateGpa(
      [
        { name: "Матанализ", grade: "5", credits: "" },
        { name: "Физика", grade: "4", credits: "" },
        { name: "История", grade: "5", credits: "" },
      ],
      "4.0",
      { system: "ru5" },
    );
    expect(r.valid).toBe(true);
    expect(r.gpa).toBeCloseTo(11 / 3, 10);
    expect(r.fivePointAverage).toBeCloseTo(14 / 3, 10);
    expect(r.totalCredits).toBe(3);
  });

  it("excludes pass/fail, withdrawals, «зачёт» and 0-credit rows without an error", () => {
    const r = calculateGpa(
      [
        { name: "a", grade: "A", credits: 3 },
        { name: "p", grade: "P", credits: 3 },
        { name: "z", grade: "A", credits: 0 },
        { name: "w", grade: "w", credits: 2 },
        { name: "зач", grade: "зачёт", credits: 2 },
      ],
      "4.0",
      { system: "ru5" },
    );
    expect(r.gpa).toBe(4);
    expect(r.totalCredits).toBe(3);
    expect(r.courses.slice(1).map((c) => [c.valid, c.excluded])).toEqual([
      [true, true],
      [true, true],
      [true, true],
      [true, true],
    ]);
  });

  it("adds fractional credits without float noise", () => {
    const r = calculateGpa([
      { name: "a", grade: "A", credits: "0.1" },
      { name: "b", grade: "A", credits: "0.2" },
    ]);
    expect(r.totalCredits).toBe(0.3);
  });

  it("builds the letter / percent / points table from the engine's own scale", () => {
    const t = letterScaleTable();
    expect(t[0]).toEqual({ letter: "A+", minPercent: 97, points: 4 });
    expect(t.find((r) => r.letter === "B")).toEqual({ letter: "B", minPercent: 83, points: 3 });
    expect(t[t.length - 1]).toEqual({ letter: "F", minPercent: 0, points: 0 });
  });
});

describe("weighting rules (rewrite 2026-11-24)", () => {
  it("gives no honors/AP bonus to an F, but does to a D", () => {
    expect(weightedPoints(0, "ap")).toBe(0);
    expect(weightedPoints(0, "honors")).toBe(0);
    expect(weightedPoints(1, "ap")).toBe(2);
    expect(weightedPoints(3, "honors")).toBe(3.5);
    const r = calculateGpa([
      { name: "AP Chem", grade: "F", credits: 1, level: "ap" },
      { name: "AP Calc", grade: "A", credits: 1, level: "ap" },
    ]);
    // (0 + 5) / 2, not (1 + 5) / 2
    expect(r.gpa).toBe(2.5);
    expect(r.courses[0].points).toBe(0);
    expect(r.unweightedGpa).toBe(2);
  });

  it("builds the letter x level table: a B is 3.0 / 3.5 / 4.0", () => {
    const t = weightedScaleTable();
    expect(t.find((r) => r.letter === "B")).toEqual({
      letter: "B",
      regular: 3,
      honors: 3.5,
      ap: 4,
    });
    expect(t[0]).toEqual({ letter: "A+", regular: 4, honors: 4.5, ap: 5 });
    expect(t.at(-1)).toEqual({ letter: "F", regular: 0, honors: 0, ap: 0 });
    expect(weightedScaleTable("4.3")[0].ap).toBeCloseTo(5.3, 10);
    expect(LEVEL_BONUS).toEqual({ regular: 0, honors: 0.5, ap: 1 });
  });
});

describe("retakes (grade replacement)", () => {
  it("collects the replaced attempts' credits and weighted quality points", () => {
    const r = calculateGpa([
      { name: "Chem", grade: "B", credits: 4, replaces: "D" },
      { name: "AP Bio", grade: "A", credits: 3, level: "ap", replaces: "C" },
      { name: "Art", grade: "A", credits: 2 },
    ]);
    expect(r.replaced).toEqual({ credits: 7, qualityPoints: 4 * 1 + 3 * 3 });
    expect(r.courses[0].replacedPoints).toBe(1);
    expect(r.courses[1].replacedPoints).toBe(3);
    expect(r.courses[2].replacedPoints).toBeNull();
    // the term GPA itself is untouched by retakes
    expect(r.gpa).toBeCloseTo((12 + 15 + 8) / 9, 10);
  });

  it("ignores old W/P attempts and flags an unreadable old grade", () => {
    const r = calculateGpa([
      { name: "a", grade: "B", credits: 3, replaces: "W" },
      { name: "b", grade: "B", credits: 3, replaces: "??" },
      { name: "c", grade: "B", credits: 3, replaces: "  " },
    ]);
    expect(r.replaced).toEqual({ credits: 0, qualityPoints: 0 });
    expect(r.courses.map((c) => c.replacesInvalid)).toEqual([false, true, false]);
    expect(r.courses[1].valid).toBe(true);
  });

  it("takes the old attempt out of the prior record (hand-calculated)", () => {
    // Prior 2.8 x 30 = 84 QP. A D (1.0) in a 4-credit class is replaced by a B (3.0).
    // Kept: 84 - 4 = 80 QP over 26 credits; + 12 QP over 4 = 92 / 30 = 3.0667
    const c = cumulativeGpa(2.8, 30, 3, 4, { credits: 4, qualityPoints: 4 });
    expect(c.replaced).toBe("applied");
    expect(c.credits).toBe(30);
    expect(c.gpa).toBeCloseTo(92 / 30, 10);
    // without the retake: (84 + 12) / 34
    expect(cumulativeGpa(2.8, 30, 3, 4).gpa).toBeCloseTo(96 / 34, 10);
    expect(cumulativeGpa(2.8, 30, 3, 4).replaced).toBe("none");
  });

  it("ignores retakes that do not fit the prior record, or with no prior record", () => {
    expect(cumulativeGpa(3, 3, 4, 4, { credits: 4, qualityPoints: 4 }).replaced).toBe("ignored");
    expect(cumulativeGpa(3, 3, 4, 4, { credits: 4, qualityPoints: 4 }).credits).toBe(7);
    // more quality points than the record holds (old A in a 1.0 record)
    expect(cumulativeGpa(1, 4, 4, 4, { credits: 4, qualityPoints: 16 }).replaced).toBe("ignored");
    const noPrior = cumulativeGpa(Number.NaN, 0, 3, 4, { credits: 4, qualityPoints: 4 });
    expect(noPrior).toEqual({ gpa: 3, credits: 4, valid: true, replaced: "ignored" });
    // replacing the whole record leaves only the new attempts
    const whole = cumulativeGpa(1, 4, 4, 4, { credits: 4, qualityPoints: 4 });
    expect(whole).toEqual({ gpa: 4, credits: 4, valid: true, replaced: "applied" });
  });
});

describe("target GPA planner", () => {
  it("finds the average needed over the next credits (hand-calculated)", () => {
    // 3.2 x 60 = 192; 3.4 x 75 = 255; need 63 QP over 15 = 4.2 -> out of reach
    const a = requiredGpa(3.2, 60, 3.4, 15);
    expect(a?.required).toBeCloseTo(4.2, 10);
    expect(a?.status).toBe("out-of-reach");
    expect(a?.best).toBeCloseTo((192 + 60) / 75, 10);
    // over 30 credits: 3.4 x 90 = 306 - 192 = 114 / 30 = 3.8
    const b = requiredGpa(3.2, 60, 3.4, 30);
    expect(b?.required).toBeCloseTo(3.8, 10);
    expect(b?.status).toBe("reachable");
  });

  it("reports safe targets, exact maxima and bad input", () => {
    const safe = requiredGpa(3.9, 100, 3, 10);
    expect(safe?.status).toBe("safe");
    expect(safe?.worst).toBeCloseTo(390 / 110, 10);
    // needing exactly 4.0 is reachable
    expect(requiredGpa(3, 10, 3.5, 10)?.status).toBe("reachable");
    expect(requiredGpa(3, 10, 3.5, 10)?.required).toBeCloseTo(4, 10);
    // no history: the target itself is needed
    expect(requiredGpa(0, 0, 3.5, 15)?.required).toBeCloseTo(3.5, 10);
    expect(requiredGpa(3, 10, 4.2, 10)).toBeNull(); // above a 4.0 max
    expect(requiredGpa(3, 10, 4.2, 10, 4.3)?.status).toBe("out-of-reach");
    expect(requiredGpa(3, 10, 3.5, 0)).toBeNull();
    expect(requiredGpa(Number.NaN, 10, 3.5, 10)).toBeNull();
    expect(requiredGpa(3, 10, 0, 10)).toBeNull();
  });

  it("counts whole credits of straight As to a target", () => {
    // 3.0 over 60 to 3.5 at 4.0: 60 x 0.5 / 0.5 = 60
    expect(creditsToReach(3, 60, 3.5)).toBe(60);
    // 2.5 over 30 to 3.0: 30 x 0.5 / 1 = 15
    expect(creditsToReach(2.5, 30, 3)).toBe(15);
    // 3.3 over 45 to 3.5: 45 x 0.2 / 0.5 = 18 (not 18.000000001 -> 19)
    expect(creditsToReach(3.3, 45, 3.5)).toBe(18);
    // fractional result rounds up: 3.0 over 10 to 3.3 = 10 x 0.3 / 0.7 = 4.29 -> 5
    expect(creditsToReach(3, 10, 3.3)).toBe(5);
    expect(creditsToReach(3.6, 30, 3.5)).toBe(0);
    expect(creditsToReach(3, 30, 4)).toBeNull();
    expect(creditsToReach(3, 30, 3.5, 3.4)).toBeNull();
    // weighted (AP As are 5.0): 30 x 1.2 / 0.8 = 45
    expect(creditsToReach(3, 30, 4.2, 5)).toBe(45);
  });
});

describe("refused grades and the 5-point record", () => {
  it("names the numbers just above the scale, and nothing else", () => {
    for (const raw of ["4.5", "4,5", " 5 ", "8", "10"]) {
      expect(isAboveScale(raw), raw).toBe(true);
      expect(parseGrade(raw), raw).toBeNull();
    }
    for (const raw of ["", "4", "3.7", "4.5%", "92", "A", "5abc", "-5", "11", "101"])
      expect(isAboveScale(raw), raw).toBe(false);
    expect(isAboveScale("4.2")).toBe(true);
    expect(isAboveScale("4.2", "4.3")).toBe(false);
    // In the 5-point system 5 is a mark, 4.5 and 8 are still refused.
    expect(isAboveScale("5", "4.0", "ru5")).toBe(false);
    expect(isAboveScale("4,5", "4.0", "ru5")).toBe(true);
    expect(isAboveScale("8", "4.0", "ru5")).toBe(true);
  });

  it("keeps the credits behind the 5-point average and the marks a retake replaces", () => {
    const r = calculateGpa(
      [
        { name: "", grade: "5", credits: 6 },
        { name: "", grade: "4", credits: 4, replaces: "2" },
        { name: "", grade: "зачёт", credits: 2 },
        { name: "", grade: "A", credits: 3, replaces: "3" },
      ],
      "4.0",
      { system: "ru5" },
    );
    expect(r.totalCredits).toBe(13);
    expect(r.fivePointCredits).toBe(10); // the A is not a 5-point mark
    expect(r.fivePointAverage).toBeCloseTo(4.6, 10);
    expect(r.replacedMarks).toEqual({ credits: 4, qualityPoints: 8 });
    expect(r.replaced).toEqual({ credits: 7, qualityPoints: 6 });
    // 4.2 over 60 credits, the 2 leaves, 46 mark-credits join: (252 - 8 + 46) / 66
    const cum = cumulativeGpa(4.2, 60, r.fivePointAverage ?? 0, r.fivePointCredits, {
      ...r.replacedMarks,
    });
    expect(cum).toMatchObject({ credits: 66, replaced: "applied" });
    expect(cum.gpa).toBeCloseTo(290 / 66, 10);
    expect(calculateGpa([{ name: "", grade: "A", credits: 3 }]).fivePointCredits).toBe(0);
  });

  it("plans a 5-point target between 2 and 5", () => {
    // (4.5 x 90 - 4.2 x 60) / 30 = 5.1: above 5
    expect(requiredGpa(4.2, 60, 4.5, 30, 5, 2)?.status).toBe("out-of-reach");
    const plan = requiredGpa(4.2, 60, 4.5, 60, 5, 2);
    expect(plan?.required).toBeCloseTo(4.8, 10);
    expect(plan?.status).toBe("reachable");
    expect(plan?.best).toBeCloseTo(4.6, 10);
    expect(plan?.worst).toBeCloseTo(3.1, 10); // all 2s, not all 0s
    // Needing a 2 average is safe on this scale, though it is not 0.
    expect(requiredGpa(4, 10, 3, 10, 5, 2)?.status).toBe("safe");
    expect(requiredGpa(4, 10, 3, 10, 5)?.status).toBe("reachable");
    expect(creditsToReach(4.2, 60, 4.5, 5)).toBe(36);
  });
});
