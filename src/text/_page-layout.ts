/**
 * How many printed pages a text takes: the text is broken into lines with the real letter
 * widths of the font, the way a word processor does it, instead of dividing the word count by
 * 250 or 500. Widths are the advance widths of the regular faces in thousandths of an em, and
 * `lineHeight` is the single line spacing of the face (hhea ascent + descent + gap).
 *
 * Not modelled: kerning (off by default in Word), hyphenation, widow control, headings in
 * another size, tables. Letters outside the tables are measured by their base letter, CJK as a
 * full em, the rest as an average letter.
 */

export type PageFont = "times" | "arial" | "calibri" | "courier";
export type PagePaper = "letter" | "a4";

export interface PageFormat {
  font: PageFont;
  /** Type size in points. */
  size: number;
  /** Line spacing: 1, 1.15, 1.5, 2. */
  spacing: number;
  paper: PagePaper;
  /** Margin on every side, in inches. */
  margin: number;
  /** First line of every paragraph indented by this many inches. */
  indent?: number;
  /** Blank lines only separate paragraphs and take no room. */
  skipBlank?: boolean;
}

export interface PageLayout {
  lines: number;
  linesPerPage: number;
  /** Pages as a fraction: 1.5 is a page and a half. */
  pages: number;
}

interface Face {
  lineHeight: number;
  /** U+0020–U+007E. */
  ascii: number[];
  /** ‘ ’ “ ” – — … • */
  marks: number[];
}

const nums = (s: string) => s.split(" ").map(Number);
/** ‘ ’ “ ” – — … • by code, in the order of Face.marks. */
const MARKS = [0x2018, 0x2019, 0x201c, 0x201d, 0x2013, 0x2014, 0x2026, 0x2022];

const FACES: Record<PageFont, Face> = {
  times: {
    lineHeight: 1.1499,
    ascii: nums(
      "250 333 408 500 500 833 778 180 333 333 500 564 250 333 250 278 500 500 500 500 500 500 " +
        "500 500 500 500 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 " +
        "722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 " +
        "333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 " +
        "500 500 722 500 500 444 480 200 480 541",
    ),
    marks: [333, 333, 444, 444, 500, 1000, 1000, 350],
  },
  arial: {
    lineHeight: 1.1499,
    ascii: nums(
      "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 " +
        "556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 " +
        "667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 " +
        "333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 " +
        "556 500 722 500 500 500 334 260 334 584",
    ),
    marks: [222, 222, 333, 333, 556, 1000, 1000, 350],
  },
  calibri: {
    lineHeight: 1.2207,
    ascii: nums(
      "226 326 401 498 507 715 682 221 303 303 498 498 250 306 252 386 507 507 507 507 507 507 " +
        "507 507 507 507 268 268 498 498 498 463 894 579 544 533 615 488 459 631 623 252 319 " +
        "520 420 855 646 662 517 673 543 459 487 642 567 890 519 487 468 307 386 307 498 498 " +
        "291 479 525 423 525 498 305 471 525 229 239 455 229 799 525 527 525 525 349 391 335 " +
        "525 452 715 433 453 395 314 460 314 498",
    ),
    marks: [250, 250, 418, 418, 498, 905, 690, 498],
  },
  courier: {
    lineHeight: 1.1328,
    ascii: Array.from({ length: 95 }, () => 600),
    marks: MARKS.map(() => 600),
  },
};

const PAPER: Record<PagePaper, { width: number; height: number }> = {
  letter: { width: 612, height: 792 },
  a4: { width: 595.28, height: 841.89 },
};

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const COMBINING = /\p{M}/u;

const widthCache: Record<PageFont, Map<number, number>> = {
  times: new Map(),
  arial: new Map(),
  calibri: new Map(),
  courier: new Map(),
};

/** Width of one UTF-16 unit, in thousandths of an em. */
function widthOf(font: PageFont, code: number): number {
  const face = FACES[font];
  if (code >= 32 && code < 127) return face.ascii[code - 32];
  const cache = widthCache[font];
  const known = cache.get(code);
  if (known !== undefined) return known;
  const mark = MARKS.indexOf(code);
  let width: number;
  if (mark >= 0) {
    width = face.marks[mark];
  } else if (code === 0xa0) {
    width = face.ascii[0];
  } else if (code >= 0xd800 && code <= 0xdfff) {
    width = 500; // half of a pair: an emoji is about one em
  } else {
    const ch = String.fromCharCode(code);
    const base = ch.normalize("NFD").charCodeAt(0);
    if (base >= 32 && base < 127) width = face.ascii[base - 32];
    else if (COMBINING.test(ch)) width = 0;
    else if (CJK.test(ch)) width = 1000;
    else width = face.ascii["n".charCodeAt(0) - 32];
  }
  cache.set(code, width);
  return width;
}

/** Lines of single-spaced type that fit between the margins of a page. */
export function linesPerPage(format: PageFormat): number {
  const height = PAPER[format.paper].height - 144 * format.margin;
  const line = FACES[format.font].lineHeight * format.size * format.spacing;
  return Math.max(1, Math.floor(height / line + 1e-6));
}

const HYPHEN = 45;

/** Lines one paragraph takes; an empty one takes a line too. */
function paragraphLines(
  text: string,
  from: number,
  to: number,
  font: PageFont,
  first: number,
  full: number,
): number {
  let lines = 1;
  let room = first;
  /** Width set on the current line. */
  let used = 0;
  /** Width of the word being read, which may still move to the next line. */
  let word = 0;
  /** Spaces before it: they hang over the edge at a line break. */
  let gap = 0;
  const place = () => {
    if (word === 0) return;
    if (used > 0 && used + gap + word > room) {
      lines++;
      room = full;
      used = 0;
      gap = 0;
    }
    // A word wider than the line (a long address) is cut by letters.
    let rest = used + gap + word;
    while (rest > room) {
      lines++;
      rest -= room;
      room = full;
    }
    used = rest;
    gap = 0;
    word = 0;
  };
  for (let i = from; i < to; i++) {
    const c = text.charCodeAt(i);
    if (c === 32 || c === 9) {
      place();
      gap += widthOf(font, 32);
      continue;
    }
    word += widthOf(font, c);
    // A line can break after a hyphen or a dash inside a word.
    if (c === HYPHEN || c === 0x2013 || c === 0x2014) place();
  }
  place();
  return lines;
}

/** Breaks the text into lines and pages in the given format; null for a format that cannot be set. */
export function layoutPages(text: string, format: PageFormat): PageLayout | null {
  const { font, size, margin, paper } = format;
  const width = ((PAPER[paper].width - 144 * margin) / size) * 1000;
  if (!(size > 0) || !(format.spacing > 0) || !(margin >= 0) || !(width > 2000)) return null;
  const indent = ((format.indent ?? 0) * 72 * 1000) / size;
  const perPage = linesPerPage(format);
  if (!text.trim()) return { lines: 0, linesPerPage: perPage, pages: 0 };
  let lines = 0;
  let from = 0;
  // Trailing blank lines are not part of the text.
  let end = text.length;
  while (end > 0 && /\s/.test(text[end - 1])) end--;
  while (from <= end) {
    let to = from;
    while (to < end) {
      const c = text.charCodeAt(to);
      if (c === 10 || c === 13) break;
      to++;
    }
    if (!format.skipBlank || text.slice(from, to).trim() !== "") {
      lines += paragraphLines(text, from, to, font, Math.max(1, width - indent), width);
    }
    if (text.charCodeAt(to) === 13 && text.charCodeAt(to + 1) === 10) to++;
    from = to + 1;
    if (to >= end) break;
  }
  return { lines, linesPerPage: perPage, pages: lines / perPage };
}
