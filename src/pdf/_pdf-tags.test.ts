/**
 * The tag tree read from a small tagged PDF made here: which cell of which row and table each
 * piece of marked content belongs to.
 */
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { parseDocument } from "./_pdf-lib.js";
import { headingKey, readOutline, readTags } from "./_pdf-tags.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

/** One page whose tag tree is `objects` under a root at 400; marked content ids 0 to 9. */
function taggedPdf(objects: Record<number, string>): Uint8Array {
  const content = Array.from({ length: 10 }, (_, i) => `/P << /MCID ${i} >> BDC EMC`).join("\n");
  const all: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 400 0 R /MarkInfo << /Marked true >> >>",
    2: "<< /Type /Pages /Kids [10 0 R] /Count 1 >>",
    10: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 11 0 R >>",
    11: `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...objects,
  };
  let out = "%PDF-1.7\n";
  for (const [n, body] of Object.entries(all)) out += `${n} 0 obj\n${body}\nendobj\n`;
  return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

const el = (s: string, kids: string, extra = "") =>
  `<< /Type /StructElem /S /${s} /Pg 10 0 R /K [${kids}] ${extra}>>`;

describe("table cells in the tag tree", () => {
  it("gives the paragraphs of one cell that cell, and reads its ColSpan", async () => {
    const pdf = taggedPdf({
      400: "<< /Type /StructTreeRoot /K [401 0 R] >>",
      401: el("Table", "402 0 R"),
      402: el("TR", "403 0 R 406 0 R 407 0 R"),
      // A cell of two paragraphs.
      403: el("TD", "404 0 R 405 0 R"),
      404: el("P", "0"),
      405: el("P", "1"),
      // A head cell over two columns, its attributes an array with a revision number.
      406: el("TH", "2", "/A [<< /O /Table /ColSpan 2 >> 0] "),
      // A cell whose text is marked straight in it.
      407: el("TD", "3", "/A << /O /Layout /Placement /Block >> "),
    });
    const { doc } = await parseDocument(pdf, inflate);
    const tags = doc && readTags(doc);
    const page = tags?.get(0);
    const at = (mcid: number) => page?.get(String(mcid));
    expect(at(0)?.cell).toBeGreaterThan(0);
    expect(at(1)?.cell).toBe(at(0)?.cell);
    expect(at(1)?.block).not.toBe(at(0)?.block);
    expect(at(0)?.colSpan).toBe(1);
    expect(at(2)?.cell).not.toBe(at(0)?.cell);
    expect(at(2)?.colSpan).toBe(2);
    expect(at(2)?.headerCell).toBe(true);
    expect(at(3)?.cell).toBe(at(3)?.block);
    expect(at(3)?.colSpan).toBe(1);
    expect(new Set([0, 1, 2, 3].map((i) => at(i)?.row)).size).toBe(1);
  });

  it("gives text of a row outside any cell, and of a table in a cell, no cell of the one around", async () => {
    const pdf = taggedPdf({
      400: "<< /Type /StructTreeRoot /K [401 0 R] >>",
      401: el("Table", "402 0 R"),
      402: el("TR", "403 0 R 4"),
      403: el("TD", "404 0 R"),
      404: el("Table", "405 0 R"),
      405: el("TR", "406 0 R 5"),
      406: el("TD", "6"),
    });
    const { doc } = await parseDocument(pdf, inflate);
    const page = doc && readTags(doc)?.get(0);
    const at = (mcid: number) => page?.get(String(mcid));
    expect(at(4)?.cell ?? 0).toBe(0);
    expect(at(5)?.cell ?? 0).toBe(0);
    expect(at(6)?.cell).toBeGreaterThan(0);
    expect(at(6)?.table).not.toBe(at(4)?.table);
  });
});

describe("bookmark titles", () => {
  /** One page and the bookmarks `titles`, each a PDF string as it is written in the file. */
  function outlinedPdf(titles: string[]): Uint8Array {
    const items = Object.fromEntries(
      titles.map((title, i) => [
        20 + i,
        `<< /Title ${title} /Parent 3 0 R /Dest [10 0 R /XYZ 0 800 0]${i + 1 < titles.length ? ` /Next ${21 + i} 0 R` : ""} >>`,
      ]),
    );
    const all: Record<number, string> = {
      1: "<< /Type /Catalog /Pages 2 0 R /Outlines 3 0 R >>",
      2: "<< /Type /Pages /Kids [10 0 R] /Count 1 >>",
      3: `<< /Type /Outlines /First 20 0 R /Last ${19 + titles.length} 0 R /Count ${titles.length} >>`,
      10: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>",
      ...items,
    };
    let out = "%PDF-1.7\n";
    for (const [n, body] of Object.entries(all)) out += `${n} 0 obj\n${body}\nendobj\n`;
    return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
  }

  it("reads a title without a byte order mark in PDFDocEncoding, whatever the runtime's code pages", async () => {
    const pdf = outlinedPdf([
      "(Schedule \\215A\\216)",
      "(Rule 1\\204Adjusted Gross Income)",
      "(Chair\\220s Welcome \\205 \\214Biozid\\215)",
      "(\\200 \\223nal \\224ow \\225\\226\\227\\230\\231\\232\\233\\234\\235\\236 \\240 \\237)",
      "(\\030\\031\\032\\033\\034\\035\\036\\037 caf\\351)",
      "<FEFF201C0041201D>",
    ]);
    const { doc } = await parseDocument(pdf, inflate);
    const titles = doc ? readOutline(doc).map((i) => i.title) : [];
    expect(titles).toEqual([
      "Schedule \u201cA\u201d",
      "Rule 1\u2014Adjusted Gross Income",
      "Chair\u2019s Welcome \u2013 \u201eBiozid\u201c",
      "\u2022 \ufb01nal \ufb02ow \u0141\u0152\u0160\u0178\u017d\u0131\u0142\u0153\u0161\u017e \u20ac \u009f",
      "\u02d8\u02c7\u02c6\u02d9\u02dd\u02db\u02da\u02dc caf\u00e9",
      "\u201cA\u201d",
    ]);
  });

  it("finds a title with typographic quotes under the words of the heading it names", async () => {
    const pdf = outlinedPdf(["(Q67 What are the reforms to the \\215records regime\\216?)"]);
    const { doc } = await parseDocument(pdf, inflate);
    const [item] = doc ? readOutline(doc) : [];
    expect(headingKey(item?.title ?? "")).toBe(
      headingKey("Q67 What are the reforms to the \u201crecords regime\u201d?"),
    );
  });
});
