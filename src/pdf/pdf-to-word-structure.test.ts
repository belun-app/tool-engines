/**
 * Structure that has to be inferred or read from tags and bookmarks: headings in body size,
 * footnotes, tables over page breaks, bar charts, recognised scans. Fixtures are small PDFs drawn
 * here with explicit coordinates; the .docx is unpacked and its XML checked. Every rule has a
 * counter-example next to it: a false heading, note or joined table is worse than a missed one.
 */
import { inflateRawSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { standardTextWidth } from "./_pdf-lib.js";
import { type OcrLine, scanPictures, xHeightOf } from "./_pdf-ocr.js";
import { headingKey } from "./_pdf-tags.js";
import { type ConvertOptions, convertPdf } from "./pdf-to-word.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));

/* ------------------------------------------------------------------ fixtures */

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const esc = (s: string) => s.replace(/[\\()]/g, (m) => `\\${m}`);
const w = (s: string, size = 11, font = "Helvetica") => standardTextWidth(s, font, size);

const T = (x: number, y: number, s: string, font = "F1", size = 11) =>
  `BT 0 g /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${esc(s)}) Tj ET\n`;

const rule = (x0: number, y0: number, x1: number, y1: number) =>
  `0 G 0.7 w ${x0} ${y0} m ${x1} ${y1} l S\n`;

function makePdf(contents: string[], objects: Record<number, string> = {}, root = ""): Uint8Array {
  const all: Record<number, string> = {
    1: `<< /Type /Catalog /Pages 2 0 R ${root} >>`,
    2: `<< /Type /Pages /Kids [${contents.map((_, i) => `${10 + 2 * i} 0 R`).join(" ")}] /Count ${contents.length} /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> >>`,
    3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    4: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>",
    6: "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>",
    ...objects,
  };
  for (const [i, c] of contents.entries()) {
    all[10 + 2 * i] ??=
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${11 + 2 * i} 0 R >>`;
    all[11 + 2 * i] = `<< /Length ${c.length} >>\nstream\n${c}\nendstream`;
  }
  let out = "%PDF-1.4\n";
  for (const [n, body] of Object.entries(all)) out += `${n} 0 obj\n${body}\nendobj\n`;
  return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

interface El {
  s: string;
  kids?: El[];
  /** [page, marked content id] */
  m?: Array<[number, number]>;
}

/** Marked content around drawing operators. */
const M = (id: number, ops: string) => `/Span << /MCID ${id} >> BDC\n${ops}EMC\n`;

/** A tagged PDF: `tree` are the children of the document element. */
function taggedPdf(contents: string[], tree: El[], roles = ""): Uint8Array {
  const objects: Record<number, string> = {};
  let next = 500;
  const write = (el: El): number => {
    const n = next++;
    const kids = (el.kids ?? []).map((k) => `${write(k)} 0 R`);
    const marks = (el.m ?? []).map(
      ([page, id]) => `<< /Type /MCR /Pg ${10 + 2 * page} 0 R /MCID ${id} >>`,
    );
    objects[n] =
      `<< /Type /StructElem /S /${el.s} /P 400 0 R /K [${[...kids, ...marks].join(" ")}] >>`;
    return n;
  };
  objects[400] = `<< /Type /StructTreeRoot /RoleMap << ${roles} >> /K [${tree.map((e) => `${write(e)} 0 R`).join(" ")}] >>`;
  return makePdf(contents, objects, "/StructTreeRoot 400 0 R /MarkInfo << /Marked true >>");
}

function unzip(zip: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const v = new DataView(zip.buffer, zip.byteOffset);
  let at = 0;
  while (v.getUint32(at, true) === 0x04034b50) {
    const method = v.getUint16(at + 8, true);
    const size = v.getUint32(at + 18, true);
    const start = at + 30 + v.getUint16(at + 26, true);
    const body = zip.slice(start, start + size);
    const name = new TextDecoder().decode(zip.subarray(at + 30, start));
    files.set(name, method === 8 ? new Uint8Array(inflateRawSync(body)) : body);
    at = start + size;
  }
  return files;
}

const plain = (xml: string) =>
  xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<w:footnoteReference [^>]*w:id="(\d+)"\/>/g, "[$1]")
    .replace(/<[^>]+>/g, "");

async function convert(pdf: Uint8Array, options: ConvertOptions = {}) {
  const result = await convertPdf(pdf, inflate, options);
  const files = result.ok ? unzip(result.docx) : new Map<string, Uint8Array>();
  const xml = (name: string) => new TextDecoder().decode(files.get(name) ?? new Uint8Array(0));
  const body = xml("word/document.xml");
  const paras = [...body.matchAll(/<w:p>(.*?)<\/w:p>/g)].map((m) => m[1]);
  const heads = paras
    .map((p) => [p.match(/<w:pStyle w:val="(Heading\d|Title)"/)?.[1] ?? "", plain(p)])
    .filter(([style]) => style !== "")
    .map(([style, text]) => `${style.replace("Heading", "H")} ${text}`);
  const notes = [
    ...xml("word/footnotes.xml").matchAll(/<w:footnote w:id="(\d+)">(.*?)<\/w:footnote>/g),
  ]
    .filter((m) => m[1] !== "0")
    .map((m) => plain(m[2]).trim());
  return { result, stats: result.stats, xml, body, texts: paras.map(plain), heads, notes };
}

function wrap(s: string, max: number, size = 11, font = "Helvetica"): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of s.split(" ")) {
    const next = cur ? `${cur} ${word}` : word;
    if (w(next, size, font) > max) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  return [...lines, cur];
}

const LOREM =
  "The committee reviews the quarterly figures and decides whether the new policy applies to existing customers or only to accounts that were opened after the first of January this year.";

/** Two lines of prose from y downwards. */
const prose = (y: number, s = LOREM, x = 72) =>
  wrap(s, 451)
    .map((l, i) => T(x, y - i * 14, l))
    .join("");

/* ------------------------------------------------------------------ headings */

describe("headings without tags or bookmarks", () => {
  const section = (y: number, head: string, font = "F2", size = 11) =>
    T(72, y, head, font, size) + prose(y - 20);

  it("takes bold lines of body size that stand alone above text", async () => {
    const pdf = makePdf([
      T(72, 780, "Annual report", "F2", 20) +
        section(740, "Purpose of the review") +
        section(650, "What was measured") +
        section(560, "Results for the year"),
    ]);
    const { heads, stats } = await convert(pdf);
    expect(heads).toEqual([
      "H1 Annual report",
      "H2 Purpose of the review",
      "H2 What was measured",
      "H2 Results for the year",
    ]);
    expect(stats.headings).toBe(4);
  });

  it("reads the level from the number, and the number stays in the text", async () => {
    const pdf = makePdf([
      section(780, "1. Introduction") +
        section(690, "1.1 Scope of the work") +
        section(600, "1.2 Terms in use") +
        section(510, "2. Method of the study"),
    ]);
    expect((await convert(pdf)).heads).toEqual([
      "H1 1. Introduction",
      "H2 1.1 Scope of the work",
      "H2 1.2 Terms in use",
      "H1 2. Method of the study",
    ]);
  });

  it("gives six levels of type size", async () => {
    const sizes = [26, 22, 19, 17, 15, 13];
    const pdf = makePdf([
      sizes.map((s, i) => section(800 - i * 92, `Heading number ${"abcdef"[i]}`, "F2", s)).join(""),
    ]);
    expect((await convert(pdf)).heads.map((h) => h.slice(0, 2))).toEqual([
      "H1",
      "H2",
      "H3",
      "H4",
      "H5",
      "H6",
    ]);
  });

  it.each([
    ["ends like a sentence", "Nothing was found this time."],
    ["introduces what follows", "The committee decided:"],
    ["is a caption", "Table 4. Results by region"],
    ["is a caption without a dot", "Figure 2 Results"],
    ["is an amount", "Total 12 450.00"],
    ["starts with a small letter", "and other matters of the day"],
    ["is an address", "www.example.org for members"],
    ["is a line of a table of contents", "2 Results of the year 14"],
  ])("leaves a bold line alone when it %s", async (_, text) => {
    const pdf = makePdf([
      section(780, "Purpose of the review") +
        section(690, "What was measured") +
        section(600, text) +
        prose(500),
    ]);
    expect((await convert(pdf)).heads).toEqual([
      "H1 Purpose of the review",
      "H1 What was measured",
    ]);
  });

  it("leaves labels that come back, bold text glued to prose and bold all over alone", async () => {
    const labels = makePdf([
      [0, 1, 2, 3, 4].map((i) => section(800 - i * 90, "Discussion")).join(""),
    ]);
    expect((await convert(labels)).heads).toEqual([]);
    const glued = makePdf([
      prose(780) +
        [0, 1]
          .map((i) => T(72, 752 - i * 42, "Important for members", "F2") + prose(738 - i * 42))
          .join(""),
    ]);
    expect((await convert(glued)).heads).toEqual([]);
    const all = makePdf([
      [0, 1, 2]
        .map((i) =>
          [...wrap(LOREM, 420, 11, "Helvetica-Bold"), "A short line"]
            .map((l, k) => T(72, 800 - i * 110 - k * 20, l, "F2"))
            .join(""),
        )
        .join(""),
    ]);
    expect((await convert(all)).heads).toEqual([]);
  });

  it("does not make a heading of the one bold line of a letter", async () => {
    const pdf = makePdf([
      T(72, 780, "Dear Ms Alder") +
        T(72, 750, "Repair of the clock", "F2") +
        prose(730) +
        prose(670),
    ]);
    expect((await convert(pdf)).heads).toEqual([]);
  });

  it("does not take a passage in large type, an address or a cover line for a heading", async () => {
    const notice =
      "Provided proper attribution is given, permission is granted to copy this paper for members only.";
    const pdf = makePdf([
      T(72, 700, "A long way home", "F2", 28) +
        T(72, 500, "Paul Example and others", "F1", 15) +
        T(72, 300, "https://example.org/report", "F1", 15),
      wrap(notice, 451, 14)
        .map((l, i) => T(72, 790 - i * 18, l, "F1", 14))
        .join("") + prose(720),
    ]);
    expect((await convert(pdf)).heads).toEqual(["H1 A long way home"]);
  });

  it("keeps a heading broken by hand in one paragraph", async () => {
    const pdf = makePdf([
      T(72, 780, "How To Figure", "F2", 16) + T(72, 761, "Estimated Tax", "F2", 16) + prose(730),
    ]);
    expect((await convert(pdf)).heads).toEqual(["H1 How To Figure Estimated Tax"]);
  });
});

describe("headings named like captions", () => {
  it("takes Figures and Table of Contents for headings, and Table 1 for a caption", async () => {
    const pdf = makePdf([
      T(72, 780, "Figures", "F2", 16) +
        prose(760) +
        T(72, 700, "Table of Contents", "F2", 16) +
        prose(680) +
        T(72, 620, "Table 1. Costs", "F2", 16) +
        prose(600),
    ]);
    const { heads } = await convert(pdf);
    expect(heads).toEqual(["H1 Figures", "H1 Table of Contents"]);
  });
});

describe("headings from tags", () => {
  const page =
    M(0, T(72, 780, "A report on clocks", "F2", 20)) +
    M(1, T(72, 740, "Of body size and weight")) +
    M(2, prose(720)) +
    M(3, T(72, 660, "Bold but a paragraph", "F2")) +
    M(4, prose(640)) +
    M(5, T(72, 580, "Where it stands", "F2")) +
    M(6, prose(560));
  const p = (s: string, ...ids: number[]): El => ({ s, m: ids.map((i) => [0, i]) });

  it("uses H1 to H6, also in body type, and believes a tagged paragraph", async () => {
    const pdf = taggedPdf(
      [page],
      [p("H1", 0), p("H4", 1), p("P", 2), p("P", 3), p("P", 4), p("H2", 5), p("P", 6)],
    );
    const { heads, xml } = await convert(pdf);
    expect(heads).toEqual([
      "H1 A report on clocks",
      "H4 Of body size and weight",
      "H2 Where it stands",
    ]);
    // The style looks as the heading does on the page.
    expect(xml("word/styles.xml")).toMatch(/w:styleId="Heading1".*?<w:sz w:val="40"\/>/);
  });

  it("follows the role map and style names, but not a caption mapped to a heading", async () => {
    const pdf = taggedPdf(
      [page],
      [p("Title", 0), p("Chapter", 1), p("P", 2), p("Caption#20Figure", 3), p("P", 4)].concat([
        p("Heading#203", 5),
        p("P", 6),
      ]),
      "/Chapter /H2 /Caption#20Figure /H4 /Heading#203 /P",
    );
    const { heads, xml } = await convert(pdf);
    expect(heads).toEqual([
      "Title A report on clocks",
      "H2 Of body size and weight",
      "H3 Where it stands",
    ]);
    expect(xml("word/styles.xml")).toContain('<w:style w:type="paragraph" w:styleId="Title">');
  });

  it("leaves a table title tagged as a heading, and takes a heading made by hand", async () => {
    // Word files: headings of the template are tagged; a table title in small type is tagged
    // H1 by its style; "Disclaimer" on the last page is bold and large but set by hand, so its
    // tag is P.
    const at = (s: string, page: number, id: number): El => ({ s, m: [[page, id]] });
    const pdf = taggedPdf(
      [
        M(0, T(72, 780, "First section", "F2", 13)) +
          M(1, prose(760)) +
          M(2, T(72, 710, "Table 1. Costs by year", "F2", 8)) +
          M(3, prose(690)),
        M(0, T(72, 780, "Second section", "F2", 13)) + M(1, prose(760)),
        M(0, T(72, 780, "Disclaimer", "F2", 16)) + M(1, prose(760)),
      ],
      [
        at("H2", 0, 0),
        at("P", 0, 1),
        at("H1", 0, 2),
        at("P", 0, 3),
        at("H2", 1, 0),
        at("P", 1, 1),
        at("P", 2, 0),
        at("P", 2, 1),
      ],
    );
    const { heads } = await convert(pdf);
    // Larger than the headings the tags name: one level above them.
    expect(heads).toEqual(["H2 First section", "H2 Second section", "H1 Disclaimer"]);
  });

  it("joins a tagged heading over two lines and parts it from the text below", async () => {
    const pdf = taggedPdf(
      [
        M(0, T(72, 780, "How to keep the") + T(72, 766, "clock running")) +
          M(1, prose(752)) +
          M(2, T(72, 690, "Second heading")) +
          M(3, prose(676)),
      ],
      [p("H2", 0), p("P", 1), p("H2", 2), p("P", 3)],
    );
    const { heads, texts } = await convert(pdf);
    expect(heads).toEqual(["H2 How to keep the clock running", "H2 Second heading"]);
    expect(texts[1]).toBe(LOREM);
  });

  it("ignores headings in a table of contents, in cells, and a tree that tags all as headings", async () => {
    const toc = taggedPdf(
      [page],
      [
        { s: "TOC", kids: [{ s: "TOCI", kids: [p("H1", 0)] }] },
        { s: "Table", kids: [{ s: "TR", kids: [{ s: "TD", kids: [p("H3", 1)] }] }] },
        p("P", 2),
        p("P", 3),
        p("P", 4),
        p("H2", 5),
        p("P", 6),
      ],
    );
    expect((await convert(toc)).heads).toContain("H2 Where it stands");
    expect((await convert(toc)).heads).not.toContain("H3 Of body size and weight");
    const all = taggedPdf(
      [page],
      [0, 1, 2, 3, 4, 5, 6].map((i) => p("H1", i)),
    );
    expect((await convert(all)).texts).toContain(LOREM);
    expect((await convert(all)).heads).not.toContain(`H1 ${LOREM}`);
  });

  it("survives a tag tree that loops", async () => {
    const pdf = makePdf(
      [page],
      { 400: "<< /K 401 0 R >>", 401: "<< /S /H1 /K [401 0 R 400 0 R 0] /Pg 10 0 R >>" },
      "/StructTreeRoot 400 0 R",
    );
    expect((await convert(pdf)).heads).toContain("H1 A report on clocks");
  });

  it("reads marked content inside a form and through a property list", async () => {
    const form = M(7, T(72, 780, "Heading in a form"));
    const content = `/Fm0 Do\n/Span /Pr0 BDC\n${T(72, 740, "Heading by name")}EMC\n${M(2, prose(720))}`;
    const objects = {
      10: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 11 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Fm0 300 0 R >> /Properties << /Pr0 << /MCID 1 >> >> >> >>",
      300: `<< /Type /XObject /Subtype /Form /BBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Length ${form.length} >>\nstream\n${form}\nendstream`,
      400: "<< /K [401 0 R 402 0 R 403 0 R] >>",
      401: "<< /S /H1 /Pg 10 0 R /K << /Type /MCR /Stm 300 0 R /MCID 7 >> >>",
      402: "<< /S /H2 /Pg 10 0 R /K 1 >>",
      403: "<< /S /P /Pg 10 0 R /K 2 >>",
    };
    const pdf = makePdf([content], objects, "/StructTreeRoot 400 0 R");
    expect((await convert(pdf)).heads).toEqual(["H1 Heading in a form", "H2 Heading by name"]);
  });
});

describe("headings from bookmarks", () => {
  const utf16 = (s: string) =>
    `<FEFF${[...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("")}>`;
  const outline = (items: Array<[string, number]>) => ({
    600: "<< /First 601 0 R >>",
    ...Object.fromEntries(
      items.map(([title, page], i) => [
        601 + i,
        `<< /Title ${utf16(title)} /Dest [${10 + 2 * page} 0 R /Fit] ${i + 1 < items.length ? `/Next ${602 + i} 0 R` : ""} >>`,
      ]),
    ),
  });
  const pages = [
    T(72, 780, "1 The early years", "F3") +
      prose(750) +
      T(72, 690, "Letters home", "F3") +
      prose(660),
    T(72, 780, "2 The war", "F3") + prose(750),
  ];

  it("finds the line with the words of the bookmark, with or without its number", async () => {
    const pdf = makePdf(
      pages,
      outline([
        ["The early years", 0],
        ["Letters home", 0],
        ["The war", 1],
      ]),
      "/Outlines 600 0 R",
    );
    expect((await convert(pdf)).heads).toEqual([
      "H1 1 The early years",
      "H1 Letters home",
      "H1 2 The war",
    ]);
  });

  it("looks on the page the bookmark leads to", async () => {
    const pdf = makePdf(
      [...pages, prose(780), T(72, 780, "Letters home", "F3") + prose(750)],
      outline([
        ["The early years", 0],
        ["The war", 1],
        ["Letters home", 3],
      ]),
      "/Outlines 600 0 R",
    );
    const { heads } = await convert(pdf);
    expect(heads).toHaveLength(3);
    expect(heads[2]).toBe("H1 Letters home");
  });

  it("gives large type above the bookmarks the title, and nothing to other lines", async () => {
    const pdf = makePdf(
      [
        T(72, 810, "A life", "F2", 26) + pages[0] + T(72, 560, "Printed in 1931", "F1", 14),
        pages[1],
      ],
      outline([
        ["The early years", 0],
        ["Letters home", 0],
        ["The war", 1],
      ]),
      "/Outlines 600 0 R",
    );
    expect((await convert(pdf)).heads).toEqual([
      "Title A life",
      "H1 1 The early years",
      "H1 Letters home",
      "H1 2 The war",
    ]);
  });

  it("compares words and not numbers", () => {
    expect(headingKey("3.2.1  Scaled Dot-Product")).toBe(headingKey("Scaled dot–product"));
    expect(headingKey("Глава 2. Права субъекта")).toBe(headingKey("Права субъекта"));
    expect(headingKey("A. Results")).toBe(headingKey("Results"));
    expect(headingKey("1984")).toBe("1984");
  });
});

/* ------------------------------------------------------------------ footnotes */

/** A raised mark after `before` drawn at (x, y). */
const mark = (x: number, y: number, before: string, s: string) =>
  T(x + w(before), y + 4, s, "F1", 6.5);

describe("footnotes", () => {
  const body = (y: number, head: string, s: string, tail: string) =>
    T(72, y, head) + mark(72, y, head, s) + T(72 + w(head) + w(s, 6.5) + 3, y, tail);
  const foot = (y: number, s: string, ...lines: string[]) =>
    T(72, y + 3, s, "F1", 5.5) +
    lines.map((l, i) => T(72 + (i === 0 ? 5 : 0), y - i * 11, l, "F1", 9)).join("");

  it("turns a mark and its note into a Word footnote", async () => {
    const pdf = makePdf([
      body(780, "The tower was finished late.", "1", "Nobody knows why it took") +
        T(72, 766, "so many years and so much money.") +
        rule(72, 110, 180, 110) +
        foot(98, "1", "Parish records, box 12, and the letters of the founder to", "his brother."),
    ]);
    const { texts, notes, body: xml, xml: part, stats, result } = await convert(pdf);
    expect(texts[0]).toBe("The tower was finished late.[1] Nobody knows why it took");
    expect(notes).toEqual([
      "Parish records, box 12, and the letters of the founder to his brother.",
    ]);
    expect(stats.footnotes).toBe(1);
    expect(stats.looseNotes).toEqual([]);
    expect(stats.missingPercent).toBe(0);
    expect(result.text).toContain("1 Parish records, box 12");
    expect(xml).toContain('<w:footnoteReference w:id="1"/>');
    expect(xml.match(/Parish records/g)).toBeNull();
    expect(part("word/_rels/document.xml.rels")).toContain('Target="footnotes.xml"');
    expect(part("[Content_Types].xml")).toContain("/word/footnotes.xml");
    expect(part("word/styles.xml")).toContain('w:styleId="FootnoteReference"');
    expect(part("word/settings.xml")).toContain('<w:footnote w:id="-1"/>');
  });

  /** A page of prose that ends in the middle of a sentence above a note, and its continuation. */
  const overleaf = (withMark: boolean) => {
    const rest =
      "Every reader of these pages will remember the winter when the bridge was closed and the ferry ran through the night for those who had to cross, although the owners asked for nothing in return and never spoke of it afterwards to anybody in the town.";
    const lines = wrap(rest, 451);
    const top = [0, 1, 2, 3, 4, 5, 6]
      .map((i) => prose(780 - i * 85, `Part ${i}. ${LOREM}`))
      .join("");
    const first = "Nothing else is known.";
    const pdf = makePdf([
      top +
        T(72, 188, first) +
        (withMark ? mark(72, 188, first, "7") : "") +
        lines
          .slice(0, 2)
          .map((l, i) => T(72, 160 - i * 14, l))
          .join("") +
        rule(72, 126, 180, 126) +
        foot(114, "7", "A body of five members."),
      lines
        .slice(2)
        .map((l, i) => T(72, 780 - i * 14, l))
        .join("") + prose(600),
    ]);
    return { pdf, rest };
  };

  it("does not let a note cut the paragraph that goes on overleaf", async () => {
    const { pdf, rest } = overleaf(true);
    const { texts, notes } = await convert(pdf);
    expect(notes).toEqual(["A body of five members."]);
    expect(texts).toContain(rest);
  });

  it("leaves a note without its mark in the text, says so, and still joins the paragraph", async () => {
    const { pdf, rest } = overleaf(false);
    const { texts, notes, stats } = await convert(pdf);
    expect(notes).toEqual([]);
    expect(stats.footnotes).toBe(0);
    expect(stats.looseNotes).toEqual([1]);
    expect(texts).toContain(rest);
    expect(texts.some((t) => t.includes("A body of five members."))).toBe(true);
  });

  it("does not take an exponent for a mark", async () => {
    const head = "The field is 10";
    const pdf = makePdf([
      T(72, 780, head) +
        mark(72, 780, head, "2") +
        T(72 + w(head) + 8, 780, "metres wide and m") +
        mark(72 + w(head) + 8, 780, "metres wide and m", "2") +
        prose(740) +
        rule(72, 110, 180, 110) +
        foot(98, "2", "Nothing above leads here."),
    ]);
    const { notes, stats } = await convert(pdf);
    expect(notes).toEqual([]);
    expect(stats.looseNotes).toEqual([1]);
  });

  it("does not take small numbered lines in mid-page or under a table for notes", async () => {
    const head = "The tower was finished late.";
    const mid = makePdf([
      T(72, 780, head) +
        mark(72, 780, head, "1") +
        foot(700, "1", "A small line in the middle of the page.") +
        prose(660),
    ]);
    expect((await convert(mid)).stats.footnotes).toBe(0);
  });

  it("keeps the printed marks: numbers that start again, and stars", async () => {
    const page = (marks: string[]) =>
      marks
        .map((m, i) => body(780 - i * 40, `Sentence number ${i} ends.`, m, "More text."))
        .join("") +
      rule(72, 120, 180, 120) +
      marks.map((m, i) => foot(108 - i * 14, m, `Note for ${m} here.`)).join("");
    const {
      body: xml,
      notes,
      xml: part,
    } = await convert(makePdf([page(["1", "2"]), page(["1"]), page(["*"])]));
    expect(notes).toEqual([
      "Note for 1 here.",
      "Note for 2 here.",
      "1 Note for 1 here.",
      "* Note for * here.",
    ]);
    const refs = [...xml.matchAll(/<w:footnoteReference ([^>]*)\/>(?:<w:t>([^<]*)<\/w:t>)?/g)];
    expect(refs.map((r) => r[2] ?? "auto")).toEqual(["auto", "auto", "1", "*"]);
    expect(part("word/settings.xml")).not.toContain("numStart");
  });

  it("starts at the number printed on the first converted page", async () => {
    const page = (n: string) =>
      body(780, "The tower was finished late.", n, "More text follows.") +
      rule(72, 110, 180, 110) +
      foot(98, n, `Note ${n}.`);
    const pdf = makePdf([page("1"), page("2"), page("3")]);
    const { xml, body: doc } = await convert(pdf, { pages: "2-3" });
    expect(xml("word/settings.xml")).toContain('<w:numStart w:val="2"/>');
    expect(doc).not.toContain("customMarkFollows");
  });

  it("goes on with a note that runs over to the next page, and keeps its links", async () => {
    const head = "The tower was finished late.";
    const pdf = makePdf(
      [
        T(72, 780, head) +
          mark(72, 780, head, "1") +
          prose(740) +
          rule(72, 110, 180, 110) +
          foot(98, "1", "The correct answer to a question of this kind depends on the"),
        prose(780) + rule(72, 110, 180, 110) + T(72, 98, "year in which it was asked.", "F1", 9),
      ],
      {
        10: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 11 0 R /Annots [<< /Subtype /Link /Rect [72 90 400 108] /A << /S /URI /URI (https://example.org/a) >> >> << /Subtype /Link /Rect [72 770 100 790] /A << /S /URI /URI (mailto:no email) >> >>] >>",
      },
    );
    const { notes, xml, stats } = await convert(pdf);
    expect(notes).toEqual([
      "The correct answer to a question of this kind depends on the year in which it was asked.",
    ]);
    expect(xml("word/_rels/footnotes.xml.rels")).toContain("https://example.org/a");
    // A mail link without an address makes Word refuse the file.
    expect(xml("word/_rels/document.xml.rels")).not.toContain("mailto:");
    expect(stats.links).toBe(1);
  });

  it("ends columns by force where a note takes part in balancing them", async () => {
    // LibreOffice lays out such a page without end when the second column starts by itself.
    const column = (x: number, words: string) =>
      wrap(`${words} ${LOREM} ${LOREM} ${LOREM} ${LOREM} ${LOREM} ${LOREM}`, 205)
        .map((l, i) => T(x, 780 - i * 14, l))
        .join("");
    const page = (n: number) =>
      column(72, "Leftmost") +
      mark(72, 780, "Leftmost", `${n}`) +
      column(318, "Rightmost") +
      rule(72, 110, 180, 110) +
      foot(98, `${n}`, "A note in the first column.");
    const one = await convert(makePdf([page(1)]));
    expect(one.stats).toMatchObject({ footnotes: 1, columns: 1 });
    expect(one.body.match(/<w:br w:type="column"\/>/g)).toHaveLength(1);
    const none = await convert(makePdf([column(72, "Left") + column(318, "Right")]));
    expect(none.stats.columns).toBe(1);
    expect(none.body).not.toContain('<w:br w:type="column"/>');
  });

  it("reads several notes of one tagged element, also in the size of the text", async () => {
    const pdf = taggedPdf(
      [
        M(
          0,
          body(780, "First sentence ends.", "1", "Second sentence") +
            T(72, 760, "ends here.") +
            mark(72, 760, "ends here.", "2"),
        ) +
          M(1, T(72, 103, "1", "F1", 6.5) + T(80, 100, "The first note of the page.")) +
          M(2, T(72, 89, "2", "F1", 6.5) + T(80, 86, "The second note of the page.")),
      ],
      [
        { s: "P", m: [[0, 0]] },
        {
          s: "Note",
          m: [
            [0, 1],
            [0, 2],
          ],
        },
      ],
    );
    expect((await convert(pdf)).notes).toEqual([
      "The first note of the page.",
      "The second note of the page.",
    ]);
  });

  it("leaves a line far above the note in the text when the tags put it into the note", async () => {
    // Word exports have been seen to tag a figure's subtitle as part of the next note.
    const pdf = taggedPdf(
      [
        M(0, body(780, "The figure shows the states.", "1", "More text follows")) +
          M(1, T(72, 740, "Limits by state")) +
          M(2, T(72, 103, "1", "F1", 6.5) + T(80, 100, "The note of the page.")),
      ],
      [
        { s: "P", m: [[0, 0]] },
        {
          s: "Note",
          m: [
            [0, 1],
            [0, 2],
          ],
        },
      ],
    );
    const { notes, texts, body: xml } = await convert(pdf);
    expect(notes).toEqual(["The note of the page."]);
    expect(texts).toContain("Limits by state");
    expect(xml).toContain('<w:footnoteReference w:id="1"/>');
  });
});

/* ------------------------------------------------------------------ tables over pages */

describe("tables over a page break", () => {
  const X = [72, 220, 360, 523];
  /** A ruled table from y down, rows 20 points high. */
  const grid = (y: number, rows: string[][], xs = X, head = false) => {
    let s = "";
    for (let r = 0; r <= rows.length; r++)
      s += rule(xs[0], y - r * 20, xs[xs.length - 1], y - r * 20);
    for (const x of xs) s += rule(x, y, x, y - rows.length * 20);
    for (const [r, row] of rows.entries())
      for (const [c, cell] of row.entries())
        s += T(xs[c] + 5, y - r * 20 - 14, cell, head && r === 0 ? "F2" : "F1");
    return s;
  };
  const HEAD = ["Item", "Quantity", "Price"];
  const items = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => [
      `Item ${from + i}`,
      `${from + i * 3}`,
      `${from * 7 + i}.00`,
    ]);
  const tables = (xml: string) =>
    [...xml.matchAll(/<w:tbl>(.*?)<\/w:tbl>/g)].map((m) => (m[1].match(/<w:tr>/g) ?? []).length);

  it("is one table, and the head printed again is left out and marked as the head", async () => {
    const pdf = makePdf([
      prose(800) + grid(720, [HEAD, ...items(1, 32)], X, true),
      grid(800, [HEAD, ...items(33, 36)], X, true),
      grid(800, [HEAD, ...items(69, 4)], X, true) + prose(600),
    ]);
    const { body, stats, texts } = await convert(pdf);
    expect(tables(body)).toEqual([73]);
    expect(stats.tables).toBe(1);
    expect(stats.missingPercent).toBe(0);
    expect(texts.filter((t) => t === "Quantity")).toHaveLength(1);
    expect(body.match(/<w:tblHeader\/>/g)).toHaveLength(1);
    expect(body).not.toContain("<w:pageBreakBefore/>");
    expect(texts[texts.length - 1]).toBe(LOREM);
  });

  it("joins the same grid without a head when the page is full", async () => {
    const pdf = makePdf([
      prose(800) + grid(720, [HEAD, ...items(1, 33)], X, true),
      grid(800, items(34, 10)) + prose(500),
    ]);
    expect(tables((await convert(pdf)).body)).toEqual([44]);
  });

  it.each([
    ["other columns", grid(800, items(34, 10), [72, 240, 360, 523])],
    ["a head of its own", grid(800, [["Name", "Town", "Year"], ...items(34, 9)], X, true)],
    ["a caption in between", T(72, 800, "Table 2 of the report") + grid(780, items(34, 10))],
  ])("does not join tables with %s", async (_, second) => {
    const pdf = makePdf([
      prose(800) + grid(720, [HEAD, ...items(1, 33)], X, true),
      second + prose(500),
    ]);
    expect(tables((await convert(pdf)).body)).toHaveLength(2);
  });

  it("does not join when there was room for the next row, or text after the table", async () => {
    const room = makePdf([
      prose(800) + grid(720, [HEAD, ...items(1, 10)], X, true),
      grid(800, items(34, 10)) + prose(120),
    ]);
    expect(tables((await convert(room)).body)).toHaveLength(2);
    const after = makePdf([
      prose(800) + grid(720, [HEAD, ...items(1, 28)], X, true) + prose(100),
      grid(800, [HEAD, ...items(34, 10)], X, true) + prose(500),
    ]);
    expect(tables((await convert(after)).body)).toHaveLength(2);
  });

  it("keeps the tables apart when every PDF page gets a page of its own", async () => {
    const pdf = makePdf([
      prose(800) + grid(720, [HEAD, ...items(1, 33)], X, true),
      grid(800, [HEAD, ...items(34, 10)], X, true),
    ]);
    expect(tables((await convert(pdf, { pageBreaks: "all" })).body)).toHaveLength(2);
  });

  it("joins columns of aligned text only when every column starts at the same point", async () => {
    const rows = (y: number, from: number, n: number, xs: number[]) =>
      items(from, n)
        .map((r, i) => r.map((c, k) => T(xs[k], y - i * 16, c)).join(""))
        .join("");
    const A = [72, 220, 400];
    const pdf = (xs: number[]) =>
      makePdf([prose(800) + rows(740, 1, 44, A), rows(800, 45, 20, xs) + prose(300)]);
    expect(tables((await convert(pdf(A))).body)).toEqual([64]);
    expect(tables((await convert(pdf([72, 235, 400]))).body)).toEqual([44, 20]);
  });

  it("follows the table elements of a tagged PDF, and puts a cut row together again", async () => {
    const cell = (id: number, page = 0): El => ({ s: "TD", m: [[page, id]] });
    const row = (...ids: number[]): El => ({ s: "TR", kids: ids.map((i) => cell(i)) });
    const draw = (one: boolean) => {
      const first =
        prose(800) +
        grid(
          120,
          [
            ["", ""],
            ["", ""],
          ],
          [72, 220, 523],
        ) +
        M(0, T(77, 106, "Alpha")) +
        M(1, T(225, 106, "First row of two")) +
        M(2, T(77, 86, "Beta")) +
        M(3, T(225, 86, "The second row goes on over"));
      const second =
        grid(
          800,
          [
            ["", ""],
            ["", ""],
          ],
          [72, 220, 523],
        ) +
        M(4, T(225, 786, "the page and ends here.")) +
        M(5, T(77, 766, "Gamma")) +
        M(6, T(225, 766, "Third row")) +
        prose(600);
      const end = (id: number): [number, number] => [1, id];
      const cut: El = {
        s: "TR",
        kids: [cell(2), { s: "TD", m: [[0, 3], end(4)] }],
      };
      const last: El = {
        s: "TR",
        kids: [
          { s: "TD", m: [end(5)] },
          { s: "TD", m: [end(6)] },
        ],
      };
      const tree: El[] = one
        ? [{ s: "Table", kids: [row(0, 1), cut, last] }]
        : [
            { s: "Table", kids: [row(0, 1), row(2, 3)] },
            { s: "Table", kids: [{ s: "TR", kids: [{ s: "TD", m: [end(4)] }] }, last] },
          ];
      return taggedPdf([first, second], tree);
    };
    const joined = await convert(draw(true));
    expect(tables(joined.body)).toEqual([3]);
    expect(joined.texts).toContain("The second row goes on over the page and ends here.");
    expect(tables((await convert(draw(false))).body)).toEqual([2, 2]);
  });
});

/* ------------------------------------------------------------------ pictures and scans */

describe("bar charts", () => {
  const rasterize = async (_: unknown, boxes: unknown[]) =>
    boxes.map(() => ({ bytes: new Uint8Array([1, 2, 3]), ext: "png" as const }));
  const bar = (x: number, h: number) => `0.2 0.4 0.6 rg ${x} 400 28 ${h} re f\n`;

  it("makes one drawing of bars on a common line, with the labels", async () => {
    const pdf = makePdf([
      prose(780) +
        [60, 80, 40, 90].map((h, i) => bar(120 + i * 48, h)).join("") +
        rule(110, 400, 310, 400) +
        ["Mon", "Tue", "Wed", "Thu"].map((s, i) => T(124 + i * 48, 388, s, "F1", 8)).join("") +
        prose(300),
    ]);
    const { stats, texts } = await convert(pdf, { rasterize });
    expect(stats.drawings).toBe(1);
    expect(stats.drawnWords).toBe(4);
    expect(texts).not.toContain("Mon");
  });

  it("leaves shaded rows with text on them alone", async () => {
    const pdf = makePdf([
      prose(780) +
        [0, 1, 2, 3]
          .map(
            (i) =>
              `0.9 0.9 0.8 rg 72 ${400 - i * 40} ${300 + i * 20} 20 re f\n${T(80, 406 - i * 40, `Row ${i} of the list`)}`,
          )
          .join(""),
    ]);
    expect((await convert(pdf, { rasterize })).stats.drawings).toBe(0);
  });
});

describe("recognised scans", () => {
  const SCAN = makePdf(["q 595 0 0 842 0 0 cm /Im0 Do Q"], {
    2: "<< /Type /Pages /Kids [10 0 R] /Count 1 /Resources << /XObject << /Im0 7 0 R >> >> >>",
    7: "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\nA\nendstream",
  });
  /** A recognised line; `turn` is the rise per point of width. */
  const line = (x: number, y: number, s: string, size = 12, turn = 0): OcrLine => {
    const words = [];
    let at = x;
    for (const text of s.split(" ")) {
      const width = w(text, size);
      const base = y + turn * at;
      words.push({ text, x0: at, x1: at + width, y0: base - 0.7 * size, y1: base + 0.2 * size });
      at += width + w(" ", size) * (text.length === 1 && !/[a-z]/i.test(text) ? 4 : 1);
    }
    const x1 = words[words.length - 1].x1;
    return {
      words,
      baseline: { x0: x, x1, y0: y + turn * x, y1: y + turn * x1 },
      xHeight: 0.49 * size,
    };
  };
  const para = (y: number, turn = 0) =>
    wrap(LOREM, 430, 12).map((l, i) => line(72 - turn * (y + i * 16), y + i * 16, l, 12, turn));
  const read = (lines: OcrLine[], pictures: [] = []) =>
    convert(SCAN, { ocr: new Map([[1, { lines, pictures }]]) });

  it("finds headings by size, joins lines and reads lists", async () => {
    const { heads, texts, stats, body } = await read([
      line(72, 80, "Minutes of the meeting", 22),
      ...para(120),
      line(72, 190, "The cost", 16),
      ...para(214),
      line(90, 280, "1. The bell is turned before Easter."),
      line(90, 298, "2. The strip is kept in the safe."),
    ]);
    expect(heads).toEqual(["H1 Minutes of the meeting", "H2 The cost"]);
    expect(texts[1]).toBe(LOREM);
    expect(stats.recognized).toEqual([1]);
    expect(stats.lists).toBe(1);
    expect(body.match(/<w:numPr>/g)).toHaveLength(2);
  });

  it("evens out lines measured a little larger or smaller than the text", async () => {
    const lines = para(120);
    for (const [i, l] of lines.entries()) l.xHeight *= 1 + (i % 2 ? 0.05 : -0.05);
    const { heads, texts } = await read(lines);
    expect(heads).toEqual([]);
    expect(texts[0]).toBe(LOREM);
  });

  it("reads bullets that recognition takes for other signs, and leaves real words alone", async () => {
    const { texts, stats } = await read(
      [
        ...para(100),
        line(90, 180, "e Keep the book dry."),
        line(90, 196, "e Write every day."),
      ].map((l) => {
        if (l.words[0].text !== "e") return l;
        const words = l.words.map((o, i) => (i === 0 ? o : { ...o, x0: o.x0 + 8, x1: o.x1 + 8 }));
        return { ...l, words };
      }),
    );
    expect(stats.lists).toBe(1);
    expect(texts).toContain("Keep the book dry.");
    const plainText = await read([
      line(72, 100, "e vero che tutto va bene"),
      line(72, 116, "e sempre cosi"),
    ]);
    expect(plainText.stats.lists).toBe(0);
  });

  it("keeps sideways text and stray signs out of the headings", async () => {
    const stamp = line(20, 400, "Archive copy", 12);
    stamp.words = [{ ...stamp.words[0], x0: 20, x1: 44, y0: 200, y1: 420 }];
    stamp.xHeight = 24;
    const { heads } = await read([
      stamp,
      line(72, 80, "A day at the mill", 20),
      ...para(120),
      line(72, 200, "~~ == E --", 20),
      ...para(230),
    ]);
    expect(heads).toEqual(["H1 A day at the mill"]);
  });

  it("straightens a page that was scanned at an angle", async () => {
    const { texts } = await read([...para(200, 0.03), ...para(300, 0.03)]);
    expect(texts.filter((t) => t === LOREM)).toHaveLength(2);
  });

  it("keeps the pictures of the scan and drops them without pictures", async () => {
    const pictures = [
      { x0: 100, y0: 300, x1: 300, y1: 420, bytes: new Uint8Array([1]), ext: "jpeg" as const },
    ];
    const lines = [...para(120), line(150, 350, "Mon Tue"), ...para(500)];
    const ocr = new Map([[1, { lines, pictures }]]);
    const { body, stats, texts } = await convert(SCAN, { ocr });
    // A label on the picture is in the picture.
    expect(texts.join(" ")).not.toContain("Mon");
    expect(stats.drawnWords).toBe(2);
    expect(body.match(/<w:drawing>/g)).toHaveLength(1);
    expect(body.indexOf("<w:drawing>")).toBeGreaterThan(body.indexOf("committee"));
    expect(stats.images).toBe(1);
    expect((await convert(SCAN, { ocr, images: false })).body).not.toContain("<w:drawing>");
  });

  it("still takes plain recognised text", async () => {
    const { texts } = await convert(SCAN, { ocr: new Map([[1, "First line\n\nSecond part"]]) });
    expect(texts).toEqual(["First line", "Second part"]);
  });
});

describe("xHeightOf", () => {
  const letters = (s: string, small: number, tall: number) =>
    [...s].map((text) => ({
      text,
      y0: 100 - (/[a-zа-яё]/.test(text) && !/[bdfhklбй]/.test(text) ? small : tall),
      y1: 100,
    }));

  it("measures small letters, or capitals when there are no small ones", () => {
    expect(xHeightOf(letters("The crack", 25, 36))).toBe(25);
    expect(xHeightOf(letters("Порядок", 21, 30))).toBe(21);
    expect(xHeightOf(letters("ИТОГО", 21, 30))).toBeCloseTo(21, 0);
    expect(xHeightOf([{ text: "a", y0: 5, y1: 5 }])).toBe(0);
    expect(xHeightOf([])).toBe(0);
  });
});

describe("scanPictures", () => {
  const W = 640;
  const H = 900;
  const sheet = () => {
    const data = new Uint8ClampedArray(W * H * 4).fill(245);
    const box = (x0: number, y0: number, x1: number, y1: number, v = 60) => {
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++)
          data.fill(v + ((x * 7 + y * 3) % 60), (y * W + x) * 4, (y * W + x) * 4 + 3);
    };
    return { image: { width: W, height: H, data }, box };
  };
  const word = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });

  it("finds a photo and leaves out text, rules and the edge of the sheet", () => {
    const { image, box } = sheet();
    box(120, 300, 400, 500);
    box(80, 100, 500, 116); // a line of text
    box(80, 700, 560, 702); // a rule
    box(0, 0, 6, H, 20); // the shadow of the spine
    const found = scanPictures(image, [word(80, 100, 500, 116)]);
    expect(found).toHaveLength(1);
    expect(Math.abs(found[0].x0 - 120) + Math.abs(found[0].y1 - 500)).toBeLessThan(12);
  });

  it("takes the bars of a chart for one picture", () => {
    const { image, box } = sheet();
    for (const [i, h] of [60, 90, 40, 75, 55].entries())
      box(100 + i * 46, 400 - h, 128 + i * 46, 400);
    box(95, 400, 330, 402);
    const found = scanPictures(image, [word(102, 380, 126, 390)]);
    expect(found).toHaveLength(1);
    expect(found[0].x1 - found[0].x0).toBeGreaterThan(205);
  });

  it("does not take a table or a framed text for a picture", () => {
    const { image, box } = sheet();
    const words = [];
    for (let r = 0; r <= 6; r++) box(80, 200 + r * 40, 560, 202 + r * 40);
    for (let c = 0; c <= 4; c++) box(80 + c * 120, 200, 82 + c * 120, 442);
    for (let r = 0; r < 6; r++)
      for (let c = 0; c < 4; c++) {
        box(92 + c * 120, 212 + r * 40, 180 + c * 120, 228 + r * 40);
        words.push(word(92 + c * 120, 212 + r * 40, 180 + c * 120, 228 + r * 40));
      }
    expect(scanPictures(image, words)).toEqual([]);
  });

  it("gives nothing for an empty or a tiny page", () => {
    expect(scanPictures(sheet().image, [])).toEqual([]);
    expect(scanPictures({ width: 8, height: 8, data: new Uint8Array(256) }, [])).toEqual([]);
  });
});
