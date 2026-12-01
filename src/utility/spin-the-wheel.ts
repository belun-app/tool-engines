/**
 * Geometry, fair winner selection and share-link encoding for a spinning prize wheel.
 *
 * Angle convention matches the canvas 2D context: 0 rad points right (3 o'clock) and
 * angles grow clockwise, because the y axis points down. The pointer sits at the top of
 * the wheel, which is -PI/2 in that convention.
 */
import { type RandomSource, randomFloat } from "../_random.js";
import { entryLines, parseEntries } from "./_wheel-list.js";
import { pickWeighted } from "./_wheel-odds.js";
import type { WheelMode } from "./_wheel-templates.js";

export * from "./_wheel-list.js";
export * from "./_wheel-odds.js";
export * from "./_wheel-templates.js";

export const POINTER_ANGLE = (3 * Math.PI) / 2;

const TAU = Math.PI * 2;

export interface WheelSegment {
  /** Position in the entry list. */
  index: number;
  label: string;
  /** Start of the slice before rotation, in radians. */
  startAngle: number;
  endAngle: number;
  /** Centre of the slice — where the label is drawn. */
  midAngle: number;
  /** Fill colour taken from the palette, cycling if there are more slices than colours. */
  color: string;
  /** Black or white, whichever reads better on `color`. */
  textColor: string;
  /** Whole-number weight the slice was sized by. */
  units: number;
  /** Share of the circle, 0–1: the chance of stopping here. */
  chance: number;
}

export interface WheelSpin {
  winnerIndex: number;
  winner: string;
  /**
   * Absolute rotation to animate to, in radians. Always larger than `from`, so the
   * wheel keeps turning the same way on every spin instead of unwinding.
   */
  rotation: number;
  /** How long the caller should animate the deceleration. */
  durationMs: number;
}

export interface SpinOptions {
  /** Current rotation of the wheel, in radians. */
  from?: number;
  /** Full turns before the wheel settles. */
  turns?: number;
  /** Length of the animation in ms; about 4.5 s when omitted. */
  durationMs?: number;
  /** Force a winner — used by the share-link tests and by replaying a history entry. */
  winnerIndex?: number;
  /** Source of random 32-bit words; defaults to `crypto.getRandomValues` (see `_random`). */
  rng?: RandomSource;
}

export interface HistoryTally {
  label: string;
  count: number;
  /** Share of all spins, 0–100, rounded to one decimal. */
  percent: number;
}

/** Six hand-picked fills that stay legible against both the light and dark page. */
export const DEFAULT_PALETTE = ["#0f766e", "#b45309", "#1d4ed8", "#be123c", "#4d7c0f", "#7e22ce"];

const HEX_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

const mod = (value: number, size: number) => ((value % size) + size) % size;

/** Expand `#abc` to `#aabbcc` and lowercase it; returns null for anything else. */
export function normaliseColor(value: string): string | null {
  if (typeof value !== "string") return null;
  const match = HEX_PATTERN.exec(value.trim());
  if (!match) return null;
  const hex = match[1].toLowerCase();
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  return `#${hex}`;
}

/** Read a comma-, space- or newline-separated list of hex colours, ignoring junk. */
export function parsePalette(text: string): string[] {
  if (typeof text !== "string") return [];
  return text
    .split(/[\s,;]+/)
    .map(normaliseColor)
    .filter((c): c is string => c !== null);
}

/**
 * Pick black or white text for a background colour using the WCAG relative-luminance
 * formula, so a yellow slice gets dark text and a navy slice gets light text.
 */
export function textColorFor(background: string): string {
  const hex = normaliseColor(background) ?? "#000000";
  const channel = (offset: number) => {
    const srgb = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.36 ? "#18181b" : "#ffffff";
}

/**
 * Slice the circle into wedges, one per entry, and assign palette colours. Equal wedges by
 * default; with `units` (whole numbers, one per entry) a wedge is as wide as its weight, and
 * entries with weight 0 get no wedge. `index` is always the position in the entry list.
 */
export function buildSegments(
  entries: string[],
  palette: string[] = [],
  units?: readonly number[],
): WheelSegment[] {
  const list = units ? entries : parseEntries(entries.join("\n"));
  const weights = list.map((_, i) => (units ? (units[i] ?? 0) : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return [];

  const colors = palette.length > 0 ? palette : DEFAULT_PALETTE;
  const visible = list
    .map((label, index) => ({ label, index }))
    .filter((v) => weights[v.index] > 0);

  let before = 0;
  return visible.map(({ label, index }, position) => {
    // With an even palette and an odd slice count the first and last slice would touch
    // in the same colour, so the last one is nudged to the next hue.
    let colorIndex = position % colors.length;
    if (
      visible.length > 1 &&
      position === visible.length - 1 &&
      colorIndex === 0 &&
      colors.length > 1 &&
      visible.length % colors.length === 1
    ) {
      colorIndex = 1 % colors.length;
    }
    const color = colors[colorIndex];
    const start = before;
    before += weights[index];
    return {
      index,
      label,
      startAngle: (start / total) * TAU,
      endAngle: (before / total) * TAU,
      midAngle: ((start + before) / 2 / total) * TAU,
      color,
      textColor: textColorFor(color),
      units: weights[index],
      chance: weights[index] / total,
    };
  });
}

/**
 * Choose the winner first, then work out the rotation that parks it under the pointer.
 * Doing it in that order is what makes the wheel honest: the outcome comes from
 * crypto.getRandomValues, and the animation is only a way of showing it. Deciding the
 * winner from a random spin velocity instead would bias the result towards whichever
 * slice the physics happens to favour.
 *
 * `winnerIndex` in the options and in the result is the position in the entry list.
 * @throws SecureRandomUnavailableError without Web Crypto and without `options.rng`.
 */
export function spinSegments(
  segments: readonly WheelSegment[],
  options: SpinOptions = {},
): WheelSpin | null {
  if (segments.length === 0) return null;

  const rawFrom = options.from ?? 0;
  const from = Number.isFinite(rawFrom) ? rawFrom : 0;
  const rawTurns = options.turns ?? 6;
  const turns = Number.isFinite(rawTurns) ? Math.max(1, Math.floor(rawTurns)) : 6;

  const units = segments.map((s) => s.units);
  const winner =
    segments.find((s) => s.index === options.winnerIndex) ??
    segments[pickWeighted(units, options.rng)];

  const width = winner.endAngle - winner.startAngle;
  // Land off-centre so the needle does not stop dead on the midpoint every time, but
  // stay well clear of the slice borders where the winner would look ambiguous.
  const jitter = (randomFloat(options.rng) - 0.5) * width * 0.7;
  const target = POINTER_ANGLE - winner.midAngle - jitter;
  const delta = mod(target - from, TAU);
  const fixed = options.durationMs;

  return {
    winnerIndex: winner.index,
    winner: winner.label,
    rotation: from + turns * TAU + delta,
    durationMs:
      fixed !== undefined && Number.isFinite(fixed) && fixed >= 0
        ? fixed
        : 4200 + Math.round(randomFloat(options.rng) * 600),
  };
}

/** `spinSegments` for a plain list where every line has the same chance. */
export function spinWheel(entries: string[], options: SpinOptions = {}): WheelSpin | null {
  return spinSegments(buildSegments(entries), options);
}

/**
 * Which slice sits under the pointer at a given rotation. The inverse of the spin, and the
 * cheapest way to confirm the animation agrees with the drawn result. Takes the number of
 * equal slices, or the segments themselves; returns the index in the entry list, or -1.
 */
export function segmentAtPointer(
  rotation: number,
  wheel: number | readonly WheelSegment[],
): number {
  if (!Number.isFinite(rotation)) return -1;
  const local = mod(POINTER_ANGLE - rotation, TAU);
  if (typeof wheel === "number") {
    if (!Number.isInteger(wheel) || wheel < 1) return -1;
    return Math.min(wheel - 1, Math.floor(local / (TAU / wheel)));
  }
  if (wheel.length === 0) return -1;
  const hit = wheel.find((s) => local >= s.startAngle && local < s.endAngle);
  return (hit ?? wheel[wheel.length - 1]).index;
}

/**
 * Count how often each label has won, most frequent first; ties in label order, compared
 * with `Intl.Collator(locale)` (the host default when `locale` is omitted).
 */
export function tallyHistory(history: string[], locale?: string | string[]): HistoryTally[] {
  const list = Array.isArray(history) ? history.filter((h) => typeof h === "string" && h) : [];
  if (list.length === 0) return [];

  let compare: (a: string, b: string) => number;
  try {
    compare = new Intl.Collator(locale).compare;
  } catch {
    compare = new Intl.Collator().compare;
  }
  const counts = new Map<string, number>();
  for (const label of list) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  return [...counts.entries()]
    .map(([label, count]) => ({
      label,
      count,
      percent: Math.round((count / list.length) * 1000) / 10,
    }))
    .sort((a, b) => b.count - a.count || compare(a.label, b.label));
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array | null {
  const normalised = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalised + "=".repeat((4 - (normalised.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Pack the entry list into a URL-safe string so a wheel can be shared as a link
 * without storing anything on a server. UTF-8 first, then base64url — a plain
 * `btoa` would throw on the first Cyrillic or emoji entry.
 */
export function encodeWheel(entries: string[]): string {
  const list = entryLines(entries.join("\n"));
  if (list.length === 0) return "";
  return toBase64Url(new TextEncoder().encode(list.join("\n")));
}

/** Read back an `encodeWheel` string; anything malformed yields an empty list. */
export function decodeWheel(value: string): string[] {
  if (typeof value !== "string" || !value) return [];
  const bytes = fromBase64Url(value);
  if (!bytes) return [];
  try {
    // `fatal` so a base64 string that is not valid UTF-8 returns an empty wheel instead
    // of a list full of replacement characters.
    return entryLines(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return [];
  }
}

export const WHEEL_MODES: readonly WheelMode[] = ["keep", "remove", "stock", "knockout"];

export const MIN_SECONDS = 1;
export const MAX_SECONDS = 60;
export const DEFAULT_SECONDS = 5;
export const MAX_TITLE_LENGTH = 80;

/** Everything a link to a wheel carries. */
export interface WheelState {
  /** Lines of the list, chances included. */
  entries: string[];
  mode: WheelMode;
  title: string;
  /** Spin length in seconds. */
  seconds: number;
  colors: string[];
}

export function clampSeconds(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SECONDS;
  return Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(value)));
}

/** Query string of a wheel: only what differs from the defaults is written. */
export function wheelQuery(state: Partial<WheelState>): string {
  const params = new URLSearchParams();
  const encoded = encodeWheel(state.entries ?? []);
  if (encoded) params.set("w", encoded);
  if (state.mode && state.mode !== "keep") params.set("m", state.mode);
  const title = (state.title ?? "").trim().slice(0, MAX_TITLE_LENGTH);
  if (title) params.set("t", title);
  const seconds = clampSeconds(state.seconds ?? DEFAULT_SECONDS);
  if (seconds !== DEFAULT_SECONDS) params.set("s", String(seconds));
  const colors = (state.colors ?? []).map((c) => c.replace("#", ""));
  if (colors.length > 0) params.set("c", colors.join("-"));
  return params.toString();
}

/** Read a `wheelQuery` string back; anything malformed falls back to the default. */
export function readWheelQuery(query: string): WheelState {
  const params = new URLSearchParams(query);
  const mode = params.get("m") as WheelMode | null;
  const seconds = params.get("s");
  return {
    entries: decodeWheel(params.get("w") ?? ""),
    mode: mode && WHEEL_MODES.includes(mode) ? mode : "keep",
    title: (params.get("t") ?? "").trim().slice(0, MAX_TITLE_LENGTH),
    seconds: seconds ? clampSeconds(Number(seconds)) : DEFAULT_SECONDS,
    colors: parsePalette((params.get("c") ?? "").replace(/-/g, " ")),
  };
}

export interface SpinRecord {
  label: string;
  /** Milliseconds since the epoch. */
  at: number;
  /** `win`, `out` (knocked out) or `last` (last one standing). */
  kind: "win" | "out" | "last";
}

/**
 * History as CSV with a BOM, so a spreadsheet opens Cyrillic correctly. Excel splits columns
 * by the list separator of the system: `;` where decimals have a comma, `,` in English.
 */
export function historyCsv(
  records: readonly SpinRecord[],
  header: readonly [string, string, string, string],
  kinds: Readonly<Record<SpinRecord["kind"], string>>,
  delimiter: ";" | "," = ";",
): string {
  const cell = (value: string) => {
    // A leading = + - @ would run as a formula in a spreadsheet.
    const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
    const quoted = safe.includes(delimiter) || safe.includes('"');
    return quoted ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = (at: number) => {
    const d = new Date(at);
    const date = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    return `${date} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  };
  const rows = records.map((r, i) =>
    [String(i + 1), cell(r.label), kinds[r.kind], stamp(r.at)].join(delimiter),
  );
  const bom = String.fromCharCode(0xfeff);
  return `${bom}${[header.join(delimiter), ...rows].join("\r\n")}\r\n`;
}
