import { describe, expect, it } from "vitest";
import {
  RU_CALENDAR,
  countWorkingDays,
  isWorkingDay,
  nextWorkingDay,
  parseIsoDate,
  toIsoDate,
  usFederalHolidays,
  utcDate,
} from "./_work-calendar.js";
import { RU_PRODUCTION_CALENDAR } from "./salary-to-hourly-calculator.js";

const d = (iso: string): number => {
  const utc = parseIsoDate(iso);
  if (utc === null) throw new Error(`bad date ${iso}`);
  return utc;
};

const yearSpan = (year: number) => {
  const start = d(`${year}-01-01`);
  const end = d(`${year + 1}-01-01`);
  return { start, days: Math.round((end - start) / 86_400_000) };
};

describe("dates before year 100", () => {
  it("parses and prints years 0001–0099 without mapping them to 19xx", () => {
    expect(toIsoDate(d("0001-01-01"))).toBe("0001-01-01");
    expect(toIsoDate(d("0099-12-31"))).toBe("0099-12-31");
    expect(new Date(utcDate(50, 1, 29)).getUTCDate()).toBe(1); // 50 is not a leap year
    expect(parseIsoDate("0000-01-01")).toBeNull();
  });
});

describe("Russian production calendar", () => {
  it("has 247 working days in 2025, 2026 and 2027, matching the payroll norms", () => {
    for (const year of [2025, 2026, 2027]) {
      const { start, days } = yearSpan(year);
      expect(countWorkingDays(start, days, "ru").workingDays).toBe(247);
    }
    for (const [year, norm] of Object.entries(RU_PRODUCTION_CALENDAR)) {
      const { start, days } = yearSpan(Number(year));
      expect(countWorkingDays(start, days, "ru").workingDays).toBe(norm.workingDays);
    }
  });

  it("matches the official working days of every month of 2025 and 2026", () => {
    const official: Record<number, number[]> = {
      2025: [17, 20, 21, 22, 18, 19, 23, 21, 22, 23, 19, 22],
      2026: [15, 19, 21, 22, 19, 21, 23, 21, 22, 22, 20, 22],
    };
    for (const [year, months] of Object.entries(official)) {
      const counted = months.map((_, m) => {
        const start = utcDate(Number(year), m, 1);
        const days = Math.round((utcDate(Number(year), m + 1, 1) - start) / 86_400_000);
        return countWorkingDays(start, days, "ru").workingDays;
      });
      expect(counted).toEqual(months);
    }
  });

  it("applies every 2025 move of decree No. 1335, not the automatic Monday rule", () => {
    expect(RU_CALENDAR[2025]?.moves).toEqual([
      { from: "2025-01-04", to: "2025-05-02" },
      { from: "2025-01-05", to: "2025-12-31" },
      { from: "2025-02-23", to: "2025-05-08" },
      { from: "2025-03-08", to: "2025-06-13" },
      { from: "2025-11-01", to: "2025-11-03" },
    ]);
    for (const iso of ["2025-02-24", "2025-03-10"]) expect(isWorkingDay(d(iso), "ru")).toBe(true);
    for (const iso of ["2025-05-08", "2025-06-13"]) expect(isWorkingDay(d(iso), "ru")).toBe(false);
  });

  it("lists only weekday days off and weekend working days", () => {
    for (const data of Object.values(RU_CALENDAR)) {
      for (const iso of data.daysOff) expect([0, 6]).not.toContain(new Date(d(iso)).getUTCDay());
      for (const iso of data.workingWeekends) {
        expect([0, 6]).toContain(new Date(d(iso)).getUTCDay());
      }
      for (const move of data.moves) expect(data.daysOff).toContain(move.to);
    }
  });

  it("treats moved days off and working Saturdays as the decrees set them", () => {
    expect(isWorkingDay(d("2026-01-09"), "ru")).toBe(false); // moved from 3 January
    expect(isWorkingDay(d("2026-12-31"), "ru")).toBe(false); // moved from 4 January
    expect(isWorkingDay(d("2027-02-20"), "ru")).toBe(true); // a working Saturday
    expect(isWorkingDay(d("2027-02-22"), "ru")).toBe(false);
    expect(isWorkingDay(d("2025-11-01"), "ru")).toBe(true);
    expect(isWorkingDay(d("2025-11-03"), "ru")).toBe(false);
    expect(isWorkingDay(d("2026-01-09"), "none")).toBe(true);
  });

  it("moves a deadline on a day off to the next working day", () => {
    expect(toIsoDate(nextWorkingDay(d("2027-01-04"), "ru"))).toBe("2027-01-11");
    expect(toIsoDate(nextWorkingDay(d("2027-01-04"), "none"))).toBe("2027-01-04");
    expect(toIsoDate(nextWorkingDay(d("2026-12-26"), "none"))).toBe("2026-12-28");
  });

  it("flags spans that reach years without data and counts only Sat/Sun off there", () => {
    const span = yearSpan(2024);
    const r = countWorkingDays(span.start, span.days, "ru");
    expect(r.partlyUncovered).toBe(true);
    expect(r.workingDays).toBe(countWorkingDays(span.start, span.days, "none").workingDays);
    expect(countWorkingDays(d("2026-01-01"), 365, "ru").partlyUncovered).toBe(false);
  });
});

describe("US federal holidays", () => {
  it("computes the floating Mondays and Thursdays", () => {
    const h = Object.fromEntries(usFederalHolidays(2026).map((x) => [x.name, x.date]));
    expect(h["Martin Luther King Jr. Day"]).toBe("2026-01-19");
    expect(h["Washington's Birthday"]).toBe("2026-02-16");
    expect(h["Memorial Day"]).toBe("2026-05-25");
    expect(h["Labor Day"]).toBe("2026-09-07");
    expect(h["Columbus Day"]).toBe("2026-10-12");
    expect(h["Thanksgiving Day"]).toBe("2026-11-26");
  });

  it("observes Saturday holidays on Friday and Sunday holidays on Monday", () => {
    const h2026 = Object.fromEntries(usFederalHolidays(2026).map((x) => [x.name, x.date]));
    expect(h2026["Independence Day"]).toBe("2026-07-03"); // 4 July 2026 is a Saturday
    const h2022 = Object.fromEntries(usFederalHolidays(2022).map((x) => [x.name, x.date]));
    expect(h2022["New Year's Day"]).toBe("2021-12-31"); // 1 January 2022 is a Saturday
    expect(h2022["Juneteenth National Independence Day"]).toBe("2022-06-20"); // Sunday
    expect(isWorkingDay(d("2021-12-31"), "us")).toBe(false);
  });

  it("adds Juneteenth from 2021 and covers years from 1986", () => {
    expect(usFederalHolidays(2020)).toHaveLength(10);
    expect(usFederalHolidays(2021)).toHaveLength(11);
    expect(usFederalHolidays(1985)).toHaveLength(0);
  });

  it("counts working days of a year with the observed holidays", () => {
    // 2027: 261 weekdays − 11 holidays − Fri 31 Dec 2027 (New Year's Day 2028 is a Saturday)
    const { start, days } = yearSpan(2027);
    const r = countWorkingDays(start, days, "us");
    expect(r.holidays).toBe(12);
    expect(r.workingDays).toBe(249);
  });

  it("stays fast over thousands of years", () => {
    const t = performance.now();
    const r = countWorkingDays(d("1990-01-01"), 2_900_000, "us");
    expect(r.workingDays).toBeGreaterThan(0);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});
