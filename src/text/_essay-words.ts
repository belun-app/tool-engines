/**
 * The word count an essay is marked by: what most limits leave out (citations in the text, the
 * reference list, appendices) is found in plain text, and every piece that was left out is
 * returned, so the writer can check the decision. Rules differ between institutions, therefore
 * each kind is a switch.
 *
 * The finder reads punctuation, not meaning: "(Smith, 2020)", "[12]" and "(Smith 45)" are
 * citations, "(the war ended in 1945)" is not, and "(Apollo 11)" cannot be told from a page
 * reference.
 */

import { splitWords } from "./_text-stats.js";

export type EssayKind =
  | "references"
  | "appendix"
  | "captions"
  | "headings"
  | "quotations"
  | "citations"
  | "numbers"
  | "symbols";

/** In the order in which overlapping kinds claim a piece of the text. */
export const ESSAY_KINDS: readonly EssayKind[] = [
  "references",
  "appendix",
  "captions",
  "headings",
  "quotations",
  "citations",
  "numbers",
  "symbols",
];

export interface EssayOptions {
  /** Kinds to leave out of the count. */
  skip: readonly EssayKind[];
  /** "well-known" counts as two words. */
  splitHyphens?: boolean;
  /** "and/or" and "word—word" count as two words. */
  splitDashes?: boolean;
}

export interface EssayPiece {
  kind: EssayKind;
  start: number;
  end: number;
  words: number;
}

export interface EssayCount {
  /** Words by the plain rule (runs between spaces). */
  total: number;
  /** Words that are left. */
  words: number;
  /** What was left out, in the order of the text. */
  pieces: EssayPiece[];
  /** Words added by splitting hyphens, dashes and slashes. */
  added: number;
}

interface Range {
  start: number;
  end: number;
}
interface Line extends Range {
  text: string;
}

const WORDY = /[\p{L}\p{Nd}]/u;
const LETTER = /\p{L}/u;

function linesOf(text: string): Line[] {
  const out: Line[] = [];
  const re = /[^\r\n]+/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push({ start: m.index, end: m.index + m[0].length, text: m[0].trim() });
  }
  return out;
}

// ---- References and appendices -------------------------------------------------------------

const NUMBERING = /^(?:#{1,6}\s+)?(?:(?:\d+(?:\.\d+)*|[IVX]+)[.)]?\s+)?/;
const REFERENCES =
  /^(?:references?|references? list|list of references|bibliography|works cited|works consulted|literature cited|sources cited|endnotes)\s*:?$/i;
const APPENDIX = /^(?:appendix|appendices|annex|annexes)\b/i;

const bareHeading = (line: string) =>
  line
    .slice(0, 200)
    .replace(NUMBERING, "")
    .replace(/^[*_]+|[*_]+$/g, "")
    .trim();

/** Where the reference list and the appendices lie. A contents page may name them earlier. */
function backMatter(lines: Line[], length: number): { references: Range[]; appendix: Range[] } {
  let references = -1;
  const appendices = new Map<string, number>();
  for (const l of lines) {
    const t = bareHeading(l.text);
    if (REFERENCES.test(t)) references = l.start;
    else if (APPENDIX.test(t) && splitWords(t).length <= 12 && !/[.!?]$/.test(t)) {
      // "Appendix A: Survey" in the contents and later: the later one opens it.
      appendices.set((/^\S+(?:\s+[A-Z0-9]{1,3}\b)?/i.exec(t)?.[0] ?? t).toLowerCase(), l.start);
    }
  }
  const appendix = appendices.size ? Math.min(...appendices.values()) : -1;
  const out = { references: [] as Range[], appendix: [] as Range[] };
  if (references >= 0) {
    out.references.push({ start: references, end: appendix > references ? appendix : length });
  }
  if (appendix >= 0) {
    out.appendix.push({ start: appendix, end: references > appendix ? references : length });
  }
  return out;
}

// ---- Headings and captions -----------------------------------------------------------------

const CAPTION =
  /^(?:(?:figure|fig\.?|table|chart|graph|map|plate|image|photo)\s+\d+(?:\.\d+)*[a-z]?\s*(?:[.:–—-]|$)|source:\s)/i;
const HEADING_MAX = 12;
const ENDS_SENTENCE = /[.!?…,;:]["”’)\]]*$/;
const endsSentence = (line: string) => ENDS_SENTENCE.test(line.slice(-20));

function findCaptions(lines: Line[]): Range[] {
  return lines.filter((l) => CAPTION.test(l.text) && splitWords(l.text).length <= 60);
}

/**
 * A short line that opens with a capital or a number, has no mark at the end, stands after a
 * finished paragraph and before running text. Text wrapped by hand into short lines is left
 * alone: there the line before has no mark and the line after goes on in lower case.
 */
function findHeadings(text: string, lines: Line[]): Range[] {
  const out: Range[] = [];
  const isBlankBetween = (a: Line | undefined, b: Line) =>
    !a || /\n[^\S\n]*\r?\n|\r[^\S\r\n]*\r(?!\n)/.test(text.slice(a.end, b.start));
  const shape = (l: Line) => {
    const n = splitWords(l.text).length;
    return (
      n > 0 &&
      n <= HEADING_MAX &&
      !endsSentence(l.text) &&
      /^(?:[\p{Lu}\p{Nd}#*“"'‘(]|\p{Lo})/u.test(l.text) &&
      LETTER.test(l.text) &&
      !/^(?:[-•*–]\s|\d+[.)]\s+\p{Ll})/u.test(l.text) &&
      !CAPTION.test(l.text)
    );
  };
  for (let i = lines.length - 2; i >= 0; i--) {
    const l = lines[i];
    if (/^#{1,6}\s+\S/.test(l.text)) {
      out.push(l);
      continue;
    }
    if (!shape(l)) continue;
    const before = lines[i - 1];
    const after = lines[i + 1];
    const opens = isBlankBetween(before, l) || endsSentence(before?.text ?? "");
    const afterHeading = out[out.length - 1]?.start === after.start;
    // A title over a subtitle; a column of short lines is a poem or an address.
    const beforeIsHeading =
      before !== undefined && shape(before) && !(i > 1 && shape(lines[i - 2]));
    const length = splitWords(after.text).length;
    const body = length >= 8 && !shape(after) && isBlankBetween(l, after);
    if (!(opens || beforeIsHeading)) continue;
    if (afterHeading || body || length >= 20) out.push(l);
  }
  return out.reverse();
}

// ---- Quotations ----------------------------------------------------------------------------

function findQuotations(text: string, lines: Line[]): Range[] {
  const out: Range[] = [];
  for (const l of lines) {
    if (/^>\s?/.test(l.text)) {
      out.push({ start: l.start, end: l.end });
      continue;
    }
    const part = text.slice(l.start, l.end);
    const patterns = [
      /“[^“”]*”/g,
      /«[^«»]*»/g,
      // Straight quotes come in pairs; inches and the odd one out stay.
      /(?<![\p{L}\p{Nd}])"[^"]*[^\s"]"(?![\p{L}\p{Nd}])/gu,
      /(?<![\p{L}\p{Nd}])‘(?:[^‘’]|’(?=\p{L}))*’(?!\p{L})/gu,
    ];
    for (const re of patterns) {
      for (const m of part.matchAll(re)) {
        if (!WORDY.test(m[0])) continue;
        out.push({ start: l.start + m.index, end: l.start + m.index + m[0].length });
      }
    }
  }
  return out;
}

// ---- Citations -----------------------------------------------------------------------------

const YEAR =
  "(?:c\\.\\s?)?(?:1[0-9]\\d{2}|20\\d{2})[a-z]?(?:\\s?[-–/]\\s?(?:\\d{4}|\\d{2}))?|n\\.\\s?d\\.(?:-[a-z])?|nd|in press|forthcoming";
const NUMBER = "\\d+(?:\\s?[-–]\\s?\\d+)?";
const PAGES = `(?:pp?|paras?)\\.?\\s?(?:${NUMBER}|[ivxlc]+)`;
const LOCATOR = `(?:pp?|paras?|ch|chs|chap|chapter|vol|sec|section|fig|figure|table|slide|lines?|ll?|v|vv)\\.?\\s?(?:${NUMBER}|[ivxlc]+)`;
// A citation is tested piece by piece between its commas and colons, and every piece against a
// pattern without nested lists: the time grows with the length of the bracket only.
const IS_YEAR = new RegExp(`^(?:${YEAR})(?:\\s+${PAGES})?$`, "i");
const IS_NUMBER = new RegExp(`^${NUMBER}$`);
const IS_LOCATOR = new RegExp(`^${LOCATOR}$`, "i");
const IS_PAGES = new RegExp(`^${PAGES}$`, "i");
/** "Smith 2019" and "Smith 2019 p. 4": a piece that ends with the year. */
const ENDS_YEAR = new RegExp(`^(.+?)\\s+(?:${YEAR})(?:\\s+${PAGES})?$`, "i");
const ENDS_PAGES = new RegExp(`^(.+?)\\s+${PAGES}$`, "i");
/** MLA: "Smith 45", "Macbeth 1.5.17", "Genesis 1" (before ":1"). */
const ENDS_NUMBER = /^(.+?)\s+\d{1,4}(?:[-–]\d{1,4}|(?:\.\d{1,3}){1,2}(?:[-–]\d{1,3})?)?$/;
/** A number that is not a year. */
const IS_PLAIN = /^(?!(?:1\d|20)\d{2}(?!\d))\d/;
const SHORT_NUMBER = /^\d{1,4}(?:[-–]\d{1,4})?$/;
/** A bracket with no author and more than this many years and pages is a list of numbers. */
const BARE_MAX = 3;
const IBID = /^(?:ibid|op\. ?cit|loc\. ?cit|idem)\b/i;
const LEAD =
  /^(?:see,? also|see,? for example,?|see,? e\.g\.,?|see|e\.g\.,?|i\.e\.,?|cf\.?|for example,?|as cited in|cited in|cited by|adapted from|quoted in|qtd\. in|compare|also)\s+/i;
const CONNECTIVE = new Set(
  (
    "and & et al al. of the for in on de da di du van von der den la le el bin ibn y e to with " +
    "cited as"
  ).split(" "),
);
/** Words that open a date, a place in the text or a name that is not an author. */
const NOT_AUTHOR = new Set(
  (
    "in since from until till born died before after between by est established founded " +
    "published released opened during around about over under nearly almost only " +
    "spring summer autumn fall winter january february march april may june july august " +
    "september october november december jan feb mar apr jun jul aug sep sept oct nov dec " +
    "monday tuesday wednesday thursday friday saturday sunday " +
    "chapter chapters figure fig fig. table section sections appendix equation eq eq. part " +
    "volume vol vol. act scene line step day week month year page pages question item " +
    "example grade level version model no no. number room phase stage route highway"
  ).split(" "),
);
const PERSONAL = /^[\p{Lu}].{0,80}personal communication/u;

/** A name or a title as it stands before the year: capitals and connectives only. */
function isAuthor(raw: string, strict: boolean): boolean {
  const name = raw
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[“"‘'][^”"’']*[”"’'],?/g, " Title ")
    .trim();
  const words = splitWords(name);
  if (!words.length || words.length > (strict ? 5 : 12)) return false;
  if (NOT_AUTHOR.has(words[0].toLowerCase().replace(/,$/, ""))) return false;
  if (!/\p{Lu}/u.test(name)) return false;
  if (!/^\p{Lu}/u.test(words[0]) && !CONNECTIVE.has(words[0].toLowerCase())) return false;
  return words.every((w) => {
    const bare = w.replace(/^[("“]+|[,.;:)"”]+$/g, "");
    if (bare === "" || CONNECTIVE.has(bare.toLowerCase())) return true;
    return /^\p{Lu}/u.test(bare) || /^[dl]['’]\p{Lu}/u.test(bare);
  });
}

/** Whether one source of a citation, "Smith, 2020, p. 4", is written as one. */
function isSource(t: string): boolean {
  if (IBID.test(t)) return true;
  // The pieces between commas and colons, with the place where each one starts and the mark
  // before it.
  const pieces: { text: string; at: number; mark: string }[] = [];
  let at = 0;
  let mark = "";
  for (const m of t.matchAll(/[,:]/g)) {
    pieces.push({ text: t.slice(at, m.index).trim(), at, mark });
    mark = /\s/.test(t[m.index + 1] ?? "") ? `${m[0]} ` : m[0];
    at = m.index + 1;
  }
  pieces.push({ text: t.slice(at).trim(), at, mark });
  // The tail of years, pages and numbers; before it stands the author.
  let k = pieces.length;
  while (k > 0) {
    const p = pieces[k - 1].text;
    if (!IS_YEAR.test(p) && !IS_NUMBER.test(p) && !IS_LOCATOR.test(p)) break;
    k--;
  }
  const tail = pieces.slice(k).map((p) => p.text);
  if (k === 0) {
    if (tail.length > BARE_MAX) return false;
    // "(2020, 45)" is a year and a page; three numbers of any kind are data.
    if (IS_YEAR.test(tail[0])) return tail.length < 3 || tail.every((p) => !IS_PLAIN.test(p));
    return (
      IS_PAGES.test(tail[0]) &&
      pieces.slice(1).every((p) => IS_NUMBER.test(p.text) && p.mark !== ": ")
    );
  }
  const last = pieces[k - 1];
  const before = t.slice(0, last.at);
  const year = ENDS_YEAR.exec(last.text);
  if (year) return isAuthor(before + year[1], false);
  const name = before + last.text;
  // "Smith, 2020" and "Genesis 1:1", but not "Deaths: 980" or "Round 2: 45".
  if (pieces[k]?.mark === ": " || (pieces[k]?.mark === ":" && !/\d$/.test(name))) return false;
  if (tail.length && (IS_YEAR.test(tail[0]) || IS_LOCATOR.test(tail[0]))) {
    return isAuthor(name, false);
  }
  const page = ENDS_PAGES.exec(last.text);
  if (page) return isAuthor(before + page[1], false);
  if (!tail.every((p) => SHORT_NUMBER.test(p))) return false;
  const number = ENDS_NUMBER.exec(last.text);
  if (number) return isAuthor(before + number[1], true);
  return tail.length > 0 && isAuthor(name, true);
}

/** Whether the text between round brackets is a citation. */
function isCitation(inner: string): boolean {
  const s = inner.replace(/\s+/g, " ").trim();
  if (!s || s.length > 400) return false;
  if (PERSONAL.test(s)) return true;
  const segments = s
    .replace(/,? (?:as cited in|cited in|quoted in|qtd\. in) /gi, "; ")
    .split(/ ?; ?/);
  return segments.every((segment, i) => {
    const t = segment
      .replace(LEAD, "")
      .replace(/^and\s+/, "")
      .replace(/\s*\[emphasis[^\]]*\]$/, "");
    // "(Smith, 2020; 45)" — a bare page is a citation only after another one.
    return (i > 0 && SHORT_NUMBER.test(t)) || isSource(t);
  });
}

const NUMBERED =
  /\[\s?\d{1,3}(?:\s?[-–,;]\s?\d{1,3})*(?:,\s?(?:pp?|ch|sec)\.\s?\d+(?:[-–]\d+)?)?\s?\]/g;

function findCitations(text: string): Range[] {
  const out: Range[] = [];
  const round = /\((?:[^()]|\([^()]{0,40}\)){1,400}\)/g;
  for (let m = round.exec(text); m; m = round.exec(text)) {
    if (isCitation(m[0].slice(1, -1))) out.push({ start: m.index, end: m.index + m[0].length });
    // MLA page after a quotation: "…" (45).
    else if (
      /^\(\d{1,4}(?:[-–]\d{1,4})?\)$/.test(m[0]) &&
      /["”’]\s*$/.test(text.slice(Math.max(0, m.index - 3), m.index))
    ) {
      out.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  for (const m of text.matchAll(NUMBERED)) {
    out.push({ start: m.index, end: m.index + m[0].length });
  }
  return out;
}

// ---- Counting ------------------------------------------------------------------------------

const HYPHENS = /(?<=[\p{L}\p{Nd}])[-‐‑](?=[\p{L}\p{Nd}])/u;
const DASHES = /(?<=[\p{L}\p{Nd}.,!?)\]"”’])(?:[–—]|--)(?=["“‘(]?[\p{L}\p{Nd}])/u;
const SLASH = /(?<=\p{L})\/(?=\p{L})/u;
const ADDRESS = /:\/\/|^www\.|@/i;

/** How many words one token counts as. */
function wordsInToken(token: string, options: EssayOptions): number {
  if (!options.splitHyphens && !options.splitDashes) return 1;
  if (ADDRESS.test(token) || !LETTER.test(token)) return 1;
  let parts = [token];
  if (options.splitDashes)
    parts = parts.flatMap((p) => p.split(DASHES)).flatMap((p) => p.split(SLASH));
  if (options.splitHyphens) parts = parts.flatMap((p) => p.split(HYPHENS));
  return Math.max(1, parts.filter((p) => WORDY.test(p)).length);
}

const isSpace = (c: number) =>
  c === 32 || (c >= 9 && c <= 13) || (c > 127 && /\s/.test(String.fromCharCode(c)));

export function countEssayWords(text: string, options: EssayOptions): EssayCount {
  const skip = new Set(options.skip);
  const found: EssayPiece[] = [];
  const ranges = (kind: EssayKind, list: Range[]) => {
    for (const r of list) found.push({ kind, start: r.start, end: r.end, words: 0 });
  };
  const lines = linesOf(text);
  if (skip.has("references") || skip.has("appendix")) {
    const back = backMatter(lines, text.length);
    if (skip.has("references")) ranges("references", back.references);
    if (skip.has("appendix")) ranges("appendix", back.appendix);
  }
  if (skip.has("captions")) ranges("captions", findCaptions(lines));
  if (skip.has("headings")) ranges("headings", findHeadings(text, lines));
  if (skip.has("quotations")) ranges("quotations", findQuotations(text, lines));
  if (skip.has("citations")) ranges("citations", findCitations(text));

  // Which piece owns a character, 0 for none. The first kind to claim it wins.
  const owner = new Int32Array(found.length ? text.length : 0);
  for (let p = 0; p < found.length; p++) {
    for (let i = found[p].start; i < found[p].end; i++) if (owner[i] === 0) owner[i] = p + 1;
  }

  let total = 0;
  let words = 0;
  let added = 0;
  const single: EssayPiece[] = [];
  let i = 0;
  while (i < text.length) {
    if (isSpace(text.charCodeAt(i))) {
      i++;
      continue;
    }
    const start = i;
    while (i < text.length && !isSpace(text.charCodeAt(i))) i++;
    total++;
    let token = text.slice(start, i);
    if (owner.length) {
      let own = 0;
      let rest = "";
      for (let k = start; k < i; k++) {
        if (owner[k] === 0) rest += text[k];
        else if (own === 0) own = owner[k];
      }
      if (own !== 0) {
        if (!WORDY.test(rest)) {
          found[own - 1].words++;
          continue;
        }
        token = rest;
      }
    }
    if (!WORDY.test(token)) {
      if (skip.has("symbols")) {
        single.push({ kind: "symbols", start, end: i, words: 1 });
        continue;
      }
    } else if (skip.has("numbers") && !LETTER.test(token)) {
      single.push({ kind: "numbers", start, end: i, words: 1 });
      continue;
    }
    const n = wordsInToken(token, options);
    words += n;
    added += n - 1;
  }
  const pieces = [...found.filter((p) => p.words > 0), ...single].sort((a, b) => a.start - b.start);
  return { total, words, pieces, added };
}
