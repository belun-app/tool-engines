/**
 * Whitespace cleanup: collapses spaces, trims lines, removes or collapses empty lines,
 * converts tabs, normalises Unicode spaces and fixes spacing around punctuation.
 */

import {
  type IndentMode,
  convertIndent,
  countFillers,
  joinHyphens,
  removeFillers,
  replaceSpaces,
} from "./_whitespace-extras.js";

export {
  FILLER_CODE_POINTS,
  INDENT_MODES,
  type IndentMode,
  type Suggestion,
  convertIndent,
  countFillers,
  joinHyphens,
  replaceSpaces,
  suggestMode,
} from "./_whitespace-extras.js";

export interface WhitespaceOptions {
  /** Collapse runs of spaces and tabs inside a line down to a single space. */
  collapseSpaces: boolean;
  /** Strip leading and trailing whitespace from every line. */
  trimLines: boolean;
  /** Drop lines that are empty or contain only whitespace. */
  removeEmptyLines: boolean;
  /** Collapse runs of two or more blank lines down to one. */
  collapseBlankLines: boolean;
  /** Remove every space, tab, and line break, leaving one unbroken run of text. */
  removeAllWhitespace: boolean;
  /** Convert tab characters to a single space before other rules run. */
  tabsToSpaces: boolean;
  /**
   * Replace non-breaking and other look-alike spaces with a plain space and delete
   * zero-width characters. Off: a single non-breaking space survives every other rule.
   */
  normalizeUnicode: boolean;
  /**
   * Remove spaces before , . ; : ! ? … ) ] » and after ( [ «, the debris Word and OCR
   * leave behind ("слово , слово" → "слово, слово").
   */
  fixPunctuation: boolean;
  /** Join the lines of a paragraph with a space; blank lines between paragraphs stay. */
  joinLines: boolean;
  /** Put a word hyphenated at a line end back together: "inter-\nnational". */
  joinHyphens: boolean;
  /** Remove every space and tab but keep the line breaks: a column stays a column. */
  removeSpaces: boolean;
  /** Strip whitespace at the end of every line and keep the indentation. */
  trimEnds: boolean;
  /** Remove the group spaces inside numbers: "1 500 000" becomes "1500000". */
  joinNumbers: boolean;
  /** Close up letter-spaced words: "п р и к а з" becomes "приказ". */
  joinLetters: boolean;
  /** Add the space missing after a punctuation mark between Russian words. */
  addPunctuationSpaces: boolean;
  /** Put non-breaking spaces where Russian typography wants them. Runs last. */
  typographicNbsp: boolean;
  /** Strip whitespace at the start of every line and keep what stands at the end. */
  trimStarts: boolean;
  /** Put the whole text on one line, with a space where a line break was. */
  singleLine: boolean;
  /**
   * Treat a tab as the border of a spreadsheet cell: every cell is cleaned on its own, tabs and
   * rows stay where they are, so the result pastes back into the same columns.
   */
  keepTabs: boolean;
  /** Delete soft hyphens, direction marks and other invisible characters that are not spaces. */
  removeFillers: boolean;
}

/** Choices that are not on/off rules. */
export interface WhitespaceExtras {
  /** What to put in place of every space left after cleaning; undefined keeps the spaces. */
  replaceWith?: string;
  /** How to rewrite the indentation of every line. */
  indent?: IndentMode;
}

export interface WhitespaceStats {
  characters: number;
  words: number;
  lines: number;
  /** Count of space, tab, and line-break characters. */
  whitespace: number;
}

export interface WhitespaceResult {
  text: string;
  before: WhitespaceStats;
  after: WhitespaceStats;
  /** Characters removed, never negative. */
  removed: number;
  /** Percentage of the original length that was stripped, rounded to one decimal. */
  removedPercent: number;
}

export const DEFAULT_OPTIONS: WhitespaceOptions = {
  collapseSpaces: true,
  trimLines: true,
  removeEmptyLines: false,
  collapseBlankLines: true,
  removeAllWhitespace: false,
  tabsToSpaces: false,
  normalizeUnicode: true,
  fixPunctuation: false,
  joinLines: false,
  joinHyphens: false,
  removeSpaces: false,
  trimEnds: false,
  joinNumbers: false,
  joinLetters: false,
  addPunctuationSpaces: false,
  typographicNbsp: false,
  trimStarts: false,
  singleLine: false,
  keepTabs: false,
  removeFillers: false,
};

/** Cleaning the way a Russian page starts: the defaults plus spaces before punctuation. */
const EXTRA: WhitespaceOptions = { ...DEFAULT_OPTIONS, fixPunctuation: true };

/** Blank lines go, everything inside the lines stays. */
const BLANK: WhitespaceOptions = {
  ...DEFAULT_OPTIONS,
  collapseSpaces: false,
  trimLines: false,
  collapseBlankLines: false,
  removeEmptyLines: true,
  normalizeUnicode: false,
};

/** Named sets of rules, one per task people arrive with. */
export const PRESETS = {
  /** Extra spaces only: the default. */
  extra: EXTRA,
  /** Every space and tab goes, the lines stay. */
  all: { ...EXTRA, removeSpaces: true },
  /** The text becomes one line, words stay apart. */
  line: { ...EXTRA, singleLine: true },
  blank: BLANK,
  /** Cells copied from a spreadsheet: cleaned one by one, columns and rows stay. */
  sheet: { ...EXTRA, collapseBlankLines: false, keepTabs: true },
  /** Group spaces inside numbers go too. */
  numbers: { ...EXTRA, joinNumbers: true },
  /** Text broken into lines by a PDF becomes paragraphs, hyphenated words become whole. */
  pdf: { ...EXTRA, joinLines: true, joinHyphens: true },
  /** Letter-spaced words are closed up. */
  spaced: { ...EXTRA, joinLetters: true },
  /** Russian typography: spaces after punctuation, non-breaking spaces. */
  typography: { ...EXTRA, addPunctuationSpaces: true, typographicNbsp: true },
  /** Source code: only line ends and invisible characters, indentation stays. */
  code: {
    ...DEFAULT_OPTIONS,
    collapseSpaces: false,
    trimLines: false,
    trimEnds: true,
  },
} satisfies Record<string, WhitespaceOptions>;

export type PresetName = keyof typeof PRESETS;

/** The modes of the English page. Spaces before punctuation are a separate choice there. */
export const PRESETS_EN = {
  /** Extra spaces only: the default. */
  extra: DEFAULT_OPTIONS,
  /** Every space and tab goes, the lines stay. */
  all: { ...DEFAULT_OPTIONS, removeSpaces: true },
  /** Spaces, tabs and line breaks all go. */
  everything: { ...DEFAULT_OPTIONS, removeAllWhitespace: true },
  /** The text becomes one line, words stay apart. */
  line: { ...DEFAULT_OPTIONS, singleLine: true },
  blank: BLANK,
  /** Text broken into lines by a PDF becomes paragraphs, hyphenated words become whole. */
  pdf: { ...DEFAULT_OPTIONS, joinLines: true, joinHyphens: true },
  /** Cells copied from a spreadsheet: cleaned one by one, columns and rows stay. */
  sheet: { ...DEFAULT_OPTIONS, collapseBlankLines: false, keepTabs: true },
  /** Group spaces inside numbers go too. */
  numbers: { ...DEFAULT_OPTIONS, joinNumbers: true },
  /** Letter-spaced words are closed up. */
  spaced: { ...DEFAULT_OPTIONS, joinLetters: true },
  /** Source code: only line ends and invisible characters, indentation stays. */
  code: PRESETS.code,
} satisfies Record<string, WhitespaceOptions>;

export type PresetNameEn = keyof typeof PRESETS_EN;

const OPTION_KEYS = Object.keys(DEFAULT_OPTIONS) as (keyof WhitespaceOptions)[];

/** The preset these options are exactly equal to, or null. */
export function matchPreset(
  options: WhitespaceOptions,
  presets: Record<string, WhitespaceOptions> = PRESETS,
): string | null {
  for (const name of Object.keys(presets)) {
    if (OPTION_KEYS.every((key) => presets[name][key] === options[key])) return name;
  }
  return null;
}

/** Every Unicode line break besides LF: CRLF, CR, VT, FF, NEL, LS and PS. */
const LINE_BREAKS = /\r\n?|[\v\f\u0085\u2028\u2029]/g;
const toLf = (text: string): string => text.replace(LINE_BREAKS, "\n");

/** The 22 code points the Unicode rule replaces or deletes. */
export const UNICODE_CODE_POINTS: readonly number[] = [
  0x00a0, 0x1680, 0x180e, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008,
  0x2009, 0x200a, 0x200b, 0x200c, 0x200d, 0x202f, 0x205f, 0x2060, 0x3000, 0xfeff,
];

/**
 * Invisible characters that look like a plain space but are not one.
 * Word processors and PDF copy-paste sprinkle these everywhere.
 */
const UNICODE_SPACES = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u180e]/g;
/** Zero-width space, word joiner and byte-order mark: never meaningful inside text. */
const ZERO_WIDTH = /[\u200b\u2060\ufeff]/g;
/**
 * A zero-width joiner is the glue of emoji sequences (👩‍💻, 🏳️‍🌈): it is kept between two
 * emoji and deleted anywhere else.
 */
const STRAY_ZWJ =
  /(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}]\ufe0f?)\u200d|\u200d(?!\p{Extended_Pictographic})/gu;
/**
 * A zero-width non-joiner is spelling inside a Persian, Kurdish or Hindi word
 * (Persian «mi-xâham», written with one): it is kept between two letters of such a script.
 * Next to Latin, Cyrillic or Greek letters, or away from letters, it is copy-paste
 * debris and is deleted.
 */
const STRAY_ZWNJ =
  /(?<!\p{L}\p{M}*)\u200c|\u200c(?!\p{L})|(?<=[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]\p{M}*)\u200c|\u200c(?=[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}])/gu;
/**
 * Runs of horizontal whitespace inside a line, plus a lone tab. A single non-breaking or
 * narrow space is left alone (it is typography, not an extra space), and so is a
 * byte-order mark, which must not turn into a visible space.
 */
const SPACE_RUN = /[^\S\n\ufeff]{2,}|\t/g;
/**
 * Spaces before closing punctuation, only where the mark ends a word: the run of marks
 * (closers first, then , . ; : ! ? …, as in "word ?!" or "( note ) .") must be followed
 * by whitespace or the end of the text. ".NET", ".docx", ":)" and "a ,b" keep their space.
 * The lookbehind starts the match at the start of a run, so a long run costs one attempt.
 */
const SPACE_BEFORE_PUNCT = /(?<![^\S\n])[^\S\n]+(?=(?:[)\]»]+[,.;:!?…]*|[,.;:!?…]+)(?:\s|$))/g;
/** Spaces after opening brackets. */
const SPACE_AFTER_OPEN = /([(\[«])[^\S\n]+/g;

const NBSP = String.fromCodePoint(0xa0);
/** A space that can separate the digit groups of one number (a tab or two spaces cannot). */
const GROUP_SPACE = String.raw`[ \u00a0\u2009\u202f]`;
/** Digits separated by single group spaces, taken whole: "8 800 555 35 35" is one run. */
const DIGIT_RUN = new RegExp(
  String.raw`(?<!\d|\d[.,]|\d${GROUP_SPACE}|\p{L})\d+(?:${GROUP_SPACE}\d+)+`,
  "gu",
);
/** The only shape that is a grouped number: 1 to 3 digits, then groups of exactly three. */
const GROUPED_NUMBER = new RegExp(String.raw`^\d{1,3}(?:${GROUP_SPACE}\d{3})+$`);
const GROUP_SPACES = new RegExp(GROUP_SPACE, "g");

/** Replace the group spaces of every grouped number; phones, cards and dates do not match. */
function regroup(text: string, separator: string): string {
  return text.replace(DIGIT_RUN, (run) =>
    GROUPED_NUMBER.test(run) ? run.replace(GROUP_SPACES, separator) : run,
  );
}

/** Four or more single letters with one space between them. */
const SPACED_WORD =
  /(?<![\p{L}\p{N}\p{M}])\p{L}\p{M}*(?:[ \u00a0]\p{L}\p{M}*){3,}(?![\p{L}\p{N}\p{M}])/gu;
/** The same inside a line that is letter-spaced as a whole: two characters are enough. */
const SPACED_PAIR =
  /(?<![\p{L}\p{N}\p{M}])[\p{L}\p{N}]\p{M}*(?:[ \u00a0][\p{L}\p{N}]\p{M}*)+(?![\p{L}\p{N}\p{M}])/gu;
const SINGLE_LETTER = /^\p{L}\p{M}*[\p{P}]*$/u;

/**
 * Close up letter-spaced text. One space separates letters, two or more separate words, so
 * this has to run before runs of spaces are collapsed.
 */
function closeLetterSpacing(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const tokens = line.split(/\s+/).filter(Boolean);
      const letters = tokens.filter((t) => SINGLE_LETTER.test(t)).length;
      const spacedLine = letters >= 4 && letters / tokens.length >= 0.8;
      return line.replace(spacedLine ? SPACED_PAIR : SPACED_WORD, (run) =>
        run.replace(/[ \u00a0]/g, ""),
      );
    })
    .join("\n");
}

/** Add the space missing after , ; ! ? : and . between Russian words, outside addresses. */
function spaceAfterPunctuation(text: string): string {
  // "a ,b": the space stands on the wrong side of the mark.
  const moved = text.replace(
    /(?<=[\p{L}\d)\]\u00bb])[^\S\n]+([,;!?\u2026]+)(?=[\p{Script=Cyrillic}\u00ab(])/gu,
    "$1 ",
  );
  return moved.replace(/\S+/g, (token) =>
    /:\/\/|^www\.|@/.test(token)
      ? token
      : token
          .replace(/([\p{L}\d)\]\u00bb.][,;!?\u2026]+)(?=[\p{Script=Cyrillic}\u00ab(])/gu, "$1 ")
          .replace(/(\p{Script=Cyrillic}):(?=[\p{Script=Cyrillic}\u00ab])/gu, "$1: ")
          .replace(
            /([\u0430-\u044f\u0451)\u00bb])\.(?=[\u0410-\u042f\u0401][\u0430-\u044f\u0451])/g,
            "$1. ",
          ),
  );
}

const UNITS =
  "км|м|дм|см|мм|мкм|кг|г|мг|т|ц|л|мл|га|ч|мин|сек|мс|Вт|кВт|МВт|Гц|кГц|МГц|ГГц|Па|кПа|МПа|кал|ккал|Дж|кДж|байт|КБ|МБ|ГБ|ТБ|руб|коп|тыс|млн|млрд|трлн|гг|вв|лет|шт|чел|стр|экз";
/** One- and two-letter prepositions, conjunctions and the negations, which lean forward. */
const SHORT_WORDS = "а|в|и|к|о|с|у|я|во|до|за|из|ко|на|но|об|от|по|со|не|ни";
/** Particles, which lean back. */
const PARTICLES = "бы|б|ли|ль|же|ж";

/** Every place Russian typography glues, as [pattern, replacement] pairs, applied in order. */
export const NBSP_RULES = {
  initials: [
    /(?<!\p{L})(\p{Lu}\.) (?=\p{Lu}(?:\.|\p{Ll}))/gu,
    /(?<=\p{Ll}) (?=\p{Lu}\.[ \u00a0]?\p{Lu}\.)/gu,
  ],
  units: [
    new RegExp(String.raw`(\d) (?=(?:${UNITS})(?!\p{L}))`, "gu"),
    /(\d) (?=[\u00b0%\u2030\u20bd$\u20ac\u00a3\u00a5])/g,
  ],
  signs: [/([\u2116\u00a7]) (?=[\p{L}\d])/gu],
  abbreviations: [
    /(?<![\p{L}\p{N}])((?:стр|рис|табл|гл|п|пп|ст|д|кв|корп|ч|т)\.) (?=\d)/giu,
    /(?<!\d[ \u00a0])(?<![\p{L}\p{N}])((?:г|ул|пр|пер|пл|пос|им)\.) (?=[\u0410-\u042f\u0401])/gu,
    /(?<!\p{L})(т\.) (?=[едкпн]\.)/giu,
    /(?<=[IVXLC]) (?=вв?\.)/g,
  ],
  shortWords: [
    new RegExp(String.raw`(?<![\p{L}\p{N}-])(${SHORT_WORDS}) (?=[^\s\u2013\u2014])`, "giu"),
  ],
  particles: [new RegExp(String.raw`(?<=\p{L}) (?=(?:${PARTICLES})(?!\p{L}))`, "gu")],
  dashes: [/(?<=\S) (?=[\u2013\u2014](?:\s|$))/gm, /^([\u2013\u2014]) /gm],
} as const;

/** Non-breaking spaces by the rules above, plus the group spaces inside numbers. */
export function placeNbsp(text: string): string {
  let out = regroup(text, NBSP);
  for (const patterns of Object.values(NBSP_RULES)) {
    for (const pattern of patterns) {
      out = out.replace(pattern, (...args) =>
        typeof args[1] === "string" ? `${args[1]}${NBSP}` : NBSP,
      );
    }
  }
  return out;
}

/** Character, word, line, and whitespace counts for a chunk of text. */
export function measure(text: string): WhitespaceStats {
  if (!text) return { characters: 0, words: 0, lines: 0, whitespace: 0 };

  return {
    characters: text.length,
    words: text.trim() ? text.trim().split(/\s+/).filter(Boolean).length : 0,
    lines: toLf(text).split("\n").length,
    whitespace: (text.match(/\s/g) ?? []).length,
  };
}

/** Apply the selected whitespace rules. Order matters, so it is fixed here. */
export function cleanWhitespace(text: string, options: WhitespaceOptions): string {
  if (!text) return "";

  let out = toLf(text);

  // Before the soft hyphens are deleted. Rows of a spreadsheet are not lines of one text.
  if (options.joinHyphens && !options.keepTabs && !options.removeSpaces) {
    out = joinHyphens(out);
  }

  if (options.removeFillers) {
    out = removeFillers(out);
  }

  if (options.normalizeUnicode) {
    out = out
      .replace(UNICODE_SPACES, " ")
      .replace(ZERO_WIDTH, "")
      .replace(STRAY_ZWJ, "")
      .replace(STRAY_ZWNJ, "");
  }

  if (options.removeAllWhitespace) {
    return out.replace(/\s+/g, "");
  }

  if (options.removeSpaces) {
    // The lines stay, so only the blank-line rules below still have work to do.
    out = out.replace(options.keepTabs ? /[^\S\n\t]+/g : /[^\S\n]+/g, "");
  } else {
    out = cleanInsideLines(out, options);
  }

  if (options.removeEmptyLines) {
    out = out
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .join("\n");
  } else if (options.collapseBlankLines && !options.keepTabs) {
    // Only the blank lines in between collapse; the indentation of the next line stays.
    out = out.replace(/\n(?:[^\S\n]*\n)+/g, "\n\n");
  }

  if (options.joinLines && !options.removeSpaces) {
    // A line break with text on both sides becomes a space; blank lines stay.
    out = out.replace(/([^\n])[^\S\n]*\n(?=[^\S\n]*[^\s])[^\S\n]*/g, "$1 ");
  }

  if (options.singleLine && !options.removeSpaces) {
    out = out
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" ");
  }

  // Blank rows of a spreadsheet are rows too: dropping them would shift the column.
  if ((options.trimLines || options.trimEnds || options.removeSpaces) && !options.keepTabs) {
    // Trimming every line leaves the blank lines at the very start and end of the text.
    // Code keeps the single line break it ends with.
    const end = options.trimEnds && !options.trimLines && !options.removeSpaces ? "\n" : "";
    out = out.replace(/^\n+/, "").replace(/(?<!\n)\n+$/, end);
  }

  if (options.typographicNbsp && !options.removeSpaces) {
    out = placeNbsp(out);
  }

  return out;
}

/** The rules that work inside a line. Numbers and letters go first: they need the raw gaps. */
function cleanInsideLines(text: string, options: WhitespaceOptions): string {
  if (options.keepTabs) {
    const cellOptions = { ...options, keepTabs: false };
    const cleanCell = (cell: string) =>
      /\s/.test(cell) || options.addPunctuationSpaces ? cleanInsideLines(cell, cellOptions) : cell;
    return text
      .split("\n")
      .map((line) => line.split("\t").map(cleanCell).join("\t"))
      .join("\n");
  }

  let out = text;

  if (options.joinNumbers) {
    out = regroup(out, "");
  }

  if (options.joinLetters) {
    out = closeLetterSpacing(out);
  }

  if (options.tabsToSpaces) {
    out = out.replace(/\t/g, " ");
  }

  if (options.collapseSpaces) {
    out = out.replace(SPACE_RUN, " ");
  }

  if (options.fixPunctuation) {
    out = out.replace(SPACE_BEFORE_PUNCT, "").replace(SPACE_AFTER_OPEN, "$1");
  }

  if (options.addPunctuationSpaces) {
    out = spaceAfterPunctuation(out);
  }

  if (options.trimLines) {
    out = out
      .split("\n")
      .map((line) => line.trim())
      .join("\n");
  } else {
    if (options.trimStarts) {
      out = out
        .split("\n")
        .map((line) => line.trimStart())
        .join("\n");
    }
    if (options.trimEnds) {
      out = out
        .split("\n")
        .map((line) => line.trimEnd())
        .join("\n");
    }
  }

  return out;
}

/**
 * Clean the text and report before/after stats.
 * Empty input returns zeroed stats rather than throwing.
 */
export function removeWhitespace(
  text: string,
  options: WhitespaceOptions = DEFAULT_OPTIONS,
  extras: WhitespaceExtras = {},
): WhitespaceResult {
  const before = measure(text);
  let cleaned = cleanWhitespace(text, options);
  if (extras.indent && canIndent(options)) cleaned = convertIndent(cleaned, extras.indent);
  if (extras.replaceWith !== undefined) cleaned = replaceSpaces(cleaned, extras.replaceWith);
  const after = measure(cleaned);
  const removed = Math.max(0, before.characters - after.characters);
  const removedPercent =
    before.characters > 0 ? Math.round((removed / before.characters) * 1000) / 10 : 0;

  return { text: cleaned, before, after, removed, removedPercent };
}

/** Whether any indentation is left to rewrite under these rules. */
export function canIndent(options: WhitespaceOptions): boolean {
  return !(
    options.trimLines ||
    options.trimStarts ||
    options.collapseSpaces ||
    options.removeSpaces ||
    options.removeAllWhitespace ||
    options.singleLine ||
    options.keepTabs
  );
}

export interface WhitespaceFindings {
  /** Runs of two or more spaces between words. */
  doubleSpaces: number;
  /** Lines with spaces or tabs at the start or the end (blank lines not counted). */
  edgeLines: number;
  tabs: number;
  /** U+00A0 and U+202F. */
  nonBreaking: number;
  /** The other look-alike spaces: en, em, thin, ideographic and so on. */
  otherSpaces: number;
  /** Zero-width characters the Unicode rule deletes (emoji and Persian joiners not counted). */
  zeroWidth: number;
  /** Spaces before , . ; : ! ? and inside brackets. */
  aroundPunctuation: number;
  /** Blank lines beyond the first in a row, and those at the edges of the text. */
  extraBlankLines: number;
}

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/** What is wrong with the text, counted by type. Independent of the chosen rules. */
export function findWhitespace(text: string): WhitespaceFindings {
  const src = toLf(text);
  let edgeLines = 0;
  let extraBlankLines = 0;
  let blankRun = 0;
  let seenText = false;
  for (const line of src.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") {
      blankRun++;
      continue;
    }
    if (/^[^\S\ufeff]|[^\S\ufeff]$/.test(line)) edgeLines++;
    extraBlankLines += seenText ? Math.max(0, blankRun - 1) : blankRun;
    blankRun = 0;
    seenText = true;
  }
  // The line after the final break is not a blank line, it is the end of the text.
  extraBlankLines += Math.max(0, blankRun - 1);

  return {
    doubleSpaces: count(src, /(?<=\S)[^\S\n]{2,}(?=\S)/g),
    edgeLines,
    tabs: count(src, /\t/g),
    nonBreaking: count(src, /[\u00a0\u202f]/g),
    otherSpaces: count(src, /[\u1680\u180e\u2000-\u200a\u205f\u3000]/g),
    zeroWidth: count(src, ZERO_WIDTH) + count(src, STRAY_ZWJ) + count(src, STRAY_ZWNJ),
    aroundPunctuation: count(src, SPACE_BEFORE_PUNCT) + count(src, SPACE_AFTER_OPEN),
    extraBlankLines,
  };
}

export type RevealKind =
  | "text"
  | "space"
  | "extra"
  | "tab"
  | "nbsp"
  | "unicode"
  | "zero"
  | "newline";

export interface RevealSegment {
  kind: RevealKind;
  /** Visible stand-in: a middle dot for a space, an arrow for a tab, U+XXXX for the rest. */
  mark: string;
}

const codeLabel = (ch: string) =>
  `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

/**
 * The start of the text with every invisible character replaced by a visible mark.
 * `fillers` also marks the characters of `removeFillers`.
 */
export function revealWhitespace(
  text: string,
  limit = 4000,
  fillers = false,
): { segments: RevealSegment[]; truncated: boolean } {
  const all = toLf(text);
  const src = all.slice(0, limit);
  const stray = new Set<number>();
  for (const pattern of [ZERO_WIDTH, STRAY_ZWJ, STRAY_ZWNJ]) {
    for (const m of src.matchAll(pattern)) stray.add(m.index);
  }
  const isFiller = (c: string) => fillers && countFillers(c) > 0;

  const segments: RevealSegment[] = [];
  const push = (kind: RevealKind, mark: string) => {
    const last = segments[segments.length - 1];
    if (last && last.kind === kind && kind !== "unicode" && kind !== "zero") last.mark += mark;
    else segments.push({ kind, mark });
  };

  // \u180e is not \s in JavaScript, so it is listed by hand.
  const isSpace = (ch: string) => /[^\S\n]|\u180e/.test(ch) && ch !== "\ufeff";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n") {
      push("newline", "\u00b6\n");
      i++;
    } else if (stray.has(i) || isFiller(ch)) {
      push("zero", codeLabel(ch));
      i++;
    } else if (isSpace(ch)) {
      let end = i;
      while (end < src.length && isSpace(src[end])) end++;
      const atEdge = i === 0 || src[i - 1] === "\n" || src[end] === "\n" || end === all.length;
      const extra = atEdge || end - i > 1;
      for (; i < end; i++) {
        if (src[i] === " ") push(extra ? "extra" : "space", "\u00b7");
        else if (src[i] === "\t") push("tab", "\u2192");
        else if (src[i] === "\u00a0" || src[i] === "\u202f") push("nbsp", "\u00b0");
        else push("unicode", codeLabel(src[i]));
      }
    } else {
      push("text", ch);
      i++;
    }
  }
  return { segments, truncated: all.length > limit };
}

/** The byte an old DOS text may end with. */
const DOS_EOF = 0x1a;
/** Control bytes a text does not have: all below a space but tabs, line breaks and ESC. */
const isControl = (b: number): boolean => b < 0x20 && !(b >= 0x09 && b <= 0x0d) && b !== 0x1b;

export interface DecodedText {
  text: string;
  encoding: "utf-8" | "utf-16le" | "utf-16be" | "windows-1251";
}

/**
 * Text of a file the user opened: UTF-16 by its byte-order mark, then UTF-8 if the bytes are
 * valid UTF-8, then Windows-1251 (what an old Russian .txt is). Null for a binary file:
 * a zero byte, or other control characters in what is not UTF-8.
 */
export function decodeTextFile(bytes: Uint8Array): DecodedText | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le" };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf-16be" };
  }
  if (bytes.includes(0)) return null;
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    if (bytes.some((b, i) => isControl(b) && !(b === DOS_EOF && i === bytes.length - 1)))
      return null;
    return { text: new TextDecoder("windows-1251").decode(bytes), encoding: "windows-1251" };
  }
}
