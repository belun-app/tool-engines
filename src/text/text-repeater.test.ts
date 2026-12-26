import { describe, expect, it } from "vitest";
import {
  MAX_NUMBER_START,
  MAX_OUTPUT_CHARACTERS,
  MAX_REPETITIONS,
  expandEscapes,
  numberLabel,
  repeatText,
} from "./text-repeater.js";

describe("expandEscapes", () => {
  it("expands \\n, \\r, \\t and \\\\ and leaves other escapes alone", () => {
    expect(expandEscapes("a\\nb\\tc\\rd\\\\e\\qf")).toBe("a\nb\tc\rd\\e\\qf");
  });
});

describe("repeatText", () => {
  it("returns the empty result for empty input or an invalid count", () => {
    const empty = {
      text: "",
      repetitions: 0,
      characters: 0,
      charactersNoSpaces: 0,
      words: 0,
      lines: 0,
      truncated: false,
      capped: false,
      target: 0,
      partial: 0,
      shortBy: 0,
      nextWidth: 0,
    };
    expect(repeatText("", { count: 5 })).toEqual(empty);
    for (const count of [0, -3, Number.NaN, Number.POSITIVE_INFINITY, 0.9]) {
      expect(repeatText("x", { count })).toEqual(empty);
    }
  });

  it("repeats with no separator by default", () => {
    const r = repeatText("ab", { count: 3 });
    expect(r.text).toBe("ababab");
    expect(r.repetitions).toBe(3);
    expect(r.characters).toBe(6);
    expect(r.words).toBe(1);
    expect(r.lines).toBe(1);
  });

  it("floors fractional counts", () => {
    expect(repeatText("a", { count: 2.9 }).repetitions).toBe(2);
  });

  it("expands an escaped newline separator into real line breaks", () => {
    const r = repeatText("hi there", { count: 3, separator: "\\n" });
    expect(r.text).toBe("hi there\nhi there\nhi there");
    expect(r.lines).toBe(3);
    expect(r.words).toBe(6);
    // 3 * 7 non-space chars
    expect(r.charactersNoSpaces).toBe(21);
  });

  it("numbers each copy", () => {
    expect(repeatText("x", { count: 3, separator: ", ", numbered: true }).text).toBe(
      "1. x, 2. x, 3. x",
    );
  });

  it("adds a trailing separator only when asked and the separator is non-empty", () => {
    expect(repeatText("a", { count: 2, separator: "-", trailingSeparator: true }).text).toBe(
      "a-a-",
    );
    expect(repeatText("a", { count: 2, trailingSeparator: true }).text).toBe("aa");
  });

  it("repeats Cyrillic and emoji", () => {
    expect(repeatText("Да👍", { count: 2, separator: " " }).text).toBe("Да👍 Да👍");
  });

  it("clamps the count to MAX_REPETITIONS", () => {
    const r = repeatText("a", { count: MAX_REPETITIONS * 2 });
    expect(r.repetitions).toBe(MAX_REPETITIONS);
    expect(r.text.length).toBe(MAX_REPETITIONS);
    expect(r.truncated).toBe(false);
    expect(r.capped).toBe(true);
    expect(repeatText("a", { count: MAX_REPETITIONS }).capped).toBe(false);
  });

  it("stops at MAX_OUTPUT_CHARACTERS and flags truncation (no trailing separator then)", () => {
    // 1000-char chunk, no separator: exactly 2000 copies fit in 2,000,000 chars
    const input = "x".repeat(1000);
    const r = repeatText(input, { count: 3000, separator: "", trailingSeparator: true });
    expect(r.repetitions).toBe(MAX_OUTPUT_CHARACTERS / 1000);
    expect(r.characters).toBe(MAX_OUTPUT_CHARACTERS);
    expect(r.truncated).toBe(true);
  });
});

describe("numbering", () => {
  it("formats the three number styles with optional zero padding", () => {
    expect(numberLabel(7, 1)).toBe("7. ");
    expect(numberLabel(7, 2, "paren")).toBe("07) ");
    expect(numberLabel(7, 3, "hash")).toBe("#007 ");
    expect(numberLabel(12, 1, "numero")).toBe("№12 ");
    expect(
      repeatText("x", { count: 2, separator: " ", numbered: true, numberStyle: "numero" }).text,
    ).toBe("№1 x №2 x");
    // an unknown style falls back to "1. "
    expect(repeatText("x", { count: 1, numbered: true, numberStyle: "roman" as never }).text).toBe(
      "1. x",
    );
  });

  it("starts from a chosen number", () => {
    expect(repeatText("x", { count: 3, separator: " ", numbered: true, numberStart: 9 }).text).toBe(
      "9. x 10. x 11. x",
    );
    expect(repeatText("x", { count: 2, numbered: true, numberStart: 0, separator: " " }).text).toBe(
      "0. x 1. x",
    );
  });

  it("pads every number to the width of the last one", () => {
    const r = repeatText("x", { count: 12, separator: "\\n", numbered: true, numberPad: true });
    const lines = r.text.split("\n");
    expect(lines[0]).toBe("01. x");
    expect(lines[9]).toBe("10. x");
    expect(lines[11]).toBe("12. x");
    // 98 … 101 crosses into three digits
    const s = repeatText("x", {
      count: 4,
      separator: " ",
      numbered: true,
      numberPad: true,
      numberStart: 98,
      numberStyle: "paren",
    });
    expect(s.text).toBe("098) x 099) x 100) x 101) x");
  });

  it("clamps a negative, huge or missing start", () => {
    expect(repeatText("x", { count: 1, numbered: true, numberStart: -5 }).text).toBe("0. x");
    expect(repeatText("x", { count: 1, numbered: true, numberStart: 1e15 }).text).toBe(
      `${MAX_NUMBER_START}. x`,
    );
    expect(repeatText("x", { count: 1, numbered: true, numberStart: Number.NaN }).text).toBe(
      "1. x",
    );
  });
});

describe("unit: characters (exact length)", () => {
  it("makes a string of exactly the requested length", () => {
    const r = repeatText("a", { count: 255, unit: "characters" });
    expect(r.text).toBe("a".repeat(255));
    expect(r.characters).toBe(255);
    expect(r.target).toBe(255);
    expect(r.repetitions).toBe(255);
    expect(r.partial).toBe(0);
  });

  it("cuts the last copy and reports how much of it is left", () => {
    // "hello " is 6 characters: 42 copies = 252 with separators, then "hel"
    const r = repeatText("hello", { count: 255, unit: "characters", separator: " " });
    expect(r.characters).toBe(255);
    expect(r.repetitions).toBe(42);
    expect(r.text.endsWith(" hel")).toBe(true);
    expect(r.partial).toBe(3);
  });

  it("counts separators and numbers in the length", () => {
    const r = repeatText("ab", { count: 10, unit: "characters", separator: ", " });
    expect(r.text).toBe("ab, ab, ab");
    expect(r.repetitions).toBe(3);
    const n = repeatText("x", { count: 11, unit: "characters", separator: " ", numbered: true });
    expect(n.text).toBe("1. x 2. x 3");
    expect(n.characters).toBe(11);
  });

  it("never splits an emoji in half and says how short the result is", () => {
    const r = repeatText("🎉", { count: 255, unit: "characters" });
    expect(r.characters).toBe(254);
    expect(r.shortBy).toBe(1);
    expect(r.nextWidth).toBe(2);
    expect(r.repetitions).toBe(127);
    expect(r.text).toBe("🎉".repeat(127));
    expect(repeatText("🎉", { count: 254, unit: "characters" }).shortBy).toBe(0);
  });

  it("never cuts a joined emoji, a flag or an accented letter between its parts", () => {
    const family = "👨‍👩‍👧"; // 8 UTF-16 units
    for (const count of [10, 11, 15]) {
      const r = repeatText(family, { count, unit: "characters" });
      expect(r.text).toBe(family);
      expect(r.shortBy).toBe(count - 8);
      expect(r.nextWidth).toBe(8);
    }
    const flag = repeatText("🇷🇺", { count: 6, unit: "characters" });
    expect(flag.text).toBe("🇷🇺");
    expect(flag.shortBy).toBe(2);
    expect(flag.nextWidth).toBe(4);
    const accent = repeatText("e\u0301", { count: 3, unit: "characters" });
    expect(accent.text).toBe("e\u0301");
    expect(accent.shortBy).toBe(1);
    // A separator is cut on the same boundaries: CR LF stays together.
    const crlf = repeatText("ab", { count: 3, unit: "characters", separator: "\\r\\n" });
    expect(crlf.text).toBe("ab");
    expect(crlf.shortBy).toBe(1);
    expect(crlf.nextWidth).toBe(2);
    // Plain text still fills the target exactly.
    expect(repeatText(family, { count: 16, unit: "characters" }).shortBy).toBe(0);
  });

  it("settles the zero-pad width for the number of copies that fit", () => {
    // "01. x" is 5 characters; 12 copies with "\n" make 12*5 + 11 = 71
    const r = repeatText("x", {
      count: 71,
      unit: "characters",
      separator: "\\n",
      numbered: true,
      numberPad: true,
    });
    const lines = r.text.split("\n");
    expect(lines).toHaveLength(12);
    expect(lines[0]).toBe("01. x");
    expect(lines[11]).toBe("12. x");
    expect(r.characters).toBe(71);
  });

  it("does not pad when no two-digit number fits", () => {
    // "1. x" … "9. x" is 36 characters; "01. x" … "08. x" would be 40 with a pointless zero.
    const r = repeatText("x", { count: 40, unit: "characters", numbered: true, numberPad: true });
    expect(r.characters).toBe(40);
    // The whole copies set the width; the cut copy shows the start of "10. x".
    expect(r.text).toBe("1. x2. x3. x4. x5. x6. x7. x8. x9. x10. ");
    expect(r.repetitions).toBe(9);
    expect(r.partial).toBe(4);
  });

  it("caps the target at MAX_OUTPUT_CHARACTERS", () => {
    const r = repeatText("ab", { count: MAX_OUTPUT_CHARACTERS + 5, unit: "characters" });
    expect(r.characters).toBe(MAX_OUTPUT_CHARACTERS);
    expect(r.capped).toBe(true);
    expect(r.target).toBe(MAX_OUTPUT_CHARACTERS);
  });

  it("ignores the trailing separator and the line scope", () => {
    const r = repeatText("a\nb", {
      count: 7,
      unit: "characters",
      scope: "lines",
      separator: "-",
      trailingSeparator: true,
    });
    expect(r.text).toBe("a\nb-a\nb");
  });
});

describe("scope: lines (each line in place)", () => {
  it("repeats every line and keeps the line order", () => {
    const r = repeatText("apple\npear", { count: 3, scope: "lines", separator: ", " });
    expect(r.text).toBe("apple, apple, apple\npear, pear, pear");
    expect(r.repetitions).toBe(6);
    expect(r.lines).toBe(2);
  });

  it("with a new line separator duplicates rows for a sheet", () => {
    const r = repeatText("A\r\nB", { count: 2, scope: "lines", separator: "\\n" });
    expect(r.text).toBe("A\nA\nB\nB");
  });

  it("keeps empty lines empty and restarts numbering on each line", () => {
    const r = repeatText("a\n\nb", { count: 2, scope: "lines", separator: " ", numbered: true });
    expect(r.text).toBe("1. a 2. a\n\n1. b 2. b");
    expect(r.repetitions).toBe(4);
  });

  it("applies the trailing separator to every line", () => {
    expect(
      repeatText("a\nb", { count: 2, scope: "lines", separator: ";", trailingSeparator: true })
        .text,
    ).toBe("a;a;\nb;b;");
  });

  it("stops at MAX_OUTPUT_CHARACTERS across lines", () => {
    const line = "y".repeat(1000);
    const r = repeatText(`${line}\n${line}`, { count: 1500, scope: "lines" });
    expect(r.truncated).toBe(true);
    expect(r.characters).toBeLessThanOrEqual(MAX_OUTPUT_CHARACTERS);
    // first line: 1500 copies = 1,500,000; newline; second line: 499 copies fit
    expect(r.repetitions).toBe(1999);
  });
});
