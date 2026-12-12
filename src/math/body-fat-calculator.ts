/**
 * Body fat percentage by the US Navy tape method, with the Deurenberg BMI-based estimate for
 * comparison and a category for the person's sex.
 */

export type Sex = "male" | "female";

/** American Council on Exercise body-fat bands. */
export type BodyFatCategory = "essential" | "athletes" | "fitness" | "average" | "obese" | "";

export interface BodyFatInput {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  /** Narrowest point of the neck, just below the larynx. */
  neckCm: number;
  /** Men: at the navel. Women: at the narrowest point of the waist. */
  waistCm: number;
  /** Widest point of the hips. Only used for women. */
  hipCm: number;
}

export interface BodyFatResult {
  /** U.S. Navy tape-method body fat in percent, one decimal. Null when a measurement is missing. */
  navyPercent: number | null;
  /** Deurenberg BMI-method body fat in percent — printed next to the Navy figure for comparison. */
  bmiPercent: number | null;
  bmi: number | null;
  /** Band for whichever estimate is available, Navy first. */
  category: BodyFatCategory;
  fatMassKg: number | null;
  leanMassKg: number | null;
}

const EMPTY: BodyFatResult = {
  navyPercent: null,
  bmiPercent: null,
  bmi: null,
  category: "",
  fatMassKg: null,
  leanMassKg: null,
};

const round1 = (n: number) => Math.round(n * 10) / 10;

const log10 = (n: number) => Math.log10(n);

export function classifyBodyFat(percent: number, sex: Sex): BodyFatCategory {
  if (!Number.isFinite(percent)) return "";
  if (sex === "male") {
    if (percent < 6) return "essential";
    if (percent < 14) return "athletes";
    if (percent < 18) return "fitness";
    if (percent < 25) return "average";
    return "obese";
  }
  if (percent < 14) return "essential";
  if (percent < 21) return "athletes";
  if (percent < 25) return "fitness";
  if (percent < 32) return "average";
  return "obese";
}

/**
 * The U.S. Navy circumference formula (Hodgdon & Beckett, 1984). It reads body fat
 * from the ratio between girth at the waist and at the neck, scaled by height — the
 * reason a tape measure gets within about 3–4 percentage points of a DEXA scan.
 */
function navyBodyFat(input: BodyFatInput): number | null {
  const { sex, heightCm, neckCm, waistCm, hipCm } = input;
  if (heightCm <= 0 || neckCm <= 0 || waistCm <= 0) return null;

  if (sex === "male") {
    const girth = waistCm - neckCm;
    // A waist no bigger than the neck breaks the logarithm and means one of the two
    // was mistyped — a man's navel girth is always the larger of the pair.
    if (girth <= 0) return null;
    const value = 495 / (1.0324 - 0.19077 * log10(girth) + 0.15456 * log10(heightCm)) - 450;
    return Number.isFinite(value) ? value : null;
  }

  if (hipCm <= 0) return null;
  const girth = waistCm + hipCm - neckCm;
  if (girth <= 0) return null;
  const value = 495 / (1.29579 - 0.35004 * log10(girth) + 0.221 * log10(heightCm)) - 450;
  return Number.isFinite(value) ? value : null;
}

/**
 * Deurenberg (1991) estimates body fat from BMI, age and sex. It ignores where the
 * fat sits, so it overstates a lifter and understates a sedentary person of the same
 * BMI — useful only as a sanity check against the tape figure.
 */
function bmiBodyFat(bmi: number, age: number, sex: Sex): number {
  return 1.2 * bmi + 0.23 * age - 10.8 * (sex === "male" ? 1 : 0) - 5.4;
}

export function calculateBodyFat(input: BodyFatInput): BodyFatResult {
  const { sex, age, heightCm, weightKg } = input;

  const numbers = [age, heightCm, weightKg, input.neckCm, input.waistCm, input.hipCm];
  if (numbers.some((n) => !Number.isFinite(n))) return { ...EMPTY };
  if (age <= 0 || age > 130 || heightCm <= 0 || weightKg <= 0) return { ...EMPTY };

  const heightM = heightCm / 100;
  const bmi = weightKg / (heightM * heightM);

  const rawNavy = navyBodyFat(input);
  // Both formulas can run off the end of their valid range on extreme input; 2% is
  // below essential fat and 75% is past the heaviest body ever measured.
  const clamp = (n: number) => Math.min(75, Math.max(2, n));

  const navyPercent = rawNavy === null ? null : round1(clamp(rawNavy));
  const bmiPercent = round1(clamp(bmiBodyFat(bmi, age, sex)));

  const effective = navyPercent ?? bmiPercent;
  const fatMassKg = round1((weightKg * effective) / 100);
  const leanMassKg = round1(weightKg - fatMassKg);

  return {
    navyPercent,
    bmiPercent,
    bmi: round1(bmi),
    category: classifyBodyFat(effective, sex),
    fatMassKg,
    leanMassKg,
  };
}

export function inchesToCm(inches: number): number {
  return inches * 2.54;
}

export function lbsToKg(lbs: number): number {
  return lbs * 0.45359237;
}

export function feetInchesToCm(feet: number, inches: number): number {
  return (feet * 12 + inches) * 2.54;
}
