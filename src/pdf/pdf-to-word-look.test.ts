/**
 * How the .docx of `convertPdf` lays out in Word: the alignment of a line alone among its
 * neighbours, the space between paragraphs set at other line spacings, the margins of pages of
 * another size, the columns of a cover page, and the head of a contents list kept with it.
 * Fixtures are small PDFs drawn here with explicit coordinates; the .docx is unpacked and its XML
 * checked.
 */
import { inflateRawSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { standardTextWidth } from "./_pdf-lib.js";
import { type ConvertOptions, convertPdf } from "./pdf-to-word.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const esc = (s: string) => s.replace(/[\\()]/g, (m) => `\\${m}`);
const w = (s: string, size = 11, font = "Helvetica") => standardTextWidth(s, font, size);

/** One text run at (x, y), y up from the bottom of the page. */
const T = (x: number, y: number, s: string, font = "F1", size = 11) =>
  `BT 0 0 0 rg /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${esc(s)}) Tj ET\n`;

/** A path drawn with a thin black line. */
const stroke = (path: string) => `0 G 0.7 w ${path} S\n`;

/** A line stretched from `x` to `right` through word spacing, as justified text is set. */
const J = (x: number, y: number, s: string, right: number, size = 11) => {
  const gaps = s.split(" ").length - 1;
  const tw = gaps > 0 ? (right - x - w(s, size)) / gaps : 0;
  return `BT /F1 ${size} Tf ${tw.toFixed(4)} Tw 1 0 0 1 ${x} ${y} Tm (${esc(s)}) Tj ET\n`;
};

interface El {
  s: string;
  kids?: El[];
  /** Marked content ids on the first page. */
  m?: number[];
}

/** A tagged PDF of one page: `tree` are the children of the document element. */
function taggedPdf(pages: Array<{ content: string; box: [number, number] }>, tree: El[]) {
  const objects: Record<number, string> = {};
  let next = 500;
  const write = (el: El): number => {
    const n = next++;
    const kids = (el.kids ?? []).map((k) => `${write(k)} 0 R`);
    const marks = (el.m ?? []).map((id) => `<< /Type /MCR /Pg 10 0 R /MCID ${id} >>`);
    objects[n] =
      `<< /Type /StructElem /S /${el.s} /P 400 0 R /K [${[...kids, ...marks].join(" ")}] >>`;
    return n;
  };
  objects[400] = `<< /Type /StructTreeRoot /K [${tree.map((e) => `${write(e)} 0 R`).join(" ")}] >>`;
  return makePdf(pages, objects, "/StructTreeRoot 400 0 R /MarkInfo << /Marked true >>");
}

/** Pages of their own size each (595 × 842 by default). */
function makePdf(
  pages: Array<string | { content: string; box: [number, number] }>,
  extra: Record<number, string> = {},
  root = "",
): Uint8Array {
  const all = pages.map((p) =>
    typeof p === "string" ? { content: p, box: [595, 842] as [number, number] } : p,
  );
  const objects: Record<number, string> = {
    1: `<< /Type /Catalog /Pages 2 0 R ${root} >>`,
    2: `<< /Type /Pages /Kids [${all.map((_, i) => `${10 + 2 * i} 0 R`).join(" ")}] /Count ${all.length} /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`,
    3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    4: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    ...extra,
  };
  for (const [i, p] of all.entries()) {
    objects[10 + 2 * i] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.box.join(" ")}] /Contents ${11 + 2 * i} 0 R >>`;
    objects[11 + 2 * i] = `<< /Length ${p.content.length} >>\nstream\n${p.content}\nendstream`;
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
  return { result, xml, body, paras, texts: paras.map(text) };
}

/** Breaks words into lines no wider than `max`. */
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

const PROSE =
  "the agency shall publish the notice in the register and the committee shall review the rules that apply to every carrier and to every ticket agent that sells travel in the states and the territories within the period the secretary sets by rule after the hearing";
const OPENINGS = ["now", "and then", "but after that", "and in the very end", "moreover"];
/** Lines of prose that runs on, each page with its own opening and a little narrower. */
const proseLines = (count: number, page = 0, width = 360) =>
  wrap(
    `${OPENINGS[page % OPENINGS.length]} ${Array(8).fill(PROSE).join(" ")}`,
    width - 7 * page,
  ).slice(0, count);

/** A paragraph's property, in points (twips / 20); NaN when it has none. */
const pt = (p: string, re: RegExp) => Number(p.match(re)?.[1]) / 20;
const paraOf = (paras: string[], start: string) =>
  paras.find((p) => p.replace(/<[^>]+>/g, "").startsWith(start)) ?? "";

describe("convertPdf — a line alone among its neighbours", () => {
  it("sets a contents entry that nearly fills the measure flush with the others", async () => {
    // Justified text from 72 to `right`; entries at 112, one of them as long as to leave 40 on
    // both sides, as a centred line does.
    const long = "Sec. 203. Interagency coordination of ocean and coastal mapping activities.";
    const right = 112 + w(long, 10) + 40;
    const body = wrap(`Be it enacted ${PROSE} ${PROSE}`, right - 72)
      .slice(0, 6)
      .map((l, k) => J(72, 780 - 14 * k, l, right))
      .join("");
    const entries = [
      "Sec. 201. Interagency activities.",
      "Sec. 202. Federal Geographic Data Committee.",
      long,
      "Sec. 204. Data rights.",
      "Sec. 205. Annual progress report.",
    ];
    const title = "TITLE II-COORDINATION";
    const list =
      T((72 + right) / 2 - w(title, 10) / 2, 680, title, "F1", 10) +
      entries.map((e, k) => T(112, 660 - 12 * k, e, "F1", 10)).join("");
    const { paras } = await convert(makePdf([body + list]));
    const margin = 72;
    for (const e of entries) {
      const p = paraOf(paras, e);
      expect(p).not.toContain('<w:jc w:val="center"/>');
      expect(margin + pt(p, /<w:ind [^>]*w:left="(\d+)"/)).toBeCloseTo(112, 0);
    }
    // A title centred among them stays centred.
    expect(paraOf(paras, title)).toContain('<w:jc w:val="center"/>');
  });

  it("keeps centred a head over a centred title of its width", async () => {
    // "Article 64" over "AI Office": centred, starting and ending within a point of each other.
    const body = wrap(`${PROSE} ${PROSE}`, 451)
      .slice(0, 5)
      .map((l, k) => J(72, 600 - 14 * k, l, 523))
      .join("");
    const centre = (y: number, s: string) => T(297.5 - w(s, 10) / 2, y, s, "F1", 10);
    const page =
      centre(700, "SECTION 1") + centre(670, "Article 64") + centre(654, "AI Office") + body;
    const { paras } = await convert(makePdf([page]));
    for (const head of ["Article 64", "AI Office"])
      expect(paraOf(paras, head)).toContain('<w:jc w:val="center"/>');
  });

  it("sets ragged lines of pleading paper flush left, as the PDF starts them", async () => {
    // Labels every 24 points, a line of text beside every other one, all starting at 120.
    const pages = Array.from({ length: 3 }, (_, i) => {
      let page = "";
      const lines = proseLines(14, i);
      for (let n = 1; n <= 28; n++) {
        const y = 780 - 24 * (n - 1);
        page += T(60 - w(String(n)), y, String(n));
        if (n % 2 === 1 && lines[(n - 1) / 2]) page += T(120, y, lines[(n - 1) / 2]);
      }
      return page;
    });
    const { paras, body } = await convert(makePdf(pages), { lines: "keep" });
    const margin = pt(body, /<w:pgMar [^>]*w:left="(\d+)"/);
    const text = paras.filter((p) => /[a-z]{3}/.test(p.replace(/<[^>]+>/g, "")));
    expect(text.length).toBeGreaterThanOrEqual(30);
    for (const p of text) {
      expect(p).not.toContain('<w:jc w:val="center"/>');
      const left = pt(p, /<w:ind [^>]*w:left="(\d+)"/);
      expect(margin + (Number.isNaN(left) ? 0 : left)).toBeCloseTo(120, 0);
    }
  });
});

describe("convertPdf — space between paragraphs of other line spacings", () => {
  it("keeps the PDF's pitch between a heading set single and text set double", async () => {
    // Text of 14 points every 26 points; the section heads, 10 points bold, on the same pitch.
    let y = 780;
    let page = "";
    for (const [k, head] of [
      "SEC. 2. DEFINITIONS.",
      "SEC. 3. DELAYS AND CANCELLATIONS.",
    ].entries()) {
      page += T(72, y, head, "F2", 10);
      y -= 26;
      for (const [i, l] of wrap(`${OPENINGS[k]} ${PROSE}.`, 420, 14).slice(0, 4).entries()) {
        page += T(i === 0 ? 100 : 72, y, l, "F1", 14);
        y -= 26;
      }
    }
    const { paras } = await convert(makePdf([page]));
    const text = paras.filter((p) => p.includes('w:lineRule="auto"'));
    expect(text.length).toBe(2);
    const single = 14 * 1.15;
    const room = 26 - single;
    // Word sets the room of the spacing under each line: the text under a head needs the rest of
    // the pitch before it, the head under the text less than a line's worth.
    for (const p of text) {
      const before = pt(p, /w:before="(\d+)"/);
      expect(before).toBeGreaterThan(26 - single - 3);
      expect(before).toBeLessThan(26 - 10 + 1);
    }
    const second = paraOf(paras, "SEC. 3.");
    const before = pt(second, /w:before="(\d+)"/);
    expect(Number.isNaN(before) ? 0 : before).toBeLessThan(26 - 10 * 1.15 - room + 2);
  });
});

describe("convertPdf — pages of another size", () => {
  const LANDSCAPE: [number, number] = [1290, 858];
  const LETTER: [number, number] = [612, 792];

  it("gives the pages after a wide first page their own margins", async () => {
    const wide = wrap(`${PROSE} ${PROSE} ${PROSE} ${PROSE}`, 1040)
      .slice(0, 8)
      .map((l, k) => J(60, 760 - 16 * k, l, 1100))
      .join("");
    const portrait = (n: number) =>
      wrap(`${OPENINGS[n]} ${PROSE} ${PROSE} ${PROSE} ${PROSE} ${PROSE}`, 468)
        .slice(0, 30)
        .map((l, k) => J(72, 720 - 14 * k, l, 540))
        .join("");
    const { body } = await convert(
      makePdf([
        { content: wide, box: LANDSCAPE },
        { content: portrait(1), box: LETTER },
        { content: portrait(2), box: LETTER },
      ]),
    );
    const sects = [...body.matchAll(/<w:sectPr>.*?<\/w:sectPr>/g)].map((m) => m[0]);
    const narrow = sects.filter((s) => s.includes('<w:pgSz w:w="12240"'));
    expect(narrow.length).toBeGreaterThan(0);
    for (const s of narrow) {
      expect(pt(s, /<w:pgMar [^>]*w:right="(\d+)"/)).toBeCloseTo(72, 0);
      expect(pt(s, /<w:pgMar [^>]*w:left="(\d+)"/)).toBeCloseTo(72, 0);
    }
    const first = sects.find((s) => s.includes('<w:pgSz w:w="25800"')) ?? "";
    expect(pt(first, /<w:pgMar [^>]*w:right="(\d+)"/)).toBeCloseTo(1290 - 1100, 0);
  });

  it("gives a page of another size with too few lines to measure the margins of the text", async () => {
    // A landscape page with a caption alone, between pages of text from 72 to 540.
    const portrait = (n: number) =>
      wrap(`${OPENINGS[n]} ${PROSE} ${PROSE} ${PROSE} ${PROSE} ${PROSE}`, 468)
        .slice(0, 30)
        .map((l, k) => J(72, 720 - 14 * k, l, 540))
        .join("");
    const { body } = await convert(
      makePdf([
        { content: portrait(0), box: LETTER },
        { content: T(310, 300, "Figure 5. The analysis process."), box: [792, 612] },
        { content: portrait(1), box: LETTER },
      ]),
    );
    const sects = [...body.matchAll(/<w:sectPr>.*?<\/w:sectPr>/g)].map((m) => m[0]);
    const wide = sects.filter((s) => s.includes('<w:pgSz w:w="15840"'));
    expect(wide.length).toBeGreaterThan(0);
    for (const s of wide) {
      expect(pt(s, /<w:pgMar [^>]*w:left="(\d+)"/)).toBeCloseTo(72, 0);
      expect(pt(s, /<w:pgMar [^>]*w:right="(\d+)"/)).toBeCloseTo(72, 0);
    }
  });

  it("sets kept lines and Word's numbers where the PDF prints them after a cover of another size", async () => {
    const cover = wrap(`A BILL to ${PROSE}`, 400)
      .slice(0, 3)
      .map((l, k) => T(220, 500 - 16 * k, l))
      .join("");
    const numbered = [0, 1].map((i) =>
      proseLines(30, i)
        .map((l, k) => {
          const y = 780 - 18 * k;
          const label = String(k + 1);
          return T(120, y, l) + T(100 - w(label), y, label);
        })
        .join(""),
    );
    const { body, paras, result } = await convert(
      makePdf([{ content: cover, box: [842, 595] }, ...numbered]),
      { lines: "keep" },
    );
    expect(result.stats.lineNumbers?.kept).toBe(true);
    const sects = [...body.matchAll(/<w:sectPr>.*?<\/w:sectPr>/g)].map((m) => m[0]);
    const a4 = sects.filter((s) => s.includes('<w:pgSz w:w="11900"'));
    expect(a4.length).toBeGreaterThan(0);
    for (const s of a4) {
      const margin = pt(s, /<w:pgMar [^>]*w:left="(\d+)"/);
      const distance = pt(s, /<w:lnNumType [^>]*w:distance="(\d+)"/);
      // The numbers' right edge at 100.
      expect(margin - distance).toBeCloseTo(100, 0);
    }
    // The lines at 120, from the margin of their own section.
    const margin = pt(a4[0], /<w:pgMar [^>]*w:left="(\d+)"/);
    const kept = paras.filter((p) => p.includes(OPENINGS[1]));
    expect(kept.length).toBe(1);
    expect(margin + pt(kept[0], /<w:ind [^>]*w:left="(\d+)"/)).toBeCloseTo(120, 0);
  });
});

describe("convertPdf — the columns of a cover page", () => {
  const dots = (x0: number, x1: number, size: number) =>
    ".".repeat(Math.max(4, Math.floor((x1 - x0) / w(".", size))));
  /** Marked content around drawing operators. */
  const M = (id: number, ops: string) => `/Span << /MCID ${id} >> BDC\n${ops}EMC\n`;

  it("reads a head over one column and a box under the other in their columns", async () => {
    // Left column: the title and a paragraph, then a box under them; right column: a contents
    // list, its head above the columns' top. The tags read the left column, its box, the head
    // and the list.
    const titles = [
      "What's New for 2025",
      "Reminders",
      "Chapter 1. Rules for Everyone",
      "Rule 1 Adjusted Gross Income",
      "Rule 2 You Must Have a Valid Number",
      "Rule 3 If You Are Separated",
      "Rule 4 You Must Be a Citizen",
      "Chapter 2. Rules if You Have a Child",
      "Rule 8 Your Child Must Meet the Tests",
      "Rule 9 Your Child Cannot Be Used",
      "Chapter 3. Rules if You Do Not Have a Child",
      "Chapter 4. Figuring the EIC",
      "How To Get Tax Help",
      "Index",
    ];
    const list = titles
      .map((t, k) => {
        const y = 700 - 22 * k;
        const n = String(3 + 2 * k);
        const end = 320 + w(t, 9);
        return M(
          10 + k,
          T(320, y, t, "F1", 9) +
            T(end + 4, y, dots(end + 4, 552 - w(n, 9), 9), "F1", 9) +
            T(560 - w(n, 9), y, n, "F1", 9),
        );
      })
      .join("");
    const prose = [
      "The credit is for certain people",
      "who work and have earned income",
      "under the limits this year. It",
      "reduces the tax you owe and may",
      "also give you a refund. Read on",
      "to see whether you can claim it.",
    ];
    const left = M(
      0,
      T(50, 700, "Publication 596", "F2", 14) +
        T(50, 670, "Earned", "F2", 28) +
        T(50, 640, "Income Credit", "F2", 28) +
        T(50, 610, "(EIC)", "F2", 28) +
        T(50, 580, "For use in preparing", "F1", 12) +
        T(50, 560, "2025 Returns", "F2", 18) +
        prose.map((l, k) => T(50, 520 - 14 * k, l)).join(""),
    );
    const box =
      stroke("50 200 240 40 re") +
      M(
        1,
        T(56, 228, "Get forms and other information faster", "F2", 8) +
          T(56, 216, "IRS.gov (English) and IRS.gov/Spanish", "F1", 8),
      );
    const head = stroke("320 745 m 560 745 l") + M(2, T(320, 725, "Contents", "F2", 14));
    const tree: El[] = [
      { s: "P", m: [0] },
      { s: "P", m: [1] },
      { s: "H1", m: [2] },
      { s: "TOC", kids: titles.map((_, k) => ({ s: "TOCI", m: [10 + k] })) },
    ];
    const { body, texts } = await convert(
      taggedPdf([{ content: left + box + head + list, box: [612, 792] }], tree),
    );
    // One page in two columns: the left column with its box, the right with its head.
    expect(body.match(/<w:sectPr>/g)).toHaveLength(1);
    expect(body).toMatch(/<w:cols w:num="2"/);
    const at = (s: string) => texts.findIndex((t) => t.replace(/\n/g, "").startsWith(s));
    expect(at("Get forms")).toBeLessThan(at("Contents"));
    expect(at("Contents")).toBeLessThan(at("What's New"));
    // The head stands in its column, not at its place across the page.
    const p = body.slice(body.lastIndexOf("<w:p>", body.indexOf(">Contents<")));
    expect(p.slice(0, p.indexOf("</w:p>"))).not.toMatch(/<w:ind [^>]*w:left=/);
  });
});

describe("convertPdf — the head of a contents list", () => {
  const dots = (x0: number, x1: number) => ".".repeat(Math.max(4, Math.floor((x1 - x0) / w("."))));
  const list = (entries: Array<[string, string]>, top: number) =>
    entries
      .map(([title, page], k) => {
        const y = top - 18 * k;
        const end = 72 + w(title);
        return (
          T(72, y, title) + T(end + 4, y, dots(end + 4, 515 - w(page))) + T(523 - w(page), y, page)
        );
      })
      .join("");
  const ENTRIES: Array<[string, string]> = [
    ["Introduction", "1"],
    ["Background of the program", "4"],
    ["Findings", "9"],
    ["Recommendations", "15"],
  ];

  it("keeps the line over a list on the page with it", async () => {
    const page =
      wrap(`${PROSE} ${PROSE}`, 451)
        .map((l, k) => J(72, 780 - 14 * k, l, 523))
        .join("") +
      T(72, 660, "Contents") +
      list(ENTRIES, 630);
    const { paras } = await convert(makePdf([page]));
    expect(paras.filter((p) => p.includes("TOC")).length).toBeGreaterThanOrEqual(3);
    const head = paraOf(paras, "Contents");
    expect(head).not.toContain("w:pStyle");
    expect(head).toContain("<w:keepNext/>");
  });

  it("keeps the heads inside a list with the entries after them", async () => {
    const page =
      list(ENTRIES, 700) +
      T(72, 600, "Tables", "F2", 13) +
      list(
        [
          ["Table 1. Costs by year", "5"],
          ["Table 2. Staff by office", "8"],
          ["Table 3. Grants", "11"],
        ],
        578,
      );
    const { xml } = await convert(makePdf([page]));
    const style = xml("word/styles.xml").match(
      /<w:style [^>]*w:styleId="TOCHeading">.*?<\/w:style>/,
    );
    expect(style?.[0]).toContain("<w:keepNext/>");
  });
});
