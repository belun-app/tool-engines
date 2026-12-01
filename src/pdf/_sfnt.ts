/**
 * TrueType / OpenType font reading and subsetting, enough to measure text the way Word does
 * (plain advance widths, no kerning) and to embed a font in a PDF.
 *
 * The subset keeps glyph numbers ("retain GIDs"): outlines of unused glyphs are dropped, the
 * numbering stays, so a PDF string can simply hold the glyph numbers.
 */

export interface SfntFont {
  kind: "ttf" | "otf";
  data: Uint8Array;
  postScriptName: string;
  family: string;
  unitsPerEm: number;
  /** Line metrics in em, as Word takes them on Windows. */
  ascent: number;
  descent: number;
  lineGap: number;
  capHeight: number;
  italicAngle: number;
  bbox: [number, number, number, number];
  numGlyphs: number;
  bold: boolean;
  italic: boolean;
  fixedPitch: boolean;
  /** False when the font's licence bits forbid embedding (OS/2 fsType "restricted"). */
  embeddable: boolean;
  glyphOf(codePoint: number): number;
  /** Advance width of a glyph in em. */
  advance(gid: number): number;
  tables: Map<string, { offset: number; length: number }>;
}

const tagOf = (v: DataView, o: number): string =>
  String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

type CmapLookup = (cp: number) => number;

function readCmap(v: DataView, base: number, length: number): CmapLookup | null {
  const end = base + length;
  const count = v.getUint16(base + 2);
  let best = -1;
  let bestRank = 0;
  for (let i = 0; i < count; i++) {
    const p = base + 4 + i * 8;
    if (p + 8 > end) break;
    const platform = v.getUint16(p);
    const encoding = v.getUint16(p + 2);
    const offset = base + v.getUint32(p + 4);
    if (offset + 4 > end) continue;
    const format = v.getUint16(offset);
    let rank = 0;
    if (format === 12 && (platform === 3 || platform === 0)) rank = 4;
    else if (format === 4 && platform === 3 && encoding === 1) rank = 3;
    else if (format === 4 && platform === 0) rank = 2;
    else if (format === 4 && platform === 3 && encoding === 0) rank = 1;
    if (rank > bestRank) {
      bestRank = rank;
      best = offset;
    }
  }
  if (best < 0) return null;
  if (v.getUint16(best) === 12) {
    const groups = Math.min(v.getUint32(best + 12), Math.floor((end - best - 16) / 12));
    return (cp) => {
      let lo = 0;
      let hi = groups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const p = best + 16 + mid * 12;
        if (cp < v.getUint32(p)) hi = mid - 1;
        else if (cp > v.getUint32(p + 4)) lo = mid + 1;
        else return v.getUint32(p + 8) + (cp - v.getUint32(p));
      }
      return 0;
    };
  }
  const segX2 = v.getUint16(best + 6);
  const endCodes = best + 14;
  const startCodes = endCodes + segX2 + 2;
  const deltas = startCodes + segX2;
  const ranges = deltas + segX2;
  if (ranges + segX2 > v.byteLength) return null;
  const lookup: CmapLookup = (cp) => {
    if (cp > 0xffff) return 0;
    for (let i = 0; i < segX2; i += 2) {
      if (cp > v.getUint16(endCodes + i)) continue;
      const start = v.getUint16(startCodes + i);
      if (cp < start) return 0;
      const ro = v.getUint16(ranges + i);
      if (ro === 0) return (cp + v.getUint16(deltas + i)) & 0xffff;
      const at = ranges + i + ro + (cp - start) * 2;
      if (at + 2 > v.byteLength) return 0;
      const g = v.getUint16(at);
      return g === 0 ? 0 : (g + v.getUint16(deltas + i)) & 0xffff;
    }
    return 0;
  };
  // Symbol fonts (Wingdings) keep their glyphs at U+F000 + code.
  return bestRank === 1 ? (cp) => lookup(cp) || (cp < 0x100 ? lookup(0xf000 + cp) : 0) : lookup;
}

function readName(v: DataView, base: number, length: number, ids: number[]): string {
  const count = v.getUint16(base + 2);
  const strings = base + v.getUint16(base + 4);
  for (const id of ids) {
    let mac = "";
    let win = "";
    for (let i = 0; i < count; i++) {
      const p = base + 6 + i * 12;
      if (p + 12 > base + length) break;
      if (v.getUint16(p + 6) !== id) continue;
      const len = v.getUint16(p + 8);
      const at = strings + v.getUint16(p + 10);
      if (at + len > v.byteLength) continue;
      const platform = v.getUint16(p);
      if (platform === 3 || platform === 0) {
        let s = "";
        for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(v.getUint16(at + k));
        // English (US) wins over a localised name
        if (!win || v.getUint16(p + 4) === 0x409) win = s;
      } else if (platform === 1 && !mac) {
        for (let k = 0; k < len; k++) mac += String.fromCharCode(v.getUint8(at + k));
      }
    }
    if (win || mac) return win || mac;
  }
  return "";
}

/** Reads a .ttf, .otf or one face of a .ttc. Returns null when the data is not a usable font. */
export function parseFont(data: Uint8Array, wantedName?: string): SfntFont | null {
  try {
    if (data.length < 12) return null;
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (tagOf(v, 0) !== "ttcf") return readFace(data, v, 0);
    const faces = Math.min(v.getUint32(8), 64);
    let first: SfntFont | null = null;
    for (let i = 0; i < faces; i++) {
      const face = readFace(data, v, v.getUint32(12 + i * 4));
      if (!face) continue;
      first ??= face;
      if (!wantedName || face.postScriptName !== wantedName) continue;
      first = face;
      break;
    }
    return first && singleFace(first);
  } catch {
    return null; // a truncated or malformed table
  }
}

/** A face of a collection as a font file of its own: that is what a PDF can embed. */
function singleFace(face: SfntFont): SfntFont | null {
  const tables = [...face.tables].map(([tag, t]): [string, Uint8Array] => [
    tag,
    face.data.slice(t.offset, t.offset + t.length),
  ]);
  const data = packSfnt(tables, face.kind === "otf" ? 0x4f54544f : 0x00010000);
  return readFace(data, new DataView(data.buffer), 0);
}

/**
 * True for a CFF table with its own CID numbering (most Chinese and Japanese .otf files): glyph
 * numbers cannot stand for CIDs there, so the font is not embedded.
 */
export function isCidKeyed(cff: Uint8Array): boolean {
  const u16 = (o: number) => (cff[o] << 8) | cff[o + 1];
  const offsetAt = (o: number, size: number) => {
    let v = 0;
    for (let i = 0; i < size; i++) v = v * 256 + cff[o + i];
    return v;
  };
  /** Start of the first object, and the end, of an INDEX. */
  const index = (o: number): { first: number; firstEnd: number; end: number } => {
    const count = u16(o);
    if (count === 0) return { first: o + 2, firstEnd: o + 2, end: o + 2 };
    const size = cff[o + 2];
    const base = o + 2 + (count + 1) * size;
    return {
      first: base + offsetAt(o + 3, size),
      firstEnd: base + offsetAt(o + 3 + size, size),
      end: base + offsetAt(o + 3 + count * size, size),
    };
  };
  const top = index(index(cff[2]).end);
  for (let p = top.first; p < top.firstEnd && p < cff.length; ) {
    const b = cff[p];
    if (b === 12) {
      if (cff[p + 1] === 30) return true; // ROS
      p += 2;
    } else if (b === 28) p += 3;
    else if (b === 29) p += 5;
    else if (b === 30) {
      p++;
      while (p < cff.length && (cff[p] & 0x0f) !== 0x0f && cff[p] >> 4 !== 0x0f) p++;
      p++;
    } else if (b >= 247 && b <= 254) p += 2;
    else p++;
  }
  return false;
}

function readFace(data: Uint8Array, v: DataView, start: number): SfntFont | null {
  const sig = v.getUint32(start);
  // 0x00010000 and "true": TrueType outlines; "OTTO": CFF outlines
  if (sig !== 0x00010000 && sig !== 0x74727565 && sig !== 0x4f54544f) return null;
  const tables = new Map<string, { offset: number; length: number }>();
  const count = v.getUint16(start + 4);
  for (let i = 0; i < count; i++) {
    const p = start + 12 + i * 16;
    const offset = v.getUint32(p + 8);
    const length = v.getUint32(p + 12);
    if (offset + length <= data.length) tables.set(tagOf(v, p), { offset, length });
  }
  const head = tables.get("head");
  const hhea = tables.get("hhea");
  const maxp = tables.get("maxp");
  const hmtx = tables.get("hmtx");
  const cmap = tables.get("cmap");
  if (!head || !hhea || !maxp || !hmtx || !cmap) return null;
  const kind: SfntFont["kind"] = tables.has("glyf") && tables.has("loca") ? "ttf" : "otf";
  if (kind === "otf" && !tables.has("CFF ")) return null; // CFF2, bitmap-only fonts

  const unitsPerEm = v.getUint16(head.offset + 18) || 1000;
  const macStyle = v.getUint16(head.offset + 44);
  const numGlyphs = v.getUint16(maxp.offset + 4);
  const numHMetrics = v.getUint16(hhea.offset + 34);
  const hAsc = v.getInt16(hhea.offset + 4);
  const hDesc = -v.getInt16(hhea.offset + 6);
  const hGap = v.getInt16(hhea.offset + 8);
  let ascent = hAsc;
  let descent = hDesc;
  let lineGap = Math.max(0, hGap);
  let capHeight = 0;
  let bold = (macStyle & 1) !== 0;
  let italic = (macStyle & 2) !== 0;
  let embeddable = true;
  const os2 = tables.get("OS/2");
  if (os2 && os2.length >= 78) {
    const o = os2.offset;
    embeddable = (v.getUint16(o + 8) & 0x0f) !== 0x0002;
    const sel = v.getUint16(o + 62);
    bold = bold || (sel & 0x20) !== 0;
    italic = italic || (sel & 0x01) !== 0;
    const winAsc = v.getUint16(o + 74);
    const winDesc = v.getUint16(o + 76);
    if ((sel & 0x80) !== 0) {
      // USE_TYPO_METRICS
      ascent = v.getInt16(o + 68);
      descent = -v.getInt16(o + 70);
      lineGap = Math.max(0, v.getInt16(o + 72));
    } else if (winAsc + winDesc > 0) {
      // GDI: cell height is winAscent + winDescent, external leading tops it up to hhea's line
      ascent = winAsc;
      descent = winDesc;
      lineGap = Math.max(0, hGap - (winAsc + winDesc - (hAsc + hDesc)));
    }
    if (v.getUint16(o) >= 2 && os2.length >= 90) capHeight = v.getInt16(o + 88);
  }
  const cff = kind === "otf" ? tables.get("CFF ") : undefined;
  if (cff && isCidKeyed(data.subarray(cff.offset, cff.offset + cff.length))) embeddable = false;
  const post = tables.get("post");
  const italicAngle = post ? v.getInt32(post.offset + 4) / 65536 : 0;
  const fixedPitch = post ? v.getUint32(post.offset + 12) !== 0 : false;
  const lookup = readCmap(v, cmap.offset, cmap.length);
  if (!lookup) return null;
  const name = tables.get("name");
  const ps = name ? readName(v, name.offset, name.length, [6]) : "";
  const family = name ? readName(v, name.offset, name.length, [16, 1]) : "";
  const cache = new Map<number, number>();
  return {
    kind,
    data,
    postScriptName: ps || family.replace(/\s+/g, "") || "Font",
    family,
    unitsPerEm,
    ascent: ascent / unitsPerEm,
    descent: descent / unitsPerEm,
    lineGap: lineGap / unitsPerEm,
    capHeight: (capHeight || ascent * 0.72) / unitsPerEm,
    italicAngle,
    bbox: [
      v.getInt16(head.offset + 36),
      v.getInt16(head.offset + 38),
      v.getInt16(head.offset + 40),
      v.getInt16(head.offset + 42),
    ],
    numGlyphs,
    bold,
    italic,
    fixedPitch,
    embeddable,
    glyphOf(cp) {
      const hit = cache.get(cp);
      if (hit !== undefined) return hit;
      const g = lookup(cp);
      const gid = g < numGlyphs ? g : 0;
      cache.set(cp, gid);
      return gid;
    },
    advance(gid) {
      const at = hmtx.offset + Math.max(0, Math.min(gid, numHMetrics - 1)) * 4;
      return at + 2 <= data.length ? v.getUint16(at) / unitsPerEm : 0;
    },
    tables,
  };
}

/** Adds the glyphs that composite glyphs are built from, recursively. */
function closeOverComposites(
  v: DataView,
  glyf: { offset: number; length: number },
  loca: number[],
  used: Set<number>,
): void {
  const queue = [...used];
  while (queue.length > 0) {
    const gid = queue.pop() as number;
    const from = loca[gid];
    const to = loca[gid + 1];
    if (from === undefined || to === undefined || to - from < 10 || to > glyf.length) continue;
    let p = glyf.offset + from;
    const end = glyf.offset + to;
    if (v.getInt16(p) >= 0) continue;
    p += 10;
    while (p + 4 <= end) {
      const flags = v.getUint16(p);
      const part = v.getUint16(p + 2);
      if (!used.has(part) && part < loca.length - 1) {
        used.add(part);
        queue.push(part);
      }
      p += 4 + ((flags & 1) !== 0 ? 4 : 2);
      if ((flags & 0x08) !== 0) p += 2;
      else if ((flags & 0x40) !== 0) p += 4;
      else if ((flags & 0x80) !== 0) p += 8;
      if ((flags & 0x20) === 0) break;
    }
  }
}

function checksum(b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) {
    const word = (b[i] << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0);
    sum = (sum + word) >>> 0;
  }
  return sum;
}

/** Packs tables into a font file. */
export function packSfnt(tables: Array<[string, Uint8Array]>, signature = 0x00010000): Uint8Array {
  const out = [...tables].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const n = out.length;
  const log = Math.floor(Math.log2(n));
  let size = 12 + n * 16;
  for (const [, b] of out) size += (b.length + 3) & ~3;
  const file = new Uint8Array(size);
  const fv = new DataView(file.buffer);
  fv.setUint32(0, signature);
  fv.setUint16(4, n);
  fv.setUint16(6, 16 << log);
  fv.setUint16(8, log);
  fv.setUint16(10, n * 16 - (16 << log));
  let off = 12 + n * 16;
  out.forEach(([tag, b], i) => {
    const p = 12 + i * 16;
    for (let k = 0; k < 4; k++) file[p + k] = tag.charCodeAt(k);
    fv.setUint32(p + 4, checksum(b));
    fv.setUint32(p + 8, off);
    fv.setUint32(p + 12, b.length);
    file.set(b, off);
    off += (b.length + 3) & ~3;
  });
  return file;
}

/** A TrueType file with the outlines of `gids` only; glyph numbers stay the same. */
export function subsetTtf(font: SfntFont, gids: Iterable<number>): Uint8Array {
  const { data, tables } = font;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const head = tables.get("head");
  const glyf = tables.get("glyf");
  const locaT = tables.get("loca");
  if (!head || !glyf || !locaT) throw new Error("not a TrueType font");
  const long = v.getInt16(head.offset + 50) === 1;
  const step = long ? 4 : 2;
  const loca: number[] = [];
  for (let i = 0; i <= font.numGlyphs && (i + 1) * step <= locaT.length; i++) {
    const at = locaT.offset + i * step;
    loca.push(long ? v.getUint32(at) : v.getUint16(at) * 2);
  }
  const used = new Set<number>([0, ...gids]);
  closeOverComposites(v, glyf, loca, used);

  const parts: Uint8Array[] = [];
  const newLoca = new Uint8Array((font.numGlyphs + 1) * 4);
  const lv = new DataView(newLoca.buffer);
  let at = 0;
  for (let gid = 0; gid < font.numGlyphs; gid++) {
    lv.setUint32(gid * 4, at);
    const from = loca[gid];
    const to = loca[gid + 1];
    if (!used.has(gid) || from === undefined || to === undefined) continue;
    if (to <= from || to > glyf.length) continue;
    const padded = new Uint8Array((to - from + 3) & ~3);
    padded.set(data.subarray(glyf.offset + from, glyf.offset + to));
    parts.push(padded);
    at += padded.length;
  }
  lv.setUint32(font.numGlyphs * 4, at);
  const newGlyf = new Uint8Array(at);
  let w = 0;
  for (const p of parts) {
    newGlyf.set(p, w);
    w += p.length;
  }
  const newHead = data.slice(head.offset, head.offset + head.length);
  const hv = new DataView(newHead.buffer);
  hv.setUint32(8, 0); // checkSumAdjustment
  hv.setInt16(50, 1); // long loca

  const out: Array<[string, Uint8Array]> = [
    ["glyf", newGlyf],
    ["head", newHead],
    ["loca", newLoca],
  ];
  for (const tag of ["cvt ", "fpgm", "prep", "hhea", "hmtx", "maxp"]) {
    const e = tables.get(tag);
    if (e) out.push([tag, data.slice(e.offset, e.offset + e.length)]);
  }
  return packSfnt(out);
}

/**
 * Removes the obfuscation Word applies to fonts embedded in a .docx (word/fonts/*.odttf): the
 * first 32 bytes are XORed with the GUID from fontTable.xml, its bytes in reverse order.
 */
export function deobfuscateFont(data: Uint8Array, guid: string): Uint8Array | null {
  const hex = guid.replace(/[^0-9a-fA-F]/g, "");
  if (hex.length !== 32 || data.length < 32) return null;
  const key = new Uint8Array(16);
  for (let i = 0; i < 16; i++) key[i] = Number.parseInt(hex.slice(30 - i * 2, 32 - i * 2), 16);
  const out = data.slice();
  for (let i = 0; i < 32; i++) out[i] ^= key[i % 16];
  return out;
}
