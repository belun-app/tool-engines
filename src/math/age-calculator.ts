/**
 * Age from a date of birth to a reference date, on calendar dates only (no time, no time zone).
 *
 * Dates are counted in the proleptic Gregorian calendar with integer day numbers, so a year
 * like 0090 or 1850 is never shifted into the 1900s the way `new Date(90, …)` shifts it.
 * Years before 1583 are refused: the Gregorian calendar began in October 1582, and older
 * records are dated in the Julian calendar.
 *
 * One rule decides every anniversary that falls on a day the month does not have
 * (29 February in a common year, the 31st in a 30-day month), for the age, the month totals
 * and the next-birthday countdown alike:
 * - `last-day` (default): the last day of that month, 28 February. Java's
 *   `LocalDate.plusYears` and Russia's Civil Code, art. 192(3), for terms in months, work so.
 * - `next-day`: the first day of the next month, 1 March, as the Age of Legal Capacity
 *   (Scotland) Act 1991, s. 6, takes it.
 */

export type MissingDayRule = "last-day" | "next-day";

export const MISSING_DAY_RULES: readonly MissingDayRule[] = ["last-day", "next-day"];

/** The first year the calculator accepts (the Gregorian calendar began on 15 October 1582). */
export const MIN_YEAR = 1583;

export interface AgeOptions {
  /** Where an anniversary goes when its day does not exist in the month. Default `last-day`. */
  missingDay?: MissingDayRule;
}

export interface NextBirthday {
  /** YYYY-MM-DD of the next birthday on or after the reference date. */
  date: string;
  /** Days from the reference date to it; 0 when the reference date is a birthday. */
  days: number;
  /** The age in whole years on that day. */
  turns: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  /** True when that year has no such day (29 February in a common year) and the rule moved it. */
  moved: boolean;
}

export interface AgeResult {
  /** Complete years. */
  years: number;
  /** Complete months after the complete years (0–11). */
  months: number;
  /** Days after the last monthly anniversary. */
  days: number;
  /** Complete months in all (years × 12 + months); the remainder is `days`. */
  totalMonths: number;
  /** Complete weeks in all; the remainder is `weekDays`. */
  totalWeeks: number;
  weekDays: number;
  /** Calendar days from the birth date to the reference date, the birth day not counted. */
  totalDays: number;
  /** Weekday of the birth date: 0 = Sunday … 6 = Saturday. */
  bornWeekday: number;
  /** The reference date the age was counted to, YYYY-MM-DD. */
  asOf: string;
  nextBirthday: NextBirthday;
  /**
   * Set when no age could be calculated; every number is then 0. Absent on success.
   * - `invalid-birthdate`: not a real YYYY-MM-DD date.
   * - `invalid-reference-date`: a reference date was given but is not a real YYYY-MM-DD date.
   * - `before-gregorian`: the birth date is before 1583.
   * - `birthdate-after-reference`: the birth date is after the reference date.
   */
  error?: AgeErrorCode;
}

export type AgeErrorCode =
  | "invalid-birthdate"
  | "invalid-reference-date"
  | "before-gregorian"
  | "birthdate-after-reference";

interface Ymd {
  y: number;
  m: number;
  d: number;
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return m === 2 && isLeapYear(y) ? 29 : MONTH_DAYS[m - 1];
}

/** Days since 1970-01-01 in the proleptic Gregorian calendar (H. Hinnant's days_from_civil). */
export function dayNumber(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const mp = (m + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(y: number, m: number, d: number): number {
  return (((dayNumber(y, m, d) + 4) % 7) + 7) % 7;
}

const pad = (n: number, w: number) => String(n).padStart(w, "0");
const iso = ({ y, m, d }: Ymd) => `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;

/** A real calendar date "YYYY-MM-DD", or null. */
export function parseIsoDate(s: unknown): Ymd | null {
  if (typeof s !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

/** The `k`-th monthly anniversary of a birth date, with the missing-day rule applied. */
function anniversary(birth: Ymd, k: number, rule: MissingDayRule): Ymd & { moved: boolean } {
  const t = birth.m - 1 + k;
  const y = birth.y + Math.floor(t / 12);
  const m = (((t % 12) + 12) % 12) + 1;
  const dim = daysInMonth(y, m);
  if (birth.d <= dim) return { y, m, d: birth.d, moved: false };
  if (rule === "last-day") return { y, m, d: dim, moved: true };
  return m === 12 ? { y: y + 1, m: 1, d: 1, moved: true } : { y, m: m + 1, d: 1, moved: true };
}

const dn = (a: Ymd) => dayNumber(a.y, a.m, a.d);

/** Today's date in the host's local time zone, YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  return iso({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() });
}

/**
 * Age from a birth date (YYYY-MM-DD) to a reference date (YYYY-MM-DD, default: today in the
 * host's local time zone). Invalid input gives all-zero numbers and an `error` code.
 */
export function calculateAge(
  birthdate: string,
  referenceDate?: string,
  options: AgeOptions = {},
): AgeResult {
  const rule: MissingDayRule = options.missingDay === "next-day" ? "next-day" : "last-day";
  const fail = (error: AgeErrorCode): AgeResult => ({
    years: 0,
    months: 0,
    days: 0,
    totalMonths: 0,
    totalWeeks: 0,
    weekDays: 0,
    totalDays: 0,
    bornWeekday: 0,
    asOf: "",
    nextBirthday: { date: "", days: 0, turns: 0, weekday: 0, moved: false },
    error,
  });

  const birth = parseIsoDate(birthdate);
  if (!birth) return fail("invalid-birthdate");
  if (birth.y < MIN_YEAR) return fail("before-gregorian");

  let ref: Ymd | null;
  if (referenceDate !== undefined && referenceDate !== "") {
    ref = parseIsoDate(referenceDate);
    if (!ref) return fail("invalid-reference-date");
  } else {
    ref = parseIsoDate(todayIso()) as Ymd;
  }

  const birthDn = dn(birth);
  const refDn = dn(ref);
  if (birthDn > refDn) return fail("birthdate-after-reference");

  // Complete months: the last monthly anniversary on or before the reference date.
  let k = (ref.y - birth.y) * 12 + (ref.m - birth.m);
  while (k > 0 && dn(anniversary(birth, k, rule)) > refDn) k--;
  const last = anniversary(birth, k, rule);

  const totalDays = refDn - birthDn;
  const days = refDn - dn(last);

  // Next birthday: this year's, unless it has passed (or this is the year of birth).
  let year = Math.max(ref.y, birth.y + 1);
  let next = anniversary(birth, (year - birth.y) * 12, rule);
  if (dn(next) < refDn) {
    year++;
    next = anniversary(birth, (year - birth.y) * 12, rule);
  }

  return {
    years: Math.floor(k / 12),
    months: k % 12,
    days,
    totalMonths: k,
    totalWeeks: Math.floor(totalDays / 7),
    weekDays: totalDays % 7,
    totalDays,
    bornWeekday: weekdayOf(birth.y, birth.m, birth.d),
    asOf: iso(ref),
    nextBirthday: {
      date: iso(next),
      days: dn(next) - refDn,
      turns: year - birth.y,
      weekday: weekdayOf(next.y, next.m, next.d),
      moved: next.moved,
    },
  };
}
