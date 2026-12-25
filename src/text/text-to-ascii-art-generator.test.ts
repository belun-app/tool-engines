import { describe, expect, it } from "vitest";
import {
  ASCII_ART_FONTS,
  DEFAULT_FONT,
  MAX_INPUT_LENGTH,
  generateAsciiArt,
} from "./text-to-ascii-art-generator.js";

// The 5x7 grids for H and I as drawn in the engine's Pixel table.
const H = ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"];
const I = [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."];

/** Independent reference renderer for the Pixel font (no shadow / lean). */
function render(glyphs: string[][], spacing: number, scale: number, fill: string): string[] {
  return Array.from({ length: 7 }, (_, r) =>
    glyphs
      .map((g) => [...g[r]].map((cell) => (cell === "#" ? fill : " ").repeat(scale)).join(""))
      .join(" ".repeat(spacing))
      .trimEnd(),
  );
}

/** Leading blanks of a row. */
const indent = (row: string) => row.length - row.trimStart().length;

// `figlet "Hello World"` and `figlet -f slant "Hello World"` (FIGlet 2.2.5), trailing blanks
// trimmed. The engine must reproduce the command's layout, smushing included.
const FIGLET_STANDARD_HELLO = [
  " _   _      _ _        __        __         _     _",
  "| | | | ___| | | ___   \\ \\      / /__  _ __| | __| |",
  "| |_| |/ _ \\ | |/ _ \\   \\ \\ /\\ / / _ \\| '__| |/ _` |",
  "|  _  |  __/ | | (_) |   \\ V  V / (_) | |  | | (_| |",
  "|_| |_|\\___|_|_|\\___/     \\_/\\_/ \\___/|_|  |_|\\__,_|",
  "",
];
const FIGLET_SLANT_HELLO = [
  "    __  __     ____         _       __           __    __",
  "   / / / /__  / / /___     | |     / /___  _____/ /___/ /",
  "  / /_/ / _ \\/ / / __ \\    | | /| / / __ \\/ ___/ / __  /",
  " / __  /  __/ / / /_/ /    | |/ |/ / /_/ / /  / / /_/ /",
  "/_/ /_/\\___/_/_/\\____/     |__/|__/\\____/_/  /_/\\__,_/",
  "",
];

describe("font catalogue", () => {
  it("lists four FIGlet fonts and Pixel with heights and capabilities", () => {
    expect(DEFAULT_FONT).toBe("standard");
    expect(ASCII_ART_FONTS.map((f) => f.id)).toEqual([
      "standard",
      "slant",
      "big",
      "small",
      "pixel",
    ]);
    const byId = Object.fromEntries(ASCII_ART_FONTS.map((f) => [f.id, f]));
    expect(byId.standard).toMatchObject({ height: 6, fillable: false, cyrillic: false });
    expect(byId.big.height).toBe(8);
    expect(byId.small.height).toBe(5);
    expect(byId.pixel).toMatchObject({ height: 7, fillable: true, cyrillic: true });
    for (const font of ASCII_ART_FONTS) expect(font.lowercase).toBe(true);
  });
});

describe("FIGlet fonts", () => {
  it("lays Standard out exactly as the figlet command does, lowercase kept", () => {
    const r = generateAsciiArt("Hello World");
    expect(r.lines).toEqual(FIGLET_STANDARD_HELLO);
    expect(r.unsupported).toEqual([]);
  });

  it("lays Slant out exactly as figlet -f slant does", () => {
    expect(generateAsciiArt("Hello World", { font: "slant" }).lines).toEqual(FIGLET_SLANT_HELLO);
  });

  it("does not fold lowercase into capitals", () => {
    for (const font of ["standard", "slant", "big", "small", "pixel"]) {
      expect(generateAsciiArt("a", { font }).text).not.toBe(generateAsciiArt("A", { font }).text);
    }
  });

  it("draws the whole printable ASCII set, symbols included", () => {
    let ascii = "";
    for (let code = 33; code <= 126; code++) ascii += String.fromCharCode(code);
    for (const font of ["standard", "slant", "big", "small"]) {
      const r = generateAsciiArt(ascii, { font });
      expect(r.unsupported).toEqual([]);
    }
    const at = generateAsciiArt("@", { font: "standard" });
    expect(at.lines.join("").trim()).not.toBe("");
  });

  it("draws Latin-1 letters and falls back to the plain letter for other accents", () => {
    const tilde = generateAsciiArt("Ñ", { font: "standard" });
    expect(tilde.unsupported).toEqual([]);
    expect(tilde.text).not.toBe(generateAsciiArt("N", { font: "standard" }).text);
    const o = generateAsciiArt("ő", { font: "big" });
    expect(o.unsupported).toEqual([]);
    expect(o.text).toBe(generateAsciiArt("o", { font: "big" }).text);
  });

  it("reports Cyrillic as unsupported in the FIGlet fonts", () => {
    expect(generateAsciiArt("Я€😀Я", { font: "standard" }).unsupported).toEqual(["Я", "€", "😀"]);
  });

  it("uses fitting plus the given blank columns when letter spacing is set", () => {
    const smushed = generateAsciiArt("ll").width;
    const touching = generateAsciiArt("ll", { letterSpacing: 0 }).width;
    const apart = generateAsciiArt("ll", { letterSpacing: 3 }).width;
    // Smushing merges the two touching bars into one column; fitting keeps both.
    expect(touching).toBe(smushed + 1);
    expect(apart).toBe(touching + 3);
  });

  it("ignores the Pixel options", () => {
    expect(generateAsciiArt("Hi", { fill: "@", effect: "shadow", size: "small" }).text).toBe(
      generateAsciiArt("Hi").text,
    );
  });
});

describe("Pixel font", () => {
  it("returns an empty result for empty or whitespace input", () => {
    expect(generateAsciiArt("  \n\t ", { font: "pixel" })).toEqual({
      text: "",
      lines: [],
      width: 0,
      height: 0,
      font: "pixel",
      fontName: "Pixel",
      unsupported: [],
      truncated: false,
    });
  });

  it("falls back to the standard font for an unknown id", () => {
    expect(generateAsciiArt("A", { font: "nope" }).font).toBe("standard");
  });

  it("renders the small size at single scale with a one-column gap", () => {
    const r = generateAsciiArt("HI", { font: "pixel", size: "small", fill: "#" });
    expect(r.lines).toEqual(render([H, I], 1, 1, "#"));
    expect(r.height).toBe(7);
    expect(r.width).toBe(10);
    expect(r.text).toBe(r.lines.join("\n"));
  });

  it("renders the large size at double scale in █ by default", () => {
    expect(generateAsciiArt("I", { font: "pixel" }).lines).toEqual(render([I], 2, 2, "█"));
  });

  it("uses the first visible character of a custom fill", () => {
    expect(generateAsciiArt("I", { font: "pixel", fill: "@x" }).lines).toEqual(
      render([I], 2, 2, "@"),
    );
    expect(generateAsciiArt("I", { font: "pixel", fill: " " }).lines).toEqual(
      render([I], 2, 2, "█"),
    );
  });

  it("keeps the old pixel font ids working", () => {
    expect(generateAsciiArt("HI", { font: "mini" }).lines).toEqual(render([H, I], 1, 1, "#"));
    expect(generateAsciiArt("I", { font: "banner" }).lines).toEqual(render([I], 2, 2, "#"));
    expect(generateAsciiArt("I", { font: "stars" }).lines).toEqual(render([I], 2, 2, "*"));
    expect(generateAsciiArt("I", { font: "block" }).font).toBe("pixel");
    expect(generateAsciiArt("I", { font: "shadow" }).height).toBe(8);
  });

  it("clamps letter spacing to 0..10", () => {
    const opts = { font: "pixel", size: "small" as const, fill: "#" };
    expect(generateAsciiArt("II", { ...opts, letterSpacing: 0 }).lines).toEqual(
      render([I, I], 0, 1, "#"),
    );
    // 5 + 10 + " ###" (4) = 19
    expect(generateAsciiArt("II", { ...opts, letterSpacing: 50 }).width).toBe(19);
    expect(generateAsciiArt("II", { ...opts, letterSpacing: -5 }).width).toBe(9);
  });

  it("adds a drop-shadow row and column for the shadow effect", () => {
    const r = generateAsciiArt("I", { font: "pixel", effect: "shadow" });
    expect(r.height).toBe(8);
    expect(r.lines[0]).not.toContain("░");
    expect(r.lines[7]).toContain("░");
    expect(r.lines[7]).not.toContain("█");
  });

  it("leans the lean effect: top row shifted by height-1 = 6 columns", () => {
    const r = generateAsciiArt("I", { font: "pixel", effect: "lean" });
    // ".###." at scale 2 starts with 2 blank columns; row 0 gets +6, row 6 gets +0
    expect(indent(r.lines[0])).toBe(8);
    expect(indent(r.lines[6])).toBe(2);
  });

  it("draws Cyrillic in both cases, aliasing look-alike letters", () => {
    const small = { font: "pixel", size: "small" as const, fill: "#" };
    expect(generateAsciiArt("Н", small).lines).toEqual(render([H], 1, 1, "#"));
    const word = generateAsciiArt("Привет, мир", small);
    expect(word.unsupported).toEqual([]);
    expect(generateAsciiArt("я", small).text).not.toBe(generateAsciiArt("Я", small).text);
    expect(generateAsciiArt("ё", small).text).not.toBe(generateAsciiArt("е", small).text);
  });

  it("falls back to the plain letter for accented Latin", () => {
    const r = generateAsciiArt("É", { font: "pixel" });
    expect(r.unsupported).toEqual([]);
    expect(r.text).toBe(generateAsciiArt("E", { font: "pixel" }).text);
  });

  it("reports unsupported characters once, in input order", () => {
    expect(generateAsciiArt("€😀€", { font: "pixel" }).unsupported).toEqual(["€", "😀"]);
  });

  it("separates input lines with a blank gap row", () => {
    const r = generateAsciiArt("I\nI", { font: "pixel", size: "small" });
    expect(r.height).toBe(15);
    expect(r.lines[7]).toBe("");
  });
});

describe("alignment", () => {
  /**
   * Each banner line must move as one block: every row of an aligned band equals the
   * left-aligned row shifted by the same number of columns. `band` is the rows per banner
   * line including the gap row after it.
   */
  function expectBlockShift(
    text: string,
    options: Parameters<typeof generateAsciiArt>[1],
    band: number,
  ) {
    const left = generateAsciiArt(text, { ...options, align: "left" }).lines;
    for (const align of ["center", "right"] as const) {
      const moved = generateAsciiArt(text, { ...options, align }).lines;
      expect(moved).toHaveLength(left.length);
      const shifts = new Map<number, Set<number>>();
      moved.forEach((row, i) => {
        if (!left[i].trim()) {
          expect(row).toBe("");
          return;
        }
        const shift = row.length - left[i].length;
        expect(row.slice(shift)).toBe(left[i]);
        expect(row.slice(0, shift).trim()).toBe("");
        const index = Math.floor(i / band);
        shifts.set(index, (shifts.get(index) ?? new Set()).add(shift));
      });
      for (const set of shifts.values()) expect([...set]).toHaveLength(1);
    }
  }

  it("shifts every row of a Standard banner line by the same amount (COOL / SO)", () => {
    expectBlockShift("COOL\nSO", { font: "standard" }, 6);
    const right = generateAsciiArt("COOL\nSO", { font: "standard", align: "right" });
    // The SO band ends flush with the COOL band.
    const coolWidth = Math.max(...right.lines.slice(0, 6).map((row) => row.length));
    const soWidth = Math.max(...right.lines.slice(6).map((row) => row.length));
    expect(soWidth).toBe(coolWidth);
  });

  it("shifts every row of a Pixel banner line by the same amount (SOLO / OK)", () => {
    expectBlockShift("SOLO\nOK", { font: "pixel" }, 8);
    expectBlockShift("SOLO\nOK", { font: "pixel", effect: "shadow" }, 9);
    expectBlockShift("Big\nwords", { font: "big" }, 8);
  });

  it("centres the narrower band with the floor of half the spare columns", () => {
    const left = generateAsciiArt("I\nII", { font: "pixel", size: "small" });
    const center = generateAsciiArt("I\nII", { font: "pixel", size: "small", align: "center" });
    // "I" band is 4 wide (" ###"), "II" band is 10 wide: spare 6 -> 3 on the left
    expect(center.lines[0]).toBe(`   ${left.lines[0]}`);
    expect(center.lines[1]).toBe(`   ${left.lines[1]}`);
  });
});

describe("layout", () => {
  it("draws borders around the padded body", () => {
    const r = generateAsciiArt("I", { font: "mini", border: "ascii" });
    // inner width 4 -> rule of 6 dashes
    expect(r.lines[0]).toBe("+------+");
    expect(r.lines[1]).toBe("|  ### |");
    expect(r.lines[2]).toBe("|   #  |");
    expect(r.lines.at(-1)).toBe("+------+");
    expect(r.height).toBe(9);
    expect(r.width).toBe(8);
    const dbl = generateAsciiArt("I", { font: "mini", border: "double" });
    expect(dbl.lines[0]).toBe("╔══════╗");
  });

  it("wraps at maxWidth on word boundaries and breaks overlong words", () => {
    // "AB" = 5+1+5 = 11 columns, fits; "AB CD" (29) does not
    const words = generateAsciiArt("AB CD", { font: "mini", maxWidth: 11 });
    expect(words.height).toBe(15);
    const long = generateAsciiArt("ABCD", { font: "mini", maxWidth: 11 });
    expect(long.height).toBe(15);
    expect(long.width).toBeLessThanOrEqual(11);
  });

  it("wraps FIGlet text measured after smushing", () => {
    const r = generateAsciiArt("Hello World", { maxWidth: 30 });
    expect(r.width).toBeLessThanOrEqual(30);
    expect(r.lines.slice(0, 6)).toEqual(generateAsciiArt("Hello").lines);
  });

  it("truncates input past MAX_INPUT_LENGTH", () => {
    const r = generateAsciiArt("I".repeat(MAX_INPUT_LENGTH + 1), { font: "mini" });
    expect(r.truncated).toBe(true);
    // 200 glyphs of 5 + 199 gaps, last glyph trimmed to 4 columns
    expect(r.width).toBe(200 * 5 + 199 - 1);
  });

  it("renders a long FIGlet line without freezing", () => {
    const started = performance.now();
    const r = generateAsciiArt("The quick brown fox ".repeat(10), { font: "big", maxWidth: 80 });
    expect(r.width).toBeLessThanOrEqual(80);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("expands tabs to two spaces", () => {
    expect(generateAsciiArt("I\tI", { font: "mini" }).width).toBe(
      generateAsciiArt("I  I", { font: "mini" }).width,
    );
  });
});
