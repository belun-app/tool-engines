/**
 * Grade point average from course grades and credit hours on the 4.0 or 4.3 scale, with
 * honors and AP/IB weighting, cumulative GPA and US letter-grade conversions.
 */

/** 4.0 treats A and A+ alike; 4.3 gives A+ its own extra third of a point. */
export type GpaScale = "4.0" | "4.3";

/**
 * How whole numbers in the grade box are read.
 * `us`: letters, 4.0-scale points (3.7) or percentages (92, 92%).
 * `ru5`: also Russian / CIS marks 5, 4, 3, 2 (and «отлично»… «неуд»), which
 * convert to 4.0, 3.0, 2.0 and 0 — the usual conversion of a Russian diploma
 * or school certificate. Letters, decimals and percentages still work.
 */
export type GradeSystem = "us" | "ru5";

/** Russian / CIS mark → 4.0-scale grade points. */
export const RU5_TO_GPA: ReadonlyArray<{ mark: number; points: number }> = [
  { mark: 5, points: 4 },
  { mark: 4, points: 3 },
  { mark: 3, points: 2 },
  { mark: 2, points: 0 },
  { mark: 1, points: 0 },
];

const RU5_WORDS: Record<string, number> = {
  ОТЛ: 5,
  ОТЛИЧНО: 5,
  ХОР: 4,
  ХОРОШО: 4,
  УД: 3,
  УДОВЛ: 3,
  УДОВЛЕТВОРИТЕЛЬНО: 3,
  НЕУД: 2,
  НЕУДОВЛЕТВОРИТЕЛЬНО: 2,
};

/**
 * Grades that do not count toward a GPA: pass/fail, withdrawals, incompletes,
 * not-for-credit attendance (AU), and the Russian pass/fail grades.
 */
const EXCLUDED_GRADES = new Set([
  "P",
  "NP",
  "S",
  "U",
  "W",
  "WP",
  "I",
  "IP",
  "CR",
  "NC",
  "AU",
  "ЗАЧ",
  "ЗАЧЁТ",
  "ЗАЧЕТ",
  "ЗАЧТЕНО",
  "НЕЗАЧЁТ",
  "НЕЗАЧЕТ",
  "НЕЗАЧТЕНО",
]);

/** True for P, W, CR, «зачёт» and the like: listed, but not part of the GPA. */
export function isExcludedGrade(raw: string): boolean {
  return EXCLUDED_GRADES.has(normalizeLetter(raw).replace(/\.$/, ""));
}

/** Weighted-GPA course difficulty. Honors adds 0.5, AP/IB adds 1.0. */
export type CourseLevel = "regular" | "honors" | "ap";

export interface GpaCourseInput {
  name: string;
  /** Letter grade (A-, B+), a raw grade point (3.7), or a percentage (92%) */
  grade: string;
  credits: string | number;
  level?: CourseLevel;
  /**
   * Retake: the grade this course replaces in the earlier record (grade replacement).
   * Leave empty for a first attempt. Read like `grade`, at the same level and credits.
   */
  replaces?: string;
}

export interface GpaCourseResult {
  name: string;
  /** Normalised letter grade, or the raw input when it could not be matched */
  grade: string;
  credits: number;
  /** Grade points on the chosen scale, before any honors/AP bonus */
  basePoints: number;
  /** Grade points after the honors/AP bonus */
  points: number;
  qualityPoints: number;
  level: CourseLevel;
  valid: boolean;
  /** Pass/fail, withdrawal or 0 credits: shown, not counted, not an error. */
  excluded: boolean;
  /** The Russian mark (5–2) when the grade was entered as one, else null. */
  ruMark: number | null;
  /**
   * Retake: grade points (bonus included) of the replaced attempt, which leave the earlier
   * record. Null for a first attempt or an old grade that never counted (W, P).
   */
  replacedPoints: number | null;
  /** True when an old grade was typed but could not be read. */
  replacesInvalid: boolean;
}

export interface GpaResult {
  valid: boolean;
  /** Weighted for course level when any course is honors or AP */
  gpa: number;
  unweightedGpa: number;
  totalCredits: number;
  totalQualityPoints: number;
  /** True when at least one course is above regular level */
  weighted: boolean;
  /** Credit-weighted average of the courses entered as Russian marks, or null. */
  fivePointAverage: number | null;
  /** Credits behind `fivePointAverage` (1 per mark entered without credits). */
  fivePointCredits: number;
  /** Retakes: credits and quality points to take out of the earlier record. */
  replaced: { credits: number; qualityPoints: number };
  /** The same for a record kept on the 5-point scale: only marks replaced by marks count. */
  replacedMarks: { credits: number; qualityPoints: number };
  courses: GpaCourseResult[];
}

export interface GpaOptions {
  system?: GradeSystem;
}

export const LEVEL_BONUS: Readonly<Record<CourseLevel, number>> = {
  regular: 0,
  honors: 0.5,
  ap: 1,
};

/**
 * Grade points with the honors/AP bonus. A failing grade (0 points) earns no bonus:
 * the usual weighted scale is A 5, B 4, C 3, D 2, F 0 for AP and IB courses.
 */
export function weightedPoints(basePoints: number, level: CourseLevel = "regular"): number {
  return basePoints > 0 ? basePoints + LEVEL_BONUS[level] : 0;
}

const LETTER_POINTS: Record<string, number> = {
  "A+": 4,
  A: 4,
  "A-": 3.7,
  "B+": 3.3,
  B: 3,
  "B-": 2.7,
  "C+": 2.3,
  C: 2,
  "C-": 1.7,
  "D+": 1.3,
  D: 1,
  "D-": 0.7,
  F: 0,
  E: 0,
};

/** Percentage floors used by the standard US letter scale. */
const PERCENT_SCALE: Array<[number, string]> = [
  [97, "A+"],
  [93, "A"],
  [90, "A-"],
  [87, "B+"],
  [83, "B"],
  [80, "B-"],
  [77, "C+"],
  [73, "C"],
  [70, "C-"],
  [67, "D+"],
  [63, "D"],
  [60, "D-"],
  [0, "F"],
];

/** Grade-point floors, used to turn a finished GPA back into a letter. */
const GPA_LETTERS: Array<[number, string]> = [
  [3.85, "A"],
  [3.5, "A-"],
  [3.15, "B+"],
  [2.85, "B"],
  [2.5, "B-"],
  [2.15, "C+"],
  [1.85, "C"],
  [1.5, "C-"],
  [1.15, "D+"],
  [0.85, "D"],
  [0.5, "D-"],
  [0, "F"],
];

export function normalizeLetter(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, "").replace("−", "-").replace("–", "-");
}

/** Convert a percentage (0–100) to the matching US letter grade. */
export function percentToLetter(percent: number): string {
  for (const [floor, letter] of PERCENT_SCALE) {
    if (percent >= floor) return letter;
  }
  return "F";
}

/** Convert a final GPA to its closest letter equivalent. */
export function gpaToLetter(gpa: number): string {
  for (const [floor, letter] of GPA_LETTERS) {
    if (gpa >= floor) return letter;
  }
  return "F";
}

export function letterToPoints(letter: string, scale: GpaScale = "4.0"): number | null {
  const key = normalizeLetter(letter);
  const points = LETTER_POINTS[key];
  if (points === undefined) return null;
  if (key === "A+" && scale === "4.3") return 4.3;
  return points;
}

/**
 * The number of a numeric grade ("4.5", "4,5", "92%"), or null when it is not one.
 * The whole input must be a number: "3abc" is not 3.0.
 */
function numericGrade(trimmed: string): { value: number; isPercent: boolean } | null {
  const body = trimmed.replace("%", "").replace(",", ".").trim();
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(body)) return null;
  const value = Number(body);
  return Number.isFinite(value) ? { value, isPercent: trimmed.endsWith("%") } : null;
}

const scaleMax = (scale: GpaScale) => (scale === "4.3" ? 4.3 : 4);

/**
 * True for a number just above the scale (4.5, 5, 10): a weighted point, a Russian 5 or a
 * 10-point mark. `parseGrade` refuses it instead of reading 5 as 5 %, and the page tells
 * the user why. In the `ru5` system a 5 is a mark, so only 4.5, 6 and the like are above.
 */
export function isAboveScale(
  raw: string,
  scale: GpaScale = "4.0",
  system: GradeSystem = "us",
): boolean {
  const trimmed = raw.trim();
  if (system === "ru5" && /^[1-5]$/.test(trimmed)) return false;
  const n = numericGrade(trimmed);
  return n !== null && !n.isPercent && n.value > scaleMax(scale) && n.value <= 10;
}

/**
 * Accepts a letter grade (A-), a grade point (3.7), or a percentage (92 / 92%)
 * and returns both the grade points and the letter it maps to.
 */
export function parseGrade(
  raw: string,
  scale: GpaScale = "4.0",
  system: GradeSystem = "us",
): { points: number; letter: string; ruMark?: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const asLetter = letterToPoints(trimmed, scale);
  if (asLetter !== null) return { points: asLetter, letter: normalizeLetter(trimmed) };

  if (system === "ru5") {
    const word = RU5_WORDS[normalizeLetter(trimmed).replace(/\.$/, "")];
    const mark = word ?? (/^[1-5]$/.test(trimmed) ? Number(trimmed) : undefined);
    if (mark !== undefined) {
      const points = RU5_TO_GPA.find((m) => m.mark === mark)?.points ?? 0;
      return { points, letter: gpaToLetter(points), ruMark: mark };
    }
  }

  const numeric = numericGrade(trimmed);
  if (numeric === null || isAboveScale(trimmed, scale, system)) return null;
  const { value, isPercent } = numeric;

  // Anything else above the scale ceiling can only be a percentage.
  if (isPercent || value > scaleMax(scale)) {
    if (value > 100) return null;
    const letter = percentToLetter(value);
    const points = letterToPoints(letter, scale);
    return points === null ? null : { points, letter };
  }

  return { points: value, letter: gpaToLetter(value) };
}

export function calculateGpa(
  courses: GpaCourseInput[],
  scale: GpaScale = "4.0",
  options: GpaOptions = {},
): GpaResult {
  const system = options.system ?? "us";
  const results: GpaCourseResult[] = [];

  let totalCredits = 0;
  let weightedQualityPoints = 0;
  let unweightedQualityPoints = 0;
  let weighted = false;
  let markCredits = 0;
  let markSum = 0;
  let replacedCredits = 0;
  let replacedQualityPoints = 0;
  let replacedMarkCredits = 0;
  let replacedMarkSum = 0;

  for (const course of courses) {
    const level: CourseLevel = course.level ?? "regular";
    const rawCredits = typeof course.credits === "number" ? String(course.credits) : course.credits;
    // A Russian transcript often has no credits: every mark then weighs the same.
    const credits =
      system === "ru5" && String(rawCredits).trim() === ""
        ? 1
        : Number.parseFloat(String(rawCredits).replace(",", "."));
    const base = {
      name: course.name,
      basePoints: 0,
      points: 0,
      qualityPoints: 0,
      level,
      ruMark: null,
      replacedPoints: null,
      replacesInvalid: false,
    };

    // Pass/fail, withdrawals and 0-credit courses are listed but not counted.
    if (course.grade.trim() !== "" && (isExcludedGrade(course.grade) || credits === 0)) {
      results.push({
        ...base,
        grade: course.grade.trim(),
        credits: Number.isFinite(credits) && credits > 0 ? credits : 0,
        valid: true,
        excluded: true,
      });
      continue;
    }

    const parsed = parseGrade(course.grade, scale, system);
    const validCredits = Number.isFinite(credits) && credits > 0;

    if (!parsed || !validCredits) {
      results.push({
        ...base,
        grade: course.grade.trim(),
        credits: validCredits ? credits : 0,
        valid: false,
        excluded: false,
      });
      continue;
    }

    const points = weightedPoints(parsed.points, level);
    const qualityPoints = points * credits;

    // Retake: the old attempt leaves the earlier record. W, P and the like never counted.
    const oldRaw = course.replaces?.trim() ?? "";
    let replacedPoints: number | null = null;
    let replacesInvalid = false;
    if (oldRaw !== "" && !isExcludedGrade(oldRaw)) {
      const old = parseGrade(oldRaw, scale, system);
      if (old) {
        replacedPoints = weightedPoints(old.points, level);
        replacedCredits += credits;
        replacedQualityPoints += replacedPoints * credits;
        if (old.ruMark !== undefined && parsed.ruMark !== undefined) {
          replacedMarkCredits += credits;
          replacedMarkSum += old.ruMark * credits;
        }
      } else {
        replacesInvalid = true;
      }
    }

    if (level !== "regular") weighted = true;
    totalCredits += credits;
    weightedQualityPoints += qualityPoints;
    unweightedQualityPoints += parsed.points * credits;

    if (parsed.ruMark !== undefined) {
      markCredits += credits;
      markSum += parsed.ruMark * credits;
    }

    results.push({
      name: course.name,
      grade: parsed.letter,
      credits,
      basePoints: parsed.points,
      points,
      qualityPoints,
      level,
      valid: true,
      excluded: false,
      ruMark: parsed.ruMark ?? null,
      replacedPoints,
      replacesInvalid,
    });
  }

  // 0.1 + 0.2 credits is 0.3, not 0.30000000000000004.
  const tidy = (n: number) => Number(n.toFixed(10));
  const fivePointAverage = markCredits > 0 ? markSum / markCredits : null;
  const fivePointCredits = tidy(markCredits);
  const replaced = { credits: tidy(replacedCredits), qualityPoints: tidy(replacedQualityPoints) };
  const replacedMarks = {
    credits: tidy(replacedMarkCredits),
    qualityPoints: tidy(replacedMarkSum),
  };

  if (totalCredits === 0) {
    return {
      valid: false,
      gpa: 0,
      unweightedGpa: 0,
      totalCredits: 0,
      totalQualityPoints: 0,
      weighted: false,
      fivePointAverage,
      fivePointCredits,
      replaced,
      replacedMarks,
      courses: results,
    };
  }

  return {
    valid: true,
    gpa: weightedQualityPoints / totalCredits,
    unweightedGpa: unweightedQualityPoints / totalCredits,
    totalCredits: tidy(totalCredits),
    totalQualityPoints: weightedQualityPoints,
    weighted,
    fivePointAverage,
    fivePointCredits,
    replaced,
    replacedMarks,
    courses: results,
  };
}

export interface CumulativeResult {
  gpa: number;
  credits: number;
  valid: boolean;
  /**
   * Retakes taken out of the prior record: `applied` when they fit inside it; `ignored`
   * without a prior record and a term, or when the old attempts add up to more credits
   * or quality points than the prior record holds.
   */
  replaced: "none" | "applied" | "ignored";
}

/**
 * Combine a prior cumulative GPA with the current term. With `replaced` (retakes), the old
 * attempts' credits and quality points leave the prior record first (grade replacement).
 */
export function cumulativeGpa(
  priorGpa: number,
  priorCredits: number,
  termGpa: number,
  termCredits: number,
  replaced: { credits: number; qualityPoints: number } = { credits: 0, qualityPoints: 0 },
): CumulativeResult {
  const validPrior = Number.isFinite(priorGpa) && Number.isFinite(priorCredits) && priorCredits > 0;
  const validTerm = Number.isFinite(termGpa) && Number.isFinite(termCredits) && termCredits > 0;
  const wantsReplace = replaced.credits > 0;
  const skipped = wantsReplace ? "ignored" : "none";

  if (!validPrior && !validTerm) return { gpa: 0, credits: 0, valid: false, replaced: "none" };
  if (!validPrior) return { gpa: termGpa, credits: termCredits, valid: true, replaced: skipped };
  if (!validTerm) return { gpa: priorGpa, credits: priorCredits, valid: true, replaced: skipped };

  const priorQp = priorGpa * priorCredits;
  // A tiny tolerance: taking 45 credits out of 45 must leave exactly nothing.
  const fits =
    wantsReplace &&
    replaced.credits <= priorCredits + 1e-9 &&
    replaced.qualityPoints <= priorQp + 1e-9;
  const keptQp = fits ? Math.max(0, priorQp - replaced.qualityPoints) : priorQp;
  const keptCredits = fits ? Math.max(0, priorCredits - replaced.credits) : priorCredits;

  const credits = Number((keptCredits + termCredits).toFixed(10));
  return {
    gpa: (keptQp + termGpa * termCredits) / credits,
    credits,
    valid: true,
    replaced: fits ? "applied" : skipped,
  };
}

export interface GpaPlan {
  /** Average needed over the next credits; ≤ `min` means any grades do, above `max` is too much. */
  required: number;
  /** `safe`: even the lowest grades keep the target; `reachable`; `out-of-reach`: above `max`. */
  status: "safe" | "reachable" | "out-of-reach";
  /** The GPA after the next credits if every grade is `max` (straight As). */
  best: number;
  /** The GPA after the next credits if every grade is `min` (all Fs). */
  worst: number;
}

/**
 * Target-GPA planner: the average needed over `nextCredits` more credits to bring
 * `currentGpa` over `currentCredits` to `target`. `max` is the best grade point (4.0),
 * `min` the lowest (0; a Russian record goes from 2 to 5).
 * Null for inputs that cannot be planned (no next credits, a target of 0 or above `max`).
 */
export function requiredGpa(
  currentGpa: number,
  currentCredits: number,
  target: number,
  nextCredits: number,
  max = 4,
  min = 0,
): GpaPlan | null {
  const ok = (n: number) => Number.isFinite(n) && n >= 0;
  if (![currentGpa, currentCredits, target, nextCredits, max, min].every(ok)) return null;
  if (nextCredits <= 0 || target <= 0 || target > max) return null;
  const total = currentCredits + nextCredits;
  const required = (target * total - currentGpa * currentCredits) / nextCredits;
  // 1e-9: needing exactly the maximum must still count as reachable despite float noise.
  const status =
    required <= min + 1e-9 ? "safe" : required <= max + 1e-9 ? "reachable" : "out-of-reach";
  return {
    required,
    status,
    best: (currentGpa * currentCredits + max * nextCredits) / total,
    worst: (currentGpa * currentCredits + min * nextCredits) / total,
  };
}

/**
 * Credits needed at an average of `atGpa` (4.0 = straight As) to lift `currentGpa` over
 * `currentCredits` to `target`, rounded up to a whole credit. 0 when already there; null
 * when `atGpa` is not above the target, so no number of credits gets there.
 */
export function creditsToReach(
  currentGpa: number,
  currentCredits: number,
  target: number,
  atGpa = 4,
): number | null {
  if (![currentGpa, currentCredits, target, atGpa].every(Number.isFinite)) return null;
  if (currentCredits <= 0 || currentGpa >= target) return 0;
  if (atGpa <= target) return null;
  const exact = (currentCredits * (target - currentGpa)) / (atGpa - target);
  return Math.ceil(exact - 1e-9);
}

/** Every letter at each course level, high to low: the page's weighted-GPA table. */
export function weightedScaleTable(
  scale: GpaScale = "4.0",
): Array<{ letter: string; regular: number; honors: number; ap: number }> {
  return PERCENT_SCALE.map(([, letter]) => {
    const base = letterToPoints(letter, scale) ?? 0;
    return {
      letter,
      regular: weightedPoints(base, "regular"),
      honors: weightedPoints(base, "honors"),
      ap: weightedPoints(base, "ap"),
    };
  });
}

/** Percent floor → letter → 4.0 points, high to low: the page's scale table. */
export function letterScaleTable(): Array<{ letter: string; minPercent: number; points: number }> {
  return PERCENT_SCALE.map(([minPercent, letter]) => ({
    letter,
    minPercent,
    points: LETTER_POINTS[letter] ?? 0,
  }));
}
