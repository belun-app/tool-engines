import { describe, expect, it } from "vitest";
import {
  KG_PER_LB,
  calculateBmi,
  classify,
  feetInchesToCm,
  healthyRange,
  lbsToKg,
  readBmiInput,
  scaleRows,
  shownBmi,
  toHealthyRange,
} from "./bmi-calculator.js";

describe("calculateBmi", () => {
  it("computes BMI, class and the healthy weight range", () => {
    // 70 / 1.75^2 = 22.857; healthy: 18.45 * 3.0625 = 56.50 -> 56.6 (56.5 shows 18.4),
    // 24.95 * 3.0625 = 76.41 -> 76.4 (76.5 shows 25.0)
    expect(calculateBmi(70, 175)).toEqual({
      bmi: 22.9,
      category: "normal",
      bmiClass: "normal",
      minHealthyKg: 56.6,
      maxHealthyKg: 76.4,
      error: null,
    });
  });

  it("uses WHO category edges (lower edge inclusive)", () => {
    // height 100 cm -> BMI equals the weight
    expect(calculateBmi(18.4, 100).category).toBe("underweight");
    expect(calculateBmi(18.5, 100).category).toBe("normal");
    expect(calculateBmi(24.94, 100).category).toBe("normal");
    expect(calculateBmi(25, 100).category).toBe("overweight");
    expect(calculateBmi(29.94, 100).category).toBe("overweight");
    expect(calculateBmi(30, 100).category).toBe("obese");
  });

  it("classifies the BMI as displayed, to one decimal", () => {
    // 24.96 is shown as 25.0, so it must read as overweight, not normal.
    expect(calculateBmi(24.96, 100)).toMatchObject({ bmi: 25, category: "overweight" });
    expect(calculateBmi(29.96, 100)).toMatchObject({ bmi: 30, category: "obese" });
    expect(calculateBmi(18.46, 100)).toMatchObject({ bmi: 18.5, category: "normal" });
    expect(calculateBmi(18.44, 100)).toMatchObject({ bmi: 18.4, category: "underweight" });
    // 76.5 kg at 175 cm is 24.98 -> 25.0, overweight.
    expect(calculateBmi(76.5, 175)).toMatchObject({ bmi: 25, category: "overweight" });
  });

  it("names the WHO thinness grades and obesity classes", () => {
    const at = (bmi: number) => calculateBmi(bmi, 100).bmiClass;
    expect(at(15.9)).toBe("thinness-severe");
    expect(at(16)).toBe("thinness-moderate");
    expect(at(16.9)).toBe("thinness-moderate");
    expect(at(17)).toBe("thinness-mild");
    expect(at(18.4)).toBe("thinness-mild");
    expect(at(24.9)).toBe("normal");
    expect(at(29.9)).toBe("overweight");
    expect(at(30)).toBe("obese-1");
    expect(at(35)).toBe("obese-2");
    expect(at(39.9)).toBe("obese-2");
    expect(at(40)).toBe("obese-3");
    expect(calculateBmi(15, 100).category).toBe("underweight");
    expect(calculateBmi(45, 100).category).toBe("obese");
  });

  it("applies the lower NICE thresholds when asked", () => {
    expect(classify(22.9, "lower")).toBe("normal");
    expect(classify(23, "lower")).toBe("overweight");
    expect(classify(27.4, "lower")).toBe("overweight");
    expect(classify(27.5, "lower")).toBe("obese-1");
    expect(classify(32.5, "lower")).toBe("obese-2");
    expect(classify(37.5, "lower")).toBe("obese-3");
    // 70 kg at 175 cm: 22.9, still normal on both; 72 kg is 23.5, overweight on the lower one.
    expect(calculateBmi(72, 175, "lower")).toMatchObject({ bmi: 23.5, category: "overweight" });
    expect(calculateBmi(72, 175, "who")).toMatchObject({ bmi: 23.5, category: "normal" });
    // 22.95 * 3.0625 = 70.28, but 70.3 kg is 22.955 and shows 23.0: the range ends at 70.2.
    expect(calculateBmi(70, 175, "lower").maxHealthyKg).toBe(70.2);
  });

  it("returns no result for an empty or zero field, without an error", () => {
    const empty = {
      bmi: null,
      category: "",
      bmiClass: "",
      minHealthyKg: null,
      maxHealthyKg: null,
      error: null,
    };
    expect(calculateBmi(0, 175)).toEqual(empty);
    expect(calculateBmi(70, 0)).toEqual(empty);
  });

  it("refuses numbers that cannot be a person and says why", () => {
    // Height typed in metres used to give 228,571.4 "Obese" with a 0–0 kg range.
    expect(calculateBmi(70, 1.75)).toMatchObject({ bmi: null, error: "height-in-metres" });
    expect(calculateBmi(700, 1)).toMatchObject({ bmi: null, error: "height-in-metres" });
    expect(calculateBmi(7000, 175)).toMatchObject({ bmi: null, error: "weight-range" });
    expect(calculateBmi(70, 17)).toMatchObject({ bmi: null, error: "height-range" });
    expect(calculateBmi(70, 300)).toMatchObject({ bmi: null, error: "height-range" });
    expect(calculateBmi(-70, 175)).toMatchObject({ bmi: null, error: "negative" });
    expect(calculateBmi(Number.NaN, 175)).toMatchObject({ bmi: null, error: "not-a-number" });
    expect(calculateBmi(70, Number.POSITIVE_INFINITY)).toMatchObject({
      bmi: null,
      error: "not-a-number",
    });
    // Height and weight swapped: 175 kg at 70 cm is a BMI of 357.
    expect(calculateBmi(175, 70)).toMatchObject({ bmi: null, error: "implausible" });
    // The edges themselves are people.
    expect(calculateBmi(2, 50).bmi).toBe(8);
    expect(calculateBmi(635, 185).bmi).toBe(185.5);
    // 30 kg at 272 cm is a BMI of 4.1: no living adult.
    expect(calculateBmi(30, 272)).toMatchObject({ bmi: null, error: "implausible" });
  });
});

describe("readBmiInput", () => {
  const imperial = (
    feet: number | null,
    inches: number | null,
    stones: number | null,
    pounds: number | null,
  ) => readBmiInput({ unit: "imperial", feet, inches, stones, pounds });

  it("waits while a field is still empty", () => {
    expect(readBmiInput({ unit: "metric", heightCm: 175, weightKg: null })).toEqual({
      status: "empty",
    });
    expect(imperial(null, null, null, 154)).toEqual({ status: "empty" });
  });

  it("points at the field that is wrong", () => {
    expect(readBmiInput({ unit: "metric", heightCm: Number.NaN, weightKg: 70 })).toEqual({
      status: "error",
      error: "not-a-number",
      field: "height",
    });
    expect(readBmiInput({ unit: "metric", heightCm: 1.75, weightKg: null })).toEqual({
      status: "error",
      error: "height-in-metres",
      field: "height",
    });
  });

  it("checks inches and stones the way people write them", () => {
    // 5 ft 13 in used to pass as 6 ft 1 in, and 5 ft −3 in as 4 ft 9 in.
    expect(imperial(5, 13, null, 160)).toMatchObject({ status: "error", error: "inches-range" });
    expect(imperial(5, -3, null, 160)).toMatchObject({
      status: "error",
      error: "negative",
      field: "inches",
    });
    expect(imperial(5, 11.9, null, 160)).toMatchObject({ status: "ok" });
    expect(imperial(-5, 9, null, 160)).toMatchObject({ error: "negative", field: "height" });
    expect(imperial(11, 4, 5, 15)).toMatchObject({ status: "error", error: "pounds-range" });
  });

  it("reads inches alone as the whole height and pounds alone as the whole weight", () => {
    const r = imperial(null, 69, null, 154);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.heightCm).toBeCloseTo(175.26, 10);
    expect(r.weightKg).toBeCloseTo(154 * KG_PER_LB, 10);
    // 5 ft 9 in, 11 st 0 lb = 154 lb
    const uk = imperial(5, 9, 11, null);
    expect(uk).toEqual(r);
    // Feet alone: 6 ft = 72 in
    const six = imperial(6, null, null, 180);
    expect(six.status === "ok" && six.heightCm).toBeCloseTo(182.88, 10);
  });

  it("refuses imperial numbers outside a human range", () => {
    expect(imperial(9, 0, null, 160)).toMatchObject({ error: "height-range" });
    expect(imperial(5, 9, null, 1500)).toMatchObject({ error: "weight-range" });
    expect(imperial(1, 0, null, 160)).toMatchObject({ error: "height-range" });
  });
});

describe("healthyRange", () => {
  it("ends where the displayed class changes", () => {
    // 170 cm, 72.1 kg shows 24.9 "normal", so the range must reach 72.1, not stop at 72.
    expect(calculateBmi(72.1, 170)).toMatchObject({ bmi: 24.9, category: "normal" });
    expect(healthyRange(170)).toEqual({ min: 53.4, max: 72.1 });
    for (let h = 140; h <= 210; h += 0.5) {
      for (const scale of ["who", "lower"] as const) {
        const kg = healthyRange(h, scale) as { min: number; max: number };
        const cls = (w: number) => classify(shownBmi(w, h), scale);
        expect(cls(kg.min)).toBe("normal");
        expect(cls(Number((kg.min - 0.1).toFixed(1)))).toBe("thinness-mild");
        expect(cls(kg.max)).toBe("normal");
        expect(cls(Number((kg.max + 0.1).toFixed(1)))).toBe("overweight");
        const lb = healthyRange(h, scale, "lb") as { min: number; max: number };
        expect(Number.isInteger(lb.min) && Number.isInteger(lb.max)).toBe(true);
        expect(cls(lbsToKg(lb.min))).toBe("normal");
        expect(cls(lbsToKg(lb.min - 1))).toBe("thinness-mild");
        expect(cls(lbsToKg(lb.max))).toBe("normal");
        expect(cls(lbsToKg(lb.max + 1))).toBe("overweight");
      }
    }
  });

  it("returns null for a height that is not a number", () => {
    expect(healthyRange(0)).toBeNull();
    expect(healthyRange(Number.NaN)).toBeNull();
  });

  it("says how much to lose or gain to reach the range", () => {
    const r = { min: 56.6, max: 76.4 };
    expect(toHealthyRange(90, r)).toBeCloseTo(-13.6, 10);
    expect(toHealthyRange(50, r)).toBeCloseTo(6.6, 10);
    expect(toHealthyRange(70, r)).toBe(0);
    expect(toHealthyRange(76.4, r)).toBe(0);
  });
});

describe("scaleRows", () => {
  it("lists the classes with their displayed spans", () => {
    expect(scaleRows("who")).toEqual([
      { cls: "thinness-severe", from: null, to: 15.9 },
      { cls: "thinness-moderate", from: 16, to: 16.9 },
      { cls: "thinness-mild", from: 17, to: 18.4 },
      { cls: "normal", from: 18.5, to: 24.9 },
      { cls: "overweight", from: 25, to: 29.9 },
      { cls: "obese-1", from: 30, to: 34.9 },
      { cls: "obese-2", from: 35, to: 39.9 },
      { cls: "obese-3", from: 40, to: null },
    ]);
    expect(scaleRows("lower").slice(3, 6)).toEqual([
      { cls: "normal", from: 18.5, to: 22.9 },
      { cls: "overweight", from: 23, to: 27.4 },
      { cls: "obese-1", from: 27.5, to: 32.4 },
    ]);
  });
});

describe("unit helpers", () => {
  it("converts pounds and feet/inches exactly", () => {
    expect(lbsToKg(1)).toBe(0.45359237);
    expect(lbsToKg(154)).toBeCloseTo(69.853, 3);
    expect(feetInchesToCm(5, 9)).toBeCloseTo(175.26, 10); // 69 in * 2.54
    expect(feetInchesToCm(0, 0)).toBe(0);
  });
});
