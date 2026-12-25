import { describe, expect, it } from "vitest";
import {
  FLOOR_KCAL,
  KCAL_PER_KG,
  bmrOf,
  calculateCalories,
  calorieTargets,
  dailyChangeKcal,
  macroRanges,
  readCalorieInput,
  weeklyChangeKg,
} from "./calorie-calculator.js";

const kcalOf = (r: ReturnType<typeof calculateCalories>) =>
  Object.fromEntries(r.targets.map((t) => [t.goal, t.kcal]));
const flagOf = (r: ReturnType<typeof calculateCalories>) =>
  Object.fromEntries(r.targets.map((t) => [t.goal, t.flag]));

describe("calculateCalories (Mifflin-St Jeor)", () => {
  it("computes BMR, TDEE and the goals for a man", () => {
    // 10*80 + 6.25*180 - 5*30 + 5 = 1780 ; x1.55 = 2759
    const r = calculateCalories(30, "male", 180, 80, "moderate");
    expect(r.bmr).toBe(1780);
    expect(r.tdee).toBe(2759);
    expect(r.error).toBeNull();
    // 1 kg a week = 7,700 / 7 = 1,100 kcal a day
    expect(kcalOf(r)).toEqual({
      "lose-1": 1659,
      "lose-0.5": 2209,
      "lose-0.25": 2484,
      maintain: 2759,
      "gain-0.25": 3034,
      "gain-0.5": 3309,
    });
    expect(r.targets.every((t) => t.flag === null)).toBe(true);
  });

  it("computes BMR for a woman", () => {
    // 10*60 + 6.25*165 - 5*25 - 161 = 1345.25 ; sedentary x1.2 = 1614.3
    const r = calculateCalories(25, "female", 165, 60, "sedentary");
    expect(r.bmr).toBe(1345);
    expect(r.tdee).toBe(1614);
    expect(r.bmi).toBe(22);
  });

  it("applies every activity multiplier", () => {
    const tdee = (a: Parameters<typeof calculateCalories>[4]) =>
      calculateCalories(30, "male", 180, 80, a).tdee;
    expect(tdee("sedentary")).toBe(2136); // 1780 * 1.2
    expect(tdee("light")).toBe(2448); // * 1.375 = 2447.5
    expect(tdee("active")).toBe(3071); // * 1.725 = 3070.5
    expect(tdee("very-active")).toBe(3382); // * 1.9
  });

  it("gives goals in pounds a week at 3,500 kcal per pound", () => {
    const r = calculateCalories(30, "male", 180, 80, "moderate", { unit: "lb" });
    expect(r.targets.map((t) => t.perWeek)).toEqual([-2, -1, -0.5, 0, 0.5, 1]);
    expect(kcalOf(r)).toMatchObject({ "lose-1": 1759, "lose-0.5": 2259, "gain-0.5": 3259 });
  });
});

describe("other equations", () => {
  it("revised Harris-Benedict (Roza and Shizgal, 1984)", () => {
    // 88.362 + 13.397*80 + 4.799*180 - 5.677*30 = 1853.632
    expect(
      calculateCalories(30, "male", 180, 80, "sedentary", { formula: "harris-benedict" }).bmr,
    ).toBe(1854);
    // 447.593 + 9.247*60 + 3.098*165 - 4.330*25 = 1405.333
    expect(
      calculateCalories(25, "female", 165, 60, "sedentary", { formula: "harris-benedict" }).bmr,
    ).toBe(1405);
  });

  it("Katch-McArdle uses lean mass and needs body fat", () => {
    // lean mass 80 * 0.8 = 64 ; 370 + 21.6*64 = 1752.4
    const r = calculateCalories(30, "male", 180, 80, "sedentary", {
      formula: "katch-mcardle",
      bodyFatPct: 20,
    });
    expect(r.bmr).toBe(1752);
    expect(
      bmrOf({
        formula: "katch-mcardle",
        sex: "female",
        age: 99,
        heightCm: 1,
        weightKg: 80,
        bodyFatPct: 20,
      }),
    ).toBeCloseTo(1752.4);
    // No body fat: nothing to compute yet, and no error.
    const empty = calculateCalories(30, "male", 180, 80, "sedentary", { formula: "katch-mcardle" });
    expect(empty).toMatchObject({ bmr: null, error: null });
    expect(
      calculateCalories(30, "male", 180, 80, "sedentary", {
        formula: "katch-mcardle",
        bodyFatPct: 85,
      }).error,
    ).toBe("body-fat-range");
  });
});

describe("goals that should not be followed", () => {
  it("flags loss goals under 1,200 kcal for a woman", () => {
    // TDEE 1614.3: -1100 = 514, -550 = 1064 (under 1,200), -275 = 1339
    const r = calculateCalories(25, "female", 165, 60, "sedentary");
    expect(flagOf(r)).toMatchObject({
      "lose-1": "below-floor",
      "lose-0.5": "below-floor",
      "lose-0.25": null,
      maintain: null,
    });
    expect(FLOOR_KCAL).toEqual({ female: 1200, male: 1500 });
  });

  it("uses 1,500 kcal for a man and never flags maintenance or gain", () => {
    const t = calorieTargets(2100, "male"); // -1100 = 1000, -550 = 1550
    expect(t.map((x) => x.flag)).toEqual(["below-floor", null, null, null, null, null]);
    const low = calorieTargets(1000, "male");
    expect(low.filter((x) => x.perWeek >= 0).every((x) => x.flag === null)).toBe(true);
  });

  it("flags every loss goal for an underweight person", () => {
    // 50 kg at 170 cm is a BMI of 17.3
    const r = calculateCalories(25, "female", 170, 50, "very-active");
    expect(r.bmi).toBe(17.3);
    expect(r.targets.filter((t) => t.perWeek < 0).every((t) => t.flag === "underweight")).toBe(
      true,
    );
    expect(r.targets.filter((t) => t.perWeek >= 0).every((t) => t.flag === null)).toBe(true);
  });

  it("refuses children and teenagers", () => {
    expect(calculateCalories(5, "male", 110, 18, "moderate")).toMatchObject({
      bmr: null,
      tdee: null,
      targets: [],
      error: "under-18",
    });
    expect(calculateCalories(17.9, "female", 160, 50, "moderate").error).toBe("under-18");
    expect(calculateCalories(18, "female", 160, 50, "moderate").error).toBeNull();
  });
});

describe("input that cannot be an adult", () => {
  it("gives an error code, not zeros", () => {
    const err = (age: number, h: number, w: number) =>
      calculateCalories(age, "male", h, w, "moderate");
    expect(err(131, 180, 80)).toMatchObject({ bmr: null, error: "age-range" });
    expect(err(Number.NaN, 180, 80).error).toBe("not-a-number");
    expect(err(30, 1.8, 80).error).toBe("height-in-metres");
    expect(err(30, 180, 8000).error).toBe("weight-range");
    expect(err(30, 180, -1).error).toBe("negative");
    expect(err(-3, 180, 80).error).toBe("negative");
    // 7 kg at 180 cm is a BMI of 2: fields swapped or a typo
    expect(err(30, 180, 7).error).toBe("implausible");
  });

  it("reports no energy when the numbers give a negative BMR", () => {
    // 10*2 + 6.25*50 - 5*120 - 161 < 0
    expect(calculateCalories(120, "female", 50, 2, "sedentary")).toMatchObject({
      bmr: null,
      error: "no-energy",
    });
  });

  it("is empty, not an error, while a field is missing", () => {
    expect(calculateCalories(0, "male", 180, 80, "moderate")).toMatchObject({
      error: null,
      bmr: null,
    });
    expect(calculateCalories(30, "male", 0, 80, "moderate").error).toBeNull();
  });
});

describe("readCalorieInput", () => {
  const base = { sex: "male", formula: "mifflin", bodyFatPct: null } as const;

  it("reads feet, inches and pounds", () => {
    const r = readCalorieInput({
      ...base,
      age: 40,
      body: { unit: "imperial", feet: 5, inches: 11, stones: null, pounds: 176 },
    });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.heightCm).toBeCloseTo(180.34, 2);
    expect(r.weightKg).toBeCloseTo(79.83, 2);
  });

  it("points at the field that is wrong", () => {
    expect(
      readCalorieInput({
        ...base,
        age: 12,
        body: { unit: "metric", heightCm: null, weightKg: null },
      }),
    ).toEqual({ status: "error", error: "under-18", field: "age" });
    expect(
      readCalorieInput({
        ...base,
        age: 30,
        body: { unit: "metric", heightCm: 1.75, weightKg: 70 },
      }),
    ).toEqual({ status: "error", error: "height-in-metres", field: "height" });
    expect(
      readCalorieInput({
        ...base,
        formula: "katch-mcardle",
        bodyFatPct: Number.NaN,
        age: 30,
        body: { unit: "metric", heightCm: 175, weightKg: 70 },
      }),
    ).toEqual({ status: "error", error: "not-a-number", field: "body-fat" });
  });

  it("ignores body fat for the equations that do not use it", () => {
    const r = readCalorieInput({
      ...base,
      bodyFatPct: Number.NaN,
      age: 30,
      body: { unit: "metric", heightCm: 175, weightKg: 70 },
    });
    expect(r).toMatchObject({ status: "ok", bodyFatPct: null });
  });
});

describe("macroRanges (IOM AMDR)", () => {
  it("turns calories into grams of protein, fat and carbohydrate", () => {
    // protein 10-35 % / 4, fat 20-35 % / 9, carbs 45-65 % / 4
    expect(macroRanges(2000, 70)).toEqual({
      protein: { min: 50, max: 175 },
      fat: { min: 44, max: 78 },
      carbs: { min: 225, max: 325 },
      proteinRda: 56,
    });
    expect(macroRanges(2000).proteinRda).toBeNull();
  });
});

describe("weekly change", () => {
  it("turns a daily deficit into kg a week at 7,700 kcal per kg", () => {
    expect(KCAL_PER_KG).toBe(7700);
    // 250 * 7 / 7700 = 0.227 ; 500 * 7 / 7700 = 0.4545
    expect(weeklyChangeKg(250)).toBe(0.23);
    expect(weeklyChangeKg(500)).toBe(0.45);
    expect(weeklyChangeKg(-500)).toBe(-0.45);
    expect(weeklyChangeKg(1100)).toBe(1);
    expect(weeklyChangeKg(Number.NaN)).toBe(0);
  });

  it("turns a weekly change into a daily deficit", () => {
    expect(dailyChangeKcal(-0.5)).toBe(-550);
    expect(dailyChangeKcal(1, "lb")).toBe(500);
    expect(dailyChangeKcal(Number.NaN)).toBe(0);
  });
});
