import {
  type HolidayCalendar,
  MS_PER_DAY,
  addMonthsClamped,
  calendarCoversYear,
  countWeekdays,
  countWorkingDays,
  isHoliday,
  isLeapYear,
  isWeekendDay,
  isWorkingDay,
  nextWorkingDay,
  parseIsoDate,
  toIsoDate,
} from "./_work-calendar.js";

export {
  type HolidayCalendar,
  type RuCalendarYear,
  type UsHoliday,
  type WorkingDayCount,
  RU_CALENDAR,
  RU_FIRST_YEAR,
  RU_LAST_YEAR,
  US_FIRST_YEAR,
  countWorkingDays,
  usFederalHolidays,
} from "./_work-calendar.js";

export interface DateOffset {
  years: number;
  months: number;
  weeks: number;
  days: number;
}

export type DateDirection = "add" | "subtract";

/**
 * Why a calculation has no result:
 * - "invalid-start": the start date is not a real yyyy-mm-dd date in years 1–9999;
 * - "not-integer": an offset field holds a fraction (see `errorField`);
 * - "too-large": an offset field is above MAX_OFFSET_PART (see `errorField`);
 * - "out-of-range": the result would fall before year 1 or after year 9999.
 */
export type DateCalculatorError = "invalid-start" | "not-integer" | "too-large" | "out-of-range";

export interface DateCalculatorResult {
  isValid: boolean;
  error: DateCalculatorError | null;
  /** The offset field the error is about, for "not-integer" and "too-large". */
  errorField: keyof DateOffset | null;
  /** Resulting date as yyyy-mm-dd. */
  date: string;
  /** 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number;
  /** Day of week of the start date, same encoding. */
  startDayOfWeek: number;
  /** Signed calendar-day distance from the start date to the result. */
  totalDaysOffset: number;
  /** 1–366. */
  dayOfYear: number;
  /** ISO-8601 week number of the result, 1–53. */
  isoWeek: number;
  /** The year that ISO week belongs to — not always the calendar year. */
  isoWeekYear: number;
  /** Whether the result's calendar year is a leap year. */
  isLeapYear: boolean;
  /** Calendar days left in the result's year after the result date. */
  daysLeftInYear: number;
  /** Saturdays and Sundays stepped over — only non-zero in business-day mode. */
  weekendDaysSkipped: number;
  /** Weekday holidays of the calendar stepped over — only in business-day mode. */
  holidaysSkipped: number;
  /** True when the result falls on a Saturday or Sunday. */
  isWeekend: boolean;
  /** True when the result is not a working day under the chosen calendar. */
  isDayOff: boolean;
  /** True when the result is a weekday holiday of the chosen calendar. */
  isHoliday: boolean;
  /** The first working day on or after the result (yyyy-mm-dd). */
  nextWorkingDate: string;
  /**
   * True when the calendar has no holiday data for a year the calculation touched, so only
   * Saturdays and Sundays were treated as days off there.
   */
  calendarGap: boolean;
}

/** The largest value accepted in any one offset field. */
export const MAX_OFFSET_PART = 120_000;

const EMPTY_RESULT: DateCalculatorResult = {
  isValid: false,
  error: null,
  errorField: null,
  date: "",
  dayOfWeek: 0,
  startDayOfWeek: 0,
  totalDaysOffset: 0,
  dayOfYear: 0,
  isoWeek: 0,
  isoWeekYear: 0,
  isLeapYear: false,
  daysLeftInYear: 0,
  weekendDaysSkipped: 0,
  holidaysSkipped: 0,
  isWeekend: false,
  isDayOff: false,
  isHoliday: false,
  nextWorkingDate: "",
  calendarGap: false,
};

export const EMPTY_OFFSET: DateOffset = { years: 0, months: 0, weeks: 0, days: 0 };

const MIN_UTC = parseIsoDate("0001-01-01") ?? 0;
const MAX_UTC = parseIsoDate("9999-12-31") ?? 0;

const fail = (
  error: DateCalculatorError,
  errorField: keyof DateOffset | null = null,
): DateCalculatorResult => ({ ...EMPTY_RESULT, error, errorField });

/** Checks one offset field: a whole number no bigger than MAX_OFFSET_PART. */
export function checkOffsetPart(value: number): "ok" | "not-integer" | "too-large" {
  if (!Number.isFinite(value)) return "not-integer";
  if (!Number.isInteger(value)) return "not-integer";
  if (Math.abs(value) > MAX_OFFSET_PART) return "too-large";
  return "ok";
}

/**
 * Steps `count` working days in `step` direction, the way spreadsheet WORKDAY does: the
 * start date itself is never counted, every working day after it is one, so Saturday plus
 * one working day is Monday. Reports the weekend days and holidays crossed.
 */
function stepBusinessDays(
  utc: number,
  count: number,
  step: 1 | -1,
  calendar: HolidayCalendar,
): { utc: number; weekends: number; holidays: number; gap: boolean } {
  let current = utc;
  let weekends = 0;
  let holidays = 0;
  let gap = false;
  let gapYear = Number.NaN;
  let remaining = count;

  // Long steps jump over blocks of whole weeks whose working days are counted per year, so
  // 720,000 working days take a few dozen block counts instead of a million single days.
  // A block of 7·⌊remaining/6⌋ days holds fewer working days than `remaining`, so the target
  // is always past it; the last few dozen are walked one day at a time.
  while (remaining > 30) {
    const span = 7 * Math.floor(remaining / 6);
    const from = step > 0 ? current + MS_PER_DAY : current - span * MS_PER_DAY;
    const to = from + (span - 1) * MS_PER_DAY;
    if (from < MIN_UTC || to > MAX_UTC) {
      return { utc: step > 0 ? to : from, weekends, holidays, gap };
    }
    const block = countWorkingDays(from, span, calendar);
    if (block.workingDays >= remaining) break;
    remaining -= block.workingDays;
    holidays += block.holidays;
    weekends += span - countWeekdays(from, span) - block.workingWeekends;
    if (block.partlyUncovered) gap = true;
    current = step > 0 ? to : from;
  }

  for (let moved = 0; moved < remaining; ) {
    current += step * MS_PER_DAY;
    if (current < MIN_UTC || current > MAX_UTC) break;
    const year = new Date(current).getUTCFullYear();
    if (year !== gapYear) {
      gapYear = year;
      if (!calendarCoversYear(calendar, year)) gap = true;
    }
    if (isWorkingDay(current, calendar)) {
      moved += 1;
    } else if (isWeekendDay(current)) {
      weekends += 1;
    } else {
      holidays += 1;
    }
  }

  return { utc: current, weekends, holidays, gap };
}

/** ISO-8601 week: weeks start on Monday and week 1 is the week holding 4 January. */
function isoWeekOf(utc: number): { week: number; year: number } {
  const date = new Date(utc);
  const dayOfWeek = date.getUTCDay() || 7; // Monday = 1 … Sunday = 7
  const thursday = utc + (4 - dayOfWeek) * MS_PER_DAY;
  const year = new Date(thursday).getUTCFullYear();
  const jan1 = new Date(thursday);
  jan1.setUTCMonth(0, 1);
  const week = Math.floor((thursday - jan1.getTime()) / MS_PER_DAY / 7) + 1;
  return { week, year };
}

/**
 * Adds or subtracts a years/months/weeks/days offset from a date.
 *
 * Order matters and is fixed: years, then months (both clamped to the end of the target
 * month), then the plain day count. Doing days first would make "one month and one day
 * after 30 January" ambiguous.
 *
 * In business-day mode the years and months parts stay calendar-based, and the weeks and
 * days parts are counted in working days of `calendar`, a week being five working days.
 * The result also says whether it lands on a day off of that calendar and which working
 * day follows, the day a deadline moves to.
 */
export function calculateDate(
  startDate: string,
  offset: Partial<DateOffset>,
  direction: DateDirection = "add",
  businessDaysOnly = false,
  calendar: HolidayCalendar = "none",
): DateCalculatorResult {
  const startUtc = parseIsoDate(startDate);
  if (startUtc === null) return fail("invalid-start");

  const parts: (keyof DateOffset)[] = ["years", "months", "weeks", "days"];
  for (const part of parts) {
    const check = checkOffsetPart(offset[part] ?? 0);
    if (check !== "ok") return fail(check, part);
  }
  const years = offset.years ?? 0;
  const months = offset.months ?? 0;
  const weeks = offset.weeks ?? 0;
  const days = offset.days ?? 0;

  const sign = direction === "subtract" ? -1 : 1;
  const monthShift = sign * (years * 12 + months);
  if (Math.abs(monthShift) > 12 * 10_000) return fail("out-of-range");
  let resultUtc = monthShift === 0 ? startUtc : addMonthsClamped(startUtc, monthShift);
  let weekendDaysSkipped = 0;
  let holidaysSkipped = 0;
  let calendarGap = false;

  if (resultUtc < MIN_UTC || resultUtc > MAX_UTC) return fail("out-of-range");

  if (businessDaysOnly) {
    const businessTotal = sign * (weeks * 5 + days);
    // A zero offset leaves the date alone, weekend or not, as WORKDAY(date, 0) does.
    if (businessTotal !== 0) {
      const stepped = stepBusinessDays(
        resultUtc,
        Math.abs(businessTotal),
        businessTotal < 0 ? -1 : 1,
        calendar,
      );
      resultUtc = stepped.utc;
      weekendDaysSkipped = stepped.weekends;
      holidaysSkipped = stepped.holidays;
      calendarGap = stepped.gap;
    }
  } else {
    resultUtc += sign * (weeks * 7 + days) * MS_PER_DAY;
  }

  if (!Number.isFinite(resultUtc) || resultUtc < MIN_UTC || resultUtc > MAX_UTC) {
    return fail("out-of-range");
  }

  const resultDate = new Date(resultUtc);
  const year = resultDate.getUTCFullYear();
  if (!calendarCoversYear(calendar, year)) calendarGap = true;
  const jan1 = new Date(resultUtc);
  jan1.setUTCMonth(0, 1);
  const dayOfYear = Math.round((resultUtc - jan1.getTime()) / MS_PER_DAY) + 1;
  const yearLength = isLeapYear(year) ? 366 : 365;
  const iso = isoWeekOf(resultUtc);
  const nextWorking = nextWorkingDay(resultUtc, calendar);

  return {
    isValid: true,
    error: null,
    errorField: null,
    date: toIsoDate(resultUtc),
    dayOfWeek: resultDate.getUTCDay(),
    startDayOfWeek: new Date(startUtc).getUTCDay(),
    totalDaysOffset: Math.round((resultUtc - startUtc) / MS_PER_DAY),
    dayOfYear,
    isoWeek: iso.week,
    isoWeekYear: iso.year,
    isLeapYear: isLeapYear(year),
    daysLeftInYear: yearLength - dayOfYear,
    weekendDaysSkipped,
    holidaysSkipped,
    isWeekend: isWeekendDay(resultUtc),
    isDayOff: !isWorkingDay(resultUtc, calendar),
    isHoliday: isHoliday(resultUtc, calendar),
    nextWorkingDate: toIsoDate(nextWorking),
    calendarGap,
  };
}
