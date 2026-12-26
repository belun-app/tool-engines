import { describe, expect, it } from "vitest";
import { countLines, removeLineBreaks } from "./remove-line-breaks.js";

const all = { mode: "all" } as const;

describe("removeLineBreaks", () => {
  it("returns the empty result for empty or whitespace-only input", () => {
    for (const text of ["", "  ", "\n\r\n\t", "\u2028\u2029"]) {
      expect(removeLineBreaks(text)).toEqual({
        output: "",
        inputLines: 0,
        breaksRemoved: 0,
        outputCharacters: 0,
        hyphensRejoined: 0,
        hyphensKept: 0,
        paragraphs: 0,
        listItems: 0,
      });
    }
  });

  it("joins all lines with a space, trimming each line", () => {
    const r = removeLineBreaks("one\n  two  \nthree", all);
    expect(r.output).toBe("one two three");
    expect(r.inputLines).toBe(3);
    expect(r.breaksRemoved).toBe(2);
    expect(r.outputCharacters).toBe(13);
  });

  it("does not count one line break at the end as an extra line", () => {
    expect(removeLineBreaks("a\nb\n", all).inputLines).toBe(2);
    expect(removeLineBreaks("a\nb\n", all).breaksRemoved).toBe(2);
    expect(removeLineBreaks("a\r\nb\rc\n", all).inputLines).toBe(3);
    expect(removeLineBreaks("a\n\n", all).inputLines).toBe(2);
    expect(countLines("")).toBe(0);
    expect(countLines("x")).toBe(1);
  });

  it("treats CRLF, CR, NEL, VT, FF, U+2028 and U+2029 as line breaks", () => {
    const r = removeLineBreaks("a\r\nb\rc\u0085d\ve\ff\u2028line\u2029para", all);
    expect(r.output).toBe("a b c d e f line para");
    expect(r.inputLines).toBe(8);
    expect(r.breaksRemoved).toBe(7);
  });

  it("drops blank lines in 'all' mode", () => {
    const r = removeLineBreaks("a\n\n\nb", all);
    expect(r.output).toBe("a b");
    expect(r.breaksRemoved).toBe(3);
    expect(r.paragraphs).toBe(1);
  });

  it("uses a custom separator (including empty)", () => {
    expect(removeLineBreaks("a\nb\nc", { ...all, separator: ", " }).output).toBe("a, b, c");
    expect(removeLineBreaks("a\nb", { ...all, separator: "" }).output).toBe("ab");
    expect(removeLineBreaks("a\n\nb", { ...all, separator: "; " }).output).toBe("a; b");
  });

  it("keeps paragraph breaks by default", () => {
    // newlines in: 1 + 4 + 1 = 6; out: 2 -> removed 4
    const r = removeLineBreaks("line one\nline two\n\n\n\npara two\nend");
    expect(r.output).toBe("line one line two\n\npara two end");
    expect(r.breaksRemoved).toBe(4);
    expect(r.inputLines).toBe(7);
    expect(r.paragraphs).toBe(2);
  });

  it("handles Cyrillic and emoji without corruption", () => {
    expect(removeLineBreaks("Привет\nмир 👋").output).toBe("Привет мир 👋");
  });
});

describe("hyphenated words at line ends", () => {
  it("rejoins a word split by a hyphen", () => {
    const r = removeLineBreaks("The docu-\nment was hyphen-\nated by the PDF.");
    expect(r.output).toBe("The document was hyphenated by the PDF.");
    expect(r.hyphensRejoined).toBe(2);
    expect(r.hyphensKept).toBe(0);
  });

  it("rejoins Russian words and drops a soft hyphen", () => {
    expect(removeLineBreaks("Пере-\nнос по сло-\nгам").output).toBe("Перенос по слогам");
    expect(removeLineBreaks("soft\u00ad\nhyphen").output).toBe("softhyphen");
    expect(removeLineBreaks("Uni\u2010\ncode hyphen").output).toBe("Unicode hyphen");
  });

  it("keeps the hyphen before a capital letter or a digit", () => {
    const r = removeLineBreaks("Rolls-\nRoyce in 2019-\n2020, a 10-\nyear plan");
    expect(r.output).toBe("Rolls-Royce in 2019-2020, a 10-year plan");
    expect(r.hyphensKept).toBe(3);
    expect(r.hyphensRejoined).toBe(0);
    expect(removeLineBreaks("Санкт-\nПетербург").output).toBe("Санкт-Петербург");
  });

  it("keeps the hyphen of a word written with a hyphen elsewhere in the text", () => {
    expect(removeLineBreaks("A long-\nterm plan.").output).toBe("A longterm plan.");
    const r = removeLineBreaks("A long-term plan. Truly long-\nterm.");
    expect(r.output).toBe("A long-term plan. Truly long-term.");
    expect(r.hyphensKept).toBe(1);
  });

  it("keeps Russian particles written with a hyphen", () => {
    expect(removeLineBreaks("кто-\nнибудь и что-\nлибо").output).toBe("кто-нибудь и что-либо");
    expect(removeLineBreaks("где-\nто и кое-\nчто").output).toBe("где-то и кое-что");
    // A split "место" is not the particle "-то".
    expect(removeLineBreaks("мес-\nто").output).toBe("место");
  });

  it("keeps the hyphen in Russian adverbs and set phrases, not in split words like them", () => {
    const keep = ["по-русски", "по-дружески", "по-новому", "из-за", "во-первых", "всё-таки"];
    for (const word of keep) {
      expect(removeLineBreaks(word.replace("-", "-\n")).output).toBe(word);
    }
    expect(removeLineBreaks("северо-\nзападный").output).toBe("северо-западный");
    for (const word of ["потому", "почему", "поиски", "полоски", "изнутри"]) {
      const split = `${word.slice(0, 2)}-\n${word.slice(2)}`;
      expect(removeLineBreaks(split).output).toBe(word);
    }
  });

  it("keeps English self- and well- compounds but joins their suffix forms", () => {
    expect(removeLineBreaks("well-\nknown and self-\nevident").output).toBe(
      "well-known and self-evident",
    );
    expect(removeLineBreaks("self-\nish and well-\nness").output).toBe("selfish and wellness");
  });

  it("leaves a dash between spaces and a hyphen before a blank line alone", () => {
    expect(removeLineBreaks("one -\ntwo").output).toBe("one - two");
    expect(removeLineBreaks("end-\n\nnext").output).toBe("end-\n\nnext");
    expect(removeLineBreaks("end-\n\nnext", all).output).toBe("end- next");
  });

  it("can be turned off", () => {
    const r = removeLineBreaks("docu-\nment", { rejoinHyphens: false });
    expect(r.output).toBe("docu- ment");
    expect(r.hyphensRejoined).toBe(0);
  });

  it("rejoins without the separator even when the separator is a comma", () => {
    expect(removeLineBreaks("docu-\nment\nnext", { ...all, separator: ", " }).output).toBe(
      "document, next",
    );
  });
});

describe("lists", () => {
  it("keeps list items on their own lines and joins their wrapped lines", () => {
    const text = "Steps:\n1. Open the\nfile\n2. Copy it\n- one\n• two\nwraps here\na) three";
    const r = removeLineBreaks(text);
    expect(r.output).toBe(
      "Steps:\n1. Open the file\n2. Copy it\n- one\n• two wraps here\na) three",
    );
    expect(r.listItems).toBe(5);
  });

  it("puts Russian dialogue lines on their own lines", () => {
    expect(removeLineBreaks("— Привет,\n— сказал он.").output).toBe("— Привет,\n— сказал он.");
  });

  it("does not take an initial or a year for a list marker", () => {
    expect(removeLineBreaks("written by\nA. Smith in\n2019. Then").output).toBe(
      "written by A. Smith in 2019. Then",
    );
  });

  it("joins list items too when lists are off or in 'all' mode", () => {
    expect(removeLineBreaks("1. a\n2. b", { keepLists: false }).output).toBe("1. a 2. b");
    expect(removeLineBreaks("1. a\n2. b", all).output).toBe("1. a 2. b");
    expect(removeLineBreaks("1. a\n2. b", all).listItems).toBe(0);
  });
});

describe("spaces", () => {
  it("collapses runs of spaces and tabs when asked", () => {
    expect(removeLineBreaks("a  b\t\tc\nd", { collapseSpaces: true }).output).toBe("a b c d");
    expect(removeLineBreaks("a  b\nd").output).toBe("a  b d");
  });
});

describe("large input", () => {
  it("handles 200,000 lines in linear time", () => {
    const text = "word word word docu-\nment\n".repeat(100_000);
    const t0 = performance.now();
    const r = removeLineBreaks(text);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.inputLines).toBe(200_000);
    expect(r.hyphensRejoined).toBe(100_000);
    expect(r.output.startsWith("word word word document word")).toBe(true);
  });

  it("handles one 2 MB word without slowing down", () => {
    const word = "a".repeat(1_000_000);
    const t0 = performance.now();
    const r = removeLineBreaks(`${word}-\n${word}`);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.output.length).toBe(2_000_000);
    expect(r.hyphensRejoined).toBe(1);
  });
});
