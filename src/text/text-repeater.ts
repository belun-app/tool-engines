/**
 * Repeats a text a given number of times, or until the result has an exact length, with a
 * separator, optional numbering and escape sequences, within a maximum count and output size.
 * The whole input can be repeated, or each of its lines in place.
 */

import { segmentGraphemes } from "../_graphemes.js";

/** "times": `count` is the number of copies. "characters": `count` is the exact result length. */
export type RepeatUnit = "times" | "characters";
/** "text": the whole input is one unit. "lines": every line is repeated in place. */
export type RepeatScope = "text" | "lines";
/** How a copy number looks: "1. ", "1) ", "#1 " or "№1 ". */
export type NumberStyle = "dot" | "paren" | "hash" | "numero";
const NUMBER_STYLES: readonly NumberStyle[] = ["dot", "paren", "hash", "numero"];

export interface RepeatTextOptions {
  /**
   * How many copies to produce (unit "times", clamped to 1…MAX_REPETITIONS), or the exact
   * length of the result in UTF-16 code units (unit "characters", clamped to
   * 1…MAX_OUTPUT_CHARACTERS).
   */
  count: number;
  /** Defaults to "times". */
  unit?: RepeatUnit;
  /** Defaults to "text". Ignored with unit "characters", which always fills the whole text. */
  scope?: RepeatScope;
  /**
   * Text placed between copies. Backslash escapes `\n`, `\r`, `\t` and `\\` are expanded,
   * so a separator of "\n" produces a real line break.
   */
  separator?: string;
  /** Prefix every copy with its ordinal, e.g. "1. text". */
  numbered?: boolean;
  /** The first ordinal; a whole number from 0 to MAX_NUMBER_START. Defaults to 1. */
  numberStart?: number;
  /** Pad ordinals with zeros to the width of the largest one: 01 … 12. */
  numberPad?: boolean;
  /** Defaults to "dot". */
  numberStyle?: NumberStyle;
  /** Append the separator after the final copy too (unit "times" only). */
  trailingSeparator?: boolean;
}

export interface RepeatTextResult {
  text: string;
  /** Whole copies in the result (a copy cut short to hit an exact length is not counted). */
  repetitions: number;
  characters: number;
  charactersNoSpaces: number;
  words: number;
  lines: number;
  /** True when the result hit MAX_OUTPUT_CHARACTERS and was cut short. */
  truncated: boolean;
  /** True when the requested count was above the maximum for its unit and was lowered. */
  capped: boolean;
  /** Unit "characters": the length that was aimed at (after clamping), otherwise 0. */
  target: number;
  /** Unit "characters": characters of the last copy that made it in when it was cut, else 0. */
  partial: number;
  /**
   * Unit "characters": how many characters the result is short of the target because the
   * next user-perceived character (an emoji, a flag, a letter with an accent, CR LF) is
   * longer than the room left and is never cut into parts.
   */
  shortBy: number;
  /** Unit "characters", when shortBy > 0: the length of the character that did not fit. */
  nextWidth: number;
}

export const MAX_REPETITIONS = 100_000;
export const MAX_OUTPUT_CHARACTERS = 2_000_000;
export const MAX_NUMBER_START = 1_000_000_000;

const EMPTY: RepeatTextResult = {
  text: "",
  repetitions: 0,
  characters: 0,
  charactersNoSpaces: 0,
  words: 0,
  lines: 0,
  truncated: false,
  capped: false,
  target: 0,
  partial: 0,
  shortBy: 0,
  nextWidth: 0,
};

/** Turn the literal two-character sequences \n, \r, \t and \\ into the characters they name. */
export function expandEscapes(raw: string): string {
  return raw.replace(/\\(.)/g, (match, char: string) => {
    if (char === "n") return "\n";
    if (char === "r") return "\r";
    if (char === "t") return "\t";
    if (char === "\\") return "\\";
    return match;
  });
}

/** The ordinal prefix of one copy, e.g. numberLabel(7, 2, "paren") → "07) ". */
export function numberLabel(n: number, width: number, style: NumberStyle = "dot"): string {
  const digits = String(n).padStart(width, "0");
  if (style === "paren") return `${digits}) `;
  if (style === "hash") return `#${digits} `;
  if (style === "numero") return `№${digits} `;
  return `${digits}. `;
}

interface Numbering {
  on: boolean;
  start: number;
  pad: boolean;
  style: NumberStyle;
}

function piece(input: string, index: number, width: number, numbering: Numbering): string {
  return numbering.on
    ? numberLabel(numbering.start + index, width, numbering.style) + input
    : input;
}

function widthFor(numbering: Numbering, copies: number): number {
  return numbering.pad ? String(numbering.start + Math.max(copies, 1) - 1).length : 1;
}

/** Characters of `chunk` sent to the segmenter when it is cut: the room plus this margin. */
const CUT_LOOKAHEAD = 256;

/**
 * The longest prefix of `chunk` not longer than `room` that ends on a grapheme boundary,
 * and the length of the grapheme that starts right after it.
 */
function cutAtGrapheme(chunk: string, room: number): { take: number; next: number } {
  let take = 0;
  for (const g of segmentGraphemes(chunk.slice(0, room + CUT_LOOKAHEAD))) {
    if (take + g.length > room) return { take, next: g.length };
    take += g.length;
  }
  return { take, next: 0 };
}

function finish(
  text: string,
  fields: Partial<RepeatTextResult> & { repetitions: number },
): RepeatTextResult {
  const trimmed = text.trim();
  return {
    ...EMPTY,
    ...fields,
    text,
    characters: text.length,
    charactersNoSpaces: text.replace(/\s/g, "").length,
    words: trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0,
    lines: text ? text.split(/\r\n|\r|\n/).length : 0,
  };
}

/** Copies of `input` joined by `separator`, stopping before the total passes `limit`. */
function repeatTimes(
  input: string,
  count: number,
  separator: string,
  numbering: Numbering,
  trailing: boolean,
  limit: number,
) {
  const width = widthFor(numbering, count);
  const parts: string[] = [];
  let length = 0;
  let repetitions = 0;
  let truncated = false;

  for (let i = 0; i < count; i++) {
    const p = piece(input, i, width, numbering);
    const chunk = i === 0 ? p : separator + p;
    if (length + chunk.length > limit) {
      truncated = true;
      break;
    }
    parts.push(chunk);
    length += chunk.length;
    repetitions++;
  }

  if (trailing && !truncated && separator && length + separator.length <= limit) {
    parts.push(separator);
    length += separator.length;
  }

  return { text: parts.join(""), length, repetitions, truncated };
}

/** Copies of `input` joined by `separator` until the result is exactly `target` long. */
function fillTo(
  input: string,
  target: number,
  separator: string,
  numbering: Numbering,
  width: number,
) {
  const parts: string[] = [];
  let length = 0;
  let repetitions = 0;
  let partial = 0;
  let shortBy = 0;
  let nextWidth = 0;
  let started = 0;

  for (let i = 0; length < target; i++) {
    const p = piece(input, i, width, numbering);
    const chunk = i === 0 ? p : separator + p;
    started++;
    if (length + chunk.length <= target) {
      parts.push(chunk);
      length += chunk.length;
      repetitions++;
      continue;
    }
    const room = target - length;
    const { take, next } = cutAtGrapheme(chunk, room);
    if (take < room) {
      shortBy = room - take;
      nextWidth = next;
    }
    const cut = chunk.slice(0, take);
    parts.push(cut);
    length += cut.length;
    partial = Math.max(0, cut.length - (i === 0 ? 0 : separator.length));
    break;
  }

  return { text: parts.join(""), repetitions, partial, shortBy, nextWidth, started };
}

/**
 * Exact length with zero-padded numbers. A wider pad makes every copy longer, so fewer copies
 * fit, which may need a narrower pad: try the widths from narrow to wide and take the first one
 * that is exactly the width of the last number shown; failing that, the first one that is the
 * width of the last whole copy's number (the cut copy then shows the start of a wider number).
 */
function fillPadded(input: string, target: number, separator: string, numbering: Numbering) {
  const first = String(numbering.start).length;
  const widest = String(numbering.start + MAX_OUTPUT_CHARACTERS).length;
  let fallback: ReturnType<typeof fillTo> | null = null;
  let last: ReturnType<typeof fillTo> | null = null;
  for (let width = first; width <= widest; width++) {
    const r = fillTo(input, target, separator, numbering, width);
    last = r;
    const shown = widthFor(numbering, r.started);
    if (shown === width) return r;
    if (!fallback && widthFor(numbering, r.repetitions) === width) fallback = r;
    // Wider pads only fit fewer copies, so the needed width cannot catch up any more.
    if (shown < width) break;
  }
  return fallback ?? (last as ReturnType<typeof fillTo>);
}

export function repeatText(input: string, options: RepeatTextOptions): RepeatTextResult {
  const requested = Math.floor(Number(options.count));

  if (!input || !Number.isFinite(requested) || requested < 1) {
    return { ...EMPTY };
  }

  const unit: RepeatUnit = options.unit === "characters" ? "characters" : "times";
  const scope: RepeatScope = options.scope === "lines" ? "lines" : "text";
  const separator = expandEscapes(options.separator ?? "");
  const startRaw = Math.floor(Number(options.numberStart ?? 1));
  const numbering: Numbering = {
    on: options.numbered === true,
    start: Number.isFinite(startRaw) ? Math.min(Math.max(startRaw, 0), MAX_NUMBER_START) : 1,
    pad: options.numberPad === true,
    style: NUMBER_STYLES.includes(options.numberStyle as NumberStyle)
      ? (options.numberStyle as NumberStyle)
      : "dot",
  };

  if (unit === "characters") {
    const target = Math.min(requested, MAX_OUTPUT_CHARACTERS);
    const capped = requested > MAX_OUTPUT_CHARACTERS;
    const r =
      numbering.on && numbering.pad
        ? fillPadded(input, target, separator, numbering)
        : fillTo(input, target, separator, numbering, 1);
    return finish(r.text, {
      repetitions: r.repetitions,
      capped,
      target,
      partial: r.partial,
      shortBy: r.shortBy,
      nextWidth: r.nextWidth,
    });
  }

  const count = Math.min(requested, MAX_REPETITIONS);
  const capped = requested > MAX_REPETITIONS;
  const trailing = options.trailingSeparator === true;

  if (scope === "text") {
    const r = repeatTimes(input, count, separator, numbering, trailing, MAX_OUTPUT_CHARACTERS);
    return finish(r.text, { repetitions: r.repetitions, truncated: r.truncated, capped });
  }

  const lines = input.split(/\r\n|\r|\n/);
  const out: string[] = [];
  let length = 0;
  let repetitions = 0;
  let truncated = false;

  for (let i = 0; i < lines.length; i++) {
    const glue = i === 0 ? 0 : 1;
    const room = MAX_OUTPUT_CHARACTERS - length - glue;
    if (room < 0) {
      truncated = true;
      break;
    }
    const line = lines[i] ?? "";
    // An empty line stays one empty line: copies of nothing would only repeat the separator.
    const r = line ? repeatTimes(line, count, separator, numbering, trailing, room) : null;
    out.push(r ? r.text : "");
    length += glue + (r ? r.length : 0);
    repetitions += r ? r.repetitions : 0;
    if (r?.truncated) {
      truncated = true;
      break;
    }
  }

  return finish(out.join("\n"), { repetitions, truncated, capped });
}
