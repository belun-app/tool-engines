/**
 * Body mass index from weight and height: the value, its adult class (WHO, or the lower
 * thresholds NICE uses for people of Asian, Middle Eastern and Black family background),
 * the healthy weight range for the height, and a check that the numbers can be a person
 * before any of that is shown.
 *
 * Everything is read from the BMI as displayed, to one decimal: 24.96 shows 25.0 and is
 * "overweight", and the healthy range ends at the largest weight that still shows 24.9.
 */

/** Which cut-offs classify the BMI. */
export type BmiScale = "who" | "lower";

export type BmiCategory = "underweight" | "normal" | "overweight" | "obese";

/** WHO adult classes: thinness grades below 18.5 and obesity classes from 30. */
export type BmiClass =
  | "thinness-severe"
  | "thinness-moderate"
  | "thinness-mild"
  | "normal"
  | "overweight"
  | "obese-1"
  | "obese-2"
  | "obese-3";

export const BMI_CLASSES: readonly BmiClass[] = [
  "thinness-severe",
  "thinness-moderate",
  "thinness-mild",
  "normal",
  "overweight",
  "obese-1",
  "obese-2",
  "obese-3",
];

/**
 * Lower edge of each class (the class holds BMIs from its edge up to the next one).
 * WHO: TRS 894 (2000) for 18.5 / 25 / 30 / 35 / 40, and the WHO thinness grades 16 and 17.
 * Lower: NICE NG246 (2025), for South Asian, Chinese, other Asian, Middle Eastern, Black
 * African and African-Caribbean family backgrounds: overweight from 23, obesity from 27.5,
 * classes 2 and 3 at 32.5 and 37.5 (the general ones lowered by 2.5).
 */
export const SCALES: Record<BmiScale, Record<BmiClass, number>> = {
  who: {
    "thinness-severe": 0,
    "thinness-moderate": 16,
    "thinness-mild": 17,
    normal: 18.5,
    overweight: 25,
    "obese-1": 30,
    "obese-2": 35,
    "obese-3": 40,
  },
  lower: {
    "thinness-severe": 0,
    "thinness-moderate": 16,
    "thinness-mild": 17,
    normal: 18.5,
    overweight: 23,
    "obese-1": 27.5,
    "obese-2": 32.5,
    "obese-3": 37.5,
  },
};

/**
 * What a person can measure. Height 50–272 cm (a newborn to the tallest man on record,
 * 272 cm), weight 2–650 kg (the heaviest recorded about 635 kg), BMI 7–200: outside these
 * the numbers are a typo, a unit mix-up or swapped fields, not a body.
 */
export const LIMITS = {
  heightCm: { min: 50, max: 272 },
  weightKg: { min: 2, max: 650 },
  bmi: { min: 7, max: 200 },
} as const;

export const KG_PER_LB = 0.45359237;
export const CM_PER_IN = 2.54;

export type BmiInputError =
  | "not-a-number" // a field holds something that is not a number
  | "negative" // a field is below zero
  | "height-in-metres" // metric height 0.5–2.72: typed in metres, not centimetres
  | "height-range" // height outside 50–272 cm
  | "weight-range" // weight outside 2–650 kg
  | "inches-range" // inches 12 or more next to a number of feet
  | "pounds-range" // pounds 14 or more next to a number of stones
  | "implausible"; // both in range, but the BMI is not a person's: fields swapped or a typo

/** The field to point at: in imperial, "height" is feet and "weight" is pounds. */
export type BmiField = "height" | "inches" | "weight" | "stones";

/** Metric fields; `null` = empty, `NaN` = text that is not a number. */
export interface MetricInput {
  unit: "metric";
  heightCm: number | null;
  weightKg: number | null;
}

/**
 * Imperial fields. Feet empty: inches are the whole height (69 in). Stones empty: pounds
 * are the whole weight (154 lb); with stones (UK), pounds are the rest (11 st 0 lb).
 */
export interface ImperialInput {
  unit: "imperial";
  feet: number | null;
  inches: number | null;
  stones: number | null;
  pounds: number | null;
}

export type BmiInput = MetricInput | ImperialInput;

export type ReadResult =
  | { status: "empty" }
  | { status: "error"; error: BmiInputError; field: BmiField }
  | { status: "ok"; heightCm: number; weightKg: number };

const isSet = (v: number | null): v is number => v !== null;

/**
 * Turns the fields into centimetres and kilograms, or says what is wrong with them. Empty
 * while height or weight is still missing (no error while the person is typing).
 */
export function readBmiInput(input: BmiInput): ReadResult {
  const fields: [BmiField, number | null][] =
    input.unit === "metric"
      ? [
          ["height", input.heightCm],
          ["weight", input.weightKg],
        ]
      : [
          ["height", input.feet],
          ["inches", input.inches],
          ["stones", input.stones],
          ["weight", input.pounds],
        ];
  for (const [field, v] of fields) {
    if (isSet(v) && Number.isNaN(v)) return { status: "error", error: "not-a-number", field };
  }
  for (const [field, v] of fields) {
    if (isSet(v) && (v < 0 || !Number.isFinite(v))) {
      return {
        status: "error",
        error: v < 0 ? "negative" : "not-a-number",
        field,
      };
    }
  }

  let heightCm: number | null;
  let weightKg: number | null;
  if (input.unit === "metric") {
    heightCm = input.heightCm;
    weightKg = input.weightKg;
    if (isSet(heightCm) && heightCm >= 0.5 && heightCm <= LIMITS.heightCm.max / 100) {
      return { status: "error", error: "height-in-metres", field: "height" };
    }
  } else {
    const { feet, inches, stones, pounds } = input;
    if (isSet(feet) && feet > 0 && isSet(inches) && inches >= 12) {
      return { status: "error", error: "inches-range", field: "inches" };
    }
    if (isSet(stones) && stones > 0 && isSet(pounds) && pounds >= 14) {
      return { status: "error", error: "pounds-range", field: "weight" };
    }
    heightCm = isSet(feet) || isSet(inches) ? feetInchesToCm(feet ?? 0, inches ?? 0) : null;
    weightKg = isSet(stones) || isSet(pounds) ? lbsToKg((stones ?? 0) * 14 + (pounds ?? 0)) : null;
  }

  if (isSet(heightCm) && heightCm > 0 && outside(heightCm, LIMITS.heightCm)) {
    return { status: "error", error: "height-range", field: "height" };
  }
  if (isSet(weightKg) && weightKg > 0 && outside(weightKg, LIMITS.weightKg)) {
    return { status: "error", error: "weight-range", field: "weight" };
  }
  if (!isSet(heightCm) || !isSet(weightKg) || heightCm === 0 || weightKg === 0) {
    // A zero is an unfinished field ("0" before "0.5"), not an answer yet.
    return { status: "empty" };
  }
  const hm = heightCm / 100;
  if (outside(weightKg / (hm * hm), LIMITS.bmi)) {
    return { status: "error", error: "implausible", field: "weight" };
  }
  return { status: "ok", heightCm, weightKg };
}

function outside(v: number, range: { min: number; max: number }): boolean {
  return v < range.min || v > range.max;
}

/** BMI to one decimal, the way it is displayed and classified. */
export function shownBmi(weightKg: number, heightCm: number): number {
  const hm = heightCm / 100;
  return Math.round((weightKg / (hm * hm)) * 10) / 10;
}

export function classify(bmi: number, scale: BmiScale = "who"): BmiClass {
  const edges = SCALES[scale];
  let found: BmiClass = "thinness-severe";
  for (const cls of BMI_CLASSES) if (bmi >= edges[cls]) found = cls;
  return found;
}

export function categoryOf(cls: BmiClass): BmiCategory {
  if (cls.startsWith("thinness")) return "underweight";
  if (cls.startsWith("obese")) return "obese";
  return cls as BmiCategory;
}

/** One row of the scale: the class and its BMI span as displayed (`to` null = no top). */
export interface ScaleRow {
  cls: BmiClass;
  from: number | null;
  to: number | null;
}

/** The scale as a table: 16–16.9, 17–18.4, 18.5–24.9 … 40 and above. */
export function scaleRows(scale: BmiScale = "who"): ScaleRow[] {
  const edges = SCALES[scale];
  return BMI_CLASSES.map((cls, i) => {
    const next = BMI_CLASSES[i + 1];
    return {
      cls,
      from: i === 0 ? null : edges[cls],
      to: next ? Math.round((edges[next] - 0.1) * 10) / 10 : null,
    };
  });
}

export interface HealthyRange {
  min: number;
  max: number;
}

/**
 * The healthy (normal-class) weights for a height, on a grid of `step` in kilograms or
 * pounds: `min` is the smallest weight on the grid that shows a normal BMI, `max` the
 * largest. So `max` still reads "normal" and one step above it does not.
 */
export function healthyRange(
  heightCm: number,
  scale: BmiScale = "who",
  unit: "kg" | "lb" = "kg",
  step = unit === "kg" ? 0.1 : 1,
): HealthyRange | null {
  if (!Number.isFinite(heightCm) || heightCm <= 0 || !(step > 0)) return null;
  const hm2 = (heightCm / 100) ** 2;
  const perUnit = unit === "kg" ? 1 : KG_PER_LB;
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const onGrid = (k: number) => Number((k * step).toFixed(decimals));
  const isNormal = (k: number) =>
    classify(shownBmi(onGrid(k) * perUnit, heightCm), scale) === "normal";
  const edges = SCALES[scale];
  // Start from the exact edges (a displayed 18.5 begins at 18.45, the last 24.9 ends below
  // 24.95) and walk to the grid point where the displayed class actually changes.
  // A few steps at most; the cap only guards a grid too coarse to hit the range at all.
  const walk = (start: number, dir: 1 | -1) => {
    for (let i = 0; i < 1000; i++) if (isNormal(start + i * dir)) return start + i * dir;
    return null;
  };
  let lo = walk(Math.ceil(((edges.normal - 0.05) * hm2) / perUnit / step), 1);
  let hi = walk(Math.floor(((edges.overweight - 0.05) * hm2) / perUnit / step), -1);
  if (lo === null || hi === null || lo > hi) return null;
  while (isNormal(lo - 1)) lo--;
  while (isNormal(hi + 1)) hi++;
  return { min: onGrid(lo), max: onGrid(hi) };
}

/**
 * How far a weight is from the healthy range, in the range's unit: positive = to gain,
 * negative = to lose, 0 = inside it.
 */
export function toHealthyRange(weight: number, range: HealthyRange): number {
  if (weight < range.min) return range.min - weight;
  if (weight > range.max) return range.max - weight;
  return 0;
}

export interface BmiResult {
  bmi: number | null;
  category: BmiCategory | "";
  bmiClass: BmiClass | "";
  minHealthyKg: number | null;
  maxHealthyKg: number | null;
  /** Why there is no result for numbers that were given; null when fine or empty. */
  error: BmiInputError | null;
}

/**
 * BMI, class and healthy range from kilograms and centimetres. Numbers that cannot be a
 * person (height in metres, swapped fields, 7,000 kg) give no BMI and an `error`.
 */
export function calculateBmi(
  weightKg: number,
  heightCm: number,
  scale: BmiScale = "who",
): BmiResult {
  const empty = {
    bmi: null,
    category: "",
    bmiClass: "",
    minHealthyKg: null,
    maxHealthyKg: null,
  } as const;
  const read = readBmiInput({
    unit: "metric",
    heightCm: Number.isFinite(heightCm) ? heightCm : Number.NaN,
    weightKg: Number.isFinite(weightKg) ? weightKg : Number.NaN,
  });
  if (read.status !== "ok") {
    return { ...empty, error: read.status === "error" ? read.error : null };
  }
  const bmi = shownBmi(weightKg, heightCm);
  const bmiClass = classify(bmi, scale);
  const range = healthyRange(heightCm, scale) as HealthyRange;
  return {
    bmi,
    category: categoryOf(bmiClass),
    bmiClass,
    minHealthyKg: range.min,
    maxHealthyKg: range.max,
    error: null,
  };
}

export function lbsToKg(lbs: number): number {
  return lbs * KG_PER_LB;
}

export function feetInchesToCm(feet: number, inches: number): number {
  return (feet * 12 + inches) * CM_PER_IN;
}
