/**
 * What a PDF says about its own structure: the tag tree of a tagged PDF (which text is a
 * heading, a footnote, a cell of which table) and the bookmarks. Producers disagree on how to
 * fill both, so the layout code treats them as strong evidence and not as the truth.
 */

import { type PVal, type PdfDocument, nameOf } from "./_pdf-lib.js";

type PDict = Extract<PVal, { k: "dict" }>;

/** The tags around a piece of text. Ids are positive and unique in the document. */
export interface Tag {
  /** The paragraph, heading, cell or note the text belongs to. */
  block: number;
  /** 1 to 6; 7 is the document title, 8 a heading of unknown level; 0 is no heading. */
  heading: number;
  note: number;
  /** A mark that leads to a note. */
  reference: boolean;
  table: number;
  row: number;
  /** The cell (`TD`, `TH`) the text belongs to, by its block id; absent or 0 outside one. */
  cell?: number;
  /** Of that cell, the columns it spans (its `ColSpan` attribute, 1 when it has none). */
  colSpan?: number;
  headerCell: boolean;
  toc: boolean;
  /** The contents item (`TOCI`) the text belongs to, by its block id; absent outside one. */
  item?: number;
  /** The Caption element the text belongs to (its block id), 0 for none. */
  caption: number;
  /** The Figure element the text belongs to (its block id), 0 for none. */
  figure: number;
}

export const TITLE_LEVEL = 7;
export const ANY_LEVEL = 8;

/** Tags by the key of the marked content: "12", or "8:12" inside form object 8. */
export type PageTags = Map<string, Tag>;

export interface OutlineItem {
  title: string;
  level: number;
  /** 0-based page index, or -1. */
  page: number;
}

const MAX_NODES = 600_000;

/** Types that end a run of text. Everything else is inline or grouping. */
const BLOCKS = new Set(
  "P H H1 H2 H3 H4 H5 H6 Title LI Lbl LBody TD TH Caption Note FENote TOCI Figure Formula BlockQuote".split(
    " ",
  ),
);

const STANDARD = new Set([
  ...BLOCKS,
  ..."Document Part Art Sect Div TOC Index NonStruct Private L Table TR THead TBody TFoot Span Quote Reference BibEntry Code Link Annot Ruby Warichu Form DocumentFragment Aside Sub Em Strong Artifact".split(
    " ",
  ),
]);

/** A style name that says the paragraph is no heading, whatever type it is mapped to. */
const NOT_HEADING = /caption|toc|table|figure|header|footer|footnote|list|body|normal/i;

/** Paragraph styles that are headings by name, though exported as plain paragraphs. */
const HEADING_STYLE =
  /(?:^|[^\p{L}])(?:heading|headline|überschrift|titre|título|titolo|nagłówek|заголовок)[ _-]*([1-6])?$/iu;

const NO_TAG: Tag = {
  block: 0,
  heading: 0,
  note: 0,
  reference: false,
  table: 0,
  row: 0,
  headerCell: false,
  toc: false,
  caption: 0,
  figure: 0,
};

function reader(doc: PdfDocument) {
  const resolve = (v: PVal | undefined): PVal | undefined => {
    let cur = v;
    for (let i = 0; i < 16 && cur?.k === "ref"; i++) cur = doc.objects.get(cur.n);
    return cur;
  };
  const dict = (v: PVal | undefined): PDict | null => {
    const r = resolve(v);
    return r?.k === "dict" ? r : null;
  };
  let catalog: PDict | null = null;
  for (const v of doc.objects.values())
    if (v.k === "dict" && nameOf(v, "Type") === "Catalog" && v.v.has("Pages")) catalog = v;
  const pageAt = new Map(doc.pages.map((p, i) => [p.num, i]));
  return { resolve, dict, catalog, pageAt };
}

/**
 * The characters of PDFDocEncoding (ISO 32000-2, annex D) that are not Latin-1: bytes 0x18–0x1F
 * and 0x80–0xA0. A byte it leaves undefined (0x9F, 0xAD, the controls) keeps its Latin-1 value, so
 * no two bytes read as one character and the keys of named destinations stay apart.
 */
const PDF_DOC: Readonly<Record<number, number>> = {
  ...Object.fromEntries(
    [0x2d8, 0x2c7, 0x2c6, 0x2d9, 0x2dd, 0x2db, 0x2da, 0x2dc].map((c, i) => [0x18 + i, c]),
  ),
  ...Object.fromEntries(
    [
      0x2022, 0x2020, 0x2021, 0x2026, 0x2014, 0x2013, 0x192, 0x2044, 0x2039, 0x203a, 0x2212, 0x2030,
      0x201e, 0x201c, 0x201d, 0x2018, 0x2019, 0x201a, 0x2122, 0xfb01, 0xfb02, 0x141, 0x152, 0x160,
      0x178, 0x17d, 0x131, 0x142, 0x153, 0x161, 0x17e,
    ].map((c, i) => [0x80 + i, c]),
  ),
  160: 0x20ac,
};

/**
 * Text of a PDF string: UTF-16 or UTF-8 after its mark, else PDFDocEncoding, read by its table
 * here and not by a code page of the runtime's, whose single-byte decoders differ between
 * JavaScript engines (one gives 0x80–0x9F as Latin-1 controls, another as Windows-1252).
 */
function textOf(bytes: Uint8Array): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder("utf-8").decode(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(PDF_DOC[b] ?? b);
  return s;
}

/** Tags of every page by page index, or null when the PDF is not tagged. */
export function readTags(doc: PdfDocument): Map<number, PageTags> | null {
  const { resolve, dict, catalog, pageAt } = reader(doc);
  const root = dict(catalog?.v.get("StructTreeRoot"));
  if (!root) return null;
  const roles = dict(root.v.get("RoleMap"));
  const typeOf = (name: string): string => {
    let cur = name;
    for (let i = 0; i < 8 && !STANDARD.has(cur); i++) {
      const next = resolve(roles?.v.get(cur));
      if (next?.k !== "name" || next.v === cur) break;
      cur = next.v;
    }
    return cur;
  };

  const out = new Map<number, PageTags>();
  let ids = 0;
  let nodes = 0;
  const seen = new Set<number>();
  const put = (page: number | undefined, key: string, tag: Tag) => {
    if (page === undefined) return;
    const map: PageTags = out.get(page) ?? new Map();
    if (!map.has(key)) map.set(key, tag);
    out.set(page, map);
  };
  const pageOf = (v: PVal | undefined, fallback: number | undefined) =>
    v?.k === "ref" ? (pageAt.get(v.n) ?? fallback) : fallback;
  /** The `ColSpan` of a table cell's attributes (`/A`: a dictionary, or an array of them with revision numbers). */
  const colSpanOf = (el: PDict): number => {
    const a = resolve(el.v.get("A"));
    for (const v of a?.k === "arr" ? a.v : [a]) {
      const span = resolve(dict(v)?.v.get("ColSpan"));
      if (span?.k === "num" && span.v >= 1) return Math.min(Math.floor(span.v), 1000);
    }
    return 1;
  };

  interface Place {
    page: number | undefined;
    tag: Tag;
    /** Sections around, for the unnumbered /H. */
    depth: number;
    /** Inside a list item, a table, a note or a figure: no headings there. */
    closed: boolean;
  }
  const walk = (kid: PVal, at: Place, level: number): void => {
    if (level > 120 || ++nodes > MAX_NODES) return;
    if (kid.k === "ref") {
      if (seen.has(kid.n)) return;
      seen.add(kid.n);
      const target = resolve(kid);
      if (target) walk(target, at, level + 1);
      return;
    }
    if (kid.k === "arr") {
      for (const v of kid.v) walk(v, at, level + 1);
      return;
    }
    if (kid.k === "num") {
      put(at.page, String(kid.v), at.tag);
      return;
    }
    if (kid.k !== "dict" || nameOf(kid, "Type") === "OBJR") return;
    const mcid = resolve(kid.v.get("MCID"));
    if (mcid?.k === "num") {
      const stream = kid.v.get("Stm");
      const key = stream?.k === "ref" ? `${stream.n}:${mcid.v}` : String(mcid.v);
      put(pageOf(kid.v.get("Pg"), at.page), key, at.tag);
      return;
    }
    const raw = nameOf(kid, "S") ?? "";
    const type = typeOf(raw);
    if (type === "Artifact") return;
    const next: Place = { ...at, page: pageOf(kid.v.get("Pg"), at.page) };
    if (type === "Sect" || type === "Part" || type === "Art") next.depth++;
    if (BLOCKS.has(type)) {
      const tag: Tag = { ...at.tag, block: ++ids };
      if (type === "Note" || type === "FENote") {
        tag.note = tag.block;
        tag.heading = 0;
        tag.reference = false;
        next.closed = true;
      } else if (at.tag.heading) tag.block = at.tag.block; // a paragraph inside a heading
      const m = type.match(/^H([1-6])?$/);
      if (!next.closed && !(raw !== type && NOT_HEADING.test(raw))) {
        if (m) tag.heading = m[1] ? Number(m[1]) : Math.max(1, Math.min(6, next.depth));
        else if (type === "Title" || /^(document ?)?title$/i.test(raw)) tag.heading = TITLE_LEVEL;
        else if (type === "P" && raw !== "P") {
          const named = raw.match(HEADING_STYLE);
          if (named) tag.heading = named[1] ? Number(named[1]) : ANY_LEVEL;
        }
      }
      if (type === "TD" || type === "TH") {
        tag.headerCell = type === "TH";
        tag.cell = tag.block;
        tag.colSpan = colSpanOf(kid);
      }
      if (type === "TOCI") {
        tag.toc = true;
        tag.item = tag.block;
      }
      if (type === "Caption") tag.caption = tag.block;
      if (type === "Figure") tag.figure = tag.block;
      if (/^(LI|Lbl|LBody|TD|TH|Caption|TOCI|Figure|Formula)$/.test(type)) next.closed = true;
      next.tag = tag;
    } else if (type === "Table") {
      next.tag = { ...at.tag, table: ++ids, row: 0, cell: 0, heading: 0 };
      next.closed = true;
    } else if (type === "TR") next.tag = { ...at.tag, row: ++ids, cell: 0 };
    else if (type === "TOC") {
      next.tag = { ...at.tag, toc: true, heading: 0 };
      next.closed = true;
    } else if (type === "Reference") next.tag = { ...at.tag, reference: true };
    const kids = kid.v.get("K");
    if (kids) walk(kids, next, level + 1);
  };
  const top = root.v.get("K");
  if (top) walk(top, { page: undefined, tag: NO_TAG, depth: 0, closed: false }, 0);
  return out.size > 0 ? out : null;
}

/**
 * The page a destination leads to (0-based, -1 for none): an explicit destination (`[page /Fit]`),
 * a dictionary with one under `/D`, or a name of the catalog's `/Dests` or of its tree of names.
 */
export function destinationPages(doc: PdfDocument): (dest: PVal | undefined) => number {
  const { resolve, dict, catalog, pageAt } = reader(doc);
  const names = new Map<string, PVal>();
  for (const [key, v] of dict(catalog?.v.get("Dests"))?.v ?? []) names.set(key, v);
  const visited = new Set<number>();
  const tree = (v: PVal | undefined, depth: number): void => {
    if (depth > 32 || names.size > 100_000) return;
    if (v?.k === "ref") {
      if (visited.has(v.n)) return;
      visited.add(v.n);
    }
    const node = dict(v);
    const pairs = resolve(node?.v.get("Names"));
    if (pairs?.k === "arr")
      for (let i = 0; i + 1 < pairs.v.length; i += 2) {
        const key = resolve(pairs.v[i]);
        if (key?.k === "str") names.set(textOf(key.v), pairs.v[i + 1]);
      }
    const kids = resolve(node?.v.get("Kids"));
    if (kids?.k === "arr") for (const k of kids.v) tree(k, depth + 1);
  };
  tree(dict(catalog?.v.get("Names"))?.v.get("Dests"), 0);

  const pageOf = (v: PVal | undefined, depth = 0): number => {
    const dest = resolve(v);
    if (depth > 4 || !dest) return -1;
    if (dest.k === "arr") {
      const first = dest.v[0];
      if (first?.k === "ref") return pageAt.get(first.n) ?? -1;
      return first?.k === "num" ? first.v : -1;
    }
    if (dest.k === "dict") return pageOf(dest.v.get("D"), depth + 1);
    const key = dest.k === "str" ? textOf(dest.v) : dest.k === "name" ? dest.v : "";
    return key ? pageOf(names.get(key), depth + 1) : -1;
  };
  return (dest) => pageOf(dest);
}

/** The bookmarks, in order. */
export function readOutline(doc: PdfDocument): OutlineItem[] {
  const { resolve, dict, catalog } = reader(doc);
  const root = dict(catalog?.v.get("Outlines"));
  if (!root) return [];
  const pageOf = destinationPages(doc);

  const out: OutlineItem[] = [];
  const seen = new Set<number>();
  const list = (first: PVal | undefined, level: number): void => {
    let cur = first;
    while (cur?.k === "ref" && out.length < 20_000) {
      if (seen.has(cur.n)) return;
      seen.add(cur.n);
      const item = dict(cur);
      if (!item) return;
      const title = resolve(item.v.get("Title"));
      const action = dict(item.v.get("A"));
      const page = pageOf(item.v.get("Dest") ?? action?.v.get("D"));
      if (title?.k === "str") out.push({ title: textOf(title.v), level, page });
      if (level < 12) list(item.v.get("First"), level + 1);
      cur = item.v.get("Next");
    }
  };
  list(root.v.get("First"), 1);
  return out;
}

const NUMBER =
  /^\s*(?:(?:chapter|appendix|section|part|глава|раздел|часть|приложение)\s+)?(?:[a-zа-я]|[ivxlc]{1,6}|\d{1,3})(?:\.\d{1,3}){0,5}[.):]?\s+(?=\S)/u;

/** The letters of a heading or a bookmark without its number, for comparing the two. */
export function headingKey(text: string): string {
  const flat = text.normalize("NFKC").toLowerCase();
  const bare = flat.replace(NUMBER, "").replace(/[^\p{L}\p{N}]/gu, "");
  return bare || flat.replace(/[^\p{L}\p{N}]/gu, "");
}
