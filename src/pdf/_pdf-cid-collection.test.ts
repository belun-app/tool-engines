// CJK composite fonts without a ToUnicode map, read through Adobe's collections
// (_pdf-cid-collection.ts, _pdf-japan1.ts, _pdf-cns1.ts, _pdf-gb1.ts, _pdf-korea1.ts): the tables'
// readings, the two kinds of font, and that a table is imported only when a font of its
// collection is met; and the Unicode CMaps of the other collections, read without a table.
// The tests run in order: a module stays loaded once it is.
import { inflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { decodeTable } from "./_pdf-cid-collection.js";
import { openPdf, renderPage } from "./pdf-to-jpg.js";
import { extractPdfText } from "./pdf-to-word.js";

/** How many times each table module was imported by the code under test. */
const loads = vi.hoisted(() => ({ count: 0, CNS1: 0, GB1: 0, Korea1: 0 }));
vi.mock("./_pdf-japan1.js", async (original) => {
  loads.count++;
  return await original();
});
vi.mock("./_pdf-cns1.js", async (original) => {
  loads.CNS1++;
  return await original();
});
vi.mock("./_pdf-gb1.js", async (original) => {
  loads.GB1++;
  return await original();
});
vi.mock("./_pdf-korea1.js", async (original) => {
  loads.Korea1++;
  return await original();
});

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));

/** One page drawing `content` with font F1 (object 10, its CIDFont 11, extra objects after). */
function makePdf(content: string, objects: Record<number, string>): Uint8Array {
  const bodies: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 10 0 R >> >> /Contents 4 0 R >>",
    4: `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...objects,
  };
  let pdf = "%PDF-1.4\n";
  for (const [n, body] of Object.entries(bodies)) pdf += `${n} 0 obj\n${body}\nendobj\n`;
  return latin1(`${pdf}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

const JAPAN1 = "<< /Registry (Adobe) /Ordering (Japan1) /Supplement 4 >>";
const IDENTITY = "<< /Registry (Adobe) /Ordering (Identity) /Supplement 0 >>";

/** A Type 0 font under `encoding` over a CIDFontType2 of `info`, not embedded. */
const font = (encoding: string, info: string, extra = "", w = "") => ({
  10: `<< /Type /Font /Subtype /Type0 /BaseFont /MS-Mincho /Encoding /${encoding} /DescendantFonts [11 0 R] ${extra} >>`,
  11: `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /MS-Mincho /CIDSystemInfo ${info} /DW 1000 ${w} >>`,
});

/** The page's text in text mode, its glyphs' left edges and its lost glyphs. */
async function read(content: string, objects: Record<number, string>) {
  const opened = await openPdf(makePdf(content, objects), inflate);
  if (!opened.doc) throw new Error(opened.error);
  const page = await renderPage(opened.doc, 0, inflate, { text: true });
  if (!page) throw new Error("no page");
  const glyphs = page.ops.flatMap((o) => (o.t === "text" ? o.glyphs : []));
  return {
    text: glyphs.map((g) => g.c).join(""),
    xs: glyphs.map((g) => Math.round(g.x * 100) / 100),
    lost: page.lostGlyphs ?? 0,
  };
}

/** The CIDs of 日 本 語 あ い in Adobe-Japan1, as one Identity-H string. */
const NIHONGO = "<0CD40E8A07A0034B034D>";

describe("Adobe-Japan1 table", () => {
  it("gives each CID its character, the plain form over radicals, presentation forms and spaces", async () => {
    // The module itself, not through the mock that counts the engine's imports.
    const { JAPAN1_CIDS, japan1Table, japan1Utf16 } =
      await vi.importActual<typeof import("./_pdf-japan1.js")>("./_pdf-japan1.js");
    const table = japan1Table();
    expect(table.length).toBe(JAPAN1_CIDS);
    const at = (cid: number) => String.fromCodePoint(table[cid]);
    // Proportional and half-width Latin, the yen of JIS-Roman, the ideographic space.
    expect([1, 34, 61, 231, 264, 633].map(at)).toEqual([" ", "A", "¥", " ", "A", "\u3000"]);
    // Kana and kanji of JIS X 0208; U+5315 rather than KANGXI RADICAL SPOON (U+2F14).
    expect([843, 845, 1125, 3284, 4301].map(at)).toEqual(["あ", "い", "亜", "日", "匕"]);
    // The vertical comma and bracket read as the characters they turn.
    expect([7887, 7911].map(at)).toEqual(["、", "「"]);
    // CID 0 is .notdef: no character.
    expect(table[0]).toBe(0);
    // UniJIS-UTF16-H's CIDs where they are not the lowest of their character: § is the
    // full-width CID 720 (the proportional one is 106), EM SPACE the ideographic space.
    const utf16 = japan1Utf16();
    expect([utf16.get(0xa7), utf16.get(0x2003), utf16.get(0x41)]).toEqual([720, 633, undefined]);
  });
});

describe("Japanese fonts without ToUnicode", () => {
  it("loads the table at the first Japan1 font without a map of its own, not before, and once", async () => {
    const helvetica = { 10: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>" };
    expect((await read("BT /F1 10 Tf (Plain) Tj ET", helvetica)).text).toBe("Plain");
    // Adobe's Identity ordering: the CIDs are glyph numbers, which no collection names.
    expect((await read(`BT /F1 10 Tf ${NIHONGO} Tj ET`, font("Identity-H", IDENTITY))).lost).toBe(
      5,
    );
    // A ToUnicode map is read before the collection, which then is not needed.
    const cmap =
      "1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfchar <034B> <0058> endbfchar";
    const mapped = await read("BT /F1 10 Tf <034B> Tj ET", {
      ...font("Identity-H", JAPAN1, "/ToUnicode 12 0 R"),
      12: `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`,
    });
    expect(mapped.text).toBe("X");
    expect(loads.count).toBe(0);

    const page = await read(`BT /F1 10 Tf ${NIHONGO} Tj ET`, font("Identity-H", JAPAN1));
    expect(page.text).toBe("日本語あい");
    expect(page.lost).toBe(0);
    expect(loads.count).toBe(1);
    expect((await read(`BT /F1 10 Tf ${NIHONGO} Tj ET`, font("Identity-V", JAPAN1))).text).toBe(
      "日本語あい",
    );
    expect(loads.count).toBe(1);
  });

  it("reads a font under UniJIS-UTF16-H as UTF-16, with the widths /W gives its CIDs", async () => {
    // "A" is CID 34 (700/1000 em here), § the full-width CID 720 (900), not the proportional 106;
    // 日 has no width of its own: DW.
    const page = await read(
      "BT /F1 10 Tf <65E50041004100A70041> Tj ET",
      font("UniJIS-UTF16-H", JAPAN1, "", "/W [34 [700] 106 [300] 720 [900]]"),
    );
    expect(page.text).toBe("日AA§A");
    expect(page.xs).toEqual([0, 10, 17, 24, 33]);
  });

  it("reads a font under another collection's Unicode CMap as UTF-16, with its ASCII widths", async () => {
    // Acrobat's MSung-Light, not embedded, under UniCNS-UCS2-H with no ToUnicode map: "1" is
    // CID 18 (500/1000 em), the space CID 1 (250); 中 華 年 have no width of their own: DW.
    const cns1 = "<< /Registry (Adobe) /Ordering (CNS1) /Supplement 3 >>";
    const before = loads.count;
    for (const encoding of ["UniCNS-UCS2-H", "UniGB-UTF16-H", "UniKS-UCS2-V"]) {
      const page = await read(
        "BT /F1 10 Tf <4E2D83EF0031003100205E74> Tj ET",
        font(encoding, cns1, "", "/W [1 [250] 17 [500 500]]"),
      );
      expect(page.text).toBe("中華11 年");
      expect(page.xs).toEqual([0, 10, 20, 25, 30, 32.5]);
      expect(page.lost).toBe(0);
    }
    // No table is needed for them.
    expect(loads.count).toBe(before);
    const pdf = makePdf(
      "BT /F1 10 Tf <4E2D83EF0031> Tj ET",
      font("UniCNS-UCS2-H", cns1, "", "/W [17 [500 500]]"),
    );
    expect((await extractPdfText(pdf, inflate)).pages.join("")).toContain("中華1");
  });

  it("reads such a font in the text-only extractor too", async () => {
    const pdf = makePdf(`BT /F1 10 Tf ${NIHONGO} Tj ET`, font("Identity-H", JAPAN1));
    const extracted = await extractPdfText(pdf, inflate);
    expect(extracted.pages.join("")).toContain("日本語あい");
  });
});

/** A collection's CIDSystemInfo. */
const info = (ordering: string) => `<< /Registry (Adobe) /Ordering (${ordering}) /Supplement 0 >>`;

describe("Adobe-CNS1, -GB1 and -Korea1 tables", () => {
  it("give each CID its character", async () => {
    const cns1 = await vi.importActual<typeof import("./_pdf-cns1.js")>("./_pdf-cns1.js");
    const gb1 = await vi.importActual<typeof import("./_pdf-gb1.js")>("./_pdf-gb1.js");
    const korea1 = await vi.importActual<typeof import("./_pdf-korea1.js")>("./_pdf-korea1.js");
    const read = (table: Uint32Array, cids: number[]) =>
      cids.map((cid) => (table[cid] ? String.fromCodePoint(table[cid]) : "")).join("");
    const tables = [
      decodeTable(cns1.CNS1_CIDS, cns1.CNS1_DATA),
      decodeTable(gb1.GB1_CIDS, gb1.GB1_DATA),
      decodeTable(korea1.KOREA1_CIDS, korea1.KOREA1_DATA),
    ];
    expect(tables.map((t) => t.length)).toEqual([19179, 30572, 18352]);
    // CID 0 is .notdef; CID 1 the space and the ASCII characters after it, in every collection.
    for (const t of tables) expect(read(t, [0, 1, 34, 66])).toBe(" Aa");
    // Big5's 中華民國臺灣，。 in CNS1, GB 2312's 中华人民共和国 in GB1, KS X 1001's 대한민국 in Korea1.
    expect(read(tables[0], [661, 3382, 847, 2615, 4221, 5956, 100, 102])).toBe("中華民國臺灣，。");
    expect(read(tables[1], [4559, 1983, 3238, 2806, 1803, 1924, 1875])).toBe("中华人民共和国");
    expect(read(tables[2], [1536, 3296, 1977, 1204])).toBe("대한민국");
  });

  it("give a CID its character, not the private-use value a CMap also gives it", async () => {
    const cns1 = await vi.importActual<typeof import("./_pdf-cns1.js")>("./_pdf-cns1.js");
    const gb1 = await vi.importActual<typeof import("./_pdf-gb1.js")>("./_pdf-gb1.js");
    const cnsTable = decodeTable(cns1.CNS1_CIDS, cns1.CNS1_DATA);
    const gbTable = decodeTable(gb1.GB1_CIDS, gb1.GB1_DATA);
    const read = (table: Uint32Array, from: number, to: number) =>
      String.fromCodePoint(...table.slice(from, to + 1));
    // UniCNS-UTF32-H gives CIDs 506–535 both U+F6B1… and ①…⑩, ⑴…⑽, ⅰ…ⅹ.
    expect(read(cnsTable, 506, 535)).toBe("①②③④⑤⑥⑦⑧⑨⑩⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽ⅰⅱⅲⅳⅴⅵⅶⅷⅸⅹ");
    // Hong Kong ideographs: HKSCS's private-use values and their Unicode 3.1 code points.
    expect(read(cnsTable, 14000, 14000)).toBe("\u{200CC}");
    expect(read(cnsTable, 14123, 14123)).toBe("\u{23ED7}");
    expect(read(gbTable, 22048, 22048)).toBe("\u{20087}");
    // Only CIDs the CMaps give a private-use value alone keep one.
    const privateUse = (t: Uint32Array) =>
      t.filter((u) => (u >= 0xe000 && u <= 0xf8ff) || u >= 0xf0000).length;
    expect([privateUse(cnsTable), privateUse(gbTable)]).toEqual([29, 0]);
  });
});

describe("Chinese and Korean fonts without ToUnicode", () => {
  it("read their CIDs under Identity-H and -V, each collection's table loaded at its first font", async () => {
    // InDesign's subsets of ARHeiB5 and DFHeiStd (tw-gov-174271-0): CID-keyed, Adobe-CNS1, no map.
    const before = { ...loads };
    const page = await read(
      "BT /F1 10 Tf <0295 0D36 034F 0A37 0001 0041> Tj ET",
      font("Identity-H", info("CNS1")),
    );
    expect(page.text).toBe("中華民國 `");
    expect(page.lost).toBe(0);
    const circled = await read("BT /F1 10 Tf <01FA 0203> Tj ET", font("Identity-H", info("CNS1")));
    expect([circled.text, circled.lost]).toEqual(["①⑩", 0]);
    expect([
      loads.CNS1 - before.CNS1,
      loads.GB1 - before.GB1,
      loads.Korea1 - before.Korea1,
    ]).toEqual([1, 0, 0]);
    expect(loads.count).toBe(before.count);
    expect(
      (await read("BT /F1 10 Tf <0295 0D36> Tj ET", font("Identity-V", info("CNS1")))).text,
    ).toBe("中華");
    expect(
      (await read("BT /F1 10 Tf <11CF 07BF 0CA6> Tj ET", font("Identity-H", info("GB1")))).text,
    ).toBe("中华人");
    expect(
      (await read("BT /F1 10 Tf <0600 0CE0 07B9 04B4> Tj ET", font("Identity-H", info("Korea1"))))
        .text,
    ).toBe("대한민국");
    expect([
      loads.CNS1 - before.CNS1,
      loads.GB1 - before.GB1,
      loads.Korea1 - before.Korea1,
    ]).toEqual([1, 1, 1]);
    // A collection no table here reads, and Adobe's Identity ordering: lost, nothing loaded.
    expect((await read("BT /F1 10 Tf <0295> Tj ET", font("Identity-H", info("KR")))).lost).toBe(1);
    expect(loads.count).toBe(before.count);
  });

  it("read them in the text-only extractor too", async () => {
    const pdf = makePdf("BT /F1 10 Tf <0295 0D36> Tj ET", font("Identity-H", info("CNS1")));
    expect((await extractPdfText(pdf, inflate)).pages.join("")).toContain("中華");
  });
});
