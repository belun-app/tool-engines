import { afterEach, describe, expect, it, vi } from "vitest";
import {
  calculateAge,
  dayNumber,
  daysInMonth,
  isLeapYear,
  parseIsoDate,
  todayIso,
  weekdayOf,
} from "./age-calculator.js";

/** Day count from the UTC epoch, as an independent cross-check of `dayNumber`. */
const utcDays = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86400000;

describe("calendar helpers", () => {
  it("dayNumber agrees with Date.UTC across centuries", () => {
    for (const s of ["1583-01-01", "1700-03-01", "1899-12-31", "1970-01-01", "2000-02-29"]) {
      const p = parseIsoDate(s);
      expect(p).not.toBeNull();
      if (p) expect(dayNumber(p.y, p.m, p.d)).toBe(utcDays(s));
    }
    expect(dayNumber(9999, 12, 31)).toBe(utcDays("9999-12-31"));
  });

  it("knows leap years and month lengths", () => {
    expect([1900, 2000, 2024, 2026].map(isLeapYear)).toEqual([false, true, true, false]);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
  });

  it("weekdayOf: 0 = Sunday", () => {
    expect(weekdayOf(1970, 1, 1)).toBe(4); // Thursday
    expect(weekdayOf(1990, 5, 15)).toBe(2); // Tuesday
    expect(weekdayOf(1850, 1, 1)).toBe(new Date(Date.UTC(1850, 0, 1)).getUTCDay());
  });

  it("parseIsoDate refuses impossible dates", () => {
    expect(parseIsoDate("2023-02-29")).toBeNull();
    expect(parseIsoDate("2023-13-01")).toBeNull();
    expect(parseIsoDate("2023-1-01")).toBeNull();
    expect(parseIsoDate(20230101)).toBeNull();
  });
});

describe("calculateAge", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("computes years, months, days and the totals (hand-calculated)", () => {
    // 1990-05-15 + 33 y = 2023-05-15, + 9 m = 2024-02-15, + 24 d (Feb 2024 has 29) = 2024-03-10
    const r = calculateAge("1990-05-15", "2024-03-10");
    expect(r).toMatchObject({ years: 33, months: 9, days: 24, totalMonths: 405 });
    expect(r.totalDays).toBe(utcDays("2024-03-10") - utcDays("1990-05-15"));
    expect(r.totalDays).toBe(12353);
    expect(r.totalWeeks).toBe(1764);
    expect(r.weekDays).toBe(5);
    expect(r.bornWeekday).toBe(2);
    expect(r.asOf).toBe("2024-03-10");
    // 21 days left in March + 30 April + 15 May = 66
    expect(r.nextBirthday).toEqual({
      date: "2024-05-15",
      days: 66,
      turns: 34,
      weekday: 3,
      moved: false,
    });
  });

  it("counts the next birthday as today on the birthday", () => {
    const r = calculateAge("2000-06-01", "2020-06-01");
    expect(r).toMatchObject({ years: 20, months: 0, days: 0 });
    expect(r.nextBirthday).toMatchObject({ date: "2020-06-01", days: 0, turns: 20 });
  });

  it("the day before a birthday is one day before the next year", () => {
    const r = calculateAge("1990-05-15", "2026-05-14");
    expect(r).toMatchObject({ years: 35, months: 11, days: 29 });
    expect(r.nextBirthday).toMatchObject({ days: 1, turns: 36 });
  });

  it("a birth today is 0 days old, not an error, and the next birthday is in a year", () => {
    const r = calculateAge("2024-01-01", "2024-01-01");
    expect(r).toMatchObject({ years: 0, months: 0, days: 0, totalDays: 0 });
    expect(r).not.toHaveProperty("error");
    expect(r.bornWeekday).toBe(1);
    expect(r.nextBirthday).toMatchObject({ date: "2025-01-01", days: 366, turns: 1 });
  });

  // Regression: the age and the countdown used different 29 February rules.
  it("29 February, default rule: the age and the countdown both use 28 February", () => {
    const feb28 = calculateAge("2000-02-29", "2026-02-28");
    expect(feb28).toMatchObject({ years: 26, months: 0, days: 0 });
    expect(feb28.nextBirthday).toMatchObject({
      date: "2026-02-28",
      days: 0,
      turns: 26,
      moved: true,
    });

    const mar1 = calculateAge("2000-02-29", "2026-03-01");
    expect(mar1).toMatchObject({ years: 26, months: 0, days: 1 });
    expect(mar1.nextBirthday).toMatchObject({ date: "2027-02-28", days: 364, turns: 27 });

    const feb27 = calculateAge("2000-02-29", "2026-02-27");
    expect(feb27).toMatchObject({ years: 25, months: 11, days: 29 });
    expect(feb27.nextBirthday).toMatchObject({ date: "2026-02-28", days: 1 });

    // In a leap year the real date is the birthday.
    const leap = calculateAge("2000-02-29", "2028-02-28");
    expect(leap.years).toBe(27);
    expect(leap.nextBirthday).toMatchObject({ date: "2028-02-29", days: 1, moved: false });
  });

  it("29 February, next-day rule: the age and the countdown both use 1 March", () => {
    const opt = { missingDay: "next-day" } as const;
    const feb28 = calculateAge("2000-02-29", "2026-02-28", opt);
    expect(feb28).toMatchObject({ years: 25, months: 11, days: 30 });
    expect(feb28.nextBirthday).toMatchObject({ date: "2026-03-01", days: 1, turns: 26 });

    const mar1 = calculateAge("2000-02-29", "2026-03-01", opt);
    expect(mar1).toMatchObject({ years: 26, months: 0, days: 0 });
    expect(mar1.nextBirthday).toMatchObject({ date: "2026-03-01", days: 0, moved: true });
  });

  it("applies the same rule to a 31st in a short month", () => {
    // 2000-01-31 -> 2000-03-01: one month (to 29 Feb, last day) + 1 day
    expect(calculateAge("2000-01-31", "2000-03-01")).toMatchObject({
      years: 0,
      months: 1,
      days: 1,
      totalDays: 30,
    });
    // next-day: the first monthly anniversary is 1 March itself
    expect(calculateAge("2000-01-31", "2000-03-01", { missingDay: "next-day" })).toMatchObject({
      months: 1,
      days: 0,
    });
    // 31 March -> 30 April is a month under the default rule, not under next-day
    expect(calculateAge("2026-03-31", "2026-04-30")).toMatchObject({ months: 1, days: 0 });
    expect(calculateAge("2026-03-31", "2026-04-30", { missingDay: "next-day" })).toMatchObject({
      months: 0,
      days: 30,
    });
  });

  // Regression: year 0090 was read as 1990-ish by `new Date(90, …)`.
  it("refuses years before 1583 instead of mixing them with the 1900s", () => {
    expect(calculateAge("0090-06-01", "2026-12-24").error).toBe("before-gregorian");
    expect(calculateAge("1582-12-31", "2026-12-24").error).toBe("before-gregorian");
  });

  it("counts old dates exactly (no two-digit year shift)", () => {
    const r = calculateAge("1850-06-01", "2026-12-24");
    expect(r).toMatchObject({ years: 176, months: 6, days: 23 });
    expect(r.totalDays).toBe(utcDays("2026-12-24") - utcDays("1850-06-01"));
    expect(r.bornWeekday).toBe(new Date(Date.UTC(1850, 5, 1)).getUTCDay());
  });

  it("handles the far end of the date range", () => {
    const r = calculateAge("1583-01-01", "9999-12-31");
    expect(r.years).toBe(8416);
    expect(r.totalDays).toBe(utcDays("9999-12-31") - utcDays("1583-01-01"));
    expect(r.nextBirthday.date).toBe("10000-01-01");
  });

  it("returns zeros and an error code for a future birth date or a bad format", () => {
    expect(calculateAge("2030-01-01", "2024-01-01")).toMatchObject({
      years: 0,
      totalDays: 0,
      asOf: "",
      error: "birthdate-after-reference",
    });
    expect(calculateAge("", "2024-01-01").error).toBe("invalid-birthdate");
    expect(calculateAge("15.05.1990", "2024-01-01").error).toBe("invalid-birthdate");
    expect(calculateAge("1990-5-15", "2024-01-01").error).toBe("invalid-birthdate");
    expect(calculateAge("2023-02-30", "2024-01-01").error).toBe("invalid-birthdate");
  });

  it("has no error field on success", () => {
    expect(calculateAge("1990-05-15", "2024-03-10")).not.toHaveProperty("error");
  });

  it("does not crash on non-string input", () => {
    expect(calculateAge(undefined as unknown as string, "2024-01-01").error).toBe(
      "invalid-birthdate",
    );
    expect(calculateAge("1990-05-15", 20240101 as unknown as string).error).toBe(
      "invalid-reference-date",
    );
  });

  it("defaults the reference date to today in local time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2024, 2, 10, 12, 0, 0));
    expect(todayIso()).toBe("2024-03-10");
    expect(calculateAge("1990-05-15").years).toBe(33);
    expect(calculateAge("1990-05-15", "").asOf).toBe("2024-03-10");
  });

  it("reports a malformed or impossible reference date instead of using today", () => {
    expect(calculateAge("1990-05-15", "garbage").error).toBe("invalid-reference-date");
    expect(calculateAge("1990-05-15", "2024-02-30").error).toBe("invalid-reference-date");
  });

  it("every day of four years: months + days add up and the countdown matches the age", () => {
    for (const rule of ["last-day", "next-day"] as const) {
      for (const birth of ["2000-02-29", "1999-01-31", "1990-05-15"]) {
        for (let t = utcDays("2027-01-01"); t < utcDays("2031-01-01"); t++) {
          const ref = new Date(t * 86400000).toISOString().slice(0, 10);
          const r = calculateAge(birth, ref, { missingDay: rule });
          expect(r.years * 12 + r.months).toBe(r.totalMonths);
          expect(r.totalWeeks * 7 + r.weekDays).toBe(r.totalDays);
          // The countdown hits 0 exactly when the age has just turned a whole year.
          const turned = r.months === 0 && r.days === 0;
          expect(r.nextBirthday.days === 0).toBe(turned);
          expect(r.nextBirthday.turns).toBe(turned ? r.years : r.years + 1);
        }
      }
    }
  });
});
