/**
 * Unix timestamp ⇄ date.
 *
 * An instant is held as a BigInt count of nanoseconds since 1970-01-01T00:00:00Z, so a
 * 19-digit nanosecond stamp (Go UnixNano, Python time_ns) keeps every digit; a Number
 * would round it after the 16th.
 *
 * Input is either a number (seconds, milliseconds, microseconds or nanoseconds, picked by
 * size or set by the caller) or a date: ISO 8601, RFC 2822 or the Russian 29.02.2024 12:00.
 * A date without an offset is read in the time zone the caller passes.
 */

export type TimeUnit = "s" | "ms" | "us" | "ns";
export const TIME_UNITS: readonly TimeUnit[] = ["s", "ms", "us", "ns"];

const NS_PER: Record<TimeUnit, bigint> = {
  s: 1_000_000_000n,
  ms: 1_000_000n,
  us: 1_000n,
  ns: 1n,
};
/** Fraction digits each unit can carry down to the nanosecond. */
const FRACTION_DIGITS: Record<TimeUnit, number> = { s: 9, ms: 6, us: 3, ns: 0 };

/**
 * Auto unit: the smallest unit that keeps the date at or before 2286-11-20T17:46:40Z
 * (10 000 000 000 seconds). Up to 10 000 000 000 it is seconds, up to 10^13
 * milliseconds, up to 10^16 microseconds, above that nanoseconds.
 */
export const AUTO_LIMIT_SECONDS = 10_000_000_000;
const AUTO_LIMITS: [TimeUnit, bigint][] = [
  ["s", 10_000_000_000n],
  ["ms", 10_000_000_000_000n],
  ["us", 10_000_000_000_000_000n],
];

/** The widest |milliseconds| a JavaScript Date holds: 100 000 000 days either side of 1970. */
export const MAX_DATE_MS = 8.64e15;
const MAX_NS = 8_640_000_000_000_000_000_000n;
/** Longer input is refused before any parsing. */
export const MAX_INPUT_LENGTH = 64;

export type ConvertError =
  | "empty"
  | "unreadable"
  | "out-of-range"
  | "bad-date"
  | "leap-second"
  | "bad-zone";

export type DateFormat = "iso" | "rfc2822" | "dotted";

export type Reading =
  | {
      kind: "timestamp";
      unit: TimeUnit;
      /** true when the unit was picked by size, false when the caller set it. */
      auto: boolean;
      /** Digits before the decimal point, without leading zeros (at least 1). */
      digits: number;
    }
  | {
      kind: "date";
      format: DateFormat;
      /** The offset written in the text in minutes, or null when the text had none. */
      offsetMinutes: number | null;
      /** The zone the date was read in when the text had no offset. */
      zone: string | null;
      /** The wall time does not exist in `zone` (clocks jumped forward over it). */
      gap: boolean;
      /** The wall time happens twice in `zone`; `ns` is the earlier, this is the later. */
      laterNs: bigint | null;
    };

export type ConvertResult =
  | { ok: true; ns: bigint; reading: Reading }
  | { ok: false; error: ConvertError };

export interface ConvertOptions {
  /** How to read a plain number. Default "auto". */
  unit?: TimeUnit | "auto";
  /** IANA zone for dates written without an offset. Default "UTC". */
  zone?: string;
}

// ---------------------------------------------------------------------------
// BigInt helpers

function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

function floorMod(a: bigint, b: bigint): bigint {
  return a - floorDiv(a, b) * b;
}

/** Whole units (floored toward the past) of an instant, as a digit string. */
export function inUnit(ns: bigint, unit: TimeUnit): string {
  return floorDiv(ns, NS_PER[unit]).toString();
}

/** Milliseconds as a Number (floored), for Date and Intl. */
export function toMs(ns: bigint): number {
  return Number(floorDiv(ns, 1_000_000n));
}

/** Nanoseconds of an instant given in milliseconds. */
export function fromMs(ms: number): bigint {
  return BigInt(Math.round(ms)) * 1_000_000n;
}

// ---------------------------------------------------------------------------
// Numbers

const NUMBER_SHAPE = /^[+-]?[\d,.]+$/;

/**
 * Splits a number into sign, integer digits and fraction digits. Spaces, underscores and
 * apostrophes are digit-group separators. A comma groups thousands when every group after
 * it has three digits (1,700,000,000); a single other comma is a decimal comma
 * (1700000000,5). Anything else (0x10, 1e9, 1.700.000) is not a number here.
 */
export function splitNumber(
  input: string,
): { negative: boolean; int: string; frac: string } | null {
  const s = input.replace(/[\s_'\u2019]/g, "").replace(/^[\u2212\u2012\u2013]/, "-");
  if (!NUMBER_SHAPE.test(s)) return null;
  const negative = s.startsWith("-");
  let body = s.replace(/^[+-]/, "");
  const dots = (body.match(/\./g) ?? []).length;
  const commas = (body.match(/,/g) ?? []).length;
  if (dots > 1) return null;
  if (commas > 0) {
    const [intPart] = body.split(".");
    if (/^\d{1,3}(,\d{3})+$/.test(intPart)) {
      body = body.replace(/,/g, "");
    } else if (dots === 0 && commas === 1) {
      body = body.replace(",", ".");
    } else {
      return null;
    }
  }
  const m = /^(\d+)(?:\.(\d+))?$/.exec(body);
  if (!m) return null;
  return { negative, int: m[1], frac: m[2] ?? "" };
}

/** The unit picked by size for an integer part (see {@link AUTO_LIMIT_SECONDS}). */
export function autoUnit(intDigits: string): TimeUnit {
  const v = BigInt(intDigits);
  for (const [unit, limit] of AUTO_LIMITS) if (v <= limit) return unit;
  return "ns";
}

function readNumber(
  parts: { negative: boolean; int: string; frac: string },
  unitOption: TimeUnit | "auto",
): ConvertResult {
  const auto = unitOption === "auto";
  const unit = auto ? autoUnit(parts.int) : unitOption;
  const keep = FRACTION_DIGITS[unit];
  const frac = parts.frac.slice(0, keep).padEnd(keep, "0");
  let ns = BigInt(parts.int) * NS_PER[unit] + (keep > 0 ? BigInt(frac) : 0n);
  if (parts.negative) ns = -ns;
  if (ns > MAX_NS || ns < -MAX_NS) return { ok: false, error: "out-of-range" };
  const digits = parts.int.replace(/^0+(?=\d)/, "").length;
  return { ok: true, ns, reading: { kind: "timestamp", unit, auto, digits } };
}

// ---------------------------------------------------------------------------
// Time zones

const formatters = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      era: "short",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(zone, f);
  }
  return f;
}

/** True when the runtime knows the IANA zone. */
export function isValidZone(zone: string): boolean {
  if (typeof zone !== "string" || !zone) return false;
  try {
    zoneFormatter(zone);
    return true;
  } catch {
    return false;
  }
}

/** The host's IANA zone, or "UTC". */
export function hostZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** A Date for a proleptic UTC wall time; years 0–99 are not shifted to 19xx. */
function utcMs(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0): number {
  const date = new Date(Date.UTC(2000, 0, 1, h, mi, s, ms));
  date.setUTCFullYear(y, mo - 1, d);
  return date.getTime();
}

/** Offset of `zone` from UTC at an instant, in seconds (east positive). */
export function zoneOffsetSeconds(zone: string, ms: number): number {
  if (zone === "UTC" || zone === "Etc/UTC") return 0;
  const map: Record<string, string> = {};
  for (const p of zoneFormatter(zone).formatToParts(new Date(ms))) map[p.type] = p.value;
  let year = Number(map.year);
  if (map.era === "BC" || map.era === "B") year = 1 - year;
  const hour = Number(map.hour) % 24;
  const wall = utcMs(year, Number(map.month), Number(map.day), hour, +map.minute, +map.second);
  return Math.round((wall - Math.floor(ms / 1000) * 1000) / 1000);
}

/** "+01:00", "-05:30", "+00:00"; seconds are added when a historic offset has them. */
export function formatOffset(seconds: number, separator = ":"): string {
  const sign = seconds < 0 ? "-" : "+";
  const abs = Math.abs(seconds);
  const hh = String(Math.floor(abs / 3600)).padStart(2, "0");
  const mm = String(Math.floor((abs % 3600) / 60)).padStart(2, "0");
  const ss = abs % 60;
  return `${sign}${hh}${separator}${mm}${ss ? `${separator}${String(ss).padStart(2, "0")}` : ""}`;
}

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallOf(ms: number): Wall {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
}

/**
 * The instants (ms, whole seconds) at which `zone` shows the wall time `w`: one normally,
 * none in a spring-forward gap, two in a fall-back overlap (earlier first).
 */
export function zonedInstants(w: Wall, zone: string): number[] {
  const asUtc = utcMs(w.year, w.month, w.day, w.hour, w.minute, w.second);
  const offsets = new Set([
    zoneOffsetSeconds(zone, asUtc - 86_400_000),
    zoneOffsetSeconds(zone, asUtc),
    zoneOffsetSeconds(zone, asUtc + 86_400_000),
  ]);
  const found = new Set<number>();
  for (const off of offsets) {
    const t = asUtc - off * 1000;
    if (zoneOffsetSeconds(zone, t) === off) found.add(t);
  }
  return [...found].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Dates

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const ISO_RE =
  /^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)?$/i;
const RFC_RE =
  /^(?:[a-z]{3},?\s+)?(\d{1,2})\s+([a-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?\s*(GMT|UTC|UT|Z|[+-]\d{4})?$/i;
const DOTTED_RE =
  /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?$/;

interface DateParts extends Wall {
  fraction: string;
  offsetMinutes: number | null;
  format: DateFormat;
}

function offsetOf(text: string | undefined): number | null {
  if (!text) return null;
  const t = text.toUpperCase();
  if (t === "Z" || t === "UTC" || t === "GMT" || t === "UT") return 0;
  const m = /^([+-])(\d{2}):?(\d{2})?$/.exec(t);
  if (!m) return null;
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === "-" ? -minutes : minutes;
}

function dateParts(input: string): DateParts | null {
  let m = ISO_RE.exec(input);
  if (m) {
    return {
      year: Number(m[1]),
      month: Number(m[2]),
      day: Number(m[3]),
      hour: Number(m[4] ?? 0),
      minute: Number(m[5] ?? 0),
      second: Number(m[6] ?? 0),
      fraction: m[7] ?? "",
      offsetMinutes: offsetOf(m[8]),
      format: "iso",
    };
  }
  m = RFC_RE.exec(input);
  if (m) {
    const month = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    if (month === 0) return null;
    return {
      year: Number(m[3]),
      month,
      day: Number(m[1]),
      hour: Number(m[4]),
      minute: Number(m[5]),
      second: Number(m[6] ?? 0),
      fraction: "",
      offsetMinutes: offsetOf(m[7]),
      format: "rfc2822",
    };
  }
  m = DOTTED_RE.exec(input);
  if (m) {
    return {
      year: Number(m[3]),
      month: Number(m[2]),
      day: Number(m[1]),
      hour: Number(m[4] ?? 0),
      minute: Number(m[5] ?? 0),
      second: Number(m[6] ?? 0),
      fraction: m[7] ?? "",
      offsetMinutes: null,
      format: "dotted",
    };
  }
  return null;
}

function daysInMonth(year: number, month: number): number {
  if (month !== 2) return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return leap ? 29 : 28;
}

function readDate(p: DateParts, zone: string): ConvertResult {
  if (p.second === 60) return { ok: false, error: "leap-second" };
  if (
    p.month < 1 ||
    p.month > 12 ||
    p.day < 1 ||
    p.day > daysInMonth(p.year, p.month) ||
    p.hour > 23 ||
    p.minute > 59 ||
    p.second > 59
  ) {
    return { ok: false, error: "bad-date" };
  }
  const fracNs = BigInt(p.fraction.padEnd(9, "0") || "0");
  const finish = (
    ms: number,
    extra: Omit<Extract<Reading, { kind: "date" }>, "kind" | "format">,
  ): ConvertResult => {
    if (!Number.isFinite(ms)) return { ok: false, error: "out-of-range" };
    const ns = BigInt(ms) * 1_000_000n + fracNs;
    if (ns > MAX_NS || ns < -MAX_NS) return { ok: false, error: "out-of-range" };
    return { ok: true, ns, reading: { kind: "date", format: p.format, ...extra } };
  };
  if (p.offsetMinutes !== null) {
    const ms = utcMs(p.year, p.month, p.day, p.hour, p.minute, p.second) - p.offsetMinutes * 60_000;
    return finish(ms, { offsetMinutes: p.offsetMinutes, zone: null, gap: false, laterNs: null });
  }
  if (!isValidZone(zone)) return { ok: false, error: "bad-zone" };
  const found = zonedInstants(p, zone);
  if (found.length === 0) {
    // Spring forward: read with the offset in force before the jump, as Temporal's
    // "compatible" disambiguation does, which lands after the gap.
    const asUtc = utcMs(p.year, p.month, p.day, p.hour, p.minute, p.second);
    const before = zoneOffsetSeconds(zone, asUtc - 86_400_000);
    return finish(asUtc - before * 1000, { offsetMinutes: null, zone, gap: true, laterNs: null });
  }
  const later = found.length > 1 ? BigInt(found[found.length - 1]) * 1_000_000n + fracNs : null;
  return finish(found[0], { offsetMinutes: null, zone, gap: false, laterNs: later });
}

// ---------------------------------------------------------------------------
// Entry points

/**
 * Reads a timestamp or a date. Numbers: digits with an optional sign and decimal part;
 * spaces, underscores and thousands commas are dropped. Dates: ISO 8601
 * (2024-02-29T12:00:00Z, 2024-02-29 12:00), RFC 2822 (Thu, 29 Feb 2024 12:00:00 +0000) or
 * 29.02.2024 12:00:00. Errors come back as codes, never as a wrong date.
 */
export function convert(input: unknown, options: ConvertOptions = {}): ConvertResult {
  let text: string;
  if (typeof input === "number") text = Number.isFinite(input) ? String(input) : "";
  else if (typeof input === "string") text = input;
  else return { ok: false, error: "empty" };
  text = text.trim();
  if (!text) return { ok: false, error: "empty" };
  if (text.length > MAX_INPUT_LENGTH) return { ok: false, error: "unreadable" };

  const number = splitNumber(text);
  if (number) return readNumber(number, options.unit ?? "auto");

  const date = dateParts(text.replace(/\s+/g, " "));
  if (date) return readDate(date, options.zone ?? "UTC");
  return { ok: false, error: "unreadable" };
}

/** A date-and-time field value ("2024-02-29T12:00" or with ":05" seconds) in a zone. */
export function convertWallTime(value: string, zone: string): ConvertResult {
  if (typeof value !== "string" || !value.trim()) return { ok: false, error: "empty" };
  const m = /^(\d{4,6})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(
    value.trim(),
  );
  if (!m) return { ok: false, error: "unreadable" };
  return readDate(
    {
      year: Number(m[1]),
      month: Number(m[2]),
      day: Number(m[3]),
      hour: Number(m[4]),
      minute: Number(m[5]),
      second: Number(m[6] ?? 0),
      fraction: m[7] ?? "",
      offsetMinutes: null,
      format: "iso",
    },
    zone,
  );
}

// ---------------------------------------------------------------------------
// Output

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

/** ISO year as toISOString writes it: 4 digits for 0–9999, else a sign and 6 digits. */
function isoYear(year: number): string {
  if (year >= 0 && year <= 9999) return pad(year, 4);
  return `${year < 0 ? "-" : "+"}${pad(Math.abs(year), 6)}`;
}

/** Fraction of a second: 3 digits, or 6 or 9 when the instant has that precision. */
function fractionOf(ns: bigint): string {
  const sub = floorMod(ns, 1_000_000_000n);
  const nine = sub.toString().padStart(9, "0");
  if (sub % 1_000_000n === 0n) return nine.slice(0, 3);
  if (sub % 1_000n === 0n) return nine.slice(0, 6);
  return nine;
}

function isoWall(ms: number): string {
  const w = wallOf(ms);
  return `${isoYear(w.year)}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}`;
}

/** ISO 8601 in UTC with a Z, e.g. 2023-11-14T22:13:20.000Z (all digits of µs and ns kept). */
export function isoUtc(ns: bigint): string {
  return `${isoWall(toMs(ns))}.${fractionOf(ns)}Z`;
}

/** ISO 8601 with the zone's offset, e.g. 2023-11-14T23:13:20.000+01:00. */
export function isoInZone(ns: bigint, zone: string): string {
  if (zone === "UTC") return isoUtc(ns);
  const ms = toMs(ns);
  const off = zoneOffsetSeconds(zone, ms);
  return `${isoWall(ms + off * 1000)}.${fractionOf(ns)}${formatOffset(off)}`;
}

/**
 * RFC 2822 date (e-mail headers, RSS), e.g. "Tue, 14 Nov 2023 22:13:20 +0000", in UTC or
 * with the zone's offset. Empty outside years 1900–9999, which the format does not allow.
 */
export function rfc2822(ns: bigint, zone = "UTC"): string {
  const ms = toMs(ns);
  const off = zone === "UTC" ? 0 : zoneOffsetSeconds(zone, ms);
  const d = new Date(ms + off * 1000);
  const year = d.getUTCFullYear();
  if (year < 1900 || year > 9999) return "";
  const month = MONTHS[d.getUTCMonth()];
  const mon = month[0].toUpperCase() + month.slice(1);
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const offset = formatOffset(off - (off % 60), "");
  return `${DAYS[d.getUTCDay()]}, ${pad(d.getUTCDate())} ${mon} ${year} ${time} ${offset}`;
}

/** The date in words in a locale and zone, with the zone's short name. */
export function humanDate(ns: bigint, zone: string, locale: string | string[] = "en-US"): string {
  const date = new Date(toMs(ns));
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: zone,
      dateStyle: "full",
      timeStyle: "long",
    }).format(date);
  } catch {
    return date.toUTCString();
  }
}

export type RelativeUnit = "second" | "minute" | "hour" | "day" | "month" | "year";

/**
 * Distance from `now` in one whole unit, signed for Intl.RelativeTimeFormat (negative =
 * past). Months and years are counted on the calendar (UTC), so 2025-12-24 seen on
 * 2026-12-23 is 11 months ago and 1970-01-01 seen on 2026-12-23 is 56 years ago. Under one
 * second the value is 0 ("now"); otherwise the value is never 0.
 */
export function relativeParts(ms: number, now = Date.now()): { value: number; unit: RelativeUnit } {
  const diff = ms - now;
  const abs = Math.abs(diff);
  const sign = diff < 0 ? -1 : 1;
  if (abs < 1000) return { value: 0, unit: "second" };
  const pick = (value: number, unit: RelativeUnit) => ({ value: sign * value, unit });
  if (abs < 60_000) return pick(Math.floor(abs / 1000), "second");
  if (abs < 3_600_000) return pick(Math.floor(abs / 60_000), "minute");
  if (abs < 86_400_000) return pick(Math.floor(abs / 3_600_000), "hour");

  const early = new Date(Math.min(ms, now));
  const late = new Date(Math.max(ms, now));
  let months =
    (late.getUTCFullYear() - early.getUTCFullYear()) * 12 +
    (late.getUTCMonth() - early.getUTCMonth());
  const restOf = (d: Date) => d.getUTCDate() * 86_400_000 + (d.getTime() - utcDayStart(d));
  if (restOf(late) < restOf(early)) months -= 1;
  if (months < 1) return pick(Math.floor(abs / 86_400_000), "day");
  if (months < 12) return pick(months, "month");
  return pick(Math.floor(months / 12), "year");
}

function utcDayStart(d: Date): number {
  return utcMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** English fallback for hosts without Intl.RelativeTimeFormat: "in 3 days", "11 months ago", "now". */
export function formatRelativeEn(parts: { value: number; unit: RelativeUnit }): string {
  if (parts.value === 0) return "now";
  const n = Math.abs(parts.value);
  const label = `${n} ${parts.unit}${n === 1 ? "" : "s"}`;
  return parts.value > 0 ? `in ${label}` : `${label} ago`;
}
