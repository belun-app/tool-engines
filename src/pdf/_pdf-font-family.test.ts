import { describe, expect, it } from "vitest";
import { resolveGlyph } from "./_pdf-font-decode.js";
import type { FontDecoding } from "./_pdf-font-decode.js";
import { familyTable } from "./_pdf-font-family.js";

describe("familyTable", () => {
  it("reads MathTime's math italic: Greek at the codes its names give to accents, its own parentheses", () => {
    const mi = familyTable("YMKGSB+MT2MIT");
    // "ogonek", "CR", "DC2", "EM": α γ θ π; "equal" is the slash, "colon" the period.
    expect([11, 13, 18, 25].map((c) => mi?.get(c))).toEqual(["α", "γ", "θ", "π"]);
    expect([61, 58, 59].map((c) => mi?.get(c))).toEqual(["/", ".", ","]);
    expect([46, 47].map((c) => mi?.get(c))).toEqual(["(", ")"]);
    // Letters as Computer Modern's table writes them; the upright capitals past 127.
    expect([120, 65, 129, 131].map((c) => mi?.get(c))).toEqual(["x", "A", "Δ", "Λ"]);
    // The script and script-script sizes are the same font.
    expect(familyTable("MT2MIS")?.get(24)).toBe("ξ");
    expect(familyTable("MT2MIF")).toBe(mi);
  });

  it("reads MathTime's symbols, with the codes its data leaves out taken from CMSY", () => {
    const sy = familyTable("MT2SYT");
    expect([0, 2, 33, 41, 49, 50, 102, 103].map((c) => sy?.get(c))).toEqual([
      "−",
      "×",
      "→",
      "⇒",
      "∞",
      "∈",
      "{",
      "}",
    ]);
    // MathTime's own signs where CMSY has its calligraphic capitals.
    expect([67, 68, 73, 87].map((c) => sy?.get(c))).toEqual(["+", "=", ";", ":"]);
    expect(sy?.get(84)).toBeUndefined();
    // Not in the data: the composition ring as CMSY's 14, the prime of its prime.
    expect(sy?.get(14)).toBe("∘");
    expect(sy?.get(48)).toBe("′");
    expect(familyTable("MT2SYS")?.get(21)).toBe("≥");
  });

  it("reads MathTime's extension font, its sizes in CMEX's places and its own parenthesis pieces", () => {
    const ex = familyTable("MT2EXA");
    expect([0, 1, 16, 17, 20, 21, 104, 105].map((c) => ex?.get(c)).join("")).toBe("()()[][]");
    expect([82, 90, 88].map((c) => ex?.get(c))).toEqual(["∫", "∫", "∑"]);
    expect([56, 62, 58].map((c) => ex?.get(c))).toEqual(["⎛", "⎟", "⎝"]);
    expect(ex?.get(12)).toBe("|");
  });

  it("reads esint's integral signs at both sizes and lasy's symbols", () => {
    const esint = familyTable("ABCDEF+esint10");
    expect([1, 2, 3, 4, 13, 14].map((c) => esint?.get(c)).join("")).toBe("∫∫∬∬∯∯");
    expect(esint?.get(17)).toBeUndefined();
    const lasy = familyTable("LASY10");
    expect([0x32, 0x33, 0x3b, 0x01].map((c) => lasy?.get(c))).toEqual(["□", "◇", "⇝", "⊲"]);
    expect(familyTable("lasyb10")).toBe(lasy);
  });

  it("knows no other font", () => {
    for (const name of ["CMMI10", "MT2", "MT2MITX", "esintx", "LASY", "Times-Roman", ""])
      expect(familyTable(name)).toBeNull();
  });
});

describe("resolveGlyph with a family table", () => {
  const font = (name: string, toUnicode: Map<number, string>): FontDecoding => ({
    twoByte: false,
    toUnicode,
    family: familyTable(name),
    differences: null,
    builtin: null,
    embedded: null,
    base: "win",
    numbered: false,
  });

  it("reads the table before the ToUnicode map pdfTeX wrote from the glyph names", () => {
    // pdfTeX's map of MT2MIT: 0x0B "ogonek" → ˛, 0x20–0x7E as ASCII.
    const tu = new Map<number, string>([
      [0x0b, "˛"],
      [0x3d, "="],
    ]);
    const mi = font("MT2MIT", tu);
    expect(resolveGlyph(mi, 0x0b)).toEqual({ text: "α", source: "builtin" });
    expect(resolveGlyph(mi, 0x3d).text).toBe("/");
    // esint's integral read "ˆ" by its map.
    expect(resolveGlyph(font("esint10", new Map([[2, "ˆ"]])), 2).text).toBe("∫");
  });

  it("loses a code the table does not list, whatever the map says", () => {
    const sy = font("MT2SYT", new Map([[84, "T"]]));
    expect(resolveGlyph(sy, 84)).toEqual({ text: "", source: "none", lost: "unnamed" });
  });
});
