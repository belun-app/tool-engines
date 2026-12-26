import { describe, expect, it } from "vitest";
import { compareNumbers, detectDecimalMark, firstNumber, sortLines } from "./text-line-sorter.js";

const out = (text: string, o: Parameters<typeof sortLines>[1]) => sortLines(text, o).output;

describe("sortLines", () => {
  it("returns the empty result for empty input", () => {
    expect(sortLines("", { mode: "alpha-asc" })).toEqual({
      output: "",
      inputLines: 0,
      outputLines: 0,
      duplicatesRemoved: 0,
      emptyRemoved: 0,
      withoutNumber: 0,
      decimalMark: null,
    });
  });

  it("sorts alphabetically, case-insensitive by default", () => {
    expect(out("banana\nApple\ncherry", { mode: "alpha-asc" })).toBe("Apple\nbanana\ncherry");
    expect(out("banana\nApple\ncherry", { mode: "alpha-desc" })).toBe("cherry\nbanana\nApple");
  });

  it("sorts Cyrillic alphabetically", () => {
    expect(out("яблоко\nабрикос\nвишня", { mode: "alpha-asc" })).toBe("абрикос\nвишня\nяблоко");
  });

  it("sorts by length with alphabetical tie-break", () => {
    expect(out("ccc\nb\naa\nbb", { mode: "length-asc" })).toBe("b\naa\nbb\nccc");
    expect(out("ccc\nb\naa\nbb", { mode: "length-desc" })).toBe("ccc\naa\nbb\nb");
  });

  it("sorts numerically by the first number, lines without numbers last in both directions", () => {
    const text = "item 10\nnone\nitem 2\nitem -1.5\nitem 1,75";
    expect(out(text, { mode: "numeric-asc" })).toBe("item -1.5\nitem 1,75\nitem 2\nitem 10\nnone");
    expect(out(text, { mode: "numeric-desc" })).toBe("item 10\nitem 2\nitem 1,75\nitem -1.5\nnone");
  });

  it("reverses line order", () => {
    expect(out("1\n3\n2", { mode: "reverse" })).toBe("2\n3\n1");
  });

  it("removes duplicates case-insensitively unless caseSensitive", () => {
    const r = sortLines("a\nA\nb\na", { mode: "alpha-asc", removeDuplicates: true });
    expect(r.output).toBe("a\nb");
    expect(r.duplicatesRemoved).toBe(2);
    const cs = sortLines("a\nA\nb\na", {
      mode: "alpha-asc",
      removeDuplicates: true,
      caseSensitive: true,
    });
    expect(cs.duplicatesRemoved).toBe(1);
    expect(cs.outputLines).toBe(3);
  });

  it("trims lines and removes empty ones, counting them", () => {
    const r = sortLines("  b \r\n\n   \na", {
      mode: "alpha-asc",
      trimLines: true,
      removeEmpty: true,
    });
    expect(r.output).toBe("a\nb");
    expect(r.inputLines).toBe(4);
    expect(r.emptyRemoved).toBe(2);
    expect(r.outputLines).toBe(2);
  });

  it("falls back to alphabetical for an unknown mode", () => {
    expect(out("b\na", { mode: "bogus" as never })).toBe("a\nb");
  });

  it("sorts alphabetically ascending when options are left out", () => {
    expect(sortLines("b\na\nc").output).toBe("a\nb\nc");
    expect(sortLines("b\na", {}).output).toBe("a\nb");
  });

  it("returns the empty result for non-string input", () => {
    for (const bad of [undefined, null, 42, ["a"]]) {
      expect(sortLines(bad as unknown as string).outputLines).toBe(0);
    }
  });

  it("compares letters by the given locale", () => {
    // Swedish puts ä after z; German sorts it with a.
    expect(out("ä\nz\na", { mode: "alpha-asc", locale: "sv" })).toBe("a\nz\nä");
    expect(out("ä\nz\na", { mode: "alpha-asc", locale: "de" })).toBe("a\nä\nz");
  });

  it("falls back to the default locale for an invalid locale tag", () => {
    expect(out("b\na", { mode: "alpha-asc", locale: "not a locale!" })).toBe("a\nb");
  });

  it("reads grouped thousands: 1,000 and 1 000 and 1.000.000 are one number each", () => {
    const en = "1,000\n999\n1,500\n20";
    expect(out(en, { mode: "numeric-asc", defaultDecimalMark: "." })).toBe("20\n999\n1,000\n1,500");
    const ru = "1 000\n999\n1.000.000\n20";
    expect(out(ru, { mode: "numeric-asc", defaultDecimalMark: "," })).toBe(
      "20\n999\n1 000\n1.000.000",
    );
    expect(out(ru, { mode: "numeric-asc" })).toBe("20\n999\n1 000\n1.000.000");
    const nbsp = "1\u00a0500 ₽\n1\u202f200 ₽\n300 ₽";
    expect(out(nbsp, { mode: "numeric-asc" })).toBe("300 ₽\n1\u202f200 ₽\n1\u00a0500 ₽");
    expect(out("1'200 CHF\n950 CHF", { mode: "numeric-asc" })).toBe("950 CHF\n1'200 CHF");
  });

  it("does not take a hyphen inside a word or a date for a minus sign", () => {
    expect(out("item-10\nitem-2\nitem-9", { mode: "numeric-asc" })).toBe("item-2\nitem-9\nitem-10");
    expect(out("-5\nx -3\n(−7)\n2", { mode: "numeric-asc" })).toBe("(−7)\n-5\nx -3\n2");
  });

  it("compares integers longer than 16 digits exactly", () => {
    const text = "12345678901234567890\n12345678901234567891\n5";
    expect(out(text, { mode: "numeric-desc" })).toBe(
      "12345678901234567891\n12345678901234567890\n5",
    );
    expect(out("-12345678901234567891\n-12345678901234567890", { mode: "numeric-asc" })).toBe(
      "-12345678901234567891\n-12345678901234567890",
    );
  });

  it("reads the decimal mark from the list, or uses the given one", () => {
    expect(detectDecimalMark(["1,5 kg", "2,25 kg"])).toBe(",");
    expect(detectDecimalMark(["1.5", "1,000.25"])).toBe(".");
    expect(detectDecimalMark(["1,000", "2,000"], ",")).toBe(",");
    expect(detectDecimalMark(["1,000", "2,000"], ".")).toBe(".");
    const r = sortLines("1,5\n1,25\n10", { mode: "numeric-asc" });
    expect(r.output).toBe("1,25\n1,5\n10");
    expect(r.decimalMark).toBe(",");
    expect(sortLines("1,500\n2", { mode: "numeric-asc", decimalMark: "," }).output).toBe(
      "1,500\n2",
    );
    expect(sortLines("1,500\n2", { mode: "numeric-asc", decimalMark: "." }).output).toBe(
      "2\n1,500",
    );
  });

  it("parses and compares numbers exactly", () => {
    expect(firstNumber("price: 1 234,50 руб.", ",")).toEqual({
      negative: false,
      int: "1234",
      frac: "5",
    });
    expect(firstNumber("no digits")).toBeNull();
    expect(firstNumber("-0.0")).toEqual({ negative: false, int: "", frac: "" });
    const n = (s: string) => firstNumber(s) ?? { negative: false, int: "", frac: "" };
    expect(compareNumbers(n("0.5"), n("0.25"))).toBeGreaterThan(0);
    expect(compareNumbers(n("-2"), n("-10"))).toBeGreaterThan(0);
    expect(compareNumbers(n("007"), n("7"))).toBe(0);
  });

  it("counts lines without a number and keeps them below the rest", () => {
    const r = sortLines("b\n3\na\n1", { mode: "numeric-desc" });
    expect(r.output).toBe("3\n1\na\nb");
    expect(r.withoutNumber).toBe(2);
  });

  it("ignores one line break at the end of the input", () => {
    const r = sortLines("b\na\n", { mode: "alpha-asc" });
    expect(r.output).toBe("a\nb");
    expect(r.inputLines).toBe(2);
    expect(sortLines("b\na\n\n").inputLines).toBe(3);
    expect(sortLines("b\ra").output).toBe("a\nb");
  });

  it("sorts file names and versions in natural order", () => {
    const text = "file10.txt\nfile2.txt\nFile1.txt\nv1.10\nv1.9";
    expect(out(text, { mode: "natural-asc", locale: "en" })).toBe(
      "File1.txt\nfile2.txt\nfile10.txt\nv1.9\nv1.10",
    );
    expect(out("img2\nimg10\nimg1", { mode: "natural-desc", locale: "en" })).toBe(
      "img10\nimg2\nimg1",
    );
  });

  it("puts Cyrillic before Latin and Ё with Е by Russian rules", () => {
    const text = "Smith\nЕжов\nАбрамов\nЁлкин\nZeta\nЕлисеев";
    expect(out(text, { mode: "alpha-asc", locale: "ru" })).toBe(
      "Абрамов\nЕжов\nЕлисеев\nЁлкин\nSmith\nZeta",
    );
    expect(out("Абрамов\nSmith", { mode: "alpha-asc", locale: "en" })).toBe("Smith\nАбрамов");
  });

  it("keeps the input order of lines that differ only in case", () => {
    expect(out("b\nApple\napple", { mode: "alpha-asc", locale: "en" })).toBe("Apple\napple\nb");
    expect(out("b\napple\nApple", { mode: "alpha-asc", locale: "en" })).toBe("apple\nApple\nb");
  });

  it("shuffles every line exactly once with the given random source", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i}`);
    const r = sortLines(lines.join("\n"), { mode: "shuffle", random });
    const shuffled = r.output.split("\n");
    expect(shuffled).not.toEqual(lines);
    expect([...shuffled].sort()).toEqual([...lines].sort());
    expect(sortLines("a\nb", { mode: "shuffle", random: () => Number.NaN }).outputLines).toBe(2);
  });

  it("sorts 50,000 lines without stalling the page", () => {
    const lines = Array.from({ length: 50_000 }, (_, i) => `item ${(i * 7919) % 50_000} name`);
    const text = lines.join("\n");
    for (const mode of ["alpha-asc", "numeric-asc", "natural-asc", "length-desc"] as const) {
      const t = performance.now();
      const r = sortLines(text, { mode, locale: "en" });
      expect(r.outputLines).toBe(50_000);
      expect(performance.now() - t).toBeLessThan(4000);
    }
  });

  it("sorts words separated by commas, semicolons or spaces into one line", () => {
    expect(out("вишня, банан,яблоко,\nабрикос", { separator: "comma", locale: "ru" })).toBe(
      "абрикос, банан, вишня, яблоко",
    );
    expect(out("c; a;b", { separator: "semicolon" })).toBe("a; b; c");
    const r = sortLines("  dog cat\tant  \n bee ", { separator: "space", locale: "en" });
    expect(r.output).toBe("ant bee cat dog");
    expect(r.inputLines).toBe(4);
    expect(out("b\na", { separator: "bogus" as never })).toBe("a\nb");
    expect(out(" , ,", { separator: "comma" })).toBe("");
  });
});
