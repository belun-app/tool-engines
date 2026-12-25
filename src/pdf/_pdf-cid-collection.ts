/**
 * CJK composite fonts that give no ToUnicode map: their codes are read through the Adobe character
 * collection their CIDs are of, which says what each CID is (PDF 32000-1, 9.10.2, method (b)).
 * Two kinds of font are read:
 *
 * - "cid": a CIDFont of one of Adobe's CJK collections (CIDSystemInfo Adobe / Japan1, CNS1, GB1 or
 *   Korea1) under /Identity-H or /Identity-V: a code is the CID, read through the collection's
 *   table (_pdf-japan1.ts, _pdf-cns1.ts, _pdf-gb1.ts, _pdf-korea1.ts). Embedded Morisawa and
 *   Kozuka fonts of Adobe PDF Library and MS Mincho left out by Distiller (jp-gov-739b5935,
 *   jp-gov-c2149d85); InDesign's and Distiller's CID-keyed CFF subsets of Arphic's ARHeiB5 and
 *   DynaComware's DFHeiStd and DFYuanStd (Adobe-CNS1, tw-gov-174271-0, tw-gov-175492-18), and of
 *   Adobe Myungjo and Nanum Myeongjo (Adobe-Korea1, wipo-ko-35278);
 * - "utf16": a font under one of Adobe's Unicode CMaps of Adobe-Japan1 (UniJIS-UTF16-H,
 *   UniJIS-UCS2-H and their kin): a code is the character in UTF-16, and the table only brings
 *   the widths, which /W gives by CID, to the codes (`codeWidths`; Distiller's MSPGothic,
 *   jp-gov-64f73066).
 *
 * The Unicode CMaps of the other collections (UniGB-UCS2-H, UniCNS-UCS2-H, UniKS-UTF16-H and
 * their kin, `unicodeCMap`) are read the same way, without a table: a code is its character in
 * UTF-16 (`UNICODE_TEXT`), and only the widths of the ASCII codes are known by CID (`asciiWidths`;
 * Acrobat's non-embedded MSung-Light, tw-gov-175364-12).
 *
 * Each table is a separate module, imported the first time a font of its collection is met
 * (`loadCollection`), so that no other document loads it. Fonts of the collection's Identity
 * ordering whose CIDs are glyph numbers of a TrueType program without a `cmap` (Distiller's
 * "MS-Mincho-90ms-RKSJ-H") say nothing a collection could read (`identityOrdering`: their glyphs
 * are lost as "glyph-ids"); with a `cmap`, the program reads them (_pdf-font-program.ts).
 */

import type { CollectionText } from "./_pdf-font-decode.js";
import type { PDict, PVal } from "./_pdf-lib.js";

/** Adobe's CJK character collections read here (CIDSystemInfo /Ordering, Registry Adobe). */
export type CidCollection = "Japan1" | "CNS1" | "GB1" | "Korea1";

const COLLECTIONS: ReadonlySet<string> = new Set<CidCollection>([
  "Japan1",
  "CNS1",
  "GB1",
  "Korea1",
]);

/** How the codes of a font reach its collection: as CIDs, or as UTF-16 (see the head). */
export interface CollectionCodes {
  collection: CidCollection;
  codes: "cid" | "utf16";
}

/** Adobe's predefined CMaps of Adobe-Japan1 whose codes are UTF-16 (UCS-2: its BMP part). */
const UTF16_CMAP = /^UniJIS(?:2004|Pro)?-(?:UCS2|UTF16)(?:-HW)?-[HV]$/;

/**
 * Adobe's predefined CMaps of any of its CJK collections whose codes are UTF-16 (UCS-2: its BMP
 * part): Japan1's above, GB1's UniGB-*, CNS1's UniCNS-*, Korea1's UniKS-* and KR's UniAKR-*.
 */
const UNICODE_CMAP =
  /^(?:UniJIS(?:2004|Pro)?-(?:UCS2|UTF16)(?:-HW)?|Uni(?:GB|CNS|KS)-(?:UCS2|UTF16)|UniAKR-UTF16)-[HV]$/;

/**
 * The CID of the ASCII character `code` (U+0020–U+007E): CID 1 is the space and the 95 printable
 * characters follow in order, in every one of Adobe's CJK collections (GB1, CNS1, Japan1,
 * Korea1, KR), and so does every Unicode CMap of them map these codes.
 */
const ASCII_CID = (code: number) => code - 0x1f;

/** Whether a Type 0 font's /Encoding is one of Adobe's Unicode CMaps (`UNICODE_CMAP`). */
export function unicodeCMap(
  font: PDict,
  resolve: (v: PVal | undefined) => PVal | undefined,
): boolean {
  const encoding = resolve(font.v.get("Encoding"));
  return encoding?.k === "name" && UNICODE_CMAP.test(encoding.v);
}

/**
 * The reading of a font's codes under a Unicode CMap: each code is its character in UTF-16. A
 * lone surrogate is half a character, and controls are none.
 */
export const UNICODE_TEXT: CollectionText = {
  get: (code) =>
    code >= 0x20 && code !== 0x7f && (code < 0xd800 || code > 0xdfff)
      ? String.fromCharCode(code)
      : undefined,
  spaces: [0x20],
};

/** A short PDF string of ASCII (CIDSystemInfo's Registry and Ordering), or null. */
function ascii(v: PVal | undefined): string | null {
  return v?.k === "str" && v.v.length <= 64 ? String.fromCharCode(...v.v) : null;
}

/**
 * How the codes of a Type 0 font reach the collection its CIDs are of (`font` the Type 0 font,
 * `descendant` its CIDFont), or null when they do not: a collection not read here, or an
 * encoding not read here (an embedded CMap, the byte CMaps such as 90ms-RKSJ-H or ETen-B5-H).
 */
export function collectionCodes(
  font: PDict,
  descendant: PDict | null,
  resolve: (v: PVal | undefined) => PVal | undefined,
): CollectionCodes | null {
  const encoding = resolve(font.v.get("Encoding"));
  if (encoding?.k !== "name") return null;
  if (UTF16_CMAP.test(encoding.v)) return { collection: "Japan1", codes: "utf16" };
  if (encoding.v !== "Identity-H" && encoding.v !== "Identity-V") return null;
  const info = resolve(descendant?.v.get("CIDSystemInfo"));
  if (info?.k !== "dict") return null;
  const registry = ascii(resolve(info.v.get("Registry")));
  const ordering = ascii(resolve(info.v.get("Ordering")));
  return registry === "Adobe" && ordering !== null && COLLECTIONS.has(ordering)
    ? { collection: ordering as CidCollection, codes: "cid" }
    : null;
}

/**
 * Whether a CIDFont's CIDs are of the Identity ordering (CIDSystemInfo Adobe / Identity): numbers
 * of its program's glyphs, which no collection reads.
 */
export function identityOrdering(
  descendant: PDict | null,
  resolve: (v: PVal | undefined) => PVal | undefined,
): boolean {
  const info = resolve(descendant?.v.get("CIDSystemInfo"));
  if (info?.k !== "dict") return false;
  return ascii(resolve(info.v.get("Ordering"))) === "Identity";
}

/** A collection's table as its module gives it. */
export interface CollectionTable {
  /** The code point of each CID (index = CID); 0 where it has none. */
  table: Uint32Array;
  /**
   * The CID UniJIS-UTF16-H gives the BMP characters whose CID is not the lowest with it in
   * `table` (Adobe-Japan1 only; empty for the others).
   */
  utf16: ReadonlyMap<number, number>;
}

/**
 * The code point of each of `cids` CIDs from a table module's tokens (see build-cid-collections.mjs):
 * `_n` skips n CIDs; `d` or `d*k` gives the next k CIDs the code points v, v + 1, … from v = the
 * last code point given + d.
 */
export function decodeTable(cids: number, data: string): Uint32Array {
  const table = new Uint32Array(cids);
  let cid = 0;
  let last = 0;
  for (const token of data.replace(/\s+/g, "").split(",")) {
    if (token.startsWith("_")) {
      cid += Number.parseInt(token.slice(1), 36);
      continue;
    }
    const [delta, run = "1"] = token.split("*");
    let value = last + Number.parseInt(delta, 36);
    for (let k = Number.parseInt(run, 36); k > 0 && cid < cids; k--) table[cid++] = value++;
    last = value - 1;
  }
  return table;
}

const NO_EXCEPTIONS: ReadonlyMap<number, number> = new Map();

/** The table module of each collection, imported on demand (a literal path each, for bundlers). */
const IMPORTS: Record<CidCollection, () => Promise<CollectionTable>> = {
  Japan1: () =>
    import("./_pdf-japan1.js").then((m) => ({ table: m.japan1Table(), utf16: m.japan1Utf16() })),
  CNS1: () =>
    import("./_pdf-cns1.js").then((m) => ({
      table: decodeTable(m.CNS1_CIDS, m.CNS1_DATA),
      utf16: NO_EXCEPTIONS,
    })),
  GB1: () =>
    import("./_pdf-gb1.js").then((m) => ({
      table: decodeTable(m.GB1_CIDS, m.GB1_DATA),
      utf16: NO_EXCEPTIONS,
    })),
  Korea1: () =>
    import("./_pdf-korea1.js").then((m) => ({
      table: decodeTable(m.KOREA1_CIDS, m.KOREA1_DATA),
      utf16: NO_EXCEPTIONS,
    })),
};

const loaded = new Map<CidCollection, Promise<CollectionTable | null>>();

/**
 * The table of a collection, imported on the first call for it; null when the module cannot be
 * loaded (a page offline whose chunk is not cached): the fonts then stay unread, and the next
 * font tries again.
 */
export function loadCollection(collection: CidCollection): Promise<CollectionTable | null> {
  let table = loaded.get(collection);
  if (!table) {
    table = IMPORTS[collection]().catch(() => {
      loaded.delete(collection);
      return null;
    });
    loaded.set(collection, table);
  }
  return table;
}

/** The CIDs that are a space, found once per table. */
const SPACES = new WeakMap<Uint32Array, readonly number[]>();

/** The reading of a font's codes by its collection (`codes` from `collectionCodes`). */
export function collectionText(
  codes: CollectionCodes["codes"],
  { table }: CollectionTable,
): CollectionText {
  if (codes === "utf16") return UNICODE_TEXT;
  let spaces = SPACES.get(table);
  if (!spaces) {
    spaces = [...table.keys()].filter((cid) => table[cid] === 0x20);
    SPACES.set(table, spaces);
  }
  return {
    get: (code) =>
      code < table.length && table[code] ? String.fromCodePoint(table[code]) : undefined,
    spaces,
  };
}

/**
 * The widths of a font under a Unicode CMap by its codes: /W gives them by CID, and a code is a
 * character, whose CID is the one UniJIS-UTF16-H gives it: the lowest CID of that character in
 * the table, or the one `utf16` names. (The half-width CMaps UniJIS-UCS2-HW-* give the Latin
 * letters other CIDs; a font under them takes the proportional letters' widths when it lists
 * both.)
 */
export function codeWidths(
  byCid: Map<number, number>,
  { table, utf16 }: CollectionTable,
): Map<number, number> {
  const out = new Map<number, number>();
  for (const cid of [...byCid.keys()].sort((a, b) => a - b)) {
    const u = cid < table.length ? table[cid] : 0;
    if (u && u <= 0xffff && !utf16.has(u) && !out.has(u)) out.set(u, byCid.get(cid) ?? 0);
  }
  for (const [u, cid] of utf16) {
    const w = byCid.get(cid);
    if (w !== undefined) out.set(u, w);
  }
  return out;
}

/**
 * The widths of a font under a Unicode CMap whose collection has no table here, by its codes: /W
 * gives them by CID, and only the ASCII codes have a CID known without the table (`ASCII_CID`).
 * Every other code is set in the font's default width (/DW), as CJK characters mostly are.
 */
export function asciiWidths(byCid: ReadonlyMap<number, number>): Map<number, number> {
  const out = new Map<number, number>();
  for (let code = 0x20; code <= 0x7e; code++) {
    const w = byCid.get(ASCII_CID(code));
    if (w !== undefined) out.set(code, w);
  }
  return out;
}
