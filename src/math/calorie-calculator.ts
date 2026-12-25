/**
 * Daily calorie needs of an adult: resting energy (BMR) by the Mifflin-St Jeor, revised
 * Harris-Benedict or Katch-McArdle equation, daily needs (TDEE) for an activity level,
 * calories for losing or gaining a set amount a week, and protein, fat and carbohydrate
 * ranges for a calorie figure.
 *
 * Nothing is computed for numbers that cannot be an adult: under 18 the equations do not
 * apply (growth needs energy they leave out), a height typed in metres or swapped fields
 * get an error code instead of a number (the height and weight checks are the BMI
 * calculator's). Loss targets under the usual floor (1,200 kcal a day for women, 1,500 for
 * men) or for an underweight person are returned with a status saying so.
 */

import {
  type BmiField,
  type BmiInput,
  type BmiInputError,
  readBmiInput,
  shownBmi,
} from "./bmi-calculator.js";

export type Sex = "male" | "female";

export type ActivityLevel = "sedentary" | "light" | "moderate" | "active" | "very-active";

/** The equation for resting energy. */
export type Formula = "mifflin" | "harris-benedict" | "katch-mcardle";

export const FORMULAS: readonly Formula[] = ["mifflin", "harris-benedict", "katch-mcardle"];

export const ACTIVITY_LEVELS: readonly ActivityLevel[] = [
  "sedentary",
  "light",
  "moderate",
  "active",
  "very-active",
];

/** The conventional activity factors; they do not come from the BMR papers. */
export const ACTIVITY_MULTIPLIERS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  "very-active": 1.9,
};

/**
 * Energy in a kilogram of lost body weight, the classic 3,500 kcal per pound (Wishnofsky,
 * 1958) in metric. It holds only for the first weeks of a diet: loss slows as the body
 * adapts (Hall et al., Lancet, 2011).
 */
export const KCAL_PER_KG = 7700;

/** The same rule in pounds, as US calculators use it: 3,500 kcal = 1 lb. */
export const KCAL_PER_LB = 3500;

/**
 * Daily intake below which a diet should be followed only under medical supervision:
 * 1,200 kcal for women, 1,500 for men (Harvard Health Publishing, "Calorie counting made
 * easy").
 */
export const FLOOR_KCAL: Record<Sex, number> = { female: 1200, male: 1500 };

/** Losing weight is not advised below this BMI (WHO: under 18.5 is underweight). */
export const UNDERWEIGHT_BMI = 18.5;

/**
 * Adults only: the equations were fitted on adults (Mifflin-St Jeor on ages 19-78).
 * Body fat 3-70 %: below is less than essential fat, above is not a measured body.
 */
export const CALORIE_LIMITS = {
  age: { min: 18, max: 120 },
  bodyFatPct: { min: 3, max: 70 },
} as const;

/** Weekly change of each goal, in kilograms and in pounds (negative = loss). */
export type GoalId = "lose-1" | "lose-0.5" | "lose-0.25" | "maintain" | "gain-0.25" | "gain-0.5";

export const GOALS: readonly { id: GoalId; kg: number; lb: number }[] = [
  { id: "lose-1", kg: -1, lb: -2 },
  { id: "lose-0.5", kg: -0.5, lb: -1 },
  { id: "lose-0.25", kg: -0.25, lb: -0.5 },
  { id: "maintain", kg: 0, lb: 0 },
  { id: "gain-0.25", kg: 0.25, lb: 0.5 },
  { id: "gain-0.5", kg: 0.5, lb: 1 },
];

/** Daily deficit (negative) or surplus for a weekly change in kilograms or pounds. */
export function dailyChangeKcal(perWeek: number, unit: "kg" | "lb" = "kg"): number {
  if (!Number.isFinite(perWeek)) return 0;
  return (perWeek * (unit === "kg" ? KCAL_PER_KG : KCAL_PER_LB)) / 7;
}

/** Weight change per week, in kg to two decimals, from a daily surplus or deficit in kcal. */
export function weeklyChangeKg(dailyKcal: number): number {
  if (!Number.isFinite(dailyKcal)) return 0;
  return Math.round(((dailyKcal * 7) / KCAL_PER_KG) * 100) / 100;
}

export interface BmrInput {
  formula: Formula;
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  /** Needed by Katch-McArdle only. */
  bodyFatPct?: number | null;
}

/**
 * Resting energy in kcal a day, unrounded.
 * Mifflin-St Jeor (Am J Clin Nutr, 1990): 10 W + 6.25 H − 5 A + 5 (men) or − 161 (women).
 * Revised Harris-Benedict (Roza and Shizgal, Am J Clin Nutr, 1984):
 *   men 88.362 + 13.397 W + 4.799 H − 5.677 A; women 447.593 + 9.247 W + 3.098 H − 4.330 A.
 * Katch-McArdle: 370 + 21.6 × lean mass (kg), lean mass = W × (1 − body fat %).
 */
export function bmrOf(input: BmrInput): number {
  const { sex, age, heightCm: h, weightKg: w } = input;
  if (input.formula === "katch-mcardle") {
    const fat = input.bodyFatPct ?? Number.NaN;
    return 370 + 21.6 * w * (1 - fat / 100);
  }
  if (input.formula === "harris-benedict") {
    return sex === "male"
      ? 88.362 + 13.397 * w + 4.799 * h - 5.677 * age
      : 447.593 + 9.247 * w + 3.098 * h - 4.33 * age;
  }
  return 10 * w + 6.25 * h - 5 * age + (sex === "male" ? 5 : -161);
}

/** Why a goal's calories are not a figure to follow. */
export type TargetFlag = "below-floor" | "underweight";

export interface Target {
  goal: GoalId;
  /** Weekly change in the unit asked for (negative = loss). */
  perWeek: number;
  /** Calories a day, whole. */
  kcal: number;
  /** Set on loss goals that go under the floor or are for an underweight person. */
  flag: TargetFlag | null;
}

/**
 * Calories a day for each goal, from TDEE. Loss goals for a BMI under 18.5 are flagged
 * "underweight"; loss goals under the floor for the sex, "below-floor".
 */
export function calorieTargets(
  tdee: number,
  sex: Sex,
  unit: "kg" | "lb" = "kg",
  bmi: number | null = null,
): Target[] {
  return GOALS.map((g) => {
    const perWeek = unit === "kg" ? g.kg : g.lb;
    const kcal = Math.round(tdee + dailyChangeKcal(perWeek, unit));
    let flag: TargetFlag | null = null;
    if (perWeek < 0) {
      if (bmi !== null && bmi < UNDERWEIGHT_BMI) flag = "underweight";
      else if (kcal < FLOOR_KCAL[sex]) flag = "below-floor";
    }
    return { goal: g.id, perWeek, kcal, flag };
  });
}

export type Macro = "protein" | "fat" | "carbs";

/**
 * Acceptable Macronutrient Distribution Ranges for adults, % of energy (Institute of
 * Medicine, Dietary Reference Intakes for Energy, Carbohydrate, Fiber, Fat, Fatty Acids,
 * Cholesterol, Protein, and Amino Acids, 2005).
 */
export const AMDR: Record<Macro, { min: number; max: number }> = {
  protein: { min: 10, max: 35 },
  fat: { min: 20, max: 35 },
  carbs: { min: 45, max: 65 },
};

/** Energy per gram (Atwater factors). */
export const KCAL_PER_G: Record<Macro, number> = { protein: 4, fat: 9, carbs: 4 };

/** The adult protein RDA, grams per kilogram of body weight a day (IOM, 2005). */
export const PROTEIN_RDA_G_PER_KG = 0.8;

export interface MacroRanges {
  protein: { min: number; max: number };
  fat: { min: number; max: number };
  carbs: { min: number; max: number };
  /** The protein RDA for the weight, whole grams; null without a weight. */
  proteinRda: number | null;
}

/** Grams of each macronutrient a day that keep `kcal` inside the AMDR, whole grams. */
export function macroRanges(kcal: number, weightKg: number | null = null): MacroRanges {
  const grams = (m: Macro) => ({
    min: Math.round((kcal * AMDR[m].min) / 100 / KCAL_PER_G[m]),
    max: Math.round((kcal * AMDR[m].max) / 100 / KCAL_PER_G[m]),
  });
  return {
    protein: grams("protein"),
    fat: grams("fat"),
    carbs: grams("carbs"),
    proteinRda:
      weightKg !== null && Number.isFinite(weightKg)
        ? Math.round(weightKg * PROTEIN_RDA_G_PER_KG)
        : null,
  };
}

export type CalorieInputError =
  | BmiInputError
  | "under-18" // the equations are for adults
  | "age-range" // older than 120
  | "body-fat-range" // body fat outside 3-70 %
  | "no-energy"; // the numbers give no positive resting energy

export type CalorieField = BmiField | "age" | "body-fat";

/** The fields as typed: `null` = empty, `NaN` = text that is not a number. */
export interface CalorieInput {
  age: number | null;
  sex: Sex;
  formula: Formula;
  /** Read only for Katch-McArdle. */
  bodyFatPct: number | null;
  body: BmiInput;
}

export type CalorieRead =
  | { status: "empty" }
  | { status: "error"; error: CalorieInputError; field: CalorieField }
  | { status: "ok"; age: number; heightCm: number; weightKg: number; bodyFatPct: number | null };

const isSet = (v: number | null): v is number => v !== null;

/**
 * Checks the fields and turns them into years, centimetres and kilograms, or says what is
 * wrong. Empty while a needed field is missing (no error while the person is typing).
 */
export function readCalorieInput(input: CalorieInput): CalorieRead {
  const katch = input.formula === "katch-mcardle";
  const own: [CalorieField, number | null][] = [["age", input.age]];
  if (katch) own.push(["body-fat", input.bodyFatPct]);
  for (const [field, v] of own) {
    if (isSet(v) && (Number.isNaN(v) || !Number.isFinite(v))) {
      return { status: "error", error: "not-a-number", field };
    }
    if (isSet(v) && v < 0) return { status: "error", error: "negative", field };
  }
  const { age } = input;
  if (isSet(age) && age > 0) {
    if (age < CALORIE_LIMITS.age.min) return { status: "error", error: "under-18", field: "age" };
    if (age > CALORIE_LIMITS.age.max) return { status: "error", error: "age-range", field: "age" };
  }

  const body = readBmiInput(input.body);
  if (body.status === "error") return body;

  const fat = katch ? input.bodyFatPct : null;
  if (isSet(fat) && fat > 0) {
    const { min, max } = CALORIE_LIMITS.bodyFatPct;
    if (fat < min || fat > max)
      return { status: "error", error: "body-fat-range", field: "body-fat" };
  }
  if (
    body.status === "empty" ||
    !isSet(age) ||
    age === 0 ||
    (katch && (!isSet(fat) || fat === 0))
  ) {
    return { status: "empty" };
  }
  return {
    status: "ok",
    age,
    heightCm: body.heightCm,
    weightKg: body.weightKg,
    bodyFatPct: fat,
  };
}

export interface CalorieOptions {
  formula?: Formula;
  /** Body fat %, needed for Katch-McArdle. */
  bodyFatPct?: number | null;
  /** Unit of the goals' weekly change. */
  unit?: "kg" | "lb";
}

export interface CalorieResult {
  /** Resting energy, whole kcal a day; null with `error` or nothing to compute. */
  bmr: number | null;
  /** Daily needs at the activity level (maintenance), whole kcal a day. */
  tdee: number | null;
  /** BMI as displayed, to one decimal (to flag loss goals for underweight people). */
  bmi: number | null;
  targets: Target[];
  error: CalorieInputError | null;
}

/** Resting energy, daily needs and goal calories from checked numbers. */
export function computeCalories(
  read: { age: number; heightCm: number; weightKg: number; bodyFatPct: number | null },
  sex: Sex,
  activity: ActivityLevel,
  options: CalorieOptions = {},
): CalorieResult {
  const formula = options.formula ?? "mifflin";
  const raw = bmrOf({ formula, sex, ...read });
  if (!(raw > 0)) return { bmr: null, tdee: null, bmi: null, targets: [], error: "no-energy" };
  const tdee = raw * (ACTIVITY_MULTIPLIERS[activity] ?? ACTIVITY_MULTIPLIERS.sedentary);
  const bmi = shownBmi(read.weightKg, read.heightCm);
  return {
    bmr: Math.round(raw),
    tdee: Math.round(tdee),
    bmi,
    targets: calorieTargets(tdee, sex, options.unit ?? "kg", bmi),
    error: null,
  };
}

/**
 * BMR, TDEE and goal calories from years, centimetres and kilograms. Ages under 18, a
 * height in metres or numbers that cannot be a person give no result and an `error`.
 */
export function calculateCalories(
  age: number,
  sex: Sex,
  heightCm: number,
  weightKg: number,
  activity: ActivityLevel,
  options: CalorieOptions = {},
): CalorieResult {
  const num = (v: number) => (Number.isFinite(v) ? v : Number.NaN);
  const read = readCalorieInput({
    age: num(age),
    sex,
    formula: options.formula ?? "mifflin",
    bodyFatPct: options.bodyFatPct ?? null,
    body: { unit: "metric", heightCm: num(heightCm), weightKg: num(weightKg) },
  });
  if (read.status !== "ok") {
    return {
      bmr: null,
      tdee: null,
      bmi: null,
      targets: [],
      error: read.status === "error" ? read.error : null,
    };
  }
  return computeCalories(read, sex, activity, options);
}
