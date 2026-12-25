/**
 * Finds footnotes: small text at the foot of a page that starts with a mark, and the same mark,
 * raised, in the text above. Only the two together make a note; a number at the foot of a page
 * without its partner stays text, and so does an exponent or a note of a table in mid-page.
 */

import {
  type Box,
  MARK_ROW_EM,
  NOTE_LINE_TOP_EM,
  NOTE_ROW_EM,
  sameBaselinePt,
  sameRow,
  textTop,
} from "./_pdf-geom.js";
import type { Seg } from "./_pdf-lines.js";
import type { Glyph, PageContent, TextStyle, Word } from "./_pdf-page.js";

const DIGITS = /^\d{1,3}$/;

/** A mark's core is read up to this many characters: one more than any mark has (DIGITS). */
const MARK_MAX_CHARS = 4;
const SYMBOLS = /^(?:[*∗⁎†‡§¶‖#]{1,3})$/u;
const LETTER = /^[a-z]$/;

const isMark = (s: string) => DIGITS.test(s) || SYMBOLS.test(s) || LETTER.test(s);

/** The same sign drawn with different characters. */
const markKey = (s: string) => s.replace(/[∗⁎]/gu, "*").normalize("NFKC");

/** Set as a superscript, or a character that is one. */
const raised = (g: Glyph) => g.style.vert === "superscript" || /^[⁰¹²³⁴-⁹]$/u.test(g.c);

/** A raised mark that stands alone before its note belongs to the line of the note. */
export function attachMarks(pieces: Seg[]): Seg[] {
  const gone = new Map<Seg, Seg>();
  const alone = pieces.filter((s) => s.words.length === 1 && isMark(markKey(s.words[0].text)));
  if (alone.length === 0) return pieces;
  for (const m of alone) {
    const to = pieces
      .filter((s) => s !== m && s.x0 >= m.x1 - 1 && s.y > m.y && s.y - m.y < 0.75 * s.size)
      .sort((a, b) => a.x0 - b.x0)[0];
    if (!to || gone.has(to) || to.x0 - m.x1 > 3.5 * to.size || m.size > 0.85 * to.size) continue;
    const beside = pieces.some(
      (s) =>
        s !== m &&
        s !== to &&
        sameRow(s.y, to.y, to.size, MARK_ROW_EM) &&
        s.x1 > m.x1 &&
        s.x0 < to.x0,
    );
    if (!beside) gone.set(to, m);
  }
  if (gone.size === 0) return pieces;
  const marks = new Set(gone.values());
  return pieces
    .filter((s) => !marks.has(s))
    .map((s) => {
      const m = gone.get(s);
      if (!m) return s;
      const [word] = m.words;
      const glyphs = word.glyphs.map((g) => ({
        ...g,
        style: { ...g.style, vert: "superscript" as const, size: s.words[0].glyphs[0].style.size },
      }));
      return { ...s, words: [{ ...word, glyphs, y: s.y, size: s.size }, ...s.words], x0: m.x0 };
    });
}

export interface PageNote {
  mark: string;
  /** Brackets printed around the mark at the note ("(", ")"), or "". */
  open: string;
  close: string;
  segs: Seg[];
  /** Note element of a tagged PDF; 0 without one. */
  tag: number;
  /** Its mark was found in the text. */
  matched: boolean;
  /** The glyphs of that mark: on this page, or on the page before or after. */
  glyphs: Glyph[];
  /** The note's number in the document, given once every page is matched; 0 before. */
  id: number;
}

/** One page's lines outside zones and the notes found among them, for matchNotes. */
export interface NotePage {
  page: PageContent;
  pieces: Seg[];
  found: PageNotes;
}

export interface PageNotes {
  notes: PageNote[];
  /** Lines under the rule that go on with a note of the page before. */
  lead: Seg[];
  leadTag: number;
  /** Lines that say a note goes on over the page ("(continued...)"): left out (`findNotices`). */
  notice?: Seg[];
  /** A notice says that the page's lead goes on with the open note of the page before. */
  continued?: boolean;
}

/** A note mark as printed: an optional bracket, the core, an optional closing sign. */
export interface Mark {
  /** The core, the same sign drawn alike ("∗" and "*"): what a note and its reference share. */
  key: string;
  /** "(" or "[" before the core, or "". */
  open: string;
  /** ")" or "]" closing `open` (required with it); without one, ")" or "." or "". */
  close: string;
  /** The core is raised. */
  raised: boolean;
  /** Glyphs the mark takes, brackets included. */
  length: number;
}

const OPEN = /^[([]$/;
const CLOSE: Record<string, RegExp> = { "(": /^\)$/, "[": /^\]$/, "": /^[.)]$/ };
const SIGN = /^[*∗⁎†‡§¶‖#]$/u;

/** Signs that also mark a note set solid with its first word ("*Text"). */
const PREFIX_SIGNS = /^[*∗⁎†‡§¶]{1,3}$/u;

/**
 * The mark `glyphs` start with: "1", "¹", "(¹)" (EU notes: brackets at text size around a raised
 * number), "[12]", "3.", "4)", "*", "†". The core is all the raised glyphs there, or else up to
 * three digits, up to three signs or one letter; it must be a mark (DIGITS, SYMBOLS, LETTER).
 */
export function parseMark(glyphs: Glyph[]): Mark | null {
  let i = 0;
  const open = glyphs[0] && OPEN.test(glyphs[0].c) ? glyphs[0].c : "";
  if (open) i++;
  const first = glyphs[i];
  if (!first) return null;
  const up = raised(first);
  const takes: (g: Glyph) => boolean = up
    ? (g) => raised(g) && !(open && CLOSE[open].test(g.c))
    : /\d/.test(first.c)
      ? (g) => !raised(g) && /^\d$/.test(g.c)
      : SIGN.test(first.c)
        ? (g) => !raised(g) && SIGN.test(g.c)
        : () => false;
  let core = "";
  do core += glyphs[i++].c;
  while (i < glyphs.length && takes(glyphs[i]) && core.length < MARK_MAX_CHARS);
  const key = markKey(core);
  if (!isMark(key)) return null;
  const next = glyphs[i];
  const close = next && CLOSE[open].test(next.c) ? next.c : "";
  if (open && !close) return null;
  if (close) i++;
  return { key, open, close, raised: up, length: i };
}

interface Start extends Mark {
  /** The key, as notes and marks are matched by it. */
  mark: string;
}

/** The mark a line starts with. */
function startOf(seg: Seg): Start | null {
  const word = seg.words[0];
  if (!word) return null;
  const m = parseMark(word.glyphs);
  if (!m) return null;
  const whole = m.length === word.glyphs.length;
  if (whole && seg.words.length === 1) return null;
  const start = { ...m, mark: m.key };
  if (m.raised) return start;
  // A plain number or sign is a mark as a word of its own; a sign also before the word ("*Text").
  if (whole) return DIGITS.test(m.key) || SYMBOLS.test(m.key) ? start : null;
  return PREFIX_SIGNS.test(m.key) && !m.open && !m.close ? start : null;
}

const charsOf = (s: Seg) => s.words.reduce((n, w) => n + w.text.length, 0);

/** White after a plain mark that sets it off from its text: more than a word space, em. */
export const MARK_SET_OFF_EM = 0.5;

/**
 * The line opens with a mark of a note or a table note: a raised mark, a mark with its closing
 * sign ("a.", "(a)", "1)"), a sign ("*", "†", also set solid with its word), or a plain letter or
 * number set off from the next word by more than a word space. A plain letter or number before a
 * word space is a word of the text: the article "a", "49 chapters".
 */
export function opensWithMark(seg: Seg): boolean {
  const word = seg.words[0];
  if (!word) return false;
  const m = parseMark(word.glyphs);
  if (!m) return false;
  if (m.raised || m.close !== "" || SYMBOLS.test(m.key)) return true;
  if (m.length < word.glyphs.length) return false;
  const next = seg.words[1];
  return next === undefined || next.x0 - word.x1 > MARK_SET_OFF_EM * word.size;
}

const noteOf = (start: Start, segs: Seg[], tag: number): PageNote => ({
  mark: start.mark,
  open: start.open,
  close: start.close,
  segs,
  tag,
  matched: false,
  glyphs: [],
  id: 0,
});

/**
 * Notes of one page, not yet tied to their marks (see matchNotes). `pieces` are the lines of the
 * page outside zones, cut at the borders of its regions; a note never runs across one of
 * `gutters`, the strips between the columns of the page's bands (asked for only when a note is
 * looked for by its look).
 */
export function findNotes(
  page: PageContent,
  pieces: Seg[],
  body: TextStyle,
  gutters: () => Box[],
): PageNotes {
  const none: PageNotes = { notes: [], lead: [], leadTag: 0 };
  if (pieces.length < 2 || pieces.length > 1200) return none;
  const tagOf = (s: Seg) => s.words[0]?.tag?.note ?? 0;
  const zones: PageNotes = { notes: [], lead: [], leadTag: 0 };

  const byTag = new Map<number, Seg[]>();
  for (const s of pieces) {
    const id = tagOf(s);
    if (id) byTag.set(id, [...(byTag.get(id) ?? []), s]);
  }
  if (byTag.size > 0) {
    const order = (a: Seg, b: Seg) => a.y - b.y || a.x0 - b.x0;
    const groups = [...byTag].sort((a, b) => order(a[1][0], b[1][0]));
    for (const [tag, list] of groups) {
      let segs = [...list].sort(order);
      // Text far above the note that the tags put into it (a caption, say) stays where it is.
      const first = segs.findIndex((s) => startOf(s)?.raised);
      if (first > 0 && segs[first].y - segs[first - 1].y > 3 * segs[first].size)
        segs = segs.slice(first);
      const start = startOf(segs[0]);
      if (start) {
        // Some producers put all notes of a page into one element.
        const left = Math.min(...segs.map((s) => s.x0));
        let cur: Seg[] = [];
        for (const s of segs) {
          const own = cur.length === 0 ? start : s.x0 - left < 2 * s.size ? startOf(s) : null;
          if (own && (own.raised || cur.length === 0)) {
            cur = [];
            zones.notes.push(noteOf(own, cur, tag));
          }
          cur.push(s);
        }
      } else if (zones.notes.length === 0 && zones.lead.length === 0) {
        zones.lead = segs;
        zones.leadTag = tag;
      }
    }
  } else findByLook(page, pieces, body, gutters, zones);
  if (zones.notes.length === 0 && zones.lead.length === 0) return none;
  return zones;
}

/** Notes told by their look: smaller type, at the foot of the column, under a rule or a raised mark. */
function findByLook(
  page: PageContent,
  pieces: Seg[],
  body: TextStyle,
  gutters: () => Box[],
  out: PageNotes,
): void {
  const small = (s: Seg) => s.size <= body.size * 0.945 && s.size <= body.size - 0.4;
  const sorted = [...pieces].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const taken = new Set<Seg>();
  const under = (s: Seg) => sorted.filter((x) => x.y > s.y + NOTE_ROW_EM * s.size);

  /** Lines of small type that follow each other from `first` down. */
  const chainFrom = (first: Seg) => {
    const box = { x0: first.x0, x1: first.x1 };
    const chain = [first];
    let y = first.y;
    let step = 1.45 * first.size;
    for (const s of sorted) {
      if (s === first || s.y < first.y - NOTE_ROW_EM * first.size || !small(s) || taken.has(s))
        continue;
      const beside = chain.some((c) => sameRow(c.y, s.y, s.size, NOTE_ROW_EM));
      if (s.x0 > box.x1 + (beside ? 2.5 * s.size : 0) || s.x1 < box.x0 - 2 * s.size) continue;
      if (gutters().some((g) => across(g, box, s, first.y))) continue;
      const dy = s.y - y;
      if (!beside && dy > step) {
        // Notes may be set apart from each other, a little.
        if (!(startOf(s)?.raised && dy < 2.2 * s.size)) break;
      }
      if (!beside && dy > 0.8 * s.size)
        step = Math.max(1.3 * s.size, Math.min(dy * 1.25, 1.7 * s.size));
      chain.push(s);
      y = Math.max(y, s.y);
      box.x0 = Math.min(box.x0, s.x0);
      box.x1 = Math.max(box.x1, s.x1);
    }
    return { chain, box, y };
  };
  /** Nothing but page numbers and the like may stand below. */
  const atFoot = (chain: Seg[], box: { x0: number; x1: number }, y: number) => {
    const over = (b: Box) => b.x0 < box.x1 - 2 && b.x1 > box.x0 + 2;
    const rest = under(chain[0]).filter((s) => !chain.includes(s) && over(s));
    if (rest.some((s) => s.y <= y + NOTE_ROW_EM * s.size)) return false;
    const heavy = rest.filter((s) => !small(s) && charsOf(s) > 24);
    return heavy.length === 0 && rest.reduce((n, s) => n + charsOf(s), 0) < 240;
  };
  const ruleAbove = (first: Seg, box: { x0: number; x1: number }) =>
    page.rules.some((r) => {
      const gap = textTop(first.y, first.size, NOTE_LINE_TOP_EM) - r.y0;
      if (gap < -0.6 * first.size || gap > 2 * first.size) return false;
      if (Math.abs(r.x0 - box.x0) > 2.5 * first.size) return false;
      // Nothing of the text between the rule and the note.
      return !sorted.some(
        (s) =>
          s !== first &&
          s.y > r.y0 &&
          s.y < first.y - 0.5 * first.size &&
          s.x0 < box.x1 &&
          s.x1 > box.x0,
      );
    });

  let tried = 0;
  for (const first of sorted) {
    if (tried > 300) return;
    if (taken.has(first) || !small(first) || first.y < 0.2 * page.height) continue;
    const start = startOf(first);
    const below = (r: Box) => {
      const gap = textTop(first.y, first.size, NOTE_LINE_TOP_EM) - r.y0;
      return gap > -0.6 * first.size && gap < 2 * first.size;
    };
    if (!start?.raised && !page.rules.some(below)) continue;
    tried++;
    const { chain, box, y } = chainFrom(first);
    const ruled = ruleAbove(first, box);
    if (!ruled && !start?.raised) continue;
    if (!atFoot(chain, box, y)) continue;
    const leftmost = (s: Seg) =>
      !chain.some((c) => c !== s && sameRow(c.y, s.y, s.size, NOTE_ROW_EM) && c.x0 < s.x0);
    const starts: Array<{ seg: Seg; mark: string; start: Start }> = [];
    for (const s of chain) {
      const m = leftmost(s) ? startOf(s) : null;
      if (!m) continue;
      const prev = starts[starts.length - 1];
      if (!m.raised) {
        // A plain number starts a note only when it counts on.
        if (!ruled && !(prev && s === first)) continue;
        if (prev && DIGITS.test(m.mark) && Number(m.mark) !== Number(prev.mark) + 1) continue;
        if (!prev && s !== first && out.notes.length === 0 && Number.isNaN(Number(m.mark)))
          continue;
      }
      starts.push({ seg: s, mark: m.mark, start: m });
    }
    if (starts.length === 0 && !ruled) continue;
    const at = starts.length ? chain.indexOf(starts[0].seg) : chain.length;
    if (at > 0 && !ruled) continue;
    if (at > 0 && out.lead.length === 0 && out.notes.length === 0) out.lead = chain.slice(0, at);
    for (const [i, s] of starts.entries()) {
      const from = chain.indexOf(s.seg);
      const to = i + 1 < starts.length ? chain.indexOf(starts[i + 1].seg) : chain.length;
      const segs = chain.slice(from, to);
      out.notes.push(noteOf(s.start, segs, 0));
    }
    for (const s of chain) taken.add(s);
  }
}

/**
 * A gutter runs between the chain's box and the line `s`: one is left of its middle, the other
 * right of it, and the gutter reaches down to them.
 */
function across(g: Box, box: { x0: number; x1: number }, s: Seg, top: number): boolean {
  if (g.y1 < Math.min(top, s.y) || g.y0 > Math.max(top, s.y)) return false;
  const mid = (g.x0 + g.x1) / 2;
  return (box.x1 <= mid && s.x0 >= mid) || (s.x1 <= mid && box.x0 >= mid);
}

interface Candidate {
  text: string;
  glyphs: Glyph[];
  score: number;
  used: boolean;
}

/** A sign that marks a note: one of `*∗†‡`, set on the line, after the word's first glyph. */
const markSign = (g: Glyph, k: number) => !g.style.vert && /^[*∗†‡]$/u.test(g.c) && k > 0;

/** Raised marks of the text, "1,2" counted as two. */
function marksIn(words: Word[]): Candidate[] {
  const out: Candidate[] = [];
  for (const [i, w] of words.entries()) {
    // Most words hold no raised glyph and no sign: they have no mark, and nothing below is made
    // for them.
    if (!w.glyphs.some((g, k) => raised(g) || markSign(g, k))) continue;
    const before = (at: number): string => {
      const own = w.glyphs.slice(0, at).filter((g) => !raised(g) && !g.style.vert);
      if (own.length) return own.map((g) => g.c).join("");
      // The word before on the line, without the marks it ends with: the second of two marks a
      // space apart ("crashes.¹ ²") follows the text the first follows.
      for (let k = i - 1; k >= 0; k--) {
        const prev = words[k];
        if (!sameBaselinePt(prev.y, w.y)) return "";
        let end = prev.glyphs.length - 1;
        while (end >= 0 && (raised(prev.glyphs[end]) || prev.glyphs[end].style.vert)) end--;
        if (end === prev.glyphs.length - 1) return prev.text;
        if (end >= 0)
          return prev.glyphs
            .slice(0, end + 1)
            .map((g) => g.c)
            .join("");
      }
      return "";
    };
    const rate = (at: number, glyph: Glyph): number => {
      if (glyph.tag?.reference) return 3;
      const text = before(at);
      if (/[.,;:!?)\]”’"'»…]$/u.test(text)) return 2;
      if (/\d$/.test(text) && !/[\p{L}]{2}/u.test(text)) return 0; // 10², 5³
      if (/\p{L}{2}\d*$/u.test(text))
        return /^(?:[ckmd]?m|km|cm|mm|ft|yd|in|sq)$/i.test(text) ? 0 : 2;
      return 1;
    };
    let run: Glyph[] = [];
    let from = 0;
    const flush = () => {
      let token: Glyph[] = [];
      let at = from;
      const emit = () => {
        const text = markKey(token.map((g) => g.c).join(""));
        if (isMark(text)) {
          // "(¹)": a raised number in brackets of the text size is no exponent.
          const m = at > 0 ? parseMark(w.glyphs.slice(at - 1)) : null;
          const boxed = m?.raised && m.open && m.close && m.key === text;
          out.push({ text, glyphs: token, score: boxed ? 2 : rate(at, token[0]), used: false });
        }
        token = [];
      };
      for (const [k, g] of run.entries()) {
        if (/[,;\s]/.test(g.c)) {
          emit();
          continue;
        }
        // "∗†" and "∗1": two marks side by side.
        const sign = SYMBOLS.test(g.c);
        if (
          token.length &&
          (sign || SYMBOLS.test(token[0].c)) &&
          markKey(g.c) !== markKey(token[0].c)
        )
          emit();
        if (token.length === 0) at = from + k;
        token.push(g);
      }
      emit();
      run = [];
    };
    for (const [k, g] of w.glyphs.entries()) {
      if (raised(g) || markSign(g, k)) {
        if (run.length === 0) from = k;
        run.push(g);
      } else if (run.length) flush();
    }
    if (run.length) flush();
  }
  return out;
}

/**
 * Ties notes to raised marks of the text: first on the note's own page, then, for numbered notes
 * still without one, on the page before or after (a note pushed onto the next page, crs-rl30959
 * marks 56-59 on p17 and notes on p18), where the number must fall between those of the marks
 * already tied before and after it.
 */
export function matchNotes(pages: NotePage[]): void {
  const marks = pages.map(marksOfPage);
  for (const [i, p] of pages.entries())
    for (const note of p.found.notes) claim(note, marks[i], () => true);
  const all = marks.flat();
  for (const [i, p] of pages.entries()) {
    for (const note of p.found.notes) {
      if (note.matched || !DIGITS.test(note.mark)) continue;
      const value = Number(note.mark);
      for (const j of [i - 1, i + 1]) {
        const other = pages[j];
        if (!other || Math.abs(other.page.index - p.page.index) !== 1) continue;
        if (claim(note, marks[j], (c) => fitsOrder(all, c, value))) break;
      }
    }
  }
}

/** The raised marks of a page's text, outside its notes. */
function marksOfPage({ page, pieces, found }: NotePage): Candidate[] {
  const inZone = new Set<Word>();
  for (const n of found.notes) for (const s of n.segs) for (const w of s.words) inZone.add(w);
  for (const s of found.lead) for (const w of s.words) inZone.add(w);
  const words = page.rows.flatMap((r) => r.words).filter((w) => !inZone.has(w));
  const marks = marksIn(words);
  if (marks.length === 0) return marks;
  // Marks in zones come second: their notes usually stand under the table.
  const left = new Set(pieces.flatMap((s) => s.words));
  const cells = new Set(words.filter((w) => !left.has(w)).flatMap((w) => w.glyphs));
  for (const c of marks) if (cells.has(c.glyphs[0])) c.score -= 0.5;
  return marks;
}

/** Gives `note` the best free mark of `marks` that `allowed` lets through; whether it found one. */
function claim(note: PageNote, marks: Candidate[], allowed: (c: Candidate) => boolean): boolean {
  if (note.matched) return true;
  const key = markKey(note.mark);
  const fit = marks.filter((c) => !c.used && c.text === key && c.score >= 0.5 && allowed(c));
  if (fit.length === 0) return false;
  const top = Math.max(...fit.map((c) => c.score));
  // A letter before a number may be a variable with an exponent; a dagger is always a mark.
  if (top < 1.5 && !SYMBOLS.test(key) && (fit.length > 1 || !note.tag)) return false;
  const hit = fit.find((c) => c.score === top);
  if (!hit) return false;
  hit.used = true;
  note.matched = true;
  note.glyphs = hit.glyphs;
  return true;
}

/** Number `value` at `c` falls between the numbered marks already tied before and after it. */
function fitsOrder(all: Candidate[], c: Candidate, value: number): boolean {
  const at = all.indexOf(c);
  const tied = (k: number) => all[k].used && DIGITS.test(all[k].text);
  let before = at - 1;
  while (before >= 0 && !tied(before)) before--;
  let after = at + 1;
  while (after < all.length && !tied(after)) after++;
  return (
    (before < 0 || Number(all[before].text) < value) &&
    (after >= all.length || Number(all[after].text) > value)
  );
}

/** The words of a note without its mark, line by line. */
export function withoutMark(segs: Seg[]): Seg[] {
  const [first, ...rest] = segs;
  const start = first ? startOf(first) : null;
  if (!first || !start) return segs;
  const [head, ...words] = first.words;
  const glyphs = head.glyphs.slice(start.length);
  // "1. Text": the dot goes with its number.
  while (glyphs.length && /^[.)\s]$/.test(glyphs[0].c) && !start.raised) glyphs.shift();
  const left: Word[] = glyphs.length
    ? [{ ...head, glyphs, x0: glyphs[0].x, text: glyphs.map((g) => g.c).join("") }, ...words]
    : words;
  if (left.length === 0) return rest;
  return [{ ...first, words: left, x0: Math.min(...left.map((w) => w.x0)) }, ...rest];
}

/* ------------------------------------------------------------------ *
 * Notices that a note goes on
 * ------------------------------------------------------------------ */

/** A notice that a note goes on over the page has at most this many words ("(continued...)"). */
export const NOTICE_WORDS = 3;

/** …and at most this many when one of them says so (`CONTINUED`): "(continued on next page)". */
export const NOTICE_WORDS_SAID = 6;

/**
 * The words that say a text goes on, in the languages of the documents seen: English, German,
 * Bulgarian, Russian ("continued", "cont'd", "Fortsetzung", "продължава", "продолжение").
 */
const CONTINUED =
  /^(?:cont(?:inued|inues|['’]?d)|fortsetzung|fortgesetzt|продълж\p{L}*|продолж\p{L}*)$/iu;

/** The same notice on this many pages at least: the producer's wording, not a line of a note. */
export const NOTICE_PAGES = 3;

const BRACKETED = /^[([].*[)\]]$/u;

/**
 * A line that may say that a note goes on: no mark, bracketed or italic, of NOTICE_WORDS words at
 * most, or NOTICE_WORDS_SAID when one of its words says so.
 */
function noticeLike(s: Seg): boolean {
  if (s.words.length === 0 || s.words.length > NOTICE_WORDS_SAID || startOf(s)) return false;
  const said = s.words.some((w) => CONTINUED.test(w.text.replace(/^\P{L}+|\P{L}+$/gu, "")));
  if (s.words.length > NOTICE_WORDS && !said) return false;
  const text = s.words.map((w) => w.text).join(" ");
  const italic = s.words.every((w) => w.glyphs.every((g) => g.style.italic));
  return BRACKETED.test(text) || italic;
}

/**
 * Lines that say a footnote goes on over the page (R6): the last line of a page's note area, or
 * the first line of its lead, that is `noticeLike`, with the same text on NOTICE_PAGES pages or
 * more, on a page whose last note runs on (the page holds a note tied to its mark, and the next
 * page opens its notes with a lead) or, for a first line, on a page that opens with a lead after
 * such a page. The text is a notice when NOTICE_PAGES of its lines pass; then the lines that pass
 * go into `found.notice` of their page, out of the text (in Word the note is one note), and the
 * page whose lead they announce gets `found.continued`. A line whose next page (or page before)
 * is not among the pages converted cannot be tested: it counts for nothing, and goes with the
 * lines that pass. The note area of a page starts at its first note or lead line.
 */
export function findNotices(pages: NotePage[]): void {
  type Seen = { at: NotePage; seg: Seg; first: boolean };
  const byText = new Map<string, Seen[]>();
  const byIndex = new Map(pages.map((p) => [p.page.index, p]));
  for (const p of pages) {
    const area = [...p.found.lead, ...p.found.notes.flatMap((n) => n.segs)];
    if (area.length === 0) continue;
    const top = Math.min(...area.map((s) => s.y));
    const below = p.pieces.filter((s) => s.y >= top).sort((a, b) => a.y - b.y || a.x0 - b.x0);
    const last = below[below.length - 1];
    // The first line of the area: the lead's own (a page without a lead has no rest to announce).
    const first = p.found.lead[0];
    const add = (seg: Seg | undefined, isFirst: boolean) => {
      if (!seg || !noticeLike(seg)) return;
      const key = seg.words
        .map((w) => w.text)
        .join(" ")
        .toLowerCase();
      byText.set(key, [...(byText.get(key) ?? []), { at: p, seg, first: isFirst }]);
    };
    add(last, false);
    if (first !== last && first && first.y > top - 2.5 * first.size) add(first, true);
  }
  for (const seen of byText.values()) {
    if (new Set(seen.map((s) => s.at.page.index)).size < NOTICE_PAGES) continue;
    // A page's last note runs on: the page holds a note tied to its mark and the next page
    // opens its notes with a lead.
    const noted = (p: NotePage | undefined) => p?.found.notes.some((n) => n.matched) === true;
    const other = (s: Seen) => byIndex.get(s.at.page.index + (s.first ? -1 : 1));
    const runsOn = (s: Seen) =>
      s.first
        ? s.at.found.lead.length > 0 && noted(other(s))
        : noted(s.at) && (other(s)?.found.lead.length ?? 0) > 0;
    const passed = seen.filter(runsOn);
    if (new Set(passed.map((s) => s.at.page.index)).size < NOTICE_PAGES) continue;
    const untested = seen.filter((s) => !other(s));
    for (const s of [...passed, ...untested]) {
      const found = s.at.found;
      found.notice = [...(found.notice ?? []), s.seg];
      found.lead = found.lead.filter((x) => x !== s.seg);
      // A note chained by its look may hold it as its last line.
      for (const n of found.notes) n.segs = n.segs.filter((x) => x !== s.seg);
      if (!runsOn(s)) continue;
      const announced = s.first ? s.at : other(s);
      if (announced) announced.found.continued = true;
    }
  }
}
