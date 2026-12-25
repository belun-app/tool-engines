/**
 * Lines and paragraphs of a region (_pdf-lines.ts): the measures of a region, and the
 * paragraphs the measured rules make of small generated PDFs.
 */
import { inflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { blockText } from "./_pdf-blocks.js";
import { convertPdf } from "./_pdf-convert.js";
import { standardTextWidth } from "./_pdf-lib.js";
import {
  type LineGeometry,
  measureFor,
  measureRegion,
  measureSizes,
  regionLines,
  segments,
} from "./_pdf-lines.js";
import type { Region, Segmentation } from "./_pdf-model.js";
import type { PageContent, Row, Word } from "./_pdf-page.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));

/* ------------------------------------------------------------------ region lines */

describe("regionLines", () => {
  const word = (text: string, x0: number, x1: number, y: number, size: number) =>
    ({ text, x0, x1, y, size }) as unknown as Word;
  const row = (words: Word[]): Row => ({ y: words[0].y, size: words[0].size, words });
  /** The lines of a page of one region holding every word of `rows`. */
  const linesOf = (rows: Row[]) => {
    const region = { id: 0, words: rows.flatMap((r) => r.words) } as unknown as Region;
    const seg = { regions: [region], bands: [] } as unknown as Segmentation;
    const got = regionLines({ rows } as unknown as PageContent, seg).lines.get(0) ?? [];
    return got.map((l) => l.words.map((w) => w.text).join(" "));
  };

  it("joins the parts of one line that page-wide rows split", () => {
    // fr-2026-20435 p2: 6 pt indices 1 pt below their 9 pt line, cut off as a row of their own.
    const rows = [
      row([
        word("F", 45, 50.5, 679.8, 9),
        word("as", 78, 87, 679.8, 9),
        word("F", 145, 150.6, 679.8, 9),
      ]),
      row([word("40%SPR", 50.5, 75.8, 680.84, 6), word("MSY", 150.6, 165.8, 680.84, 6)]),
      row([word("appropriate.", 45, 90, 690.8, 9)]),
    ];
    expect(linesOf(rows)).toEqual(["F 40%SPR as F MSY", "appropriate."]);
  });

  it("keeps stacked text apart: an index under an exponent is not beside it", () => {
    const rows = [row([word("x2", 100, 106, 100, 10)]), row([word("i", 100.5, 103, 101.5, 7)])];
    expect(linesOf(rows)).toEqual(["x2", "i"]);
  });

  it("joins again when a joined line comes within reach of another", () => {
    // "c" is too far below "a" to join it; "b" joins "a", and the line they make reaches "c".
    const rows = [
      row([word("a", 10, 20, 100, 30)]),
      row([word("c", 50, 60, 107, 30)]),
      row([word("b", 30, 40, 103.5, 30)]),
    ];
    expect(linesOf(rows)).toEqual(["a b c"]);
  });

  it("puts the words and pieces of a right-to-left line from the right", () => {
    // Hebrew drawn left to right: each word's letters turned round, 5 pt each.
    let id = 0;
    const hebrew = (text: string, x0: number) => {
      const glyphs = [...text].reverse().map((c, k) => ({
        id: id++,
        c,
        x: x0 + 5 * k,
        y: 100,
        w: 5,
        style: { size: 10 },
      }));
      return { text, x0, x1: x0 + 5 * glyphs.length, y: 100, size: 10, glyphs } as unknown as Word;
    };
    // Two signatures, the first on the right: "בנימין נתניהו" and "אלי כהן".
    const words = [
      hebrew("כהן", 100),
      hebrew("אלי", 118),
      hebrew("נתניהו", 300),
      hebrew("בנימין", 333),
    ];
    const region = { id: 0, words } as unknown as Region;
    const seg = { regions: [region], bands: [] } as unknown as Segmentation;
    const [line] =
      regionLines({ rows: [row(words)] } as unknown as PageContent, seg).lines.get(0) ?? [];
    expect(line.words.map((w) => w.text).join(" ")).toBe("בנימין נתניהו אלי כהן");
    expect(line.pieces.map((p) => p.words.map((w) => w.text).join(" "))).toEqual([
      "בנימין נתניהו",
      "אלי כהן",
    ]);
  });

  it("cuts a right-to-left line where its words are drawn, not where its reading jumps", () => {
    // irs-arabic-p1ar p2, words in reading order: the numbers read left to right inside the
    // line, and "(Office" holds its bracket drawn right of "Appeals).".
    const pieces = (words: Word[]) =>
      segments(row(words), words).map((p) => p.words.map((w) => w.text).join(" "));
    expect(
      pieces([
        word("الضرائب:", 155.38, 176.21, 332.96, 8.5),
        word("1\u200E-800-829-1040", 65.69, 107.66, 332.96, 8.5),
        word("(1-800-829-4059", 109.4, 153.66, 332.96, 8.5),
        word("لهاتف", 47.77, 62.18, 332.96, 8.5),
      ]),
    ).toEqual(["الضرائب: 1\u200E-800-829-1040 (1-800-829-4059 لهاتف"]);
    expect(
      pieces([
        word("الطعون", 376.47, 395.67, 504.21, 8.5),
        word("(Office", 320.85, 374.52, 504.21, 8.5),
        word("of", 340.59, 346.49, 504.21, 8.5),
        word("Appeals).", 316.64, 372, 504.21, 8.5),
        word("ثم", 200, 210, 504.21, 8.5),
      ]),
    ).toEqual(["الطعون (Office of Appeals).", "ثم"]);
  });

  it("parts display type from small type beside it, but not in recognised text", () => {
    // A 20 pt word beside a 10 pt one, 3 pt lower and a word gap of 25 pt between: display type
    // in a typeset page; on an OCR layer the sizes are guesses, and the two are one line.
    const rows = [row([word("TITLE", 10, 80, 100, 20)]), row([word("small", 105, 130, 103, 10)])];
    const lines = (page: Partial<PageContent>) => {
      const region = { id: 0, words: rows.flatMap((r) => r.words) } as unknown as Region;
      const seg = { regions: [region], bands: [] } as unknown as Segmentation;
      const got = regionLines({ rows, ...page } as PageContent, seg).lines.get(0) ?? [];
      return got.map((l) => l.words.map((w) => w.text).join(" "));
    };
    expect(lines({ ocrLayer: false })).toEqual(["TITLE", "small"]);
    expect(lines({ ocrLayer: true })).toEqual(["TITLE small"]);
    expect(lines({ ocrLayer: false, recognized: true })).toEqual(["TITLE small"]);
  });
});

/* ------------------------------------------------------------------ measures */

const lineAt = (x0: number, x1: number, y: number, size = 10): LineGeometry => ({
  x0,
  x1,
  y,
  size,
  single: true,
});

describe("measureRegion", () => {
  it("takes the usual step, the margins and the right edge from the lines", () => {
    // Paragraphs of four lines, 12 pt apart, 6 pt more between paragraphs, first lines indented.
    const lines: LineGeometry[] = [];
    let y = 100;
    for (let p = 0; p < 5; p++) {
      for (let k = 0; k < 4; k++) {
        lines.push(lineAt(k === 0 ? 70 : 50, k === 3 ? 300 : 500, y));
        y += 12;
      }
      y += 6;
    }
    const m = measureRegion(lines, false);
    expect(m.em).toBe(10);
    expect(m.step).toBeCloseTo(12, 5);
    // A second usual step of 18 pt: the limit lies half way.
    expect(m.stepLimit).toBeCloseTo(15, 5);
    // A line with a script may stand further off, but only half way to the paragraph step.
    expect(m.scriptLimit).toBeCloseTo(16.5, 5);
    expect(m.lefts).toEqual([50, 70]);
    expect(m.right).toBe(500);
    expect(m.tolX).toBeCloseTo(2, 5);
  });

  it("limits the step to 1.15 steps without a second one, and scales with the text", () => {
    const lines = Array.from({ length: 20 }, (_, i) => lineAt(50, 500, 100 + 12 * i));
    const m = measureRegion(lines, false);
    expect(m.stepLimit).toBeCloseTo(1.15 * 12, 5);
    expect(m.scriptLimit).toBeCloseTo(1.4 * 12, 5);
    const big = measureRegion(
      lines.map((l) => ({ ...l, x0: 2 * l.x0, x1: 2 * l.x1, y: 2 * l.y, size: 20 })),
      false,
    );
    expect(big.stepLimit).toBeCloseTo(2 * m.stepLimit, 5);
    expect(big.lefts).toEqual(m.lefts.map((x) => 2 * x));
  });

  it("ends the lines of a run set with a right indent at its edge, not hanging last lines", () => {
    // Body from 50 to 500; after a paragraph break, a ragged list from 80 to about 450; after
    // another, references whose second lines start at 66 and end anywhere.
    const lines: LineGeometry[] = [];
    for (let i = 0; i < 10; i++) lines.push(lineAt(50, 500, 100 + 12 * i));
    for (let i = 0; i < 6; i++) lines.push(lineAt(80, [450, 444, 300][i % 3], 238 + 12 * i));
    for (let i = 0; i < 6; i++)
      lines.push(lineAt(i % 2 ? 66 : 50, i % 2 ? 120 + 50 * i : 500, 328 + 12 * i));
    const m = measureRegion(lines, false);
    expect(m.right).toBe(500);
    expect(new Set(m.ends.slice(0, 10))).toEqual(new Set([500]));
    expect(new Set(m.ends.slice(10, 16))).toEqual(new Set([450]));
    expect(new Set(m.ends.slice(16))).toEqual(new Set([500]));
  });
});

describe("measureSizes", () => {
  it("measures lines of a smaller size by themselves when there are enough of them", () => {
    // Text of 10 pt at 12 pt steps, then references of 8 pt at 10 pt steps with a hanging indent.
    const lines: LineGeometry[] = [];
    for (let i = 0; i < 12; i++) lines.push(lineAt(50, 500, 100 + 12 * i));
    for (let i = 0; i < 8; i++) lines.push(lineAt(i % 2 ? 66 : 50, 500, 260 + 10 * i, 8));
    const [body, small] = measureSizes(lines, false);
    expect(body.em).toBe(10);
    expect(small.em).toBe(8);
    expect(small.step).toBeCloseTo(10, 5);
    expect(small.lefts).toEqual([50, 66]);
    expect(measureFor([body, small], 8)).toBe(small);
    expect(measureFor([body, small], 14)).toBe(body);
    // Four lines of 8 pt are measured with the text.
    expect(measureSizes(lines.slice(0, 16), false)).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ paragraphs */

const SIZE = 10;
const esc = (s: string) => s.replace(/[\\()]/g, (m) => `\\${m}`);
const width = (s: string, size = SIZE) => standardTextWidth(s, "Helvetica", size);

/** A line of text at (x, y from the top of a 595 × 842 page), of SIZE unless `size`. */
interface TextLine {
  x: number;
  y: number;
  text: string;
  size?: number;
}

function makePdf(lines: TextLine[]): Uint8Array {
  const content = lines
    .map((l) => `BT /F1 ${l.size ?? SIZE} Tf 1 0 0 1 ${l.x} ${842 - l.y} Tm (${esc(l.text)}) Tj ET`)
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 3 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  for (const [i, body] of objects.entries()) out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  out += "trailer\n<< /Root 1 0 R >>\n%%EOF\n";
  return Uint8Array.from(out, (c) => c.charCodeAt(0) & 0xff);
}

const WORDS =
  "the court held that each of these rules applies to every party in the case before it and that no one may claim an exception without leave".split(
    " ",
  );

/** Where a paragraph's text has got to: the next word to set. */
interface Cursor {
  k: number;
}

/**
 * One line of words from `at` on, set from `x0` up to `x1`: as many as fit, so that the next word
 * would not, as a typesetter breaks lines.
 */
function take(x0: number, x1: number, at: Cursor, size = SIZE): string {
  let line = "";
  for (;;) {
    const word = WORDS[at.k % WORDS.length];
    const next = line ? `${line} ${word}` : word;
    if (width(next, size) > x1 - x0) return line;
    line = next;
    at.k++;
  }
}

/** The paragraphs of the converted page (texts, top down). */
async function paragraphs(lines: TextLine[]): Promise<string[]> {
  let texts: string[] = [];
  const result = await convertPdf(makePdf(lines), inflate, {
    debug: ({ doc }) => {
      texts = doc.pages.flatMap((p) => p.blocks.filter((b) => b.t === "p").map(blockText));
    },
  });
  expect(result.ok).toBe(true);
  return texts;
}

/** Paragraphs of `n` lines each, built by `place(paragraph, line, text)`. */
function page(
  counts: number[],
  place: (p: number, k: number, last: boolean) => { x: number; gap: number; x1?: number },
): TextLine[] {
  const lines: TextLine[] = [];
  let y = 100;
  for (const [p, n] of counts.entries()) {
    const at = { k: 7 * p };
    for (let k = 0; k < n; k++) {
      const { x, gap, x1 } = place(p, k, k === n - 1);
      y += k === 0 && p > 0 ? gap : 12;
      const right = x1 ?? (k === n - 1 ? 250 : 500);
      lines.push({ x, y, text: take(x, right, at) });
    }
  }
  return lines;
}

/** The texts of paragraphs of two lines each. */
const pairs = (lines: TextLine[]) =>
  lines.flatMap((l, k) => (k % 2 === 0 ? [`${l.text} ${lines[k + 1].text}`] : []));

/** The texts of paragraphs of `counts` lines each. */
function texts(lines: TextLine[], counts: number[]): string[] {
  let at = 0;
  return counts.map((n) => {
    at += n;
    return lines
      .slice(at - n, at)
      .map((l) => l.text)
      .join(" ");
  });
}

/** Body paragraphs indented by as much as the entries after them hang (Word's 0.5" and 0.5"). */
const indented = (k: number) => ({ x: k === 0 ? 70 : 50, gap: 12 });
const hangs = (k: number) => ({ x: k === 0 ? 50 : 70, gap: 12 });

describe("paragraphs by the measures of the region", () => {
  it("splits at a first-line indent", async () => {
    const lines = page([4, 3, 5], (_, k) => ({ x: k === 0 ? 75 : 50, gap: 12 }));
    expect(await paragraphs(lines)).toHaveLength(3);
  });

  it("keeps a hanging indent in one paragraph", async () => {
    const lines = page([4, 3, 4], (_, k) => ({ x: k === 0 ? 50 : 70, gap: 12 }));
    expect(await paragraphs(lines)).toHaveLength(3);
  });

  it("keeps entries of two lines that hang in one paragraph each", async () => {
    // A bibliography: each entry a full line at 50 and a short one at 70, no space between.
    const lines = page([2, 2, 2, 2, 2], (_, k) => ({ x: k === 0 ? 50 : 70, gap: 12 }));
    expect(await paragraphs(lines)).toEqual(pairs(lines));
  });

  it("opens the next hanging entry at the outer start, however full the line before", async () => {
    const lines = page([2, 2, 2, 2], (_, k) => ({ x: k === 0 ? 50 : 70, gap: 12, x1: 500 }));
    expect(await paragraphs(lines)).toEqual(pairs(lines));
  });

  it("keeps paragraphs of two lines with a first-line indent apart, their lines full", async () => {
    const lines = page([2, 2, 2, 2], (_, k) => ({ x: k === 0 ? 75 : 50, gap: 12, x1: 500 }));
    expect(await paragraphs(lines)).toEqual(pairs(lines));
  });

  it("keeps indented paragraphs and the hanging entries after them whole, at the same starts", async () => {
    const counts = [4, 3, 4, 2, 2, 2, 2, 2, 2];
    const lines = page(counts, (p, k) => (p < 3 ? indented(k) : hangs(k)));
    expect(await paragraphs(lines)).toEqual(texts(lines, counts));
  });

  it("keeps indented paragraphs after hanging entries whole, at the same starts", async () => {
    const counts = [2, 2, 2, 2, 2, 4, 3, 4];
    const lines = page(counts, (p, k) => (p < 5 ? hangs(k) : indented(k)));
    expect(await paragraphs(lines)).toEqual(texts(lines, counts));
  });

  it("starts the first hanging entry after the rest of one from the column before", async () => {
    const counts = [1, 2, 2, 2, 2];
    const lines = page(counts, (p, k) => (p === 0 ? { x: 70, gap: 12, x1: 500 } : hangs(k)));
    expect(await paragraphs(lines)).toEqual(texts(lines, counts));
  });

  it("opens a hanging entry after an entry of one full line", async () => {
    const counts = [2, 1, 2, 1, 3, 2, 2];
    const lines = page(counts, (p, k) => ({ ...hangs(k), x1: counts[p] === 1 ? 500 : undefined }));
    expect(await paragraphs(lines)).toEqual(texts(lines, counts));
  });

  it("keeps index entries whole under their letters, a turnover or two a letter", async () => {
    // irs-p596 p27, set in one column: entries of 10 pt from 42 at steps of 11.5, a turnover
    // 11.3 pt in at a step of 10, letters of 12 pt (21 pt above, 14 below). Per letter, its
    // entries: 1 of one line, 2 turned over (the first line full), 3 turned over with the turnover
    // full too, so that the entry after it has no room on it, 4 of one full line.
    const letters = [
      [1, 2, 1, 1],
      [1, 3, 1],
      [2, 1, 1],
      [1, 1, 2, 1],
      [1, 3, 1, 1],
      [1, 3, 4, 2, 1],
    ];
    const lines: TextLine[] = [];
    const expected: string[] = [];
    const at = { k: 0 };
    let y = 90;
    for (const [s, entries] of letters.entries()) {
      y += s === 0 ? 0 : 21;
      const letter = "ABCDEF"[s];
      lines.push({ x: 42, y, text: letter, size: 12 });
      expected.push(letter);
      y += 14 - 11.5;
      for (const [e, kind] of entries.entries()) {
        y += 11.5;
        if (kind === 1 || kind === 4) {
          const text =
            kind === 4 ? take(42, 540, at) : `${take(42, 150 + 60 * (e % 3), at)} ${10 + e}`;
          lines.push({ x: 42, y, text });
          expected.push(text);
          continue;
        }
        const first = take(42, 540, at);
        lines.push({ x: 42, y, text: first });
        y += 10;
        const rest = kind === 3 ? take(53.3, 540, at) : `${take(53.3, 160, at)} ${20 + e}`;
        lines.push({ x: 53.3, y, text: rest });
        expected.push(`${first} ${rest}`);
      }
    }
    expect(await paragraphs(lines)).toEqual(expected);
  });

  it("opens the first hanging entry after the rest of one, justified lines among them", async () => {
    // arxiv-2611.21227 p6, right column: references of 9 pt from 317, turned over at 335.3, at
    // steps of 10.4 to an edge at 562. The column starts with the last two lines of an entry, the
    // first justified with gaps that cut it in pieces, the second full; the second line of the
    // next entry is justified so too.
    const at = { k: 0 };
    const lines: TextLine[] = [];
    let y = 250;
    const put = (x: number, right: number) => {
      y += 10.4;
      const text = take(x, right, at, 9);
      lines.push({ x, y, text, size: 9 });
      return text;
    };
    const justified = () => {
      y += 10.4;
      const left = take(335.3, 430, at, 9);
      const x = 335.3 + width(left, 9) + 14;
      lines.push(
        { x: 335.3, y, text: left, size: 9 },
        { x, y, text: take(x, 562, at, 9), size: 9 },
      );
    };
    justified();
    const rest = put(335.3, 562);
    const first = put(317, 562);
    justified();
    put(335.3, 470);
    const entries = [3, 3, 2, 3].map((n) =>
      Array.from({ length: n }, (_, k) => put(k === 0 ? 317 : 335.3, k === n - 1 ? 480 : 562)).join(
        " ",
      ),
    );
    const out = await paragraphs(lines);
    expect(out[1]).toBe(rest);
    expect(out[2]).toBe(first);
    expect(out.slice(-4)).toEqual(entries);
  });

  it("keeps references whole across lines of a larger size among them", async () => {
    // nasa-20240015613 p21: body text of 11 pt (first lines at 90, the rest at 72, steps of 12.7)
    // above references of 8 pt from 72, turned over at 90 at steps of 9 within an entry and 11.5
    // between entries, to an edge at 540; some turnovers are lines of 11 pt (a link in them).
    const at = { k: 0 };
    const lines: TextLine[] = [];
    let y = 100;
    const put = (x: number, right: number, size: number, step: number) => {
      y += step;
      const text = take(x, right, at, size);
      lines.push({ x, y, text, size });
      return text;
    };
    const body = [0, 1].map(() => {
      y += 12.7;
      return [90, 72, 72, 72]
        .map((x, k) => put(x, k === 3 ? 300 : 540, 11, k ? 12.7 : 0))
        .join(" ");
    });
    y += 30;
    lines.push({ x: 268.6, y, text: "References", size: 14 });
    y += 15;
    // The sizes of the lines of each entry, its first at 72 and the rest at 90.
    const entries = [
      [8, 11, 11],
      [8, 8],
      [8, 11, 11],
      [8, 8, 8],
      [8, 8],
    ].map((sizes) => {
      y += 11.5 - 9;
      return sizes.map((s, k) => put(k ? 90 : 72, k === sizes.length - 1 ? 300 : 540, s, 9));
    });
    const out = await paragraphs(lines);
    expect(out.slice(0, 2)).toEqual(body);
    for (const e of [1, 3, 4]) expect(out).toContain(entries[e].join(" "));
  });

  it("keeps paragraphs with a first-line indent whole where no entries hang", async () => {
    // Two lines each, the last short; and of three and four lines, the last full.
    const short = page([2, 2, 2, 2, 2, 2], (_, k) => indented(k));
    expect(await paragraphs(short)).toEqual(pairs(short));
    const counts = [3, 4, 3, 4];
    const full = page(counts, (_, k) => ({ ...indented(k), x1: 500 }));
    expect(await paragraphs(full)).toEqual(texts(full, counts));
  });

  it("splits block paragraphs by the space between them", async () => {
    const lines = page([4, 4, 4, 4], () => ({ x: 50, gap: 20 }));
    expect(await paragraphs(lines)).toHaveLength(4);
  });

  it("starts a paragraph after a short last line even at the usual step", async () => {
    const lines = page([3, 3, 3], () => ({ x: 50, gap: 12 }));
    expect(await paragraphs(lines)).toHaveLength(3);
  });

  it("keeps an enumeration whose items go on left of their first line (RC7a)", async () => {
    // "(a) …" starts at 70 and goes on at 50: an indented first line, not a hanging one.
    const lines: TextLine[] = [];
    let y = 100;
    for (const [p, mark] of ["(a)", "(b)", "(c)"].entries()) {
      const at = { k: 5 * p };
      lines.push({ x: 70, y, text: `${mark} ${take(70 + width(`${mark} `), 500, at)}` });
      for (const right of [500, 300]) {
        y += 12;
        lines.push({ x: 50, y, text: take(50, right, at) });
      }
      y += 12;
    }
    expect(await paragraphs(lines)).toHaveLength(3);
  });

  it("keeps a centred block of lines in one paragraph (RC7b)", async () => {
    const body = page([5], (_, k) => ({ x: k === 0 ? 75 : 50, gap: 0 }));
    // Centred on the text block, which ends where its longest line ends.
    const centre = (50 + Math.max(...body.map((l) => l.x + width(l.text)))) / 2;
    const texts = ["Directive of the Council", "on the rules that apply to", "every party"];
    const lines = texts.map((text, i) => ({ x: centre - width(text) / 2, y: 100 + 12 * i, text }));
    lines.push(...body.map((l) => ({ ...l, y: l.y + 60 })));
    const out = await paragraphs(lines);
    expect(out).toHaveLength(2);
    expect(out[0]).toContain("Directive");
  });
});
