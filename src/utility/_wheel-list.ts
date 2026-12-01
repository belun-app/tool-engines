/**
 * The text side of the wheel: one entry per line, an optional chance at the end of the line,
 * and the edits a spin makes to that text (drop a line, use up one prize, bring lines back).
 */
import { type RandomSource, shuffle } from "../_random.js";

/** Hard caps so a pasted novel cannot lock up the renderer. */
export const MAX_ENTRIES = 500;
export const MAX_LABEL_LENGTH = 120;
/** Weights above this are clamped; three decimals are kept. */
export const MAX_WEIGHT = 10_000;

/** A line longer than this is cut before anything reads it (label + chance fit easily). */
const MAX_LINE_LENGTH = 400;

const WEIGHT_SCALE = 1000;

/** Sums above this are scaled down, so that knockout sizes (n × sum) stay exact integers. */
const MAX_TOTAL = 2 ** 43;

export interface WheelEntry {
  label: string;
  /** 1 when the line carries no chance. 0 keeps the line in the list but off the wheel. */
  weight: number;
  /** The line has its own number: `*3`, `| 30`, `| 5%`, or a second spreadsheet column. */
  explicit: boolean;
  /** The number is a percentage of the whole wheel (`| 5%`). */
  percent: boolean;
  /** Index of the line in the text, for editing it in place. */
  line: number;
}

export interface ParsedWheel {
  entries: WheelEntry[];
  /** Lines left out because the wheel holds `MAX_ENTRIES`. */
  truncated: number;
  /** Lines whose label already appeared higher up (case-insensitive). */
  duplicates: number;
}

/**
 * `exact`: percentages add up to 100 (or there are none). `rest`: lines without a percentage
 * share what is left of 100 %. `scaled`: the percentages do not add up, so they are read as
 * proportions. With `exact` and `scaled`, lines without a percentage may get nothing: see
 * `WheelWeights.crowdedOut`.
 */
export type PercentNote = "exact" | "rest" | "scaled";

export interface WheelWeights {
  /** Whole-number weights, one per entry, in lowest terms. */
  units: number[];
  total: number;
  /** Sum of the percentages in the list, null when no line has one. */
  percentSum: number | null;
  note: PercentNote;
  /** Lines without a percentage that are off the wheel: the others take 100 % or more. */
  crowdedOut: number;
}

const splitLines = (text: string): string[] =>
  typeof text === "string" ? text.split(/\r\n|\n|\r/) : [];

/** Split text into one trimmed, non-empty label per line. */
export function parseEntries(text: string): string[] {
  return splitLines(text)
    .map((line) => line.trim().slice(0, MAX_LABEL_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_ENTRIES);
}

/** The lines that hold an entry, chances included, as they are packed into a link. */
export function entryLines(text: string): string[] {
  return splitLines(text)
    .map((line) => line.trim().slice(0, MAX_LINE_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_ENTRIES);
}

// `*3` and `×3` need a space before and none after, so "10 × 15" and "3×3" stay labels.
// `|`, Tab and `;` (CSV) may have spaces. "x64" and "Скидка 10%" are never chances.
const CHANCE = /^(.*?)(?:\s[*×](?=\d)|\s*[|\t;]\s*)(\d{1,9}(?:[.,]\d{1,9})?)\s?(%?)$/su;

function clampWeight(value: number): number {
  return Math.min(MAX_WEIGHT, Math.round(value * WEIGHT_SCALE) / WEIGHT_SCALE);
}

/** One line of the list: its label and its chance, if it has one. */
export function parseEntry(raw: string, line = 0): WheelEntry | null {
  const text = raw.trim().slice(0, MAX_LINE_LENGTH);
  if (!text) return null;
  const match = CHANCE.exec(text);
  const label = (match?.[1] ?? "").trim();
  if (!match || !label) {
    const plain = text.slice(0, MAX_LABEL_LENGTH).trim();
    return { label: plain, weight: 1, explicit: false, percent: false, line };
  }
  return {
    label: label.slice(0, MAX_LABEL_LENGTH).trim(),
    weight: clampWeight(Number(match[2].replace(",", "."))),
    explicit: true,
    percent: match[3] === "%",
    line,
  };
}

const sameLabel = (label: string) => label.toLocaleLowerCase();

export function parseWheel(text: string): ParsedWheel {
  const entries: WheelEntry[] = [];
  let truncated = 0;
  let duplicates = 0;
  const seen = new Set<string>();
  for (const [i, raw] of splitLines(text).entries()) {
    const entry = parseEntry(raw, i);
    if (!entry) continue;
    if (entries.length >= MAX_ENTRIES) {
      truncated++;
      continue;
    }
    const key = sameLabel(entry.label);
    if (seen.has(key)) duplicates++;
    seen.add(key);
    entries.push(entry);
  }
  return { entries, truncated, duplicates };
}

const sumOf = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y > 0) [x, y] = [y, x % y];
  return x;
}

/** Whole-number weights in lowest terms; only a sum past 2^43 loses precision. */
function reduceUnits(units: number[]): number[] {
  const divisor = units.reduce((acc, u) => gcd(acc, u), 0);
  if (divisor === 0) return units;
  const small = units.map((u) => u / divisor);
  const total = sumOf(small);
  if (total <= MAX_TOTAL) return small;
  return small.map((u) => (u === 0 ? 0 : Math.max(1, Math.round((u / total) * MAX_TOTAL))));
}

/**
 * Turn the list into whole-number weights the generator can draw from without rounding.
 * Lines with a percentage get exactly that share; lines without one split the rest of the
 * 100 % (in proportion to their own weights). If nothing is left to split, they get nothing.
 * Percentages that do not add up to 100 are used as proportions.
 */
export function resolveWeights(entries: readonly WheelEntry[]): WheelWeights {
  const scaled = entries.map((e) => Math.round(Math.max(0, e.weight) * WEIGHT_SCALE));
  if (!entries.some((e) => e.percent)) {
    const units = reduceUnits(scaled);
    return { units, total: sumOf(units), percentSum: null, note: "exact", crowdedOut: 0 };
  }

  const hundred = 100 * WEIGHT_SCALE;
  const percents = sumOf(scaled.filter((_, i) => entries[i].percent));
  const rest = sumOf(scaled.filter((_, i) => !entries[i].percent));
  const percentSum = percents / WEIGHT_SCALE;
  if (rest > 0 && percents < hundred) {
    const units = reduceUnits(
      scaled.map((s, i) => (entries[i].percent ? s * rest : s * (hundred - percents))),
    );
    return { units, total: sumOf(units), percentSum, note: "rest", crowdedOut: 0 };
  }
  const units = reduceUnits(scaled.map((s, i) => (entries[i].percent ? s : 0)));
  const crowdedOut = scaled.filter((s, i) => s > 0 && !entries[i].percent).length;
  const note: PercentNote = percents === hundred ? "exact" : "scaled";
  return { units, total: sumOf(units), percentSum, note, crowdedOut };
}

/** Write an entry back as a line of the list; it always reads back as the same entry. */
export function formatEntry(label: string, weight: number, percent = false): string {
  const w = clampWeight(Math.max(0, Number.isFinite(weight) ? weight : 1));
  if (percent) return `${label} | ${w}%`;
  // A label that itself looks like "label + chance" needs its own number to survive.
  if (w === 1 && parseEntry(label)?.explicit === false) return label;
  return `${label} *${w}`;
}

/** Replace the weight of one line, keeping every other line as typed. */
export function setWeight(text: string, line: number, weight: number, percent = false): string {
  const lines = splitLines(text);
  const entry = parseEntry(lines[line] ?? "", line);
  if (!entry) return text;
  lines[line] = formatEntry(entry.label, weight, percent);
  return lines.join("\n");
}

/** What a spin took off the list, kept so it can be put back. */
export interface Removal {
  label: string;
  /** `line`: the whole line went. `one`: one unit of a prize went. */
  kind: "line" | "one";
  /** Index the line had. */
  at: number;
  /** The line as it was before. */
  raw: string;
}

export interface EditResult {
  text: string;
  removal: Removal | null;
}

/**
 * Where an entry parsed earlier is now: its own line, or the first other line with the same
 * label when the text was edited meanwhile. -1 when it is gone.
 */
export function lineOf(text: string, label: string, line: number): number {
  const lines = splitLines(text);
  if (parseEntry(lines[line] ?? "")?.label === label) return line;
  return lines.findIndex((l) => parseEntry(l)?.label === label);
}

/** Take the whole line off the list. */
export function removeLine(text: string, line: number): EditResult {
  const lines = splitLines(text);
  const entry = parseEntry(lines[line] ?? "", line);
  if (!entry) return { text, removal: null };
  const [raw] = lines.splice(line, 1);
  return { text: lines.join("\n"), removal: { label: entry.label, kind: "line", at: line, raw } };
}

/**
 * Use up one prize: `Кружка *3` becomes `Кружка *2`, the last one leaves the list. A line with
 * a percentage has a chance, not a quantity, so it leaves at once.
 */
export function takeOne(text: string, line: number): EditResult {
  const lines = splitLines(text);
  const entry = parseEntry(lines[line] ?? "", line);
  if (!entry) return { text, removal: null };
  if (entry.percent || entry.weight <= 1) return removeLine(text, line);
  const raw = lines[line];
  lines[line] = formatEntry(entry.label, entry.weight - 1);
  return { text: lines.join("\n"), removal: { label: entry.label, kind: "one", at: line, raw } };
}

/** Put removed lines and prizes back, last removed first. */
export function restoreLines(text: string, removals: readonly Removal[]): string {
  const lines = text === "" ? [] : splitLines(text);
  for (const removal of [...removals].reverse()) {
    if (removal.kind === "line") {
      lines.splice(Math.min(Math.max(0, removal.at), lines.length), 0, removal.raw);
      continue;
    }
    const at = lineOf(lines.join("\n"), removal.label, removal.at);
    const entry = at === -1 ? null : parseEntry(lines[at]);
    if (entry) lines[at] = formatEntry(entry.label, entry.weight + 1, entry.percent);
    else lines.push(formatEntry(removal.label, 1));
  }
  return lines.join("\n");
}

/** Keep the first line of every label (case-insensitive) and drop blank lines. */
export function uniqueLines(text: string): string {
  const seen = new Set<string>();
  return splitLines(text)
    .filter((raw) => {
      const entry = parseEntry(raw);
      if (!entry) return false;
      const key = sameLabel(entry.label);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join("\n");
}

export type NumberRangeError = "not-integer" | "empty" | "too-many";

/** Numbers `from`…`to` as a list, one per line; no lines and a reason when impossible. */
export function numberRange(
  from: number,
  to: number,
  step = 1,
): { lines: string[]; error: NumberRangeError | null } {
  if (![from, to, step].every(Number.isSafeInteger)) return { lines: [], error: "not-integer" };
  if (step < 1 || to < from) return { lines: [], error: "empty" };
  const count = Math.floor((to - from) / step) + 1;
  if (count > MAX_ENTRIES) return { lines: [], error: "too-many" };
  return { lines: Array.from({ length: count }, (_, i) => String(from + i * step)), error: null };
}

/** The entries in a random order, chances included; blank lines go. */
export function shuffleLines(text: string, rng?: RandomSource): string {
  return shuffle(entryLines(text), rng).join("\n");
}

/** The entries by label, numbers inside labels in numeric order. */
export function sortLines(text: string, locale?: string): string {
  const { compare } = new Intl.Collator(locale, { numeric: true });
  const label = (line: string) => parseEntry(line)?.label ?? line;
  return entryLines(text)
    .sort((a, b) => compare(label(a), label(b)))
    .join("\n");
}
