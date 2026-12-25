import { describe, expect, it } from "vitest";
import { bidiClass, bidiLevels, mirrored, visualOrder } from "./_bidi.js";
import { endsInLatin, inReadingOrder, readLines, readsRtl } from "./_pdf-bidi.js";
import type { Glyph, TextStyle, Word } from "./_pdf-page.js";
import { buildWords } from "./_pdf-words.js";

const STYLE: TextStyle = {
  font: "Arial",
  size: 10,
  bold: false,
  italic: false,
  color: "",
  shade: "",
  underline: false,
  strike: false,
  vert: "",
  link: "",
};

const MARK = /^\p{M}$/u;

/**
 * The glyphs of a line as a PDF draws it: left to right in the order the bidi algorithm shows
 * the text, each glyph 5 pt wide (a space 2.5, a mark none, over the letter before it), the
 * characters coded as in the text, or by their drawn shape (`byShape`: a bracket of a
 * right-to-left run coded as the bracket it looks like).
 */
function drawn(text: string, rtl: boolean, { y = 100, byShape = false, from = 0 } = {}): Glyph[] {
  const chars = [...text];
  const levels = bidiLevels({
    classes: chars.map((c) => bidiClass(c.codePointAt(0) as number)),
    chars,
    rtl,
  });
  const out: Glyph[] = [];
  let x = 0;
  for (const i of visualOrder(levels)) {
    const c = byShape && levels[i] % 2 === 1 ? mirrored(chars[i]) : chars[i];
    const w = MARK.test(c) ? 0 : c === " " ? 2.5 : 5;
    out.push({
      id: from + out.length,
      c,
      x,
      y,
      w,
      style: STYLE,
      mono: false,
      hidden: false,
      run: 0,
      adv: w,
      sw: 2.5,
    });
    x += w;
  }
  return out;
}

const lineOf = (glyphs: Glyph[]) => ({
  y: glyphs[0].y,
  size: 10,
  words: buildWords({ y: glyphs[0].y, size: 10, glyphs: [...glyphs].sort((a, b) => a.x - b.x) }),
});
const textOf = (words: Word[]) => words.map((w) => w.text).join(" ");
const read = (...lines: Glyph[][]) => readLines(lines.map(lineOf)).map(textOf);
/** A line of Arabic text below the one read: the page reads right to left. */
const arabicPage = () =>
  drawn("ويجب عليك تقديم الطلب في الموعد المحدد", true, { y: 140, from: 500 });

describe("reading the lines of a page", () => {
  it.each([
    'התקבל בכנסת ביום כ"ב בשבט התשפ"ו (9 בפברואר 2026);',
    "חוק תאגידי מים וביוב (תיקון מס' 19), התשפ\"ו-2026",
    "أو محكمة الدعاوى الفيدرالية الأمريكية (U.S. Court of Federal Claims) أو",
    "يجب عليك تقديم نموذج 8857، طلب إعفاء (Form 8857, Request for Innocent Spouse Relief).",
  ])("reads a right-to-left line in the order of its text: %s", (text) => {
    expect(read(drawn(text, true), arabicPage())[0]).toBe(text);
  });

  it("reads a line with more Latin letters than right-to-left ones left to right on its own", () => {
    const text = "نموذج (Form 8857, Request for Innocent Spouse Relief).";
    expect(read(drawn(text, true))[0]).not.toBe(text);
    expect(read(drawn(text, true), arabicPage())[0]).toBe(text);
  });

  it("makes each word of what it reads, not of what stands together on the page", () => {
    // Drawn, the closing bracket stands against "U.S." and the opening one against "Claims".
    const [line] = readLines([
      lineOf(drawn("محكمة (U.S. Court of Federal Claims) أو", true)),
      lineOf(arabicPage()),
    ]);
    expect(line.map((w) => w.text)).toEqual([
      "محكمة",
      "(U.S.",
      "Court",
      "of",
      "Federal",
      "Claims)",
      "أو",
    ]);
    expect(line.every((w) => w.rtl)).toBe(true);
  });

  it("reads a line of signs and digits alone in the direction of the page", () => {
    const text = drawn("בחוק תאגידי מים וביוב", true);
    const label = drawn("1.", true, { y: 120, from: 100 });
    expect(read(text, label)).toEqual(["בחוק תאגידי מים וביוב", "1."]);
    // On a page of left-to-right text it stays as drawn.
    expect(read(drawn("The water law", false), drawn("1.", false, { y: 120, from: 100 }))).toEqual([
      "The water law",
      "1.",
    ]);
  });

  it("reads brackets a page codes by their drawn shape as the brackets of the text", () => {
    const text = "رقم هوية الموقع (SIDN) والاسم (الشارع والمدينة)";
    expect(read(drawn(text, true, { byShape: true }))).toEqual([text]);
    expect(read(drawn(text, true))).toEqual([text]);
  });

  it("keeps a mark with its letter when the page draws it before the letter", () => {
    const text = "شخصيًا أو افتراضيًا";
    expect(read(drawn(text, true))).toEqual([text]);
  });

  it("reads numbers after a left-to-right mark as one run, the bracket inside it", () => {
    // irs-arabic-p1ar p2: the mark after the first "1" makes the rest of the line up to the
    // Arabic word a run read left to right, drawn "1-800-829-1040 (1-800-829-4059".
    const text = "أسئلة حول الضرائب: 1\u200E-800-829-1040 (1-800-829-4059 لهاتف";
    expect(read(drawn(text, true), arabicPage())[0]).toBe(text);
  });

  it("reads a note mark drawn left of a number in right-to-left text after the number", () => {
    // il-knesset-10060975 p2: the note mark of "התשס"א-2001" raised and drawn left of "2001".
    const glyphs = drawn('בחוק התשס"א-2001* (להלן', true);
    const mark = glyphs.find((g) => g.c === "*") as Glyph;
    mark.c = "1";
    mark.style = { ...STYLE, vert: "superscript" };
    const [line] = readLines([lineOf(glyphs)]);
    expect(textOf(line)).toBe('בחוק התשס"א-20011 (להלן');
    expect(line[1].glyphs[line[1].glyphs.length - 1]).toBe(mark);
  });

  it("leaves a page of left-to-right text as it is", () => {
    const words = lineOf(drawn("Form 8857 (Request for Relief).", false)).words;
    expect(readLines([{ y: 100, size: 10, words }])[0]).toBe(words);
  });
});

describe("the words of a line in reading order", () => {
  it("tells a right-to-left line that breaks a Latin title from one that does not", () => {
    const [broken, whole] = readLines([
      lineOf(drawn("ومطالبات الاسترداد (Publication 556, Examination of Returns, Appeal", true)),
      lineOf(
        drawn("وحقوق الطعن (Publication 556) ومطالبات الاسترداد", true, { y: 120, from: 200 }),
      ),
      lineOf(arabicPage()),
    ]);
    expect(endsInLatin(broken)).toBe(true);
    expect(endsInLatin(whole)).toBe(false);
    expect(endsInLatin(lineOf(drawn("Appeal Rights and How", false)).words)).toBe(false);
  });

  it("puts the words of a right-to-left line from the right, whatever order they come in", () => {
    const [line] = readLines([lineOf(drawn("בסעיף 6ז(ב) לחוק העיקרי", true))]);
    const byX = [...line].sort((a, b) => a.x0 - b.x0);
    expect(textOf(inReadingOrder(byX))).toBe("בסעיף 6ז(ב) לחוק העיקרי");
    expect(readsRtl(byX)).toBe(true);
  });

  it("keeps the order of a left-to-right line", () => {
    const [words] = readLines([lineOf(drawn("the word שלום here", false))]);
    expect(textOf(inReadingOrder([...words].reverse()))).toBe("the word שלום here");
    expect(readsRtl(words)).toBe(false);
    const latin = lineOf(drawn("plain text", false)).words;
    expect(inReadingOrder(latin)).toEqual(latin);
  });
});
