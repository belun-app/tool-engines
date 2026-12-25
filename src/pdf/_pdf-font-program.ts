/**
 * Text read from a font program embedded in a PDF: for codes the PDF itself does not explain
 * (no ToUnicode entry, no glyph name), the font often still knows which character a glyph is.
 *
 * - TrueType (FontFile2, or OpenType): a code reaches a glyph through the `cmap` subtable for
 *   symbols (3,0), whose codes sit at U+F000 + code, or the Macintosh one (1,0); the glyph's
 *   character is where the Unicode subtable (3,1), (3,10) or (0,x) points at it, or its `post`
 *   name read through the Adobe Glyph List, or, for a ligature, the characters of the glyphs its
 *   `GSUB` table joins into it.
 * - CFF (FontFile3 /Type1C, /CIDFontType0C, OpenType): the font's own encoding and its charset
 *   give each glyph a name.
 * - Type 1 (FontFile): the clear-text part says `dup 65 /A put` for its own encoding.
 *
 * Every reader is defensive: a truncated or odd table gives fewer entries, never an exception.
 */

import { glyphNameToUnicode, isPrivateUse } from "./_pdf-font-decode.js";
import { CFF_STANDARD_ENCODING, CFF_STANDARD_STRINGS, MAC_GLYPH_ORDER } from "./_pdf-font-names.js";

export type ProgramKind = "truetype" | "cff" | "type1";

/** Most glyphs a font program may claim: more is a damaged table, not a font. */
const MAX_GLYPHS = 65536;

const words = (s: string) => s.trim().split(/\s+/);
let macOrder: string[] | null = null;
let cffStrings: string[] | null = null;
let cffStandard: string[] | null = null;

/* ------------------------------------------------------------------ *
 * TrueType
 * ------------------------------------------------------------------ */

/** An sfnt (TrueType or OpenType) file: its bytes and its table directory, by tag. */
export interface Sfnt {
  v: DataView;
  tables: Map<string, { offset: number; length: number }>;
}

/** The table directory of an sfnt file; tables that do not fit the data are left out. */
export function readSfnt(data: Uint8Array): Sfnt | null {
  if (data.length < 12) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = v.getUint16(4);
  const tables = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < count; i++) {
    const p = 12 + i * 16;
    if (p + 16 > data.length) break;
    const tag = String.fromCharCode(data[p], data[p + 1], data[p + 2], data[p + 3]);
    const offset = v.getUint32(p + 8);
    const length = v.getUint32(p + 12);
    if (offset + length <= data.length) tables.set(tag, { offset, length });
  }
  return tables.size ? { v, tables } : null;
}

/**
 * Every code → glyph pair of one `cmap` subtable (formats 0, 4, 6 and 12). At most MAX_GLYPHS
 * pairs are read in all: overlapping or huge segments are a damaged table, and reading them on
 * would cost seconds and gigabytes.
 */
function cmapPairs(v: DataView, at: number, end: number): Map<number, number> {
  const out = new Map<number, number>();
  const format = v.getUint16(at);
  let budget = MAX_GLYPHS;
  if (format === 0) {
    for (let c = 0; c < 256 && at + 6 + c < end; c++) {
      const g = v.getUint8(at + 6 + c);
      if (g) out.set(c, g);
    }
  } else if (format === 4) {
    const segX2 = v.getUint16(at + 6);
    const ends = at + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    if (ranges + segX2 > end) return out;
    for (let i = 0; i < segX2; i += 2) {
      const last = v.getUint16(ends + i);
      const first = v.getUint16(starts + i);
      const delta = v.getUint16(deltas + i);
      const ro = v.getUint16(ranges + i);
      for (let c = first; c <= last && c !== 0xffff; c++) {
        if (--budget < 0) return out;
        let g: number;
        if (ro === 0) g = (c + delta) & 0xffff;
        else {
          const p = ranges + i + ro + (c - first) * 2;
          if (p + 2 > end) break;
          g = v.getUint16(p);
          if (g) g = (g + delta) & 0xffff;
        }
        if (g) out.set(c, g);
      }
    }
  } else if (format === 6) {
    const first = v.getUint16(at + 6);
    const count = v.getUint16(at + 8);
    for (let k = 0; k < count && at + 10 + 2 * k + 2 <= end; k++) {
      const g = v.getUint16(at + 10 + 2 * k);
      if (g) out.set(first + k, g);
    }
  } else if (format === 12) {
    const groups = v.getUint32(at + 12);
    for (let k = 0; k < groups && at + 16 + 12 * k + 12 <= end; k++) {
      const p = at + 16 + 12 * k;
      const first = v.getUint32(p);
      const last = Math.min(v.getUint32(p + 4), first + MAX_GLYPHS);
      const g0 = v.getUint32(p + 8);
      for (let c = first; c <= last; c++) {
        if (--budget < 0) return out;
        out.set(c, g0 + (c - first));
      }
    }
  }
  return out;
}

/** The subtables of `cmap`, keyed "platform,encoding". */
function cmapTables(font: Sfnt): Map<string, Map<number, number>> {
  const out = new Map<string, Map<number, number>>();
  const t = font.tables.get("cmap");
  if (!t) return out;
  const { v } = font;
  const end = t.offset + t.length;
  const count = v.getUint16(t.offset + 2);
  for (let i = 0; i < count; i++) {
    const p = t.offset + 4 + i * 8;
    if (p + 8 > end) break;
    const key = `${v.getUint16(p)},${v.getUint16(p + 2)}`;
    const at = t.offset + v.getUint32(p + 4);
    if (at + 4 > end || out.has(key)) continue;
    out.set(key, cmapPairs(v, at, end));
  }
  return out;
}

/** Glyph names of the `post` table (formats 1 and 2), by glyph number. */
function postNames(font: Sfnt): string[] {
  const t = font.tables.get("post");
  if (!t || t.length < 32) return [];
  const { v } = font;
  macOrder ??= words(MAC_GLYPH_ORDER);
  const format = v.getUint32(t.offset);
  if (format === 0x00010000) return macOrder;
  if (format !== 0x00020000) return [];
  const count = Math.min(v.getUint16(t.offset + 32), MAX_GLYPHS);
  const index = t.offset + 34;
  const end = t.offset + t.length;
  // Pascal strings after the index, numbered from 258.
  const extra: string[] = [];
  for (let p = index + count * 2; p < end; ) {
    const len = v.getUint8(p);
    let s = "";
    for (let k = 1; k <= len && p + k < end; k++) s += String.fromCharCode(v.getUint8(p + k));
    extra.push(s);
    p += len + 1;
  }
  const names: string[] = [];
  for (let g = 0; g < count && index + 2 * g + 2 <= end; g++) {
    const n = v.getUint16(index + 2 * g);
    names.push(n < 258 ? macOrder[n] : (extra[n - 258] ?? ""));
  }
  return names;
}

/** Components of a ligature record read at most: a longer record is left out. */
const MAX_LIGATURE_PARTS = 32;

/**
 * Words of a `GSUB` table read at most, all lookups, subtables, coverage glyphs, ligature records
 * and components together: a table that asks for more (offsets that point many lookups at one
 * subtable, records of thousands of components) is read up to there.
 */
const GSUB_BUDGET = 1 << 20;

/**
 * The ligatures of an sfnt's `GSUB` table (lookups of type 4, also under extension lookups of
 * type 7): ligature glyph → its components, one list for each record that makes it. A subtable
 * that several lookups point at is read once, a coverage table once, and a record of more than
 * MAX_LIGATURE_PARTS components or one that does not fit the table is left out; reading stops
 * after MAX_GLYPHS records or GSUB_BUDGET words.
 */
function gsubLigatures(font: Sfnt): Map<number, number[][]> {
  const out = new Map<number, number[][]>();
  const t = font.tables.get("GSUB");
  if (!t || t.length < 10) return out;
  const { v } = font;
  const end = t.offset + t.length;
  const u16 = (p: number) => (p >= t.offset && p + 2 <= end ? v.getUint16(p) : -1);
  let budget = GSUB_BUDGET;
  let records = MAX_GLYPHS;
  const coverages = new Map<number, number[]>();
  const subtablesRead = new Set<number>();
  // The glyphs of a Coverage table (formats 1 and 2), in coverage order.
  const coverage = (at: number): number[] => {
    const known = coverages.get(at);
    if (known) return known;
    const glyphs: number[] = [];
    coverages.set(at, glyphs);
    const format = u16(at);
    const count = u16(at + 2);
    for (let i = 0; i < count && glyphs.length < MAX_GLYPHS && budget-- > 0; i++) {
      if (format === 1) {
        const g = u16(at + 4 + 2 * i);
        if (g < 0) break;
        glyphs.push(g);
      } else if (format === 2) {
        const r = at + 4 + 6 * i;
        const first = u16(r);
        const last = u16(r + 2);
        if (first < 0 || last < 0) break;
        for (let g = first; g <= last && glyphs.length < MAX_GLYPHS && budget-- > 0; g++)
          glyphs.push(g);
      } else break;
    }
    return glyphs;
  };
  const ligatureSubtable = (at: number) => {
    if (subtablesRead.has(at) || u16(at) !== 1) return;
    subtablesRead.add(at);
    const covered = coverage(at + u16(at + 2));
    const sets = u16(at + 4);
    for (let s = 0; s < sets && s < covered.length && budget-- > 0; s++) {
      const set = at + u16(at + 6 + 2 * s);
      const count = u16(set);
      for (let k = 0; k < count && budget-- > 0 && records > 0; k++) {
        const lig = set + u16(set + 2 + 2 * k);
        const glyph = u16(lig);
        const parts = u16(lig + 2);
        if (glyph < 0 || parts < 1 || parts > MAX_LIGATURE_PARTS) continue;
        budget -= parts;
        const components = [covered[s]];
        for (let c = 1; c < parts; c++) components.push(u16(lig + 2 + 2 * c));
        if (components.some((g) => g < 0)) continue;
        records--;
        const known = out.get(glyph);
        if (known) known.push(components);
        else out.set(glyph, [components]);
      }
    }
  };
  const list = t.offset + u16(t.offset + 8);
  const lookups = u16(list);
  for (let l = 0; l < lookups && budget-- > 0; l++) {
    const lookup = list + u16(list + 2 + 2 * l);
    const type = u16(lookup);
    if (type !== 4 && type !== 7) continue;
    const subtables = u16(lookup + 4);
    for (let k = 0; k < subtables && budget-- > 0; k++) {
      const sub = lookup + u16(lookup + 6 + 2 * k);
      if (type === 4) ligatureSubtable(sub);
      else if (u16(sub) === 1 && u16(sub + 2) === 4 && sub + 8 <= end)
        ligatureSubtable(sub + v.getUint32(sub + 4));
    }
  }
  return out;
}

/**
 * The character of each glyph of a TrueType font: from its Unicode cmap, else its name, else,
 * for a ligature, the characters of its components (`gsubLigatures`), each read by the cmap or
 * its name: Chrome's subsets of Calibri draw `ti` as one glyph that the PDF's ToUnicode map
 * leaves out (dc-chrome-1403989). A record with a component nothing reads says nothing, and a
 * ligature whose records read as different text has none.
 */
function trueTypeGlyphText(font: Sfnt): (gid: number) => string | undefined {
  const tables = cmapTables(font);
  const unicode = new Map<number, string>();
  for (const key of ["3,10", "3,1", "0,4", "0,3", "0,2", "0,1", "0,0"]) {
    for (const [c, g] of tables.get(key) ?? []) {
      // The lowest code point wins: a glyph used for "A" and for "А" reads as "A".
      if (!unicode.has(g) && c > 0x1f && !isPrivateUse(c)) unicode.set(g, String.fromCodePoint(c));
    }
  }
  let names: string[] | null = null;
  const single = (gid: number): string | undefined => {
    const own = unicode.get(gid);
    if (own !== undefined) return own;
    names ??= postNames(font);
    const name = names[gid];
    const text = name ? glyphNameToUnicode(name) : null;
    // "uniF0B7": an icon font's private code says nothing about the character.
    return text && !isPrivateUse(text.codePointAt(0) ?? 0) ? text : undefined;
  };
  let ligatures: Map<number, number[][]> | null = null;
  return (gid) => {
    const text = single(gid);
    if (text !== undefined) return text;
    ligatures ??= gsubLigatures(font);
    let reading: string | undefined;
    records: for (const components of ligatures.get(gid) ?? []) {
      let joined = "";
      for (const c of components) {
        const part = single(c);
        if (part === undefined) continue records;
        joined += part;
      }
      if (reading !== undefined && reading !== joined) return undefined;
      reading = joined;
    }
    return reading;
  };
}

/** Code → text of a simple TrueType font, through its symbol or Macintosh cmap. */
function trueTypeSimple(data: Uint8Array): Map<number, string> {
  const out = new Map<number, string>();
  const font = readSfnt(data);
  if (!font) return out;
  const tables = cmapTables(font);
  const symbol = tables.get("3,0");
  const mac = tables.get("1,0");
  if (!symbol && !mac) return out;
  const text = trueTypeGlyphText(font);
  for (let code = 0; code < 256; code++) {
    // Symbol fonts keep their glyphs at U+F000 + code, some at the code itself.
    const gid = symbol ? (symbol.get(0xf000 + code) ?? symbol.get(code)) : mac?.get(code);
    if (!gid) continue;
    const t = text(gid);
    if (t !== undefined) out.set(code, t);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * CFF
 * ------------------------------------------------------------------ */

export interface CffIndex {
  count: number;
  /** Start and end of each object. */
  at: (i: number) => [number, number];
  end: number;
}

export function cffIndex(d: Uint8Array, o: number): CffIndex {
  const count = (d[o] << 8) | d[o + 1];
  if (count === 0) return { count: 0, at: () => [o + 2, o + 2], end: o + 2 };
  const size = d[o + 2];
  const offset = (k: number) => {
    let v = 0;
    for (let b = 0; b < size; b++) v = v * 256 + d[o + 3 + k * size + b];
    return v;
  };
  const base = o + 2 + (count + 1) * size;
  return {
    count,
    at: (i) => [base + offset(i), base + offset(i + 1)],
    end: base + offset(count),
  };
}

/** The characters of a DICT real number's nibbles 0x0–0xe (CFF, Table 5). */
const REAL_NIBBLES = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "E", "E-", "", "-"];

/** The operands of each operator of a DICT (operators 12 x as 1200 + x). */
export function cffDict(d: Uint8Array, from: number, to: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  let ops: number[] = [];
  for (let p = from; p < to && p < d.length; ) {
    const b = d[p];
    if (b <= 21) {
      const op = b === 12 ? 1200 + d[p + 1] : b;
      p += b === 12 ? 2 : 1;
      out.set(op, ops);
      ops = [];
    } else if (b === 28) {
      ops.push(((d[p + 1] << 24) >> 16) | d[p + 2]);
      p += 3;
    } else if (b === 29) {
      ops.push((d[p + 1] << 24) | (d[p + 2] << 16) | (d[p + 3] << 8) | d[p + 4]);
      p += 5;
    } else if (b === 30) {
      // A real number: nibbles of digits, a point, an exponent and a sign, ended by 0xf.
      let text = "";
      p++;
      for (let end = false; !end && p < to; p++)
        for (const n of [d[p] >> 4, d[p] & 0x0f]) {
          if (n === 0x0f) {
            end = true;
            break;
          }
          text += REAL_NIBBLES[n];
        }
      ops.push(Number(text) || 0);
    } else if (b >= 32 && b <= 246) {
      ops.push(b - 139);
      p++;
    } else if (b >= 247 && b <= 250) {
      ops.push((b - 247) * 256 + d[p + 1] + 108);
      p += 2;
    } else if (b >= 251 && b <= 254) {
      ops.push(-(b - 251) * 256 - d[p + 1] - 108);
      p += 2;
    } else p++;
  }
  return out;
}

export interface CffFont {
  /** Glyph names by glyph number; empty for a CID-keyed font. */
  names: string[];
  /** CID of each glyph number of a CID-keyed font. */
  cids: number[] | null;
  /** The font's own encoding: code → glyph number. */
  encoding: Map<number, number>;
}

export function readCff(d: Uint8Array): CffFont | null {
  if (d.length < 4) return null;
  const names = cffIndex(d, d[2]);
  const top = cffIndex(d, names.end);
  const strings = cffIndex(d, top.end);
  if (top.count === 0) return null;
  const dict = cffDict(d, ...top.at(0));
  const chars = dict.get(17)?.[0];
  if (chars === undefined) return null;
  const glyphs = Math.min(cffIndex(d, chars).count, MAX_GLYPHS);
  cffStrings ??= words(CFF_STANDARD_STRINGS);
  const sid = (n: number): string => {
    if (n < 391) return cffStrings?.[n] ?? "";
    if (n - 391 >= strings.count) return "";
    const [a, b] = strings.at(n - 391);
    return String.fromCharCode(...d.subarray(a, b));
  };
  // Charset: the SID (or CID) of every glyph but .notdef.
  const ids: number[] = [0];
  const charset = dict.get(15)?.[0] ?? 0;
  if (charset === 0)
    for (let g = 1; g < glyphs; g++) ids.push(g); // ISOAdobe
  else if (charset > 2) {
    const format = d[charset];
    let p = charset + 1;
    while (ids.length < glyphs && p < d.length) {
      if (format === 0) {
        ids.push((d[p] << 8) | d[p + 1]);
        p += 2;
      } else {
        const first = (d[p] << 8) | d[p + 1];
        const left = format === 1 ? d[p + 2] : (d[p + 2] << 8) | d[p + 3];
        p += format === 1 ? 3 : 4;
        for (let k = 0; k <= left && ids.length < glyphs; k++) ids.push(first + k);
      }
    }
  }
  const cidKeyed = dict.has(1230); // ROS
  const encoding = new Map<number, number>();
  if (!cidKeyed) {
    const at = dict.get(16)?.[0] ?? 0;
    if (at === 0) {
      // StandardEncoding: a code reaches the glyph of the same name.
      cffStandard ??= words(CFF_STANDARD_ENCODING);
      const byName = new Map(ids.map((id, g) => [sid(id), g]));
      cffStandard.forEach((name, code) => {
        const g = byName.get(name);
        if (name !== ".notdef" && g) encoding.set(code, g);
      });
    } else if (at > 1) {
      const format = d[at] & 0x7f;
      let p = at + 1;
      if (format === 0) {
        const n = d[p++];
        for (let g = 1; g <= n; g++) encoding.set(d[p++], g);
      } else if (format === 1) {
        const ranges = d[p++];
        let g = 1;
        for (let r = 0; r < ranges; r++) {
          const first = d[p];
          const left = d[p + 1];
          p += 2;
          for (let k = 0; k <= left; k++) encoding.set(first + k, g++);
        }
      }
      if (d[at] & 0x80) {
        // Supplements: more codes for glyphs named by SID.
        const byId = new Map(ids.map((id, g) => [id, g]));
        const n = d[p++];
        for (let k = 0; k < n; k++, p += 3) {
          const g = byId.get((d[p + 1] << 8) | d[p + 2]);
          if (g) encoding.set(d[p], g);
        }
      }
    }
  }
  return {
    names: cidKeyed ? [] : ids.map(sid),
    cids: cidKeyed ? ids : null,
    encoding,
  };
}

/** The CFF table of an OpenType font, or the data itself when it is bare CFF. */
export function cffData(data: Uint8Array): Uint8Array {
  if (data[0] !== 0x4f || data[1] !== 0x54 || data[2] !== 0x54 || data[3] !== 0x4f) return data; // OTTO
  const t = readSfnt(data)?.tables.get("CFF ");
  return t ? data.subarray(t.offset, t.offset + t.length) : new Uint8Array(0);
}

/* ------------------------------------------------------------------ *
 * Type 1
 * ------------------------------------------------------------------ */

/** The `dup code /name put` entries of a Type 1 font's own encoding (its clear-text part). */
export function type1Encoding(data: Uint8Array): Map<number, string> {
  const out = new Map<number, string>();
  const end = Math.min(data.length, 65536);
  let text = "";
  for (let i = 0; i < end; i++) text += String.fromCharCode(data[i]);
  const stop = text.indexOf("eexec");
  const clear = stop > 0 ? text.slice(0, stop) : text;
  if (/\/Encoding\s+StandardEncoding\s+def/.test(clear)) return out;
  for (const m of clear.matchAll(/dup\s+(\d{1,3})\s*\/([^\s/[\]{}()<>]+)\s+put/g)) {
    const code = Number(m[1]);
    if (code < 256) out.set(code, m[2]);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Entry points
 * ------------------------------------------------------------------ */

/**
 * Code → text of a simple font from its own program: what its built-in encoding (Type 1, CFF)
 * or its symbol cmap (TrueType) puts at each code. Use it only where the PDF names no base
 * encoding, or for a symbolic TrueType font: otherwise the PDF's encoding rules the codes.
 */
export function simpleFontText(kind: ProgramKind, data: Uint8Array): Map<number, string> {
  const out = new Map<number, string>();
  try {
    if (kind === "truetype") return trueTypeSimple(data);
    if (kind === "type1") {
      for (const [code, name] of type1Encoding(data)) {
        const t = glyphNameToUnicode(name);
        if (t !== null) out.set(code, t);
      }
      return out;
    }
    const cff = readCff(cffData(data));
    if (!cff) return out;
    for (const [code, g] of cff.encoding) {
      const t = glyphNameToUnicode(cff.names[g] ?? "");
      if (t !== null) out.set(code, t);
    }
  } catch {
    /* a damaged font program: what was read so far */
  }
  return out;
}

/**
 * CID → text of a composite font. `cidToGid` is the font's CIDToGIDMap stream (two bytes per
 * CID), or null for Identity, where the CID is the glyph number.
 */
export function cidFontText(
  kind: ProgramKind,
  data: Uint8Array,
  cidToGid: Uint8Array | null,
): Map<number, string> {
  const out = new Map<number, string>();
  try {
    if (kind === "truetype") {
      const font = readSfnt(data);
      if (!font) return out;
      const text = trueTypeGlyphText(font);
      if (cidToGid) {
        for (let cid = 0; 2 * cid + 1 < cidToGid.length && cid < MAX_GLYPHS; cid++) {
          const t = text((cidToGid[2 * cid] << 8) | cidToGid[2 * cid + 1]);
          if (t !== undefined) out.set(cid, t);
        }
      } else {
        for (let gid = 0; gid < glyphCount(font); gid++) {
          const t = text(gid);
          if (t !== undefined) out.set(gid, t);
        }
      }
      return out;
    }
    if (kind !== "cff") return out;
    const cff = readCff(cffData(data));
    // A CID-keyed CFF names no glyphs: its CIDs mean something only in their character collection.
    if (!cff || cff.cids) return out;
    for (const [cid, name] of cff.names.entries()) {
      const t = glyphNameToUnicode(name);
      if (t !== null) out.set(cid, t);
    }
  } catch {
    /* a damaged font program: what was read so far */
  }
  return out;
}

/**
 * The glyph names a composite font's program gives the CIDs `cids`: the `post` names of a
 * TrueType program, reached through `cidToGid` (the CIDToGIDMap stream, or null for Identity),
 * or the charset of a CFF program that names its glyphs. A CID whose glyph has no name is left
 * out; a CID-keyed CFF names nothing.
 */
export function cidGlyphNames(
  kind: ProgramKind,
  data: Uint8Array,
  cidToGid: Uint8Array | null,
  cids: Iterable<number>,
): Map<number, string> {
  const out = new Map<number, string>();
  try {
    let names: readonly string[] = [];
    if (kind === "truetype") {
      const font = readSfnt(data);
      if (font) names = postNames(font);
    } else if (kind === "cff") names = readCff(cffData(data))?.names ?? [];
    if (names.length === 0) return out;
    for (const cid of cids) {
      const gid =
        kind === "truetype" && cidToGid
          ? 2 * cid + 1 < cidToGid.length
            ? (cidToGid[2 * cid] << 8) | cidToGid[2 * cid + 1]
            : -1
          : cid;
      const name = names[gid];
      if (gid > 0 && name && name !== ".notdef") out.set(cid, name);
    }
  } catch {
    /* a damaged font program: what was read so far */
  }
  return out;
}

/** Number of glyphs of a TrueType font (`maxp`). */
function glyphCount(font: Sfnt): number {
  const t = font.tables.get("maxp");
  return t && t.length >= 6 ? Math.min(font.v.getUint16(t.offset + 4), MAX_GLYPHS) : 0;
}
