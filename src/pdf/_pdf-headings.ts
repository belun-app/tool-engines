/**
 * Decides which paragraphs are headings and of which level.
 *
 * Evidence, strongest first: the structure tags, the bookmarks, the type size, and last bold
 * lines of body size that stand alone above text. The last kind is judged by the whole document:
 * a false heading is worse than a missed one, so it needs a line set apart from the text, a
 * style that comes back or a number that counts, and prose below it.
 */

import type { Block, Paragraph } from "./_pdf-blocks.js";
import type { TextStyle } from "./_pdf-page.js";
import { ANY_LEVEL, type OutlineItem, TITLE_LEVEL, headingKey } from "./_pdf-tags.js";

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
}

/** Paragraphs of the text, column by column, with their neighbours. */
function entries(pages: Array<{ blocks: Block[] }>): Entry[] {
  const out: Entry[] = [];
  const walk = (list: Block[]) => {
    const seen = list.filter((b) => !(b.t === "image" && b.float));
    for (const [i, b] of seen.entries()) {
      if (b.t === "columns") for (const c of b.cols) walk(c);
      else if (b.t === "p" && b.source)
        out.push({ p: b, list, prev: seen[i - 1], next: seen[i + 1] });
    }
  };
  for (const page of pages) walk(page.blocks);
  return out;
}

export function paragraphText(p: Paragraph): string {
  const text = p.runs.map((r) => (r.t === "text" ? r.text : r.t === "note" ? "" : " ")).join("");
  return (p.list ? `${p.list.marker} ${text}` : text).replace(/\s+/g, " ").trim();
}

const size = (p: Paragraph) => p.source?.style.size ?? 0;

const lookOf = (s: TextStyle, text: string): string => {
  const caps = /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
  return [s.font, s.size, s.bold, s.italic, s.color, caps].join("|");
};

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

/** A bold (or numbered italic) line of about body size that stands alone above text. */
function standsOut(e: Entry, body: TextStyle): boolean {
  const { p } = e;
  const src = p.source;
  if (!src || p.tabs.length > 1 || p.rtl) return false;
  if (p.list && p.list.kind !== "number") return false;
  const text = paragraphText(p);
  const words = text.split(" ").length;
  if (text.length > 110 || words > 15 || src.rows > 2) return false;
  if (!/\p{L}{2}/u.test(text) || CAPTION.test(text)) return false;
  if (!/^[^\p{L}]*[\p{Lu}\p{Lo}]/u.test(text)) return false;
  if (/[.,;:…\-–—]$/.test(text) || /[@]|https?:|www\./.test(text) || tocLine(p, text)) return false;
  // Amounts, dates and phone numbers are what forms print in bold.
  const digits = text.replace(/^[\d.]+\s/, "").match(/\d/g)?.length ?? 0;
  if (digits > 0.25 * text.length) return false;
  const depth = numberDepth(text);
  const s = src.style;
  // Bold sans above serif text may be a little smaller than it.
  if (s.size < body.size * (s.font === body.font ? 1 : 0.9) - 0.6) return false;
  const strong = src.bold > 0.95 && !body.bold;
  if (!strong && !(s.italic && depth > 0 && src.italic > 0.95)) return false;
  // Above: room, or the start of the page or column. A line glued to its neighbour is its text.
  const above = e.prev === undefined || e.prev.t !== "p" || p.before >= 0.25 * s.size;
  if (!above) return false;
  const next = e.next;
  if (!next) return false;
  if (next.t === "table") return p.before >= 0.5 * s.size;
  if (next.t !== "p" || !next.source) return false;
  if (next.list) return true;
  const below = paragraphText(next);
  if (next.source.bold > 0.95 || next.align === "right") return false;
  if (p.align !== "center" && Math.abs(next.source.x0 - src.x0) > 4 * s.size) return false;
  return below.length >= 60 && below.length > 1.3 * text.length;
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

/** Bookmarks by the words of their title. */
function outlineIndex(items: OutlineItem[]) {
  const index = new Map<string, Array<{ item: OutlineItem; used: boolean }>>();
  for (const item of items) {
    const key = headingKey(item.title);
    if (key) index.set(key, [...(index.get(key) ?? []), { item, used: false }]);
  }
  return {
    has: (key: string, page: number) =>
      (index.get(key) ?? []).find(
        (x) => !x.used && (x.item.page < 0 || Math.abs(x.item.page - page) <= 1),
      ),
  };
}

export interface HeadingInput {
  pages: Array<{ blocks: Block[] }>;
  body: TextStyle;
  outline: OutlineItem[];
}

export interface HeadingResult {
  /** Look of each level; a level that is not used looks like the one above it. */
  headings: TextStyle[];
  title: TextStyle | null;
}

type Reason = "tag" | "outline" | "size" | "look";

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

  // Bookmarks, also where one is printed on two lines.
  const index = outlineIndex(input.outline);
  let matched = 0;
  for (const e of list) {
    const { p } = e;
    const page = p.source?.page ?? -1;
    const t = text(p);
    if (t.length > 250 || p.source?.tag?.toc || CAPTION.test(t) || p.source?.style.vert) continue;
    let hit = index.has(headingKey(t), page);
    if (!hit && e.next?.t === "p" && e.next.source && !e.next.list && !found.has(e.next)) {
      const both = `${t} ${text(e.next)}`;
      const near = e.next.before < 0.8 * size(p) && Math.abs(size(p) - size(e.next)) < 0.6;
      hit = both.length < 200 && near ? index.has(headingKey(both), page) : undefined;
      if (hit) {
        unlist(p);
        const end = [...p.runs].reverse().find((r) => r.t === "text");
        if (end?.t === "text") p.runs.push({ t: "text", text: " ", style: end.style });
        p.runs.push(...e.next.runs);
        e.list.splice(e.list.indexOf(e.next), 1);
        textOf.set(p, both);
        textOf.set(e.next, "");
        found.delete(e.next);
        sized.delete(e.next);
      }
    }
    if (!hit || (plain(p, body, t) && t.length > 100)) continue;
    hit.used = true;
    matched++;
    if (!found.has(p)) add(p, "outline", Math.min(MAX_LEVEL, hit.item.level));
  }
  const guided = matched >= 3 && matched >= 0.4 * input.outline.length;
  if (!guided) for (const f of found.values()) if (f.reason === "outline") f.level = 0;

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
  for (const [i, e] of list.entries()) {
    const { p } = e;
    if (!sized.has(p) || found.has(p) || !largeHeading(p, text(p))) continue;
    const look = lookOf(p.source?.style ?? body, text(p));
    if (hinted) {
      const title = size(p) === top && top > largest + 0.3 && front.includes(e);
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
      if (!title && !byHand && (own === 0 || (trusted && (p.source?.tag?.block ?? 0) > 0)))
        continue;
      if (p.source?.tag?.toc) continue;
    } else if (!leadsText(list, i, sized, text)) continue;
    add(p, "size", 0);
  }
  if (!hinted) dropLight(found, text);

  // Lines of body size.
  const uses = new Map<string, number>();
  for (const e of list) uses.set(text(e.p), (uses.get(text(e.p)) ?? 0) + 1);
  // A line that comes back again and again ("Note", "Discussion") is a label.
  const candidates = list.filter(
    (e) => !found.has(e.p) && (uses.get(text(e.p)) ?? 0) < 4 && standsOut(e, body),
  );
  if (hinted) {
    // Only what looks exactly like the headings named, such as an unnumbered "References".
    for (const { p } of candidates) {
      if (trusted && p.source?.tag && p.source.tag.block > 0) continue;
      if ((looks.get(lookOf(p.source?.style ?? body, text(p))) ?? 0) >= 2) add(p, "look", 0);
    }
  } else {
    const groups = new Map<string, Entry[]>();
    for (const e of candidates) {
      const look = lookOf(e.p.source?.style ?? body, text(e.p));
      groups.set(look, [...(groups.get(look) ?? []), e]);
    }
    const bold = list.reduce((n, e) => n + (e.p.source?.bold ?? 0) * (e.p.source?.chars ?? 0), 0);
    const prose = list.filter((e) => !found.has(e.p) && text(e.p).length >= 80).length;
    for (const [look, group] of groups) {
      const own = group.reduce((n, e) => n + text(e.p).length, 0);
      // Bold used all over a document is emphasis, and so is more bold lines than paragraphs.
      if (bold > 0.3 * chars || own > 0.2 * chars || group.length > 1.1 * Math.max(1, prose))
        continue;
      const all = list.filter(
        (e) => e.p.source && lookOf(e.p.source.style, text(e.p)) === look,
      ).length;
      const numbered = group.filter((e) => numberDepth(text(e.p)) > 0).length;
      const others = [...found.values()].some((f) => f.reason !== "look");
      if (group.length === 1 && numbered === 0 && !others) continue;
      // Most lines of this look must stand alone: otherwise it is a style of the text.
      if (all > 0 && group.length < 0.5 * all) continue;
      for (const { p } of group) add(p, "look", 0);
    }
  }

  setLevels(found, list, text, hinted);
  if (hinted) joinTitle(found, list);

  const byLevel = new Map<number, Paragraph[]>();
  for (const e of list) {
    const f = found.get(e.p);
    if (!f) continue;
    unlist(e.p);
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
    for (const p of open) {
      const f = found.get(p);
      if (!f) continue;
      const same = names.get(f.look);
      if (same !== undefined) f.level = same;
      else if (front.includes(p) && size(p) === top && size(p) > largest + 0.3)
        f.level = TITLE_LEVEL;
      else if (levels.length && size(p) > levels[0].size + 0.6)
        // Larger than the headings named: one level above them.
        f.level = Math.max(1, levels[0].level - 1);
      else {
        const fit = levels.find((l) => l.size <= size(p) + 0.3);
        f.level = fit
          ? fit.level
          : Math.min(MAX_LEVEL, (levels[levels.length - 1]?.level ?? 0) + 1);
      }
    }
    return;
  }
  // By size; at one size in the order the looks appear, and a deeper number is a lower level.
  const styles: Array<{ key: string; size: number; at: number; depth: number }> = [];
  const keyOf = (p: Paragraph) => {
    const f = found.get(p);
    const depth = f?.reason === "look" ? numberDepth(text(p)) : 0;
    return { key: f?.reason === "look" ? `${f.look}#${depth}` : `size${size(p)}`, depth };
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
