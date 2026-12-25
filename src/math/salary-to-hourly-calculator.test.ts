import { describe, expect, it } from "vitest";
import {
  type SalaryInput,
  calculateSalary,
  periodsPerYear,
  ruCalendarHourly,
  ruCalendarYear,
  ruNormHours,
} from "./salary-to-hourly-calculator.js";

const base: SalaryInput = {
  amount: 52_000,
  period: "annual",
  hoursPerWeek: 40,
  daysPerWeek: 5,
  holidaysPerYear: 0,
  vacationDaysPerYear: 0,
};

describe("periodsPerYear", () => {
  it("uses the 52-week payroll calendar", () => {
    expect(periodsPerYear("hourly", 40, 5)).toBe(2080);
    expect(periodsPerYear("daily", 40, 5)).toBe(260);
    expect(periodsPerYear("weekly", 40, 5)).toBe(52);
    expect(periodsPerYear("biweekly", 40, 5)).toBe(26);
    expect(periodsPerYear("semiMonthly", 40, 5)).toBe(24);
    expect(periodsPerYear("monthly", 40, 5)).toBe(12);
    expect(periodsPerYear("quarterly", 40, 5)).toBe(4);
    expect(periodsPerYear("annual", 40, 5)).toBe(1);
  });
});

describe("calculateSalary", () => {
  it("converts $52,000 a year to $25 an hour", () => {
    // 52000 / 2080 = 25 ; / 260 = 200 ; / 52 = 1000 ; / 26 = 2000 ; / 24 = 2166.67 ; / 12 = 4333.33
    const r = calculateSalary(base);
    expect(r.valid).toBe(true);
    expect(r.unadjusted).toEqual({
      hourly: 25,
      daily: 200,
      weekly: 1000,
      biweekly: 2000,
      semiMonthly: 2166.67,
      monthly: 4333.33,
      quarterly: 13_000,
      annual: 52_000,
    });
    expect(r.adjusted).toEqual(r.unadjusted);
    expect(r.workedFraction).toBe(1);
    expect(r.effectiveHourlyPaidLeave).toBe(25);
    expect(r.dayValue).toBe(200);
  });

  it("converts an hourly rate up to an annual salary", () => {
    // $30/h * 37.5 h * 52 = 58 500
    const r = calculateSalary({ ...base, amount: 30, period: "hourly", hoursPerWeek: 37.5 });
    expect(r.unadjusted.annual).toBe(58_500);
    expect(r.unadjusted.hourly).toBe(30);
  });

  it("adjusts for unpaid holidays and vacation", () => {
    // 10 holidays + 15 vacation = 25 of 260 days -> worked fraction 235/260
    const r = calculateSalary({ ...base, holidaysPerYear: 10, vacationDaysPerYear: 15 });
    expect(r.scheduledDays).toBe(260);
    expect(r.daysOff).toBe(25);
    expect(r.workedDays).toBe(235);
    expect(r.workedFraction).toBeCloseTo(235 / 260, 12);
    // 52000 * 235/260 = 47000
    expect(r.adjusted.annual).toBe(47_000);
    expect(r.workedHours).toBe(1880); // 2080 * 235/260
    // paid leave: 52000 / 1880 = 27.66
    expect(r.effectiveHourlyPaidLeave).toBe(27.66);
  });

  it("caps days off at the scheduled year", () => {
    const r = calculateSalary({ ...base, vacationDaysPerYear: 400 });
    expect(r.workedDays).toBe(0);
    expect(r.adjusted.annual).toBe(0);
    expect(r.effectiveHourlyPaidLeave).toBe(0);
  });

  it("ignores negative or NaN time off", () => {
    const r = calculateSalary({ ...base, holidaysPerYear: -5, vacationDaysPerYear: Number.NaN });
    expect(r.daysOff).toBe(0);
  });

  it("returns the invalid result for bad schedules or amounts", () => {
    for (const bad of [
      { ...base, amount: 0 },
      { ...base, amount: -1 },
      { ...base, hoursPerWeek: 0 },
      { ...base, hoursPerWeek: 169 },
      { ...base, daysPerWeek: 8 },
      { ...base, daysPerWeek: Number.NaN },
    ]) {
      const r = calculateSalary(bad);
      expect(r.valid).toBe(false);
      expect(r.unadjusted.hourly).toBe(0);
    }
  });

  it("names the field that makes the input invalid", () => {
    const cases: [Partial<SalaryInput>, string][] = [
      [{ amount: Number.NaN }, "amount"],
      [{ amount: 0 }, "amount"],
      [{ hoursPerWeek: 169 }, "hours"],
      [{ hoursPerWeek: Number.NaN }, "hours"],
      [{ daysPerWeek: 8 }, "days"],
      [{ daysPerWeek: 0 }, "days"],
      // 40 hours squeezed into one day is 40 hours a day.
      [{ hoursPerWeek: 40, daysPerWeek: 1 }, "hoursPerDay"],
    ];
    for (const [patch, error] of cases) {
      const r = calculateSalary({ ...base, ...patch });
      expect(r.valid).toBe(false);
      expect(r.error).toBe(error);
    }
    expect(calculateSalary(base).error).toBeUndefined();
    expect(calculateSalary({ ...base, hoursPerWeek: 24, daysPerWeek: 1 }).valid).toBe(true);
  });

  it("a worked example: $75,000, 10 holidays + 15 vacation days", () => {
    // $67,788 is the $36.06 rate with 25 unpaid days; to match the salary without paid
    // leave a contractor bills 75,000 / 1,880 = $39.89 an hour.
    const r = calculateSalary({
      ...base,
      amount: 75_000,
      holidaysPerYear: 10,
      vacationDaysPerYear: 15,
    });
    expect(r.unadjusted.hourly).toBe(36.06);
    expect(r.adjusted.annual).toBe(67_788.46);
    expect(r.adjusted.hourly).toBe(32.59);
    expect(r.workedHours).toBe(1880);
    expect(r.effectiveHourlyPaidLeave).toBe(39.89);
  });
});

describe("Russian production calendar", () => {
  it("annual norm matches the published 2026 and 2027 calendars", () => {
    expect(ruNormHours(2026, 40)).toBe(1972);
    expect(ruNormHours(2026, 36)).toBe(1774.4);
    expect(ruNormHours(2026, 24)).toBe(1181.6);
    expect(ruNormHours(2027, 40)).toBe(1972);
  });

  it("no norm for a year outside the table or a week over 40 hours", () => {
    expect(ruNormHours(2019, 40)).toBe(0);
    expect(ruNormHours(2026, 48)).toBe(0);
    expect(ruNormHours(2026, 0)).toBe(0);
  });

  it("120 000 ₽ a month is about 730 ₽ an hour by the 2026 norm, not 692", () => {
    expect(ruCalendarHourly(1_440_000, 2026, 40)).toBe(730.22);
    expect(ruCalendarHourly(1_440_000, 2026, 48)).toBe(0);
    expect(ruCalendarHourly(0, 2026, 40)).toBe(0);
  });

  it("picks the nearest year that has a calendar", () => {
    expect(ruCalendarYear(2026)).toBe(2026);
    expect(ruCalendarYear(2027)).toBe(2027);
    expect(ruCalendarYear(2031)).toBe(2027);
    expect(ruCalendarYear(2020)).toBe(2026);
  });
});
