/**
 * Converts a time between time zones with Intl, daylight saving time included: city search
 * (names in English and Russian, abbreviations, UTC±N and МСК±N), a wall time read in a
 * zone with the clock-change gap and overlap named, the hour-by-hour grid of a day with the
 * common working hours, the clock changes of a year and share links.
 */

import {
  CITIES,
  COUNTRY_ALIASES,
  type City,
  LEGACY_ZONES,
  ZONE_COUNTRY,
} from "./_timezone-cities.js";

export { CITIES, type City, COUNTRY_ALIASES, LEGACY_ZONES, ZONE_COUNTRY };

export type Lang = "en" | "ru";

export interface ZoneTime {
  /** IANA timezone identifier, e.g. "America/New_York" */
  timeZone: string;
  /** Formatted clock time, e.g. "14:30" (24h) or "02:30 PM" (12h) */
  time: string;
  /** Formatted date, e.g. "Sat, Jul 4" */
  date: string;
  /** UTC offset label, e.g. "UTC+02:00" */
  offsetLabel: string;
  /** Offset from UTC in minutes at the given instant (e.g. +120 for UTC+2) */
  offsetMinutes: number;
  /** Calendar-day difference versus the reference zone: -1, 0, or +1 (or more in extremes) */
  dayDiff: number;
  /** Offset minus the reference zone's offset, in minutes (+480 = eight hours ahead) */
  diffMinutes: number;
  /** False when the timeZone is not a valid IANA identifier on this platform */
  isValid: boolean;
}

export interface ConvertOptions {
  /** Use 12-hour clock with AM/PM. Default: false (24-hour). */
  hour12?: boolean;
  /** BCP-47 locale for formatting the time and date strings. Default: "en-US". */
  locale?: string;
  /** Zone used as the baseline for dayDiff and diffMinutes. Default: the first zone. */
  referenceTimeZone?: string;
}

export interface TimeZoneOption {
  /** IANA identifier, e.g. "Europe/London" */
  id: string;
  /** Short human label, e.g. "London" */
  label: string;
}

/**
 * A small set of well-known zones. Kept for code that used it before the city table;
 * CITIES and allPlaces() are richer.
 */
export const COMMON_TIMEZONES: TimeZoneOption[] = [
  { id: "UTC", label: "UTC" },
  { id: "Pacific/Honolulu", label: "Honolulu" },
  { id: "America/Anchorage", label: "Anchorage" },
  { id: "America/Los_Angeles", label: "Los Angeles" },
  { id: "America/Denver", label: "Denver" },
  { id: "America/Chicago", label: "Chicago" },
  { id: "America/New_York", label: "New York" },
  { id: "America/Sao_Paulo", label: "São Paulo" },
  { id: "Europe/London", label: "London" },
  { id: "Europe/Paris", label: "Paris" },
  { id: "Europe/Berlin", label: "Berlin" },
  { id: "Europe/Madrid", label: "Madrid" },
  { id: "Europe/Moscow", label: "Moscow" },
  { id: "Africa/Cairo", label: "Cairo" },
  { id: "Africa/Johannesburg", label: "Johannesburg" },
  { id: "Asia/Dubai", label: "Dubai" },
  { id: "Asia/Karachi", label: "Karachi" },
  { id: "Asia/Kolkata", label: "Kolkata" },
  { id: "Asia/Bangkok", label: "Bangkok" },
  { id: "Asia/Shanghai", label: "Shanghai" },
  { id: "Asia/Singapore", label: "Singapore" },
  { id: "Asia/Tokyo", label: "Tokyo" },
  { id: "Australia/Sydney", label: "Sydney" },
  { id: "Pacific/Auckland", label: "Auckland" },
];

interface ZoneParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Years a wall time may be typed in; older tz data has local mean time with odd seconds. */
export const YEAR_MIN = 1900;
export const YEAR_MAX = 2300;

// ── Zone names ───────────────────────────────────────────────────────────────

const REVERSE_LEGACY = new Map<string, string[]>();
for (const [old, current] of Object.entries(LEGACY_ZONES)) {
  const list = REVERSE_LEGACY.get(current) ?? [];
  list.push(old);
  REVERSE_LEGACY.set(current, list);
}

/** Current IANA spelling of a zone: "Asia/Calcutta" → "Asia/Kolkata", "Europe/Kiev" → "Europe/Kyiv". */
export function canonicalZone(id: string): string {
  return LEGACY_ZONES[id] ?? id;
}

const runtimeCache = new Map<string, string | null>();

function accepts(id: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: id });
    return true;
  } catch {
    return false;
  }
}

/**
 * The spelling of a zone this runtime accepts: the current name, or an older one when the
 * browser's tz data predates the rename (Europe/Kyiv is "Europe/Kiev" in older browsers).
 * Null when the runtime knows the zone under no name.
 */
export function runtimeZone(id: string): string | null {
  if (!id) return null;
  const cached = runtimeCache.get(id);
  if (cached !== undefined) return cached;
  const current = canonicalZone(id);
  const tries = [current, ...(REVERSE_LEGACY.get(current) ?? []), id];
  const found = tries.find(accepts) ?? null;
  runtimeCache.set(id, found);
  return found;
}

/** True when the runtime accepts the identifier (or its current/old spelling) as a zone. */
export function isValidTimeZone(timeZone: string): boolean {
  return runtimeZone(timeZone) !== null;
}

/** The visitor's own zone in its current spelling, or "UTC" if it cannot be resolved. */
export function getLocalTimeZone(): string {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return z && isValidTimeZone(z) ? canonicalZone(z) : "UTC";
  } catch {
    return "UTC";
  }
}

/** Every zone the runtime lists, in current spelling, without duplicates. */
export function listZones(): string[] {
  const supported = (
    Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
  ).supportedValuesOf?.("timeZone");
  const raw = Array.isArray(supported) && supported.length > 0 ? supported : [];
  const out = new Set<string>(["UTC"]);
  for (const z of raw) out.add(canonicalZone(z));
  for (const c of CITIES) out.add(c.zone);
  return [...out].filter(isValidTimeZone);
}

/** Prettify an IANA id for display: "America/New_York" → "America / New York". */
export function prettyZoneName(id: string): string {
  return id.replace(/_/g, " ").replace(/\//g, " / ");
}

// ── Offsets ──────────────────────────────────────────────────────────────────

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function getZoneParts(timeZone: string, epochMs: number): ZoneParts {
  const zone = runtimeZone(timeZone);
  if (!zone) throw new RangeError(`Unknown time zone ${timeZone}`);
  let fmt = partsFormatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsFormatters.set(zone, fmt);
  }
  const map: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(epochMs))) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const hour = Number(map.hour);
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    // h23 should give 0–23, but guard against a stray 24 at midnight.
    hour: hour === 24 ? 0 : hour,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function utcOf(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  const dt = new Date(Date.UTC(2000, mo - 1, d, h, mi, s));
  dt.setUTCFullYear(y);
  return dt.getTime();
}

/**
 * Offset of a zone from UTC, in minutes, at a specific instant.
 * Positive east of UTC (e.g. +120 for UTC+2). Returns NaN for invalid zones.
 */
export function getZoneOffsetMinutes(timeZone: string, epochMs: number): number {
  if (!Number.isFinite(epochMs)) return Number.NaN;
  try {
    const p = getZoneParts(timeZone, epochMs);
    const asUTC = utcOf(p.year, p.month, p.day, p.hour, p.minute, p.second);
    return Math.round((asUTC - Math.floor(epochMs / 1000) * 1000) / 60000);
  } catch {
    return Number.NaN;
  }
}

/** Format an offset in minutes as "UTC+02:00" / "UTC-05:30" / "UTC+00:00". */
export function formatOffset(minutes: number): string {
  if (!Number.isFinite(minutes)) return "";
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export interface DiffUnits {
  /** Hours, e.g. "h" / "ч" */
  h: string;
  /** Minutes, e.g. "min" / "мин" */
  min: string;
  /** Zero difference, e.g. "same time" / "то же время" */
  same: string;
}

/** A time difference in words: +480 → "+8 h", -210 → "−3 h 30 min", 0 → units.same. */
export function formatDiff(minutes: number, units: DiffUnits): string {
  if (!Number.isFinite(minutes)) return "";
  if (minutes === 0) return units.same;
  const sign = minutes > 0 ? "+" : "−";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const parts = [h ? `${h} ${units.h}` : "", m ? `${m} ${units.min}` : ""].filter(Boolean);
  return `${sign}${parts.join(" ")}`;
}

/** Whole day number (days since the Unix epoch) for the wall date in a zone. */
function zoneDayNumber(timeZone: string, epochMs: number): number {
  const p = getZoneParts(timeZone, epochMs);
  return Math.floor(utcOf(p.year, p.month, p.day) / 86400000);
}

// ── Wall time in a zone ──────────────────────────────────────────────────────

export type WallTime =
  /** The wall time exists once. */
  | { ok: true; kind: "exact"; epoch: number }
  /**
   * The wall time falls in the hour skipped when clocks go forward. It is moved forward by
   * the length of the gap, as calendars do (02:30 on the spring-forward night → 03:30).
   */
  | { ok: true; kind: "gap"; epoch: number; gapMinutes: number; date: string; time: string }
  /** The wall time happens twice (clocks go back); `epoch` is the first, `laterEpoch` the second. */
  | { ok: true; kind: "overlap"; epoch: number; laterEpoch: number }
  | { ok: false; error: "format" | "date" | "range" | "zone" };

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Read a wall-clock date ("YYYY-MM-DD") and time ("HH:MM") as local time in a zone.
 * A time skipped by a clock change moves forward; a repeated time resolves to its first
 * occurrence; both are reported so the page can say so.
 */
export function resolveWallTime(dateStr: string, timeStr: string, timeZone: string): WallTime {
  const dm = DATE_RE.exec(dateStr ?? "");
  const tm = TIME_RE.exec(timeStr ?? "");
  if (!dm || !tm) return { ok: false, error: "format" };
  if (!isValidTimeZone(timeZone)) return { ok: false, error: "zone" };
  const [y, mo, d] = [Number(dm[1]), Number(dm[2]), Number(dm[3])];
  const [h, mi] = [Number(tm[1]), Number(tm[2])];
  if (y < YEAR_MIN || y > YEAR_MAX) return { ok: false, error: "range" };
  const asUTC = utcOf(y, mo, d, h, mi);
  const back = new Date(asUTC);
  if (
    mo < 1 ||
    mo > 12 ||
    h > 23 ||
    mi > 59 ||
    back.getUTCMonth() !== mo - 1 ||
    back.getUTCDate() !== d
  ) {
    return { ok: false, error: "date" };
  }

  const before = getZoneOffsetMinutes(timeZone, asUTC - 86400000);
  const after = getZoneOffsetMinutes(timeZone, asUTC + 86400000);
  const here = getZoneOffsetMinutes(timeZone, asUTC);
  const candidates = [...new Set([before, here, after])]
    .map((o) => asUTC - o * 60000)
    .filter((e) => getZoneOffsetMinutes(timeZone, e) * 60000 === asUTC - e)
    .sort((a, b) => a - b);
  const uniq = [...new Set(candidates)];
  if (uniq.length === 1) return { ok: true, kind: "exact", epoch: uniq[0] };
  if (uniq.length > 1) {
    return { ok: true, kind: "overlap", epoch: uniq[0], laterEpoch: uniq[uniq.length - 1] };
  }
  // A gap: read the time with the offset in force before the change, which lands after it.
  const epoch = asUTC - before * 60000;
  const wall = getZoneWallFields(timeZone, epoch);
  return { ok: true, kind: "gap", epoch, gapMinutes: after - before, ...wall };
}

/**
 * Interpret a wall-clock date and time as belonging to a given zone and return the matching
 * UTC instant (epoch ms); NaN on malformed input. See resolveWallTime for gaps and overlaps.
 */
export function zonedWallTimeToEpoch(dateStr: string, timeStr: string, timeZone: string): number {
  const r = resolveWallTime(dateStr, timeStr, timeZone);
  return r.ok ? r.epoch : Number.NaN;
}

/**
 * Wall-clock date and time of an instant in a zone, as HTML input values
 * ("YYYY-MM-DD" and "HH:MM"). Used to seed <input type="date"/type="time">.
 */
export function getZoneWallFields(
  timeZone: string,
  epochMs: number,
): { date: string; time: string } {
  const zone = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const p = getZoneParts(zone, epochMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${String(p.year).padStart(4, "0")}-${pad(p.month)}-${pad(p.day)}`,
    time: `${pad(p.hour)}:${pad(p.minute)}`,
  };
}

// ── One instant across zones ─────────────────────────────────────────────────

const displayFormatters = new Map<string, Intl.DateTimeFormat>();

function displayFormatter(
  locale: string,
  zone: string,
  kind: "time12" | "time24" | "date",
): Intl.DateTimeFormat {
  const key = `${locale}|${zone}|${kind}`;
  let fmt = displayFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(
      locale,
      kind === "date"
        ? { timeZone: zone, weekday: "short", month: "short", day: "numeric" }
        : {
            timeZone: zone,
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: kind === "time12" ? "h12" : "h23",
          },
    );
    displayFormatters.set(key, fmt);
  }
  return fmt;
}

/**
 * Format a single instant across many zones. Empty or invalid input yields an
 * empty array; invalid individual zones are returned flagged, never thrown.
 */
export function convertToZones(
  epochMs: number,
  timeZones: string[],
  options: ConvertOptions = {},
): ZoneTime[] {
  if (!Number.isFinite(epochMs) || timeZones.length === 0) return [];

  const locale = options.locale ?? "en-US";
  const refZone = options.referenceTimeZone ?? timeZones[0];
  const refValid = isValidTimeZone(refZone);
  const refDay = refValid ? zoneDayNumber(refZone, epochMs) : 0;
  const refOffset = refValid ? getZoneOffsetMinutes(refZone, epochMs) : 0;
  const date = new Date(epochMs);

  return timeZones.map((tz) => {
    const zone = runtimeZone(tz);
    if (!zone) {
      return {
        timeZone: tz,
        time: "",
        date: "",
        offsetLabel: "",
        offsetMinutes: Number.NaN,
        dayDiff: 0,
        diffMinutes: Number.NaN,
        isValid: false,
      };
    }
    const offsetMinutes = getZoneOffsetMinutes(zone, epochMs);
    return {
      timeZone: tz,
      time: displayFormatter(locale, zone, options.hour12 ? "time12" : "time24").format(date),
      date: displayFormatter(locale, zone, "date").format(date),
      offsetLabel: formatOffset(offsetMinutes),
      offsetMinutes,
      dayDiff: zoneDayNumber(zone, epochMs) - refDay,
      diffMinutes: offsetMinutes - refOffset,
      isValid: true,
    };
  });
}

// ── Clock changes ────────────────────────────────────────────────────────────

export interface Transition {
  /** The first instant with the new offset. */
  epoch: number;
  /** Offset before and after, in minutes. */
  before: number;
  after: number;
}

const transitionCache = new Map<string, Transition[]>();

/** Clock changes of a zone between two instants (a daily scan, then a search to the minute). */
export function findTransitions(timeZone: string, fromMs: number, toMs: number): Transition[] {
  if (!isValidTimeZone(timeZone) || !(toMs > fromMs)) return [];
  const key = `${timeZone}|${fromMs}|${toMs}`;
  const cached = transitionCache.get(key);
  if (cached) return cached;
  const DAY = 86400000;
  const out: Transition[] = [];
  let t = fromMs;
  let off = getZoneOffsetMinutes(timeZone, t);
  while (t < toMs) {
    const next = Math.min(t + DAY, toMs);
    const offNext = getZoneOffsetMinutes(timeZone, next);
    if (offNext !== off) {
      let lo = t;
      let hi = next;
      while (hi - lo > 60000) {
        // At least one minute forward, so a range that is not whole minutes still ends.
        const mid = lo + Math.max(60000, Math.floor((hi - lo) / 120000) * 60000);
        if (getZoneOffsetMinutes(timeZone, mid) === off) lo = mid;
        else hi = mid;
      }
      out.push({ epoch: hi, before: off, after: getZoneOffsetMinutes(timeZone, hi) });
    }
    t = next;
    off = offNext;
  }
  if (transitionCache.size > 500) transitionCache.clear();
  transitionCache.set(key, out);
  return out;
}

/** Clock changes of a zone in a calendar year (UTC year bounds, padded by a day). */
export function yearTransitions(timeZone: string, year: number): Transition[] {
  const DAY = 86400000;
  return findTransitions(timeZone, utcOf(year, 1, 1) - DAY, utcOf(year + 1, 1, 1) + DAY).filter(
    (tr) => getZoneWallFields(timeZone, tr.epoch).date.startsWith(String(year).padStart(4, "0")),
  );
}

/** The next clock change of a zone after an instant, within `days` days; null if none. */
export function nextTransition(timeZone: string, epochMs: number, days = 14): Transition | null {
  const DAY = 86400000;
  // Scan whole UTC days so the cache is shared between ticks.
  const start = Math.floor(epochMs / DAY) * DAY;
  return (
    findTransitions(timeZone, start, start + (days + 1) * DAY).find(
      (tr) => tr.epoch > epochMs && tr.epoch <= epochMs + days * DAY,
    ) ?? null
  );
}

/** Standard (non-DST) offset of a zone in a year: the smaller of the January and July offsets. */
export function standardOffset(timeZone: string, year: number): number {
  return Math.min(
    getZoneOffsetMinutes(timeZone, utcOf(year, 1, 1)),
    getZoneOffsetMinutes(timeZone, utcOf(year, 7, 1)),
  );
}

/** True when the zone is on daylight saving time at the instant. */
export function isDaylightTime(timeZone: string, epochMs: number): boolean {
  if (!isValidTimeZone(timeZone)) return false;
  const year = getZoneParts(timeZone, epochMs).year;
  return getZoneOffsetMinutes(timeZone, epochMs) > standardOffset(timeZone, year);
}

// ── Places: cities and bare IANA zones ───────────────────────────────────────

export interface Place {
  /** City key or, for a zone without a city in the table, the IANA id. */
  key: string;
  /** Canonical IANA zone. */
  zone: string;
  city?: City;
}

const cityByKey = new Map(CITIES.map((c) => [c.key, c]));
const zonesWithCity = new Set(CITIES.map((c) => c.zone));

/** Last part of a zone id as a city name: "America/Argentina/Cordoba" → "Cordoba". */
function zoneCity(zone: string): string {
  const parts = zone.split("/");
  return (parts[parts.length - 1] ?? zone).replace(/_/g, " ");
}

/** Display name of a place in a language. */
export function placeName(place: Place, lang: Lang): string {
  return place.city ? place.city[lang] : zoneCity(place.zone);
}

/** The place a zone id stands for: its own city if the table has it, else the bare zone. */
export function placeForZone(id: string): Place | null {
  if (!isValidTimeZone(id)) return null;
  const zone = canonicalZone(id);
  const own = normalize(zoneCity(zone));
  const cities = CITIES.filter((c) => c.zone === zone);
  const city = cities.find((c) => normalize(c.en) === own) ?? cities[0];
  return city ? { key: city.key, zone, city } : { key: zone, zone };
}

/** A stored or shared key (city key or zone id, old spellings included) to a place. */
export function placeByKey(key: string): Place | null {
  const city = cityByKey.get(key);
  if (city) return { key, zone: city.zone, city };
  return placeForZone(key);
}

/** Every place: the cities, then each runtime zone that no city in the table covers. */
export function allPlaces(zoneIds: string[] = listZones()): Place[] {
  const out: Place[] = CITIES.map((c) => ({ key: c.key, zone: c.zone, city: c }));
  const seen = new Set<string>();
  for (const id of zoneIds) {
    const zone = canonicalZone(id);
    if (zonesWithCity.has(zone) || seen.has(zone) || !isValidTimeZone(zone)) continue;
    seen.add(zone);
    out.push({ key: zone, zone });
  }
  return out;
}

/** ISO country code of a place: its city's, or the country of a bare zone; "" if none. */
export function placeCountry(place: Place): string {
  return place.city ? (place.city.cc ?? "") : (ZONE_COUNTRY.get(place.zone) ?? "");
}

/** The year the abbreviations of the city table describe. */
const ABBR_YEAR = 2025;
const abbrRef = new Map<string, { std: number; dst: number }>();

/** The standard and daylight offsets the table's abbreviation pair stands for. */
function abbrOffsets(zone: string): { std: number; dst: number } {
  let ref = abbrRef.get(zone);
  if (!ref) {
    const jan = getZoneOffsetMinutes(zone, utcOf(ABBR_YEAR, 1, 1));
    const jul = getZoneOffsetMinutes(zone, utcOf(ABBR_YEAR, 7, 1));
    const std = Math.min(jan, jul);
    ref = { std, dst: Math.max(jan, jul) > std ? Math.max(jan, jul) : std + 60 };
    abbrRef.set(zone, ref);
  }
  return ref;
}

/**
 * Abbreviation of a place's zone at an instant (EST in winter, EDT in summer), or "" when
 * the table has none for that moment: an abbreviation is only given while the zone is on the
 * offset it stands for. Vancouver is PST/PDT until it stopped changing clocks and PCT from
 * 1 November 2026; Moscow at UTC+4 (2011–2014) gets no label.
 */
export function placeAbbreviation(place: Place, epochMs: number): string {
  const c = place.city;
  if (!c || (!c.abbr && !c.abbrSince) || !Number.isFinite(epochMs)) return "";
  if (!isValidTimeZone(place.zone)) return "";
  if (c.abbrSince && getZoneWallFields(place.zone, epochMs).date >= c.abbrSince.date) {
    return c.abbrSince.abbr;
  }
  const abbr = c.abbr;
  if (!abbr) return "";
  const off = getZoneOffsetMinutes(place.zone, epochMs);
  const year = getZoneParts(place.zone, epochMs).year;
  const ref = abbrOffsets(place.zone);
  const daylight =
    yearTransitions(place.zone, year).length > 0 && off > standardOffset(place.zone, year);
  if (daylight) return abbr[1] && off === ref.dst ? abbr[1] : "";
  return off === ref.std ? abbr[0] : "";
}

/** Abbreviations a place uses within half a year of an instant (both of EST/EDT, say). */
function abbreviationsNear(place: Place, epochMs: number): Set<string> {
  const HALF_YEAR = 182 * 86400000;
  return new Set(
    [epochMs - HALF_YEAR, epochMs, epochMs + HALF_YEAR]
      .map((e) => placeAbbreviation(place, e))
      .filter(Boolean),
  );
}

// ── Search ───────────────────────────────────────────────────────────────────

/** Lower case, no accents, ё → е, punctuation to spaces. */
export function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[\s\-_/.,'’()]+/g, " ")
    .trim();
}

const OFFSET_RE = /^(utc|gmt|msk|мск)?\s*([+\-−–])\s*(\d{1,2})(?:\s*[:.]?\s*(\d{2}))?$/;

/**
 * Read "UTC+3", "GMT+5:30", "-03:30", "+05:45" or "МСК+4" as an offset from UTC in minutes;
 * null when the text is not an offset. МСК+N is Moscow time plus N hours.
 */
export function parseOffsetQuery(query: string): number | null {
  const m = OFFSET_RE.exec(query.trim().toLowerCase());
  if (!m) return null;
  const h = Number(m[3]);
  const mins = m[4] ? Number(m[4]) : 0;
  if (h > 14 || mins > 59) return null;
  const sign = m[2] === "+" ? 1 : -1;
  const base = m[1] === "msk" || m[1] === "мск" ? 180 : 0;
  const total = base + sign * (h * 60 + mins);
  return total >= -720 && total <= 840 ? total : null;
}

const countryNames = new Map<string, string[]>();

function countryWords(cc: string): string[] {
  if (!cc) return [];
  const cached = countryNames.get(cc);
  if (cached) return cached;
  const names: string[] = (COUNTRY_ALIASES[cc] ?? []).map(normalize);
  for (const lang of ["en", "ru"]) {
    try {
      const name = new Intl.DisplayNames([lang], { type: "region" }).of(cc);
      if (name && name !== cc) names.push(normalize(name));
    } catch {
      // DisplayNames missing: search by city names only
    }
  }
  countryNames.set(cc, names);
  return names;
}

function startsWord(text: string, q: string): boolean {
  return text.startsWith(q) || text.includes(` ${q}`);
}

interface Words {
  names: string[];
  alts: string[];
  zone: string;
}

const wordsCache = new Map<string, Words>();

function wordsOf(place: Place): Words {
  let w = wordsCache.get(place.key);
  if (!w) {
    const c = place.city;
    w = {
      names: c ? [normalize(c.en), normalize(c.ru)] : [normalize(zoneCity(place.zone))],
      alts: c?.alt?.map(normalize) ?? [],
      zone: normalize(place.zone),
    };
    wordsCache.set(place.key, w);
  }
  return w;
}

function rank(place: Place, q: string, raw: string, epochMs: number): number {
  const c = place.city;
  const { names, alts, zone } = wordsOf(place);
  if (names.includes(q) || alts.includes(q)) return 0;
  const upper = raw.toUpperCase();
  if (
    (c?.abbr?.includes(upper) || c?.abbrSince?.abbr === upper) &&
    abbreviationsNear(place, epochMs).has(upper)
  ) {
    return 1;
  }
  if (names.some((n) => n.startsWith(q))) return 2;
  if (names.some((n) => startsWord(n, q)) || alts.some((a) => startsWord(a, q))) return 3;
  if (countryWords(placeCountry(place)).some((n) => startsWord(n, q))) return 4;
  if (startsWord(zone, q)) return 5;
  return -1;
}

export interface SearchOptions {
  /** The instant used for UTC±N and abbreviation queries (both change with DST). */
  epochMs: number;
  /** Places to search; default allPlaces(). */
  places?: Place[];
  limit?: number;
}

/**
 * Find places by city (English or Russian), alternative spelling, country, abbreviation
 * (EST, CET, MSK, IST), IANA id (old spellings too) or offset (UTC+3, GMT+5:30, МСК+4).
 */
export function searchPlaces(query: string, options: SearchOptions): Place[] {
  const places = options.places ?? allPlaces();
  const limit = options.limit ?? 30;
  const raw = query.trim().toLowerCase();
  if (!raw) return [];
  const offset = parseOffsetQuery(raw);
  if (offset !== null) {
    return places
      .filter((p) => getZoneOffsetMinutes(p.zone, options.epochMs) === offset)
      .slice(0, limit);
  }
  const legacy = Object.keys(LEGACY_ZONES).find((k) => k.toLowerCase() === raw);
  const q = normalize(legacy ? LEGACY_ZONES[legacy] : query);
  if (!q) return [];
  const scored: { p: Place; r: number; i: number }[] = [];
  places.forEach((p, i) => {
    const r = rank(p, q, raw, options.epochMs);
    if (r >= 0) scored.push({ p, r, i });
  });
  scored.sort((a, b) => a.r - b.r || a.i - b.i);
  return scored.slice(0, limit).map((s) => s.p);
}

// ── A day hour by hour ───────────────────────────────────────────────────────

export type HourKind = "work" | "rest" | "night";

export interface GridCell {
  hour: number;
  minute: number;
  /** Calendar day versus the source zone's day: -1, 0, +1. */
  dayDiff: number;
  kind: HourKind;
}

export interface GridRow {
  /** Start of the hour (epoch ms). */
  epoch: number;
  cells: GridCell[];
}

export interface GridOptions {
  /** Working hours, whole hours 0–24; default 9 to 18. */
  workStart?: number;
  workEnd?: number;
}

/** Hours before 7:00 and from 22:00 count as night. */
export const NIGHT_END = 7;
export const NIGHT_START = 22;

function nextDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(utcOf(y, m, d) + 86400000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * The source zone's day (a date "YYYY-MM-DD") hour by hour, with each zone's local time at
 * the start of every hour. A day with a clock change has 23 or 25 rows. [] on bad input.
 */
export function hourGrid(
  dateStr: string,
  sourceZone: string,
  zones: string[],
  options: GridOptions = {},
): GridRow[] {
  const ws = options.workStart ?? 9;
  const we = options.workEnd ?? 18;
  const start = resolveWallTime(dateStr, "00:00", sourceZone);
  const end = resolveWallTime(nextDate(dateStr), "00:00", sourceZone);
  if (!start.ok || !end.ok) return [];
  const valid = zones.filter(isValidTimeZone);
  const refDayOf = (e: number) => zoneDayNumber(sourceZone, e);
  const rows: GridRow[] = [];
  for (let e = start.epoch; e < end.epoch; e += 3600000) {
    const refDay = refDayOf(e);
    rows.push({
      epoch: e,
      cells: valid.map((z) => {
        const p = getZoneParts(z, e);
        const m = p.hour * 60 + p.minute;
        const kind: HourKind =
          m >= ws * 60 && m + 60 <= we * 60
            ? "work"
            : p.hour < NIGHT_END || p.hour >= NIGHT_START
              ? "night"
              : "rest";
        return { hour: p.hour, minute: p.minute, dayDiff: zoneDayNumber(z, e) - refDay, kind };
      }),
    });
  }
  return rows;
}

/** Runs of consecutive rows where every zone is in working hours: [first, last] row indexes. */
export function workingOverlap(rows: GridRow[]): [number, number][] {
  const out: [number, number][] = [];
  let from = -1;
  rows.forEach((row, i) => {
    const all = row.cells.length > 0 && row.cells.every((c) => c.kind === "work");
    if (all && from < 0) from = i;
    if (!all && from >= 0) {
      out.push([from, i - 1]);
      from = -1;
    }
  });
  if (from >= 0) out.push([from, rows.length - 1]);
  return out;
}

// ── Share links ──────────────────────────────────────────────────────────────

export interface ShareState {
  /** Source place key. */
  from: string;
  /** Pinned wall time in the source zone ("YYYY-MM-DDTHH:MM"); absent = now. */
  at?: string;
  /** Place keys of the cards, in order. */
  cities: string[];
}

/** The state as a URL fragment: "#from=moscow&at=2026-12-25T15:00&cities=moscow,london". */
export function encodeShare(state: ShareState): string {
  const parts = [`from=${encodeURIComponent(state.from)}`];
  if (state.at) parts.push(`at=${encodeURIComponent(state.at)}`);
  parts.push(`cities=${state.cities.map(encodeURIComponent).join(",")}`);
  return `#${parts.join("&")}`;
}

/** Read a fragment written by encodeShare; unknown places are dropped. Null if not a share link. */
export function decodeShare(hash: string): ShareState | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const fromKey = params.get("from");
  const citiesRaw = params.get("cities");
  if (!fromKey && !citiesRaw) return null;
  const from = fromKey ? placeByKey(fromKey) : null;
  const cities = (citiesRaw ?? "")
    .split(",")
    .map((k) => placeByKey(k.trim()))
    .filter((p): p is Place => p !== null)
    .map((p) => p.key);
  const at = params.get("at") ?? "";
  const [d, t] = at.split("T");
  const atOk = from && resolveWallTime(d ?? "", t ?? "", from.zone).ok;
  if (!from && cities.length === 0) return null;
  return {
    from: from?.key ?? cities[0],
    ...(atOk ? { at } : {}),
    cities: [...new Set(cities)],
  };
}
