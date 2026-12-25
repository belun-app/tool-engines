/**
 * The scan under an OCR layer: the page is written from its text, the scan is left out, and it is
 * not decoded. A page that needs its scan (no OCR layer, a small picture, a figure drawn over it,
 * hidden text that covers next to nothing of it) still decodes it.
 */
import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type ConvertOptions, convertPdf } from "./pdf-to-word.js";

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");

/** A grey picture of `w` × `h`, Flate-packed. */
function scan(w: number, h: number): Uint8Array {
  const rows = new Uint8Array(w * h);
  for (let i = 0; i < rows.length; i++) rows[i] = (i * 37) & 0xff;
  return new Uint8Array(deflateSync(rows));
}

const SCAN = scan(60, 80);

/** One page: the picture drawn at `box` [x, y, w, h], then `content`. */
function pdfWith(box: number[], content: string): Uint8Array {
  const page = `q ${box[2]} 0 0 ${box[3]} ${box[0]} ${box[1]} cm /Im0 Do Q\n${content}`;
  const objects: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 600 800] >>",
    3: "<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> /XObject << /Im0 6 0 R >> >> >>",
    4: `<< /Length ${page.length} >>\nstream\n${page}\nendstream`,
    5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    6: `<< /Type /XObject /Subtype /Image /Width 60 /Height 80 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${SCAN.length} >>\nstream\n${text(SCAN)}\nendstream`,
  };
  let out = "%PDF-1.4\n";
  for (const [n, body] of Object.entries(objects)) out += `${n} 0 obj\n${body}\nendobj\n`;
  return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

/** Lines of text in render mode 3 (invisible) or 0. */
const lines = (mode: number, words: string[]) =>
  words
    .map((w, i) => `BT ${mode} Tr /F1 12 Tf 1 0 0 1 72 ${700 - i * 20} Tm (${w}) Tj ET\n`)
    .join("");

const OCR = lines(3, [
  "Recognised text of the scanned page, line one.",
  "Recognised text of the scanned page, line two.",
  "Recognised text of the scanned page, line three.",
]);

/** Converts and tells whether the scan's data went through the inflater. */
async function convert(pdf: Uint8Array, options: ConvertOptions = {}) {
  let inflated = false;
  const inflate = async (d: Uint8Array) => {
    if (d.length === SCAN.length && d.every((b, i) => b === SCAN[i])) inflated = true;
    return new Uint8Array(inflateSync(d));
  };
  const result = await convertPdf(pdf, inflate, options);
  if (!result.ok) throw new Error(String(result.error));
  return { result, inflated, text: result.text };
}

describe("the scan under an OCR layer", () => {
  it("is not decoded: the page is its text", async () => {
    const { inflated, text, result } = await convert(pdfWith([0, 0, 600, 800], OCR));
    expect(text).toContain("line three");
    expect(result.stats.images).toBe(0);
    expect(inflated).toBe(false);
  });

  it("is decoded when the page has no OCR layer, or the picture is no scan of it", async () => {
    // Visible text: the picture is a picture of the page.
    const plain = await convert(pdfWith([0, 0, 600, 800], lines(0, ["A caption."])));
    expect(plain.inflated).toBe(true);
    // An OCR layer over a picture of a quarter of the page: the picture stays.
    const small = await convert(pdfWith([72, 400, 200, 300], OCR));
    expect(small.inflated).toBe(true);
    expect(small.result.stats.images).toBe(1);
  });

  it("is a picture, not a scan, under a hidden word or two", async () => {
    // A photograph over the whole page, a label kept for search: the picture stays, behind the
    // words read from it.
    let behind: boolean[] = [];
    const label = await convert(pdfWith([0, 0, 600, 800], lines(3, ["Pier 9"])), {
      debug: (x) => {
        behind = x.pages[0].pictures.map((p) => p.behind);
      },
    });
    expect(label.inflated).toBe(true);
    expect(label.result.stats.images).toBe(1);
    expect(label.text).toContain("Pier 9");
    expect(behind).toEqual([true]);
  });

  it("is decoded for the drawing of a figure over it", async () => {
    // Curves of a chart over the scan, with its axis: the page is drawn whole for the figure.
    let chart = "";
    for (const y of [300, 290, 280])
      chart += `0.8 0 0 RG 1 w 100 ${y} m 150 ${y + 60} 200 ${y - 40} 260 ${y + 20} c S\n`;
    chart += "0 G 1 w 98 270 m 260 270 l S\n";
    let drawnImages = 0;
    const { inflated } = await convert(pdfWith([0, 0, 600, 800], OCR + chart), {
      rasterize: async (page, boxes) => {
        for (const op of page.ops) if (op.t === "image" && op.image.kind === "rgba") drawnImages++;
        expect(page.ops.every((op) => op.t !== "image" || !op.decode)).toBe(true);
        return boxes.map(() => ({ bytes: Uint8Array.of(1), ext: "png" as const }));
      },
    });
    expect(drawnImages).toBe(1);
    expect(inflated).toBe(true);
  });
});
