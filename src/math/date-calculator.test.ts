import { describe, expect, it } from "vitest";
import { isWeekendDay, isWorkingDay, parseIsoDate, toIsoDate } from "./_work-calendar.js";
import { type HolidayCalendar, MAX_OFFSET_PART, calculateDate } from "./date-calculator.js";

/** Day-by-day reference for business-day stepping. */
function walk(start: string, count: number, step: 1 | -1, calendar: HolidayCalendar) {
  let utc = parseIsoDate(start) ?? 0;
  let weekends = 0;
  let holidays = 0;
  for (let moved = 0; moved < count; ) {
    utc += step * 86_400_000;
    if (isWorkingDay(utc, calendar)) moved += 1;
    else if (isWeekendDay(utc)) weekends += 1;
    else holidays += 1;
  }
  return { date: toIsoDate(utc), weekends, holidays };
}

describe("calculateDate", () => {
  it("adds plain days (30/60/90 days from a date)", () => {
    // 2024-01-15 + 30 = 2024-02-14 ; + 90 = 2024-04-14 (Feb 2024 has 29 days)
    expect(calculateDate("2024-01-15", { days: 30 }).date).toBe("2024-02-14");
    expect(calculateDate("2024-01-15", { days: 90 }).date).toBe("2024-04-14");
    const r = calculateDate("2024-01-15", { days: 30 });
    expect(r.totalDaysOffset).toBe(30);
    expect(r.startDayOfWeek).toBe(1); // Monday
    expect(r.dayOfWeek).toBe(3); // Wednesday
  });

  it("subtracts weeks and days", () => {
    expect(calculateDate("2024-03-01", { weeks: 1, days: 1 }, "subtract").date).toBe("2024-02-22");
    expect(calculateDate("2024-03-01", { days: 1 }, "subtract").totalDaysOffset).toBe(-1);
  });

  it("clamps month arithmetic to the end of the target month", () => {
    expect(calculateDate("2024-01-31", { months: 1 }).date).toBe("2024-02-29");
    expect(calculateDate("2023-01-31", { months: 1 }).date).toBe("2023-02-28");
    expect(calculateDate("2024-02-29", { years: 1 }).date).toBe("2025-02-28");
    expect(calculateDate("2024-03-31", { months: 1 }, "subtract").date).toBe("2024-02-29");
  });

  it("applies months before days", () => {
    // 2024-01-30 + 1 month = 2024-02-29, + 1 day = 2024-03-01
    expect(calculateDate("2024-01-30", { months: 1, days: 1 }).date).toBe("2024-03-01");
  });

  it("reports day of year, ISO week, leap year and days left", () => {
    const r = calculateDate("2024-12-31", {});
    expect(r.dayOfYear).toBe(366);
    expect(r.isLeapYear).toBe(true);
    expect(r.daysLeftInYear).toBe(0);
    // 2024-12-31 is a Tuesday in ISO week 1 of 2025
    expect(r.isoWeek).toBe(1);
    expect(r.isoWeekYear).toBe(2025);
    // 2021-01-01 (Friday) belongs to ISO week 53 of 2020
    const jan = calculateDate("2021-01-01", {});
    expect(jan.isoWeek).toBe(53);
    expect(jan.isoWeekYear).toBe(2020);
    expect(calculateDate("1900-03-01", {}).isLeapYear).toBe(false);
    expect(calculateDate("2000-03-01", {}).isLeapYear).toBe(true);
  });

  it("counts business days and the weekends skipped", () => {
    // Friday 2024-11-15 + 1 business day = Monday 2024-11-18
    const r = calculateDate("2024-11-15", { days: 1 }, "add", true);
    expect(r.date).toBe("2024-11-18");
    expect(r.weekendDaysSkipped).toBe(2);
    expect(r.isWeekend).toBe(false);
    // + 1 business week = 5 weekdays: Fri -> next Fri
    expect(calculateDate("2024-11-15", { weeks: 1 }, "add", true).date).toBe("2024-11-22");
    // Monday - 1 business day = previous Friday
    expect(calculateDate("2024-11-18", { days: 1 }, "subtract", true).date).toBe("2024-11-15");
  });

  it("counts working days from a weekend start the way WORKDAY does", () => {
    // Saturday 2026-12-26: +1 working day is Monday 28, +5 is Friday 2027-01-01
    expect(calculateDate("2026-12-26", { days: 1 }, "add", true).date).toBe("2026-12-28");
    expect(calculateDate("2026-12-26", { days: 5 }, "add", true).date).toBe("2027-01-01");
    // Saturday − 1 working day is the Friday before
    expect(calculateDate("2026-12-26", { days: 1 }, "subtract", true).date).toBe("2026-12-25");
    // Sunday + 1 is Monday; the start date itself is never counted or skipped
    const sun = calculateDate("2026-12-27", { days: 1 }, "add", true);
    expect(sun.date).toBe("2026-12-28");
    expect(sun.weekendDaysSkipped).toBe(0);
    const r = calculateDate("2024-11-16", { days: 1 }, "add", true);
    expect(r.date).toBe("2024-11-18");
    expect(r.weekendDaysSkipped).toBe(1);
  });

  it("skips the holidays of the chosen calendar in business-day mode", () => {
    // Wed 2026-12-30 + 1 working day in Russia: 31 Dec and 1–10 Jan are days off
    const ru = calculateDate("2026-12-30", { days: 1 }, "add", true, "ru");
    expect(ru.date).toBe("2027-01-11");
    expect(ru.holidaysSkipped).toBe(7); // 31 Dec, 1, 4, 5, 6, 7, 8 Jan
    expect(ru.weekendDaysSkipped).toBe(4);
    // Working Saturday 20 Feb 2027 counts as a working day
    expect(calculateDate("2027-02-19", { days: 1 }, "add", true, "ru").date).toBe("2027-02-20");
    const step = (iso: string) => calculateDate(iso, { days: 1 }, "add", true, "ru").date;
    expect(step("2025-02-21")).toBe("2025-02-24");
    expect(step("2025-03-07")).toBe("2025-03-10");
    expect(step("2025-05-07")).toBe("2025-05-12");
    expect(step("2025-06-11")).toBe("2025-06-16");
    // Wed 2026-11-25 + 1 US business day skips Thanksgiving (Thu 26)
    expect(calculateDate("2026-11-25", { days: 1 }, "add", true, "us").date).toBe("2026-11-27");
    expect(calculateDate("2026-11-25", { days: 1 }, "add", true, "none").date).toBe("2026-11-26");
  });

  it("says when a date lands on a day off and names the next working day", () => {
    // 10 days from 25 Dec 2026 end on Monday 4 Jan 2027, a Russian holiday
    const r = calculateDate("2026-12-25", { days: 10 }, "add", false, "ru");
    expect(r.date).toBe("2027-01-04");
    expect(r.isDayOff).toBe(true);
    expect(r.isHoliday).toBe(true);
    expect(r.nextWorkingDate).toBe("2027-01-11");
    const plain = calculateDate("2026-12-25", { days: 10 }, "add", false, "none");
    expect(plain.isDayOff).toBe(false);
    expect(plain.nextWorkingDate).toBe("2027-01-04");
    const sat = calculateDate("2026-12-26", {}, "add", false, "none");
    expect(sat.isDayOff).toBe(true);
    expect(sat.nextWorkingDate).toBe("2026-12-28");
  });

  it("reports when the calendar has no data for the result year", () => {
    expect(calculateDate("2026-06-01", { years: 5 }, "add", false, "ru").calendarGap).toBe(true);
    expect(calculateDate("2026-06-01", { days: 5 }, "add", true, "ru").calendarGap).toBe(false);
    expect(calculateDate("2020-06-01", { days: 5 }, "add", true, "none").calendarGap).toBe(false);
  });

  it("leaves a weekend date alone for a zero business-day offset", () => {
    const r = calculateDate("2024-11-16", {}, "add", true);
    expect(r.date).toBe("2024-11-16");
    expect(r.isWeekend).toBe(true);
    expect(r.weekendDaysSkipped).toBe(0);
  });

  it("rejects fractions and values above the limit instead of changing them", () => {
    const frac = calculateDate("2024-01-01", { days: 1.5 });
    expect(frac).toMatchObject({ isValid: false, error: "not-integer", errorField: "days" });
    expect(calculateDate("2024-01-01", { weeks: Number.NaN }).error).toBe("not-integer");
    const big = calculateDate("2024-01-01", { days: 100_000_000 });
    expect(big).toMatchObject({ isValid: false, error: "too-large", errorField: "days" });
    expect(calculateDate("2024-01-01", { days: MAX_OFFSET_PART }).isValid).toBe(true);
    expect(calculateDate("2024-01-01", { days: -MAX_OFFSET_PART }).isValid).toBe(true);
  });

  it("handles start dates in the first century", () => {
    expect(calculateDate("0001-01-01", { days: 1 }).date).toBe("0001-01-02");
    expect(calculateDate("0099-12-31", { days: 1 }).date).toBe("0100-01-01");
    expect(calculateDate("0001-01-01", { days: 1 }, "subtract").error).toBe("out-of-range");
  });

  it("rejects invalid dates and results outside years 1–9999", () => {
    for (const d of ["", "2024-02-30", "2023-02-29", "2024-13-01", "24-01-01", "2024/01/01"]) {
      expect(calculateDate(d, { days: 1 }).isValid).toBe(false);
    }
    expect(calculateDate("9999-12-31", { days: 1 }).error).toBe("out-of-range");
    expect(calculateDate("2024-01-01", { years: 9999 }).error).toBe("out-of-range");
    expect(calculateDate("2024-02-30", { days: 1 }).error).toBe("invalid-start");
  });

  it("returns a fresh empty object each time", () => {
    const a = calculateDate("bad", {});
    a.date = "mutated";
    expect(calculateDate("bad", {}).date).toBe("");
  });

  it("matches a day-by-day walk for long business-day steps in every calendar", () => {
    const calendars: HolidayCalendar[] = ["none", "us", "ru"];
    const starts = ["2024-12-28", "2025-02-21", "2026-12-26", "2027-06-30", "2027-12-31"];
    for (const calendar of calendars) {
      for (const start of starts) {
        for (const count of [31, 37, 250, 1_000, 4_321]) {
          for (const direction of ["add", "subtract"] as const) {
            const r = calculateDate(start, { days: count }, direction, true, calendar);
            const ref = walk(start, count, direction === "add" ? 1 : -1, calendar);
            expect([r.date, r.weekendDaysSkipped, r.holidaysSkipped]).toEqual([
              ref.date,
              ref.weekends,
              ref.holidays,
            ]);
          }
        }
      }
    }
  });

  it("steps the largest business-day offset without walking every day", () => {
    const offset = { weeks: MAX_OFFSET_PART, days: MAX_OFFSET_PART };
    const t = performance.now();
    const r = calculateDate("2026-12-26", offset, "add", true, "us");
    const back = calculateDate(r.date, offset, "subtract", true, "us");
    expect(performance.now() - t).toBeLessThan(300);
    expect(r.isValid).toBe(true);
    // Back from the result: the last working day before the Saturday, Christmas Day excluded
    expect(back.date).toBe("2026-12-24");
    expect(calculateDate("9000-01-01", offset, "add", true).error).toBe("out-of-range");
    expect(calculateDate("0500-01-01", offset, "subtract", true).error).toBe("out-of-range");
  });
});
