/**
 * Calendar dates as UTC midnights, and working days under three calendars:
 *
 * - "none": Monday to Friday are working days, Saturday and Sunday are not.
 * - "us": Monday to Friday minus the US federal holidays of 5 U.S.C. 6103 as observed
 *   (a holiday on Saturday on the Friday before, by 6103(b); on Sunday on the Monday after,
 *   by Executive Order 11582).
 *   Juneteenth counts from 2021, the year it became a federal holiday; the rules before 1986
 *   (no Martin Luther King Jr. Day) are not modelled, so earlier years are not covered.
 * - "ru": the Russian production calendar for a five-day week (производственный календарь):
 *   the non-working holidays of art. 112 of the Labour Code, days off moved by the
 *   Government decrees and Saturdays made working days. Only the years whose decree is
 *   known are covered: 2025 (decree No. 1335 of 04.10.2024), 2026 (No. 1466 of 24.09.2025)
 *   and 2027 (No. 1187 of 17.09.2026).
 *
 * Outside the covered years a holiday calendar falls back to Monday to Friday, and the
 * callers report it, so a count is never silently wrong.
 */

export type HolidayCalendar = "none" | "us" | "ru";

export const MS_PER_DAY = 86_400_000;

/** UTC midnight for a calendar date; years 0–99 stay as they are (Date.UTC maps them to 19xx). */
export function utcDate(year: number, monthIndex: number, day: number): number {
  if (year >= 100) return Date.UTC(year, monthIndex, day);
  const date = new Date(0);
  date.setUTCFullYear(year, monthIndex, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

/** Parses yyyy-mm-dd (years 0001–9999) to a UTC midnight, or null for anything else. */
export function parseIsoDate(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1) return null;
  const utc = utcDate(year, month - 1, day);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1) return null;
  if (check.getUTCDate() !== day) return null;
  return utc;
}

export function toIsoDate(utc: number): string {
  const date = new Date(utc);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${String(date.getUTCFullYear()).padStart(4, "0")}-${month}-${day}`;
}

/**
 * Calendar month arithmetic with end-of-month clamping: 31 January plus one month is
 * 28 (or 29) February, never 3 March. Spreadsheet EDATE and art. 192 of the Russian Civil
 * Code end a month-long period the same way.
 */
export function addMonthsClamped(utc: number, count: number): number {
  const date = new Date(utc);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + count;
  const lastDayOfTarget = new Date(utcDate(year, month + 1, 0)).getUTCDate();
  return utcDate(year, month, Math.min(date.getUTCDate(), lastDayOfTarget));
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export const isWeekendDay = (utc: number): boolean => {
  const day = new Date(utc).getUTCDay();
  return day === 0 || day === 6;
};

/** Whole days since 1970-01-01; a cheap Set key for a UTC midnight. */
const dayKey = (utc: number): number => Math.round(utc / MS_PER_DAY);

// ---------------------------------------------------------------------------------------
// Russian production calendar
// ---------------------------------------------------------------------------------------

export interface RuCalendarYear {
  /** Non-working days that fall on Monday–Friday: holidays, moved holidays, moved days off. */
  daysOff: readonly string[];
  /** Saturdays or Sundays declared working days. */
  workingWeekends: readonly string[];
  /** Days off moved by the decree: from → to. */
  moves: readonly { from: string; to: string }[];
  /** The Government decree that set the moves. */
  decree: { en: string; ru: string };
}

export const RU_CALENDAR: Readonly<Record<number, RuCalendarYear>> = {
  2025: {
    daysOff: [
      "2025-01-01",
      "2025-01-02",
      "2025-01-03",
      "2025-01-06",
      "2025-01-07",
      "2025-01-08",
      "2025-05-01",
      "2025-05-02",
      "2025-05-08",
      "2025-05-09",
      "2025-06-12",
      "2025-06-13",
      "2025-11-03",
      "2025-11-04",
      "2025-12-31",
    ],
    workingWeekends: ["2025-11-01"],
    moves: [
      { from: "2025-01-04", to: "2025-05-02" },
      { from: "2025-01-05", to: "2025-12-31" },
      { from: "2025-02-23", to: "2025-05-08" },
      { from: "2025-03-08", to: "2025-06-13" },
      { from: "2025-11-01", to: "2025-11-03" },
    ],
    decree: {
      en: "Government decree No. 1335 of 4 October 2024",
      ru: "постановление Правительства РФ от 04.10.2024 № 1335",
    },
  },
  2026: {
    daysOff: [
      "2026-01-01",
      "2026-01-02",
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
      "2026-02-23",
      "2026-03-09",
      "2026-05-01",
      "2026-05-11",
      "2026-06-12",
      "2026-11-04",
      "2026-12-31",
    ],
    workingWeekends: [],
    moves: [
      { from: "2026-01-03", to: "2026-01-09" },
      { from: "2026-01-04", to: "2026-12-31" },
    ],
    decree: {
      en: "Government decree No. 1466 of 24 September 2025",
      ru: "постановление Правительства РФ от 24.09.2025 № 1466",
    },
  },
  2027: {
    daysOff: [
      "2027-01-01",
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
      "2027-01-07",
      "2027-01-08",
      "2027-02-22",
      "2027-02-23",
      "2027-03-08",
      "2027-05-03",
      "2027-05-10",
      "2027-06-14",
      "2027-11-04",
      "2027-11-05",
      "2027-12-31",
    ],
    workingWeekends: ["2027-02-20"],
    moves: [
      { from: "2027-01-02", to: "2027-11-05" },
      { from: "2027-01-03", to: "2027-12-31" },
      { from: "2027-02-20", to: "2027-02-22" },
    ],
    decree: {
      en: "Government decree No. 1187 of 17 September 2026",
      ru: "постановление Правительства РФ от 17.09.2026 № 1187",
    },
  },
};

const RU_YEARS = Object.keys(RU_CALENDAR).map(Number);
export const RU_FIRST_YEAR = Math.min(...RU_YEARS);
export const RU_LAST_YEAR = Math.max(...RU_YEARS);

const keysOf = (dates: readonly string[]): number[] =>
  dates.map((iso) => dayKey(parseIsoDate(iso) ?? 0));

const RU_DAYS_OFF = new Set(Object.values(RU_CALENDAR).flatMap((y) => keysOf(y.daysOff)));
const RU_WORKING_WEEKENDS = new Set(
  Object.values(RU_CALENDAR).flatMap((y) => keysOf(y.workingWeekends)),
);

// ---------------------------------------------------------------------------------------
// US federal holidays
// ---------------------------------------------------------------------------------------

export const US_FIRST_YEAR = 1986;

export interface UsHoliday {
  /** The observed date, yyyy-mm-dd (may fall in the previous year for 1 January). */
  date: string;
  name: string;
}

/** The n-th (1-based) given weekday of a month; n = -1 for the last one. */
function nthWeekday(year: number, monthIndex: number, weekday: number, n: number): number {
  if (n > 0) {
    const first = utcDate(year, monthIndex, 1);
    const shift = (weekday - new Date(first).getUTCDay() + 7) % 7;
    return first + (shift + (n - 1) * 7) * MS_PER_DAY;
  }
  const last = utcDate(year, monthIndex + 1, 0);
  const back = (new Date(last).getUTCDay() - weekday + 7) % 7;
  return last - back * MS_PER_DAY;
}

/**
 * Saturday → the Friday before (5 U.S.C. 6103(b)), Sunday → the Monday after (Executive
 * Order 11582).
 */
function observed(utc: number): number {
  const day = new Date(utc).getUTCDay();
  if (day === 6) return utc - MS_PER_DAY;
  if (day === 0) return utc + MS_PER_DAY;
  return utc;
}

/** The federal holidays of a year as observed (UTC midnights), in date order. */
function usHolidayList(year: number): { utc: number; name: string }[] {
  if (year < US_FIRST_YEAR) return [];
  const list: { utc: number; name: string }[] = [
    { utc: observed(utcDate(year, 0, 1)), name: "New Year's Day" },
    { utc: nthWeekday(year, 0, 1, 3), name: "Martin Luther King Jr. Day" },
    { utc: nthWeekday(year, 1, 1, 3), name: "Washington's Birthday" },
    { utc: nthWeekday(year, 4, 1, -1), name: "Memorial Day" },
    ...(year >= 2021
      ? [{ utc: observed(utcDate(year, 5, 19)), name: "Juneteenth National Independence Day" }]
      : []),
    { utc: observed(utcDate(year, 6, 4)), name: "Independence Day" },
    { utc: nthWeekday(year, 8, 1, 1), name: "Labor Day" },
    { utc: nthWeekday(year, 9, 1, 2), name: "Columbus Day" },
    { utc: observed(utcDate(year, 10, 11)), name: "Veterans Day" },
    { utc: nthWeekday(year, 10, 4, 4), name: "Thanksgiving Day" },
    { utc: observed(utcDate(year, 11, 25)), name: "Christmas Day" },
  ];
  return list.sort((a, b) => a.utc - b.utc);
}

/** The federal holidays of a year, as observed, in date order. */
export function usFederalHolidays(year: number): UsHoliday[] {
  return usHolidayList(year).map((h) => ({ date: toIsoDate(h.utc), name: h.name }));
}

const usCache = new Map<number, number[]>();

/**
 * UTC midnights of the federal holidays observed inside a calendar year: its own holidays
 * plus 31 December when the next New Year's Day falls on a Saturday.
 */
function usHolidaysInYear(year: number): number[] {
  let list = usCache.get(year);
  if (!list) {
    const start = utcDate(year, 0, 1);
    const end = utcDate(year + 1, 0, 1);
    list = [...usHolidayList(year), ...usHolidayList(year + 1)]
      .map((h) => h.utc)
      .filter((utc) => utc >= start && utc < end);
    usCache.set(year, list);
  }
  return list;
}

// ---------------------------------------------------------------------------------------
// Working days
// ---------------------------------------------------------------------------------------

/** Whether a calendar has holiday data for a year (the plain week covers every year). */
export function calendarCoversYear(calendar: HolidayCalendar, year: number): boolean {
  if (calendar === "ru") return year >= RU_FIRST_YEAR && year <= RU_LAST_YEAR;
  if (calendar === "us") return year >= US_FIRST_YEAR;
  return true;
}

/** True when the day is a holiday (non-working) that falls on Monday–Friday. */
export function isHoliday(utc: number, calendar: HolidayCalendar): boolean {
  if (calendar === "none" || isWeekendDay(utc)) return false;
  if (calendar === "ru") return RU_DAYS_OFF.has(dayKey(utc));
  return usHolidaysInYear(new Date(utc).getUTCFullYear()).includes(utc);
}

/** True for a Saturday or Sunday that the calendar makes a working day. */
export function isWorkingWeekend(utc: number, calendar: HolidayCalendar): boolean {
  return calendar === "ru" && RU_WORKING_WEEKENDS.has(dayKey(utc));
}

export function isWorkingDay(utc: number, calendar: HolidayCalendar): boolean {
  if (isWeekendDay(utc)) return isWorkingWeekend(utc, calendar);
  return !isHoliday(utc, calendar);
}

/** The day itself when it is a working day, else the next working day after it. */
export function nextWorkingDay(utc: number, calendar: HolidayCalendar): number {
  let current = utc;
  while (!isWorkingDay(current, calendar)) current += MS_PER_DAY;
  return current;
}

export interface WorkingDayCount {
  /** Working days in the span. */
  workingDays: number;
  /** Holidays on Monday–Friday in the span (0 for the plain week). */
  holidays: number;
  /** Saturdays or Sundays worked in the span. */
  workingWeekends: number;
  /** True when part of the span lies in a year the calendar has no data for. */
  partlyUncovered: boolean;
}

/** Mon–Fri days in [startUtc, startUtc + days) in O(1) plus at most 6 steps. */
export function countWeekdays(startUtc: number, days: number): number {
  const fullWeeks = Math.floor(days / 7);
  let weekdays = fullWeeks * 5;
  for (let i = fullWeeks * 7; i < days; i++) {
    if (!isWeekendDay(startUtc + i * MS_PER_DAY)) weekdays += 1;
  }
  return weekdays;
}

/**
 * Working days in the half-open span [startUtc, startUtc + days). Holidays are looked up per
 * year, so a span of thousands of years stays fast.
 */
export function countWorkingDays(
  startUtc: number,
  days: number,
  calendar: HolidayCalendar,
): WorkingDayCount {
  const weekdays = countWeekdays(startUtc, days);
  if (calendar === "none" || days <= 0) {
    return { workingDays: weekdays, holidays: 0, workingWeekends: 0, partlyUncovered: false };
  }
  const endUtc = startUtc + days * MS_PER_DAY; // exclusive
  const firstYear = new Date(startUtc).getUTCFullYear();
  const lastYear = new Date(endUtc - MS_PER_DAY).getUTCFullYear();
  const inSpan = (utc: number) => utc >= startUtc && utc < endUtc;

  let holidays = 0;
  let workingWeekends = 0;
  let partlyUncovered = false;
  for (let year = firstYear; year <= lastYear; year++) {
    if (!calendarCoversYear(calendar, year)) {
      partlyUncovered = true;
      continue;
    }
    if (calendar === "ru") {
      const data = RU_CALENDAR[year];
      for (const iso of data?.daysOff ?? []) if (inSpan(parseIsoDate(iso) ?? 0)) holidays += 1;
      for (const iso of data?.workingWeekends ?? []) {
        if (inSpan(parseIsoDate(iso) ?? 0)) workingWeekends += 1;
      }
    } else {
      for (const utc of usHolidaysInYear(year)) if (inSpan(utc)) holidays += 1;
    }
  }
  return {
    workingDays: weekdays - holidays + workingWeekends,
    holidays,
    workingWeekends,
    partlyUncovered,
  };
}
