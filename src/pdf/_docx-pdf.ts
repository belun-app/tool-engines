import type { Face, LayoutResult, Op } from "./_docx-layout.js";
/**
 * Writes laid-out pages as a PDF: real text with embedded font subsets and a Unicode map (so it
 * can be selected, copied and searched), pictures, links, bookmarks and document properties.
 * Deflating streams and decoding pictures are injected.
 */
import type { DocxModel, ImageRef } from "./_docx-read.js";
import { type PVal, serialize } from "./_pdf-lib.js";
import { type SfntFont, subsetTtf } from "./_sfnt.js";

export interface Bitmap {
  width: number;
  height: number;
  /** 4 bytes per pixel. */
  rgba: Uint8Array | Uint8ClampedArray;
}

export interface RasterText {
  bitmap: Bitmap;
  /** Offsets of the bitmap's top left corner from the pen position, points, y down. */
  dx: number;
  dy: number;
  w: number;
  h: number;
}

export interface PdfHost {
  /** zlib (RFC 1950) compression. */
  deflate(data: Uint8Array): Promise<Uint8Array>;
  /** Decodes a picture, scaled down to at most maxSide pixels. Null: not a supported format. */
  decodeImage(data: Uint8Array, mime: string, maxSide: number): Promise<Bitmap | null>;
  /** Encodes an opaque picture as JPEG; null when it cannot. */
  encodeJpeg?(b: Bitmap): Promise<Uint8Array | null>;
  /** Draws text that no font covers. */
  drawText(op: Extract<Op, { op: "raster" }>): Promise<RasterText | null>;
}

export interface PdfInput {
  doc: DocxModel;
  layout: LayoutResult;
}

export interface PdfOutput {
  bytes: Uint8Array;
  pages: number;
  /** Pictures that could not be decoded (EMF, WMF, TIFF…). */
  failedImages: number;
}

/* ------------------------------------------------------------------ values */

const num = (v: number): PVal => ({ k: "num", v: Math.round(v * 1000) / 1000 });
const name = (v: string): PVal => ({ k: "name", v });
const ref = (n: number): PVal => ({ k: "ref", n });
const arr = (v: PVal[]): PVal => ({ k: "arr", v });
const bool = (v: boolean): PVal => ({ k: "bool", v });

type DictVal = Extract<PVal, { k: "dict" }>;
const dict = (o: Record<string, PVal | undefined>): DictVal => {
  const m = new Map<string, PVal>();
  for (const [k, v] of Object.entries(o)) if (v !== undefined) m.set(k, v);
  return { k: "dict", v: m };
};
const latin1 = (s: string): Uint8Array => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
};
/** A text string: UTF-16BE with a byte order mark. */
const text = (s: string): PVal => {
  const out = new Uint8Array(2 + s.length * 2);
  out[0] = 0xfe;
  out[1] = 0xff;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[2 + i * 2] = c >> 8;
    out[3 + i * 2] = c & 0xff;
  }
  return { k: "str", v: out };
};
const f = (n: number): string => {
  if (!Number.isFinite(n)) return "0";
  const s = n.toFixed(3).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
};
const hex4 = (n: number): string => n.toString(16).padStart(4, "0").toUpperCase();
const rgb = (c: string): string =>
  [0, 2, 4].map((i) => f((Number.parseInt(c.slice(i, i + 2), 16) || 0) / 255)).join(" ");

/** UTF-16BE code units of a string, as hex. */
const utf16 = (s: string): string => {
  let out = "";
  for (let i = 0; i < s.length; i++) out += hex4(s.charCodeAt(i));
  return out;
};

/* ------------------------------------------------------------------ pictures */

export function imageMime(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return "image/webp";
  const head = String.fromCharCode(...b.subarray(0, 256));
  if (/<svg|<\?xml/i.test(head)) return "image/svg+xml";
  return "";
}

/** Size and channel count of a baseline or progressive JPEG; null when it is neither. */
export function jpegInfo(
  b: Uint8Array,
): { width: number; height: number; channels: number; adobe: boolean; rotated: boolean } | null {
  let p = 2;
  let adobe = false;
  let rotated = false;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) {
      p++;
      continue;
    }
    const m = b[p + 1];
    if (m === 0xff || m === 0xd8 || (m >= 0xd0 && m <= 0xd7)) {
      p += m === 0xff ? 1 : 2;
      continue;
    }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (len < 2) return null;
    if (m === 0xee && b[p + 4] === 0x41 && b[p + 5] === 0x64) adobe = true;
    if (m === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78) {
      rotated = exifOrientation(b.subarray(p + 10, p + 2 + len)) > 1;
    }
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      return {
        height: (b[p + 5] << 8) | b[p + 6],
        width: (b[p + 7] << 8) | b[p + 8],
        channels: b[p + 9],
        adobe,
        rotated,
      };
    }
    if (m === 0xda || m === 0xd9) return null;
    p += 2 + len;
  }
  return null;
}

function exifOrientation(t: Uint8Array): number {
  if (t.length < 14) return 1;
  const le = t[0] === 0x49;
  const u16 = (o: number) => (le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]);
  const u32 = (o: number) => (le ? u16(o) + u16(o + 2) * 65536 : u16(o) * 65536 + u16(o + 2));
  const ifd = u32(4);
  if (ifd + 2 > t.length) return 1;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > t.length) break;
    if (u16(e) === 0x0112) return u16(e + 8);
  }
  return 1;
}

/** Pixels a picture needs for 220 dpi in print (Word's own default), never more than 4000. */
const MAX_DPI = 220;

class Writer {
  objects: Array<PVal | null> = [];
  private images = new Map<string, number | null>();
  private fonts = new Map<Uint8Array, FontUse>();
  private ghost: number | null = null;
  private ghostChars = new Map<string, number>();
  failed = new Set<string>();

  constructor(private host: PdfHost) {}

  add(v: PVal | null = null): number {
    this.objects.push(v);
    return this.objects.length;
  }

  set(n: number, v: PVal): void {
    this.objects[n - 1] = v;
  }

  async stream(d: Record<string, PVal | undefined>, raw: Uint8Array): Promise<PVal> {
    if (raw.length < 64) return { k: "stream", d: dict(d), raw };
    const packed = await this.host.deflate(raw);
    return { k: "stream", d: dict({ ...d, Filter: name("FlateDecode") }), raw: packed };
  }

  /** A decoded picture: lossless, or JPEG when it is a photo and that is far smaller. */
  async bitmap(b: Bitmap, photo = false): Promise<number> {
    const n = b.width * b.height;
    const color = new Uint8Array(n * 3);
    const alpha = new Uint8Array(n);
    let opaque = true;
    let gray = true;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const [r, g, bl, a] = [b.rgba[p], b.rgba[p + 1], b.rgba[p + 2], b.rgba[p + 3]];
      color[i * 3] = r;
      color[i * 3 + 1] = g;
      color[i * 3 + 2] = bl;
      alpha[i] = a;
      if (a !== 255) opaque = false;
      if (r !== g || g !== bl) gray = false;
    }
    let data = color;
    if (gray) {
      data = new Uint8Array(n);
      for (let i = 0; i < n; i++) data[i] = color[i * 3];
    }
    const base = {
      Type: name("XObject"),
      Subtype: name("Image"),
      Width: num(b.width),
      Height: num(b.height),
      BitsPerComponent: num(8),
    };
    let mask: number | undefined;
    if (!opaque) {
      mask = this.add(await this.stream({ ...base, ColorSpace: name("DeviceGray") }, alpha));
    }
    const lossless = await this.stream(
      {
        ...base,
        ColorSpace: name(gray ? "DeviceGray" : "DeviceRGB"),
        SMask: mask ? ref(mask) : undefined,
      },
      data,
    );
    const size = lossless.k === "stream" ? lossless.raw.length : 0;
    if (opaque && this.host.encodeJpeg && (photo || size > 100_000)) {
      const jpeg = await this.host.encodeJpeg(b);
      if (jpeg && jpeg.length < size * (photo ? 1 : 0.4)) {
        return this.add({
          k: "stream",
          d: dict({ ...base, ColorSpace: name("DeviceRGB"), Filter: name("DCTDecode") }),
          raw: jpeg,
        });
      }
    }
    return this.add(lossless);
  }

  async image(key: string, data: Uint8Array | undefined, ptSide: number): Promise<number | null> {
    const hit = this.images.get(key);
    if (hit !== undefined) return hit;
    let obj: number | null = null;
    if (data) {
      const mime = imageMime(data);
      const maxSide = Math.min(4000, Math.max(64, Math.ceil((ptSide / 72) * MAX_DPI)));
      if (mime === "image/jpeg") {
        const info = jpegInfo(data);
        // a JPEG goes in as it is, unless it is turned, CMYK or far larger than the print needs
        if (
          info &&
          !info.rotated &&
          (info.channels === 3 || info.channels === 1) &&
          Math.max(info.width, info.height) <= maxSide * 1.6
        ) {
          obj = this.add({
            k: "stream",
            d: dict({
              Type: name("XObject"),
              Subtype: name("Image"),
              Width: num(info.width),
              Height: num(info.height),
              BitsPerComponent: num(8),
              ColorSpace: name(info.channels === 1 ? "DeviceGray" : "DeviceRGB"),
              Filter: name("DCTDecode"),
            }),
            raw: data,
          });
        }
      }
      if (obj === null && mime) {
        const b = await this.host.decodeImage(data, mime, maxSide);
        if (b && b.width > 0 && b.height > 0) obj = await this.bitmap(b, mime === "image/jpeg");
      }
    }
    if (obj === null) this.failed.add(key);
    this.images.set(key, obj);
    return obj;
  }

  /** One PDF font per font file: a family stretched to several widths shares it. */
  font(face: Face): FontUse {
    let u = this.fonts.get(face.font.data);
    if (!u) {
      u = { font: face.font, obj: this.add(), chars: new Map(), res: `F${this.fonts.size + 1}` };
      this.fonts.set(face.font.data, u);
    }
    return u;
  }

  /** Codes of characters in the invisible font that gives drawn text its characters. */
  ghostCodes(chars: string[]): number[] {
    this.ghost ??= this.add();
    return chars.map((ch) => {
      let cid = this.ghostChars.get(ch);
      if (cid === undefined) {
        cid = Math.min(0xffff, this.ghostChars.size + 1);
        this.ghostChars.set(ch, cid);
      }
      return cid;
    });
  }

  async finishFonts(): Promise<void> {
    let i = 0;
    for (const u of this.fonts.values()) await this.writeFont(u, i++);
    if (this.ghost !== null) await this.writeGhost(this.ghost);
  }

  private async writeGhost(obj: number): Promise<void> {
    // every character is a letter of a font that is in the file anyway, so this one counts as
    // embedded too; a blank one would not do, Chrome leaves out text without a size
    const donor = [...this.fonts.values()].find((u) => u.font.kind === "ttf")?.font;
    let file: number | undefined;
    let glyphs: PVal = name("Identity");
    if (donor) {
      const gid = donor.glyphOf(0x6e) || donor.glyphOf(0x43d) || Math.min(1, donor.numGlyphs - 1);
      const program = subsetTtf(donor, [gid]);
      file = this.add(await this.stream({ Length1: num(program.length) }, program));
      const map = new Uint8Array((this.ghostChars.size + 1) * 2);
      for (let i = 2; i < map.length; i += 2) {
        map[i] = gid >> 8;
        map[i + 1] = gid & 0xff;
      }
      glyphs = ref(this.add(await this.stream({}, map)));
    }
    const chars = [...this.ghostChars].map(([ch, cid]) => [hex4(cid), utf16(ch)]);
    const cmap = this.add(await this.stream({}, latin1(toUnicode(chars))));
    const base = "HIDDEN+Belun-Ghost";
    const desc = this.add(
      dict({
        Type: name("FontDescriptor"),
        FontName: name(base),
        Flags: num(4),
        FontBBox: arr([num(0), num(-200), num(1000), num(800)]),
        ItalicAngle: num(0),
        Ascent: num(800),
        Descent: num(-200),
        CapHeight: num(700),
        StemV: num(80),
        FontFile2: file ? ref(file) : undefined,
      }),
    );
    const cid = this.add(
      dict({
        Type: name("Font"),
        Subtype: name("CIDFontType2"),
        BaseFont: name(base),
        CIDSystemInfo: systemInfo(),
        FontDescriptor: ref(desc),
        DW: num(500),
        CIDToGIDMap: glyphs,
      }),
    );
    this.set(
      obj,
      dict({
        Type: name("Font"),
        Subtype: name("Type0"),
        BaseFont: name(base),
        Encoding: name("Identity-H"),
        DescendantFonts: arr([ref(cid)]),
        ToUnicode: ref(cmap),
      }),
    );
  }

  private async writeFont(u: FontUse, index: number): Promise<void> {
    const { font } = u;
    const gids = [...u.chars.keys()].sort((a, b) => a - b);
    const otf = font.kind === "otf";
    // six letters and a plus sign mark a subset
    let tag = "";
    for (let i = 0, n = index * 7919 + gids.length * 31 + 1234567; i < 6; i++) {
      tag += String.fromCharCode(65 + (n % 26));
      n = Math.floor(n / 26) + i * 3;
    }
    const clean = font.postScriptName.replace(/[^A-Za-z0-9-]/g, "") || "Font";
    const base = otf ? clean : `${tag}+${clean}`;
    const program = otf ? font.data : subsetTtf(font, gids);
    const file = this.add(
      await this.stream(
        otf ? { Subtype: name("OpenType") } : { Length1: num(program.length) },
        program,
      ),
    );
    const k = 1000 / font.unitsPerEm;
    const flags = (font.fixedPitch ? 1 : 0) | 4 | (font.italic || font.italicAngle !== 0 ? 64 : 0);
    const desc = this.add(
      dict({
        Type: name("FontDescriptor"),
        FontName: name(base),
        Flags: num(flags),
        FontBBox: arr(font.bbox.map((v) => num(v * k))),
        ItalicAngle: num(font.italicAngle),
        Ascent: num(font.ascent * 1000),
        Descent: num(-font.descent * 1000),
        CapHeight: num(font.capHeight * 1000),
        StemV: num(font.bold ? 140 : 80),
        [otf ? "FontFile3" : "FontFile2"]: ref(file),
      }),
    );
    const widths: PVal[] = [];
    for (let i = 0; i < gids.length; ) {
      let j = i;
      while (j + 1 < gids.length && gids[j + 1] === gids[j] + 1) j++;
      widths.push(num(gids[i]), arr(gids.slice(i, j + 1).map((g) => num(font.advance(g) * 1000))));
      i = j + 1;
    }
    const cid = this.add(
      dict({
        Type: name("Font"),
        Subtype: name(otf ? "CIDFontType0" : "CIDFontType2"),
        BaseFont: name(base),
        CIDSystemInfo: systemInfo(),
        FontDescriptor: ref(desc),
        DW: num(1000),
        W: arr(widths),
        CIDToGIDMap: otf ? undefined : name("Identity"),
      }),
    );
    const cmap = this.add(
      await this.stream(
        {},
        latin1(toUnicode(gids.map((g) => [hex4(g), utf16(u.chars.get(g) ?? " ")]))),
      ),
    );
    this.set(
      u.obj,
      dict({
        Type: name("Font"),
        Subtype: name("Type0"),
        BaseFont: name(base),
        Encoding: name("Identity-H"),
        DescendantFonts: arr([ref(cid)]),
        ToUnicode: ref(cmap),
      }),
    );
  }

  fontResources(): DictVal {
    const out: Record<string, PVal> = {};
    for (const u of this.fonts.values()) out[u.res] = ref(u.obj);
    if (this.ghost !== null) out.G0 = ref(this.ghost);
    return dict(out);
  }
}

interface FontUse {
  font: SfntFont;
  obj: number;
  /** Glyph number and the text it stands for. */
  chars: Map<number, string>;
  res: string;
}

const systemInfo = (): PVal =>
  dict({
    Registry: { k: "str", v: latin1("Adobe") },
    Ordering: { k: "str", v: latin1("Identity") },
    Supplement: num(0),
  });

function toUnicode(chars: string[][]): string {
  let out =
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n" +
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" +
    "/CMapName /Adobe-Identity-UCS def /CMapType 2 def\n" +
    "1 begincodespacerange <0000> <FFFF> endcodespacerange\n";
  for (let i = 0; i < chars.length; i += 100) {
    const part = chars.slice(i, i + 100);
    out += `${part.length} beginbfchar\n${part.map(([g, u]) => `<${g}> <${u}>`).join("\n")}\nendbfchar\n`;
  }
  return `${out}endcmap CMapName currentdict /CMap defineresource pop end end`;
}

/* ------------------------------------------------------------------ pages */

const dashOf = (dash: string, width: number): string =>
  dash === "dashed"
    ? `[${f(Math.max(2, width * 4))} ${f(Math.max(1.5, width * 2))}] 0 d`
    : dash === "dotted"
      ? `[${f(Math.max(0.6, width))} ${f(Math.max(1, width * 1.5))}] 0 d`
      : "[] 0 d";

/** Glyph strings with the extra width that justification gives to spaces. */
function showText(op: Extract<Op, { op: "text" }>): string {
  const chars = [...op.text];
  if (op.wordSpace === 0) return `<${op.gids.map(hex4).join("")}> Tj`;
  const unit = (op.size * op.scale) / 1000;
  const back = f(-op.wordSpace / unit);
  let out = "[<";
  op.gids.forEach((g, i) => {
    out += hex4(g);
    if (chars[i] === " " && i < op.gids.length - 1) out += `>${back}<`;
  });
  return `${out}>] TJ`.replace(/<>/g, "");
}

/** Writes one PDF from one or several laid-out documents, in order. */
export async function writePdf(inputs: PdfInput[], host: PdfHost): Promise<PdfOutput> {
  const w = new Writer(host);
  const catalog = w.add();
  const pagesObj = w.add();
  const pageObjs: number[] = [];
  const pageHeights: number[] = [];
  for (const { layout } of inputs) {
    for (const p of layout.pages) {
      pageObjs.push(w.add());
      pageHeights.push(p.height);
    }
  }

  // a picture used twice is decoded once, for its largest size
  const sides = new Map<string, number>();
  let from = 0;
  for (const { layout } of inputs) {
    for (const p of layout.pages) {
      for (const o of p.ops) {
        if (o.op !== "image") continue;
        const key = `${from}|${o.image.part}`;
        sides.set(key, Math.max(sides.get(key) ?? 0, fullSide(o)));
      }
    }
    from += layout.pages.length;
  }

  const fonts = w.add();
  const rasterCache = new Map<string, { res: string; obj: number; r: RasterText } | null>();
  let pageIndex = 0;
  let docStart = 0;
  for (const { doc, layout } of inputs) {
    for (const page of layout.pages) {
      const H = page.height;
      let out = "";
      let color = "";
      /** The pictures of this page only: a page should not bring along those of the others. */
      const xobjects: Record<string, PVal> = {};
      const annots: PVal[] = [];
      const fill = (c: string) => {
        if (c !== color) {
          out += `${rgb(c)} rg\n`;
          color = c;
        }
      };
      for (const o of page.ops) {
        switch (o.op) {
          case "rect": {
            fill(o.color);
            out += `${f(o.x)} ${f(H - o.y - o.h)} ${f(o.w)} ${f(o.h)} re f\n`;
            break;
          }
          case "line":
            out +=
              `${f(o.width)} w ${dashOf(o.dash, o.width)} ${rgb(o.color)} RG ` +
              `${f(o.x1)} ${f(H - o.y1)} m ${f(o.x2)} ${f(H - o.y2)} l S\n`;
            break;
          case "text": {
            const u = w.font(o.face);
            const chars = [...o.text];
            o.gids.forEach((g, i) => {
              if (!u.chars.has(g)) u.chars.set(g, chars[i] ?? " ");
            });
            fill(o.color);
            const skew = o.face.fakeItalic ? 0.21 : 0;
            out += "BT ";
            out += `/${u.res} ${f(o.size)} Tf `;
            if (o.scale !== 1) out += `${f(o.scale * 100)} Tz `;
            if (o.charSpace !== 0) out += `${f(o.charSpace / o.scale)} Tc `;
            if (o.face.fakeBold) {
              out += `2 Tr ${f(o.size / 30)} w ${rgb(o.color)} RG `;
            }
            out += `1 0 ${f(skew)} 1 ${f(o.x)} ${f(H - o.y)} Tm ${showText(o)}`;
            if (o.scale !== 1) out += " 100 Tz";
            if (o.charSpace !== 0) out += " 0 Tc";
            if (o.face.fakeBold) out += " 0 Tr";
            out += " ET\n";
            break;
          }
          case "raster": {
            const key = `${o.text}|${f(o.size)}|${o.bold}|${o.italic}|${o.color}|${o.lang}`;
            let hit = rasterCache.get(key);
            if (hit === undefined) {
              const r = await host.drawText(o).catch(() => null);
              if (r) {
                const res = `T${rasterCache.size}`;
                hit = { res, obj: await w.bitmap(r.bitmap), r };
              } else hit = null;
              rasterCache.set(key, hit);
            }
            if (hit) {
              const { r, res } = hit;
              xobjects[res] = ref(hit.obj);
              out += `q ${f(r.w)} 0 0 ${f(r.h)} ${f(o.x + r.dx)} ${f(H - o.y - r.dy - r.h)} cm /${res} Do Q\n`;
            }
            // the letters themselves, invisible, so the text can be found and copied
            // readers of a PDF expect characters in the order they are seen, left to right
            const chars = [...o.text];
            const codes = w.ghostCodes(o.rtl ? chars.reverse() : chars);
            const tz = (o.w / (Math.max(1, codes.length) * 0.5 * o.size)) * 100;
            out += `BT 3 Tr /G0 ${f(o.size)} Tf ${f(tz)} Tz 1 0 0 1 ${f(o.x)} ${f(H - o.y)} Tm <${codes.map(hex4).join("")}> Tj 100 Tz 0 Tr ET\n`;
            break;
          }
          case "image":
            out += await drawImage(w, doc, o, H, xobjects, docStart, sides);
            break;
          case "link": {
            const rect = arr([num(o.x), num(H - o.y - o.h), num(o.x + o.w), num(H - o.y)]);
            const common = {
              Type: name("Annot"),
              Subtype: name("Link"),
              Rect: rect,
              Border: arr([num(0), num(0), num(0)]),
            };
            if (o.href.startsWith("#")) {
              const d = layout.dests.get(o.href.slice(1));
              if (!d) break;
              annots.push(
                dict({
                  ...common,
                  Dest: arr([
                    ref(pageObjs[docStart + d.page]),
                    name("XYZ"),
                    { k: "null" },
                    num(pageHeights[docStart + d.page] - d.y),
                    { k: "null" },
                  ]),
                }),
              );
            } else {
              annots.push(
                dict({
                  ...common,
                  A: dict({
                    S: name("URI"),
                    URI: { k: "str", v: new TextEncoder().encode(o.href) },
                  }),
                }),
              );
            }
            break;
          }
        }
      }
      const content = w.add(await w.stream({}, latin1(out)));
      w.set(
        pageObjs[pageIndex],
        dict({
          Type: name("Page"),
          Parent: ref(pagesObj),
          MediaBox: arr([num(0), num(0), num(page.width), num(H)]),
          Resources: dict({
            Font: ref(fonts),
            XObject: Object.keys(xobjects).length > 0 ? dict(xobjects) : undefined,
          }),
          Contents: ref(content),
          Annots: annots.length > 0 ? arr(annots) : undefined,
        }),
      );
      pageIndex++;
    }
    docStart += layout.pages.length;
  }

  await w.finishFonts();
  w.set(fonts, w.fontResources());
  w.set(
    pagesObj,
    dict({
      Type: name("Pages"),
      Count: num(pageObjs.length),
      Kids: arr(pageObjs.map(ref)),
    }),
  );
  const outlines = writeOutline(w, inputs, pageObjs, pageHeights);
  const title = inputs.length === 1 ? inputs[0].doc.title : "";
  const xmp = title ? w.add(xmpMetadata(title, inputs[0].doc.author)) : undefined;
  w.set(
    catalog,
    dict({
      Type: name("Catalog"),
      Pages: ref(pagesObj),
      Outlines: outlines ? ref(outlines) : undefined,
      Metadata: xmp ? ref(xmp) : undefined,
      ViewerPreferences: title ? dict({ DisplayDocTitle: bool(true) }) : undefined,
    }),
  );
  return { bytes: serialize(w.objects), pages: pageObjs.length, failedImages: w.failed.size };
}

/** Longer side of the whole picture on the page, the cropped-off part included. */
function fullSide(o: Extract<Op, { op: "image" }>): number {
  const [l, t, r, b] = o.image.crop;
  return Math.max(o.w / Math.max(0.01, 1 - l - r), o.h / Math.max(0.01, 1 - t - b));
}

async function drawImage(
  w: Writer,
  doc: DocxModel,
  o: Extract<Op, { op: "image" }>,
  H: number,
  xobjects: Record<string, PVal>,
  docIndex: number,
  sides: Map<string, number>,
): Promise<string> {
  const { image } = o;
  const [l, t, r, b] = image.crop;
  const kw = Math.max(0.01, 1 - l - r);
  const kh = Math.max(0.01, 1 - t - b);
  const key = `${docIndex}|${image.part}`;
  const obj = await w.image(key, doc.media.get(image.part), sides.get(key) ?? fullSide(o));
  if (obj === null) return placeholder(o, H);
  const res = `I${obj}`;
  xobjects[res] = ref(obj);
  let out = "q ";
  if (image.rotate % 360 !== 0) {
    const a = (-image.rotate * Math.PI) / 180;
    const cx = o.x + o.w / 2;
    const cy = H - o.y - o.h / 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    out += `${f(c)} ${f(s)} ${f(-s)} ${f(c)} ${f(cx - c * cx + s * cy)} ${f(cy - s * cx - c * cy)} cm `;
  }
  if (l + t + r + b > 0) out += `${f(o.x)} ${f(H - o.y - o.h)} ${f(o.w)} ${f(o.h)} re W n `;
  const fw = o.w / kw;
  const fh = o.h / kh;
  out += `${f(fw)} 0 0 ${f(fh)} ${f(o.x - l * fw)} ${f(H - o.y - o.h - b * fh)} cm /${res} Do Q\n`;
  return out;
}

/** A thin frame where a picture could not be read, so the gap is not silent. */
function placeholder(
  o: { x: number; y: number; w: number; h: number; image: ImageRef },
  H: number,
): string {
  return (
    `q 0.5 w 0.7 0.7 0.7 RG [3 3] 0 d ${f(o.x)} ${f(H - o.y - o.h)} ${f(o.w)} ${f(o.h)} re S ` +
    `${f(o.x)} ${f(H - o.y - o.h)} m ${f(o.x + o.w)} ${f(H - o.y)} l S Q\n`
  );
}

/** Bookmarks from the headings, nested by level. */
function writeOutline(
  w: Writer,
  inputs: PdfInput[],
  pageObjs: number[],
  heights: number[],
): number | null {
  interface Item {
    level: number;
    title: string;
    page: number;
    y: number;
    kids: Item[];
    obj: number;
  }
  const roots: Item[] = [];
  let start = 0;
  for (const { layout } of inputs) {
    const path: Item[] = [];
    for (const h of layout.headings) {
      const item: Item = {
        level: h.level,
        title: h.text.slice(0, 200),
        page: start + h.page,
        y: h.y,
        kids: [],
        obj: 0,
      };
      while (path.length > 0 && path[path.length - 1].level >= h.level) path.pop();
      (path.length > 0 ? path[path.length - 1].kids : roots).push(item);
      path.push(item);
    }
    start += layout.pages.length;
  }
  if (roots.length === 0) return null;
  const root = w.add();
  const assign = (items: Item[]): void => {
    for (const i of items) {
      i.obj = w.add();
      assign(i.kids);
    }
  };
  assign(roots);
  const count = (items: Item[]): number => items.reduce((s, i) => s + 1 + count(i.kids), 0);
  const write = (items: Item[], parent: number): void => {
    items.forEach((i, n) => {
      w.set(
        i.obj,
        dict({
          Title: text(i.title),
          Parent: ref(parent),
          Prev: n > 0 ? ref(items[n - 1].obj) : undefined,
          Next: n + 1 < items.length ? ref(items[n + 1].obj) : undefined,
          First: i.kids.length > 0 ? ref(i.kids[0].obj) : undefined,
          Last: i.kids.length > 0 ? ref(i.kids[i.kids.length - 1].obj) : undefined,
          Count: i.kids.length > 0 ? num(-count(i.kids)) : undefined,
          Dest: arr([
            ref(pageObjs[i.page]),
            name("XYZ"),
            { k: "null" },
            num(heights[i.page] - i.y),
            { k: "null" },
          ]),
        }),
      );
      write(i.kids, i.obj);
    });
  };
  write(roots, root);
  w.set(
    root,
    dict({
      Type: name("Outlines"),
      First: ref(roots[0].obj),
      Last: ref(roots[roots.length - 1].obj),
      Count: num(roots.length),
    }),
  );
  return root;
}

const escapeXml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function xmpMetadata(title: string, author: string): PVal {
  const creator = author
    ? `<dc:creator><rdf:Seq><rdf:li>${escapeXml(author)}</rdf:li></rdf:Seq></dc:creator>`
    : "";
  const xml = [
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(title)}</rdf:li></rdf:Alt></dc:title>`,
    creator,
    "</rdf:Description></rdf:RDF></x:xmpmeta>",
    '<?xpacket end="w"?>',
  ].join("\n");
  return {
    k: "stream",
    d: dict({ Type: name("Metadata"), Subtype: name("XML") }),
    raw: new TextEncoder().encode(xml),
  };
}
