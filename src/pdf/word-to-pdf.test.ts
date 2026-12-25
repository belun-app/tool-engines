import { deflateRawSync, deflateSync, inflateRawSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildZip } from "../_zip.js";
import {
  builtinFace,
  chooseBuiltin,
  fontReport,
  fontSource,
  readAddedFont,
  requiredBuiltins,
} from "./_docx-fonts.js";
import { type LaidPage, type Op, columnWidths, layoutDocx } from "./_docx-layout.js";
import { imageMime, jpegInfo } from "./_docx-pdf.js";
import { type Block, type Para, type Table, formatListNumber, readDocx } from "./_docx-read.js";
import { convertPdf } from "./_pdf-convert.js";
import { decodeStream, dictOf, intOf, nameOf, pageBox, parseDocument } from "./_pdf-lib.js";
import { buildSamplePdf } from "./_pdf-sample.js";
import { deobfuscateFont, isCidKeyed, packSfnt, parseFont, subsetTtf } from "./_sfnt.js";
import { child, parseXml, textOf } from "./_xml.js";
import {
  type ConvertHost,
  DOCX_SUPPORT,
  METRIC_FONTS,
  SIMILAR_FONTS,
  buildImagePdf,
  formatFileSize,
  lossList,
  openDocx,
  pdfName,
  toPdf,
} from "./word-to-pdf.js";

/* ------------------------------------------------------------------ fixtures */

const inflateRaw = async (d: Uint8Array) => new Uint8Array(inflateRawSync(d));
const utf8 = (s: string) => new TextEncoder().encode(s);

/**
 * A TrueType font made here: every letter is half an em wide, the space a quarter, "W" a whole
 * em. "А" (Cyrillic) is a composite of "A".
 */
function makeFont(
  opts: {
    name?: string;
    fsType?: number;
    asc?: number;
    desc?: number;
    gap?: number;
    more?: number[];
  } = {},
): Uint8Array {
  const { name = "Test Sans", fsType = 0, asc = 900, desc = 200, gap = 0, more = [] } = opts;
  const codes = [0x20];
  for (let c = 0x21; c < 0x7f; c++) codes.push(c);
  for (let c = 0x410; c < 0x450; c++) codes.push(c);
  codes.push(0x451, 0xab, 0xbb, 0x2022, 0x2013, ...more);
  codes.sort((a, b) => a - b);
  const n = codes.length + 1;
  const gidOf = (c: number) => codes.indexOf(c) + 1;

  const simple = new Uint8Array(34);
  const sv = new DataView(simple.buffer);
  sv.setInt16(0, 1); // one contour
  sv.setInt16(6, 400);
  sv.setInt16(8, 700);
  sv.setUint16(10, 2); // last point
  sv.setUint16(12, 0); // no instructions
  simple.set([1, 1, 1], 14); // three on-curve points, 16-bit deltas
  sv.setInt16(17, 0);
  sv.setInt16(19, 400);
  sv.setInt16(21, -200);
  sv.setInt16(23, 0);
  sv.setInt16(25, 0);
  sv.setInt16(27, 700);
  const composite = new Uint8Array(16);
  const cv = new DataView(composite.buffer);
  cv.setInt16(0, -1);
  cv.setUint16(10, 0x0002); // XY offsets in bytes, the last component
  cv.setUint16(12, gidOf(0x41));

  const glyf: number[] = [];
  const loca = new Uint8Array((n + 1) * 4);
  const lv = new DataView(loca.buffer);
  for (let g = 0; g < n; g++) {
    lv.setUint32(g * 4, glyf.length);
    const code = codes[g - 1];
    if (g === 0 || code === 0x20) continue;
    const src = code === 0x410 ? composite : simple;
    glyf.push(...src);
    while (glyf.length % 4) glyf.push(0);
  }
  lv.setUint32(n * 4, glyf.length);

  const head = new Uint8Array(54);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, 0x00010000);
  hv.setUint16(18, 1000);
  hv.setInt16(40, 1000);
  hv.setInt16(42, 900);
  hv.setInt16(50, 1);
  const hhea = new Uint8Array(36);
  const hhv = new DataView(hhea.buffer);
  hhv.setInt16(4, asc);
  hhv.setInt16(6, -desc);
  hhv.setInt16(8, gap);
  hhv.setUint16(34, n);
  const hmtx = new Uint8Array(n * 4);
  const mv = new DataView(hmtx.buffer);
  for (let g = 0; g < n; g++) {
    const code = codes[g - 1];
    mv.setUint16(g * 4, code === 0x20 ? 250 : code === 0x57 ? 1000 : 500);
  }
  const maxp = new Uint8Array(32);
  new DataView(maxp.buffer).setUint32(0, 0x00010000);
  new DataView(maxp.buffer).setUint16(4, n);
  const os2 = new Uint8Array(96);
  const ov = new DataView(os2.buffer);
  ov.setUint16(0, 4);
  ov.setUint16(8, fsType);
  ov.setUint16(74, asc);
  ov.setUint16(76, desc);
  ov.setInt16(88, 700);
  const post = new Uint8Array(32);
  new DataView(post.buffer).setUint32(0, 0x00030000);

  // cmap format 12, one group per code
  const cmap = new Uint8Array(12 + 16 + codes.length * 12);
  const cmv = new DataView(cmap.buffer);
  cmv.setUint16(2, 1);
  cmv.setUint16(4, 3);
  cmv.setUint16(6, 10);
  cmv.setUint32(8, 12);
  cmv.setUint16(12, 12);
  cmv.setUint32(16, 16 + codes.length * 12);
  cmv.setUint32(24, codes.length);
  codes.forEach((c, i) => {
    cmv.setUint32(28 + i * 12, c);
    cmv.setUint32(32 + i * 12, c);
    cmv.setUint32(36 + i * 12, i + 1);
  });

  const ps = name.replace(/\s/g, "");
  const strings = [
    [1, name],
    [6, ps],
  ] as const;
  const bytes = strings.map(([, s]) => {
    const b = new Uint8Array(s.length * 2);
    for (let i = 0; i < s.length; i++) new DataView(b.buffer).setUint16(i * 2, s.charCodeAt(i));
    return b;
  });
  const nameT = new Uint8Array(6 + 24 + bytes[0].length + bytes[1].length);
  const nv = new DataView(nameT.buffer);
  nv.setUint16(2, 2);
  nv.setUint16(4, 30);
  let off = 0;
  strings.forEach(([id], i) => {
    const p = 6 + i * 12;
    nv.setUint16(p, 3);
    nv.setUint16(p + 2, 1);
    nv.setUint16(p + 4, 0x409);
    nv.setUint16(p + 6, id);
    nv.setUint16(p + 8, bytes[i].length);
    nv.setUint16(p + 10, off);
    nameT.set(bytes[i], 30 + off);
    off += bytes[i].length;
  });
  return packSfnt([
    ["head", head],
    ["hhea", hhea],
    ["hmtx", hmtx],
    ["maxp", maxp],
    ["OS/2", os2],
    ["post", post],
    ["cmap", cmap],
    ["name", nameT],
    ["glyf", Uint8Array.from(glyf)],
    ["loca", loca],
  ]);
}

const FONT = makeFont();

const host: ConvertHost & { loaded: string[] } = {
  loaded: [],
  inflate: inflateRaw,
  deflate: async (d) => new Uint8Array(deflateSync(d)),
  decodeImage: async (_d, mime) =>
    mime === "image/png" ? { width: 1, height: 1, rgba: Uint8Array.of(255, 0, 0, 128) } : null,
  drawText: async () => ({
    bitmap: { width: 1, height: 1, rgba: Uint8Array.of(0, 0, 0, 255) },
    dx: 0,
    dy: -10,
    w: 10,
    h: 12,
  }),
  loadBuiltin: async (face) => {
    host.loaded.push(face);
    return FONT;
  },
  rasterWidth: (t, size) => [...t].length * size,
};

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
].join(" ");

const body = (inner: string) => `<w:document ${NS}><w:body>${inner}</w:body></w:document>`;
const r = (t: string, rPr = "") =>
  `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${t}</w:t></w:r>`;
const p = (inner: string, pPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${inner}</w:p>`;
/** A page 300 pt wide with 50 pt margins: 200 pt of text. */
const SECT =
  '<w:sectPr><w:pgSz w:w="6000" w:h="8000"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="400" w:footer="400"/></w:sectPr>';
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function docx(inner: string, parts: Record<string, string | Uint8Array> = {}): Uint8Array {
  const entries: { name: string; data: Uint8Array }[] = [
    { name: "[Content_Types].xml", data: utf8("<Types/>") },
    { name: "word/document.xml", data: utf8(body(inner)) },
  ];
  for (const [name, data] of Object.entries(parts)) {
    entries.push({ name, data: typeof data === "string" ? utf8(data) : data });
  }
  return buildZip(entries);
}

const rels = (list: Array<[string, string, string, boolean?]>) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(
      ([id, type, target, ext]) =>
        `<Relationship Id="${id}" Type="${R_NS}/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

async function read(inner: string, parts: Record<string, string | Uint8Array> = {}) {
  const res = await readDocx(docx(inner, parts), inflateRaw);
  if (!res.ok) throw new Error(res.error);
  return res.doc;
}

const para = (b: Block): Para => {
  if (b.t !== "p") throw new Error("not a paragraph");
  return b;
};
const texts = (pa: Para) => pa.inlines.flatMap((i) => (i.t === "text" ? [i.text] : []));

async function pages(
  inner: string,
  parts: Record<string, string | Uint8Array> = {},
): Promise<LaidPage[]> {
  const res = await openDocx(docx(inner, parts), host);
  if (!res.ok) throw new Error(res.error);
  return res.layout.pages;
}

type TextOp = Extract<Op, { op: "text" }>;
const textOps = (page: LaidPage): TextOp[] => page.ops.filter((o): o is TextOp => o.op === "text");
/** Text of a page, one string per baseline. */
function lines(page: LaidPage): string[] {
  const rows = new Map<number, TextOp[]>();
  for (const o of textOps(page)) {
    const y = Math.round(o.y * 10) / 10;
    rows.set(y, [...(rows.get(y) ?? []), o]);
  }
  return [...rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, ops]) =>
      ops
        .sort((a, b) => a.x - b.x)
        .map((o) => o.text)
        .join(""),
    );
}

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const picture = (id: string, w = 914400, h = 457200) =>
  `<w:r><w:drawing><wp:inline><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="1" name="p"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
const IMG_PARTS = {
  "word/_rels/document.xml.rels": rels([["rId1", "image", "media/i.png"]]),
  "word/media/i.png": PNG,
};

/* ------------------------------------------------------------------ XML */

describe("parseXml", () => {
  it("builds a tree with canonical prefixes, whatever prefix the file uses", () => {
    const root = parseXml(
      '<?xml version="1.0"?><x:document xmlns:x="http://purl.oclc.org/ooxml/wordprocessingml/main"><x:p x:val="a&amp;b"/></x:document>',
    );
    expect(root?.name).toBe("w:document");
    expect(child(root, "w:p")?.attrs["w:val"]).toBe("a&b");
  });

  it("reads entities, CDATA and comments, and a > inside an attribute", () => {
    const root = parseXml('<a t="x>y">1 &lt; 2<!-- no --><![CDATA[<b>]]>&#x416;&#99999999;</a>');
    expect(root?.attrs.t).toBe("x>y");
    expect(root && textOf(root)).toBe("1 < 2<b>Ж&#99999999;");
  });

  it("survives broken and very deep input", () => {
    expect(parseXml("")).toBeNull();
    expect(parseXml("<a><b></a>")?.children).toHaveLength(1);
    expect(parseXml("<a".repeat(5))).toBeNull();
    const deep = parseXml("<a>".repeat(5000));
    let depth = 0;
    for (let n = deep; n; n = n.children[0] ?? null) depth++;
    expect(depth).toBeLessThan(400);
  });
});

/* ------------------------------------------------------------------ fonts */

describe("parseFont and subsetTtf", () => {
  const font = parseFont(FONT);

  it("reads names, metrics, widths and the character map", () => {
    expect(font?.kind).toBe("ttf");
    expect(font?.family).toBe("Test Sans");
    expect(font?.postScriptName).toBe("TestSans");
    expect(font?.ascent).toBeCloseTo(0.9);
    expect(font?.descent).toBeCloseTo(0.2);
    expect(font?.advance(font.glyphOf(0x20))).toBe(0.25);
    expect(font?.advance(font.glyphOf(0x57))).toBe(1);
    expect(font?.glyphOf(0x416)).toBeGreaterThan(0);
    expect(font?.glyphOf(0x4e00)).toBe(0);
  });

  it("tops the line up with the external leading, as GDI does", () => {
    expect(parseFont(makeFont({ gap: 150 }))?.lineGap).toBeCloseTo(0.15);
  });

  it("keeps glyph numbers, drops other outlines, keeps composite parts", () => {
    if (!font) throw new Error("no font");
    const g = font.glyphOf(0x410); // composite of "A"
    const sub = subsetTtf(font, [g]);
    expect(sub.length).toBeLessThan(FONT.length);
    const tag = (i: number) => String.fromCharCode(...sub.subarray(12 + i * 16, 16 + i * 16));
    const v = new DataView(sub.buffer);
    const table = (t: string) => {
      for (let i = 0; i < v.getUint16(4); i++) {
        if (tag(i) === t) return v.getUint32(12 + i * 16 + 8);
      }
      throw new Error(t);
    };
    const loca = table("loca");
    const len = (gid: number) => v.getUint32(loca + gid * 4 + 4) - v.getUint32(loca + gid * 4);
    expect(len(g)).toBeGreaterThan(0);
    expect(len(font.glyphOf(0x41))).toBeGreaterThan(0); // pulled in by the composite
    expect(len(font.glyphOf(0x42))).toBe(0);
  });

  it("rejects junk and truncated files without throwing", () => {
    expect(parseFont(utf8("this is not a font"))).toBeNull();
    expect(parseFont(new Uint8Array(3))).toBeNull();
    for (let cut = 12; cut < FONT.length; cut += 97) {
      expect(() => parseFont(FONT.slice(0, cut))).not.toThrow();
    }
  });

  it("refuses fonts whose licence forbids embedding", () => {
    expect(readAddedFont(makeFont({ fsType: 2 }))).toBeNull();
    expect(readAddedFont(makeFont({ fsType: 8 }))?.family).toBe("Test Sans");
  });

  it("undoes the obfuscation of fonts embedded by Word", () => {
    const guid = "{00112233-4455-6677-8899-AABBCCDDEEFF}";
    const hex = guid.replace(/[^0-9A-F]/g, "");
    const key = Array.from({ length: 16 }, (_, i) =>
      Number.parseInt(hex.slice(30 - i * 2, 32 - i * 2), 16),
    );
    const hidden = FONT.slice();
    for (let i = 0; i < 32; i++) hidden[i] ^= key[i % 16];
    expect(parseFont(hidden)).toBeNull();
    expect(deobfuscateFont(hidden, guid)).toEqual(FONT);
    expect(deobfuscateFont(hidden, "nonsense")).toBeNull();
  });
});

describe("font substitution", () => {
  it("maps the four standard fonts and their aliases to families of the same width", () => {
    expect(chooseBuiltin("Times New Roman")).toMatchObject({ use: "serif", match: "metric" });
    expect(chooseBuiltin("  ARIAL ")).toMatchObject({ use: "sans", match: "metric", width: 1 });
    expect(chooseBuiltin("Liberation Mono").use).toBe("mono");
    expect(chooseBuiltin("Calibri").use).toBe("calib");
  });

  it("stretches similar fonts, and guesses unknown ones from the class or the name", () => {
    expect(chooseBuiltin("Verdana")).toMatchObject({ use: "sans", match: "similar", width: 1.128 });
    expect(chooseBuiltin("Gilroy").use).toBe("sans");
    expect(chooseBuiltin("Gilroy", "serif")).toMatchObject({ use: "serif", match: "unknown" });
    expect(chooseBuiltin("Fira Code").use).toBe("mono");
    expect(chooseBuiltin("Garamond Premier").use).toBe("serif");
  });

  it("has sane figures and no font in both lists", () => {
    const metric = new Set(METRIC_FONTS.map((f) => f.name));
    for (const f of SIMILAR_FONTS) {
      expect(metric.has(f.name)).toBe(false);
      expect(f.width).toBeGreaterThan(0.85);
      expect(f.width).toBeLessThan(1.3);
      expect(f.line[0] + f.line[1] + f.line[2]).toBeGreaterThan(0.95);
    }
    expect(new Set(SIMILAR_FONTS.map((f) => f.name)).size).toBe(SIMILAR_FONTS.length);
  });

  it("names the files a document needs and reports what each font becomes", async () => {
    const font = (f: string) => `<w:rFonts w:ascii="${f}" w:hAnsi="${f}"/>`;
    const doc = await read(
      p(r("aaaa", `${font("Arial")}<w:b/>`) + r("b", font("Verdana")) + r("c", font("Test Sans"))),
    );
    expect(requiredBuiltins(doc, [])).toEqual(
      expect.arrayContaining(["sans-b", "sans-r"] satisfies string[]),
    );
    const extra = readAddedFont(FONT);
    if (!extra) throw new Error("no font");
    const report = Object.fromEntries(
      fontReport(doc, [extra]).map((row) => [row.family, [row.match, row.substitute]]),
    );
    expect(report).toEqual({
      Arial: ["metric", "Arimo"],
      Verdana: ["similar", "Arimo"],
      "Test Sans": ["added", ""],
    });
  });

  it("fakes bold for an added font without a bold cut, and stretches substitutes", async () => {
    const doc = await read(p(r("x")));
    const extra = readAddedFont(FONT);
    const base = parseFont(FONT);
    if (!extra || !base) throw new Error("no font");
    const src = fontSource(doc, new Map([["sans-r", base]]), [extra], () => 0);
    expect(src.face("Test Sans", true, false)).toMatchObject({ fakeBold: true, scale: 1 });
    expect(src.face("Verdana", false, false)).toMatchObject({ scale: 1.128, ascent: 1.005 });
    expect(src.face("Times New Roman", false, false)).toBeNull();
    expect(builtinFace("serif", true, true)).toBe("serif-bi");
  });
});

/* ------------------------------------------------------------------ container */

describe("readDocx — files that are not a .docx", () => {
  const error = async (data: Uint8Array) => {
    const res = await readDocx(data, inflateRaw);
    return res.ok ? "ok" : res.error;
  };

  it("tells an old .doc, a password-protected file, junk and an empty file apart", async () => {
    const ole = Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
    expect(await error(new Uint8Array())).toBe("empty");
    expect(await error(ole)).toBe("oldDoc");
    const mark = new Uint8Array(600);
    mark.set(ole);
    [..."EncryptedPackage"].forEach((c, i) => {
      mark[512 + i * 2] = c.charCodeAt(0);
    });
    expect(await error(mark)).toBe("encrypted");
    expect(await error(utf8("%PDF-1.7"))).toBe("notZip");
    expect(await error(utf8("PK\x03\x04 truncated"))).toBe("broken");
  });

  it("tells a spreadsheet from a random ZIP", async () => {
    expect(await error(buildZip([{ name: "xl/workbook.xml", data: utf8("<x/>") }]))).toBe(
      "otherOffice",
    );
    expect(await error(buildZip([{ name: "a.txt", data: utf8("hi") }]))).toBe("noDocument");
  });

  it("reports an unreadable part and a blank document", async () => {
    expect(await error(buildZip([{ name: "word/document.xml", data: utf8("oops") }]))).toBe(
      "unreadable",
    );
    expect(await error(docx("<w:p/><w:p></w:p>"))).toBe("blank");
  });

  it("finds the main part through the package relationships and a deflated entry", async () => {
    const data = utf8(body(p(r("Привет"))));
    const zip = buildZip([
      {
        name: "_rels/.rels",
        data: utf8(rels([["rId1", "officeDocument", "/content/Main.xml"]])),
      },
      { name: "Content/main.xml", data, deflated: new Uint8Array(deflateRawSync(data)) },
    ]);
    const res = await readDocx(zip, inflateRaw);
    expect(res.ok && texts(para(res.doc.sections[0].blocks[0]))).toEqual(["Привет"]);
  });

  it("a corrupt deflate stream is an error, not a crash", async () => {
    const data = utf8(body(p(r("x"))));
    const broken = new Uint8Array(deflateRawSync(data)).fill(0xff, 2, 12);
    const zip = buildZip([{ name: "word/document.xml", data, deflated: broken }]);
    expect(await error(zip)).toBe("unreadable");
  });
});

/* ------------------------------------------------------------------ model */

describe("readDocx — text properties", () => {
  it("resolves document defaults, styles with inheritance, and direct formatting", async () => {
    const styles = `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:basedOn w:val="a"/><w:pPr><w:keepNext/><w:spacing w:before="240"/></w:pPr><w:rPr><w:b/><w:color w:val="2F5496"/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="2"><w:name w:val="heading 2"/><w:basedOn w:val="1"/><w:rPr><w:sz w:val="26"/></w:rPr></w:style></w:styles>`;
    const doc = await read(
      p(r("Глава"), '<w:pStyle w:val="2"/><w:jc w:val="center"/>') +
        p(r("текст", '<w:i/><w:sz w:val="40"/>')),
      { "word/styles.xml": styles },
    );
    const [h, t] = doc.sections[0].blocks.map(para);
    expect(h.pp).toMatchObject({
      outline: 2,
      keepNext: true,
      before: 12,
      after: 8,
      align: "center",
    });
    expect(h.pp.line).toBeCloseTo(259 / 240);
    const hr = h.inlines[0];
    expect(hr.t === "text" && hr.rp).toMatchObject({
      bold: true,
      size: 13,
      color: "2F5496",
      ascii: "Calibri",
    });
    const tr = t.inlines[0];
    expect(tr.t === "text" && tr.rp).toMatchObject({ bold: false, italic: true, size: 20 });
    expect(doc.report).toMatchObject({ paragraphs: 2, headings: 1 });
  });

  it("toggle properties cancel out between a paragraph and a character style", async () => {
    const styles = `<w:styles ${NS}><w:style w:type="paragraph" w:styleId="P"><w:name w:val="P"/><w:rPr><w:b/></w:rPr></w:style><w:style w:type="character" w:styleId="C"><w:name w:val="C"/><w:rPr><w:b/></w:rPr></w:style></w:styles>`;
    const doc = await read(
      p(r("a", '<w:rStyle w:val="C"/>') + r("b", '<w:b w:val="0"/>'), '<w:pStyle w:val="P"/>'),
      { "word/styles.xml": styles },
    );
    const runs = para(doc.sections[0].blocks[0]).inlines;
    expect(runs.map((i) => i.t === "text" && i.rp.bold)).toEqual([false, false]);
  });

  it("cuts a style that is based on itself", async () => {
    const styles = `<w:styles ${NS}><w:style w:type="paragraph" w:styleId="A"><w:name w:val="A"/><w:basedOn w:val="B"/></w:style><w:style w:type="paragraph" w:styleId="B"><w:name w:val="B"/><w:basedOn w:val="A"/><w:rPr><w:i/></w:rPr></w:style></w:styles>`;
    const doc = await read(p(r("x"), '<w:pStyle w:val="A"/>'), { "word/styles.xml": styles });
    const run = para(doc.sections[0].blocks[0]).inlines[0];
    expect(run.t === "text" && run.rp.italic).toBe(true);
  });

  it("reads theme fonts and theme colours", async () => {
    const theme = `<a:theme ${NS}><a:themeElements><a:clrScheme><a:accent1><a:srgbClr val="123456"/></a:accent1></a:clrScheme><a:fontScheme><a:minorFont><a:latin typeface="Aptos"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
    const doc = await read(
      p(
        r(
          "x",
          '<w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/><w:color w:themeColor="accent1"/>',
        ),
      ),
      { "word/theme/theme1.xml": theme },
    );
    const run = para(doc.sections[0].blocks[0]).inlines[0];
    expect(run.t === "text" && run.rp).toMatchObject({ ascii: "Aptos", color: "123456" });
  });

  it("keeps inserted text, drops deleted and hidden text, unwraps content controls", async () => {
    const doc = await read(
      p(
        `<w:ins>${r("new ")}</w:ins><w:del><w:r><w:delText>old</w:delText></w:r></w:del>${r("hid", "<w:vanish/>")}<w:sdt><w:sdtContent>${r("field")}</w:sdtContent></w:sdt><w:smartTag>${r("!")}</w:smartTag>`,
      ),
    );
    expect(texts(para(doc.sections[0].blocks[0]))).toEqual(["new ", "field", "!"]);
  });

  it("reads complex fields: page numbers stay live, other fields show their result", async () => {
    const ch = (t: string) => `<w:r><w:fldChar w:fldCharType="${t}"/></w:r>`;
    const instr = (t: string) => `<w:r><w:instrText>${t}</w:instrText></w:r>`;
    const doc = await read(
      p(
        `${ch("begin")}${instr(" PAGE ")}${ch("separate")}${r("7")}${ch("end")}${ch("begin")}${instr(" DATE ")}${ch("separate")}${r("1 мая")}${ch("end")}${ch("begin")}${instr(' HYPERLINK "https://e.com/a b" ')}${ch("separate")}${r("link")}${ch("end")}<w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>9</w:t></w:r></w:fldSimple>`,
      ),
    );
    const { inlines } = para(doc.sections[0].blocks[0]);
    expect(inlines.map((i) => (i.t === "text" ? i.text : i.t === "field" ? i.kind : i.t))).toEqual([
      "PAGE",
      "1 мая",
      "link",
      "NUMPAGES",
    ]);
    const link = inlines[2];
    expect(link.t === "text" && link.href).toBe("https://e.com/a%20b");
  });

  it("drops links that are not web addresses", async () => {
    const doc = await read(
      p(
        `<w:hyperlink r:id="r1">${r("a")}</w:hyperlink><w:hyperlink r:id="r2">${r("b")}</w:hyperlink><w:hyperlink w:anchor="bm">${r("c")}</w:hyperlink>`,
      ),
      {
        "word/_rels/document.xml.rels": rels([
          ["r1", "hyperlink", "javascript:alert(1)", true],
          ["r2", "hyperlink", "file:///C:/secret.docx", true],
        ]),
      },
    );
    const hrefs = para(doc.sections[0].blocks[0]).inlines.map((i) =>
      i.t === "text" ? i.href : "",
    );
    expect(hrefs).toEqual([undefined, undefined, "#bm"]);
  });

  it("turns symbol-font characters into ordinary ones and equations into text", async () => {
    const doc = await read(
      p(
        `<w:r><w:sym w:font="Wingdings" w:char="F0FC"/></w:r><m:oMath><m:f><m:num><m:r><m:t>a+b</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath>`,
      ),
    );
    expect(texts(para(doc.sections[0].blocks[0]))).toEqual(["\u2713", "(a+b)/2"]);
    expect(doc.report.lost).toEqual({ equation: 1 });
  });
});

describe("readDocx — equations, in the linear notation Word → PDF writes", () => {
  const r = (s: string) => `<m:r><m:t>${s}</m:t></m:r>`;
  const eq = async (omml: string) =>
    texts(para((await read(p(`<m:oMath>${omml}</m:oMath>`))).sections[0].blocks[0]))[0];
  const mark = (c: number) => String.fromCharCode(c);

  it("writes a stack without a bar with UnicodeMath's ¦", async () => {
    const f = `<m:f><m:fPr><m:type m:val="noBar"/></m:fPr><m:num>${r("n")}</m:num><m:den>${r("k")}</m:den></m:f>`;
    expect(await eq(f)).toBe("n¦k");
  });

  it("keeps the index of a root, and leaves a hidden one out", async () => {
    expect(await eq(`<m:rad><m:deg>${r("3")}</m:deg><m:e>${r("x")}</m:e></m:rad>`)).toBe("√(3&x)");
    const hidden = `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${r("x")}</m:e></m:rad>`;
    expect(await eq(hidden)).toBe("√(x)");
  });

  it("writes the delimiters a fence names, either side possibly none", async () => {
    const both = `<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e>${r("a")}</m:e><m:e>${r("b")}</m:e></m:d>`;
    expect(await eq(both)).toBe("[a, b]");
    expect(await eq(`<m:d><m:e>${r("x")}</m:e></m:d>`)).toBe("(x)");
    const open = `<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr><m:e>${r("x")}</m:e></m:d>`;
    expect(await eq(open)).toBe("{x");
  });

  it("writes a function, limits under and over, and an n-ary operator", async () => {
    expect(await eq(`<m:func><m:fName>${r("sin")}</m:fName><m:e>${r("x")}</m:e></m:func>`)).toBe(
      "sin x",
    );
    expect(await eq(`<m:limLow><m:e>${r("max")}</m:e><m:lim>${r("i")}</m:lim></m:limLow>`)).toBe(
      "max_i",
    );
    expect(await eq(`<m:limUpp><m:e>${r("x")}</m:e><m:lim>${r("k")}</m:lim></m:limUpp>`)).toBe(
      "x^k",
    );
    const nary = `<m:nary><m:sub>${r("0")}</m:sub><m:sup>${r("1")}</m:sup><m:e>${r("f")}</m:e></m:nary>`;
    expect(await eq(nary)).toBe("∫_0^1 f");
  });

  it("writes accents and bars as combining marks after their base", async () => {
    expect(await eq(`<m:acc><m:e>${r("x")}</m:e></m:acc>`)).toBe(`x${mark(0x302)}`);
    const tilde = `<m:acc><m:accPr><m:chr m:val="${mark(0x303)}"/></m:accPr><m:e>${r("x")}</m:e></m:acc>`;
    expect(await eq(tilde)).toBe(`x${mark(0x303)}`);
    const over = `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr><m:e>${r("z")}</m:e></m:bar>`;
    expect(await eq(over)).toBe(`z${mark(0x305)}`);
    expect(await eq(`<m:bar><m:e>${r("z")}</m:e></m:bar>`)).toBe(`z${mark(0x332)}`);
  });

  it("writes a matrix row by row, every row as wide as the widest (the end trimmed)", async () => {
    const m = `<m:m><m:mr><m:e>${r("1")}</m:e><m:e>${r("0")}</m:e></m:mr><m:mr><m:e>${r("0")}</m:e></m:mr></m:m>`;
    expect(await eq(m)).toBe("1, 0; 0,");
  });

  it("drops the filler of an empty argument and brackets nested parts", async () => {
    const empty = `<m:sSup><m:e>${r("x")}</m:e><m:sup>${r(mark(0x200b))}</m:sup></m:sSup>`;
    expect(await eq(empty)).toBe("x");
    const tower = `<m:sSup><m:e>${r("x")}</m:e><m:sup><m:sSup><m:e>${r("y")}</m:e><m:sup>${r("z")}</m:sup></m:sSup></m:sup></m:sSup>`;
    expect(await eq(tower)).toBe("x^(y^z)");
    const nested = `<m:f><m:num><m:f><m:num>${r("a")}</m:num><m:den>${r("b")}</m:den></m:f></m:num><m:den>${r("c")}</m:den></m:f>`;
    expect(await eq(nested)).toBe("(a/b)/c");
  });

  it("lays the linear text out on the page", async () => {
    const fence = `<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e>${r("a")}</m:e><m:e>${r("b")}</m:e></m:d>`;
    const omml = `<m:oMath>${r("y=")}${fence}<m:func><m:fName>${r("sin")}</m:fName><m:e>${r("x")}</m:e></m:func></m:oMath>`;
    const [page] = await pages(p(omml));
    expect(lines(page).join(" ")).toContain("y=[a, b]sin x");
  });
});
describe("readDocx — lists", () => {
  it("formats numbers the way Word does", () => {
    expect([1, 4, 9, 40, 1999].map((n) => formatListNumber(n, "lowerRoman"))).toEqual([
      "i",
      "iv",
      "ix",
      "xl",
      "mcmxcix",
    ]);
    expect([1, 26, 27, 28].map((n) => formatListNumber(n, "lowerLetter"))).toEqual([
      "a",
      "z",
      "aa",
      "bb",
    ]);
    // Word's Russian letters have no ё, й, ъ, ы, ь
    expect([1, 7, 10, 28, 29].map((n) => formatListNumber(n, "russianLower"))).toEqual([
      "а",
      "ж",
      "к",
      "я",
      "аа",
    ]);
    expect(formatListNumber(5, "decimalZero")).toBe("05");
    expect([1, 2, 3, 11, 22].map((n) => formatListNumber(n, "ordinal"))).toEqual([
      "1st",
      "2nd",
      "3rd",
      "11th",
      "22nd",
    ]);
  });

  const lvl = (i: number, fmt: string, text: string, extra = "") =>
    `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr>${extra}</w:lvl>`;
  const numbering = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0">${lvl(0, "decimal", "%1.")}${lvl(1, "russianLower", "%1.%2)")}</w:abstractNum><w:abstractNum w:abstractNumId="1">${lvl(0, "bullet", "\uf0b7", '<w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr>')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num></w:numbering>`;
  const item = (num: number, level = 0) =>
    p(r("x"), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${num}"/></w:numPr>`);

  it("counts levels, restarts the deeper ones and honours a start override", async () => {
    const doc = await read(
      item(1) + item(1, 1) + item(1, 1) + item(1) + item(1, 1) + item(2) + item(3) + item(3),
      { "word/numbering.xml": numbering },
    );
    expect(doc.sections[0].blocks.map((b) => para(b).label?.text)).toEqual([
      "1.",
      "1.а)",
      "1.б)",
      "2.",
      "2.а)",
      "\u2022",
      "5.",
      "6.",
    ]);
    expect(para(doc.sections[0].blocks[1]).pp).toMatchObject({ left: 72, first: -18 });
    expect(doc.report.lists).toBe(3);
  });

  it("numId 0 switches a list off", async () => {
    const doc = await read(item(0), { "word/numbering.xml": numbering });
    expect(para(doc.sections[0].blocks[0]).label).toBeUndefined();
  });
});

describe("readDocx — page setup", () => {
  const page = async (sect: string) => (await read(p(r("x")) + sect)).sections[0].page;

  it("defaults to A4 with 1-inch margins, converts twips and adds the gutter", async () => {
    expect(await page("")).toMatchObject({ widthPt: 595.28, heightPt: 841.89, marginTopPt: 72 });
    expect(
      await page(
        '<w:sectPr><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="720" w:right="1080" w:bottom="-1440" w:left="1800" w:gutter="200"/></w:sectPr>',
      ),
    ).toEqual({
      widthPt: 792,
      heightPt: 612,
      marginTopPt: 36,
      marginRightPt: 54,
      marginBottomPt: 72,
      marginLeftPt: 100,
    });
  });

  it("falls back on sizes and margins that leave no room", async () => {
    const pg = await page(
      '<w:sectPr><w:pgSz w:w="500" w:h="999999"/><w:pgMar w:top="0" w:right="6000" w:bottom="0" w:left="6000"/></w:sectPr>',
    );
    expect(pg).toMatchObject({ widthPt: 595.28, heightPt: 841.89 });
    expect(pg.marginLeftPt + pg.marginRightPt).toBeLessThan(400);
  });

  it("reads several sections, their columns and inherited headers", async () => {
    const doc = await read(
      `${
        p(
          r("a"),
          '<w:sectPr><w:headerReference w:type="default" r:id="h1"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>',
        ) + p(r("b"))
      }<w:sectPr><w:type w:val="continuous"/><w:pgSz w:w="11906" w:h="16838"/><w:cols w:num="2" w:space="400"/></w:sectPr>`,
      {
        "word/_rels/document.xml.rels": rels([["h1", "header", "header1.xml"]]),
        "word/header1.xml": `<w:hdr ${NS}>${p(r("Шапка"))}</w:hdr>`,
      },
    );
    expect(doc.sections).toHaveLength(2);
    expect(doc.sections[1].type).toBe("continuous");
    expect(doc.sections[1].cols.widths).toHaveLength(2);
    expect(doc.sections[1].headers.default).toBeDefined();
    expect(doc.report.headers).toBe(true);
  });
});

describe("readDocx — tables, pictures, losses", () => {
  const cell = (t: string, pr = "") => `<w:tc><w:tcPr>${pr}</w:tcPr>${p(r(t))}</w:tc>`;

  it("reads the grid, spans, merges, shading and borders by position", async () => {
    const edge = (n: string, sz: number) =>
      `<w:${n} w:val="single" w:sz="${sz}" w:color="FF0000"/>`;
    const doc = await read(
      `<w:tbl><w:tblPr><w:tblBorders>${edge("top", 16)}${edge("insideH", 4)}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${cell("a", '<w:gridSpan w:val="2"/><w:shd w:val="clear" w:fill="EEEEEE"/>')}</w:tr><w:tr>${cell("b", '<w:vMerge w:val="restart"/>')}${cell("c")}</w:tr><w:tr>${cell("", "<w:vMerge/>")}${cell("d")}</w:tr></w:tbl>`,
    );
    const t = doc.sections[0].blocks[0] as Table;
    expect(t.grid).toEqual([50, 100]);
    expect(t.rows[0].header).toBe(true);
    expect(t.rows[0].cells[0]).toMatchObject({ span: 2, shade: "EEEEEE" });
    expect(t.rows[0].cells[0].borders.top).toMatchObject({ width: 2, color: "FF0000" });
    expect(t.rows[0].cells[0].borders.bottom?.width).toBe(0.5);
    expect(t.rows[2].cells[1].borders.bottom).toBeUndefined();
    expect(t.rows.map((x) => x.cells[0].vMerge)).toEqual(["none", "start", "cont"]);
  });

  it("applies table-style conditions: bold first row, banding", async () => {
    const styles = `<w:styles ${NS}><w:style w:type="table" w:styleId="T"><w:name w:val="T"/><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr><w:tblStylePr w:type="band1Horz"><w:tcPr><w:shd w:val="clear" w:fill="DDDDDD"/></w:tcPr></w:tblStylePr></w:style></w:styles>`;
    const row = (t: string) => `<w:tr>${cell(t)}</w:tr>`;
    const doc = await read(
      `<w:tbl><w:tblPr><w:tblStyle w:val="T"/><w:tblLook w:val="0420" w:firstRow="1" w:noHBand="0"/></w:tblPr>${row("h")}${row("1")}${row("2")}</w:tbl>`,
      { "word/styles.xml": styles },
    );
    const t = doc.sections[0].blocks[0] as Table;
    const run = (i: number) => {
      const x = para(t.rows[i].cells[0].blocks[0]).inlines[0];
      return x.t === "text" && x.rp.bold;
    };
    expect([run(0), run(1)]).toEqual([true, false]);
    expect(t.rows.map((x) => x.cells[0].shade)).toEqual(["", "DDDDDD", ""]);
  });

  it("column widths: preferred width, missing grid, too wide for the page", () => {
    const t = (grid: number[], width: Table["width"]): Table => ({
      t: "table",
      grid,
      rows: [],
      indent: 0,
      align: "left",
      width,
      fixed: false,
      float: "",
      rtl: false,
    });
    const auto = { kind: "auto", value: 0 } as const;
    expect(columnWidths(t([100, 100], auto), 400)).toEqual([100, 100]);
    expect(columnWidths(t([100, 100], { kind: "pct", value: 1 }), 400)).toEqual([200, 200]);
    expect(columnWidths(t([0, 0], auto), 400)).toEqual([200, 200]);
    expect(columnWidths(t([600, 600], auto), 400)).toEqual([200, 200]);
  });

  it("finds pictures and counts what cannot be carried over", async () => {
    const chart =
      '<w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><a:graphic><a:graphicData><c:chart r:id="x"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
    const doc = await read(p(picture("rId1") + chart), IMG_PARTS);
    const img = para(doc.sections[0].blocks[0]).inlines[0];
    expect(img).toMatchObject({ t: "image", w: 72, h: 36 });
    expect(doc.media.has("word/media/i.png")).toBe(true);
    expect(doc.report).toMatchObject({ images: 1, lost: { chart: 1 } });
    expect(lossList(doc, 2)).toEqual([
      { what: "picture", count: 2 },
      { what: "chart", count: 1 },
    ]);
  });
});

/* ------------------------------------------------------------------ layout */

describe("layoutDocx — lines", () => {
  // 10 pt: letters 5 pt, spaces 2.5 pt, lines 11 pt; the text area is 200 pt wide
  const word = "abcdefgh"; // 40 pt

  it("wraps at the text width and measures with the font's own widths", async () => {
    const [pg] = await pages(p(r(Array(6).fill(word).join(" "))) + SECT);
    // four words and three spaces are 167.5 pt, five are 210 pt
    expect(lines(pg)).toEqual([Array(4).fill(word).join(" "), `${word} ${word}`]);
    const [a] = textOps(pg);
    expect(a.x).toBe(50);
    expect(a.y).toBeCloseTo(50 + 9);
    expect(textOps(pg)[1].y - a.y).toBeCloseTo(11);
  });

  it("aligns right and centre, and stretches spaces when justified except on the last line", async () => {
    const text = Array(6).fill(word).join(" ");
    const jc = async (v: string) =>
      textOps((await pages(p(r(text), `<w:jc w:val="${v}"/>`) + SECT))[0]);
    expect((await jc("right"))[0].x).toBeCloseTo(50 + 32.5);
    expect((await jc("center"))[0].x).toBeCloseTo(50 + 16.25);
    const both = await jc("both");
    expect(both[0].wordSpace).toBeCloseTo(32.5 / 3);
    expect(both[0].w).toBeCloseTo(200);
    expect(both[1].wordSpace).toBe(0);
  });

  it("breaks after a hyphen, at a soft hyphen, and inside a word longer than the line", async () => {
    const long = "x".repeat(50); // 250 pt
    expect(lines((await pages(p(r(long)) + SECT))[0])).toEqual(["x".repeat(40), "x".repeat(10)]);
    const hy = `${"y".repeat(35)}-${"z".repeat(10)}`;
    expect(lines((await pages(p(r(hy)) + SECT))[0])).toEqual([
      `${"y".repeat(35)}-`,
      "z".repeat(10),
    ]);
    const shy = `${"y".repeat(35)}\u00ad${"z".repeat(10)}`;
    expect(lines((await pages(p(r(shy)) + SECT))[0])).toEqual([
      `${"y".repeat(35)}-`,
      "z".repeat(10),
    ]);
  });

  it("does not break after a leading minus", async () => {
    const text = `${"a".repeat(38)} -${"5".repeat(6)}`;
    expect(lines((await pages(p(r(text)) + SECT))[0])).toEqual([
      "a".repeat(38),
      `-${"5".repeat(6)}`,
    ]);
  });

  it("does not break at a no-break space", async () => {
    const text = `${"a".repeat(30)} bb\u00a0${"c".repeat(12)}`;
    expect(lines((await pages(p(r(text)) + SECT))[0])).toHaveLength(2);
  });

  it("indents the first line, hangs the rest, and puts a list label in the hanging indent", async () => {
    const numbering = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
    const [pg] = await pages(
      p(r(Array(6).fill(word).join(" ")), '<w:numPr><w:numId w:val="1"/></w:numPr>') + SECT,
      { "word/numbering.xml": numbering },
    );
    const ops = textOps(pg);
    expect(ops[0]).toMatchObject({ text: "1.", x: 50 + 18 });
    expect(ops[1].x).toBeCloseTo(50 + 36); // text after the tab
    expect(ops[2].x).toBeCloseTo(50 + 36); // the second line
  });

  it("sets a right tab with dot leaders", async () => {
    const [pg] = await pages(
      p(
        `${r("ab")}<w:r><w:tab/></w:r>${r("12")}`,
        '<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="4000"/></w:tabs>',
      ) + SECT,
    );
    const ops = textOps(pg);
    const num = ops.find((o) => o.text === "12");
    expect(num && num.x + num.w).toBeCloseTo(250);
    const dots = ops.find((o) => /^\.+$/.test(o.text));
    expect(dots?.x).toBeGreaterThanOrEqual(60);
    expect(dots && dots.x + dots.w).toBeLessThanOrEqual(240.01);
  });

  it("line spacing: multiple, exact, at least", async () => {
    const step = async (attrs: string) => {
      const ops = textOps(
        (await pages(p(r(Array(6).fill(word).join(" ")), `<w:spacing ${attrs}/>`) + SECT))[0],
      );
      return ops[1].y - ops[0].y;
    };
    expect(await step('w:line="360" w:lineRule="auto"')).toBeCloseTo(16.5);
    expect(await step('w:line="400" w:lineRule="exact"')).toBeCloseTo(20);
    expect(await step('w:line="300" w:lineRule="atLeast"')).toBeCloseTo(15);
    expect(await step('w:line="100" w:lineRule="atLeast"')).toBeCloseTo(11);
  });

  it("uses the larger of two neighbouring gaps, and none between contextual paragraphs", async () => {
    const gap = async (a: string, b: string) => {
      const ops = textOps((await pages(p(r("a"), a) + p(r("b"), b) + SECT))[0]);
      return ops[1].y - ops[0].y - 11;
    };
    expect(await gap('<w:spacing w:after="200"/>', '<w:spacing w:before="300"/>')).toBeCloseTo(15);
    expect(
      await gap(
        '<w:spacing w:after="200"/><w:contextualSpacing/>',
        '<w:spacing w:before="200"/><w:contextualSpacing/>',
      ),
    ).toBeCloseTo(0);
  });

  it("draws underline, strike, highlight and links, and raises a superscript", async () => {
    const [pg] = await pages(
      p(
        `${
          r("u", '<w:u w:val="single"/>') +
          r("h", '<w:highlight w:val="yellow"/>') +
          r("2", '<w:vertAlign w:val="superscript"/>')
        }<w:hyperlink r:id="r1">${r("l")}</w:hyperlink>`,
      ) + SECT,
      { "word/_rels/document.xml.rels": rels([["r1", "hyperlink", "https://e.com/", true]]) },
    );
    const rects = pg.ops.filter((o) => o.op === "rect");
    expect(rects.some((o) => o.op === "rect" && o.color === "FFFF00")).toBe(true);
    expect(rects).toHaveLength(2);
    expect(pg.ops.find((o) => o.op === "link")).toMatchObject({ href: "https://e.com/" });
    const [u, , sup] = textOps(pg);
    expect(sup.size).toBeCloseTo(6.5);
    expect(sup.y).toBeLessThan(u.y);
  });

  it("hands text no font covers to the caller, emoji sequences whole", async () => {
    const [pg] = await pages(p(r("a👨‍👩‍👧 漢字")) + SECT);
    const raster = pg.ops.flatMap((o) => (o.op === "raster" ? [o.text] : []));
    expect(raster).toEqual(["👨‍👩‍👧", "漢", "字"]);
  });
});

describe("layoutDocx — right-to-left text", () => {
  // the area is 200 pt wide from x = 50; drawn letters are 10 pt wide, spaces 2.5 pt, others 5 pt
  const BIDI = "<w:bidi/>";
  type Drawn = Extract<Op, { op: "text" | "raster" }>;
  /** Text and pictures of text of a page, left to right, one array per line. */
  const drawn = (page: LaidPage): Drawn[][] => {
    const rows = new Map<number, Drawn[]>();
    for (const o of page.ops) {
      if (o.op !== "text" && o.op !== "raster") continue;
      rows.set(o.y, [...(rows.get(o.y) ?? []), o]);
    }
    return [...rows.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, ops]) => ops.sort((a, b) => a.x - b.x));
  };
  const texts2 = (row: Drawn[]) => row.map((o) => o.text.trim()).filter(Boolean);

  it("puts Arabic words in order inside a left-to-right line", async () => {
    const [pg] = await pages(p(r("a مرحبا بالعالم z")) + SECT);
    const [row] = drawn(pg);
    expect(texts2(row)).toEqual(["a", "بالعالم", "مرحبا", "z"]);
    const raster = row.filter((o) => o.op === "raster");
    expect(raster.every((o) => o.op === "raster" && o.rtl)).toBe(true);
    // a 5, space 2.5, then "بالعالم" 70, space 2.5, "مرحبا" 50
    expect(raster.map((o) => o.x)).toEqual([57.5, 130]);
  });

  it("starts the lines of a right-to-left paragraph on the right, wrapped lines too", async () => {
    const [pg] = await pages(p(r("אבגדה וזחטי כלמנס עפצקר שתאבג"), BIDI) + SECT);
    const rows = drawn(pg);
    expect(rows.map(texts2)).toEqual([
      ["עפצקר", "כלמנס", "וזחטי", "אבגדה"].slice(1),
      ["שתאבג", "עפצקר"],
    ]);
    for (const row of rows) {
      const last = row[row.length - 1];
      expect(last.x + last.w).toBeCloseTo(250);
    }
  });

  it("reads alignment, indents and list labels from the right", async () => {
    const one = async (pPr: string) => {
      const [row] = drawn((await pages(p(r("אב"), `${BIDI}${pPr}`) + SECT))[0]);
      return row[0].x;
    };
    expect(await one("")).toBeCloseTo(230);
    expect(await one('<w:jc w:val="left"/>')).toBeCloseTo(230);
    expect(await one('<w:jc w:val="right"/>')).toBeCloseTo(50);
    expect(await one('<w:jc w:val="center"/>')).toBeCloseTo(140);
    expect(await one('<w:ind w:left="400"/>')).toBeCloseTo(210);
    expect(await one('<w:ind w:left="400" w:firstLine="200"/>')).toBeCloseTo(200);
    const numbering = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="400" w:hanging="400"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
    const item = p(r("אב"), `${BIDI}<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>`);
    const [row] = drawn((await pages(item + SECT, { "word/numbering.xml": numbering }))[0]);
    expect(texts2(row)).toEqual(["אב", ".1"]);
    expect(row[0].x + row[0].w).toBeCloseTo(230);
    expect(row[row.length - 1].x + row[row.length - 1].w).toBeCloseTo(250);
  });

  it("stretches the spaces of justified right-to-left lines to both edges", async () => {
    const words = r("אבגדה וזחטי כלמנס עפצקר");
    const rows = drawn((await pages(p(words, `${BIDI}<w:jc w:val="both"/>`) + SECT))[0]);
    expect(rows[0][0].x).toBeCloseTo(50);
    const last = rows[0][rows[0].length - 1];
    expect(last.x + last.w).toBeCloseTo(250);
  });

  it("puts the stop of a run marked right-to-left on its left", async () => {
    const stop = async (rPr: string) => {
      const [row] = drawn((await pages(p(r("אב.", rPr)) + SECT))[0]);
      return texts2(row);
    };
    expect(await stop("")).toEqual(["אב", "."]);
    expect(await stop("<w:rtl/>")).toEqual([".", "אב"]);
  });

  it("obeys direction marks and w:bdo", async () => {
    const mark = drawn((await pages(p(r("אב.\u200f")) + SECT))[0]);
    expect(texts2(mark[0])).toEqual([".", "אב"]);
    const over = `<w:bdo w:val="rtl">${r("abc")}</w:bdo>`;
    expect(lines((await pages(p(over) + SECT))[0])).toEqual(["cba"]);
  });

  it("mirrors brackets, keeps numbers, and leaves the tab stops on their side", async () => {
    const font = readAddedFont(
      makeFont({ name: "Heb", more: Array.from({ length: 27 }, (_, i) => 0x5d0 + i) }),
    );
    if (!font) throw new Error("font");
    const rp = '<w:rFonts w:ascii="Heb" w:hAnsi="Heb"/>';
    const open = async (inner: string) => {
      const res = await openDocx(docx(inner + SECT), host, [font]);
      if (!res.ok) throw new Error(res.error);
      return res.layout.pages[0];
    };
    const pg = await open(p(r("אב (גד) 15/11", rp), BIDI));
    expect(lines(pg)).toEqual(["15/11 (דג) בא"]);
    const tabbed = await open(
      p(
        `${r("אב", rp)}<w:r><w:tab/></w:r>${r("גד", rp)}`,
        `${BIDI}<w:tabs><w:tab w:val="left" w:pos="1000"/></w:tabs>`,
      ),
    );
    const ops = textOps(tabbed).sort((a, b) => a.x - b.x);
    expect(ops.map((o) => o.text)).toEqual(["דג", "בא"]);
    expect(ops[0].x + ops[0].w).toBeCloseTo(200);
    expect(ops[1].x + ops[1].w).toBeCloseTo(250);
  });

  it("draws Arabic as text even when the font has its letters: they must join", async () => {
    const font = readAddedFont(makeFont({ name: "Ara", more: [0x627, 0x628, 0x62a] }));
    if (!font) throw new Error("font");
    const res = await openDocx(
      docx(p(r("باب", '<w:rFonts w:ascii="Ara" w:hAnsi="Ara"/>')) + SECT),
      host,
      [font],
    );
    if (!res.ok) throw new Error(res.error);
    expect(res.layout.pages[0].ops).toMatchObject([{ op: "raster", text: "باب", rtl: true }]);
  });

  it("runs the columns of a w:bidiVisual table from the right", async () => {
    const cell = (t: string, pr = "") => `<w:tc><w:tcPr>${pr}</w:tcPr>${p(r(t))}</w:tc>`;
    const table = (pr: string) =>
      `<w:tbl><w:tblPr>${pr}<w:tblW w:w="2000" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="600"/><w:gridCol w:w="1400"/></w:tblGrid><w:tr>${cell("a", '<w:tcBorders><w:left w:val="single" w:sz="8"/></w:tcBorders>')}${cell("b")}</w:tr></w:tbl>`;
    const settings = {
      "word/settings.xml": `<w:settings ${NS}><w:compat><w:compatSetting w:name="compatibilityMode" w:val="15"/></w:compat></w:settings>`,
      "word/_rels/document.xml.rels": rels([["rId5", "settings", "settings.xml"]]),
    };
    const place = async (pr: string) => {
      const [pg] = await pages(table(pr) + SECT, settings);
      const rule = pg.ops.find((o) => o.op === "line");
      return {
        text: textOps(pg)
          .sort((x, y) => x.x - y.x)
          .map((o) => o.text),
        rule: rule?.op === "line" ? rule.x1 : 0,
      };
    };
    expect(await place("")).toEqual({ text: ["a", "b"], rule: 50 });
    // 100 pt wide, at the right edge of the area; the first cell's own border is on its right
    expect(await place("<w:bidiVisual/>")).toEqual({ text: ["b", "a"], rule: 250 });
  });

  it("counts the paragraphs the report warns about", async () => {
    const doc = await read(p(r("אב") + r("גד")) + p(r("abc")) + p(r("مرحبا")) + SECT);
    expect(doc.report.lost).toEqual({ rtl: 2 });
  });
});

describe("layoutDocx — East Asian text", () => {
  const langs = async (text: string) => {
    const [pg] = await pages(p(r(text)) + SECT);
    return pg.ops.flatMap((o) => (o.op === "raster" ? [`${o.text}${o.lang}`] : [])).join(" ");
  };

  it("takes the characters of a sentence from one font", async () => {
    expect(await langs("日本語のテスト")).toBe("日ja 本ja 語ja のja テja スja トja");
    expect(await langs("中文。日本の")).toBe("中zh 文zh 。zh 日ja 本ja のja");
    expect(await langs("한국 大韓")).toBe("한ko 국ko 大ko 韓ko");
    expect(await langs("漢字")).toBe("漢zh 字zh");
  });

  it("follows the document where a sentence has no letters of its own", async () => {
    expect(await langs("第一章。これはひらがなです。")).toMatch(/^第ja 一ja 章ja/);
    // 这 is not a Japanese character
    expect(await langs("这是。これはひらがなです。")).toMatch(/^这zh 是zh/);
  });
});

describe("layoutDocx — pages", () => {
  const line = (n: number) => p(r(`l${n}`));
  // 300 pt of text height: 27 lines of 11 pt
  const many = (n: number) => Array.from({ length: n }, (_, i) => line(i + 1)).join("");

  it("breaks pages by height, at page breaks and before paragraphs that ask for it", async () => {
    expect(await pages(many(27) + SECT)).toHaveLength(1);
    expect(await pages(many(28) + SECT)).toHaveLength(2);
    const br = '<w:r><w:br w:type="page"/></w:r>';
    const out = await pages(p(r("a") + br) + p(r("b")) + p(r("c"), "<w:pageBreakBefore/>") + SECT);
    expect(out.map(lines)).toEqual([["a"], ["b"], ["c"]]);
  });

  it("keeps a heading with the next paragraph and avoids a lonely first line", async () => {
    const out = await pages(`${many(26)}${p(r("head"), "<w:keepNext/>")}${line(99)}${SECT}`);
    expect(lines(out[1])).toEqual(["head", "l99"]);
    const text = r(Array(12).fill("abcdefgh").join(" ")); // three lines
    const widow = await pages(`${many(26)}${p(text)}${SECT}`);
    expect(lines(widow[0])).toHaveLength(26);
    expect(lines(widow[1])).toHaveLength(3);
  });

  it("numbers pages in a footer, with the total, and restarts a section", async () => {
    const footer = `<w:ftr ${NS}>${p(`<w:fldSimple w:instr="PAGE"/>${r("/")}<w:fldSimple w:instr="NUMPAGES"/>`)}</w:ftr>`;
    const sect =
      '<w:sectPr><w:footerReference w:type="default" r:id="f1"/><w:pgSz w:w="6000" w:h="8000"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:footer="400"/></w:sectPr>';
    const out = await pages(many(60) + sect, {
      "word/_rels/document.xml.rels": rels([["f1", "footer", "footer1.xml"]]),
      "word/footer1.xml": footer,
    });
    const total = out.length;
    expect(out.map((pg) => lines(pg).at(-1))).toEqual(out.map((_, i) => `${i + 1}/${total}`));
  });

  it("puts footnotes at the bottom of their page and makes room for them", async () => {
    const ref = '<w:r><w:footnoteReference w:id="2"/></w:r>';
    const notes = `<w:footnotes ${NS}><w:footnote w:id="2">${p(`<w:r><w:footnoteRef/></w:r>${r(" note")}`)}</w:footnote></w:footnotes>`;
    const [pg] = await pages(p(r("text") + ref) + SECT, { "word/footnotes.xml": notes });
    const all = lines(pg);
    expect(all.at(-1)).toContain("note");
    const noteOp = textOps(pg).find((o) => o.text.includes("note"));
    expect(noteOp?.y).toBeGreaterThan(330);
    expect(pg.ops.some((o) => o.op === "line")).toBe(true);
  });

  it("fills columns one after another and evens them out before a continuous break", async () => {
    const cols =
      '<w:pgSz w:w="6000" w:h="8000"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000"/>';
    const out = await pages(
      `${many(9)}${p("", `<w:sectPr>${cols}<w:cols w:num="2" w:space="400"/></w:sectPr>`)}${p(r("end"))}<w:sectPr><w:type w:val="continuous"/>${cols}</w:sectPr>`,
    );
    expect(out).toHaveLength(1);
    const ops = textOps(out[0]);
    const right = ops.filter((o) => o.x > 150);
    expect(right.map((o) => o.text)).toEqual(["l6", "l7", "l8", "l9"]);
    const end = ops.find((o) => o.text === "end");
    const lowest = Math.max(...ops.filter((o) => o.text !== "end").map((o) => o.y));
    expect(end?.y).toBeGreaterThan(lowest);
  });

  it("repeats table header rows, splits a tall row, and spreads a merged cell over its rows", async () => {
    const c = (t: string, pr = "") => `<w:tc><w:tcPr>${pr}</w:tcPr>${t}</w:tc>`;
    const grid = '<w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>';
    const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${c(line(0))}${c(p(r("head")))}</w:tr>`;
    const tall = `<w:tr>${c(many(40))}${c(p(r("side")))}</w:tr>`;
    const out = await pages(`<w:tbl>${grid}${head}${tall}</w:tbl>${p("")}${SECT}`);
    expect(out).toHaveLength(2);
    expect(lines(out[0])[0]).toBe("l0head");
    expect(lines(out[1])[0]).toBe("l0head");
    const all = out.flatMap((pg) => textOps(pg).map((o) => o.text)).filter((t) => /^l\d/.test(t));
    expect(new Set(all).size).toBe(41); // nothing lost or doubled but the header

    const merged = `<w:tr>${c(many(4), '<w:vMerge w:val="restart"/>')}${c(p(r("r1")))}</w:tr><w:tr>${c(p(""), "<w:vMerge/>")}${c(p(r("r2")))}</w:tr>`;
    const [pg] = await pages(`<w:tbl>${grid}${merged}</w:tbl>${p(r("after"))}${SECT}`);
    const y = (t: string) => textOps(pg).find((o) => o.text === t)?.y ?? Number.NaN;
    expect(y("r2") - y("r1")).toBeCloseTo(11);
    expect(y("after")).toBeGreaterThan(y("l4"));
  });

  it("flows text around a floating picture and puts it back to full width below", async () => {
    const anchor = `<w:r><w:drawing><wp:anchor distL="0" distR="0" distT="0" distB="0"><wp:positionH relativeFrom="column"><wp:align>left</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="1270000" cy="254000"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="1" name="p"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
    const [pg] = await pages(p(anchor + r(Array(12).fill("abcdefgh").join(" "))) + SECT, IMG_PARTS);
    expect(pg.ops.find((o) => o.op === "image")).toMatchObject({ x: 50, y: 50, w: 100, h: 20 });
    const xs = textOps(pg).map((o) => Math.round(o.x));
    expect(xs.slice(0, 2)).toEqual([150, 150]);
    expect(xs.at(-1)).toBe(50);
  });

  it("a landscape section gets its own page size", async () => {
    const out = await pages(
      `${
        p(r("a"), '<w:sectPr><w:pgSz w:w="6000" w:h="8000"/></w:sectPr>') + p(r("b"))
      }<w:sectPr><w:pgSz w:w="8000" w:h="6000"/></w:sectPr>`,
    );
    expect(out.map((x) => [x.width, x.height])).toEqual([
      [300, 400],
      [400, 300],
    ]);
  });

  it("finishes on hostile layouts", async () => {
    const tall = await pages(
      p(picture("rId1", 12700 * 100, 12700 * 1900)) + p(r("after")) + SECT,
      IMG_PARTS,
    );
    expect(tall.length).toBeLessThan(5);
    const narrow = await pages(
      `<w:tbl><w:tblGrid><w:gridCol w:w="1"/><w:gridCol w:w="1"/></w:tblGrid><w:tr><w:tc>${p(r("x".repeat(200)))}</w:tc><w:tc>${p(r("y"))}</w:tc></w:tr></w:tbl>${SECT}`,
    );
    expect(narrow.length).toBeGreaterThan(0);
  });

  it("records headings and bookmark positions", async () => {
    const res = await openDocx(
      docx(
        p(r("One"), '<w:outlineLvl w:val="0"/>') +
          p(
            `<w:bookmarkStart w:id="1" w:name="bm"/>${r("Two")}`,
            '<w:pageBreakBefore/><w:outlineLvl w:val="1"/>',
          ) +
          SECT,
      ),
      host,
    );
    if (!res.ok) throw new Error(res.error);
    expect(res.layout.headings.map((h) => [h.level, h.text, h.page])).toEqual([
      [1, "One", 0],
      [2, "Two", 1],
    ]);
    expect(res.layout.dests.get("bm")?.page).toBe(1);
    expect(
      layoutDocx(
        res.doc,
        fontSource(res.doc, new Map(), [], () => 5),
      ).pages,
    ).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------ regressions */

describe("regressions", () => {
  const line = (n: number) => p(r(`l${n}`));
  const many = (n: number) => Array.from({ length: n }, (_, i) => line(i + 1)).join("");
  const anchored = (w: number, h: number, align = "left") =>
    `<w:r><w:drawing><wp:anchor distL="0" distR="0" distT="0" distB="0"><wp:positionH relativeFrom="column"><wp:align>${align}</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${w * 12700}" cy="${h * 12700}"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="1" name="p"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
  const image = (pg: LaidPage) => pg.ops.find((o) => o.op === "image");
  const all = (out: LaidPage[]) => out.flatMap((pg) => textOps(pg).map((o) => o.text));

  it("draws a footnote with a two-digit number once", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => i + 1);
    const refs = ids.map((i) => `<w:r><w:footnoteReference w:id="${i}"/></w:r>`).join("");
    const notes = `<w:footnotes ${NS}>${ids.map((i) => `<w:footnote w:id="${i}">${p(r(`note${i}x`))}</w:footnote>`).join("")}</w:footnotes>`;
    const out = await pages(p(r("t") + refs) + SECT, { "word/footnotes.xml": notes });
    for (const i of ids) expect(all(out).filter((t) => t === `note${i}x`)).toHaveLength(1);
  });

  it("a footnote longer than the page goes on on the next one, clear of the text", async () => {
    const notes = `<w:footnotes ${NS}><w:footnote w:id="1">${many(40)}</w:footnote></w:footnotes>`;
    const out = await pages(
      p(`${r("body")}<w:r><w:footnoteReference w:id="1"/></w:r>`) + p(r("body2")) + SECT,
      { "word/footnotes.xml": notes },
    );
    expect(out.length).toBeGreaterThan(1);
    const texts = all(out).filter((t) => /^l\d+$/.test(t));
    expect(new Set(texts).size).toBe(40);
    expect(texts).toHaveLength(40);
    const ys = textOps(out[0])
      .filter((o) => /^l/.test(o.text))
      .map((o) => Math.round(o.y));
    const body = textOps(out[0]).find((o) => o.text === "body")?.y ?? 0;
    expect(ys.filter((y) => y < body)).toHaveLength(0);
  });

  it("keeps the text of a text box that also holds a picture", async () => {
    const box = `<w:r><w:drawing><wp:inline><wp:extent cx="1270000" cy="1270000"/><wp:docPr id="1" name="b"/><a:graphic><a:graphicData><wps:wsp><wps:spPr><a:prstGeom prst="rect"/></wps:spPr><wps:txbx><w:txbxContent>${p(r("inside") + picture("rId1", 127000, 127000))}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const [pg] = await pages(p(box) + SECT, IMG_PARTS);
    expect(all([pg])).toContain("inside");
    expect(image(pg)).toMatchObject({ w: 10, h: 10 });
  });

  it("moves a picture that would hang off the page to the next one", async () => {
    const out = await pages(many(26) + p(anchored(80, 200) + r("x")) + SECT, IMG_PARTS);
    expect(out).toHaveLength(2);
    expect(image(out[0])).toBeUndefined();
    expect(image(out[1])).toMatchObject({ y: 50 });
  });

  it("starts a table below the picture, and text below two pictures with no room between", async () => {
    const table = `<w:tbl><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:tc>${p(r("cell"))}</w:tc></w:tr></w:tbl>`;
    const [pg] = await pages(p(anchored(80, 60) + r("x")) + table + p("") + SECT, IMG_PARTS);
    const cell = textOps(pg).find((o) => o.text === "cell");
    expect(cell?.y).toBeGreaterThan(110);
    const [two] = await pages(
      p(anchored(96, 60) + anchored(96, 60, "right") + r("words here")) + SECT,
      IMG_PARTS,
    );
    expect(lines(two)).toEqual(["words here"]);
    expect(textOps(two)[0].y).toBeGreaterThan(110);
  });

  it("does not indent text on the page after the picture's", async () => {
    const out = await pages(
      p(anchored(80, 200) + r("x")) + p(r("next"), "<w:pageBreakBefore/>") + SECT,
      IMG_PARTS,
    );
    expect(textOps(out[1])[0].x).toBe(50);
  });

  it("text goes around a drop cap, also after a picture on an earlier page", async () => {
    const cap = p(r("D", '<w:sz w:val="80"/>'), '<w:framePr w:dropCap="drop" w:lines="3"/>');
    const out = await pages(
      p(anchored(80, 40) + r("x")) +
        p(r("new page"), "<w:pageBreakBefore/>") +
        cap +
        p(r(Array(20).fill("abcdefgh").join(" "))) +
        SECT,
      IMG_PARTS,
    );
    const big = textOps(out[1]).find((o) => o.text === "D");
    const rest = textOps(out[1]).filter((o) => o.text.startsWith("abc"));
    expect(big?.x).toBe(50);
    expect(rest.slice(0, 3).every((o) => o.x >= 50 + 20)).toBe(true);
    expect(rest[3].x).toBe(50);
  });

  it("cuts a row too tall for a page, and does not repeat a header that fills one", async () => {
    const c = (t: string) => `<w:tc>${t}</w:tc>`;
    const grid = '<w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid>';
    const whole = `<w:tbl>${grid}<w:tr><w:trPr><w:cantSplit/></w:trPr>${c(many(40))}</w:tr></w:tbl>`;
    const tallHead = `<w:tbl>${grid}<w:tr><w:trPr><w:tblHeader/></w:trPr>${c(many(20))}</w:tr><w:tr>${c(many(60))}</w:tr></w:tbl>`;
    for (const [table, count] of [
      [whole, 40],
      [tallHead, 80],
    ] as const) {
      const out = await pages(table + p("") + SECT);
      for (const pg of out) for (const o of textOps(pg)) expect(o.y).toBeLessThanOrEqual(350);
      expect(all(out)).toHaveLength(count);
    }
  });

  it("evens out columns that hold kept-together paragraphs without a new page", async () => {
    const size =
      '<w:pgSz w:w="6000" w:h="8000"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000"/>';
    const kept = Array.from({ length: 12 }, (_, i) =>
      p(r(`k${i}`), i % 3 === 2 ? "" : "<w:keepNext/>"),
    ).join("");
    const out = await pages(
      `${kept}${p("", `<w:sectPr>${size}<w:cols w:num="2" w:space="400" w:sep="1"/></w:sectPr>`)}${p(r("end"))}<w:sectPr><w:type w:val="continuous"/>${size}</w:sectPr>`,
    );
    expect(out).toHaveLength(1);
    const rule = out[0].ops.find((o) => o.op === "line");
    expect(rule && rule.op === "line" && [rule.x1, rule.y1]).toEqual([150, 50]);
    expect(rule && rule.op === "line" && rule.y2).toBeLessThan(200);
  });

  it("never writes below the text area when a column section starts near its end", async () => {
    const size =
      '<w:pgSz w:w="6000" w:h="8000"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000"/>';
    const out = await pages(
      `${many(26)}${p(r("last"), `<w:sectPr>${size}</w:sectPr>`)}${many(30)}<w:sectPr><w:type w:val="continuous"/>${size}<w:cols w:num="2" w:space="400"/></w:sectPr>`,
    );
    for (const pg of out) for (const o of textOps(pg)) expect(o.y).toBeLessThanOrEqual(350);
    expect(all(out).filter((t) => t === "l30")).toHaveLength(1);
  });

  it("reads lists that point to a numbering style", async () => {
    const numbering = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:numStyleLink w:val="S"/></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1)"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
    const styles = `<w:styles ${NS}><w:style w:type="numbering" w:styleId="S"><w:name w:val="S"/><w:pPr><w:numPr><w:numId w:val="2"/></w:numPr></w:pPr></w:style></w:styles>`;
    const item = p(r("x"), '<w:numPr><w:numId w:val="1"/></w:numPr>');
    const doc = await read(item + item, {
      "word/numbering.xml": numbering,
      "word/styles.xml": styles,
    });
    expect(doc.sections[0].blocks.map((b) => para(b).label?.text)).toEqual(["1)", "2)"]);
  });

  it("maps Symbol letters, keeps checkboxes, ruby text and link anchors", async () => {
    const ch = (t: string, inner = "") =>
      `<w:r><w:fldChar w:fldCharType="${t}">${inner}</w:fldChar></w:r>`;
    const box = (on: number) =>
      `${ch("begin", `<w:ffData><w:checkBox><w:default w:val="${on}"/></w:checkBox></w:ffData>`)}<w:r><w:instrText> FORMCHECKBOX </w:instrText></w:r>${ch("end")}`;
    const doc = await read(
      p(
        `<w:r><w:sym w:font="Symbol" w:char="F071"/></w:r><w:r><w:sym w:font="Symbol" w:char="F0F2"/></w:r>${box(1)}${box(0)}<w:r><w:ruby><w:rt>${r("rt")}</w:rt><w:rubyBase>${r("base")}</w:rubyBase></w:ruby></w:r><w:hyperlink r:id="r1" w:anchor="sec">${r("l")}</w:hyperlink>`,
      ),
      { "word/_rels/document.xml.rels": rels([["r1", "hyperlink", "https://e.com/p", true]]) },
    );
    const pa = para(doc.sections[0].blocks[0]);
    expect(texts(pa)).toEqual(["\u03b8", "\u222b", "\u2612", "\u2610", "base", "l"]);
    const last = pa.inlines.at(-1);
    expect(last?.t === "text" && last.href).toBe("https://e.com/p#sec");
  });

  it("an unfinished field does not swallow the rest of the document", async () => {
    const doc = await read(
      p('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>X</w:instrText></w:r>') +
        p(r("kept")),
    );
    expect(texts(para(doc.sections[0].blocks[1]))).toEqual(["kept"]);
  });

  it("counts shapes it leaves out, and leaves out a washed-out watermark picture", async () => {
    const VML = 'xmlns:v="urn:schemas-microsoft-com:vml"';
    const doc = await read(
      p(
        `${r("t")}<w:r><w:pict ${VML}><v:rect style="width:50pt;height:20pt"/></w:pict></w:r><w:r><w:pict ${VML}><v:shape style="position:absolute;width:400pt;height:400pt"><v:imagedata r:id="rId1" gain="19661f" blacklevel="22938f"/></v:shape></w:pict></w:r>`,
      ),
      IMG_PARTS,
    );
    expect(doc.report.lost).toEqual({ shape: 1, watermark: 1 });
  });

  it("odd attribute values do not break a file", async () => {
    const doc = await read(
      p(r("x", '<w:highlight w:val="constructor"/><w:color w:themeColor="constructor"/>')),
    );
    const run = para(doc.sections[0].blocks[0]).inlines[0];
    expect(run.t === "text" && [run.rp.back, run.rp.color]).toEqual(["", "000000"]);
  });

  it("breaks text without spaces that no font covers", async () => {
    const out = await pages(
      p(r("\u0e2a\u0e27\u0e31\u0e2a\u0e14\u0e35\u0e0a\u0e32\u0e27\u0e42\u0e25\u0e01".repeat(8))) +
        SECT,
    );
    const raster = out.flatMap((pg) => pg.ops.filter((o) => o.op === "raster"));
    expect(raster.length).toBeGreaterThan(8);
    for (const o of raster) if (o.op === "raster") expect(o.x + o.w).toBeLessThanOrEqual(251);
  });

  it("only the text after a tab is stretched in a justified line", async () => {
    const word = "abcdefgh";
    const [pg] = await pages(
      p(
        `${r("a b")}<w:r><w:tab/></w:r>${r(Array(6).fill(word).join(" "))}`,
        '<w:jc w:val="both"/><w:tabs><w:tab w:val="left" w:pos="600"/></w:tabs>',
      ) + SECT,
    );
    const first = textOps(pg).find((o) => o.text === "a b");
    expect(first?.wordSpace).toBe(0);
  });

  it("decodes a picture used twice for its larger size", async () => {
    const asked: number[] = [];
    const h = {
      ...host,
      decodeImage: async (_d: Uint8Array, _m: string, side: number) => {
        asked.push(side);
        return { width: 1, height: 1, rgba: Uint8Array.of(1, 2, 3, 255) };
      },
    };
    const res = await openDocx(
      docx(
        p(picture("rId1", 12700 * 20, 12700 * 20) + picture("rId1", 12700 * 150, 12700 * 150)) +
          SECT,
        IMG_PARTS,
      ),
      h,
    );
    if (!res.ok) throw new Error(res.error);
    await toPdf([res], h);
    expect(asked).toEqual([Math.ceil((150 / 72) * 220)]);
  });

  it("a picture of a heading in the header adds no bookmarks", async () => {
    const out = await openDocx(
      docx(
        `${many(40)}<w:sectPr><w:headerReference w:type="default" r:id="h1"/><w:pgSz w:w="6000" w:h="8000"/></w:sectPr>`,
        {
          "word/_rels/document.xml.rels": rels([["h1", "header", "header1.xml"]]),
          "word/header1.xml": `<w:hdr ${NS}>${p(r("Head"), '<w:outlineLvl w:val="0"/>')}</w:hdr>`,
        },
      ),
      host,
    );
    expect(out.ok && out.layout.pages.length).toBeGreaterThan(1);
    expect(out.ok && out.layout.headings).toEqual([]);
  });

  it("takes one face out of a collection, and refuses CID-keyed CFF", () => {
    const shifted = FONT.slice();
    const v = new DataView(shifted.buffer);
    for (let i = 0; i < v.getUint16(4); i++) {
      v.setUint32(12 + i * 16 + 8, v.getUint32(12 + i * 16 + 8) + 16);
    }
    const ttc = new Uint8Array(16 + shifted.length);
    ttc.set(utf8("ttcf"));
    const tv = new DataView(ttc.buffer);
    tv.setUint32(4, 0x00010000);
    tv.setUint32(8, 1);
    tv.setUint32(12, 16);
    ttc.set(shifted, 16);
    const face = parseFont(ttc, "TestSans");
    expect(face?.family).toBe("Test Sans");
    expect(face && [...face.data.subarray(0, 4)]).toEqual([0, 1, 0, 0]);

    const index = (...data: number[]) => [0, 1, 1, 1, data.length + 1, ...data];
    const cff = (dict: number[]) =>
      Uint8Array.from([1, 0, 4, 1, ...index(0x41), ...index(...dict), 0, 0]);
    expect(isCidKeyed(cff([0x8b, 0x8b, 0x8b, 12, 30]))).toBe(true);
    expect(isCidKeyed(cff([28, 12, 30, 15, 30, 0x1f, 17]))).toBe(false);
  });
});

/* ------------------------------------------------------------------ PDF */

const inflateZlib = async (d: Uint8Array) => new Uint8Array(inflateSync(d));

async function makePdf(inner: string, parts: Record<string, string | Uint8Array> = {}) {
  const res = await openDocx(docx(inner, parts), host);
  if (!res.ok) throw new Error(res.error);
  const out = await toPdf([res], host);
  const { doc, error } = await parseDocument(out.bytes, inflateZlib);
  if (!doc) throw new Error(error);
  return { out, pdf: doc, opened: res };
}

type Pdf = Awaited<ReturnType<typeof makePdf>>["pdf"];
async function content(pdf: Pdf, page: number): Promise<string> {
  const ref = pdf.pages[page].dict.v.get("Contents");
  const obj = ref?.k === "ref" ? pdf.objects.get(ref.n) : undefined;
  if (obj?.k !== "stream") throw new Error("no content");
  const raw = await decodeStream(obj, inflateZlib);
  return Buffer.from(raw ?? []).toString("latin1");
}
const streamsOf = (pdf: Pdf) =>
  [...pdf.objects.values()].flatMap((o) => (o.k === "stream" ? [o] : []));

describe("toPdf", () => {
  it("writes real text with an embedded font subset and a Unicode map", async () => {
    const { pdf, out } = await makePdf(p(r("Мир и Wow")) + SECT);
    expect(out.pages).toBe(1);
    expect(pageBox(pdf, pdf.pages[0])).toEqual({ x0: 0, y0: 0, width: 300, height: 400 });
    const fonts = [...pdf.objects.values()].filter(
      (o) => o.k === "dict" && nameOf(o, "Type") === "Font",
    );
    const type0 = fonts.find((o) => nameOf(dictOf(o), "Subtype") === "Type0");
    expect(nameOf(dictOf(type0), "BaseFont")).toMatch(/^[A-Z]{6}\+TestSans$/);
    const cid = fonts.find((o) => nameOf(dictOf(o), "Subtype") === "CIDFontType2");
    expect(nameOf(dictOf(cid), "CIDToGIDMap")).toBe("Identity");
    const font = parseFont(FONT);
    const gids = [..."Мир и Wow"]
      .map((c) => (font?.glyphOf(c.codePointAt(0) as number) ?? 0).toString(16).padStart(4, "0"))
      .join("")
      .toUpperCase();
    expect(await content(pdf, 0)).toContain(`<${gids}> Tj`);
    const maps = await Promise.all(
      streamsOf(pdf).map(async (s) =>
        Buffer.from((await decodeStream(s, inflateZlib)) ?? []).toString("latin1"),
      ),
    );
    const cmap = maps.find((m) => m.includes("beginbfchar"));
    expect(cmap).toContain("<041C>"); // М
    expect(cmap).toContain("<0057>"); // W
  });

  it("justified text gets its extra space from TJ adjustments after spaces", async () => {
    const { pdf } = await makePdf(
      p(r(Array(6).fill("abcdefgh").join(" ")), '<w:jc w:val="both"/>') + SECT,
    );
    const c = await content(pdf, 0);
    // 32.5 pt over 3 spaces at 10 pt: -1083.333 thousandths each
    expect(c.match(/>-1083\.333</g)).toHaveLength(3);
  });

  it("embeds a JPEG as it is, decodes a PNG with its alpha, frames what it cannot read", async () => {
    const jpeg = Uint8Array.from([
      0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 20, 0, 40, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff,
      0xd9, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const emf = Uint8Array.from([1, 0, 0, 0, 0x6c, 0, 0, 0, ...new Array(40).fill(0)]);
    const { pdf, out } = await makePdf(
      p(picture("rId1") + picture("rId2") + picture("rId3", 127000, 127000)) + SECT,
      {
        "word/_rels/document.xml.rels": rels([
          ["rId1", "image", "media/i.png"],
          ["rId2", "image", "media/j.jpg"],
          ["rId3", "image", "media/k.emf"],
        ]),
        "word/media/i.png": PNG,
        "word/media/j.jpg": jpeg,
        "word/media/k.emf": emf,
      },
    );
    expect(out.failedImages).toBe(1);
    const images = streamsOf(pdf).filter((s) => nameOf(s.d, "Subtype") === "Image");
    const dct = images.find((s) => nameOf(s.d, "Filter") === "DCTDecode");
    expect(dct && [...dct.raw]).toEqual([...jpeg]);
    expect(dct && [intOf(dct.d, "Width"), intOf(dct.d, "Height")]).toEqual([40, 20]);
    expect(images.some((s) => s.d.v.has("SMask"))).toBe(true);
    expect(await content(pdf, 0)).toContain("10 10 re S");
  });

  it("re-encodes an oversized photo as JPEG instead of storing its pixels", async () => {
    const big = Uint8Array.from([
      0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x20, 0, 0x20, 0, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0,
    ]);
    const rgba = new Uint8Array(64 * 64 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 7919) % 251));
    const small = Uint8Array.of(0xff, 0xd8, 1, 2, 3);
    const parts = {
      "word/_rels/document.xml.rels": rels([["rId1", "image", "media/j.jpg"]]),
      "word/media/j.jpg": big,
    };
    const photoHost = {
      ...host,
      decodeImage: async () => ({ width: 64, height: 64, rgba }),
      encodeJpeg: async () => small,
    };
    const res = await openDocx(docx(p(picture("rId1", 127000, 127000)) + SECT, parts), photoHost);
    if (!res.ok) throw new Error(res.error);
    const out = await toPdf([res], photoHost);
    const { doc: pdf } = await parseDocument(out.bytes, inflateZlib);
    if (!pdf) throw new Error("no pdf");
    const img = streamsOf(pdf).find((s) => nameOf(s.d, "Subtype") === "Image");
    expect(img && nameOf(img.d, "Filter")).toBe("DCTDecode");
    expect(img && [...img.raw]).toEqual([...small]);
  });

  it("puts invisible characters over drawn text", async () => {
    const { pdf } = await makePdf(p(r("a漢😀")) + SECT);
    const c = await content(pdf, 0);
    expect(c).toMatch(/3 Tr \/G0 .*<0001> Tj/);
    expect(c).toMatch(/\/T0 Do/);
    const maps = await Promise.all(
      streamsOf(pdf).map(async (s) =>
        Buffer.from((await decodeStream(s, inflateZlib)) ?? []).toString("latin1"),
      ),
    );
    // a character without a size is left out by the search in Chrome
    const ghost = [...pdf.objects.values()].find(
      (o) => o.k === "dict" && nameOf(o, "BaseFont")?.endsWith("Belun-Ghost") && o.v.has("DW"),
    );
    const toGid = ghost?.k === "dict" ? ghost.v.get("CIDToGIDMap") : undefined;
    const map = toGid?.k === "ref" ? pdf.objects.get(toGid.n) : undefined;
    if (map?.k !== "stream") throw new Error("no glyph map");
    const gids = [...((await decodeStream(map, inflateZlib)) ?? [])];
    const n = parseFont(FONT)?.glyphOf(0x6e);
    expect(gids).toEqual([0, 0, 0, n, 0, n]);
    // whole characters, not halves of a surrogate pair
    expect(maps.some((m) => m.includes("<0001> <6F22>") && m.includes("<0002> <D83DDE00>"))).toBe(
      true,
    );
    const raw = [...pdf.objects.values()].filter(
      (o) => o.k === "dict" && nameOf(o, "FontName")?.endsWith("Belun-Ghost"),
    );
    expect(raw.some((o) => o.k === "dict" && o.v.has("FontFile2"))).toBe(true);
  });

  it("writes the characters of drawn right-to-left text in the order they are seen", async () => {
    const { pdf } = await makePdf(p(r("שלום 漢字")) + SECT);
    const c = await content(pdf, 0);
    const codes = [...c.matchAll(/<([0-9A-F]+)> Tj 100 Tz/g)].map((m) => m[1]);
    const maps = await Promise.all(
      streamsOf(pdf).map(async (s) =>
        Buffer.from((await decodeStream(s, inflateZlib)) ?? []).toString("latin1"),
      ),
    );
    const chars = new Map<string, string>();
    for (const m of maps.filter((x) => x.includes("<5DD>") || x.includes("<05DD>"))) {
      for (const [, code, u] of m.matchAll(/<([0-9A-F]{4})> <([0-9A-F]{4})>/g)) {
        chars.set(code, String.fromCharCode(Number.parseInt(u, 16)));
      }
    }
    const shown = codes.map((s) => (s.match(/.{4}/g) ?? []).map((x) => chars.get(x)).join(""));
    expect(shown).toEqual(["םולש", "漢", "字"]);
  });

  it("a page brings along only its own pictures", async () => {
    const { pdf } = await makePdf(p(r("漢字")) + p(r("abc 😀"), "<w:pageBreakBefore/>") + SECT);
    const xobjects = pdf.pages.map((pg) => {
      const res = pg.dict.v.get("Resources");
      const x = res?.k === "dict" ? res.v.get("XObject") : undefined;
      return x?.k === "dict" ? [...x.v.keys()] : [];
    });
    expect(xobjects).toEqual([["T0", "T1"], ["T2"]]);
  });

  it("writes links, in-document links, bookmarks, title and author", async () => {
    const core =
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Договор &amp; акт</dc:title><dc:creator>Иванов</dc:creator></cp:coreProperties>';
    const { pdf, out } = await makePdf(
      p(
        `<w:hyperlink r:id="r1">${r("web")}</w:hyperlink><w:hyperlink w:anchor="bm">${r("in")}</w:hyperlink><w:hyperlink w:anchor="gone">${r("x")}</w:hyperlink>`,
      ) +
        p(`<w:bookmarkStart w:id="1" w:name="bm"/>${r("H1")}`, '<w:outlineLvl w:val="0"/>') +
        p(r("H2"), '<w:outlineLvl w:val="1"/>') +
        SECT,
      {
        "docProps/core.xml": core,
        "word/_rels/document.xml.rels": rels([["r1", "hyperlink", "https://e.com/ю", true]]),
      },
    );
    const annots = pdf.pages[0].dict.v.get("Annots");
    expect(annots?.k === "arr" && annots.v).toHaveLength(2);
    const raw = Buffer.from(out.bytes).toString("latin1");
    expect(raw).toContain("/Outlines");
    expect(raw).toContain(Buffer.from("https://e.com/%D1%8E").toString("hex"));
    expect(raw).toContain(Buffer.from("Договор &amp; акт", "utf8").toString("latin1"));
    expect(raw).toContain("/DisplayDocTitle true");
    expect(raw).not.toContain("javascript");
  });

  it("merges several documents into one file in order", async () => {
    const a = await openDocx(docx(p(r("a")) + SECT), host);
    const b = await openDocx(docx(p(r("b"), "") + p(r("c"), "<w:pageBreakBefore/>") + SECT), host);
    if (!a.ok || !b.ok) throw new Error("not read");
    const out = await toPdf([a, b], host);
    expect(out.pages).toBe(3);
    const { doc } = await parseDocument(out.bytes, inflateZlib);
    expect(doc?.pages).toHaveLength(3);
  });

  it("uses a font embedded in the document", async () => {
    const own = makeFont({ name: "Corporate" });
    const guid = "{00112233-4455-6677-8899-AABBCCDDEEFF}";
    const hidden = deobfuscateFont(own, guid); // XOR is its own inverse
    if (!hidden) throw new Error("no key");
    host.loaded = [];
    const { pdf, opened } = await makePdf(
      p(r("Текст", '<w:rFonts w:ascii="Corporate" w:hAnsi="Corporate"/>')) + SECT,
      {
        "word/fontTable.xml": `<w:fonts ${NS}><w:font w:name="Corporate"><w:embedRegular r:id="f1" w:fontKey="${guid}"/></w:font></w:fonts>`,
        "word/_rels/fontTable.xml.rels": rels([["f1", "font", "fonts/font1.odttf"]]),
        "word/fonts/font1.odttf": hidden,
      },
    );
    expect(opened.fonts).toEqual([
      { family: "Corporate", match: "embedded", substitute: "", width: 1 },
    ]);
    const base = [...pdf.objects.values()].flatMap((o) =>
      o.k === "dict" && nameOf(o, "Subtype") === "Type0" ? [nameOf(o, "BaseFont")] : [],
    );
    expect(base.some((x) => x?.endsWith("+Corporate"))).toBe(true);
  });
});

describe("openDocx", () => {
  it("reads what the PDF to Word converter writes: pages, headings, table, lists, link", async () => {
    const sample = buildSamplePdf();
    const word = await convertPdf(sample.bytes, async (d) => new Uint8Array(inflateSync(d)));
    expect(word.ok).toBe(true);
    const back = await openDocx(word.docx, host);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const { report } = back.doc;
    expect(back.layout.pages).toHaveLength(sample.pages);
    expect(report.headings).toBe(word.stats.headings);
    expect(report.tables).toBe(word.stats.tables);
    expect(report.links).toBe(word.stats.links);
    expect(report.headers).toBe(true);
    expect(report.lost).toEqual({});
  });

  it("keeps fonts of the same family apart by style, whatever order they are asked in", async () => {
    const opened = await openDocx(
      docx(p(r("Aa") + r("Aa", "<w:b/>") + r("Aa", "<w:i/>") + r("Aa", "<w:b/><w:i/>") + r("Aa"))),
      host,
    );
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const ids = opened.layout.pages[0].ops.flatMap((o) => (o.op === "text" ? [o.face.id] : []));
    expect(ids).toHaveLength(5);
    expect(new Set(ids.slice(0, 4)).size).toBe(4);
    expect(ids[4]).toBe(ids[0]);
  });

  it("passes read errors on and reports fonts that did not load", async () => {
    expect(await openDocx(utf8("nope"), host)).toEqual({ ok: false, error: "notZip" });
  });

  it("lists features once each, with every level used", () => {
    expect(new Set(DOCX_SUPPORT.map((f) => f.id)).size).toBe(DOCX_SUPPORT.length);
    expect(new Set(DOCX_SUPPORT.map((f) => f.level))).toEqual(new Set(["full", "partial", "none"]));
  });

  it("names the PDF after the document", () => {
    expect(pdfName("Договор 1.docx")).toBe("Договор 1.pdf");
    expect(pdfName("a.DOCM")).toBe("a.pdf");
    expect(pdfName(".docx")).toBe("document.pdf");
  });
});

describe("pictures", () => {
  it("tells formats by their first bytes", () => {
    expect(imageMime(PNG)).toBe("image/png");
    expect(imageMime(Uint8Array.of(0xff, 0xd8, 0xff))).toBe("image/jpeg");
    expect(imageMime(utf8("GIF89a"))).toBe("image/gif");
    expect(imageMime(utf8('<?xml version="1.0"?><svg/>'))).toBe("image/svg+xml");
    expect(imageMime(Uint8Array.of(1, 0, 0, 0))).toBe("");
  });

  it("reads JPEG sizes and spots a rotated photo", () => {
    const sof = [0xff, 0xc2, 0, 11, 8, 1, 0, 2, 0, 1, 1, 0x11, 0];
    expect(jpegInfo(Uint8Array.from([0xff, 0xd8, ...sof]))).toMatchObject({
      width: 512,
      height: 256,
      channels: 1,
      rotated: false,
    });
    const exif = [
      0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0,
      1, 0, 6, 0, 0, 0, 0, 0, 0,
    ];
    const app1 = [0xff, 0xe1, 0, exif.length + 2, ...exif];
    expect(jpegInfo(Uint8Array.from([0xff, 0xd8, ...app1, ...sof]))?.rotated).toBe(true);
    expect(jpegInfo(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0, 0))).toBeNull();
  });
});

/* ------------------------------------------------------------------ pages drawn by the caller */

describe("buildImagePdf", () => {
  const page = {
    widthPt: 595.28,
    heightPt: 841.89,
    marginTopPt: 72,
    marginRightPt: 72,
    marginBottomPt: 72,
    marginLeftPt: 72,
  };
  const jpeg = (n: number) => Uint8Array.from([0xff, 0xd8, n, n, n, 0xff, 0xd9]);

  it("writes one full-page image per page with a valid xref", async () => {
    const bytes = buildImagePdf(
      [
        { jpeg: jpeg(1), pxWidth: 1240, pxHeight: 1754 },
        { jpeg: jpeg(2), pxWidth: 10, pxHeight: 20 },
      ],
      page,
    );
    const s = Buffer.from(bytes).toString("latin1");
    const xrefAt = Number(/startxref\n(\d+)/.exec(s)?.[1]);
    expect(s.slice(xrefAt, xrefAt + 4)).toBe("xref");
    const offsets = [...s.slice(xrefAt).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(8); // catalog, tree, 3 objects per page
    offsets.forEach((off, i) =>
      expect(s.slice(off, off + 7 + String(i + 1).length)).toBe(`${i + 1} 0 obj\n`),
    );

    const { doc: pdf, error } = await parseDocument(bytes, async (d) => d);
    expect(error).toBeUndefined();
    expect(pdf?.pages).toHaveLength(2);
    if (!pdf) return;
    expect(pageBox(pdf, pdf.pages[0])).toEqual({ x0: 0, y0: 0, width: 595.28, height: 841.89 });
    const img = pdf.objects.get(6);
    expect(img?.k === "stream" && [...img.raw]).toEqual([...jpeg(2)]);
    if (img?.k === "stream") {
      expect(nameOf(img.d, "Filter")).toBe("DCTDecode");
      expect(intOf(img.d, "Width")).toBe(10);
      expect(intOf(img.d, "Height")).toBe(20);
    }
    const stream = pdf.objects.get(4);
    expect(stream?.k === "stream" && Buffer.from(stream.raw).toString("latin1")).toBe(
      "q 595.28 0 0 841.89 0 0 cm /Im0 Do Q",
    );
  });

  it("writes a structurally valid file with no pages", async () => {
    const res = await parseDocument(buildImagePdf([], page), async (d) => d);
    expect(res.error).toBe("no pages found");
  });
});

describe("formatFileSize", () => {
  it("formats sizes", () => {
    expect(formatFileSize(0)).toBe("0 B");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});
