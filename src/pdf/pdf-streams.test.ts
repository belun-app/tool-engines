/**
 * Every tool that writes a PDF back, on files whose streams go through a filter chain and on
 * files with a stream that cannot be decoded. The filters themselves are in _pdf-filters.test.ts.
 */
import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { mergePdfs, readPdfInfo as mergerInfo } from "../file/pdf-merger.js";
import { addPageNumbers } from "./add-page-numbers-to-pdf.js";
import { compressPdf } from "./compress-pdf.js";
import { deletePdfPages } from "./delete-pages-from-pdf.js";
import { rotatePdf } from "./pdf-page-rotator.js";
import { splitPdf } from "./pdf-splitter.js";
import { extractPdfText } from "./pdf-to-word.js";
import { reorderPdfPages } from "./reorder-pdf-pages.js";
import { signPdf } from "./sign-pdf.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");

/** [/ASCIIHexDecode /FlateDecode]: the chain with the simplest encoder. */
const CHAIN = "/Filter [/ASCIIHexDecode /FlateDecode]";
const pack = (s: string) => `${Buffer.from(deflateSync(latin1(s))).toString("hex")}>`;
const JUNK = "this is not deflate data";

const stream = (dict: string, raw: string) =>
  `<< ${dict} /Length ${raw.length} >>\nstream\n${raw}\nendstream`;

function file(objects: Record<number, string>): Uint8Array {
  let out = "%PDF-1.5\n";
  for (const [n, body] of Object.entries(objects)) out += `${n} 0 obj\n${body}\nendobj\n`;
  return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

const OBJECTS: Record<number, string> = {
  2: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> >>",
  3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
  4: "<< /Type /Page /Parent 2 0 R /Contents 7 0 R >>",
  5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
};
const say = (s: string) => `BT /F1 12 Tf 1 0 0 1 72 700 Tm (${s}) Tj ET`;

/** Two pages of filtered content; the objects named in `packed` go into an object stream. */
function makePdf(packed: number[] = [], raw?: string): Uint8Array {
  const direct = Object.entries(OBJECTS).filter(([n]) => !packed.includes(Number(n)));
  let head = "";
  let body = "";
  for (const n of packed) {
    head += `${n} ${body.length} `;
    body += `${OBJECTS[n]} `;
  }
  const objStm = stream(
    `/Type /ObjStm /N ${packed.length} /First ${head.length} ${CHAIN}`,
    raw ?? pack(head + body),
  );
  const objects: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    ...Object.fromEntries(direct),
    6: stream(CHAIN, pack(say("Alpha page text"))),
    7: stream(CHAIN, pack(say("Beta page text"))),
  };
  if (packed.length > 0) objects[8] = objStm;
  return file(objects);
}

type Writer = (data: Uint8Array) => Promise<{ ok: boolean; error?: string; bytes?: Uint8Array }>;
/** The options keep page 1 first. */
const WRITERS: Array<[string, Writer]> = [
  ["merge", (data) => mergePdfs([{ name: "a.pdf", data }], inflate)],
  [
    "split",
    async (data) => {
      const r = await splitPdf(data, { mode: "extract", ranges: "1-2" }, inflate);
      return { ok: r.ok, error: r.error, bytes: r.files[0]?.bytes };
    },
  ],
  ["rotate", (data) => rotatePdf(data, { angle: 180 }, inflate)],
  ["reorder", (data) => reorderPdfPages(data, { order: [1, 2] }, inflate)],
  ["delete", (data) => deletePdfPages(data, { pages: "2" }, inflate)],
  ["page numbers", (data) => addPageNumbers(data, {}, inflate)],
  [
    "sign",
    (data) =>
      signPdf(
        data,
        { mode: "type", text: "Ann", page: 1, placement: { x: 0.5, y: 0.8, width: 0.2 } },
        inflate,
      ),
  ],
  [
    "compress",
    (data) =>
      compressPdf(data, { quality: 0.5, maxDimension: 0 }, { inflate, recode: async () => null }),
  ],
];

const firstPage = async (bytes: Uint8Array | undefined) =>
  (await extractPdfText(bytes ?? new Uint8Array(), inflate)).pages[0];

describe.each(WRITERS)("%s", (_, write) => {
  it("keeps content behind a filter chain", async () => {
    const r = await write(makePdf());
    expect(r.error).toBeUndefined();
    expect(await firstPage(r.bytes)).toContain("Alpha page text");
  });

  it("reads pages and fonts from an object stream behind a filter chain", async () => {
    const r = await write(makePdf([2, 3, 4, 5]));
    expect(r.error).toBeUndefined();
    expect(await firstPage(r.bytes)).toContain("Alpha page text");
  });

  it("refuses a file that lost a page or a font to a damaged object stream", async () => {
    for (const lost of [[2, 3, 4, 5], [4], [5]]) {
      const r = await write(makePdf(lost, JUNK));
      expect(r.ok, String(lost)).toBe(false);
      expect(r.error, String(lost)).toBeTruthy();
    }
  });

  it("does not mind a damaged object stream nothing points at", async () => {
    const pdf = makePdf([5], JUNK);
    const good = latin1(
      text(pdf).replace("endobj\n6 0 obj", `endobj\n5 0 obj\n${OBJECTS[5]}\nendobj\n6 0 obj`),
    );
    const r = await write(good);
    expect(r.error).toBeUndefined();
    expect(await firstPage(r.bytes)).toContain("Alpha page text");
  });
});

it("the merger keeps a checksum byte that looks like a line end (indirect /Length)", async () => {
  let packed = "";
  for (let i = 0; !packed.endsWith("\r"); i++)
    packed = text(new Uint8Array(deflateSync(latin1(say(`Alpha ${i}`)))));
  const pdf = file({
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: OBJECTS[2].replace(" 4 0 R", ""),
    3: OBJECTS[3],
    5: OBJECTS[5],
    6: `<< /Filter /FlateDecode /Length 7 0 R >>\nstream\n${packed}\nendstream`,
    7: String(packed.length),
  });
  expect(await mergerInfo(pdf, inflate)).toEqual({ ok: true, pageCount: 1 });
  const merged = await mergePdfs([{ name: "a.pdf", data: pdf }], inflate);
  expect(text(merged.bytes)).toContain(packed);
});
