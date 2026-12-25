/**
 * Decides which paragraphs are headings and of which level.
 *
 * Evidence, strongest first: the structure tags, the bookmarks and the confirmed entries of the
 * contents lists, the type size, and last bold lines of body size that stand alone above text. The
 * last kind is judged by the whole document: a false heading is worse than a missed one, so it
 * needs a line set apart from the text, a style that comes back or a number that counts, and prose
 * below it.
 */

import type { Block, Paragraph, Run } from "./_pdf-blocks.js";
import { appendIds } from "./_pdf-ids.js";
import { romanValue } from "./_pdf-page-numbers.js";
import type { TextStyle } from "./_pdf-page.js";
import { ANY_LEVEL, type OutlineItem, TITLE_LEVEL, headingKey } from "./_pdf-tags.js";

/** A formula by the runs it stands for (`runsOf` of _pdf-blocks.ts, not imported: a cycle). */
const standsFor = (r: Run): Run[] =>
  r.t === "math" ? [...r.before, ...r.text, ...r.after].flatMap(standsFor) : [r];

const CAPTION_START =
  /^(?:table|figure|fig\.?|chart|box|exhibit|plate|listing|algorithm|equation|source|notes?|рис(?:унок|\.)?|табл(?:ица|\.)?|схема|график|источник|примечани[ея]|abb(?:ildung|\.)?|tab(?:elle|\.)?|tableau|cuadro|figura|rysunek|tabela)(?!\p{L})\s*([\d:.№(]|\p{L}+)/iu;

/**
 * "Table 1.", "Figure A-2", "Source:": the start of a caption. A word after the name is a
 * letter that numbers it ("Table A"), not the next word of a heading ("Figures", "Table of
 * Contents").
 */
const CAPTION = {
  test(text: string): boolean {
    const m = text.match(CAPTION_START);
    return m !== null && (!/^\p{L}/u.test(m[1]) || /^(?:\p{Lu}|[IVX]{1,4})$/u.test(m[1]));
  },
};

const MAX_LEVEL = 6;

interface Entry {
  p: Paragraph;
  list: Block[];
  prev: Block | undefined;
  next: Block | undefined;
  /** Width of the column it stands in, points; undefined outside columns. */
  width?: number;
}

/** Paragraphs of the text, column by column, with their neighbours. */
function entries(pages: Array<{ blocks: Block[] }>): Entry[] {
  const out: Entry[] = [];
  const walk = (list: Block[], width?: number) => {
    const seen = list.filter((b) => !(b.t === "image" && b.float));
    for (const [i, b] of seen.entries()) {
      if (b.t === "columns") for (const [k, c] of b.cols.entries()) walk(c, b.widths[k]);
      // A bound caption is no heading candidate.
      else if (b.t === "p" && b.source && !b.caption)
        out.push({ p: b, list, prev: seen[i - 1], next: seen[i + 1], width });
    }
  };
  for (const page of pages) walk(page.blocks);
  return out;
}

export function paragraphText(p: Paragraph): string {
  const text = p.runs
    .flatMap(standsFor)
    .map((r) => (r.t === "text" ? r.text : r.t === "note" ? "" : " "))
    .join("");
  return (p.list ? `${p.list.marker} ${text}` : text).replace(/\s+/g, " ").trim();
}

const size = (p: Paragraph) => p.source?.style.size ?? 0;

const lookOf = (s: TextStyle, text: string): string => {
  const caps = /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
  return [s.font, s.size, s.bold, s.italic, s.color, caps].join("|");
};

/** The look with capitals apart: a title in capitals and the lines under it in one style. */
const styleKey = (s: TextStyle): string => [s.font, s.size, s.bold, s.italic, s.color].join("|");

/** A column narrower than this many body sizes is narrow. */
const NARROW_EM = 30;

/**
 * Rows are no measure of length in a narrow column: a heading of 80 characters takes three rows
 * of a column of 170 pt.
 */
function fewRows(e: Entry, text: string, body: TextStyle): boolean {
  const rows = e.p.source?.rows ?? 0;
  if (rows <= 2) return true;
  return text.length < 110 && e.width !== undefined && e.width < NARROW_EM * body.size;
}

/** "2", "2.1", "IV.", "B." at the start of a line: how deep the number goes; 0 without one. */
export function numberDepth(text: string): number {
  const m = text.match(/^(\d{1,2}(?:\.\d{1,2})*)\.?\s+\S/);
  if (m) return m[1].split(".").length;
  return /^(?:[IVX]{1,5}|[A-Z])\.\s+\S/.test(text) ? 1 : 0;
}

/** Like the body in every respect: nothing on the page says that this is a heading. */
function plain(p: Paragraph, body: TextStyle, text: string): boolean {
  const s = p.source?.style;
  if (!s) return true;
  return (
    Math.abs(s.size - body.size) < 0.6 &&
    !s.bold &&
    !s.italic &&
    s.font === body.font &&
    s.color === "" &&
    !s.underline &&
    numberDepth(text) === 0 &&
    /\p{Ll}/u.test(text)
  );
}

/**
 * A bold (or numbered italic) line of about body size that stands alone above text: "bold"; an
 * italic line without a number that does: "italic", which its look must confirm more strictly.
 */
function standsOut(e: Entry, body: TextStyle): "bold" | "italic" | null {
  const { p } = e;
  const src = p.source;
  if (!src || p.tabs.length > 1 || p.rtl) return null;
  if (p.list && p.list.kind !== "number") return null;
  const text = paragraphText(p);
  const words = text.split(" ").length;
  if (text.length > 110 || words > 15 || !fewRows(e, text, body)) return null;
  if (!/\p{L}{2}/u.test(text) || CAPTION.test(text)) return null;
  if (!/^[^\p{L}]*[\p{Lu}\p{Lo}]/u.test(text)) return null;
  if (/[.,;:…\-–—]$/.test(text) || /[@]|https?:|www\./.test(text) || tocLine(p, text)) return null;
  // Amounts, dates and phone numbers are what forms print in bold.
  const digits = text.replace(/^[\d.]+\s/, "").match(/\d/g)?.length ?? 0;
  if (digits > 0.25 * text.length) return null;
  const depth = numberDepth(text);
  const s = src.style;
  // Bold sans above serif text may be a little smaller than it.
  if (s.size < body.size * (s.font === body.font ? 1 : 0.9) - 0.6) return null;
  const strong = src.bold > 0.95 && !body.bold;
  const slanted = s.italic && src.italic > 0.95;
  if (!strong && !slanted) return null;
  const kind = strong || depth > 0 ? "bold" : "italic";
  if (kind === "italic" && body.italic) return null;
  // Above: room, or the start of the page or column. A line glued to its neighbour is its text.
  const above = e.prev === undefined || e.prev.t !== "p" || p.before >= 0.25 * s.size;
  if (!above) return null;
  const next = e.next;
  if (!next) return null;
  if (next.t === "table") return p.before >= 0.5 * s.size ? kind : null;
  if (next.t !== "p" || !next.source) return null;
  if (next.list) return kind;
  const below = paragraphText(next);
  if (next.source.bold > 0.95 || next.align === "right") return null;
  // An italic line over italic text is a quotation, a note or an epigraph.
  if (kind === "italic" && next.source.italic > 0.5) return null;
  if (p.align !== "center" && Math.abs(next.source.x0 - src.x0) > 4 * s.size) return null;
  return below.length >= 60 && below.length > 1.3 * text.length ? kind : null;
}

/** Puts the marker of a list item back into the text: "1." of a numbered heading. */
export function unlist(p: Paragraph): void {
  if (!p.list) return;
  const first = p.runs.find((r) => r.t === "text");
  if (first?.t === "text")
    p.runs.unshift({ t: "text", text: `${p.list.marker} `, style: { ...first.style, link: "" } });
  p.list = null;
  p.indent = Math.max(0, p.indent + p.first);
  p.first = 0;
}

/**
 * A confirmed entry of a contents list (`confirmContents`): its title, its level in the list, and
 * the paragraph it leads to, on `page`.
 */
export interface ContentsHead {
  title: string;
  level: number;
  p: Paragraph;
  page: number;
}

/**
 * Bookmarks and confirmed contents entries by the words of their title: the outline. A bookmark
 * names any paragraph of its words on its page or one beside it; an entry names only the paragraph
 * it was confirmed by, and only when no bookmark of its words is near it (the bookmarks speak for
 * that head already). `size` is the count of the outline's items.
 */
function outlineIndex(items: OutlineItem[], contents: readonly ContentsHead[]) {
  const index = new Map<string, Array<{ item: OutlineItem; used: boolean; p?: Paragraph }>>();
  const near = (item: OutlineItem, page: number) =>
    item.page < 0 || Math.abs(item.page - page) <= 1;
  for (const item of items) {
    const key = headingKey(item.title);
    if (key) index.set(key, [...(index.get(key) ?? []), { item, used: false }]);
  }
  let size = items.length;
  for (const c of contents) {
    const key = headingKey(c.title);
    const marks = index.get(key) ?? [];
    if (!key || marks.some((x) => !x.p && near(x.item, c.page))) continue;
    const item = { title: c.title, level: c.level, page: c.page };
    index.set(key, [...marks, { item, used: false, p: c.p }]);
    size++;
  }
  return {
    size,
    has: (key: string, page: number, p: Paragraph) =>
      (index.get(key) ?? []).find((x) => !x.used && (x.p ? x.p === p : near(x.item, page))),
  };
}

export interface HeadingInput {
  pages: Array<{ blocks: Block[] }>;
  body: TextStyle;
  outline: OutlineItem[];
  /** The confirmed entries of the document's contents lists, outline items beside the bookmarks. */
  contents?: readonly ContentsHead[];
}

export interface HeadingResult {
  /** Look of each level; a level that is not used looks like the one above it. */
  headings: TextStyle[];
  title: TextStyle | null;
}

type Reason = "tag" | "outline" | "size" | "look" | "count";

/**
 * The rule that made each heading or title: the evidence named in the module's comment. For the
 * debug dump and the census of headings; nothing is written from it. Keyed by the paragraph's
 * glyph ids, which a copy of the paragraph (the writer marks a break on one) shares.
 */
const reasons = new WeakMap<object, Reason>();

export const headingReason = (p: Paragraph): Reason | undefined => reasons.get(p.glyphIds);

export function assignHeadings(input: HeadingInput): HeadingResult {
  const { body } = input;
  const list = entries(input.pages);
  const found = new Map<Paragraph, { reason: Reason; level: number; look: string }>();
  const textOf = new Map(list.map((e) => [e.p, paragraphText(e.p)]));
  const text = (p: Paragraph) => textOf.get(p) ?? "";
  const sized = new Set(list.filter((e) => e.p.heading > 0).map((e) => e.p));
  for (const e of list) e.p.heading = 0;

  const add = (p: Paragraph, reason: Reason, level: number) =>
    found.set(p, { reason, level, look: lookOf(p.source?.style ?? body, text(p)) });

  // Tags. A tree where a good part of the text is "headings" was made by guessing.
  let chars = 0;
  let headed = 0;
  const tagged: Entry[] = [];
  for (const e of list) {
    const n = text(e.p).length;
    chars += n;
    if (!e.p.source?.tag?.heading) continue;
    headed += n;
    const t = text(e.p);
    if (n === 0 || n > 300 || !/[\p{L}\p{N}]/u.test(t)) continue;
    if (plain(e.p, body, t) && (n > 100 || /[.,;]$/.test(t))) continue;
    // A sentence, whatever the tag says.
    const words = t.split(" ").length;
    if (words > 4 && /[:;,]$/.test(t)) continue;
    if (words > 3 && /[^.]\.$/.test(t) && (e.p.source?.bold ?? 0) < 0.5) continue;
    // A table or figure title that a producer tags as a heading, in the size of the text.
    if (CAPTION.test(t) && size(e.p) < body.size + 0.6) continue;
    tagged.push(e);
  }
  const trusted = tagged.length > 0 && headed <= 0.3 * chars;
  if (trusted)
    for (const { p } of tagged) {
      const level = p.source?.tag?.heading ?? 1;
      add(p, "tag", level === ANY_LEVEL ? 0 : level);
    }

  // Bookmarks and contents entries, also where one is printed on two lines.
  const index = outlineIndex(input.outline, input.contents ?? []);
  let matched = 0;
  let bookmarked = 0;
  const marked: number[] = [];
  for (const e of list) {
    const { p } = e;
    const page = p.source?.page ?? -1;
    const t = text(p);
    if (t.length > 250 || p.source?.tag?.toc || CAPTION.test(t) || p.source?.style.vert) continue;
    // A bulleted item is no heading, whatever bookmark its words match (irs-p505 p3: the item
    // "• Salaries and wages," took the bookmark of the section on p4).
    if (p.list?.kind === "bullet") continue;
    let hit = index.has(headingKey(t), page, p);
    if (!hit && e.next?.t === "p" && e.next.source && !e.next.list && !found.has(e.next)) {
      const both = `${t} ${text(e.next)}`;
      const near = e.next.before < 0.8 * size(p) && Math.abs(size(p) - size(e.next)) < 0.6;
      hit = both.length < 200 && near ? index.has(headingKey(both), page, p) : undefined;
      if (hit) {
        unlist(p);
        const end = [...p.runs].reverse().find((r) => r.t === "text");
        if (end?.t === "text") p.runs.push({ t: "text", text: " ", style: end.style });
        p.runs.push(...e.next.runs);
        appendIds(p.glyphIds, e.next.glyphIds);
        e.list.splice(e.list.indexOf(e.next), 1);
        textOf.set(p, both);
        textOf.set(e.next, "");
        found.delete(e.next);
        sized.delete(e.next);
        // The line joined is no entry of its own any more, and what stood after it stands after
        // the heading, so the next line is read for a bookmark of its own (arxiv-2612.06406 p21:
        // "D. DETAILS OF THE THREE-DIMENSIONAL" + "MEASUREMENTS", then "D.1. Correlations and
        // Response to Eruptions"). A line that is no entry (a bound caption) has no text here and
        // completes no bookmark, so it is never the one joined.
        const joined = list.findIndex((x) => x.p === e.next);
        e.next = joined >= 0 ? list[joined].next : e.list[e.list.indexOf(p) + 1];
        if (joined >= 0) list.splice(joined, 1);
      }
    }
    if (!hit || (plain(p, body, t) && t.length > 100)) continue;
    hit.used = true;
    matched++;
    if (!hit.p) bookmarked++;
    marked.push(page);
    if (!found.has(p)) add(p, "outline", Math.min(MAX_LEVEL, hit.item.level));
  }
  const guided = matched >= 3 && matched >= 0.4 * index.size;
  if (!guided) for (const f of found.values()) if (f.reason === "outline") f.level = 0;
  // Bookmarks speak for the pages from the first one they mark to the last: outside that span the
  // document is read as one without them. Trusted tags speak for the whole document.
  const spanFrom = Math.min(...marked);
  const spanTo = Math.max(...marked);
  // A printed contents list often names fewer levels than the text has (chapters, not the bold
  // sections inside them), where bookmarks are usually complete. Where only its entries guide, they
  // name the heads they list and set their levels, and the look, the labels that count and the
  // items that head prose still find the heads it leaves out, each one level below the entry
  // before it (`setLevels`); only large type keeps the strict rule, so cover lines (dates,
  // authors, banners) stay text.
  const listOnly = guided && !trusted && bookmarked === 0;
  const inSpan = (p: Paragraph) => {
    const page = p.source?.page ?? -1;
    return guided && page >= spanFrom && page <= spanTo;
  };
  /** Whether the look, the labels and the numbers may make a heading of this paragraph. */
  const unguided = (p: Paragraph) => !trusted && (listOnly || !inSpan(p));

  // Type size. When the tags or the bookmarks name the headings, large text that they leave out
  // must be as large as a heading they name.
  const named = [...found.keys()];
  const largest = Math.max(0, ...named.map(size));
  const hinted = trusted ? named.length > 0 : guided;
  const looks = new Map<string, number>();
  for (const [, f] of found) looks.set(f.look, (looks.get(f.look) ?? 0) + 1);
  const front = list.filter(
    (e) => sized.has(e.p) && (e.p.source?.page ?? 0) <= (list[0]?.p.source?.page ?? 0) + 1,
  );
  const top = Math.max(0, ...front.map((e) => size(e.p)));
  // A contents list cannot speak for what stands before the first heading it names: it never names
  // the document's title. Where only its entries guide (no bookmark matched; bookmarks name what
  // the author meant to be a heading, cover lines included), a line before the first heading named
  // that is about as large as the largest of them is a heading too: at the front pages' top size
  // the title, else of level 1.
  const firstNamed =
    hinted && !trusted && bookmarked === 0 ? list.findIndex((e) => found.has(e.p)) : -1;
  const early = new Set<Paragraph>();
  for (const [i, e] of list.entries()) {
    const { p } = e;
    if (!sized.has(p) || found.has(p) || !largeHeading(p, text(p))) continue;
    const look = lookOf(p.source?.style ?? body, text(p));
    if (hinted) {
      const before = i < firstNamed && size(p) >= largest - 0.3;
      const title = size(p) === top && (top > largest + 0.3 || before) && front.includes(e);
      const own = looks.get(look) ?? 0;
      // A tagged paragraph that is no heading by its tag is none, unless it is set like a
      // heading the tags name: short, bold, in the size of one of them or larger, and over text.
      // Word files whose authors made some headings by hand are tagged that way.
      const byHand =
        trusted &&
        (p.source?.bold ?? 0) > 0.9 &&
        named.length > 0 &&
        size(p) >= Math.min(...named.map(size)) - 0.3 &&
        size(p) >= 1.15 * body.size &&
        text(p).split(" ").length <= 6 &&
        !/[.,;:]$/.test(text(p)) &&
        overText(e, text);
      if (
        !title &&
        !byHand &&
        !before &&
        (own === 0 || (trusted && (p.source?.tag?.block ?? 0) > 0))
      )
        continue;
      if (p.source?.tag?.toc) continue;
      if (before) early.add(p);
    } else if (!leadsText(list, i, sized, text)) continue;
    add(p, "size", 0);
  }
  if (!hinted) dropLight(found, text);

  // Lines of body size: labels that count and the titles under them first.
  const titles = labelsThatCount(list, body, text, found, unguided);
  for (const { p } of titles.labels) add(p, "count", 0);
  for (const [p] of titles.titles) add(p, "count", 0);
  for (const p of itemsThatHead(list, body, text, found, unguided)) add(p, "count", 0);

  const uses = new Map<string, number>();
  for (const e of list) uses.set(text(e.p), (uses.get(text(e.p)) ?? 0) + 1);
  const entryOf = new Map(list.map((e) => [e.p, e]));
  // The lines under the first of a stack in one style, capitals apart, are its continuation, not
  // headings of their own: "of 12 October 2026" under an act's title, "National Oceanic and
  // Atmospheric Administration" under "DEPARTMENT OF COMMERCE". The line before must itself be a
  // line of a stack (short, apart, no stop at its end, no list item): a paragraph of text in the
  // same style, however short, ends a section and the line under it may head the next. A
  // numbered line opens a section, and the line under it is the first of its own. A stacked line
  // that could head nothing itself (`stackLine`: it starts in lower case, ends in a comma, holds
  // an address) carries the stack on to the line under it.
  const stackedOf = new Map<Entry, boolean>();
  let stackedAt = -1;
  const linked = (e: Entry): Entry | null => {
    const prev = e.prev;
    if (prev?.t !== "p" || !prev.source || found.has(prev) || !e.p.source) return null;
    if (numberDepth(text(e.p)) > 0 || numberDepth(text(prev)) > 0) return null;
    if (styleKey(prev.source.style) !== styleKey(e.p.source.style)) return null;
    return entryOf.get(prev) ?? null;
  };
  const stacked = (e: Entry): boolean => {
    // What is found decides where a stack ends: read again once more is found.
    if (found.size !== stackedAt) {
      stackedOf.clear();
      stackedAt = found.size;
    }
    // Up the stack while the line before only carries it on: every line passed has the answer of
    // the line where the walk stops.
    const chain: Entry[] = [];
    let answer = false;
    for (let at: Entry | null = e; at; ) {
      const known = stackedOf.get(at);
      if (known !== undefined) {
        answer = known;
        break;
      }
      chain.push(at);
      const before = linked(at);
      if (!before) break;
      // Both lines are of one size, so the line before is measured against its own: a stack in a
      // size above the body's is a stack too.
      const own = { ...body, size: before.p.source?.style.size ?? body.size };
      if (candidate(before, own, text(before.p))) {
        answer = true;
        break;
      }
      at = stackLine(before, own, text(before.p)) ? before : null;
    }
    for (const at of chain) stackedOf.set(at, answer);
    return answer;
  };
  // A line that comes back again and again ("Note", "Discussion") is a label.
  const kinds = new Map<Paragraph, "bold" | "italic">();
  for (const e of list) {
    if (found.has(e.p) || (uses.get(text(e.p)) ?? 0) >= 4 || stacked(e)) continue;
    const kind = standsOut(e, body);
    if (kind) kinds.set(e.p, kind);
  }
  const candidates = list.filter((e) => kinds.has(e.p));
  if (hinted)
    // Only what looks exactly like the headings named, such as an unnumbered "References".
    for (const { p } of candidates) {
      if (trusted && p.source?.tag && p.source.tag.block > 0) continue;
      if ((looks.get(lookOf(p.source?.style ?? body, text(p))) ?? 0) >= 2) add(p, "look", 0);
    }
  const at = new Map(list.map((e, i) => [e.p, i]));
  {
    const groups = new Map<string, Entry[]>();
    for (const e of candidates.filter((x) => !found.has(x.p) && unguided(x.p))) {
      const look = lookOf(e.p.source?.style ?? body, text(e.p));
      groups.set(look, [...(groups.get(look) ?? []), e]);
    }
    const bold = list.reduce((n, e) => n + (e.p.source?.bold ?? 0) * (e.p.source?.chars ?? 0), 0);
    const prose = list.filter((e) => !found.has(e.p) && text(e.p).length >= 80).length;
    // Groups of italic lines without a number last: they need a heading before them.
    const order = [...groups].sort(
      ([, a], [, b]) =>
        Number(a.some((e) => kinds.get(e.p) === "italic")) -
        Number(b.some((e) => kinds.get(e.p) === "italic")),
    );
    for (const [look, all0] of order) {
      let group = all0;
      const own = group.reduce((n, e) => n + text(e.p).length, 0);
      // Bold used all over a document is emphasis, and so is more bold lines than paragraphs.
      if (bold > 0.3 * chars || own > 0.2 * chars || group.length > 1.1 * Math.max(1, prose))
        continue;
      const all = list.filter(
        (e) => e.p.source && lookOf(e.p.source.style, text(e.p)) === look,
      ).length;
      // Titles under labels that count stand alone too.
      const titled = list.filter(
        (e) =>
          found.get(e.p)?.reason === "count" &&
          lookOf(e.p.source?.style ?? body, text(e.p)) === look,
      ).length;
      // Italic alone on a line is also a name, a note or an epigraph: italic lines without a
      // number are headings when three or more of them, with nearly all of the paragraphs wholly
      // in their look standing alone, stand over text after a heading the document has already.
      const loose = group.filter((e) => kinds.get(e.p) === "italic");
      if (loose.length > 0) {
        const first = Math.min(...loose.map((e) => at.get(e.p) ?? 0));
        const before = [...found.keys()].some((q) => (at.get(q) ?? list.length) < first);
        const wholly = list.filter(
          (e) =>
            e.p.source && e.p.source.italic > 0.95 && lookOf(e.p.source.style, text(e.p)) === look,
        ).length;
        const kept =
          loose.length >= ITALIC_MIN && group.length + titled >= ITALIC_SHARE * wholly && before;
        if (!kept) group = group.filter((e) => kinds.get(e.p) !== "italic");
        if (group.length === 0) continue;
      }
      const numbered = group.filter((e) => numberDepth(text(e.p)) > 0).length;
      const others = [...found.values()].some((f) => f.reason !== "look");
      if (group.length === 1 && numbered === 0 && !others) continue;
      // Most lines of this look must stand alone: otherwise it is a style of the text.
      if (all > 0 && group.length + titled < 0.5 * all) continue;
      for (const { p } of group) add(p, "look", 0);
    }
  }
  for (const p of centredStyles(list, body, text, found, unguided, stacked, uses))
    add(p, "look", 0);
  // A heading without a letter ("2026/2250" over an act) is one only when its look comes back
  // as a heading: alone in its size, it is a number of the masthead.
  for (const [p, f] of found) {
    if (f.reason !== "size" && f.reason !== "look") continue;
    if (/\p{L}/u.test(text(p))) continue;
    const again = [...found].some(([q, g]) => q !== p && g.look === f.look);
    if (!again) found.delete(p);
  }

  // Where only a contents list guides, a head it leaves out stands under the entry before it:
  // the level of that entry, for each paragraph after the first entry.
  const entryLevel = new Map<Paragraph, number>();
  if (listOnly) {
    let last = 0;
    for (const { p } of list) {
      const f = found.get(p);
      if (f?.reason === "outline") last = f.level;
      else if (last > 0) entryLevel.set(p, last);
    }
  }
  const below = (p: Paragraph) => (entryLevel.get(p) ?? 0) + 1;
  setLevels(found, list, text, hinted, early, below);
  nestSeries(titles.series, found, list, below);
  // A title under a label is one level below it.
  for (const [p, label] of titles.titles) {
    const f = found.get(p);
    const l = found.get(label)?.level ?? 1;
    if (f && l !== TITLE_LEVEL) f.level = Math.min(MAX_LEVEL, Math.max(1, l) + 1);
  }
  if (hinted) joinTitle(found, list);

  const byLevel = new Map<number, Paragraph[]>();
  for (const e of list) {
    const f = found.get(e.p);
    if (!f) continue;
    unlist(e.p);
    reasons.set(e.p.glyphIds, f.reason);
    if (f.level === TITLE_LEVEL) e.p.title = true;
    else e.p.heading = Math.max(1, Math.min(MAX_LEVEL, f.level));
    byLevel.set(f.level, [...(byLevel.get(f.level) ?? []), e.p]);
  }
  const styleOf = (paras: Paragraph[] | undefined): TextStyle | null => {
    const counts = new Map<string, { n: number; s: TextStyle }>();
    for (const p of paras ?? []) {
      if (!p.source) continue;
      const s = p.source.style;
      const key = lookOf(s, "");
      const c = counts.get(key) ?? { n: 0, s };
      c.n++;
      counts.set(key, c);
    }
    let best: { n: number; s: TextStyle } | null = null;
    for (const c of counts.values()) if (!best || c.n > best.n) best = c;
    return best
      ? { ...best.s, shade: "", underline: false, strike: false, vert: "", link: "" }
      : null;
  };
  const headings: TextStyle[] = [];
  const deepest = Math.max(0, ...[...byLevel.keys()].filter((l) => l < TITLE_LEVEL));
  let last: TextStyle | null = null;
  for (let l = 1; l <= deepest; l++) {
    last = styleOf(byLevel.get(l)) ?? last;
    headings.push(last ?? { ...body, bold: true });
  }
  return { headings, title: styleOf(byLevel.get(TITLE_LEVEL)) };
}

/** Text follows: a paragraph of some length, a list or a table. */
function overText(e: Entry, text: (p: Paragraph) => string): boolean {
  const next = e.next;
  if (next?.t === "table") return true;
  return next?.t === "p" && !next.heading && (next.list !== null || text(next).length >= 60);
}

/** Large type that can be a heading at all. */
function largeHeading(p: Paragraph, t: string): boolean {
  const letters = t.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  if (letters < 2 || letters < 0.5 * t.replace(/\s/g, "").length || CAPTION.test(t)) return false;
  if (/https?:|www\.|doi\.org|@\S+\.\S/i.test(t)) return false;
  // A passage in large type: a pull quote, a notice, a lead.
  if (t.length > 80 && /[.;,]$/.test(t)) return false;
  if (/[^.]\.$/.test(t) && t.split(" ").length > 4 && (p.source?.bold ?? 0) < 0.5) return false;
  return !tocLine(p, t);
}

/** "3 Results 10", or a line with a tab in front of its page number. */
function tocLine(p: Paragraph, t: string): boolean {
  if (/\.{4}|(?:\. ){4}/.test(t)) return true;
  return /\s\d{1,4}$/.test(t) && (numberDepth(t) > 0 || p.tabs.length > 0);
}

/**
 * A heading has something under it. On a page without text (a cover, a divider) only the largest
 * line is one: the others are names and dates.
 */
function leadsText(
  list: Entry[],
  index: number,
  sized: Set<Paragraph>,
  text: (p: Paragraph) => string,
): boolean {
  const { p } = list[index];
  const page = p.source?.page;
  let largest = true;
  for (let i = index - 1; i >= 0 && list[i].p.source?.page === page; i--)
    if (size(list[i].p) > size(p) + 0.3) largest = false;
  if (list[index].next?.t === "table") return true;
  for (let i = index + 1; i < list.length && list[i].p.source?.page === page; i++) {
    const q = list[i].p;
    if (!sized.has(q) && (q.list !== null || text(q).length >= 40)) return true;
    if (list[i].next?.t === "table") return true;
    if (size(q) > size(p) + 0.3) largest = false;
  }
  return largest;
}

/** Where headings of a size are bold, a light line of that size is something else. */
function dropLight(
  found: Map<Paragraph, { reason: Reason; level: number; look: string }>,
  text: (p: Paragraph) => string,
): void {
  const bySize = new Map<number, Paragraph[]>();
  for (const [p, f] of found)
    if (f.reason === "size") bySize.set(size(p), [...(bySize.get(size(p)) ?? []), p]);
  for (const group of bySize.values()) {
    const heavy = group.filter((p) => (p.source?.bold ?? 0) > 0.9).length;
    if (heavy < 3 || heavy < 0.6 * group.length) continue;
    for (const p of group)
      if ((p.source?.bold ?? 0) < 0.5 && numberDepth(text(p)) === 0) found.delete(p);
  }
}

/** A title on several lines is one paragraph; a second one (an inner title page) is none. */
function joinTitle(
  found: Map<Paragraph, { reason: Reason; level: number; look: string }>,
  list: Entry[],
): void {
  let first: Entry | null = null;
  let last: Entry | null = null;
  for (const e of list) {
    const f = found.get(e.p);
    if (f?.level !== TITLE_LEVEL || f.reason !== "size") continue;
    if (!first || !last) {
      first = e;
      last = e;
    } else if (last.next === e.p && e.p.before < 0.8 * size(e.p)) {
      if (e.p.runs[0]) first.p.runs.push({ t: "br" }, ...e.p.runs);
      appendIds(first.p.glyphIds, e.p.glyphIds);
      first.list.splice(first.list.indexOf(e.p), 1);
      found.delete(e.p);
      last = e;
    } else found.delete(e.p);
  }
}

/** Levels for the headings that came without one. */
function setLevels(
  found: Map<Paragraph, { reason: Reason; level: number; look: string }>,
  list: Entry[],
  text: (p: Paragraph) => string,
  hinted: boolean,
  /** Large lines before the first heading the guidance names: the title or of level 1. */
  early: ReadonlySet<Paragraph>,
  /**
   * The level from which a heading found by its look or its count is ranked: 1, or one below the
   * contents entry before it where a contents list guides alone.
   */
  below: (p: Paragraph) => number,
): void {
  const open = list.filter((e) => found.get(e.p)?.level === 0).map((e) => e.p);
  const known = list.filter((e) => (found.get(e.p)?.level ?? 0) > 0).map((e) => e.p);
  if (hinted && known.length > 0) {
    const sizes = new Map<number, number[]>();
    for (const p of known) {
      const l = found.get(p)?.level ?? 1;
      sizes.set(l, [...(sizes.get(l) ?? []), size(p)]);
    }
    const levels = [...sizes.entries()]
      .map(([level, s]) => ({ level, size: [...s].sort((a, b) => a - b)[s.length >> 1] }))
      .filter((l) => l.level < TITLE_LEVEL)
      .sort((a, b) => a.level - b.level);
    const largest = Math.max(...known.map(size));
    const first = list[0]?.p.source?.page ?? 0;
    const names = new Map<string, number>();
    for (const p of known) names.set(found.get(p)?.look ?? "", found.get(p)?.level ?? 1);
    const front = open.filter(
      (p) => found.get(p)?.reason === "size" && (p.source?.page ?? 0) <= first + 1,
    );
    const top = Math.max(0, ...front.map(size));
    // Heads the list leaves out, ranked among themselves as in a document without guidance, a
    // look that differs from another only by a fraction of a point (a scan's 13 and 13.5 pt) as
    // one. A line larger than the heads of the first level stands under none of them.
    const under: Paragraph[] = [];
    const larger = (p: Paragraph) => levels.length > 0 && size(p) > levels[0].size + 0.6;
    for (const p of open) {
      const f = found.get(p);
      if (!f) continue;
      const same = names.get(f.look);
      if (early.has(p)) f.level = front.includes(p) && size(p) === top ? TITLE_LEVEL : 1;
      else if (same !== undefined) f.level = same;
      else if ((f.reason === "look" || f.reason === "count") && below(p) > 1 && !larger(p))
        under.push(p);
      else if (front.includes(p) && size(p) === top && size(p) > largest + 0.3)
        f.level = TITLE_LEVEL;
      else if (larger(p))
        // Larger than the headings named: one level above them.
        f.level = Math.max(1, levels[0].level - 1);
      else {
        const fit = levels.find((l) => l.size <= size(p) + 0.3);
        f.level = fit
          ? fit.level
          : Math.min(MAX_LEVEL, (levels[levels.length - 1]?.level ?? 0) + 1);
      }
    }
    rankByLook(under, found, text, nearLooks(under, text));
    for (const p of under) {
      const f = found.get(p);
      if (f) f.level = Math.min(MAX_LEVEL, below(p) - 1 + f.level);
    }
    return;
  }
  rankByLook(open, found, text);
}

/**
 * Levels from 1 for `open` by their look alone: by size, at one size in the order the looks
 * appear, and a deeper number is a lower level.
 */
function rankByLook(
  open: Paragraph[],
  found: Map<Paragraph, { reason: Reason; level: number; look: string }>,
  text: (p: Paragraph) => string,
  /** The look each paragraph is ranked by, where not its own. */
  looks?: ReadonlyMap<Paragraph, string>,
): void {
  if (open.length === 0) return;
  const styles: Array<{ key: string; size: number; at: number; depth: number }> = [];
  const keyOf = (p: Paragraph) => {
    const f = found.get(p);
    const byLook = f?.reason === "look" || f?.reason === "count";
    const depth = f?.reason === "look" ? numberDepth(text(p)) : 0;
    const look = looks?.get(p) ?? f?.look;
    return { key: byLook ? `${look}#${depth}` : `size${size(p)}`, depth };
  };
  for (const [at, p] of open.entries()) {
    const { key, depth } = keyOf(p);
    if (!styles.some((s) => s.key === key)) styles.push({ key, size: size(p), at, depth });
  }
  styles.sort((a, b) => {
    const step = b.size - a.size;
    if (Math.abs(step) > 0.6) return step;
    if (a.depth && b.depth && a.depth !== b.depth) return a.depth - b.depth;
    const big = Number(b.key.startsWith("size")) - Number(a.key.startsWith("size"));
    return big || a.at - b.at;
  });
  let level = 0;
  let prev: (typeof styles)[number] | undefined;
  const rank = new Map<string, number>();
  for (const s of styles) {
    const both = prev?.key.startsWith("size") && s.key.startsWith("size");
    if (!prev || !both || prev.size - s.size > 0.6) level++;
    rank.set(s.key, Math.min(MAX_LEVEL, level));
    prev = s;
  }
  for (const p of open) {
    const f = found.get(p);
    if (f) f.level = rank.get(keyOf(p).key) ?? 1;
  }
  // "2.1" is one level below "2", whatever the type says.
  const depths = new Map<number, number[]>();
  for (const p of open) {
    const t = text(p);
    const depth = /^\d/.test(t) ? numberDepth(t) : 0;
    if (depth) depths.set(depth, [...(depths.get(depth) ?? []), found.get(p)?.level ?? 1]);
  }
  const shallow = Math.min(...depths.keys());
  if (depths.size < 2) return;
  const own = [...(depths.get(shallow) ?? [1])].sort((a, b) => a - b);
  const start = own[own.length >> 1];
  for (const p of open) {
    const f = found.get(p);
    const t = text(p);
    const depth = /^\d/.test(t) ? numberDepth(t) : 0;
    if (f && depth) f.level = Math.min(MAX_LEVEL, start + depth - shallow);
  }
}

/** Sizes of one look this close, points, are one size (`nearLooks`). */
const NEAR_SIZE = 0.6;

/**
 * The look of each of `ps`, the size taken from the first of them in the same look otherwise
 * whose size is within NEAR_SIZE of its own.
 */
function nearLooks(ps: Paragraph[], text: (p: Paragraph) => string): Map<Paragraph, string> {
  const firsts: TextStyle[] = [];
  const out = new Map<Paragraph, string>();
  for (const p of ps) {
    const s = p.source?.style;
    if (!s) continue;
    const near = firsts.find(
      (q) =>
        styleKey({ ...q, size: s.size }) === styleKey(s) && Math.abs(q.size - s.size) <= NEAR_SIZE,
    );
    if (!near) firsts.push(s);
    out.set(p, lookOf(near ?? s, text(p)));
  }
  return out;
}

/* ------------------------------------------------------------------ labels that count */

/**
 * "Article 12", "CHAPTER IV", "SECTION 2", "Член 3", "‘Article 1": up to three words and a number
 * (arabic of up to three digits, roman, or one capital), the whole of the line.
 */
const LABEL_RE =
  /^(['‘’"“„«]?)((?:\p{L}[\p{L}'’.-]*\s+){1,3})\(?(\d{1,3}|[IVXLC]{1,7}|[ivxlc]{1,7}|\p{Lu})\)?\.?$/u;
/** "IV. Results", "2 Methods", "Article 3. Scope": a number, or a label, and a title on its line. */
const TITLED_RE =
  /^(['‘’"“„«]?)((?:\p{L}[\p{L}'’.-]*\s+){0,3})\(?(\d{1,3}|[IVXLC]{1,7}|[ivxlc]{1,7}|\p{Lu})[.)]?\s+([\p{Lu}\p{Lt}].*)$/u;

/** A series has at least this many members, or LABEL_MIN_CENTRED when they are all centred… */
const LABEL_MIN = 3;
const LABEL_MIN_CENTRED = 2;
/** …and holds this share of the document's lines of its word, kind and look. */
const LABEL_SHARE = 0.8;
/** One step of two in the count is allowed for every this many members (one lost to a table). */
const LABEL_SKIP_PER = 10;
/** A title stands at most this many sizes under its label… */
const TITLE_GAP = 1.2;
/** …and no further from it than from what follows, give or take this many sizes. */
const TITLE_SLACK = 0.15;
/** Titles of one look stand under at least this share of a series' members. */
const TITLE_SHARE = 0.6;
/** A line without lower-case letters (small capitals) may be this much smaller or larger. */
const CAPS_SIZE = [0.75, 1.15];

/** Labels that count, in their order, and the number each holds in the reading that counts. */
interface Series {
  members: Entry[];
  values: number[];
}

interface Label {
  e: Entry;
  key: string;
  /** Its number read as arabic, roman or letter (undefined when it cannot be that). */
  values: { arabic?: number; roman?: number; letter?: number };
}

function labelOf(e: Entry, text: string, body: TextStyle): Label | null {
  const m = text.match(LABEL_RE) ?? text.match(TITLED_RE);
  if (!m) return null;
  const [, quote, words, num] = m;
  const titled = m.length > 4 && m[4] !== undefined;
  // A title on the line needs a stop or brackets after a bare number ("2 Methods" is a sentence's
  // start as often as a heading's).
  const word = words.trim().toLowerCase().replace(/\.$/, "");
  if (titled && !word && !/^\(?[^\s]+[.)]/.test(text.slice(quote.length))) return null;
  const arabic = /^\d+$/.test(num) ? Number(num) : undefined;
  const roman = arabic === undefined ? (romanValue(num) ?? undefined) : undefined;
  const letter = arabic === undefined && /^\p{Lu}$/u.test(num) ? num.charCodeAt(0) - 64 : undefined;
  const kind = arabic !== undefined ? "arabic" : /^[a-z]/.test(num) ? "lower" : "alpha";
  const look = lookOf(e.p.source?.style ?? body, titled ? num : text);
  return {
    e,
    key: [quote, word, kind, titled ? "titled" : "", look].join("|"),
    values: { arabic, roman, letter },
  };
}

/** The members that count from 1 (or start again at 1), each by one, a few by two. */
function counting(values: Array<number | undefined>): boolean[] {
  let skips = Math.floor(values.length / LABEL_SKIP_PER);
  let last = 0;
  return values.map((v) => {
    if (v === undefined) return false;
    if (v === 1 || v === last + 1) {
      last = v;
      return true;
    }
    if (v === last + 2 && skips > 0 && last > 0) {
      skips--;
      last = v;
      return true;
    }
    return false;
  });
}

/**
 * A short line that stands apart over text: what a heading in the body's size must be before its
 * series or its look says that it is one.
 */
function candidate(
  e: Entry,
  body: TextStyle,
  text: string,
  label = false,
  /** A numbered list item may be one (`itemsThatHead`). */
  item = false,
): boolean {
  const { p } = e;
  const src = p.source;
  if (!src || p.tabs.length > 0 || p.rtl || src.tag?.toc) return false;
  if (p.list && !(item && p.list.kind === "number")) return false;
  if (text.length > 110 || text.split(" ").length > 15 || !fewRows(e, text, body)) return false;
  if (!/\p{L}{2}/u.test(text) || CAPTION.test(text)) return false;
  if (!/^[^\p{L}\p{N}]*[\p{Lu}\p{Lt}\p{Lo}\p{N}]/u.test(text)) return false;
  if (!label && /[.,;:…\-–—]$/.test(text)) return false;
  if (/[@]|https?:|www\./.test(text) || tocLine(p, text)) return false;
  const s = src.style;
  if (/\p{Ll}/u.test(text)) {
    if (s.size < body.size - 0.6 || s.size > body.size * CAPS_SIZE[1]) return false;
  } else if (s.size < body.size * CAPS_SIZE[0] || s.size > body.size * CAPS_SIZE[1]) return false;
  const apart = e.prev === undefined || e.prev.t !== "p" || p.before >= 0.25 * s.size;
  if (!apart) return false;
  return e.next !== undefined && (e.next.t === "p" || e.next.t === "table");
}

/**
 * A short line set apart that heads nothing itself but may stand inside a stack of lines of one
 * style: it starts in lower case (`of 12 October 2026`), ends in a comma, holds an address. A
 * sentence (a stop at its end) ends the stack.
 */
function stackLine(e: Entry, body: TextStyle, text: string): boolean {
  const { p } = e;
  const src = p.source;
  if (!src || p.list || p.tabs.length > 0 || p.rtl || src.tag?.toc) return false;
  if (text.length > 110 || text.split(" ").length > 15 || !fewRows(e, text, body)) return false;
  if (!/\p{L}{2}/u.test(text) || /[.!?;:…]$/.test(text)) return false;
  const apart = e.prev === undefined || e.prev.t !== "p" || p.before >= 0.25 * src.style.size;
  return apart && e.next?.t === "p";
}

/** Italic lines without a number: at least this many of one look… */
const ITALIC_MIN = 3;
/** …and this share of the document's lines in that look. */
const ITALIC_SHARE = 0.8;
/** Centred lines of one style: at least this many, on two pages or more… */
const CENTRED_MIN = 3;
/** …in a document where under this share of the paragraphs left are centred. */
const CENTRED_SHARE = 0.2;

/**
 * Centred lines of one style, capitals apart, that differ from the body's look need no bold:
 * three of them or more, titles under labels that count included, on two pages or more, and at
 * least half of the centred lines in that style. A document centred all over (a poem, a form, a
 * title page) has none.
 */
function centredStyles(
  list: Entry[],
  body: TextStyle,
  text: (p: Paragraph) => string,
  found: Map<Paragraph, { reason: Reason }>,
  unguided: (p: Paragraph) => boolean,
  stacked: (e: Entry) => boolean,
  uses: Map<string, number>,
): Paragraph[] {
  const free = list.filter((e) => !found.has(e.p));
  const centred = free.filter((e) => e.p.align === "center").length;
  if (centred >= CENTRED_SHARE * free.length) return [];
  const groups = new Map<string, Entry[]>();
  for (const e of free) {
    const src = e.p.source;
    if (!src || e.p.align !== "center" || !unguided(e.p) || stacked(e)) continue;
    const t = text(e.p);
    if ((uses.get(t) ?? 0) >= 4 || !candidate(e, body, t)) continue;
    const s = src.style;
    const differs =
      src.bold > 0.95 !== body.bold ||
      src.italic > 0.95 !== body.italic ||
      !/\p{Ll}/u.test(t) ||
      Math.abs(s.size - body.size) >= 0.6;
    if (!differs) continue;
    const key = styleKey(s);
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const out: Paragraph[] = [];
  for (const [key, group] of groups) {
    const titled = list.filter(
      (e) =>
        e.p.align === "center" &&
        found.get(e.p)?.reason === "count" &&
        styleKey(e.p.source?.style ?? body) === key,
    );
    const members = [...group, ...titled];
    const pages = new Set(members.map((e) => e.p.source?.page));
    if (members.length < CENTRED_MIN || pages.size < 2) continue;
    const all = list.filter(
      (e) => e.p.align === "center" && e.p.source && styleKey(e.p.source.style) === key,
    ).length;
    if (members.length < 0.5 * all) continue;
    out.push(...group.map((e) => e.p));
  }
  return out;
}

/** Numbered items that head prose: at least this share of the items of their series… */
const SERIES_HEAD_SHARE = 0.8;
/** …and the paragraph under each is this far left of the item's text at least, points. */
const HEAD_OUTDENT_PT = 1;

/**
 * Numbered list items that head the prose under them ("1. Impacts on Aliens, Families,
 * Businesses, and Communities" over pages of text, then "2. Impacts on Specific Populations"):
 * an item that stands apart as a heading in the body's size would, with a paragraph of text under
 * it that is no list item and starts left of the item's text. Items of one pattern and level are
 * a series; it heads prose when two or more of its items do, they are most of its items and their
 * numbers count (starting again at 1 under each section). Then every item that is short and
 * stands apart in a run of the count that holds such a head is a heading, with prose under it or
 * not. A true list fails: its items follow one another.
 */
function itemsThatHead(
  list: Entry[],
  body: TextStyle,
  text: (p: Paragraph) => string,
  found: Map<Paragraph, unknown>,
  unguided: (p: Paragraph) => boolean,
): Paragraph[] {
  const series = new Map<string, Entry[]>();
  for (const e of list) {
    const l = e.p.list;
    if (l?.kind !== "number" || found.has(e.p) || !unguided(e.p)) continue;
    const key = [l.pattern, l.format, l.level].join("|");
    series.set(key, [...(series.get(key) ?? []), e]);
  }
  const out: Paragraph[] = [];
  for (const items of series.values()) {
    const short = new Set(items.filter((e) => candidate(e, body, text(e.p), false, true)));
    const heads = new Set(
      items.filter((e) => {
        if (!short.has(e)) return false;
        const next = e.next;
        if (next?.t !== "p" || next.list || !next.source || found.has(next)) return false;
        if (text(next).length < 60) return false;
        return next.indent < e.p.indent - HEAD_OUTDENT_PT;
      }),
    );
    if (heads.size < 2 || heads.size < SERIES_HEAD_SHARE * items.length) continue;
    // The numbers are read through every item of the series, so that one without prose under it
    // ("3." directly over "4.") keeps the count of the heads around it.
    const counts = counting(items.map((e) => e.p.list?.value));
    const counted = items.filter((e, i) => counts[i] && heads.has(e)).length;
    if (counted < SERIES_HEAD_SHARE * heads.size) continue;
    // The count runs from each 1 on: a run that holds a head is a run of headings, and an item
    // without prose under it is one only inside such a run. A run with no head is a list of its
    // own elsewhere in the document ("1. Collect the data", "2. Publish"), whose numbers count
    // too.
    const run: number[] = [];
    let n = -1;
    for (const [i, e] of items.entries()) {
      if (counts[i] && (e.p.list?.value === 1 || n < 0)) n++;
      run.push(n);
    }
    const headed = new Set<number>();
    for (const [i, e] of items.entries()) if (counts[i] && heads.has(e)) headed.add(run[i]);
    // Every item of such a run is then a heading, but one that cannot be one (long, or ending in
    // a stop) stays an item, and so does one whose number is out of the count.
    out.push(
      ...items
        .filter((e, i) => short.has(e) && (heads.has(e) || (counts[i] && headed.has(run[i]))))
        .map((e) => e.p),
    );
  }
  return out;
}

/**
 * Labels whose numbers count through the document ("Article 1" … "Article 113", "CHAPTER I"
 * … "CHAPTER XIII"), and the title line under each, among the paragraphs `unguided` lets
 * the look decide.
 */
function labelsThatCount(
  list: Entry[],
  body: TextStyle,
  text: (p: Paragraph) => string,
  found: Map<Paragraph, unknown>,
  unguided: (p: Paragraph) => boolean,
): { labels: Entry[]; titles: Map<Paragraph, Paragraph>; series: Series[] } {
  const all = new Map<string, Label[]>();
  for (const e of list) {
    if (e.p.list) continue;
    const l = labelOf(e, text(e.p), body);
    if (l) all.set(l.key, [...(all.get(l.key) ?? []), l]);
  }
  const labels: Entry[] = [];
  const series: Series[] = [];
  for (const group of all.values()) {
    const members = group.filter(
      (l) => !found.has(l.e.p) && unguided(l.e.p) && candidate(l.e, body, text(l.e.p), true),
    );
    if (members.length < LABEL_MIN_CENTRED) continue;
    const readings = (["arabic", "roman", "letter"] as const).map((k) =>
      counting(members.map((l) => l.values[k])),
    );
    const k = readings.reduce(
      (a, b, i) => (b.filter(Boolean).length > readings[a].filter(Boolean).length ? i : a),
      0,
    );
    const best = readings[k];
    const reading = (["arabic", "roman", "letter"] as const)[k];
    const kept = members.filter((_, i) => best[i]).map((l) => l.e);
    const values = members.filter((_, i) => best[i]).map((l) => l.values[reading] ?? 0);
    // Centred, or set where a centred member of the series is (a page whose lines do not show
    // the edge they are centred on).
    const middles = kept.filter((e) => e.p.align === "center").map((e) => e.p.source?.x0 ?? 0);
    const centred =
      middles.length > 0 &&
      kept.every(
        (e) =>
          e.p.align === "center" ||
          middles.some((x) => Math.abs((e.p.source?.x0 ?? 0) - x) < 0.5 * body.size),
      );
    if (kept.length < (centred ? LABEL_MIN_CENTRED : LABEL_MIN)) continue;
    if (kept.length < LABEL_SHARE * group.length) continue;
    labels.push(...kept);
    series.push({ members: kept, values });
  }

  // The title under each label: the next line, in the label's alignment, bold or in capitals,
  // close under it; accepted when titles of one look stand under most of the series.
  const titles = new Map<Paragraph, Paragraph>();
  const taken = new Set(labels.map((e) => e.p));
  const at = new Map(list.map((e, i) => [e.p, i]));
  for (const { members: kept } of series) {
    const byLook = new Map<string, Array<[Paragraph, Paragraph]>>();
    for (const e of kept) {
      const i = at.get(e.p) ?? -1;
      const t = list[i + 1];
      if (!t || e.next !== t.p || taken.has(t.p) || found.has(t.p)) continue;
      const tt = text(t.p);
      const s = t.p.source;
      if (!s || !candidate(t, body, tt) || t.p.align !== e.p.align) continue;
      if (s.bold < 0.95 && /\p{Ll}/u.test(tt)) continue;
      const size = s.style.size;
      if (t.p.before >= TITLE_GAP * size) continue;
      const after = t.next?.t === "p" ? t.next.before : Number.POSITIVE_INFINITY;
      if (t.p.before > after + TITLE_SLACK * size) continue;
      const look = lookOf(s.style, tt);
      byLook.set(look, [...(byLook.get(look) ?? []), [t.p, e.p]]);
    }
    const most = [...byLook.values()].reduce<Array<[Paragraph, Paragraph]>>(
      (a, b) => (b.length > a.length ? b : a),
      [],
    );
    if (most.length >= TITLE_SHARE * kept.length)
      for (const [t, label] of most) {
        titles.set(t, label);
        taken.add(t);
      }
  }
  return { labels, titles, series };
}

/**
 * Levels of the series of labels: a series one level below the series it starts again inside
 * (SECTION 1 again under each CHAPTER), the others one level below a series they stand among and
 * at the level of one they follow, the first one level below the headings of other kinds before
 * the first label ("REGULATION (EU) 2024/1689" over CHAPTER I).
 */
function nestSeries(
  series: Series[],
  found: Map<Paragraph, { reason: Reason; level: number }>,
  list: Entry[],
  /** The level from which a series is ranked (`setLevels`). */
  below: (p: Paragraph) => number,
): void {
  if (series.length === 0) return;
  const at = new Map(list.map((e, i) => [e.p, i]));
  const pos = (e: Entry) => at.get(e.p) ?? 0;
  const start = (s: Series) => pos(s.members[0]);
  const members = new Set(series.flatMap((s) => s.members.map((e) => e.p)));
  // A series is inside another when it starts again at 1, a member of the other stands before
  // each of its runs, the first included, and none inside a run.
  const inside = (a: Series, b: Series) => {
    const starts = a.members.map((_, i) => i === 0 || a.values[i] === 1);
    if (starts.filter(Boolean).length < 2) return false;
    return a.members.every((m, i) => {
      const from = i === 0 ? -1 : pos(a.members[i - 1]);
      const between = b.members.some((x) => pos(x) > from && pos(x) < pos(m));
      return between === starts[i];
    });
  };
  const parent = new Map<Series, Series>();
  for (const a of series) {
    const outer = series
      .filter((b) => b !== a && inside(a, b))
      .sort((x, y) => start(y) - start(x))[0];
    if (outer) parent.set(a, outer);
  }
  const first = Math.min(...series.map(start));
  const above = [...found]
    .filter(([p, f]) => !members.has(p) && f.level !== TITLE_LEVEL && (at.get(p) ?? 0) < first)
    .map(([, f]) => f.level);
  const base = above.length > 0 ? Math.min(...above) + 1 : 1;
  // A series that stands inside none is one level below such a series whose members it stands
  // between (Article among the CHAPTERs), and at the level of one it follows (ANNEX after the
  // last TITLE); one inside another is one level below it, beside the other series inside the
  // same one. The parent of a series starts before it, so the chain ends.
  const level = new Map<Series, number>();
  const end = (s: Series) => pos(s.members[s.members.length - 1]);
  const roots = series.filter((x) => !parent.has(x)).sort((x, y) => start(x) - start(y));
  for (const [i, s] of roots.entries()) {
    const among = roots.slice(0, i).filter((r) => start(s) < end(r));
    const floor = Math.max(base, below(s.members[0].p));
    level.set(s, Math.max(floor, ...among.map((r) => (level.get(r) ?? floor) + 1)));
  }
  const levelOf = (s: Series): number => {
    const known = level.get(s);
    if (known !== undefined) return known;
    const up = parent.get(s);
    const l = up ? levelOf(up) + 1 : base;
    level.set(s, l);
    return l;
  };
  for (const s of series)
    for (const e of s.members) {
      const f = found.get(e.p);
      if (f) f.level = Math.min(MAX_LEVEL, levelOf(s));
    }
}
