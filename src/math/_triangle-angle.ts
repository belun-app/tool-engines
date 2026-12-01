/**
 * Angles for the triangle calculator: reading what people type (decimal degrees,
 * degrees and minutes, radians, fractions of π, a cosine or a tangent) and printing degrees back in the
 * chosen notation.
 */

import { formatNumber, parseDecimal } from "../_num.js";
import { parseMagnitude } from "./_triangle-number.js";

export type AngleUnit = "deg" | "dms" | "rad";
export const ANGLE_UNITS: readonly AngleUnit[] = ["deg", "dms", "rad"];

/** 36°52′, 36° 52' 12", 36 52: degrees, minutes and (optionally) seconds. */
const DMS =
  /^(\d{1,3})(?:\s*[°º]\s*|\s+)(\d{1,2}(?:[.,]\d+)?)(?:(?:\s*['′’]\s*|\s+)(\d{1,2}(?:[.,]\d+)?)\s*(?:["″”]|''|′′)?|\s*['′’])?$/;
/** π, 2π, π/6, 2π/3, 1,5π. */
const PI = /^(\d+(?:[.,]\d+)?)?\s*[*·]?\s*(?:π|pi|пи)\s*(?:\/\s*(\d+(?:[.,]\d+)?))?$/i;
const RAD = /^(.+?)\s*(?:рад(?:иан(?:а|ов)?)?\.?|rad(?:ians?)?\.?)$/i;

/** cos = 0,6, cos C = 3/5, arccos(−1/2), tg = 0,75. A sine is left out: it fits two angles. */
const RATIO = /^(?:arc\s?)?(cos|tg|tan)\s*(?:[ABC]\s*)?=?\s*(?:\((.+)\)|(.+))$/i;

const num = (s: string) => Number(s.replace(",", "."));

/**
 * The angle in degrees, or NaN when the text is not an angle.
 * A bare number is degrees: "30" and "30,5" never mean radians.
 */
export function parseAngle(input: string | null | undefined, lang: string): number {
  const s = (input ?? "").replace(/\s+/g, " ").trim();
  if (s === "") return Number.NaN;

  const ratio = RATIO.exec(s);
  if (ratio) {
    const v = parseMagnitude(ratio[2] ?? ratio[3], lang);
    if (ratio[1].toLowerCase() === "cos") {
      return Math.abs(v) < 1 ? (Math.acos(v) * 180) / Math.PI : Number.NaN;
    }
    if (v === 0) return Number.NaN;
    const acute = (Math.atan(v) * 180) / Math.PI;
    return acute > 0 ? acute : acute + 180;
  }

  const rad = RAD.exec(s);
  const body = rad ? rad[1].trim() : s;
  const pi = PI.exec(body);
  if (pi) {
    const k = pi[1] ? num(pi[1]) : 1;
    const d = pi[2] ? num(pi[2]) : 1;
    return d === 0 ? Number.NaN : (k / d) * 180;
  }
  if (rad) {
    const r = parseDecimal(body, lang);
    return r.ok ? (r.value * 180) / Math.PI : Number.NaN;
  }

  const dms = DMS.exec(s);
  if (dms) {
    const minutes = num(dms[2]);
    const seconds = dms[3] ? num(dms[3]) : 0;
    if (minutes >= 60 || seconds >= 60) return Number.NaN;
    return Number(dms[1]) + minutes / 60 + seconds / 3600;
  }
  const plain = parseDecimal(s.replace(/\s*(?:[°º]|град\.?|deg)$/i, ""), lang);
  return plain.ok ? plain.value : Number.NaN;
}

/** Below this an angle is 90° or 180° up to the rounding of a double. */
const ANGLE_NOISE = 1e-11;

/** How far from a landmark angle, when it is not that angle: 89.99997° from 90° → 0.00003. */
function gapFrom(degrees: number, landmark: number): number {
  const gap = Math.abs(degrees - landmark);
  return gap > ANGLE_NOISE ? gap : Number.POSITIVE_INFINITY;
}

/** 89.99997° as 89°59′59.9″: only where whole minutes would print 0°, 90° or 180°. */
function withSeconds(degrees: number, gap: number, lang: string): string {
  const decimals = Math.min(8, Math.max(0, Math.ceil(-Math.log10(gap * 3600)) + 1));
  const scale = 10 ** decimals;
  const total = Math.round(degrees * 3600 * scale);
  const d = Math.floor(total / (3600 * scale));
  const m = Math.floor((total - d * 3600 * scale) / (60 * scale));
  const s = (total - d * 3600 * scale - m * 60 * scale) / scale;
  const seconds = formatNumber(s, lang, { maxDecimals: decimals });
  return `${d}°${String(m).padStart(2, "0")}′${seconds}″`;
}

/**
 * 36.8699 → "36.87°", "36°52′" or "0.6435 rad" in the page's number format. An angle that is
 * not 90° (or 180°) is never rounded to it: more digits are shown instead.
 */
export function formatAngle(degrees: number, unit: AngleUnit, lang: string): string {
  if (!Number.isFinite(degrees)) return "—";
  if (unit === "rad") {
    const abs = Math.abs(degrees);
    const decimals = abs > 0 && abs < 0.1 ? 8 : 4;
    const value = formatNumber((degrees * Math.PI) / 180, lang, { maxDecimals: decimals });
    return `${value} ${lang === "ru" ? "рад" : "rad"}`;
  }
  const gap = Math.min(gapFrom(degrees, 90), gapFrom(degrees, 180));
  if (unit === "dms") {
    const total = Math.round(degrees * 60);
    if (total === 0 && degrees > 0) return withSeconds(degrees, degrees, lang);
    if ((total === 5400 || total === 10800) && gap < 1) return withSeconds(degrees, gap, lang);
    const d = Math.floor(total / 60);
    const m = total - d * 60;
    return m === 0 ? `${d}°` : `${d}°${String(m).padStart(2, "0")}′`;
  }
  const abs = Math.abs(degrees);
  let needed = abs > 0 && abs < 1 ? Math.ceil(-Math.log10(abs)) + 2 : 0;
  if (gap < 0.01) needed = Math.ceil(-Math.log10(gap));
  return `${formatNumber(degrees, lang, { maxDecimals: Math.min(12, Math.max(2, needed)) })}°`;
}
