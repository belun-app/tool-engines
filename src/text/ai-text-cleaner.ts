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
  /** Strip Markdown bold and italic markers, keeping the words. */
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
    boldMarkers:
      countMatches(text, BOLD_MARKER) +
      countMatches(text, ITALIC_MARKER) +
      countMatches(text, UNDERSCORE_ITALIC),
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
  let out = "";
  let depth = 0;
  for (const char of text) {
    if (char === "\n") depth = 0;
    if (char !== '"') {
      out += char;
      continue;
    }
    const prev = out.length > 0 ? out[out.length - 1] : "";
    if (prev === "" || /[\s([{«„—–-]/.test(prev)) {
      out += depth === 0 ? "«" : "„";
      depth += 1;
    } else if (depth === 0) {
      out += /\d/.test(prev) ? '"' : "»";
    } else {
      depth -= 1;
      out += depth === 0 ? "»" : "“";
    }
  }
  return out;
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
    out = out
      .replace(BOLD_MARKER, (_match, bold?: string, underscored?: string) =>
        bold !== undefined ? bold : (underscored ?? ""),
      )
      .replace(ITALIC_MARKER, (_match, lead: string, inner: string) => `${lead}${inner}`)
      .replace(UNDERSCORE_ITALIC, (_match, lead: string, inner: string) => `${lead}${inner}`);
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
