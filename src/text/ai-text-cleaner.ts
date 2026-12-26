/**
 * Cleans text pasted from AI chat tools: rewrites dashes and quotes, removes zero-width
 * characters, odd spaces, Markdown bold markers and emoji, and tidies whitespace.
 */

/** How the dashes AI loves should be rewritten. */
export type DashMode = "keep" | "comma" | "hyphen" | "space";

/** What the curly quotes become. */
export type QuoteMode = "keep" | "straight" | "guillemets";

export interface AiTextCleanerOptions {
  /**
   * What to do with em dashes (—), horizontal bars (―) and spaced en dashes (–). Ranges
   * (1990—2000), word links (Monday–Friday) and lines that open with a dash are kept apart.
   */
  dashMode: DashMode;
  /** Straight typewriter quotes, Russian/French «guillemets», or leave them alone. */
  quoteMode: QuoteMode;
  /**
   * Delete zero-width spaces and non-joiners, word joiners, soft hyphens, byte-order marks and
   * direction marks. A non-joiner that spells a word (Persian, Indic scripts) stays.
   */
  removeZeroWidth: boolean;
  /** Turn non-breaking, thin, and ideographic spaces into a plain space. */
  fixUnicodeSpaces: boolean;
  /** The single-character ellipsis (…) becomes three periods. */
  normalizeEllipsis: boolean;
  /** Bullet characters at the start of a line become a hyphen. */
  normalizeBullets: boolean;
  /**
   * Strip Markdown markup, keeping the words: bold and italic markers, the # of a heading and
   * a line that is only a rule (---, ***, ___).
   */
  removeBoldMarkers: boolean;
  /** Remove emoji and pictographs. */
  removeEmoji: boolean;
  /** Collapse runs of spaces inside a line and trim spaces at its end; indentation and tabs stay. */
  tidyWhitespace: boolean;
}

/** How many of each marker a chunk of text contains. */
export interface AiMarkerCounts {
  emDashes: number;
  enDashes: number;
  smartQuotes: number;
  zeroWidth: number;
  unicodeSpaces: number;
  ellipses: number;
  bullets: number;
  boldMarkers: number;
  emoji: number;
  doubleSpaces: number;
}

export interface AiTextCleanerResult {
  text: string;
  before: AiMarkerCounts;
  after: AiMarkerCounts;
  /** Markers that disappeared, never negative. */
  fixes: number;
  charactersBefore: number;
  charactersAfter: number;
  words: number;
}

export const DEFAULT_OPTIONS: AiTextCleanerOptions = {
  dashMode: "comma",
  quoteMode: "straight",
  removeZeroWidth: true,
  fixUnicodeSpaces: true,
  normalizeEllipsis: true,
  normalizeBullets: false,
  removeBoldMarkers: false,
  removeEmoji: false,
  tidyWhitespace: true,
};

const EM_DASH = /[—―]/g;
const EN_DASH = /–/g;
const SMART_QUOTE = /[‘’‚‛“”„‟′″]/g;
// Zero-width space, zero-width non-joiner, word joiner, byte-order mark, soft hyphen and the
// left-to-right / right-to-left marks. Written as an alternation: a zero-width joiner inside a
// character class would also match the glue that holds multi-codepoint emoji together.
const ZERO_WIDTH = /​|‌|⁠|﻿|­|‎|‏/g;
const ZWNJ = "‌";
// Scripts where the zero-width non-joiner is spelling, not junk: Persian "می‌خواهم",
// Kurdish, Urdu and the Indic scripts use it inside words.
const ZWNJ_SCRIPT =
  /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}]/u;
const UNICODE_SPACE = /[   -   　᠎]/g;
const ELLIPSIS = /…/g;
const BULLET_LINE = /^[^\S\n]*[•‣▪●◦∙⁃·][^\S\n]*/gm;
const BOLD_MARKER = /\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__/g;
const ITALIC_MARKER = /(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?!\*)/g;
// _word_ only at word borders, as Markdown reads it: snake_case and file_name_v2 stay.
const UNDERSCORE_ITALIC = /(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\p{L}\p{N}_])/gu;
// A heading's #s and the space after them, at the start of a line (up to three spaces in).
const MD_HEADING = /^([^\S\n]{0,3})#{1,6}[^\S\n]+(?=\S)/gm;
// A thematic break: a line of three or more -, * or _ (spaces allowed between them).
const MD_RULE = /^[^\S\n]{0,3}([-*_])(?:[^\S\n]*\1){2,}[^\S\n]*$/;
const MD_RULE_LINES = /^[^\S\n]{0,3}([-*_])(?:[^\S\n]*\1){2,}[^\S\n]*$/gm;
// A pictograph with its skin-tone modifiers, FE0F and ZWJ-joined parts; a keycap (1️⃣, #️⃣);
// a flag (a pair of regional indicators, which are not Extended_Pictographic); or a stray
// skin-tone modifier.
const EMOJI =
  /\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|️|‍\p{Extended_Pictographic})*|[0-9#*]️?⃣|\p{Regional_Indicator}{1,2}|\p{Emoji_Modifier}/gu;
// Two or more plain spaces after a visible character. Indentation at the start of a line and
// tabs (code, nested lists, tab-separated tables) are not touched.
const DOUBLE_SPACE = /(?<=\S) {2,}/g;
// Trademark and copyright signs are pictographs by Unicode's definition but
// nobody wants them stripped out of a document.
const KEEP_PICTOGRAPHS = new Set(["©", "®", "™"]);

const SMART_QUOTES: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "‚": "'",
  "‛": "'",
  "′": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "‟": '"',
  "″": '"',
};

function countMatches(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function countEmoji(text: string): number {
  let total = 0;
  for (const match of text.matchAll(EMOJI)) {
    if (!KEEP_PICTOGRAPHS.has(match[0])) total += 1;
  }
  return total;
}

/** Count the AI formatting markers in a text without changing anything. */
export function countAiMarkers(text: string): AiMarkerCounts {
  if (!text) {
    return {
      emDashes: 0,
      enDashes: 0,
      smartQuotes: 0,
      zeroWidth: 0,
      unicodeSpaces: 0,
      ellipses: 0,
      bullets: 0,
      boldMarkers: 0,
      emoji: 0,
      doubleSpaces: 0,
    };
  }

  return {
    emDashes: countMatches(text, EM_DASH),
    enDashes: countMatches(text, EN_DASH),
    smartQuotes: countMatches(text, SMART_QUOTE),
    zeroWidth: countZeroWidth(text),
    unicodeSpaces: countMatches(text, UNICODE_SPACE),
    ellipses: countMatches(text, ELLIPSIS),
    bullets: countMatches(text, BULLET_LINE),
    boldMarkers: countMarkdown(text),
    emoji: countEmoji(text),
    doubleSpaces: countMatches(text, DOUBLE_SPACE),
  };
}

export function totalMarkers(counts: AiMarkerCounts): number {
  return (
    counts.emDashes +
    counts.enDashes +
    counts.smartQuotes +
    counts.zeroWidth +
    counts.unicodeSpaces +
    counts.ellipses +
    counts.bullets +
    counts.boldMarkers +
    counts.emoji +
    counts.doubleSpaces
  );
}

/** Which counter a marker belongs to. */
export type AiMarkerKind = keyof AiMarkerCounts;

/** One marker found in the text: where it starts (UTF-16 index) and how long it is. */
export interface AiMarkerHit {
  index: number;
  length: number;
  kind: AiMarkerKind;
}

/**
 * Short names for the characters that cannot be seen, as they are usually written
 * (NBSP for U+00A0). Every character the cleaner removes or replaces unseen is here.
 */
export const INVISIBLE_NAMES: Readonly<Record<string, string>> = {
  "\u00a0": "NBSP",
  "\u202f": "NNBSP",
  "\u2009": "THIN",
  "\u200a": "HAIR",
  "\u2007": "FIGURE",
  "\u2008": "PUNCT",
  "\u2000": "NQSP",
  "\u2001": "MQSP",
  "\u2002": "ENSP",
  "\u2003": "EMSP",
  "\u2004": "3/EMSP",
  "\u2005": "4/EMSP",
  "\u2006": "6/EMSP",
  "\u205f": "MMSP",
  "\u3000": "IDSP",
  "\u1680": "OGHAM",
  "\u180e": "MVS",
  "\u200b": "ZWSP",
  "\u200c": "ZWNJ",
  "\u2060": "WJ",
  "\ufeff": "BOM",
  "\u00ad": "SHY",
  "\u200e": "LRM",
  "\u200f": "RLM",
};

/** "U+00A0" for a character (the first code point of a longer string). */
export function codePointLabel(char: string): string {
  const cp = char.codePointAt(0) ?? 0;
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

function pushAll(hits: AiMarkerHit[], text: string, pattern: RegExp, kind: AiMarkerKind) {
  for (const m of text.matchAll(pattern)) {
    hits.push({ index: m.index ?? 0, length: m[0].length, kind });
  }
}

/** The opening and closing markers of a Markdown pair, not the words between them. */
function pushPairs(hits: AiMarkerHit[], text: string, pattern: RegExp, marker: number) {
  for (const m of text.matchAll(pattern)) {
    // The italic patterns capture the character before the opening marker as group 1.
    const lead = typeof m[1] === "string" && pattern !== BOLD_MARKER ? m[1].length : 0;
    const start = (m.index ?? 0) + lead;
    const end = (m.index ?? 0) + m[0].length;
    hits.push({ index: start, length: marker, kind: "boldMarkers" });
    hits.push({ index: end - marker, length: marker, kind: "boldMarkers" });
  }
}

/**
 * Where each marker of countAiMarkers sits in the text, sorted by position and without
 * overlaps: one hit per dash, quote, invisible character, odd space, ellipsis, bullet and
 * emoji, one per run of spaces, and the markers (not the words) of Markdown.
 */
export function findAiMarkers(text: string): AiMarkerHit[] {
  if (!text) return [];
  const hits: AiMarkerHit[] = [];
  pushAll(hits, text, EM_DASH, "emDashes");
  pushAll(hits, text, EN_DASH, "enDashes");
  pushAll(hits, text, SMART_QUOTE, "smartQuotes");
  for (const m of text.matchAll(ZERO_WIDTH)) {
    const index = m.index ?? 0;
    if (!isSpellingZwnj(text, index)) hits.push({ index, length: 1, kind: "zeroWidth" });
  }
  pushAll(hits, text, UNICODE_SPACE, "unicodeSpaces");
  pushAll(hits, text, ELLIPSIS, "ellipses");
  for (const m of text.matchAll(BULLET_LINE)) {
    const lead = m[0].match(/^[^\S\n]*/)?.[0].length ?? 0;
    hits.push({ index: (m.index ?? 0) + lead, length: 1, kind: "bullets" });
  }
  // Rule lines first; the same characters are then blanked so they are not read as italic.
  let rest = text;
  for (const m of text.matchAll(MD_RULE_LINES)) {
    const start = m.index ?? 0;
    const body = m[0].trim();
    const offset = m[0].indexOf(body);
    hits.push({ index: start + offset, length: body.length, kind: "boldMarkers" });
    rest = rest.slice(0, start) + " ".repeat(m[0].length) + rest.slice(start + m[0].length);
  }
  for (const m of rest.matchAll(MD_HEADING)) {
    const indent = m[1].length;
    const marks = m[0].trimEnd().length - indent;
    hits.push({ index: (m.index ?? 0) + indent, length: marks, kind: "boldMarkers" });
  }
  pushPairs(hits, rest, BOLD_MARKER, 2);
  pushPairs(hits, rest, ITALIC_MARKER, 1);
  pushPairs(hits, rest, UNDERSCORE_ITALIC, 1);
  for (const m of text.matchAll(EMOJI)) {
    if (!KEEP_PICTOGRAPHS.has(m[0])) {
      hits.push({ index: m.index ?? 0, length: m[0].length, kind: "emoji" });
    }
  }
  pushAll(hits, text, DOUBLE_SPACE, "doubleSpaces");

  hits.sort((a, b) => a.index - b.index || b.length - a.length);
  const out: AiMarkerHit[] = [];
  let end = 0;
  for (const hit of hits) {
    if (hit.index < end) continue;
    out.push(hit);
    end = hit.index + hit.length;
  }
  return out;
}

/** A line that opens with a dash is dialogue (Russian, French, Spanish) or a list item. */
const DIALOGUE_LINE = /^[^\S\n]*[–—―]/;
// An unspaced dash between two digits is a range: 1990—2000, 1—2—3. The lookarounds let a
// chain convert in one pass. The minus sign (U+2212) is not a dash and is never touched.
const DIGIT_RANGE = /(?<=\d)[–—―](?=\d)/g;
// An unspaced en dash between two words links them: Monday–Friday, New York–London, A–Z.
const WORD_LINK = /(?<=[\p{L}\p{N}])–(?=[\p{L}\p{N}])/gu;
const SENTENCE_DASH = /[^\S\n]*[–—―][^\S\n]*/g;

function rewriteLineDashes(line: string, mode: DashMode): string {
  // In a dialogue line the dashes around the author's words are punctuation too:
  // «— Привет, — сказал он. — Как дела?» keeps every one of them.
  if (DIALOGUE_LINE.test(line)) return line;

  const out = line.replace(DIGIT_RANGE, "-").replace(WORD_LINK, "-");
  const replacement = mode === "comma" ? ", " : mode === "hyphen" ? " - " : " ";

  return out.replace(SENTENCE_DASH, (match: string, offset: number) => {
    // A dangling dash at the end of a line gets dropped, commas included:
    // "the point was, \n" reads worse than "the point was\n".
    if (offset + match.length >= out.length) return "";
    const prev = out[offset - 1] ?? "";
    const next = out[offset + match.length] ?? "";
    // A spaced dash between numbers may be a range ("pages 5 – 10") or a pause
    // ("В 2020 — 15 человек"). A spaced hyphen reads right either way; a comma or
    // a glued "2020-15" would not.
    if (/\d/.test(prev) && /\d/.test(next)) return " - ";
    // Already punctuated: "wait, — he said" only needs the space.
    if (mode === "comma" && prev && ",;:.!?…".includes(prev)) return " ";
    return replacement;
  });
}

function rewriteDashes(text: string, mode: DashMode): string {
  if (mode === "keep") return text;
  return text
    .split("\n")
    .map((line) => rewriteLineDashes(line, mode))
    .join("\n");
}

/**
 * Straight double quotes become «…», with „…“ for a quote inside a quote. Opening or
 * closing is decided by the previous character rather than by alternating, so one
 * unbalanced quote earlier in the text does not flip every pair after it. A quote right
 * after a digit with no quote open is an inch mark (5" wide) and stays straight. The
 * nesting level resets at every line break.
 */
function toGuillemets(text: string): string {
  if (!text.includes('"')) return text;
  // Pieces in an array, the previous output character worked out from the input: reading the
  // last character of a string that grows by += flattens it on every quote, which is
  // quadratic and froze the tab on a long paste.
  const parts: string[] = [];
  let from = 0;
  let depth = 0;
  let prevQuote = -2;
  let prevMark = "";
  let nextBreak = text.indexOf("\n");
  for (let i = text.indexOf('"'); i !== -1; i = text.indexOf('"', i + 1)) {
    if (nextBreak !== -1 && nextBreak < i) {
      depth = 0;
      nextBreak = text.indexOf("\n", i);
    }
    // Output and input differ only where a quote was replaced.
    const prev = i === 0 ? "" : i - 1 === prevQuote ? prevMark : text[i - 1];
    let mark: string;
    if (prev === "" || /[\s([{«„—–-]/.test(prev)) {
      mark = depth === 0 ? "«" : "„";
      depth += 1;
    } else if (depth === 0) {
      mark = /\d/.test(prev) ? '"' : "»";
    } else {
      depth -= 1;
      mark = depth === 0 ? "»" : "“";
    }
    parts.push(text.slice(from, i), mark);
    from = i + 1;
    prevQuote = i;
    prevMark = mark;
  }
  parts.push(text.slice(from));
  return parts.join("");
}

/** A zero-width non-joiner between two letters of a script that spells with it. */
function isSpellingZwnj(full: string, offset: number): boolean {
  return (
    full[offset] === ZWNJ &&
    ZWNJ_SCRIPT.test(full[offset - 1] ?? "") &&
    ZWNJ_SCRIPT.test(full[offset + 1] ?? "")
  );
}

function removeZeroWidth(text: string): string {
  return text.replace(ZERO_WIDTH, (char: string, offset: number, full: string) =>
    isSpellingZwnj(full, offset) ? char : "",
  );
}

function countZeroWidth(text: string): number {
  let total = 0;
  for (const match of text.matchAll(ZERO_WIDTH)) {
    if (!isSpellingZwnj(text, match.index ?? 0)) total += 1;
  }
  return total;
}

function stripEmoji(text: string): string {
  return text.replace(EMOJI, (match) => (KEEP_PICTOGRAPHS.has(match) ? match : ""));
}

/** Bold/italic pairs, headings and rule lines; a rule line is not also read as italic. */
function countMarkdown(text: string): number {
  const rules = countMatches(text, MD_RULE_LINES);
  const rest = rules > 0 ? text.replace(MD_RULE_LINES, "") : text;
  return (
    rules +
    countMatches(rest, MD_HEADING) +
    countMatches(rest, BOLD_MARKER) +
    countMatches(rest, ITALIC_MARKER) +
    countMatches(rest, UNDERSCORE_ITALIC)
  );
}

/**
 * Drop rule lines (---, ***) and the blank line after one when there is a blank line before
 * it too, so "a\n\n---\n\nb" becomes "a\n\nb" rather than three empty lines.
 */
function dropRuleLines(text: string): string {
  if (!MD_RULE_LINES.test(text)) return text;
  MD_RULE_LINES.lastIndex = 0;
  const lines = text.split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!MD_RULE.test(lines[i])) {
      kept.push(lines[i]);
      continue;
    }
    const blankBefore = kept.length === 0 || kept[kept.length - 1].trim() === "";
    if (blankBefore && i + 1 < lines.length && lines[i + 1].trim() === "") i += 1;
  }
  return kept.join("\n");
}

function stripMarkdown(text: string): string {
  return dropRuleLines(text)
    .replace(MD_HEADING, (_match, indent: string) => indent)
    .replace(BOLD_MARKER, (_match, bold?: string, underscored?: string) =>
      bold !== undefined ? bold : (underscored ?? ""),
    )
    .replace(ITALIC_MARKER, (_match, lead: string, inner: string) => `${lead}${inner}`)
    .replace(UNDERSCORE_ITALIC, (_match, lead: string, inner: string) => `${lead}${inner}`);
}

/** Apply the selected rules. The order is fixed because it matters. */
export function cleanAiText(text: string, options: AiTextCleanerOptions): string {
  if (!text) return "";

  let out = text.replace(/\r\n?/g, "\n");

  if (options.removeZeroWidth) {
    out = removeZeroWidth(out);
  }

  if (options.fixUnicodeSpaces) {
    out = out.replace(UNICODE_SPACE, " ");
  }

  if (options.removeEmoji) {
    out = stripEmoji(out);
  }

  if (options.normalizeEllipsis) {
    out = out.replace(ELLIPSIS, "...");
  }

  if (options.quoteMode !== "keep") {
    out = out.replace(SMART_QUOTE, (char) => SMART_QUOTES[char] ?? char);
  }

  if (options.quoteMode === "guillemets") {
    out = toGuillemets(out);
  }

  out = rewriteDashes(out, options.dashMode);

  if (options.normalizeBullets) {
    out = out.replace(BULLET_LINE, (match) => {
      const indent = match.match(/^[^\S\n]*/)?.[0] ?? "";
      return `${indent}- `;
    });
  }

  if (options.removeBoldMarkers) {
    out = stripMarkdown(out);
  }

  if (options.tidyWhitespace) {
    // Runs of spaces inside a line and spaces at its end. Indentation and tabs stay.
    out = out.replace(DOUBLE_SPACE, " ").replace(/ +$/gm, "");
  }

  return out;
}

/**
 * Clean the text and report what changed.
 * Empty input returns zeroed counts rather than throwing.
 */
export function cleanAiTextWithStats(
  text: string,
  options: AiTextCleanerOptions = DEFAULT_OPTIONS,
): AiTextCleanerResult {
  const before = countAiMarkers(text);
  const cleaned = cleanAiText(text, options);
  const after = countAiMarkers(cleaned);
  const trimmed = cleaned.trim();

  return {
    text: cleaned,
    before,
    after,
    fixes: Math.max(0, totalMarkers(before) - totalMarkers(after)),
    charactersBefore: text.length,
    charactersAfter: cleaned.length,
    words: trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0,
  };
}
