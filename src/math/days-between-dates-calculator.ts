/**
 * Days between two dates, also as weeks, months and years plus days, with the number of
 * working days and days off under a holiday calendar (plain Mon–Fri week, US federal
 * holidays or the Russian production calendar).
 */

import {
  type HolidayCalendar,
  MS_PER_DAY,
  addMonthsClamped,
  countWorkingDays,
  parseIsoDate,
} from "./_work-calendar.js";

export type { HolidayCalendar } from "./_work-calendar.js";

export interface DaysBetweenDatesResult {
  isValid: boolean;
  totalDays: number;
  fullWeeks: number;
  weekRemainderDays: number;
  totalMonths: number;
  years: number;
  months: number;
  days: number;
  /** Monday–Friday days in the span. */
  weekdays: number;
  /** Saturdays and Sundays in the span. */
  weekendDays: number;
  /** Working days under the chosen calendar. */
  workingDays: number;
  /** totalDays − workingDays: weekends and holidays. */
  daysOff: number;
  /** Weekday holidays of the calendar inside the span. */
  holidays: number;
  /** True when part of the span lies in a year the calendar has no holiday data for. */
  calendarGap: boolean;
}

const EMPTY_RESULT: DaysBetweenDatesResult = {
  isValid: false,
  totalDays: 0,
  fullWeeks: 0,
  weekRemainderDays: 0,
  totalMonths: 0,
  years: 0,
  months: 0,
  days: 0,
  weekdays: 0,
  weekendDays: 0,
  workingDays: 0,
  daysOff: 0,
  holidays: 0,
  calendarGap: false,
};

function calendarBreakdown(
  fromUtc: number,
  toUtc: number,
): { years: number; months: number; days: number } {
  const from = new Date(fromUtc);
  const to = new Date(toUtc);

  let totalMonths =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  if (addMonthsClamped(fromUtc, totalMonths) > toUtc) totalMonths -= 1;
  if (totalMonths < 0) totalMonths = 0;

  const days = Math.round((toUtc - addMonthsClamped(fromUtc, totalMonths)) / MS_PER_DAY);

  return { years: Math.floor(totalMonths / 12), months: totalMonths % 12, days };
}

/**
 * The span from the earlier to the later date (order does not matter). Without
 * `includeEndDate` the later date is not counted (Monday to Friday = 4 days); with it both
 * ends are (5 days), which is also how NETWORKDAYS counts working days.
 */
export function daysBetweenDates(
  startDate: string,
  endDate: string,
  includeEndDate: boolean,
  calendar: HolidayCalendar = "none",
): DaysBetweenDatesResult {
  const startUtc = parseIsoDate(startDate);
  const endUtc = parseIsoDate(endDate);
  if (startUtc === null || endUtc === null) return { ...EMPTY_RESULT };

  const fromUtc = Math.min(startUtc, endUtc);
  const toUtc = Math.max(startUtc, endUtc);
  const toAdjustedUtc = includeEndDate ? toUtc + MS_PER_DAY : toUtc;

  const totalDays = Math.round((toAdjustedUtc - fromUtc) / MS_PER_DAY);
  const breakdown = calendarBreakdown(fromUtc, toAdjustedUtc);
  const plain = countWorkingDays(fromUtc, totalDays, "none");
  const work = countWorkingDays(fromUtc, totalDays, calendar);

  return {
    isValid: true,
    totalDays,
    fullWeeks: Math.floor(totalDays / 7),
    weekRemainderDays: totalDays % 7,
    totalMonths: breakdown.years * 12 + breakdown.months,
    years: breakdown.years,
    months: breakdown.months,
    days: breakdown.days,
    weekdays: plain.workingDays,
    weekendDays: totalDays - plain.workingDays,
    workingDays: work.workingDays,
    daysOff: totalDays - work.workingDays,
    holidays: work.holidays,
    calendarGap: work.partlyUncovered,
  };
}
