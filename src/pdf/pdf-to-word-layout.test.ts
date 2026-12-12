/**
 * Layout-aware conversion (`convertPdf`). Fixtures are small PDFs drawn here with explicit
 * coordinates, so every expectation follows from the geometry; the .docx is unpacked and its
 * XML checked. pdf-lib writes a second set with compressed object streams and real images.
 */
import { deflateRawSync, deflateSync, inflateRawSync, inflateSync } from "node:zlib";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { standardTextWidth } from "./_pdf-lib.js";
import { wordFontName } from "./_pdf-page.js";
import { texEncoding } from "./_tex-encodings.js";
import {
  type ConvertOptions,
  buildSamplePdf,
  convertPdf,
  encodePng,
  extractPdfText,
} from "./pdf-to-word.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const deflate = async (d: Uint8Array) => new Uint8Array(deflateSync(d));
const deflateRaw = async (d: Uint8Array) => new Uint8Array(deflateRawSync(d));

/* ------------------------------------------------------------------ fixtures */

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const esc = (s: string) => s.replace(/[\\()]/g, (m) => `\\${m}`);
const w = (s: string, size = 11, font = "Helvetica") => standardTextWidth(s, font, size);

/** One text run at (x, y), y up from the bottom of a 595 × 842 page. */
const T = (x: number, y: number, s: string, font = "F1", size = 11, color = "0 0 0") =>
  `BT ${color} rg /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${esc(s)}) Tj ET\n`;

const line = (x0: number, y0: number, x1: number, y1: number) =>
  `0 G 0.7 w ${x0} ${y0} m ${x1} ${y1} l S\n`;

interface Extra {
  /** Objects from number 100 on, as "n 0 obj" bodies. */
  objects?: Record<number, string>;
  resources?: string;
  page?: string;
  fonts?: string;
}

function makePdf(contents: string[], extra: Extra = {}): Uint8Array {
  const objects: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: `<< /Type /Pages /Kids [${contents.map((_, i) => `${10 + 2 * i} 0 R`).join(" ")}] /Count ${contents.length} /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R ${extra.fonts ?? ""} >> ${extra.resources ?? ""} >> >>`,
    3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    4: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>",
    6: "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>",
    ...extra.objects,
  };
  for (const [i, c] of contents.entries()) {
    objects[10 + 2 * i] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${11 + 2 * i} 0 R ${extra.page ?? ""} >>`;
    objects[11 + 2 * i] = `<< /Length ${c.length} >>\nstream\n${c}\nendstream`;
  }
  let out = "%PDF-1.4\n";
  for (const [n, body] of Object.entries(objects)) out += `${n} 0 obj\n${body}\nendobj\n`;
  out += "trailer\n<< /Root 1 0 R >>\n%%EOF\n";
  return latin1(out);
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

async function convert(pdf: Uint8Array, options: ConvertOptions = {}) {
  const result = await convertPdf(pdf, inflate, options);
  const files = result.ok ? unzip(result.docx) : new Map<string, Uint8Array>();
  const xml = (name: string) => new TextDecoder().decode(files.get(name) ?? new Uint8Array(0));
  const body = xml("word/document.xml");
  const paras = [...body.matchAll(/<w:p>(.*?)<\/w:p>/g)].map((m) => m[1]);
  const text = (p: string) =>
    p
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br[^>]*\/>/g, "\n")
      .replace(/<[^>]+>/g, "");
  // A table is always followed by a paragraph; the empty one at the end is not content.
  const texts = paras.map(text);
  while (texts.length > 1 && texts[texts.length - 1] === "") texts.pop();
  return { result, files, xml, body, paras, texts };
}

/** Breaks words into lines no wider than `max`, the way a typesetter does. */
function wrap(s: string, max: number, size = 11): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of s.split(" ")) {
    const next = cur ? `${cur} ${word}` : word;
    if (w(next, size) > max) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  return [...lines, cur];
}

const LOREM =
  "The committee reviews the quarterly figures and decides whether the new policy applies to existing customers or only to accounts that were opened after the first of January this year.";

const paragraph = (s: string, x: number, y: number, max: number, step = 14) =>
  wrap(s, max)
    .map((l, i) => T(x, y - i * step, l))
    .join("");

/* ------------------------------------------------------------------ tests */

describe("convertPdf — paragraphs", () => {
  it("joins the lines of a paragraph and separates paragraphs by the gap", async () => {
    const pdf = makePdf([
      paragraph(LOREM, 72, 760, 451) + paragraph(`Second: ${LOREM}`, 72, 690, 451),
    ]);
    const { texts, result } = await convert(pdf);
    expect(texts).toEqual([LOREM, `Second: ${LOREM}`]);
    expect(result.stats.words).toBe(LOREM.split(" ").length * 2 + 1);
  });

  it("starts a new paragraph after a line that had room for the next word", async () => {
    // No extra gap: only the short line says that the address is three lines.
    const pdf = makePdf([
      T(72, 760, "12 Station Road") + T(72, 746, "Bristol") + T(72, 732, "United Kingdom"),
    ]);
    expect((await convert(pdf)).texts).toEqual(["12 Station Road", "Bristol", "United Kingdom"]);
  });

  it("starts a new paragraph at a first-line indent and keeps the indent", async () => {
    const lines = wrap(LOREM, 440);
    let c = "";
    let y = 760;
    for (let p = 0; p < 2; p++) {
      for (const [i, l] of lines.entries()) {
        c += T(i === 0 ? 92 : 72, y, l);
        y -= 14;
      }
    }
    const { texts, paras } = await convert(makePdf([c]));
    expect(texts).toEqual([LOREM, LOREM]);
    expect(paras[0]).toContain('w:firstLine="400"');
  });

  it("rejoins a hyphenated word, and keeps a compound the document uses", async () => {
    const full = (a: string, b: string) => T(72, 760, a) + T(72, 746, b);
    const pad = "x".repeat(70);
    const split = makePdf([full(`${pad} conver-`, "ter works")]);
    expect((await convert(split)).texts).toEqual([`${pad} converter works`]);
    expect((await convert(split, { dehyphenate: false })).texts).toEqual([
      `${pad} conver-ter works`,
    ]);
    const compound = makePdf([
      full(`${pad} high-`, "level view") + T(72, 700, "A high-level summary of it"),
    ]);
    expect((await convert(compound)).texts[0]).toBe(`${pad} high-level view`);
  });

  it("keeps a hyphen at a line end when the file marks its word breaks with soft hyphens", async () => {
    const pad = "x".repeat(70);
    const lines = [
      `${pad} conver­`,
      `ters and ${pad.slice(10)} trans­`,
      `lators of a ${pad.slice(20)} well-`,
      `known kind ${pad.slice(10)} docu­`,
      "ments too",
    ];
    const pdf = makePdf([lines.map((l, i) => T(72, 760 - i * 14, l)).join("")]);
    expect((await convert(pdf)).texts).toEqual([
      `${pad} converters and ${pad.slice(10)} translators of a ${pad.slice(20)} well-known kind ${pad.slice(10)} documents too`,
    ]);
  });

  it("still joins plain hyphens when a few lines elsewhere end in soft hyphens", async () => {
    const pad = "x".repeat(60);
    const lines = [
      `${pad} the informa-`,
      `tion about ${pad.slice(12)} conver­`,
      `ters and ${pad.slice(10)} trans­`,
      `lators of ${pad.slice(12)} docu-`,
      `ments and ${pad.slice(12)} proce-`,
      "dures of a kind",
    ];
    const pdf = makePdf([lines.map((l, i) => T(72, 760 - i * 14, l)).join("")]);
    expect((await convert(pdf)).texts).toEqual([
      `${pad} the information about ${pad.slice(12)} converters and ${pad.slice(10)} translators of ${pad.slice(12)} documents and ${pad.slice(12)} procedures of a kind`,
    ]);
  });

  it("does not glue the next word of the sentence to an address that ends with a slash", async () => {
    const pad = "x".repeat(50);
    for (const head of [
      "U.S. policy on it",
      "non-profit groups may",
      "e.g., the first one",
      "2026-27 edition",
      "and/or the other",
    ]) {
      const pdf = makePdf([
        T(72, 760, `${pad} see https://www.example.gov/files/`) + T(72, 746, head),
      ]);
      expect((await convert(pdf)).texts).toEqual([
        `${pad} see https://www.example.gov/files/ ${head}`,
      ]);
    }
  });

  it("joins an address and a soft-hyphenated word that run on into the next column", async () => {
    const left = wrap(`Left. ${LOREM}`, 215);
    const right = wrap(`${LOREM} ${LOREM}`, 215);
    const col = (x: number, lines: string[]) => lines.map((l, i) => T(x, 720 - i * 14, l)).join("");
    for (const [end, start, joined] of [
      [
        "see https://www.example.gov/files/",
        "fy2025/annual.pdf for the",
        "see https://www.example.gov/files/fy2025/annual.pdf for the",
      ],
      ["the conver­", "ters of the", "the converters of the"],
    ]) {
      const c = col(72, [...left, end]) + col(308, [start, ...right]);
      const { texts } = await convert(makePdf([c]));
      // One paragraph from the foot of the first column into the second.
      expect(texts.map((t) => t.trim())).toContain(joined);
    }
  });

  it("keeps a web address broken at a hyphen or a slash in one piece", async () => {
    const full = (a: string, b: string) => T(72, 760, a) + T(72, 746, b);
    const pad = "x".repeat(50);
    const hyphen = makePdf([
      full(`${pad} https://www.example.gov/files/snap-`, "annual-summary.pdf. It"),
    ]);
    expect((await convert(hyphen)).texts).toEqual([
      `${pad} https://www.example.gov/files/snap-annual-summary.pdf. It`,
    ]);
    const slash = makePdf([
      full(`${pad} see www.example.gov/files/reports/`, "fy2025/annual.pdf for"),
    ]);
    expect((await convert(slash)).texts).toEqual([
      `${pad} see www.example.gov/files/reports/fy2025/annual.pdf for`,
    ]);
    // A word after an address that ends with a slash is the next word.
    const after = makePdf([full(`${pad} see https://www.example.gov/files/`, "for more of it")]);
    expect((await convert(after)).texts).toEqual([
      `${pad} see https://www.example.gov/files/ for more of it`,
    ]);
  });

  it("puts a drop cap back at the start of its word and keeps the paragraph whole", async () => {
    // A large "T" beside the first three lines, on the baseline of the third.
    const cap = w("T", 42);
    const lines = wrap(`he ${LOREM} ${LOREM}`, 451 - cap);
    const rest = wrap(lines.slice(3).join(" "), 451);
    const c =
      T(72, 732, "T", "F1", 42) +
      lines
        .slice(0, 3)
        .map((l, i) => T(72 + cap, 760 - i * 14, l))
        .join("") +
      rest.map((l, i) => T(72, 718 - i * 14, l)).join("");
    const { texts } = await convert(makePdf([c]));
    expect(texts).toEqual([`The ${LOREM} ${LOREM}`]);
  });

  it("inserts spaces from gaps when the file draws none", async () => {
    let c = "";
    let x = 72;
    for (const word of ["spaces", "come", "from", "gaps"]) {
      c += T(x, 760, word);
      x += w(word) + 2.6;
    }
    expect((await convert(makePdf([c]))).texts).toEqual(["spaces come from gaps"]);
  });

  it("detects centred, right-aligned and justified text", async () => {
    const just = wrap(LOREM, 440);
    let c = "";
    const centre = "A centred line";
    c += T(297.5 - w(centre) / 2, 790, centre);
    const right = "On the right";
    c += T(523 - w(right), 760, right);
    for (const [i, l] of just.entries()) {
      // Stretch every line but the last to 451 pt through word spacing.
      const gaps = l.split(" ").length - 1;
      const tw = i < just.length - 1 ? (451 - w(l)) / gaps : 0;
      c += `BT /F1 11 Tf ${tw.toFixed(4)} Tw 1 0 0 1 72 ${730 - i * 14} Tm (${l}) Tj ET\n`;
    }
    const { paras, texts } = await convert(makePdf([c]));
    expect(texts).toEqual([centre, right, LOREM]);
    expect(paras[0]).toContain('<w:jc w:val="center"/>');
    expect(paras[1]).toContain('<w:jc w:val="right"/>');
    expect(paras[2]).toContain('<w:jc w:val="both"/>');
  });

  it("keeps the line breaks and indents of code", async () => {
    const pdf = makePdf([
      T(72, 760, "function f() {", "F4") +
        T(72 + 2 * 6.6, 747, "return 1;", "F4") +
        T(72, 734, "}", "F4") +
        paragraph(LOREM, 72, 690, 451),
    ]);
    expect((await convert(pdf)).texts[0]).toBe("function f() {\n  return 1;\n}");
  });
});

describe("convertPdf — character formatting", () => {
  it("keeps bold, italic, size, colour and fonts as differences from the body style", async () => {
    const c =
      paragraph(LOREM, 72, 760, 451) +
      T(72, 690, "plain ") +
      T(72 + w("plain "), 690, "bold", "F2") +
      T(140, 690, "italic", "F3") +
      T(180, 690, "red", "F1", 11, "0.8 0 0");
    const { paras, xml } = await convert(makePdf([c]));
    const p = paras[1];
    expect(p).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">bold');
    expect(p).toContain("<w:i/>");
    expect(p).toContain('<w:color w:val="CC0000"/>');
    expect(p).not.toContain("<w:rFonts");
    expect(xml("word/styles.xml")).toContain('w:ascii="Arial"');
    expect(xml("word/styles.xml")).toContain('<w:sz w:val="22"/>');
  });

  it("reads underlines, strike-outs, superscripts and subscripts from positions", async () => {
    const c =
      T(72, 760, "under") +
      line(72, 758.4, 72 + w("under"), 758.4) +
      T(150, 760, "gone") +
      line(150, 763.2, 150 + w("gone"), 763.2) +
      T(220, 760, "mc") +
      T(220 + w("mc"), 764.5, "2", "F1", 7) +
      T(260, 760, "H") +
      T(260 + w("H"), 757.5, "2", "F1", 7) +
      T(260 + w("H") + w("2", 7), 760, "O");
    const { body } = await convert(makePdf([c]));
    expect(body).toContain('<w:u w:val="single"/></w:rPr><w:t xml:space="preserve">under');
    expect(body).toContain('<w:strike/></w:rPr><w:t xml:space="preserve">gone');
    expect(body).toContain('<w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">2');
    expect(body).toContain('<w:vertAlign w:val="subscript"/></w:rPr><w:t xml:space="preserve">2');
  });

  it("gives white text the colour it was printed on", async () => {
    const c = `0.1 0.2 0.3 rg 72 750 200 20 re f\n${T(80, 756, "white on blue", "F1", 11, "1 1 1")}`;
    const { body } = await convert(makePdf([c]));
    expect(body).toContain('<w:color w:val="FFFFFF"/>');
    expect(body).toContain('w:fill="1A334D"');
    // Without a background the text would be invisible in Word: it becomes black.
    const bare = await convert(makePdf([T(80, 756, "white on nothing", "F1", 11, "1 1 1")]));
    expect(bare.body).not.toContain("FFFFFF");
  });

  it("turns link annotations into hyperlinks without encoding them twice", async () => {
    const pdf = makePdf([T(72, 760, "see ") + T(72 + w("see "), 760, "site")], {
      page: "/Annots [100 0 R 101 0 R]",
      objects: {
        100: `<< /Type /Annot /Subtype /Link /Rect [${72 + w("see ")} 756 150 772] /A << /S /URI /URI (https://example.com/a%20b?x=1&y=2) >> >>`,
        101: "<< /Type /Annot /Subtype /Link /Rect [0 0 50 50] /A << /S /URI /URI (javascript:alert\\(1\\)) >> >>",
      },
    });
    const { body, xml, result } = await convert(pdf);
    expect(body).toMatch(/<w:hyperlink r:id="(rId\d+)">/);
    expect(xml("word/_rels/document.xml.rels")).toContain(
      'Target="https://example.com/a%20b?x=1&amp;y=2" TargetMode="External"',
    );
    expect(xml("word/_rels/document.xml.rels")).not.toContain("javascript");
    expect(result.stats.links).toBe(1);
  });

  it("names fonts the way Word does", () => {
    const sans = "Helvetica, Arial, sans-serif";
    const serif = '"Times New Roman", Times, serif';
    expect(wordFontName("ABCDEF+ArialMT", sans)).toBe("Arial");
    expect(wordFontName("TimesNewRomanPS-BoldMT", serif)).toBe("Times New Roman");
    expect(wordFontName("Calibri-Bold", sans)).toBe("Calibri");
    expect(wordFontName("OpenSans-SemiBold", sans)).toBe("Open Sans");
    expect(wordFontName("NimbusRomNo9L-Regu", serif)).toBe("Times New Roman");
    expect(wordFontName("CMR10", serif)).toBe("Times New Roman");
    expect(wordFontName("F1", serif)).toBe("Times New Roman");
    expect(wordFontName("", '"Courier New", Courier, monospace')).toBe("Courier New");
  });
});

describe("convertPdf — headings and lists", () => {
  it("uses Word heading styles for larger type, at most three levels", async () => {
    const c =
      T(72, 790, "Title", "F2", 24) +
      T(72, 760, "Section", "F2", 16) +
      paragraph(LOREM, 72, 735, 451) +
      T(72, 660, "Another section", "F2", 16) +
      paragraph(LOREM, 72, 635, 451);
    const { paras, xml, result } = await convert(makePdf([c]));
    expect(paras[0]).toContain('<w:pStyle w:val="Heading1"/>');
    expect(paras[1]).toContain('<w:pStyle w:val="Heading2"/>');
    expect(paras[3]).toContain('<w:pStyle w:val="Heading2"/>');
    expect(result.stats.headings).toBe(3);
    expect(xml("word/styles.xml")).toMatch(/styleId="Heading1".*?<w:b\/><w:sz w:val="48"\/>/);
  });

  it("makes real lists and shows the numbers the PDF showed", async () => {
    const c =
      T(86, 790, "\x95") +
      T(100, 790, "first bullet") +
      T(86, 774, "\x95") +
      T(100, 774, "second bullet") +
      T(72, 740, "Some text between the two lists to keep them apart.") +
      T(86, 720, "7.") +
      T(104, 720, "seventh") +
      T(86, 704, "8.") +
      T(104, 704, "eighth") +
      T(86, 670, "1.") +
      T(104, 670, "starts over");
    const { paras, texts, xml, result } = await convert(makePdf([c]));
    expect(texts).toEqual([
      "first bullet",
      "second bullet",
      "Some text between the two lists to keep them apart.",
      "seventh",
      "eighth",
      "starts over",
    ]);
    const num = (p: string) => p.match(/<w:numId w:val="(\d+)"\/>/)?.[1];
    expect(num(paras[0])).toBe(num(paras[1]));
    expect(num(paras[3])).toBe(num(paras[4]));
    expect(num(paras[5])).not.toBe(num(paras[3]));
    const numbering = xml("word/numbering.xml");
    expect(numbering).toContain(
      `<w:num w:numId="${num(paras[3])}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="1"><w:startOverride w:val="7"/>`,
    );
    expect(result.stats.lists).toBe(2);
  });

  it("reads bullets drawn as small circles, as browsers print them", async () => {
    // Two Bézier halves of a 4 pt disc, 14 pt left of the text.
    const disc = (x: number, y: number) =>
      `0 g ${x - 2} ${y} m ${x - 2} ${y + 2.6} ${x + 2} ${y + 2.6} ${x + 2} ${y} c ${x + 2} ${y - 2.6} ${x - 2} ${y - 2.6} ${x - 2} ${y} c f\n`;
    const c = disc(90, 763) + T(102, 760, "one thing") + disc(90, 747) + T(102, 744, "another");
    const { paras, texts } = await convert(makePdf([c]));
    expect(texts).toEqual(["one thing", "another"]);
    expect(paras[0]).toContain("<w:numPr>");
  });

  it("keeps a list item whose bold lead-in fills its first line in one piece", async () => {
    const lead = "Special Nutrition Program for Women, Infants, and Children (WIC).";
    const rest = wrap(`Between 16,500 and 22,000 recipients would lose eligibility. ${LOREM}`, 380);
    const c =
      T(86, 760, "") +
      T(100, 760, lead, "F2") +
      rest.map((l, i) => T(100, 746 - i * 14, l)).join("") +
      T(86, 746 - rest.length * 14 - 10, "") +
      T(100, 746 - rest.length * 14 - 10, "A second item that is short.");
    const { texts, result } = await convert(makePdf([c]));
    expect(texts).toEqual([`${lead} ${rest.join(" ")}`, "A second item that is short."]);
    expect(result.stats.lists).toBe(1);
  });

  it("does not start a list at a number in parentheses in the middle of a sentence", async () => {
    // The typesetter broke the full first line right before "(2)"; the lines line up.
    const first = wrap(`${LOREM} ${LOREM}`, 451)[0];
    const lines = [first, ...wrap(`(2) ${LOREM}`, 451)];
    const c = lines.map((l, i) => T(72, 760 - i * 14, l)).join("");
    const { texts, result } = await convert(makePdf([c]));
    expect(texts).toEqual([lines.join(" ")]);
    expect(result.stats.lists).toBe(0);
  });

  it("starts a list at (1) after a full line when (2) and (3) follow at the same place", async () => {
    const first = wrap(`${LOREM} ${LOREM}`, 451)[0];
    const items = [
      "a first item of the list",
      "a second item of the list",
      "a third item of the list",
    ];
    const c = [first, ...items.map((t, i) => `(${i + 1}) ${t}`)]
      .map((l, i) => T(72, 760 - i * 14, l))
      .join("");
    const { texts, result } = await convert(makePdf([c]));
    expect(texts).toEqual([first, ...items]);
    expect(result.stats.lists).toBe(1);
  });

  it("does not take a sentence that starts with a year or a dash for a list", async () => {
    const pdf = makePdf([T(72, 760, "1999. ") + T(72, 720, "\x96 Really? he asked.")]);
    const { body } = await convert(pdf);
    expect(body).not.toContain("<w:numPr>");
  });
});

describe("convertPdf — tables", () => {
  const ruled = (xs: number[], ys: number[]) =>
    ys.map((y) => line(xs[0], y, xs[xs.length - 1], y)).join("") +
    xs.map((x) => line(x, ys[0], x, ys[ys.length - 1])).join("");

  it("rebuilds a ruled table with right-aligned figures", async () => {
    const xs = [72, 272, 372];
    const c =
      ruled(xs, [760, 738, 716]) +
      T(78, 745, "Item", "F2") +
      T(366 - w("Price", 11, "Helvetica-Bold"), 745, "Price", "F2") +
      T(78, 723, "Paper") +
      T(366 - w("$21.60"), 723, "$21.60");
    const { body, result, texts } = await convert(makePdf([c]));
    expect(result.stats.tables).toBe(1);
    expect(body.match(/<w:tr>/g)).toHaveLength(2);
    expect(body).toContain('<w:gridCol w:w="4000"/><w:gridCol w:w="2000"/>');
    expect(texts).toEqual(["Item", "Price", "Paper", "$21.60"]);
    expect(body).toMatch(/<w:jc w:val="right"\/><\/w:pPr><w:r><w:t xml:space="preserve">\$21\.60/);
    expect(body).toContain('<w:insideH w:val="single"');
  });

  it("reads merged cells from missing rules and shading from fills", async () => {
    // 2 × 2 grid: the top row is one cell across, the left column of the bottom is shaded.
    const c = `0.9 0.95 1 rg 72 716 100 22 re f\n${line(72, 760, 272, 760)}${line(72, 738, 272, 738)}${line(72, 716, 272, 716)}${line(72, 760, 72, 716)}${line(272, 760, 272, 716)}${line(172, 738, 172, 716)}${T(78, 745, "Across both")}${T(78, 723, "left")}${T(178, 723, "right")}`;
    const { body } = await convert(makePdf([c]));
    expect(body).toContain('<w:gridSpan w:val="2"/>');
    expect(body).toContain('w:fill="E6F2FF"');
    expect(body.match(/<w:tc>/g)).toHaveLength(3);
  });

  it("makes a table without borders from aligned columns of short text", async () => {
    const rows = [
      ["Invoice no.", "2026-001"],
      ["Date", "1 March 2026"],
      ["Customer", "Acme Ltd"],
    ];
    const c = rows.map(([a, b], i) => T(72, 760 - i * 18, a) + T(240, 760 - i * 18, b)).join("");
    const { body, result, texts } = await convert(makePdf([c]));
    expect(result.stats.tables).toBe(1);
    expect(texts).toEqual(rows.flat());
    expect(body).toContain('<w:insideV w:val="nil"/>');
  });

  it("turns one line with a wide gap into a tab stop", async () => {
    const date = "2019 to 2024";
    const c =
      T(72, 760, "Acme Corp") + T(523 - w(date), 760, date) + paragraph(LOREM, 72, 730, 451);
    const { texts, paras, result } = await convert(makePdf([c]));
    expect(texts[0]).toBe(`Acme Corp\t${date}`);
    expect(paras[0]).toContain('<w:tab w:val="right"');
    expect(result.stats.tables).toBe(0);
  });

  // The cell over three columns is known by the short rule under it, or by its words, which
  // cross the white strips between the columns.
  it.each([
    ["Savers", 410],
    ["Among Taxpayers Who Saved", 372],
  ])(
    "rebuilds a table ruled across only, with a head of several lines and a cell over three columns: %s",
    async (label, at) => {
      // Rules at the top, under the head and at the bottom, a short rule under the cell that spans
      // the last three columns; column heads of two and three lines; figures right-aligned.
      const right = (x: number, y: number, s: string, font = "F1") =>
        T(x - w(s, 9, font === "F2" ? "Helvetica-Bold" : "Helvetica"), y, s, font, 9);
      const cols = [240, 310, 380, 450, 520];
      const head = [
        ["", "Number of", "Taxpayers", "with Income"],
        ["", "Taxpayers with", "Deferrals"],
        ["", "Average", "Deferral"],
        ["", "Share at", "the Maximum"],
        ["Average for", "Non-Max", "Contributors"],
      ];
      let c = `${line(72, 700, 520, 700)}${line(330, 686, 520, 686)}${line(72, 640, 520, 640)}${line(72, 590, 520, 590)}`;
      c += T(at, 690, label, "F2", 9);
      c += T(78, 645, "Age Group", "F2", 9);
      for (const [k, lines] of head.entries())
        for (const [i, s] of lines.entries())
          if (s) c += right(cols[k], 645 + (lines.length - 1 - i) * 10, s, "F2");
      const data = [
        ["Under 35", "53,926,514", "21,352,257", "$4,089", "2.1%", "$3,705"],
        ["35 to 44", "31,156,940", "16,561,250", "$6,927", "6.7%", "$5,770"],
        ["45 and older", "26,942,077", "14,783,100", "$8,454", "10.5%", "$6,363"],
      ];
      for (const [r, row] of data.entries()) {
        const y = 626 - r * 13;
        c += T(78, y, row[0], "F1", 9);
        for (const [k, s] of row.slice(1).entries()) c += right(cols[k], y, s);
      }
      c += paragraph(LOREM, 72, 560, 451);
      const { body, result, texts } = await convert(makePdf([c]));
      expect(result.stats.tables).toBe(1);
      const table = body.slice(body.indexOf("<w:tbl>"), body.indexOf("</w:tbl>"));
      expect(table.match(/<w:tr>|<w:tr /g)).toHaveLength(5);
      expect(table.match(/<w:tc>/g)).toHaveLength(2 * 6 + 3 * 6 - 2);
      expect(table).toContain('<w:gridSpan w:val="3"/>');
      expect(table).toContain('<w:insideV w:val="nil"/>');
      const cells = table
        .split("<w:tc>")
        .slice(1)
        .map((x) =>
          [...x.matchAll(/<w:p>(.*?)<\/w:p>/g)]
            .map((m) => m[1].replace(/<[^>]+>/g, ""))
            .join(" ")
            .trim(),
        );
      expect(cells.slice(0, 10)).toEqual([
        "",
        "",
        "",
        label,
        "Age Group",
        "Number of Taxpayers with Income",
        "Taxpayers with Deferrals",
        "Average Deferral",
        "Share at the Maximum",
        "Average for Non-Max Contributors",
      ]);
      expect(cells.slice(10, 16)).toEqual(data[0]);
      expect(texts[texts.length - 1]).toBe(LOREM);
    },
  );

  it("leaves text between rules alone when it does not stand in columns", async () => {
    const c = `${line(72, 760, 523, 760)}${paragraph(LOREM, 72, 745, 451)}${line(72, 700, 523, 700)}`;
    const { result, texts } = await convert(makePdf([c]));
    expect(result.stats.tables).toBe(0);
    expect(texts).toEqual([LOREM]);
  });

  it("ignores a frame around the page and a grid with no text in it", async () => {
    const c =
      ruled([30, 565], [812, 30]) + ruled([100, 150, 200], [400, 380, 360]) + T(72, 760, "Text");
    const { result, texts } = await convert(makePdf([c]));
    expect(result.stats.tables).toBe(0);
    expect(texts).toEqual(["Text"]);
  });
});

describe("convertPdf — columns, pages, running lines", () => {
  const column = (x: number, s: string) => paragraph(s, x, 720, 215);

  it("reads two columns one after the other, under a title that spans them", async () => {
    const left = `Left. ${LOREM} ${LOREM}`;
    const right = `Right. ${LOREM} ${LOREM}`;
    const c =
      T(297.5 - w("Wide title", 18) / 2, 770, "Wide title", "F1", 18) +
      column(72, left) +
      column(308, right);
    const { texts, body, result } = await convert(makePdf([c]));
    expect(result.stats.columns).toBe(1);
    expect(texts.slice(0, 3)).toEqual(["Wide title", left, right]);
    expect(body).toContain('<w:cols w:num="2" w:equalWidth="0">');
  });

  it("reads a column of bullets that hang left of its text as a column", async () => {
    // The right column is a list: its bullets stand left of where its text starts, fewer of
    // them than lines of text, and its lines keep their own baselines.
    const left = `Left. ${LOREM}`;
    const items = [
      "first point of the list, long enough to need a second line and then a third one",
      "second point of the list, also long enough for two lines",
      "third and last point of the list, which has two lines",
    ];
    let c = column(72, left);
    let y = 713;
    for (const item of items) {
      const lines = wrap(item, 190);
      c += T(318, y, "");
      for (const l of lines) {
        c += T(330, y, l);
        y -= 13;
      }
      y -= 5;
    }
    const { texts, result } = await convert(makePdf([c]));
    // The second column starts with a column break.
    expect(texts.map((t) => t.trim())).toEqual([left, ...items]);
    expect(result.stats.lists).toBe(1);
  });

  const doc = (n: number, body: (i: number) => string) =>
    Array.from(
      { length: n },
      (_, i) =>
        T(72, 810, "Annual report") +
        T(297.5 - w(`Page ${i + 1} of ${n}`) / 2, 30, `Page ${i + 1} of ${n}`) +
        body(i),
    );

  it("moves repeating headers and footers into Word ones with page number fields", async () => {
    const pdf = makePdf(doc(3, (i) => paragraph(`Page ${i} body. ${LOREM}`, 72, 740, 451)));
    const { texts, xml, body, result, files } = await convert(pdf);
    expect(result.stats.header).toBe(true);
    expect(result.stats.footer).toBe(true);
    expect(texts.join("\n")).not.toContain("Annual report");
    expect(xml("word/header1.xml")).toContain("Annual report");
    expect(xml("word/footer3.xml")).toMatch(
      /Page .*?w:instr=" PAGE ".*? of .*?w:instr=" NUMPAGES "/,
    );
    expect(body).toContain('<w:footerReference w:type="default"');
    expect([...files.keys()]).toContain("word/settings.xml");

    const kept = await convert(pdf, { running: "text" });
    expect(kept.texts.filter((t) => t === "Annual report")).toHaveLength(3);
    const gone = await convert(pdf, { running: "remove" });
    expect(gone.texts.join()).not.toContain("Annual report");
    expect([...gone.files.keys()].some((f) => f.includes("header"))).toBe(false);
  });

  it("finds a header that the title page of three pages leaves out", async () => {
    const pages = [0, 1, 2].map(
      (i) =>
        (i > 0 ? T(330, 810, "Data on elective deferrals") : T(72, 790, "Data", "F2", 20)) +
        paragraph(`Page ${i} body. ${LOREM}`, 72, 740, 451),
    );
    const { texts, xml, result } = await convert(makePdf(pages));
    expect(result.stats.header).toBe(true);
    expect(xml("word/header1.xml")).toContain("Data on elective deferrals");
    expect(texts.join(" ")).not.toContain("Data on elective deferrals");
  });

  it("finds a header that one page prints a little higher, as its first line", async () => {
    const pages = [0, 1, 2, 3].map(
      (i) =>
        T(72, i === 1 ? 822 : 805, "Annual report") +
        paragraph(`Page ${i} body. ${LOREM}`, 72, 740, 451),
    );
    const { texts, result } = await convert(makePdf(pages));
    expect(result.stats.header).toBe(true);
    expect(texts.join(" ")).not.toContain("Annual report");
  });

  it("does not take the only line of every page for a header", async () => {
    const pdf = makePdf([1, 2, 3].map((n) => T(72, 800, `Ticket ${n}`)));
    const { texts, result } = await convert(pdf);
    expect(texts).toEqual(["Ticket 1", "Ticket 2", "Ticket 3"]);
    expect(result.stats.header).toBe(false);
  });

  it("keeps the text of pages that share one layout, and real headers still move", async () => {
    // 300 pages of "BIG n" over one line: such a file once kept 7 of 2,100 words.
    const same = Array.from(
      { length: 30 },
      (_, i) =>
        T(72, 790, `BIG ${i + 1}`, "F2", 24) + T(72, 765, `Body text of page ${i + 1}.`, "F1", 12),
    );
    const big = await convert(makePdf(same));
    expect(big.result.stats.words).toBe(30 * 7);
    expect(big.result.stats.headings).toBe(30);
    expect(big.texts).toContain("Body text of page 17.");
    expect(big.result.stats.header).toBe(false);

    // The same title line over a page of text is a running header, whatever the page count.
    const pages = Array.from(
      { length: 4 },
      (_, i) =>
        T(72, 810, `Guide, page ${i + 1}`) +
        paragraph(`Part ${i}. ${LOREM} ${LOREM}`, 72, 740, 451),
    );
    const guide = await convert(makePdf(pages));
    expect(guide.xml("word/header1.xml")).toContain("Guide, page ");
    expect(guide.result.stats).toMatchObject({ header: true, dropped: [], missingPercent: 0 });
  });

  it("never moves a line that is most of its page, not even with pictures around it", async () => {
    const pages = Array.from(
      { length: 3 },
      () => `${T(72, 800, "Summer album, all rights reserved")}q 100 0 0 100 72 400 cm /Im0 Do Q`,
    );
    const { texts, result } = await convert(
      makePdf(pages, {
        resources: "/XObject << /Im0 100 0 R >>",
        objects: {
          100: "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n\x40\nendstream",
        },
      }),
    );
    expect(result.stats.header).toBe(false);
    expect(texts.filter((t) => t.startsWith("Summer album"))).toHaveLength(3);
  });

  it("leaves several repeating lines in the text when together they are most of it", async () => {
    const pages = Array.from(
      { length: 4 },
      (_, i) =>
        T(72, 815, "Northern branch office") +
        T(72, 800, "Quarterly price list") +
        T(72, 785, "Valid for members only") +
        T(72, 600, `Item ${"abcd"[i]} costs four euro`),
    );
    const { texts, result } = await convert(makePdf(pages));
    expect(result.stats.header).toBe(false);
    expect(texts.filter((t) => t.includes("Quarterly price list"))).toHaveLength(4);
  });

  it("keeps invoice numbers and dates that only look like page numbers", async () => {
    const numbers = ["1001", "1007", "1042", "1050"];
    const pages = numbers.map(
      (n, i) =>
        T(72, 810, "Harbour Books Ltd") +
        T(72, 790, `Invoice No. ${n}`) +
        T(400, 790, `${10 + 3 * i}.05.2026`) +
        paragraph(`Order ${"abcd"[i]}. ${LOREM}`, 72, 740, 451),
    );
    const { texts, result, xml } = await convert(makePdf(pages));
    for (const n of numbers) expect(texts.join("\n")).toContain(`Invoice No. ${n}`);
    expect(texts.join("\n")).toContain("16.05.2026");
    expect(xml("word/header1.xml")).toContain("Harbour Books Ltd");
    expect(result.stats.dropped).toEqual([]);
    // "Remove" takes headers away, not the content.
    const removed = await convert(makePdf(pages), { running: "remove" });
    expect(removed.texts.join("\n")).toContain("Invoice No. 1042");
    expect(removed.texts.join("\n")).not.toContain("Harbour Books");
  });

  it("gives one numbering to the Word fields: a second number stays in the text", async () => {
    const pages = Array.from(
      { length: 4 },
      (_, i) =>
        T(72, 810, `Invoice ${501 + i}`) +
        T(290, 30, `${i + 1}`) +
        paragraph(`Order ${"abcd"[i]}. ${LOREM}`, 72, 740, 451),
    );
    const { texts, body, xml } = await convert(makePdf(pages));
    expect(texts.filter((t) => /^Invoice 50[1-4]$/.test(t))).toHaveLength(4);
    expect(body).not.toContain("w:pgNumType");
    expect(xml("word/footer1.xml") + xml("word/footer2.xml") + xml("word/footer3.xml")).toContain(
      'w:instr=" PAGE "',
    );
  });

  it("reports page labels and chapter titles that no Word header can hold", async () => {
    const labels = ["1-1", "1-2", "1-3", "2-1", "2-2", "2-3"];
    const pages = labels.map(
      (l, i) =>
        T(72, 810, i < 3 ? "Safety" : "Cleaning") +
        T(520, 810, l) +
        paragraph(`Text ${"abcdef"[i]}. ${LOREM}`, 72, 740, 451),
    );
    const { texts, result } = await convert(makePdf(pages));
    expect(texts.join("\n")).not.toContain("1-2");
    expect([...result.stats.dropped].sort()).toEqual([...labels, "Cleaning", "Safety"]);
    // A title that the text repeats is not lost.
    const titled = pages.map((p, i) => (i === 0 ? p + T(72, 640, "Safety") : p));
    expect((await convert(makePdf(titled))).result.stats.dropped).toEqual([...labels, "Cleaning"]);
  });

  it("tells how much of the text the header took", async () => {
    const head = "A long legal notice repeated on top of every single page of this agreement";
    const pages = Array.from(
      { length: 3 },
      (_, i) => T(72, 810, head) + T(72, 740, `Clause ${"abc"[i]}: ${LOREM}`.slice(0, 130)),
    );
    const { result } = await convert(makePdf(pages));
    expect(result.stats.header).toBe(true);
    expect(result.stats.movedPercent).toBeGreaterThanOrEqual(25);
    expect(result.stats.movedPercent).toBeLessThan(50);
    expect(result.stats.missingPercent).toBe(0);
  });

  it("reports diagonal watermarks and sideways text in the margin", async () => {
    const page = (extra: string) => paragraph(LOREM, 72, 760, 451) + extra;
    const diagonal = "BT 0.8 g /F1 60 Tf 0.7071 0.7071 -0.7071 0.7071 150 300 Tm (DRAFT) Tj ET\n";
    const margin = "BT 0 g /F1 14 Tf 0 1 -1 0 30 300 Tm (arXiv stamp) Tj ET\n";
    const { result, texts } = await convert(makePdf([page(diagonal), page(""), page(margin)]));
    expect(texts.join(" ")).not.toMatch(/DRAFT|arXiv/);
    expect(result.stats.edgePages).toEqual([1, 3]);
  });

  it("keeps a page number offset and a first page without running lines", async () => {
    const pages = Array.from({ length: 4 }, (_, i) =>
      i === 0 ? T(72, 500, "Cover") : T(290, 30, String(i + 4)) + T(72, 740, `Chapter text ${i}`),
    );
    const { body } = await convert(makePdf(pages));
    expect(body).toContain("<w:titlePg/>");
    expect(body).toContain('<w:pgNumType w:start="4"/>');
  });

  it("joins a paragraph that runs over the page and breaks pages only where text stops", async () => {
    const lines = wrap(`${LOREM} ${LOREM} ${LOREM}`, 451);
    const cut = lines.findIndex((l, i) => i >= 3 && /^[a-z]/.test(l));
    const p1 = `${T(72, 740, "Opening line.")}${lines
      .slice(0, cut)
      .map((l, i) => T(72, 130 - i * 14, l))
      .join("")}`;
    const p2 = lines
      .slice(cut)
      .map((l, i) => T(72, 740 - i * 14, l))
      .join("");
    const pdf = makePdf([p1, p2, T(72, 740, "Third page.")]);
    const auto = await convert(pdf);
    expect(auto.texts).toContain(`${LOREM} ${LOREM} ${LOREM}`);
    // Page 2 is short, so only page 3 starts on a new page.
    expect(auto.body.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1);
    const all = await convert(pdf, { pageBreaks: "all" });
    expect(all.body.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2);
    expect(all.texts).not.toContain(`${LOREM} ${LOREM} ${LOREM}`);
    const none = await convert(pdf, { pageBreaks: "none" });
    expect(none.body).not.toContain("pageBreakBefore");
  });

  it("converts a page range and reports a bad one", async () => {
    const pdf = makePdf(["one", "two", "three"].map((s) => T(72, 740, s)));
    const r = await convert(pdf, { pages: "2-3" });
    expect(r.texts).toEqual(["two", "three"]);
    expect(r.result.stats).toMatchObject({ totalPages: 3, pages: 2 });
    const bad = await convertPdf(pdf, inflate, { pages: "9-12" });
    expect(bad).toMatchObject({ ok: false, error: "range" });
    expect(bad.stats.totalPages).toBe(3);
  });

  it("keeps the page size, and a landscape page as its own section", async () => {
    const doc2 = await PDFDocument.create();
    const font = await doc2.embedFont(StandardFonts.Helvetica);
    doc2.addPage([612, 792]).drawText("Letter page", { x: 72, y: 700, size: 12, font });
    doc2.addPage([842, 595]).drawText("Landscape page", { x: 72, y: 500, size: 12, font });
    const { body, texts } = await convert(await doc2.save());
    expect(texts).toEqual(["Letter page", "Landscape page"]);
    expect(body).toContain('<w:pgSz w:w="12240" w:h="15840"/>');
    expect(body).toContain('<w:pgSz w:w="16840" w:h="11900" w:orient="landscape"/>');
  });

  it("puts right-to-left text into reading order", async () => {
    const cmap =
      "begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <0001><0004><05D0> endbfrange";
    const pdf = makePdf(
      // Drawn left to right as the eye sees it: gimel, bet, alef.
      ["BT /H 12 Tf 1 0 0 1 400 760 Tm <000300020001> Tj ET"],
      {
        fonts: "/H 100 0 R",
        objects: {
          100: "<< /Type /Font /Subtype /Type0 /BaseFont /Arial /Encoding /Identity-H /ToUnicode 101 0 R /DescendantFonts [102 0 R] >>",
          101: `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`,
          102: "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Arial /DW 600 >>",
        },
      },
    );
    const { texts, body } = await convert(pdf);
    expect(texts[0]).toBe("אבג");
    expect(body).toContain("<w:bidi/>");
  });
});

describe("convertPdf — rules that frame no table", () => {
  /** Columns of prose, `n` lines each. */
  const cols = (xs: number[], width: number, size: number, top: number, n: number) =>
    xs
      .map((x, k) =>
        wrap(`Column ${k}. ${LOREM} ${LOREM} ${LOREM}`, width, size)
          .slice(0, n)
          .map((l, i) => T(x, top - i * (size + 2), l, "F1", size))
          .join(""),
      )
      .join("");
  const starts = (texts: string[]) => texts.filter((t) => t.startsWith("Column")).length;

  it("reads three newsletter columns between a head rule and a foot rule as columns", async () => {
    const c =
      T(72, 800, "The Monthly Newsletter", "F2", 14) +
      line(72, 790, 523, 790) +
      cols([72, 228, 384], 139, 9, 770, 30) +
      line(72, 60, 523, 60) +
      T(72, 45, "Page 1");
    const { texts, result } = await convert(makePdf([c]));
    expect(result.stats.tables).toBe(0);
    expect(starts(texts)).toBe(3);
  });

  it("reads two columns of 12 pt and of 11 pt between two rules as columns", async () => {
    for (const [width, size] of [
      [213, 12],
      [170, 11],
    ]) {
      const c =
        line(72, 790, 523, 790) + cols([72, 310], width, size, 770, 25) + line(72, 60, 523, 60);
      const { texts, result } = await convert(makePdf([c]));
      expect(result.stats.tables).toBe(0);
      expect(starts(texts)).toBe(2);
    }
  });

  it("keeps the label pairs of a ruled form on their lines", async () => {
    const rows = [
      ["Name:", "Date of birth:"],
      ["Address:", "Phone:"],
      ["Employer:", "Position:"],
      ["Signature:", "Date:"],
    ];
    let c = paragraph(LOREM, 72, 780, 451);
    for (const [i, [a, b]] of rows.entries()) {
      const y = 700 - i * 30;
      c += T(72, y + 4, a) + T(300, y + 4, b) + line(72, y, 523, y);
    }
    const { texts, result } = await convert(makePdf([c]));
    expect(result.stats.tables).toBe(0);
    expect(texts.slice(1)).toEqual(rows.map(([a, b]) => `${a}\t${b}`));
  });
});

describe("convertPdf — pictures and scans", () => {
  /** A 2 × 2 RGB image: red, green / blue, white. */
  const IMAGE = "\xff\x00\x00\x00\xff\x00\x00\x00\xff\xff\xff\xff";
  const image = (extra = "") =>
    `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${IMAGE.length} ${extra} >>\nstream\n${IMAGE}\nendstream`;
  const resources = "/XObject << /Im0 100 0 R >>";

  it("embeds a picture once, at its size, however often it is drawn", async () => {
    const draw = "q 144 0 0 72 200 600 cm /Im0 Do Q\n";
    const pdf = makePdf([T(72, 760, "One.") + draw, T(72, 760, "Two.") + draw], {
      resources,
      objects: { 100: image() },
    });
    const { body, files, result } = await convert(pdf, { deflate, deflateRaw });
    expect(result.stats.images).toBe(2);
    expect([...files.keys()].filter((f) => f.startsWith("word/media/"))).toEqual([
      "word/media/image1.png",
    ]);
    expect(body.match(/<wp:extent cx="1828800" cy="914400"\/>/g)).toHaveLength(2);
    const png = files.get("word/media/image1.png") ?? new Uint8Array(0);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect((await convert(pdf, { images: false })).files.size).toBe(files.size - 1);
  });

  it("passes a JPEG through untouched and floats a picture that has text beside it", async () => {
    const jpeg = "\xff\xd8\xff\xe0fake\xff\xd9";
    const pdf = makePdf(
      [
        `q 100 0 0 100 72 640 cm /Im0 Do Q\n${wrap(LOREM, 300)
          .map((l, i) => T(190, 730 - i * 14, l))
          .join("")}`,
      ],
      {
        resources,
        objects: {
          100: `<< /Type /XObject /Subtype /Image /Width 10 /Height 10 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n${jpeg}\nendstream`,
        },
      },
    );
    const { files, body, xml } = await convert(pdf);
    expect(Buffer.from(files.get("word/media/image1.jpeg") ?? []).toString("latin1")).toBe(jpeg);
    expect(body).toContain("<wp:anchor");
    expect(body).toContain("<wp:wrapSquare");
    expect(xml("[Content_Types].xml")).toContain('Extension="jpeg" ContentType="image/jpeg"');
  });

  it("keeps a scanned page as a picture and takes OCR text instead when given", async () => {
    const pdf = makePdf(["q 595 0 0 842 0 0 cm /Im0 Do Q\n", T(72, 760, "Typed page.")], {
      resources,
      objects: { 100: image() },
    });
    const scan = await convert(pdf);
    expect(scan.result.stats.scanned).toEqual([1]);
    expect(scan.result.stats.images).toBe(1);
    const ocr = new Map([[1, "Recognised first\nline.\n\nSecond para-\ngraph."]]);
    const read = await convert(pdf, { ocr });
    expect(read.result.stats).toMatchObject({ scanned: [1], recognized: [1], images: 0 });
    expect(read.texts).toEqual(["Recognised first line.", "Second paragraph.", "Typed page."]);
  });

  it("uses the invisible text layer of a scan and drops the page image under it", async () => {
    const pdf = makePdf(
      [
        "q 595 0 0 842 0 0 cm /Im0 Do Q\nBT 3 Tr /F1 11 Tf 1 0 0 1 72 760 Tm (Text of the scan) Tj ET\n",
      ],
      { resources, objects: { 100: image() } },
    );
    const { texts, result } = await convert(pdf);
    expect(texts).toEqual(["Text of the scan"]);
    expect(result.stats).toMatchObject({ scanned: [], images: 0 });
  });

  it("rasterises charts through the caller and leaves their labels out of the text", async () => {
    const curve = (y: number) =>
      `0.8 0 0 RG 1 w 100 ${y} m 150 ${y + 60} 200 ${y - 40} 260 ${y + 20} c S\n`;
    const pdf = makePdf([
      paragraph(LOREM, 72, 760, 451) +
        curve(600) +
        curve(590) +
        curve(580) +
        T(150, 600, "Growth", "F1", 8),
    ]);
    const boxes: unknown[] = [];
    const { texts, result, files } = await convert(pdf, {
      rasterize: async (_page, list) => {
        boxes.push(...list);
        return list.map(() => ({ bytes: Uint8Array.of(1, 2, 3), ext: "png" as const }));
      },
    });
    expect(boxes).toHaveLength(1);
    expect(result.stats.drawings).toBe(1);
    expect(texts.join(" ")).not.toContain("Growth");
    expect(result.stats.drawnWords).toBe(1);
    expect([...(files.get("word/media/image1.png") ?? [])]).toEqual([1, 2, 3]);
    // Without a rasteriser nothing is dropped: the label stays in the text.
    const plain = await convert(pdf);
    expect(plain.texts.join(" ")).toContain("Growth");
    expect(plain.result.stats.drawnWords).toBe(0);
  });

  it("counts pictures in formats it cannot decode", async () => {
    const pdf = makePdf([`${T(72, 760, "Text.")}q 100 0 0 100 72 600 cm /Im0 Do Q\n`], {
      resources,
      objects: { 100: image("/Filter /JBIG2Decode") },
    });
    expect((await convert(pdf)).result.stats.skippedImages).toBe(1);
  });

  it("encodes grey, opaque and transparent PNGs that inflate to the right pixels", async () => {
    const decode = (png: Uint8Array) => {
      const v = new DataView(png.buffer, png.byteOffset);
      const type = png[25];
      const len = v.getUint32(33);
      const raw = new Uint8Array(inflateSync(png.subarray(41, 41 + len)));
      const channels = { 0: 1, 2: 3, 6: 4 }[type as 0 | 2 | 6] ?? 0;
      const row = v.getUint32(16) * channels;
      const out: number[] = [];
      for (let y = 0; y < v.getUint32(20); y++)
        for (let x = 0; x < row; x++)
          out.push((raw[y * (row + 1) + 1 + x] + (y ? out[(y - 1) * row + x] : 0)) & 255);
      return { type, out };
    };
    const px = (...list: number[]) => ({ width: 1, height: 2, data: Uint8Array.from(list) });
    const grey = px(10, 10, 10, 255, 20, 20, 20, 255);
    expect(decode(await encodePng(grey, deflate))).toEqual({ type: 0, out: [10, 20] });
    expect(decode(await encodePng(grey))).toEqual({ type: 0, out: [10, 20] });
    const rgb = px(1, 2, 3, 255, 4, 5, 6, 255);
    expect(decode(await encodePng(rgb, deflate))).toEqual({ type: 2, out: [1, 2, 3, 4, 5, 6] });
    const rgba = px(1, 2, 3, 0, 4, 5, 6, 255);
    expect(decode(await encodePng(rgba, deflate)).type).toBe(6);
  });
});

describe("convertPdf — modes, errors, file format", () => {
  it("plain mode keeps paragraphs and lists and drops fonts, tables and pictures", async () => {
    const { body, xml, result, texts } = await convert(buildSamplePdf().bytes, { mode: "plain" });
    expect(result.ok).toBe(true);
    expect(body).not.toContain("<w:tbl>");
    expect(body).not.toContain("<w:drawing>");
    expect(texts).toContain("Paper, 500 sheets\t4\t$21.60");
    expect(body).toContain("<w:numPr>");
    expect(xml("word/styles.xml")).toContain('w:ascii="Calibri"');
  });

  it("converts the built-in sample as the page says it does", async () => {
    const { result, texts } = await convert(buildSamplePdf().bytes);
    expect(result.stats).toMatchObject({
      pages: 2,
      headings: 4,
      lists: 2,
      tables: 1,
      links: 1,
      header: true,
      footer: true,
      lostGlyphs: 0,
    });
    const text = texts.join("\n");
    expect(text).toContain("takes out a hyphen where a word was split");
    expect(text).toContain("The header and the page number of both pages become");
    expect(result.text).toContain("3. Download the .docx");
  });

  it("returns error codes instead of throwing", async () => {
    const code = async (pdf: Uint8Array, o: ConvertOptions = {}) =>
      (await convertPdf(pdf, inflate, o)).error;
    expect(await code(new Uint8Array(0))).toBe("empty");
    expect(await code(latin1("PK\x03\x04"))).toBe("not-pdf");
    expect(await code(latin1("%PDF-1.4\n"))).toBe("corrupt");
    expect(await code(latin1("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n"))).toBe(
      "no-pages",
    );
    expect(await code(makePdf([""]))).toBe("no-text");
    const throwing = makePdf([T(72, 760, "x")]);
    expect(
      await code(throwing, {
        onPage: () => {
          throw new Error("cancelled");
        },
      }),
    ).toBe("unreadable");
  });

  it("escapes text and keeps invalid XML characters out", async () => {
    const pdf = makePdf([T(72, 760, 'a < b & "c" > d')]);
    const { body, result } = await convert(pdf, { title: "T & <t>", creator: "me" });
    expect(body).toContain("a &lt; b &amp; &quot;c&quot; &gt; d");
    expect(result.text).toBe('a < b & "c" > d');
  });

  it("reads ToUnicode ranges written without spaces", async () => {
    const cmap =
      "begincodespacerange <0000><FFFF> endcodespacerange 1 beginbfrange\n<0004><000D><0041>\nendbfrange";
    const pdf = makePdf(["BT /U 12 Tf 1 0 0 1 72 760 Tm <000400050006> Tj ET"], {
      fonts: "/U 100 0 R",
      objects: {
        100: "<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H /ToUnicode 101 0 R >>",
        101: `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`,
      },
    });
    expect((await convert(pdf)).texts).toEqual(["ABC"]);
  });

  it("reads a simple font one byte at a time whatever its ToUnicode map looks like", async () => {
    // Found in a Bank of Russia report: the digits of its subset fonts disappeared.
    const cmap =
      "begincodespacerange <0000> <FFFF> endcodespacerange 4 beginbfchar\n<30> <0030>\n<32> <0032>\n<36> <0036>\n<0020> <0020>\nendbfchar";
    const pdf = makePdf(["BT /U 12 Tf 1 0 0 1 72 760 Tm (2026) Tj ET"], {
      fonts: "/U 100 0 R",
      objects: {
        100: "<< /Type /Font /Subtype /TrueType /BaseFont /ABCDEF+Digits /Encoding /WinAnsiEncoding /ToUnicode 101 0 R >>",
        101: `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`,
      },
    });
    const { texts, result } = await convert(pdf);
    expect(texts).toEqual(["2026"]);
    expect(result.stats.lostGlyphs).toBe(0);
    const plain = await extractPdfText(pdf, inflate);
    expect(plain.pages.join("").trim()).toBe("2026");
  });

  it("counts glyphs it has no character for", async () => {
    const pdf = makePdf(
      [`BT /U 12 Tf 1 0 0 1 72 700 Tm <00010002> Tj ET\n${T(72, 760, "Readable.")}`],
      {
        fonts: "/U 100 0 R",
        objects: { 100: "<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H >>" },
      },
    );
    const { result, texts } = await convert(pdf);
    expect(texts).toEqual(["Readable."]);
    expect(result.stats.lostGlyphs).toBe(2);
  });

  it("decodes Computer Modern fonts by their built-in encodings", async () => {
    expect(texEncoding("CMR10")?.get(0x0c)).toBe("fi");
    expect(texEncoding("CMSY10")?.get(0x66)).toBe("{");
    expect(texEncoding("CMSY10")?.get(0x02)).toBe("×");
    expect(texEncoding("CMSY10")?.get(0x21)).toBe("→");
    expect(texEncoding("CMMI10")?.get(0x0b)).toBe("α");
    expect(texEncoding("CMTT10")?.get(0x7b)).toBe("{");
    expect(texEncoding("Helvetica")).toBeNull();
    const pdf = makePdf(["BT /M 10 Tf 1 0 0 1 72 760 Tm (\\014nd) Tj ET"], {
      fonts: "/M 100 0 R",
      objects: {
        100: "<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+CMR10 /FirstChar 12 /Widths [556] /FontDescriptor 101 0 R >>",
        101: "<< /Type /FontDescriptor /FontName /ABCDEF+CMR10 /Flags 4 /MissingWidth 500 >>",
      },
    });
    expect((await convert(pdf)).texts).toEqual(["find"]);
  });

  it("keeps apart two forms that use one resource name for different fonts", async () => {
    const form = (n: number, font: number, text: string) =>
      `<< /Type /XObject /Subtype /Form /BBox [0 0 595 842] /Resources << /Font << /Fx ${font} 0 R >> >> /Length ${text.length} >>\nstream\n${text}\nendstream`;
    const pdf = makePdf(["/A Do /B Do"], {
      resources: "/XObject << /A 100 0 R /B 101 0 R >>",
      objects: {
        100: form(100, 3, "BT /Fx 11 Tf 1 0 0 1 72 760 Tm (plain) Tj ET"),
        101: form(101, 4, "BT /Fx 11 Tf 1 0 0 1 72 720 Tm (bold) Tj ET"),
      },
    });
    const { paras } = await convert(pdf);
    expect(paras[0]).not.toContain("<w:b/>");
    expect(paras[1]).toContain("<w:b/>");
  });

  it("gives the same text with and without compressors", async () => {
    const a = await convert(buildSamplePdf().bytes);
    const b = await convert(buildSamplePdf().bytes, { deflate, deflateRaw });
    expect(b.body).toBe(a.body);
    expect(b.result.docx.length).toBeLessThan(a.result.docx.length);
  });
});
