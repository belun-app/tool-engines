/**
 * CCITT fax pictures: the six pictures of pdf.js's EndOfBlock test file (Group 4, Group 3 one- and
 * two-dimensional, each written with and without the end-of-block code) decoded as MuPDF decodes
 * them; the picture's switches read from an image dictionary and from an inline image; the picture
 * drawn by the PDF → JPG reader and written into the Word file as a one-bit PNG.
 *
 * The streams are those of `test/pdfs/ccitt_EndOfBlock_false.pdf` in pdf.js at v5.4.530
 * (https://github.com/mozilla/pdf.js, Apache License 2.0).
 */
import { inflateRawSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { CCITT_DEFAULTS, CCITT_MAX_COLUMNS, decodeCcitt } from "./_pdf-ccitt.js";
import { decodeFilters } from "./_pdf-filters.js";
import { type RenderedPage, openPdf, renderPage, uniformBit } from "./pdf-to-jpg.js";
import { convertPdf } from "./pdf-to-word.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const hex = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));
const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

/** Group 4 (/K -1), no end-of-block code. */
const G4 = hex(
  "26a078312b7aff21c5d9999277fa4be9692ffa4bfe905ff497d2d2963ffd2aff8b85ff8fe95ffc93b3a0bff4" +
    "fffd5ffa5bfffd8ffefffb7fa5dffeff8888ff18",
);

/** Group 3 one-dimensional (/K 0), no end-of-block code. */
const G3_1D = hex(
  "3503c18355bd51aadea8d5573b99e84211aaae77e7a0a311aaaa87c7a044e8d55543c3d03d68d55543b3d5db" +
    "ad1aaaa8707a9d9d48d56b5b73a9f3a91aad6b639d6f9d48d56b585a9f3a91aad6b0b53e752355a581f57cea" +
    "46ab4b09cf47cea46ab4b0ede8f9d48d56963c30df3a91aa0ee7cc33b3a91aa0ee7c61bb75a3541dcfd861eb" +
    "46a83b9cd86113a35445ee6618a311aa22f747a10846ab7aa355bd51a81e0c00",
);

/** Group 3 two-dimensional (/K 1), no end-of-block code. */
const G3_2D = hex(
  "0019a81e0c000a56f5800bc0059ae2eccccd76002fd25c005a5a4b800bf4970017e905c005fa4b800b4b4a58" +
    "fc005fa55e002f8b85e002fc7c005a57e002f9277e002fa7f0017d5f800b4b7f0017f7e002fdfc005fb7e002" +
    "d2efc005fbf800b1111c005e0028c0",
);

/** The codes each picture ends with when /EndOfBlock is true: EOFB for Group 4, RTC for Group 3. */
const END_OF_BLOCK = {
  G4: hex("008008"),
  G3_1D: hex("080080080080080080"),
  G3_2D: hex("06003001800c006003"),
};

/** "K-1": the picture of Group 4, as MuPDF 1.27 decodes it. # is black. */
const G4_ART = [
  "#################################################################################",
  "#...............................................................................#",
  "#...............................................................................#",
  "#.............###..####........#####..........................###...............#",
  "#.............###..####.......#####..........................####...............#",
  "#............###...####......#####..........................#####...............#",
  "#............###...####.....#####..........................######...............#",
  "#............###...####....#####.........................########...............#",
  "#............###...####...#####.........................#########...............#",
  "#...........###....####..#####..........................####.####...............#",
  "#...........###....####.#####...........................###..####...............#",
  "#...........###....###########..........................#....####...............#",
  "#...........###....###########...............................####...............#",
  "#..........###.....############..............................####...............#",
  "#..........###.....######..#####..............########.......####...............#",
  "#..........###.....#####....####..............########.......####...............#",
  "#..........###.....####.....#####.............########.......####...............#",
  "#.........###......####......####.............########.......####...............#",
  "#.........###......####......#####...........................####...............#",
  "#.........###......####.......####...........................####...............#",
  "#.........###......####........####..........................####...............#",
  "#........###.......####........#####.........................####...............#",
  "#........###.......####.........####.........................####...............#",
  "#...............................................................................#",
  "#...............................................................................#",
  "#################################################################################",
];

/** "K0", Group 3 one-dimensional. */
const G3_1D_ART = [
  "#################################################################################",
  "#...............................................................................#",
  "#...............................................................................#",
  "#.................###..####........#####..............######....................#",
  "#.................###..####.......#####..............########...................#",
  "#................###...####......#####..............##########..................#",
  "#................###...####.....#####..............############.................#",
  "#................###...####....#####...............####....####.................#",
  "#................###...####...#####...............#####....#####................#",
  "#...............###....####..#####................####......####................#",
  "#...............###....####.#####.................####......####................#",
  "#...............###....###########................####......####................#",
  "#...............###....###########................####......####................#",
  "#..............###.....############...............####......####................#",
  "#..............###.....######..#####..............####......####................#",
  "#..............###.....#####....####..............####......####................#",
  "#..............###.....####.....#####.............####......####................#",
  "#.............###......####......####.............#####....#####................#",
  "#.............###......####......#####.............####....####.................#",
  "#.............###......####.......####.............############.................#",
  "#.............###......####........####.............##########..................#",
  "#............###.......####........#####.............########...................#",
  "#............###.......####.........####..............######....................#",
  "#...............................................................................#",
  "#...............................................................................#",
  "#################################################################################",
];

/** "K1", Group 3 two-dimensional. */
const G3_2D_ART = [
  "#################################################################################",
  "#...............................................................................#",
  "#...............................................................................#",
  "#.................###..####........#####.................###....................#",
  "#.................###..####.......#####.................####....................#",
  "#................###...####......#####.................#####....................#",
  "#................###...####.....#####.................######....................#",
  "#................###...####....#####................########....................#",
  "#................###...####...#####................#########....................#",
  "#...............###....####..#####.................####.####....................#",
  "#...............###....####.#####..................###..####....................#",
  "#...............###....###########.................#....####....................#",
  "#...............###....###########......................####....................#",
  "#..............###.....############.....................####....................#",
  "#..............###.....######..#####....................####....................#",
  "#..............###.....#####....####....................####....................#",
  "#..............###.....####.....#####...................####....................#",
  "#.............###......####......####...................####....................#",
  "#.............###......####......#####..................####....................#",
  "#.............###......####.......####..................####....................#",
  "#.............###......####........####.................####....................#",
  "#............###.......####........#####................####....................#",
  "#............###.......####.........####................####....................#",
  "#...............................................................................#",
  "#...............................................................................#",
  "#################################################################################",
];

const W = 81;
const H = 26;

const PICTURES = [
  { name: "Group 4", k: -1, data: G4, end: END_OF_BLOCK.G4, art: G4_ART },
  { name: "Group 3 one-dimensional", k: 0, data: G3_1D, end: END_OF_BLOCK.G3_1D, art: G3_1D_ART },
  { name: "Group 3 two-dimensional", k: 1, data: G3_2D, end: END_OF_BLOCK.G3_2D, art: G3_2D_ART },
];

/** Packed rows of one bit a pixel as text: # for a 0 bit (black), . for a 1 bit. */
function art(bits: Uint8Array, width = W): string[] {
  const rowBytes = (width + 7) >> 3;
  const rows: string[] = [];
  for (let at = 0; at < bits.length; at += rowBytes) {
    let row = "";
    for (let x = 0; x < width; x++) row += (bits[at + (x >> 3)] >> (7 - (x & 7))) & 1 ? "." : "#";
    rows.push(row);
  }
  return rows;
}

const negative = (rows: string[]) =>
  rows.map((r) => r.replace(/[#.]/g, (c) => (c === "#" ? "." : "#")));

const parms = (k: number, endOfBlock: boolean, extra = {}) => ({
  ...CCITT_DEFAULTS,
  k,
  columns: W,
  rows: H,
  endOfBlock,
  ...extra,
});

describe("decodeCcitt", () => {
  it("decodes the six pictures of pdf.js's EndOfBlock file as MuPDF does", () => {
    for (const p of PICTURES)
      for (const endOfBlock of [false, true]) {
        const data = endOfBlock ? join(p.data, p.end) : p.data;
        expect(
          art(decodeCcitt(data, parms(p.k, endOfBlock), H)),
          `${p.name} ${endOfBlock}`,
        ).toEqual(p.art);
      }
  });

  it("ends a picture written without an end-of-block code at /Rows, whatever bytes follow", () => {
    const noise = hex("aa551377aa551377");
    for (const p of PICTURES) {
      // No row count from the image: /EndOfBlock false makes /Rows the end of the data.
      expect(art(decodeCcitt(join(p.data, noise), parms(p.k, false))), p.name).toEqual(p.art);
      // Read as if it had the code, the noise is decoded as more rows.
      expect(decodeCcitt(join(p.data, noise), parms(p.k, true)).length, p.name).toBeGreaterThan(
        H * 11,
      );
    }
  });

  it("pads the rows the data does not hold with white, and inverts for /BlackIs1", () => {
    const tall = art(decodeCcitt(G4, parms(-1, false), H + 4));
    expect(tall.slice(0, H)).toEqual(G4_ART);
    expect(tall.slice(H)).toEqual(Array(4).fill(".".repeat(W)));
    expect(art(decodeCcitt(new Uint8Array(0), parms(-1, true), 3))).toEqual(
      Array(3).fill(".".repeat(W)),
    );
    const inverted = decodeCcitt(G4, parms(-1, false, { blackIs1: true }), H);
    expect(art(inverted)).toEqual(negative(G4_ART));
  });

  it("refuses widths it cannot hold and reads a width of 0 as the default", async () => {
    expect(() => decodeCcitt(G4, { columns: CCITT_MAX_COLUMNS + 1 })).toThrow();
    expect(() => decodeCcitt(G4, { columns: 1.5 })).toThrow();
    expect(decodeCcitt(new Uint8Array(0), { columns: 0 }, 2)).toHaveLength(2 * (1728 / 8));
    // The filter chain gives null, never an empty picture.
    const steps = [
      {
        name: "CCITTFaxDecode",
        parms: null,
        ccitt: { ...parms(-1, false), columns: 1e9, height: H },
      },
    ];
    expect(await decodeFilters(G4, steps, inflate)).toBeNull();
  });
});

/* ------------------------------------------------------------------ PDF files */

type Body = string | Array<string | Uint8Array>;

const stream = (data: Uint8Array, dict: string): Body => [
  `<< /Length ${data.length} ${dict} >>\nstream\n`,
  data,
  "\nendstream",
];

/** One page (object 3, content 4) plus extra objects. */
function makePdf(content: Uint8Array, resources: string, extra: Record<number, Body> = {}) {
  const bodies: Record<number, Body> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources ${resources} /Contents 4 0 R >>`,
    4: stream(content, ""),
    ...extra,
  };
  const parts: Uint8Array[] = [latin1("%PDF-1.4\n")];
  for (const [n, body] of Object.entries(bodies)) {
    parts.push(latin1(`${n} 0 obj\n`));
    for (const piece of typeof body === "string" ? [body] : body)
      parts.push(typeof piece === "string" ? latin1(piece) : piece);
    parts.push(latin1("\nendobj\n"));
  }
  parts.push(latin1("trailer\n<< /Root 1 0 R >>\n%%EOF\n"));
  return join(...parts);
}

/** A picture of the file as an image XObject; `parms` go into its /DecodeParms. */
const picture = (data: Uint8Array, k: number, endOfBlock: boolean, dict: string, parms = "") =>
  stream(
    data,
    `/Type /XObject /Subtype /Image /Width ${W} /Height ${H} /BitsPerComponent 1 ${dict} /Filter /CCITTFaxDecode /DecodeParms << /Columns ${W} /Rows ${H} /K ${k} /EndOfBlock ${endOfBlock} ${parms} >>`,
  );

async function render(pdf: Uint8Array): Promise<RenderedPage> {
  const opened = await openPdf(pdf, inflate);
  if (!opened.doc) throw new Error(opened.error);
  const page = await renderPage(opened.doc, 0, inflate, { text: true });
  if (!page) throw new Error("no page");
  return page;
}

/** The pictures a page draws as text, # where a picture is black or a mask paints. */
function drawn(page: RenderedPage): string[][] {
  const out: string[][] = [];
  for (const op of page.ops) {
    if (op.t !== "image") continue;
    const { image } = op;
    if (image.kind === "jpeg") throw new Error("a JPEG");
    const rows: string[] = [];
    for (let y = 0; y < image.height; y++) {
      let row = "";
      for (let x = 0; x < image.width; x++) {
        const i = y * image.width + x;
        row += (image.kind === "stencil" ? image.bits[i] === 1 : image.data[i * 4] === 0)
          ? "#"
          : ".";
      }
      rows.push(row);
    }
    out.push(rows);
  }
  return out;
}

describe("CCITT pictures in a PDF", () => {
  it("draws CCITT pictures with their /DecodeParms, /Decode and /ImageMask", async () => {
    const names = ["Im0", "Im1", "Im2", "Im3", "Im4", "Im5", "Im6", "Im7", "Im8"];
    const xobjects = names.map((n, i) => `/${n} ${10 + i} 0 R`).join(" ");
    const draws = names.map((n) => `q ${W * 2} 0 0 ${H * 2} 50 50 cm /${n} Do Q\n`).join("");
    const pdf = makePdf(latin1(draws), `<< /XObject << ${xobjects} >> >>`, {
      10: picture(G4, -1, false, "/ColorSpace /DeviceGray"),
      11: picture(join(G4, END_OF_BLOCK.G4), -1, true, "/ColorSpace /DeviceGray"),
      12: picture(G3_1D, 0, false, "/ColorSpace /DeviceGray"),
      13: picture(join(G3_1D, END_OF_BLOCK.G3_1D), 0, true, "/ColorSpace /DeviceGray"),
      14: picture(G3_2D, 1, false, "/ColorSpace /DeviceGray"),
      15: picture(join(G3_2D, END_OF_BLOCK.G3_2D), 1, true, "/ColorSpace /DeviceGray"),
      16: picture(G4, -1, false, "/ColorSpace /DeviceGray /Decode [1 0]"),
      17: picture(G4, -1, false, "/ColorSpace /DeviceGray", "/BlackIs1 true"),
      18: picture(G4, -1, false, "/ImageMask true"),
    });
    const page = await render(pdf);
    expect(page.skippedImages).toBe(0);
    expect(drawn(page)).toEqual([
      G4_ART,
      G4_ART,
      G3_1D_ART,
      G3_1D_ART,
      G3_2D_ART,
      G3_2D_ART,
      negative(G4_ART),
      negative(G4_ART),
      G4_ART,
    ]);
  });

  it("keeps a one-bit picture packed and makes its pixels when they are read", async () => {
    const xobject = picture(G4, -1, false, "/ColorSpace /DeviceGray");
    const pdf = makePdf(
      latin1(`q ${W} 0 0 ${H} 50 50 cm /Im0 Do Q\n`),
      "<< /XObject << /Im0 10 0 R >> >>",
      {
        10: xobject,
      },
    );
    const [op] = (await render(pdf)).ops.filter((o) => o.t === "image");
    if (op?.t !== "image" || op.image.kind !== "rgba" || !op.image.oneBit)
      throw new Error("packed");
    const { oneBit } = op.image;
    expect([oneBit.rowBytes, oneBit.white, art(oneBit.rows)]).toEqual([11, 1, G4_ART]);
    expect(op.image.data).toBe(op.image.data);
    expect(op.image.data).toHaveLength(W * H * 4);
    // One value everywhere, or both.
    expect(uniformBit(W, H, oneBit)).toBeNull();
    const white = { rows: new Uint8Array(11 * 2).fill(0xff), rowBytes: 11, white: 1 as const };
    expect(uniformBit(W, 2, white)).toBe(1);
    white.rows[21] = 0xfe; // a padding bit past the last column
    expect(uniformBit(W, 2, white)).toBe(1);
    white.rows[21] = 0x7f;
    expect(uniformBit(W, 2, white)).toBeNull();
  });

  it("reads the switches of an inline CCITT picture", async () => {
    const dict = `/W ${W} /H ${H} /BPC 1 /CS /G /F /CCF /DP << /K -1 /Columns ${W} /Rows ${H} /EndOfBlock false /BlackIs1 true >>`;
    const content = join(latin1(`q ${W} 0 0 ${H} 50 50 cm BI ${dict} ID `), G4, latin1("\nEI Q\n"));
    const page = await render(makePdf(content, "<< >>"));
    expect(drawn(page)).toEqual([negative(G4_ART)]);
  });

  it("writes a CCITT picture into the Word file as a one-bit PNG", async () => {
    const text = "BT /F1 11 Tf 1 0 0 1 72 760 Tm (Figure 1. A fax picture.) Tj ET\n";
    const pdf = makePdf(
      latin1(`${text}q 324 0 0 104 72 600 cm /Im0 Do Q\n`),
      "<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> /XObject << /Im0 10 0 R >> >>",
      { 10: picture(G4, -1, false, "/ColorSpace /DeviceGray") },
    );
    const result = await convertPdf(pdf, inflate);
    expect(result.ok).toBe(true);
    expect(result.stats.skippedImages).toBe(0);
    const files = unzip(result.docx);
    const pngs = [...files].filter(([name]) => /^word\/media\/.*\.png$/.test(name));
    expect(pngs).toHaveLength(1);
    const png = pngs[0][1];
    const view = new DataView(png.buffer, png.byteOffset);
    expect([view.getUint32(16), view.getUint32(20), png[24], png[25]]).toEqual([W, H, 1, 0]);
    expect(art(unfilter(png, W, H))).toEqual(G4_ART);
  });
});

/** The rows of a one-bit PNG with one IDAT chunk, filters undone (None and Up only). */
function unfilter(png: Uint8Array, width: number, height: number): Uint8Array {
  const length = new DataView(png.buffer, png.byteOffset).getUint32(33);
  const raw = new Uint8Array(inflateSync(png.subarray(41, 41 + length)));
  const row = (width + 7) >> 3;
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)];
    expect([0, 2]).toContain(filter);
    for (let i = 0; i < row; i++) {
      const up = filter === 2 && y > 0 ? out[(y - 1) * row + i] : 0;
      out[y * row + i] = (raw[y * (row + 1) + 1 + i] + up) & 0xff;
    }
  }
  return out;
}

function unzip(zip: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const v = new DataView(zip.buffer, zip.byteOffset);
  let at = 0;
  while (v.getUint32(at, true) === 0x04034b50) {
    const method = v.getUint16(at + 8, true);
    const size = v.getUint32(at + 18, true);
    const nameLen = v.getUint16(at + 26, true);
    const start = at + 30 + nameLen;
    const name = new TextDecoder().decode(zip.subarray(at + 30, start));
    const body = zip.slice(start, start + size);
    files.set(name, method === 8 ? new Uint8Array(inflateRawSync(body)) : body);
    at = start + size;
  }
  return files;
}
