/**
 * Stream filters: each decoder on known vectors, chains with predictors, and the reading tools
 * on files whose content or object streams use them. A stream that cannot be decoded must end
 * in an error or a page number in the report, never in a blank result. The tools that write a
 * PDF back are in pdf-streams.test.ts.
 */
import { constants, deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  type FilterParms,
  applyPredictor,
  completeOperators,
  decodeAscii85,
  decodeAsciiHex,
  decodeFilters,
  decodeLzw,
  decodeRunLength,
  filtersLeft,
} from "./_pdf-filters.js";
import { rgba } from "./_pdf-jpx.fixture.js";
import {
  type PVal,
  UNREADABLE_PARTS,
  decodeStream,
  pageContent,
  parseDocument,
} from "./_pdf-lib.js";
import { openPdf, renderPage } from "./pdf-to-jpg.js";
import { convertPdf, extractPdfText } from "./pdf-to-word.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const deflate = (d: Uint8Array) => new Uint8Array(deflateSync(d));
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const text = (b: Uint8Array | null | undefined) => Buffer.from(b ?? []).toString("latin1");
const hex = (b: Uint8Array) => latin1(`${Buffer.from(b).toString("hex")}>`);

/* ------------------------------------------------------------------ encoders */

function ascii85(data: Uint8Array): Uint8Array {
  let out = "";
  for (let i = 0; i < data.length; i += 4) {
    const n = Math.min(4, data.length - i);
    let v = 0;
    for (let k = 0; k < 4; k++) v = v * 256 + (data[i + k] ?? 0);
    if (v === 0 && n === 4) {
      out += "z";
      continue;
    }
    let group = "";
    for (let k = 0; k < 5; k++) {
      group = String.fromCharCode(0x21 + (v % 85)) + group;
      v = Math.floor(v / 85);
    }
    out += group.slice(0, n + 1);
  }
  return latin1(`${out.replace(/.{72}/g, "$&\n")}~>`);
}

/** Literal runs only, then the end-of-data byte. */
function runLength(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length; i += 128) {
    const run = data.subarray(i, i + 128);
    out.push(run.length - 1, ...run);
  }
  return Uint8Array.from([...out, 128]);
}

/** A real LZW encoder (string table, 9 to 12 bits, a clear code when the table is full). */
function lzw(data: Uint8Array, earlyChange = 1): Uint8Array {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  let width = 9;
  const put = (code: number) => {
    acc = (acc << width) | code;
    bits += width;
    while (bits >= 8) {
      out.push((acc >> (bits - 8)) & 0xff);
      bits -= 8;
      acc &= (1 << bits) - 1;
    }
  };
  let table = new Map<string, number>();
  let next = 258;
  put(256);
  let prefix = "";
  const codeOf = (s: string) => (s.length === 1 ? s.charCodeAt(0) : (table.get(s) as number));
  for (const b of data) {
    const c = String.fromCharCode(b);
    if (prefix === "" || table.has(prefix + c)) {
      prefix += c;
      continue;
    }
    put(codeOf(prefix));
    table.set(prefix + c, next++);
    // The decoder's table is one entry behind, so "early" for it is one entry later here.
    if (next + earlyChange > 4096) {
      put(256);
      table = new Map();
      next = 258;
      width = 9;
    } else width = Math.min(12, 32 - Math.clz32(next + earlyChange - 1));
    prefix = c;
  }
  if (prefix) put(codeOf(prefix));
  // The decoder adds an entry for the last code before it reads the end code.
  width = Math.min(12, 32 - Math.clz32(next + earlyChange));
  put(257);
  if (bits > 0) out.push((acc << (8 - bits)) & 0xff);
  return Uint8Array.from(out);
}

/** Deterministic bytes: words from a small vocabulary (compressible) or plain noise. */
function sample(size: number, noise: boolean): Uint8Array {
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed >> 8;
  };
  return Uint8Array.from({ length: size }, () => (noise ? rnd() & 0xff : 0x61 + (rnd() % 5)));
}

/* ------------------------------------------------------------------ decoders */

describe("decoders", () => {
  it("ASCII85: groups, the z shortcut, a short last group, white space and <~", () => {
    // From Python: base64.a85encode(b"Man is distinguished") and (b"sure.").
    const man = "9jqo^BlbD-BleB1DJ+*+F(f,q";
    expect(text(decodeAscii85(latin1(`${man}~>`)))).toBe("Man is distinguished");
    expect(text(decodeAscii85(latin1("F*2M7/c~>")))).toBe("sure.");
    expect(text(decodeAscii85(latin1(" <~F*2M\r\n7/ c~> junk")))).toBe("sure.");
    expect([...decodeAscii85(latin1("z!!~>"))]).toEqual([0, 0, 0, 0, 0]);
    expect([...decodeAscii85(latin1("s8W-!~>"))]).toEqual([255, 255, 255, 255]);
    expect(decodeAscii85(latin1("~>"))).toHaveLength(0);
    for (let n = 0; n < 40; n++) {
      const data = sample(n, true);
      expect(decodeAscii85(ascii85(data))).toEqual(data);
    }
  });

  it("ASCIIHex: upper and lower case, white space, an odd last digit", () => {
    expect([...decodeAsciiHex(latin1("0a FF\n7>99"))]).toEqual([0x0a, 0xff, 0x70]);
  });

  it("RunLength: literals, repeats and the end byte", () => {
    expect(text(decodeRunLength(Uint8Array.from([2, 97, 98, 99, 254, 100, 128, 0, 101])))).toBe(
      "abcddd",
    );
    // a run cut short keeps what is there
    expect(text(decodeRunLength(Uint8Array.from([5, 97, 98])))).toBe("ab");
    expect(decodeRunLength(Uint8Array.from([200]))).toHaveLength(0);
  });

  it("LZW: the example of the PDF specification", () => {
    const code = Uint8Array.from([0x80, 0x0b, 0x60, 0x50, 0x22, 0x0c, 0x0c, 0x85, 0x01]);
    expect([...decodeLzw(code)]).toEqual([45, 45, 45, 45, 45, 65, 45, 45, 45, 66]);
  });

  it("LZW: every code width, table resets and both /EarlyChange values", () => {
    for (const noise of [false, true])
      for (const early of [0, 1])
        for (const size of [0, 1, 2, 300, 700, 1300, 3500, 20_000]) {
          const data = sample(size, noise);
          expect(decodeLzw(lzw(data, early), early), `${noise} ${early} ${size}`).toEqual(data);
        }
    const one = new Uint8Array(5000).fill(7); // the code that is not in the table yet
    expect(decodeLzw(lzw(one))).toEqual(one);
  });

  it("LZW: bad codes end the output instead of looping or crashing", () => {
    expect(decodeLzw(Uint8Array.from([0xff, 0xff, 0xff]))).toHaveLength(0);
    expect(decodeLzw(new Uint8Array(0))).toHaveLength(0);
  });
});

describe("predictors", () => {
  const parms = (p: Partial<FilterParms>): FilterParms => ({
    predictor: 12,
    colors: 1,
    bpc: 8,
    columns: 1,
    earlyChange: 1,
    ...p,
  });

  it("TIFF predictor for 8, 16 and fewer bits per sample", () => {
    const rgb = parms({ predictor: 2, colors: 3, columns: 2 });
    // two rows of two RGB pixels; the difference restarts on every row
    expect([
      ...(applyPredictor(Uint8Array.from([1, 2, 3, 4, 5, 6, 250, 1, 1, 10, 1, 1]), rgb) ?? []),
    ]).toEqual([1, 2, 3, 5, 7, 9, 250, 1, 1, 4, 2, 2]);
    const wide = parms({ predictor: 2, bpc: 16, columns: 3 });
    expect([...(applyPredictor(Uint8Array.from([0, 255, 0, 1, 255, 255]), wide) ?? [])]).toEqual([
      0, 255, 1, 0, 0, 255,
    ]);
    // 4 bits: 1, +2, +15 (wraps), +1 -> 1 3 2 3
    const nibbles = parms({ predictor: 2, bpc: 4, columns: 4 });
    expect([...(applyPredictor(Uint8Array.from([0x12, 0xf1]), nibbles) ?? [])]).toEqual([
      0x13, 0x23,
    ]);
    // 1 bit: a difference of 1 flips the value
    const bits = parms({ predictor: 2, bpc: 1, columns: 8 });
    expect([...(applyPredictor(Uint8Array.from([0b10010000]), bits) ?? [])]).toEqual([0b11100000]);
  });

  it("PNG predictor: a last row cut short still counts", () => {
    const out = applyPredictor(Uint8Array.from([2, 1, 2, 3, 2, 10, 10]), parms({ columns: 3 }));
    expect([...(out ?? [])]).toEqual([1, 2, 3, 11, 12]);
    expect(applyPredictor(new Uint8Array(0), parms({ columns: 3 }))).toHaveLength(0);
  });

  it("leaves the data alone without a predictor and rejects unusable numbers", () => {
    const data = Uint8Array.from([1, 2, 3]);
    expect(applyPredictor(data, parms({ predictor: 1, columns: -1 }))).toBe(data);
    for (const bad of [{ columns: 0 }, { colors: 33 }, { bpc: 5 }, { columns: 2 ** 40 }]) {
      expect(applyPredictor(data, parms(bad))).toBeNull();
      expect(applyPredictor(data, parms({ ...bad, predictor: 2 }))).toBeNull();
    }
  });
});

/* ------------------------------------------------------------------ chains */

const ENCODERS: Record<string, (d: Uint8Array) => Uint8Array> = {
  ASCII85Decode: ascii85,
  ASCIIHexDecode: hex,
  RunLengthDecode: runLength,
  LZWDecode: (d) => lzw(d),
  FlateDecode: deflate,
};
const CHAINS = [
  ["FlateDecode"],
  ["LZWDecode"],
  ["RunLengthDecode"],
  ["ASCII85Decode"],
  ["ASCIIHexDecode"],
  ["ASCII85Decode", "FlateDecode"],
  ["ASCIIHexDecode", "LZWDecode"],
  ["ASCII85Decode", "RunLengthDecode", "FlateDecode"],
];
/** Encodes so that undoing `chain` in order gives the data back. */
const encode = (data: Uint8Array, chain: string[]) =>
  [...chain].reverse().reduce((d, f) => ENCODERS[f](d), data);
const filterOf = (chain: string[]) =>
  `/Filter ${chain.length === 1 ? `/${chain[0]}` : `[${chain.map((f) => ` /${f}`).join("")} ]`}`;

describe("decodeFilters", () => {
  const steps = (...names: string[]) => names.map((name) => ({ name, parms: null }));

  it("undoes every chain in order, abbreviated names included", async () => {
    const data = sample(900, false);
    for (const chain of CHAINS)
      expect((await decodeFilters(encode(data, chain), steps(...chain), inflate))?.data).toEqual(
        data,
      );
    const short = steps("A85", "AHx", "RL", "LZW", "Fl");
    const packed = encode(data, [
      "ASCII85Decode",
      "ASCIIHexDecode",
      "RunLengthDecode",
      "LZWDecode",
      "FlateDecode",
    ]);
    expect((await decodeFilters(packed, short, inflate))?.data).toEqual(data);
  });

  it("stops at an image filter and names what is left", async () => {
    const jpeg = latin1("\xff\xd8 jpeg");
    expect(
      await decodeFilters(ascii85(jpeg), steps("ASCII85Decode", "DCTDecode"), inflate),
    ).toEqual({ data: jpeg, rest: ["DCTDecode"] });
  });

  it("returns null, not an empty stream, when the data cannot be decoded", async () => {
    expect(await decodeFilters(latin1("not zlib"), steps("FlateDecode"), inflate)).toBeNull();
    const noise = Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    expect(await decodeFilters(noise, steps("LZWDecode"), inflate)).toBeNull();
    expect(await decodeFilters(latin1("~>"), steps("A85", "Fl"), inflate)).toBeNull();
    expect((await decodeFilters(new Uint8Array(0), steps("Fl"), inflate))?.data).toHaveLength(0);
  });

  it("keeps what a Flate stream holds when the inflater refuses its end, if asked", async () => {
    const data = sample(40_000, false);
    const keepCut = { keepCut: true };
    // Flushed and never finished: no last block, no checksum (zlib and DecompressionStream refuse it).
    const open = new Uint8Array(deflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH }));
    await expect(inflate(open)).rejects.toThrow();
    expect((await decodeFilters(open, steps("FlateDecode"), inflate, keepCut))?.data).toEqual(data);
    // Cut in the middle: the bytes before the cut, then the next filter on them.
    const packed = deflate(data);
    const half = packed.subarray(0, packed.length >> 1);
    const cut = (await decodeFilters(half, steps("Fl"), inflate, keepCut))?.data;
    expect(cut?.length).toBeGreaterThan(0);
    expect(cut).toEqual(data.subarray(0, cut?.length));
    const hexed = hex(open);
    expect((await decodeFilters(hexed, steps("AHx", "Fl"), inflate, keepCut))?.data).toEqual(data);
    // Not asked: the inflater's refusal stands, and an inflater that refuses everything is obeyed.
    expect(await decodeFilters(open, steps("FlateDecode"), inflate)).toBeNull();
    expect(await decodeFilters(half, steps("Fl"), inflate)).toBeNull();
    const refusing = async (): Promise<Uint8Array> => {
      throw new Error("refused");
    };
    expect(await decodeFilters(packed, steps("Fl"), refusing)).toBeNull();
  });
});

describe("a Flate stream with no end", () => {
  const open = (d: Uint8Array) =>
    new Uint8Array(deflateSync(d, { finishFlush: constants.Z_SYNC_FLUSH }));

  it("still gives its picture's rows and its content's operators, the page counted damaged", async () => {
    const width = 16;
    const height = 8;
    const rows = new Uint8Array(width * height);
    for (let i = 0; i < rows.length; i++) rows[i] = (i * 7) & 0xff;
    const packed = open(rows);
    const content = open(CONTENTS[0]);
    const pdf = file({
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> /XObject << /X 7 0 R >> >> >>",
      3: "<< /Type /Page /Parent 2 0 R /Contents [6 0 R 8 0 R] >>",
      5: FONT,
      6: stream("/Filter /FlateDecode", content),
      7: stream(
        `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`,
        packed,
      ),
      8: stream("", latin1("q 100 0 0 50 72 500 cm /X Do Q")),
    });
    // The text is drawn; the last operator, which reaches the end of the data, is not trusted.
    expect((await texts(pdf)).join("")).toContain("Alpha page text");
    expect((await extractPdfText(pdf, inflate)).unreadable).toEqual([1]);
    const opened = await openPdf(pdf, inflate);
    if (!opened.doc) throw new Error(opened.error);
    const page = await renderPage(opened.doc, 0, inflate);
    expect(page?.lostParts).toBe(1);
    const [image] = (page?.ops ?? []).flatMap((op) => (op.t === "image" ? [op.image] : []));
    if (image?.kind !== "rgba") throw new Error(`kind ${image?.kind}`);
    expect([...image.data].filter((_, i) => i % 4 === 0)).toEqual([...rows]);
  });
});

describe("a content stream cut short", () => {
  /** A page of 40 lines of text, its content deflated, then the last `cut` bytes gone. */
  const lines = Array.from({ length: 40 }, (_, i) => `(Line ${i + 1} of the page) Tj T*`);
  const cutPdf = (cut: number, after = "") => {
    const content = latin1(`BT /F1 10 Tf 12 TL 72 760 Td\n${lines.join("\n")}\nET`);
    const packed = new Uint8Array(deflateSync(content));
    const objects: Record<number, string> = {
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> >>",
      3: `<< /Type /Page /Parent 2 0 R /Contents [6 0 R${after ? " 7 0 R" : ""}] >>`,
      5: FONT,
      6: stream("/Filter /FlateDecode", packed.subarray(0, packed.length - cut)),
    };
    if (after) objects[7] = stream("", latin1(after));
    return file(objects);
  };

  it("keeps the text before the cut, and the page is counted damaged", async () => {
    // The page's only stream cut short (un-zh-4115898 p. 21, 1,061 words): 60 of its 163 bytes.
    const pdf = cutPdf(60);
    const extracted = await extractPdfText(pdf, inflate);
    const text = extracted.pages.join("\n");
    expect(text).toContain("Line 1 of the page");
    expect(text).toContain("Line 10 of the page");
    expect(text).not.toContain("Line 40 of the page");
    expect(extracted.unreadable).toEqual([1]);
    const word = await convertPdf(pdf, inflate);
    expect(word.error).toBeNull();
    expect(word.text).toContain("Line 10 of the page");
    const opened = await openPdf(pdf, inflate);
    if (!opened.doc) throw new Error(opened.error);
    const page = await renderPage(opened.doc, 0, inflate, { text: true });
    expect(page?.lostParts).toBe(1);
    const drawn = (page?.ops ?? []).flatMap((o) => (o.t === "text" ? o.glyphs : []));
    expect(drawn.map((g) => g.c).join("")).toContain("Line 10 of the page");
  });

  it("drops the string it breaks off in, which would swallow the next stream", async () => {
    // Every cut point: the next stream's text is always read, never taken into an open string.
    for (const cut of [3, 17, 41, 60, 88]) {
      const text = (await texts(cutPdf(cut, "BT /F1 10 Tf 72 100 Td (Next stream) Tj ET"))).join(
        "",
      );
      expect(text).toContain("Next stream");
      expect(text).not.toMatch(/\(|Tj/);
    }
  });
});

describe("completeOperators", () => {
  const ends = (s: string) => completeOperators(latin1(s));

  it("ends after the last whole operator", () => {
    expect(ends("BT /F1 10 Tf (abc) Tj ET\n")).toBe(24);
    // A last token at the very end may be cut itself; its operands go with it.
    expect(ends("BT /F1 10 Tf (abc) Tj E")).toBe(21);
    expect(ends("BT /F1 10 Tf (abc) Tj 72 7")).toBe(21);
    expect(ends("12")).toBe(0);
  });

  it("drops an open string, hex string, array or dictionary", () => {
    expect(ends("BT (abc) Tj (de\\) f) Tj (open")).toBe(23);
    expect(ends("BT (a(b)c) Tj (x(y) Tj ")).toBe(13);
    expect(ends("BT <0041> Tj <00")).toBe(12);
    expect(ends("BT [(a) -20 (b)] TJ [(c) 10 (d")).toBe(19);
    expect(ends("q /P << /MCID 0 >> BDC Q /P << /MCID ")).toBe(24);
    // An operator name inside an array is no operator.
    expect(ends("BT [(a) Tj ")).toBe(2);
    expect(ends("% a comment Tj\nBT ")).toBe(17);
  });

  it("keeps an inline image whole or not at all", () => {
    const image = "q BI /W 2 /H 1 /BPC 8 /CS /G ID \x01\x02 EI Q ";
    expect(ends(image)).toBe(image.length - 1);
    expect(ends("q BI /W 2 /H 1 /BPC 8 /CS /G ID \x01\x45")).toBe(1);
  });
});

describe("filtersLeft", () => {
  it("names the filters decodeFilters leaves, from the first one it does not undo", () => {
    expect(filtersLeft([])).toEqual([]);
    expect(filtersLeft(["ASCII85Decode", "FlateDecode"])).toEqual([]);
    expect(filtersLeft(["Fl", "AHx", "RL", "LZW"])).toEqual([]);
    expect(filtersLeft(["FlateDecode", "CCITTFaxDecode"])).toEqual([]);
    expect(filtersLeft(["FlateDecode", "JBIG2Decode"])).toEqual(["JBIG2Decode"]);
    expect(filtersLeft(["DCTDecode", "FlateDecode"])).toEqual(["DCTDecode", "FlateDecode"]);
    expect(filtersLeft(["A85", "JBIG2Decode"])).toEqual(["JBIG2Decode"]);
  });

  it("agrees with decodeFilters on every filter name of the PDF format", async () => {
    // Data each filter of bytes reads as empty: no code, EOD, end of the hex or the base-85 text;
    // for JPXDecode, which ends the chain, a picture.
    const empty: Record<string, number[]> = {
      LZWDecode: [],
      LZW: [],
      ASCII85Decode: [0x7e, 0x3e],
      A85: [0x7e, 0x3e],
      ASCIIHexDecode: [0x3e],
      AHx: [0x3e],
      RunLengthDecode: [128],
      RL: [128],
      FlateDecode: [...deflate(new Uint8Array(0))],
      Fl: [...deflate(new Uint8Array(0))],
      CCITTFaxDecode: [],
      CCF: [],
      JPXDecode: [...Buffer.from(rgba.jpx.replace(/\s/g, ""), "base64")],
    };
    const names = [...Object.keys(empty), ...["JBIG2Decode", "DCTDecode", "DCT", "Crypt"]];
    for (const name of names) {
      const decoded = await decodeFilters(
        Uint8Array.from(empty[name] ?? [1, 2, 3]),
        [{ name, parms: null }],
        inflate,
      );
      expect(decoded?.rest, name).toEqual(filtersLeft([name]));
    }
  });
});

describe("decodeStream", () => {
  const dict = (entries: Array<[string, PVal]>): PVal & { k: "dict" } => ({
    k: "dict",
    v: new Map(entries),
  });
  const name = (v: string): PVal => ({ k: "name", v });
  const num = (v: number): PVal => ({ k: "num", v });
  const rows = Uint8Array.from([2, 1, 2, 3, 2, 1, 1, 1]);
  const png = dict([
    ["Predictor", num(12)],
    ["Columns", num(3)],
  ]);

  it("gives each filter of a chain its own /DecodeParms", async () => {
    const d = dict([
      ["Filter", { k: "arr", v: [name("ASCII85Decode"), name("FlateDecode")] }],
      ["DecodeParms", { k: "arr", v: [{ k: "null" }, png] }],
    ]);
    const s = { k: "stream" as const, d, raw: ascii85(deflate(rows)) };
    expect([...((await decodeStream(s, inflate)) ?? [])]).toEqual([1, 2, 3, 2, 3, 4]);
  });

  it("reads LZW /EarlyChange and a predictor on LZW data", async () => {
    const data = sample(3000, true);
    const d = dict([
      ["Filter", name("LZWDecode")],
      ["DecodeParms", dict([["EarlyChange", num(0)]])],
    ]);
    const s = { k: "stream" as const, d, raw: lzw(data, 0) };
    expect(await decodeStream(s, inflate)).toEqual(data);
    const p = {
      k: "stream" as const,
      d: dict([
        ["Filter", name("LZW")],
        ["DP", png],
      ]),
      raw: lzw(rows),
    };
    expect([...((await decodeStream(p, inflate)) ?? [])]).toEqual([1, 2, 3, 2, 3, 4]);
  });

  it("resolves references in /Filter and /DecodeParms", async () => {
    const objects = new Map<number, PVal>([
      [7, name("FlateDecode")],
      [8, png],
      [9, num(3)],
    ]);
    png.v.set("Columns", { k: "ref", n: 9 });
    const ref = (n: number): PVal => ({ k: "ref", n });
    for (const d of [
      dict([
        ["Filter", ref(7)],
        ["DecodeParms", ref(8)],
      ]),
      dict([
        ["Filter", { k: "arr", v: [ref(7)] }],
        ["DecodeParms", { k: "arr", v: [ref(8)] }],
      ]),
    ]) {
      const s = { k: "stream" as const, d, raw: deflate(rows) };
      expect([...((await decodeStream(s, inflate, objects)) ?? [])]).toEqual([1, 2, 3, 2, 3, 4]);
    }
    png.v.set("Columns", num(3));
  });
});

/* ------------------------------------------------------------------ whole files */

const stream = (dictText: string, raw: Uint8Array, length: string | number = raw.length) =>
  `<< ${dictText} /Length ${length} >>\nstream\n${text(raw)}\nendstream`;

function file(objects: Record<number, string>): Uint8Array {
  let out = "%PDF-1.5\n";
  for (const [n, body] of Object.entries(objects)) out += `${n} 0 obj\n${body}\nendobj\n`;
  return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

const FONT = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
const say = (s: string) => latin1(`BT /F1 12 Tf 1 0 0 1 72 700 Tm (${s}) Tj ET`);
const CONTENTS = [say("Alpha page text"), say("Beta page text")];

/** Two pages whose content streams go through the chain. */
const contentPdf = (chain: string[], contents = CONTENTS.map((c) => encode(c, chain))) =>
  file({
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> >>",
    3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
    4: "<< /Type /Page /Parent 2 0 R /Contents [7 0 R] >>",
    5: FONT,
    6: stream(filterOf(chain), contents[0]),
    7: stream(filterOf(chain), contents[1]),
  });

/** The same pages with everything but the content packed in an object stream. */
function objectStreamPdf(chain: string[], where: Record<number, string> = {}, raw?: Uint8Array) {
  const packed: Record<number, string> = {
    2: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> >>",
    3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
    4: "<< /Type /Page /Parent 2 0 R /Contents 7 0 R >>",
    5: FONT,
  };
  for (const n of Object.keys(where)) delete packed[Number(n)];
  let head = "";
  let body = "";
  for (const [n, value] of Object.entries(packed)) {
    head += `${n} ${body.length} `;
    body += `${value} `;
  }
  const data = raw ?? encode(latin1(head + body), chain);
  return file({
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    ...where,
    6: stream("", CONTENTS[0]),
    7: stream("", CONTENTS[1]),
    8: stream(
      `/Type /ObjStm /N ${Object.keys(packed).length} /First ${head.length} ${filterOf(chain)}`,
      data,
    ),
  });
}

async function texts(bytes: Uint8Array): Promise<string[]> {
  return (await extractPdfText(bytes, inflate)).pages;
}

describe("content streams behind any chain", () => {
  it.each(CHAINS.map((c) => [c.join(" + "), c] as const))("%s", async (_, chain) => {
    const pdf = contentPdf([...chain]);
    const word = await convertPdf(pdf, inflate);
    expect(word.error).toBeNull();
    expect(word.text).toContain("Alpha page text");
    expect(word.text).toContain("Beta page text");
    expect(word.stats.unreadable).toEqual([]);
    expect(await texts(pdf)).toEqual(["Alpha page text", "Beta page text"]);

    const opened = await openPdf(pdf, inflate);
    if (!opened.doc) throw new Error(opened.error);
    const page = await renderPage(opened.doc, 1, inflate);
    expect(page?.blank).toBe(false);
    expect(page?.lostParts).toBe(0);
  });
});

describe("object streams behind any chain", () => {
  it.each(CHAINS.map((c) => [c.join(" + "), c] as const))("%s", async (_, chain) => {
    const pdf = objectStreamPdf([...chain]);
    expect(await texts(pdf)).toEqual(["Alpha page text", "Beta page text"]);
    expect((await convertPdf(pdf, inflate)).text).toContain("Beta page text");
  });
});

describe("a stream that cannot be decoded is reported", () => {
  const junk = latin1("this is not deflate data");

  it("content: Word, text and JPG name the page, or fail when nothing is left", async () => {
    const half = contentPdf(["FlateDecode"], [deflate(CONTENTS[0]), junk]);
    const word = await convertPdf(half, inflate);
    expect(word.ok).toBe(true);
    expect(word.stats.unreadable).toEqual([2]);
    expect(await extractPdfText(half, inflate)).toMatchObject({
      ok: true,
      pages: ["Alpha page text", ""],
      unreadable: [2],
    });
    const opened = await openPdf(half, inflate);
    if (!opened.doc) throw new Error(opened.error);
    expect((await renderPage(opened.doc, 0, inflate))?.lostParts).toBe(0);
    expect((await renderPage(opened.doc, 1, inflate))?.lostParts).toBe(1);

    const none = contentPdf(["FlateDecode"], [junk, junk]);
    expect(await convertPdf(none, inflate)).toMatchObject({ ok: false, error: "unreadable" });
    expect(await extractPdfText(none, inflate)).toMatchObject({
      ok: false,
      error: UNREADABLE_PARTS,
    });
  });

  it("content in an unknown filter counts as well", async () => {
    const odd = contentPdf(["FlateDecode"]);
    const swapped = latin1(text(odd).replaceAll("/FlateDecode", "/FooDecode  "));
    expect((await convertPdf(swapped, inflate)).error).toBe("unreadable");
  });

  it("a form that cannot be decoded marks its page", async () => {
    const pdf = file({
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> /XObject << /X 7 0 R >> >> >>",
      3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
      5: FONT,
      6: stream("", latin1(`${text(say("Around the form"))} /X Do`)),
      7: stream("/Type /XObject /Subtype /Form /BBox [0 0 9 9] /Filter /FlateDecode", junk),
    });
    expect((await convertPdf(pdf, inflate)).stats.unreadable).toEqual([1]);
    expect((await extractPdfText(pdf, inflate)).unreadable).toEqual([1]);
  });

  it("lost page tree: an error, not a shorter document", async () => {
    const lost = objectStreamPdf(["FlateDecode"], {}, junk);
    expect((await parseDocument(lost, inflate)).error).toBe(UNREADABLE_PARTS);
    // The tree is there, one of its two pages is not.
    const oneLost = objectStreamPdf(
      ["FlateDecode"],
      {
        2: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 595 842] >>",
        3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
      },
      junk,
    );
    expect((await parseDocument(oneLost, inflate)).error).toBe(UNREADABLE_PARTS);
  });

  it("lost resources: the readers name the pages that use them", async () => {
    const pdf = objectStreamPdf(
      ["FlateDecode"],
      {
        2: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> >>",
        3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
        4: "<< /Type /Page /Parent 2 0 R /Contents 7 0 R /Resources << >> >>",
      },
      junk,
    );
    const opened = await openPdf(pdf, inflate);
    if (!opened.doc) throw new Error(opened.error);
    expect((await renderPage(opened.doc, 0, inflate))?.lostParts).toBeGreaterThan(0);
    expect((await renderPage(opened.doc, 1, inflate))?.lostParts).toBe(0);
    expect((await extractPdfText(pdf, inflate)).unreadable).toEqual([1]);
  });

  it("a missing object in a file with nothing lost stays the null object", async () => {
    const pdf = file({
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R 99 0 R] /Count 1 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R /F9 98 0 R >> >> >>",
      3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
      5: FONT,
      6: stream("", CONTENTS[0]),
    });
    expect(await extractPdfText(pdf, inflate)).toMatchObject({ ok: true, unreadable: [] });
    expect((await convertPdf(pdf, inflate)).stats.unreadable).toEqual([]);
  });
});

describe("an indirect /Length", () => {
  /** Content whose zlib checksum ends in the byte, so cutting a "line end" damages it. */
  function contentEndingIn(last: number): Uint8Array {
    for (let i = 0; i < 20_000; i++) {
      const packed = deflate(say(`Alpha ${i}`));
      if (packed[packed.length - 1] === last) return packed;
    }
    throw new Error("no such content");
  }

  // DecompressionStream rejects a zlib stream without its whole checksum; inflateSync does too.
  it.each([
    ["CR before LF", 0x0d, "\n"],
    ["LF without a line end", 0x0a, ""],
    ["CR without a line end", 0x0d, ""],
  ])("keeps a last data byte that looks like a line end: %s", async (_, last, eol) => {
    const packed = contentEndingIn(last);
    const pdf = file({
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> >>",
      3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
      5: FONT,
      6: `<< /Filter /FlateDecode /Length 7 0 R >>\nstream\n${text(packed)}${eol}endstream`,
      7: String(packed.length),
    });
    const { doc } = await parseDocument(pdf, inflate);
    if (!doc) throw new Error("not parsed");
    const { bytes, lost } = await pageContent(doc.pages[0], doc.objects, inflate);
    expect(lost).toBe(0);
    expect(text(bytes)).toContain("Alpha");
  });

  it("falls back to endstream when the number is wrong or missing", async () => {
    for (const length of ["3", "99999", "-1", "null"]) {
      const pdf = file({
        1: "<< /Type /Catalog /Pages 2 0 R >>",
        2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> >>",
        3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
        5: FONT,
        6: stream("", CONTENTS[0], "7 0 R"),
        7: length,
      });
      expect(await texts(pdf), length).toEqual(["Alpha page text"]);
    }
  });
});

describe("images", () => {
  async function images(dictText: string, raw: Uint8Array, inline = false) {
    const pdf = file({
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 595 842] /Resources << /XObject << /X 7 0 R >> >> >>",
      3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
      6: stream("", inline ? latin1(`BI ${dictText} ID ${text(raw)}\nEI`) : latin1("/X Do")),
      7: stream(inline ? "" : `/Type /XObject /Subtype /Image ${dictText}`, raw),
    });
    const opened = await openPdf(pdf, inflate);
    if (!opened.doc) throw new Error(opened.error);
    const page = await renderPage(opened.doc, 0, inflate);
    return (page?.ops ?? []).flatMap((op) => (op.t === "image" ? [op.image] : []));
  }

  it("draws a JPEG packed in Flate or ASCII85", async () => {
    const jpeg = latin1("\xff\xd8\xff jpeg bytes");
    for (const chain of [["FlateDecode"], ["ASCII85Decode"], ["ASCII85Decode", "FlateDecode"]]) {
      const [image] = await images(
        `/Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [${chain.map((f) => `/${f}`).join(" ")} /DCTDecode]`,
        encode(jpeg, chain),
      );
      expect(image).toMatchObject({ kind: "jpeg", bytes: jpeg });
    }
  });

  it("applies the /DecodeParms of an inline image", async () => {
    const rows = Uint8Array.from([1, 10, 5, 5]); // PNG Sub: 10, 15, 20
    const [image] = await images(
      "/W 3 /H 1 /CS /G /BPC 8 /F [/AHx /Fl] /DP [null << /Predictor 15 /Columns 3 >>]",
      hex(deflate(rows)),
      true,
    );
    if (image?.kind !== "rgba") throw new Error(`kind ${image?.kind}`);
    expect([...image.data].filter((_, i) => i % 4 === 0)).toEqual([10, 15, 20]);
  });
});
