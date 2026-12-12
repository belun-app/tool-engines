/**
 * Finds footnotes: small text at the foot of a page that starts with a mark, and the same mark,
 * raised, in the text above. Only the two together make a note; a number at the foot of a page
 * without its partner stays text, and so does an exponent or a note of a table in mid-page.
 */

import type { Seg } from "./_pdf-blocks.js";
import type { Box, Glyph, PageContent, TextStyle, Word } from "./_pdf-page.js";

const DIGITS = /^\d{1,3}$/;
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
        s !== m && s !== to && Math.abs(s.y - to.y) < 0.3 * to.size && s.x1 > m.x1 && s.x0 < to.x0,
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
  segs: Seg[];
  /** Note element of a tagged PDF; 0 without one. */
  tag: number;
  /** Its mark was found in the text. */
  matched: boolean;
  /** The glyphs of that mark. */
  glyphs: Glyph[];
}

export interface PageNotes {
  notes: PageNote[];
  /** Lines under the rule that go on with a note of the page before. */
  lead: Seg[];
  leadTag: number;
}

interface Start {
  mark: string;
  raised: boolean;
  /** Leading glyphs of the first word that are the mark. */
  length: number;
}

/** The mark a line starts with. */
function startOf(seg: Seg): Start | null {
  const word = seg.words[0];
  if (!word) return null;
  let top = "";
  let length = 0;
  for (const g of word.glyphs) {
    if (!raised(g)) break;
    top += g.c;
    length++;
  }
  const rest = seg.words.length > 1 || length < word.glyphs.length;
  if (!rest) return null;
  if (length > 0) return isMark(markKey(top)) ? { mark: top, raised: true, length } : null;
  const own = word.text.replace(/[.)]$/, "");
  if (seg.words.length > 1 && (DIGITS.test(own) || SYMBOLS.test(own)))
    return { mark: own, raised: false, length: word.glyphs.length };
  const sign = word.text.match(/^[*∗⁎†‡§¶]{1,3}/u)?.[0];
  if (sign && word.text.length > sign.length)
    return { mark: sign, raised: false, length: sign.length };
  return null;
}

const charsOf = (s: Seg) => s.words.reduce((n, w) => n + w.text.length, 0);

/** Notes of one page. `pieces` are the lines of the page outside ruled tables. */
export function findNotes(page: PageContent, pieces: Seg[], body: TextStyle): PageNotes {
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
            zones.notes.push({ mark: own.mark, segs: cur, tag, matched: false, glyphs: [] });
          }
          cur.push(s);
        }
      } else if (zones.notes.length === 0 && zones.lead.length === 0) {
        zones.lead = segs;
        zones.leadTag = tag;
      }
    }
  } else findByLook(page, pieces, body, zones);
  if (zones.notes.length === 0 && zones.lead.length === 0) return none;

  matchMarks(page, pieces, zones);
  return zones;
}

/** Notes told by their look: smaller type, at the foot of the column, under a rule or a raised mark. */
function findByLook(page: PageContent, pieces: Seg[], body: TextStyle, out: PageNotes): void {
  const small = (s: Seg) => s.size <= body.size * 0.945 && s.size <= body.size - 0.4;
  const sorted = [...pieces].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const taken = new Set<Seg>();
  const under = (s: Seg) => sorted.filter((x) => x.y > s.y + 0.35 * s.size);

  /** Lines of small type that follow each other from `first` down. */
  const chainFrom = (first: Seg) => {
    const box = { x0: first.x0, x1: first.x1 };
    const chain = [first];
    let y = first.y;
    let step = 1.45 * first.size;
    for (const s of sorted) {
      if (s === first || s.y < first.y - 0.35 * first.size || !small(s) || taken.has(s)) continue;
      const sameRow = chain.some((c) => Math.abs(c.y - s.y) < 0.35 * s.size);
      if (s.x0 > box.x1 + (sameRow ? 2.5 * s.size : 0) || s.x1 < box.x0 - 2 * s.size) continue;
      const dy = s.y - y;
      if (!sameRow && dy > step) {
        // Notes may be set apart from each other, a little.
        if (!(startOf(s)?.raised && dy < 2.2 * s.size)) break;
      }
      if (!sameRow && dy > 0.8 * s.size)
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
    if (page.grids.some((g) => g.y1 > chain[0].y && over(g))) return false;
    const rest = under(chain[0]).filter((s) => !chain.includes(s) && over(s));
    if (rest.some((s) => s.y <= y + 0.35 * s.size)) return false;
    const heavy = rest.filter((s) => !small(s) && charsOf(s) > 24);
    return heavy.length === 0 && rest.reduce((n, s) => n + charsOf(s), 0) < 240;
  };
  const ruleAbove = (first: Seg, box: { x0: number; x1: number }) =>
    page.rules.some((r) => {
      const gap = first.y - first.size - r.y0;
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
      const gap = first.y - first.size - r.y0;
      return gap > -0.6 * first.size && gap < 2 * first.size;
    };
    if (!start?.raised && !page.rules.some(below)) continue;
    tried++;
    const { chain, box, y } = chainFrom(first);
    const ruled = ruleAbove(first, box);
    if (!ruled && !start?.raised) continue;
    if (!atFoot(chain, box, y)) continue;
    const leftmost = (s: Seg) =>
      !chain.some((c) => c !== s && Math.abs(c.y - s.y) < 0.35 * s.size && c.x0 < s.x0);
    const starts: Array<{ seg: Seg; mark: string }> = [];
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
      starts.push({ seg: s, mark: m.mark });
    }
    if (starts.length === 0 && !ruled) continue;
    const at = starts.length ? chain.indexOf(starts[0].seg) : chain.length;
    if (at > 0 && !ruled) continue;
    if (at > 0 && out.lead.length === 0 && out.notes.length === 0) out.lead = chain.slice(0, at);
    for (const [i, s] of starts.entries()) {
      const from = chain.indexOf(s.seg);
      const to = i + 1 < starts.length ? chain.indexOf(starts[i + 1].seg) : chain.length;
      const segs = chain.slice(from, to);
      out.notes.push({ mark: s.mark, segs, tag: 0, matched: false, glyphs: [] });
    }
    for (const s of chain) taken.add(s);
  }
}

interface Candidate {
  text: string;
  glyphs: Glyph[];
  score: number;
  used: boolean;
}

/** Raised marks of the text, "1,2" counted as two. */
function marksIn(words: Word[]): Candidate[] {
  const out: Candidate[] = [];
  for (const [i, w] of words.entries()) {
    const before = (at: number): string => {
      const own = w.glyphs.slice(0, at).filter((g) => !raised(g) && !g.style.vert);
      if (own.length) return own.map((g) => g.c).join("");
      const prev = words[i - 1];
      return prev && Math.abs(prev.y - w.y) < 2 ? prev.text : "";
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
        if (isMark(text)) out.push({ text, glyphs: token, score: rate(at, token[0]), used: false });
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
      const sign = !g.style.vert && /^[*∗†‡]$/u.test(g.c) && k > 0;
      if (raised(g) || sign) {
        if (run.length === 0) from = k;
        run.push(g);
      } else if (run.length) flush();
    }
    if (run.length) flush();
  }
  return out;
}

function matchMarks(page: PageContent, pieces: Seg[], zones: PageNotes): void {
  const inZone = new Set<Word>();
  for (const n of zones.notes) for (const s of n.segs) for (const w of s.words) inZone.add(w);
  for (const s of zones.lead) for (const w of s.words) inZone.add(w);
  const left = new Set(pieces.flatMap((s) => s.words));
  const words = page.rows.flatMap((r) => r.words).filter((w) => !inZone.has(w));
  const found = marksIn(words);
  // Marks in ruled tables come second: their notes usually stand under the table.
  const cells = new Set(words.filter((w) => !left.has(w)).flatMap((w) => w.glyphs));
  for (const c of found) if (cells.has(c.glyphs[0])) c.score -= 0.5;
  for (const note of zones.notes) {
    const key = markKey(note.mark);
    const fit = found.filter((c) => !c.used && c.text === key && c.score >= 0.5);
    if (fit.length === 0) continue;
    const top = Math.max(...fit.map((c) => c.score));
    // A letter before a number may be a variable with an exponent; a dagger is always a mark.
    if (top < 1.5 && !SYMBOLS.test(key) && (fit.length > 1 || !note.tag)) continue;
    const hit = fit.find((c) => c.score === top);
    if (!hit) continue;
    hit.used = true;
    note.matched = true;
    note.glyphs = hit.glyphs;
  }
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
