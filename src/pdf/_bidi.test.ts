import { describe, expect, it } from "vitest";
import {
  type BidiClass,
  bidiClass,
  bidiLevels,
  hasRtl,
  mirrored,
  readingOrder,
  visualOrder,
} from "./_bidi.js";

const levelsOf = (text: string, rtl: boolean) => {
  const chars = [...text];
  return bidiLevels({
    classes: chars.map((c) => bidiClass(c.codePointAt(0) as number)),
    chars,
    rtl,
  });
};
/** What a line looks like, left to right. */
const seen = (text: string, rtl: boolean) => {
  const chars = [...text];
  const levels = levelsOf(text, rtl);
  return visualOrder(levels)
    .map((i) => (levels[i] % 2 === 1 ? mirrored(chars[i]) : chars[i]))
    .join("");
};

describe("bidi levels", () => {
  // Lines of BidiCharacterTest-18.0.0.txt: characters, paragraph direction, levels, order.
  // The whole file and BidiTest.txt (605,201 cases) pass as well; they are too large to keep here.
  it.each([
    "0061 0028 0062 0029 0331;1;2 2 2 2 2;0 1 2 3 4",
    "0028 0061 0029 0062 0028 2680 05D0 0029;0;0 0 0 0 0 0 1 0;0 1 2 3 4 5 6 7",
    "0028 0028 0029 2680 0061 05D0 0029 2681;1;1 1 1 1 2 1 1 1;7 6 5 4 3 2 1 0",
    "0028 0029 05D0 005B 2680 05D1 005D 05D2;0;0 0 1 1 1 1 1 1;0 1 7 6 5 4 3 2",
    "0061 0028 005B 0062 005D 2680 0063 0029;1;2 2 2 2 2 2 2 2;0 1 2 3 4 5 6 7",
    "2680 0028 0061 05D0 005B 2681 0029 005D;0;0 0 0 1 0 0 0 0;0 1 2 3 4 5 6 7",
    "0028 0061 05D0 0028 2680 0029;1;1 2 1 1 1 1;5 4 3 2 1 0",
    "05D0 0028 0029 05D1 005D 2680;0;1 1 1 1 0 0;3 2 1 0 4 5",
    "0028 05D0 0028 005B 0061 005D 0029;1;1 1 1 1 2 1 1;6 5 4 3 2 1 0",
  ])("%s", (line) => {
    const [codes, rtl, levels, order] = line.split(";");
    const text = String.fromCodePoint(...codes.split(" ").map((c) => Number.parseInt(c, 16)));
    const got = levelsOf(text, rtl === "1");
    expect([...got].join(" ")).toBe(levels);
    expect(visualOrder(got).join(" ")).toBe(order);
  });

  it("keeps numbers left to right inside right-to-left text", () => {
    expect(seen("אב 15/11/2026 גד", true)).toBe("דג 15/11/2026 בא");
    expect(seen("אב 1,250.50 גד", true)).toBe("דג 1,250.50 בא");
    expect(seen("ا١٢ب", true)).toBe("ب١٢ا");
  });

  it("turns brackets with the text, and keeps Latin words in order", () => {
    expect(seen("אב (גד) ה", true)).toBe("ה (דג) בא");
    expect(seen("אב Alpha Ltd גד", true)).toBe("דג Alpha Ltd בא");
    expect(seen("see (אב גד) end", false)).toBe("see (דג בא) end");
  });

  it("obeys embeddings, overrides and isolates", () => {
    expect([...levelsOf("a\u202eb c\u202cd", false)]).toEqual([0, 0, 1, 1, 1, 1, 0]);
    expect([...levelsOf("א\u2066a b\u2069ב", true)]).toEqual([1, 1, 2, 2, 2, 1, 1]);
    // the mark makes the full stop part of the Hebrew text
    expect(seen("אב.\u200f", false).replace("\u200f", "")).toBe(".בא");
    expect(seen("אב.", false)).toBe("בא.");
  });

  it("signs of a run marked right-to-left go with its letters, not those between Latin ones", () => {
    const run = (text: string) => {
      const chars = [...text];
      const classes = chars.map((c) => bidiClass(c.codePointAt(0) as number));
      const levels = bidiLevels({ classes, chars, rtl: false, forced: chars.map(() => true) });
      return visualOrder(levels)
        .map((i) => (levels[i] % 2 === 1 ? mirrored(chars[i]) : chars[i]))
        .join("");
    };
    expect(run("אב.")).toBe(".בא");
    expect(run("(אב)")).toBe("(בא)");
    expect(run("Alpha Ltd")).toBe("Alpha Ltd");
  });

  it("knows the classes of letters, digits and signs", () => {
    const want: Array<[string, BidiClass]> = [
      ["a", "L"],
      ["Я", "L"],
      ["漢", "L"],
      ["א", "R"],
      ["ب", "AL"],
      ["5", "EN"],
      ["٥", "AN"],
      ["۵", "EN"],
      ["+", "ES"],
      ["%", "ET"],
      ["€", "ET"],
      [":", "CS"],
      ["،", "CS"],
      ["؟", "AL"],
      ["\u064b", "NSM"],
      [" ", "WS"],
      ["—", "ON"],
      ["(", "ON"],
      ["😀", "ON"],
      ["\u200f", "R"],
      ["\u200d", "BN"],
    ];
    for (const [c, cls] of want)
      expect([c, bidiClass(c.codePointAt(0) as number)]).toEqual([c, cls]);
    expect(hasRtl("plain текст 漢字")).toBe(false);
    expect(hasRtl("a א")).toBe(true);
  });

  it("finishes on hostile input", () => {
    const many = (c: BidiClass, n: number): BidiClass[] => Array.from({ length: n }, () => c);
    const started = performance.now();
    expect(bidiLevels({ classes: many("RLE", 20_000), rtl: false })).toHaveLength(20_000);
    expect(bidiLevels({ classes: many("FSI", 20_000), rtl: true })).toHaveLength(20_000);
    for (const text of [
      "(".repeat(20_000),
      "()".repeat(10_000),
      "([א".repeat(7000),
      "א)".repeat(9000),
    ]) {
      levelsOf(text, true);
    }
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe("reading a drawn line", () => {
  /** A line as a PDF draws it: the bidi order, each character as it is coded (no mirroring). */
  const drawn = (text: string, rtl: boolean) => {
    const chars = [...text];
    return visualOrder(levelsOf(text, rtl))
      .map((i) => chars[i])
      .join("");
  };
  const read = (line: string, rtl: boolean) => {
    const units = [...line];
    return readingOrder(units, rtl)
      .order.map((i) => units[i])
      .join("");
  };
  const flip = (s: string) => [...s].reverse().join("");

  it.each([
    "חוק תאגידי מים וביוב (תיקון מס' 19), התשפ\"ו-2026",
    'התקבל בכנסת ביום כ"ב בשבט התשפ"ו (9 בפברואר 2026);',
    "1. בחוק תאגידי מים וביוב",
    'בסעיף 6ז(ב) לחוק העיקרי, במקום "ח\' באלול"',
    "أو محكمة الدعاوى الفيدرالية الأمريكية (U.S. Court of Federal Claims) أو",
    "يجب عليك تقديم نموذج 8857، طلب إعفاء (Form 8857, Request for Innocent Spouse Relief).",
    "مثل النموذجين 1099 وW-2، أو على",
  ])("puts a right-to-left line back in reading order: %s", (text) => {
    expect(read(drawn(text, true), true)).toBe(text);
  });

  it("puts a left-to-right line with right-to-left words back in reading order", () => {
    const text = "the word שלום עולם and (ספר) here";
    expect(read(drawn(text, false), false)).toBe(text);
  });

  it("ends a Latin run at the sign drawn against it", () => {
    // The line of an Arabic paragraph broken inside an English title: the comma after "Rights"
    // was Latin in the paragraph; on the line alone it would stand before "Publication".
    const line = `Publication 556, Examination of Returns, Appeal Rights,( ${flip("الاسترداد")}`;
    expect(read(line, true)).toBe(
      "الاسترداد (Publication 556, Examination of Returns, Appeal Rights,",
    );
  });

  it("reads a number by a Latin word as part of it, else among the line's words", () => {
    expect(read(`Form 8857 ${flip("نموذج")}`, true)).toBe("نموذج Form 8857");
    expect(read(`.)Form 8857( 8857 ${flip("والنموذج")}`, true)).toBe("والنموذج 8857 (Form 8857).");
  });
});
