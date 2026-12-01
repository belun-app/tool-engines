/**
 * Test grade from the number of questions and the number missed, with grading scales, an
 * optional curve, a full grade chart and the score needed for each letter.
 */

import { letterToPoints } from "./gpa-calculator.js";

/** Named grading scales. `bands` on the input overrides these. */
export type GradeScaleId =
  | "standard"
  | "plus-minus"
  | "seven-point"
  | "pass-fail"
  | "five-point"
  | "five-point-90"
  | "kz-sor-soch";

export interface GradeBand {
  letter: string;
  /** Lowest percentage (inclusive) that still earns this letter */
  min: number;
}

export interface GradeInput {
  /** Questions on the test, or total points possible */
  total: number;
  /** Questions answered wrong, or points lost */
  wrong: number;
  /** Percentage points added to every score. 0 means no curve. */
  curve?: number;
  /** Decimal places the percentage is rounded to before the letter is picked */
  decimals?: number;
  bands?: GradeBand[];
}

/** Input of the grade chart and the thresholds, which do not need the number wrong. */
export type GradeScaleInput = Omit<GradeInput, "wrong"> & { wrong?: number };

export interface GradeResult {
  valid: boolean;
  total: number;
  wrong: number;
  correct: number;
  /** Percentage before the curve */
  rawPercent: number;
  /** Percentage after the curve, capped at 100 */
  percent: number;
  letter: string;
  /** 4.0-scale grade points for the letter, or 0 when the scale has none */
  gradePoints: number;
  passed: boolean;
  /** True when `wrong` fell outside 0…total and had to be pulled back in */
  clamped: boolean;
}

export interface GradeChartRow {
  wrong: number;
  correct: number;
  percent: number;
  letter: string;
}

export interface GradeThreshold {
  letter: string;
  minPercent: number;
  /** Fewest correct answers that still reach this letter */
  minCorrect: number;
  /** Most answers you can miss and still reach it, or null when it is out of reach */
  maxWrong: number | null;
}

/** Rows above this and the chart becomes unusable, so it stops there. */
export const MAX_CHART_ROWS = 101;

export const GRADE_SCALES: Record<GradeScaleId, GradeBand[]> = {
  standard: [
    { letter: "A", min: 90 },
    { letter: "B", min: 80 },
    { letter: "C", min: 70 },
    { letter: "D", min: 60 },
    { letter: "F", min: 0 },
  ],
  "plus-minus": [
    { letter: "A+", min: 97 },
    { letter: "A", min: 93 },
    { letter: "A-", min: 90 },
    { letter: "B+", min: 87 },
    { letter: "B", min: 83 },
    { letter: "B-", min: 80 },
    { letter: "C+", min: 77 },
    { letter: "C", min: 73 },
    { letter: "C-", min: 70 },
    { letter: "D+", min: 67 },
    { letter: "D", min: 63 },
    { letter: "D-", min: 60 },
    { letter: "F", min: 0 },
  ],
  "seven-point": [
    { letter: "A", min: 93 },
    { letter: "B", min: 85 },
    { letter: "C", min: 77 },
    { letter: "D", min: 70 },
    { letter: "F", min: 0 },
  ],
  "pass-fail": [
    { letter: "Pass", min: 60 },
    { letter: "Fail", min: 0 },
  ],
  /** School marks in Russia, one of the scales schools set themselves: 5 from 85%. */
  "five-point": [
    { letter: "5", min: 85 },
    { letter: "4", min: 70 },
    { letter: "3", min: 50 },
    { letter: "2", min: 0 },
  ],
  /** The same marks with the stricter "5" found in other school regulations: from 90%. */
  "five-point-90": [
    { letter: "5", min: 90 },
    { letter: "4", min: 70 },
    { letter: "3", min: 50 },
    { letter: "2", min: 0 },
  ],
  /**
   * Kazakhstan, grades 2–11 (12): 5 from 85%, 4 from 65%, 3 from 40%.
   * Order No. 125 of 18.03.2008, appendix 1 (edition of 17.09.2026).
   */
  "kz-sor-soch": [
    { letter: "5", min: 85 },
    { letter: "4", min: 65 },
    { letter: "3", min: 40 },
    { letter: "2", min: 0 },
  ],
};

/**
 * Half-up rounding that is not fooled by binary floats: 23 / 40 * 100 is
 * 57.49999999999999 in a double, but it is 57.5 and rounds to 58. Snapping to
 * 12 significant digits first removes that representation error.
 */
export function roundPercent(value: number, decimals: number): number {
  const factor = 10 ** Math.max(0, Math.min(6, Math.trunc(decimals)));
  return Math.round(Number((value * factor).toPrecision(12))) / factor;
}

const round = roundPercent;

/** Percentage for `correct` out of `total`, with the curve, capped at 100, rounded. */
function scoreFor(correct: number, total: number, curve: number, decimals: number): number {
  return round(Math.min((correct / total) * 100 + curve, 100), decimals);
}

function resolveBands(input: Pick<GradeInput, "bands">): GradeBand[] {
  const bands = input.bands?.length ? input.bands : GRADE_SCALES.standard;
  return [...bands].sort((a, b) => b.min - a.min);
}

/** Pick the letter for a percentage. `bands` must be sorted high to low. */
export function gradeFromPercent(percent: number, bands: GradeBand[]): string {
  for (const band of bands) {
    if (percent >= band.min) return band.letter;
  }
  return bands[bands.length - 1]?.letter ?? "F";
}

/** Score a test from its question count and the number missed. */
export function calculateGrade(input: GradeInput): GradeResult {
  const decimals = input.decimals ?? 2;
  const curve = Number.isFinite(input.curve) ? (input.curve as number) : 0;
  const bands = resolveBands(input);
  const total = input.total;

  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(input.wrong)) {
    return {
      valid: false,
      total: 0,
      wrong: 0,
      correct: 0,
      rawPercent: 0,
      percent: 0,
      letter: "—",
      gradePoints: 0,
      passed: false,
      clamped: false,
    };
  }

  const wrong = Math.min(Math.max(input.wrong, 0), total);
  const clamped = wrong !== input.wrong;
  const correct = total - wrong;

  const rawPercent = round((correct / total) * 100, decimals);
  const percent = scoreFor(correct, total, curve, decimals);
  const letter = gradeFromPercent(percent, bands);
  const lowest = bands[bands.length - 1];

  return {
    valid: true,
    total,
    wrong,
    correct,
    rawPercent,
    percent,
    letter,
    gradePoints: letterToPoints(letter) ?? 0,
    passed: bands.length > 1 ? letter !== lowest?.letter : percent >= 60,
    clamped,
  };
}

/** Chart steps the calculator offers: whole questions, or half points for partial credit. */
export const CHART_STEPS = [1, 0.5] as const;

export interface GradeChartOptions extends GradeScaleInput {
  /** Wrong answers per chart row: 1 (default), or 0.5 for half points. */
  step?: number;
}

/** A step of 1 unless `step` is a positive finite number. */
function resolveStep(step: number | undefined): number {
  return Number.isFinite(step) && (step as number) > 0 ? (step as number) : 1;
}

/** Drops binary-float noise: 0.1 * 3 is 0.30000000000000004, and this makes it 0.3. */
function snap(value: number): number {
  return Number(value.toPrecision(12));
}

/** How many whole steps of `step` fit in `total`. */
function stepCount(total: number, step: number): number {
  return Math.floor(snap(total / step));
}

/**
 * One row per possible number of wrong answers — the printable chart teachers
 * keep next to the stack of tests (an "EZ grader"). With `step: 0.5` there is a
 * row for every half point lost. Stops at MAX_CHART_ROWS rows.
 */
export function buildGradeChart(input: GradeChartOptions): GradeChartRow[] {
  const decimals = input.decimals ?? 2;
  const curve = Number.isFinite(input.curve) ? (input.curve as number) : 0;
  const bands = resolveBands(input);
  const total = input.total;
  const step = resolveStep(input.step);

  if (!Number.isFinite(total) || total <= 0) return [];

  const rows: GradeChartRow[] = [];
  const last = Math.min(stepCount(total, step), MAX_CHART_ROWS - 1);

  for (let k = 0; k <= last; k++) {
    // k * step rather than a running sum, so row 100 is not 49.99999999.
    const wrong = snap(k * step);
    const correct = snap(total - wrong);
    const percent = scoreFor(correct, total, curve, decimals);
    rows.push({ wrong, correct, percent, letter: gradeFromPercent(percent, bands) });
  }

  return rows;
}

/** Rows the full chart would have before the MAX_CHART_ROWS cap; 0 for an invalid total. */
export function gradeChartLength(total: number, step?: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return stepCount(total, resolveStep(step)) + 1;
}

/**
 * For each letter on the scale, the fewest correct answers that reach it —
 * the "how many can I miss and still get a B" question, answered for every grade.
 * Misses are counted in whole questions, or in half points with `step: 0.5`.
 */
export function gradeThresholds(input: GradeChartOptions): GradeThreshold[] {
  const decimals = input.decimals ?? 2;
  const curve = Number.isFinite(input.curve) ? (input.curve as number) : 0;
  const bands = resolveBands(input);
  const total = input.total;
  const step = resolveStep(input.step);

  if (!Number.isFinite(total) || total <= 0) return [];

  const steps = Math.max(1, stepCount(total, step));
  const missed = (k: number) => Math.min(snap(k * step), total);
  const scoreAt = (k: number) => scoreFor(snap(total - missed(k)), total, curve, decimals);

  return bands.map((band) => {
    if (scoreAt(0) < band.min) {
      return { letter: band.letter, minPercent: band.min, minCorrect: total, maxWrong: null };
    }
    // The score only falls as misses grow, so the most misses that still reach the
    // band is found by binary search: O(log n) even for a 100 000 000-point test.
    let lo = 0;
    let hi = steps;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (scoreAt(mid) >= band.min) lo = mid;
      else hi = mid - 1;
    }
    const maxWrong = missed(lo);
    return {
      letter: band.letter,
      minPercent: band.min,
      minCorrect: snap(total - maxWrong),
      maxWrong,
    };
  });
}

/** Letters of a custom scale, top to bottom. Everything below the last one is an F. */
export const CUSTOM_LETTERS = ["A", "B", "C", "D"] as const;
export type CustomLetter = (typeof CUSTOM_LETTERS)[number];

/** Marks of a custom five-point scale. Everything below «3» is a «2». */
export const CUSTOM_FIVE_POINT = ["5", "4", "3"] as const;

/** Why a custom cut-off was skipped. */
export interface CustomScaleProblem<L extends string = CustomLetter> {
  letter: L;
  /** "empty": no number; "range": not above 0 and up to 100; "order": not below `above`. */
  reason: "empty" | "range" | "order";
  /** For "order": the nearest usable mark above and its cut-off. */
  above?: GradeBand;
}

export interface CustomScaleResult<L extends string = CustomLetter> {
  /** The usable bands, with the lowest mark (F) at 0 always last. */
  bands: GradeBand[];
  /** Cut-offs that were skipped: empty, outside 0–100, or not below the letter above. */
  invalid: L[];
  /** The same cut-offs, top to bottom, with the reason for each. */
  problems: CustomScaleProblem<L>[];
}

/**
 * A scale from the teacher's own cut-offs, e.g. { A: 94, B: 86, C: 75, D: 65 }, or
 * { 5: 90, 4: 70, 3: 50 } with `letters` and `lowest` given. A missing or impossible
 * cut-off is reported and skipped, so a half-typed scale still grades with the
 * letters that make sense.
 */
export function customScale<L extends string = CustomLetter>(
  mins: Partial<Record<L, number>>,
  letters: readonly L[] = CUSTOM_LETTERS as unknown as readonly L[],
  lowest = "F",
): CustomScaleResult<L> {
  const bands: GradeBand[] = [];
  const problems: CustomScaleProblem<L>[] = [];
  for (const letter of letters) {
    const min = mins[letter];
    const above = bands[bands.length - 1];
    if (min === undefined || !Number.isFinite(min)) {
      problems.push({ letter, reason: "empty" });
    } else if (min <= 0 || min > 100) {
      problems.push({ letter, reason: "range" });
    } else if (above && min >= above.min) {
      problems.push({ letter, reason: "order", above });
    } else {
      bands.push({ letter, min });
    }
  }
  bands.push({ letter: lowest, min: 0 });
  return { bands, invalid: problems.map((p) => p.letter), problems };
}

export interface NextMark {
  letter: string;
  minPercent: number;
  /** Correct answers (points) that reach the mark */
  needed: number;
  /** How many more than now */
  missing: number;
}

/**
 * The next mark up and how many answers (points) are missing to reach it: 13 of 20 is a «3»
 * on 85/70/50 and one point short of a «4». null at the top mark, or when the next mark is
 * out of reach. Counted in whole points, or in half points with `step: 0.5`.
 */
export function nextMark(input: GradeInput & { step?: number }): NextMark | null {
  const now = calculateGrade(input);
  if (!now.valid) return null;
  const rows = gradeThresholds(input);
  const at = rows.findIndex((r) => r.letter === now.letter);
  const next = rows[at - 1];
  if (!next || next.maxWrong === null) return null;
  return {
    letter: next.letter,
    minPercent: next.minPercent,
    needed: next.minCorrect,
    missing: snap(next.minCorrect - now.correct),
  };
}

/**
 * The mark this score would get with the percentage rounded to whole numbers, when that is a
 * different mark: 11 of 13 is 84.62% («4»), and «5» for a gradebook that rounds to 85.
 * null when rounding changes nothing.
 */
export function wholePercentMark(input: GradeInput): string | null {
  const now = calculateGrade(input);
  if (!now.valid) return null;
  const whole = calculateGrade({ ...input, decimals: 0 });
  return whole.letter === now.letter ? null : whole.letter;
}

/**
 * Why a typed score was rejected. "range": more points than the total; "wrong-range": more
 * wrong answers than questions; "zero": the total is 0.
 */
export type ScoreProblem = "empty" | "format" | "range" | "wrong-range" | "zero";

export type ParsedScore =
  | { ok: true; total: number; wrong: number; correct: number }
  | { ok: false; reason: ScoreProblem };

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const OUT_OF = String.raw`\s*(?:\/|out of|of|from|из)\s*`;
const UNIT_WORD =
  "(?:questions?|points?|pts|marks?|балл(?:ов|а|ы)?|вопрос(?:ов|а|ы)?|задани[йяе]|ответ(?:ов|а|ы)?)";
const UNIT = String.raw`(?:\s*${UNIT_WORD})?`;
const RIGHT = String.raw`(?:\s*(?:right|correct|правильных|правильно|верных|верно))?`;
const MISS = `(?:(?:wrong|missed|incorrect|off|errors?|mistakes?|неправильных|неверных)${UNIT}|ошибк[аи]|ошибок)`;
/** "(test of) 10 questions", "из 10 вопросов": the total named first. */
const TOTAL_FIRST = `^(?:тест )?(?:из |of )?${NUM} ?${UNIT_WORD}[ ,:]+`;

const SCORE_FORMS: Array<{ re: RegExp; counts: "correct" | "wrong"; totalFirst?: boolean }> = [
  // "12/15", "12 out of 15", "got 12 of 15 points", "13 баллов из 20", "7 правильных ответов из 10"
  {
    re: new RegExp(
      `^(?:i )?(?:got |scored |score |набрано )?${NUM}${RIGHT}${UNIT}${OUT_OF}${NUM}${UNIT}$`,
      "u",
    ),
    counts: "correct",
  },
  // "-3/20": the minus a teacher writes at the top of the paper
  { re: new RegExp(`^[-−–] ?${NUM}${OUT_OF}${NUM}${UNIT}$`, "u"), counts: "wrong" },
  // "3 wrong out of 20", "3 missed of 20", "3 ошибки из 20 вопросов"
  { re: new RegExp(`^${NUM} ?${MISS}${OUT_OF}${NUM}${UNIT}$`, "u"), counts: "wrong" },
  // "missed 3 out of 20", "miss 3 of 20"
  {
    re: new RegExp(`^(?:i )?(?:missed|miss) ${NUM}${OUT_OF}${NUM}${UNIT}$`, "u"),
    counts: "wrong",
  },
  // "из 10 вопросов 3 ошибки", "10 вопросов, 3 ошибки", "20 questions, 3 wrong"
  { re: new RegExp(`${TOTAL_FIRST}${NUM} ?${MISS}$`, "u"), counts: "wrong", totalFirst: true },
  // "из 20 баллов 13", "из 10 вопросов 7 правильных"
  {
    re: new RegExp(`${TOTAL_FIRST}(?:набрано )?${NUM}${RIGHT}${UNIT}$`, "u"),
    counts: "correct",
    totalFirst: true,
  },
  // "13 20", the slash left out
  { re: new RegExp(`^${NUM} ${NUM}$`, "u"), counts: "correct" },
];

/** "65%", "65 процентов", "85 процентов из 100": a percentage is a score out of 100. */
const PERCENT_FORM = new RegExp(`^${NUM} ?(?:%|percent|процент(?:а|ов|ы)?)(?:${OUT_OF}100)?$`, "u");

/** The rest of a question typed into the box: «… это какая оценка». */
const QUESTION_TAIL = /(?:\s+(?:[-–—]|это|какая|оценка|отметка))+$/u;

/**
 * Reads a score written the way people write it: "12/15", "12 out of 15", "-3/20",
 * "3 wrong out of 20", "42.5 of 50 points", «13 баллов из 20», «из 10 вопросов 3 ошибки».
 * A percentage ("65%") is read as a score out of 100. Decimal commas are accepted.
 */
export function parseScore(text: string): ParsedScore {
  const clean = text
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[\s?!.=]+$/u, "")
    .replace(QUESTION_TAIL, "");
  if (!clean) return { ok: false, reason: "empty" };

  const read = (group: string | undefined) => Number((group ?? "").replace(",", "."));

  const percent = clean.match(PERCENT_FORM);
  if (percent) {
    const value = read(percent[1]);
    if (value > 100) return { ok: false, reason: "range" };
    return { ok: true, total: 100, wrong: snap(100 - value), correct: value };
  }

  for (const { re, counts, totalFirst } of SCORE_FORMS) {
    const m = clean.match(re);
    if (!m) continue;
    const a = read(totalFirst ? m[2] : m[1]);
    const total = read(totalFirst ? m[1] : m[2]);
    if (!Number.isFinite(a) || !Number.isFinite(total)) return { ok: false, reason: "format" };
    if (total <= 0) return { ok: false, reason: "zero" };
    if (a > total) return { ok: false, reason: counts === "wrong" ? "wrong-range" : "range" };
    const other = snap(total - a);
    return counts === "wrong"
      ? { ok: true, total, wrong: a, correct: other }
      : { ok: true, total, wrong: other, correct: a };
  }
  return { ok: false, reason: "format" };
}

// ---------------------------------------------------------------------------
// Quarter mark, Kazakhstan. Order No. 125 of 18.03.2008 as amended by 257-НҚ of
// 16.09.2026: point 28 (grades 5–11) and points 2-14, 2-15 (grades 2–4).
// ---------------------------------------------------------------------------

/**
 * "5-11": formative 25% + СОР 25% + СОЧ 50%.
 * "2-4": formative 50% + intermediate assessments 50% (no СОЧ since 01.09.2026).
 */
export type QuarterScheme = "5-11" | "2-4";

export const QUARTER_WEIGHTS: Record<
  QuarterScheme,
  { formative: number; works: number; final: number }
> = {
  "5-11": { formative: 25, works: 25, final: 50 },
  "2-4": { formative: 50, works: 50, final: 0 },
};

/** Formative marks run from 1 to 10 (point 2-5). */
export const FORMATIVE_MAX = 10;

export interface PointScore {
  score: number;
  max: number;
}

export interface QuarterInput {
  scheme: QuarterScheme;
  /** Formative marks, 1…10 each; one value can be an average. */
  formative: number[];
  /** СОР (grades 5–11) or intermediate assessments (grades 2–4). */
  works: PointScore[];
  /** СОЧ. Not used for grades 2–4. */
  final?: PointScore;
  bands?: GradeBand[];
}

export type QuarterPart = "formative" | "works" | "final";

export interface QuarterResult {
  /** Parts still missing: without all of them there is no quarter mark. */
  missing: QuarterPart[];
  /** Each part as a percentage of its own maximum, 2 decimals; null when missing. */
  formativePercent: number | null;
  worksPercent: number | null;
  finalPercent: number | null;
  /** What each part adds to the total, in percentage points, 2 decimals. */
  contribution: Record<QuarterPart, number | null>;
  /** Quarter percentage, 2 decimals; null while a part is missing. */
  percent: number | null;
  letter: string | null;
  /** The mark if the gradebook rounds the percentage to whole numbers, when it differs. */
  roundedLetter: string | null;
}

function validScore(s: PointScore): boolean {
  return (
    Number.isFinite(s.score) &&
    Number.isFinite(s.max) &&
    s.max > 0 &&
    s.score >= 0 &&
    s.score <= s.max
  );
}

/** ΣB / (10 × M) × 100, unrounded. null with no marks, or with one outside 1…10. */
function formativeShare(marks: number[]): number | null {
  if (!marks.length || marks.some((m) => !Number.isFinite(m) || m < 1 || m > FORMATIVE_MAX)) {
    return null;
  }
  return (marks.reduce((a, b) => a + b, 0) / (FORMATIVE_MAX * marks.length)) * 100;
}

/** Points of all works over their maximums (point 2-14, ΣPb / (R × Pn)), unrounded. */
function worksShare(works: PointScore[]): number | null {
  if (!works.length || !works.every(validScore)) return null;
  const score = works.reduce((a, w) => a + w.score, 0);
  const max = works.reduce((a, w) => a + w.max, 0);
  return (score / max) * 100;
}

/** Quarter percentage and mark from formative marks, СОР and СОЧ. */
export function quarterMark(input: QuarterInput): QuarterResult {
  const w = QUARTER_WEIGHTS[input.scheme];
  const bands = [...(input.bands ?? GRADE_SCALES["kz-sor-soch"])].sort((a, b) => b.min - a.min);
  const f = formativeShare(input.formative);
  const p = worksShare(input.works);
  const s =
    w.final > 0 && input.final && validScore(input.final)
      ? (input.final.score / input.final.max) * 100
      : null;

  const missing: QuarterPart[] = [];
  if (f === null) missing.push("formative");
  if (p === null) missing.push("works");
  if (w.final > 0 && s === null) missing.push("final");

  const two = (v: number | null) => (v === null ? null : roundPercent(v, 2));
  const part = (v: number | null, weight: number) => two(v === null ? null : (v * weight) / 100);
  const total = missing.length
    ? null
    : ((f ?? 0) * w.formative + (p ?? 0) * w.works + (s ?? 0) * w.final) / 100;
  const percent = two(total);
  const letter = percent === null ? null : gradeFromPercent(percent, bands);
  const whole = total === null ? null : gradeFromPercent(roundPercent(total, 0), bands);

  return {
    missing,
    formativePercent: two(f),
    worksPercent: two(p),
    finalPercent: two(s),
    contribution: {
      formative: part(f, w.formative),
      works: part(p, w.works),
      final: part(s, w.final),
    },
    percent,
    letter,
    roundedLetter: whole === letter ? null : whole,
  };
}

export interface RequiredFinal {
  letter: string;
  minPercent: number;
  /** Fewest whole СОЧ points for this mark; null when even the maximum is not enough. */
  minScore: number | null;
}

/**
 * Points needed on the СОЧ for each mark above the lowest one, given the formative marks and
 * the СОР: «сколько нужно за СОЧ на 5». Empty when the other parts or the maximum are missing.
 */
export function requiredFinal(
  input: Omit<QuarterInput, "scheme" | "final"> & { finalMax: number },
): RequiredFinal[] {
  const { finalMax, formative, works } = input;
  const bands = [...(input.bands ?? GRADE_SCALES["kz-sor-soch"])].sort((a, b) => b.min - a.min);
  if (!Number.isFinite(finalMax) || finalMax < 1 || finalMax > 1000) return [];
  const max = Math.floor(finalMax);
  const at = (score: number) =>
    quarterMark({ scheme: "5-11", formative, works, bands, final: { score, max: finalMax } })
      .percent;
  if (at(0) === null) return [];
  return bands.slice(0, -1).map((band) => {
    let lo = 0;
    let hi = max + 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if ((at(mid) ?? 0) >= band.min) hi = mid;
      else lo = mid + 1;
    }
    return { letter: band.letter, minPercent: band.min, minScore: lo > max ? null : lo };
  });
}

// ---------------------------------------------------------------------------
// Annual mark, Kazakhstan. Order No. 125, point 30 (grades 5–11, edition of 257-НҚ of
// 16.09.2026) and point 2-19 (grades 2–4): the arithmetic mean of the quarter marks
// rounded to the nearest whole number.
// ---------------------------------------------------------------------------

export const QUARTERS_PER_YEAR = 4;

/** Quarter marks on the Kazakhstan scale, top to bottom (appendix 1: below 40% is a «2»). */
export const QUARTER_MARKS = [5, 4, 3, 2] as const;

const LOWEST_MARK = 2;
const TOP_MARK = 5;

/**
 * Mean of `count` whole marks adding up to `sum`, rounded to the nearest whole number. The
 * rules do not say where an exact half goes; it goes up, as in school rounding: 4.5 → 5.
 * Integer arithmetic, so 18 / 4 is exactly 4.5.
 */
export function roundedMean(sum: number, count: number): number {
  return Math.floor((2 * sum + count) / (2 * count));
}

export interface AnnualNeed {
  mark: number;
  /** Fewest points the remaining quarter marks must add up to; null when out of reach. */
  minSum: number | null;
  /** One way to get there, highest first and as even as possible: 13 over three is 5, 4, 4. */
  example: number[];
  /** Even «2» in every remaining quarter gives this mark. */
  any: boolean;
}

export interface AnnualResult {
  /** The quarter marks given, in quarter order, empty quarters left out. */
  marks: number[];
  /** Quarters still without a mark. */
  remaining: number;
  /** Mean of the marks given, 2 decimals; null without marks. */
  mean: number | null;
  /** The annual mark, once all four quarters have one. */
  mark: number | null;
  /** The mean is exactly halfway between two marks (4.5), where rounding decides. */
  half: boolean;
  /** For «5», «4» and «3»: what the remaining quarters need. Empty once all four are in. */
  needs: AnnualNeed[];
}

const isQuarterMark = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= LOWEST_MARK && v <= TOP_MARK;

/** `sum` split into `count` marks, highest first, as even as possible. */
function spread(sum: number, count: number): number[] {
  const base = Math.floor(sum / count);
  const extra = sum - base * count;
  return Array.from({ length: count }, (_, i) => (i < extra ? base + 1 : base));
}

/**
 * Annual mark from the quarter marks, and with quarters still to come, the marks they need
 * for a «5», «4» or «3» for the year. Up to four marks from 2 to 5 in quarter order; `null`
 * or anything else is an empty quarter.
 */
export function annualMark(quarters: readonly (number | null | undefined)[]): AnnualResult {
  const marks = quarters.slice(0, QUARTERS_PER_YEAR).filter(isQuarterMark);
  const sum = marks.reduce((a, b) => a + b, 0);
  const remaining = QUARTERS_PER_YEAR - marks.length;
  const mean = marks.length ? roundPercent(sum / marks.length, 2) : null;
  const half = marks.length > 0 && (2 * sum) % marks.length === 0 && sum % marks.length !== 0;

  const needs: AnnualNeed[] = [];
  if (remaining > 0) {
    for (const mark of QUARTER_MARKS.slice(0, -1)) {
      let minSum: number | null = null;
      for (let s = LOWEST_MARK * remaining; s <= TOP_MARK * remaining; s++) {
        if (roundedMean(sum + s, QUARTERS_PER_YEAR) >= mark) {
          minSum = s;
          break;
        }
      }
      needs.push({
        mark,
        minSum,
        example: minSum === null ? [] : spread(minSum, remaining),
        any: minSum === LOWEST_MARK * remaining,
      });
    }
  }

  return {
    marks,
    remaining,
    mean,
    mark: remaining === 0 ? roundedMean(sum, QUARTERS_PER_YEAR) : null,
    half,
    needs,
  };
}

export interface AnnualBand {
  mark: number;
  /** Lowest mean of four quarter marks that gives this mark. */
  fromMean: number;
  /** Sums of the four quarter marks that give this mark. */
  fromSum: number;
  toSum: number;
}

/** Which sums of four quarter marks give each annual mark: «5» from 18 (4, 4, 5, 5). */
export function annualBands(): AnnualBand[] {
  const bands: AnnualBand[] = [];
  for (let s = LOWEST_MARK * QUARTERS_PER_YEAR; s <= TOP_MARK * QUARTERS_PER_YEAR; s++) {
    const mark = roundedMean(s, QUARTERS_PER_YEAR);
    const band = bands.find((b) => b.mark === mark);
    if (band) band.toSum = s;
    else bands.push({ mark, fromMean: s / QUARTERS_PER_YEAR, fromSum: s, toSum: s });
  }
  return bands.reverse();
}

/**
 * Formative marks typed in a row: "9 8 10", "9, 8, 10" or "9,8,10". A single "8,5" is the
 * decimal 8.5 (an average), because one comma between two digits cannot be told from a list.
 * `invalid` lists what could not be read or is outside 1…10.
 */
export function parseMarks(text: string): { marks: number[]; invalid: string[] } {
  const marks: number[] = [];
  const invalid: string[] = [];
  const tokens = text
    .split(/[\s;]+/u)
    .flatMap((t) => {
      const bare = t.replace(/^,+|,+$/gu, "");
      return (bare.match(/,/gu) ?? []).length > 1 ? bare.split(",") : [bare];
    })
    .filter(Boolean);
  for (const token of tokens) {
    const value = /^\d+(?:[.,]\d+)?$/u.test(token) ? Number(token.replace(",", ".")) : Number.NaN;
    if (value >= 1 && value <= FORMATIVE_MAX) marks.push(value);
    else invalid.push(token);
  }
  return { marks, invalid };
}

export interface ParsedWorks {
  works: PointScore[];
  /** Pieces that are not a score, or an impossible one. */
  invalid: string[];
  /** Those of `invalid` where the score is above the maximum. */
  over: string[];
  /** Those of `invalid` where the maximum is 0. */
  zero: string[];
}

/** Works typed as scores: "13/20, 15/20" or «13 из 20; 15 из 20». */
export function parseWorks(text: string): ParsedWorks {
  const works: PointScore[] = [];
  const invalid: string[] = [];
  const over: string[] = [];
  const zero: string[] = [];
  const rest = text.replace(
    // "13/20,15/20": a comma right before the next score separates works, it is not a decimal.
    /(\d+(?:[.,]\d+)?)\s*(?:\/|из)\s*(\d+(?:[.,]\d+(?!\d*\s*(?:\/|из)))?)/gu,
    (piece, a: string, b: string) => {
      const work = { score: Number(a.replace(",", ".")), max: Number(b.replace(",", ".")) };
      if (validScore(work)) {
        works.push(work);
      } else {
        invalid.push(piece);
        (work.max > 0 ? over : zero).push(piece);
      }
      return " ";
    },
  );
  for (const token of rest.split(/[\s,;]+/u).filter(Boolean)) invalid.push(token);
  return { works, invalid, over, zero };
}
