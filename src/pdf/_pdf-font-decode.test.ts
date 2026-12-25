import { describe, expect, it } from "vitest";
import {
  type FontDecoding,
  NO_DECODING,
  echoReadByNames,
  glyphNameToUnicode,
  namesAreCodes,
  resolveGlyph,
  symbolAreaChar,
  symbolAreaFont,
  symbolFont,
  winAnsiChar,
} from "./_pdf-font-decode.js";
import { fontPua } from "./_pdf-font-pua.js";

const font = (over: Partial<FontDecoding>): FontDecoding => ({ ...NO_DECODING, ...over });

describe("glyphNameToUnicode", () => {
  it("follows the AGL specification", () => {
    expect(glyphNameToUnicode("f_i")).toBe("fi");
    expect(glyphNameToUnicode("uniFB01")).toBe("ﬁ");
    expect(glyphNameToUnicode("sigma")).toBe("σ");
    expect(glyphNameToUnicode("a.sc")).toBe("a");
    expect(glyphNameToUnicode("Delta")).toBe("∆");
    expect(glyphNameToUnicode("asteriskmath")).toBe("∗");
    expect(glyphNameToUnicode("alpha")).toBe("α");
  });

  it("reads TeX names and their size variants", () => {
    expect(glyphNameToUnicode("circledot")).toBe("⊙");
    expect(glyphNameToUnicode("summationdisplay")).toBe("∑");
    expect(glyphNameToUnicode("parenleftBigg")).toBe("(");
  });

  it("reads Adobe's private-use small capitals as letters", () => {
    expect(glyphNameToUnicode("Asmall")).toBe("a");
    expect(glyphNameToUnicode("oneoldstyle")).toBe("1");
  });

  it("knows nothing of made-up names", () => {
    expect(glyphNameToUnicode("g123")).toBeNull();
    expect(glyphNameToUnicode("toString")).toBeNull();
    // Size and piece suffixes belong to symbols, not to letters.
    expect(glyphNameToUnicode("gex")).toBeNull();
    expect(glyphNameToUnicode("Cmid")).toBeNull();
    expect(glyphNameToUnicode("bracketleftex")).toBe("⎢");
  });

  it("reads the pieces of delimiters as Unicode's pieces, and some pieces as nothing", () => {
    expect(glyphNameToUnicode("parenlefttp")).toBe("⎛");
    expect(glyphNameToUnicode("bracerightbt")).toBe("⎭");
    expect(glyphNameToUnicode("radicalbt")).toBe("√");
    expect(glyphNameToUnicode("radicalvertex")).toBe("");
    expect(glyphNameToUnicode("radicaltp")).toBe("");
    expect(glyphNameToUnicode("radicalex")).toBe("");
    expect(glyphNameToUnicode("bracehtipdownleft")).toBe("");
  });

  it("reads uni and u names in lower-case hex as well", () => {
    expect(glyphNameToUnicode("uni00e9")).toBe("\u00e9");
    expect(glyphNameToUnicode("u1d400")).toBe("\u{1D400}");
  });
});

describe("resolveGlyph", () => {
  it("tries the sources per code, best first", () => {
    const f = font({
      toUnicode: new Map([[1, "A"]]),
      differences: new Map([
        [1, "B"],
        [2, "sigma"],
        [3, "g7"],
      ]),
      builtin: new Map([[3, "|"]]),
      embedded: new Map([[4, "x"]]),
    });
    expect(resolveGlyph(f, 1)).toEqual({ text: "A", source: "tounicode" });
    expect(resolveGlyph(f, 2)).toEqual({ text: "σ", source: "name" });
    expect(resolveGlyph(f, 3)).toEqual({ text: "|", source: "builtin" });
    expect(resolveGlyph(f, 4)).toEqual({ text: "x", source: "cmap" });
    expect(resolveGlyph(f, 5)).toEqual({ text: "", source: "none", lost: "unnamed" });
    // The base encoding, for a font with no built-in table of its own.
    expect(resolveGlyph({ ...f, builtin: null }, 0x41)).toEqual({ text: "A", source: "base" });
  });

  it("reads a sign whose ToUnicode tells its size by a variation selector as the sign", () => {
    const vs = (c: number) => String.fromCodePoint(c);
    const f = font({
      toUnicode: new Map([
        [1, `∑${vs(0xfe02)}`],
        [2, `(${vs(0xfe04)}`],
        [3, `ˆ${vs(0xfe01)}`],
        [4, `√${vs(0xfe0d)}x`],
        // Standardized sequences and a letter's selector stay.
        [5, `≨${vs(0xfe00)}`],
        [6, `↔${vs(0xfe0f)}`],
        [7, `辶${vs(0xfe01)}`],
      ]),
    });
    expect([1, 2, 3, 4].map((c) => resolveGlyph(f, c).text)).toEqual(["∑", "(", "ˆ", "√x"]);
    expect(resolveGlyph(f, 5).text).toBe(`≨${vs(0xfe00)}`);
    expect(resolveGlyph(f, 6).text).toBe(`↔${vs(0xfe0f)}`);
    expect(resolveGlyph(f, 7).text).toBe(`辶${vs(0xfe01)}`);
  });

  it("reads Adobe's private-use values as their AGL names read", () => {
    // Word with Symbol and pdfTeX write the AGL's private-use values of delimiter pieces, marks,
    // small capitals and old-style figures.
    const f = font({
      toUnicode: new Map([
        [0x38, String.fromCharCode(0xf8f1)],
        [0x39, String.fromCharCode(0xf8eb)],
        [0x3a, String.fromCharCode(0xf8e5)],
        [0x3b, String.fromCharCode(0xf6d9)],
        [0x3c, String.fromCharCode(0xf761)],
        [0x3d, String.fromCharCode(0xf731)],
      ]),
    });
    expect(resolveGlyph(f, 0x38)).toEqual({ text: "⎧", source: "tounicode" });
    expect(resolveGlyph(f, 0x39)).toEqual({ text: "⎛", source: "tounicode" });
    // The bar piece of a radical is no text, as by its name.
    expect(resolveGlyph(f, 0x3a)).toEqual({ text: "", source: "tounicode" });
    expect(resolveGlyph(f, 0x3b)).toEqual({ text: "©", source: "tounicode" });
    expect(resolveGlyph(f, 0x3c)).toEqual({ text: "a", source: "tounicode" });
    expect(resolveGlyph(f, 0x3d)).toEqual({ text: "1", source: "tounicode" });
    // The same values spelled as glyph names, or read from the font's own program.
    const named = font({
      differences: new Map([[0x38, "uniF8F1"]]),
      builtin: null,
      embedded: new Map([[0x39, String.fromCharCode(0xf8ee)]]),
    });
    expect(resolveGlyph(named, 0x38)).toEqual({ text: "⎧", source: "name" });
    expect(resolveGlyph(named, 0x39)).toEqual({ text: "⎡", source: "cmap" });
  });

  it("takes a private-use reading of the font's own program for no character", () => {
    // STIX names its calligraphic capitals uniE22D…: no source says what they are.
    const stix = font({ embedded: new Map([[0x41, String.fromCharCode(0xe22d)]]) });
    expect(resolveGlyph(stix, 0x41).source).toBe("none");
    // A symbol font keeps the glyph at that value, which it draws, when Word can be given it by
    // name; one with no name of its own cannot be: its glyph is lost.
    expect(resolveGlyph({ ...stix, base: "symbol", name: "Webdings" }, 0x41)).toEqual({
      text: "\ue22d",
      source: "private",
    });
    expect(resolveGlyph({ ...stix, base: "symbol", name: "F1" }, 0x41)).toEqual({
      text: "",
      source: "none",
      lost: "symbol",
    });
  });

  it("takes a private-use reading for no character", () => {
    // A private-use value outside Adobe's symbol pieces; the name is right.
    const piece = font({
      toUnicode: new Map([
        [0x38, String.fromCharCode(0xe001)],
        [0x7a, String.fromCharCode(0xf8ff)],
        [0x41, String.fromCharCode(0xe022)],
        [0xb7, String.fromCharCode(0xe0b7)],
      ]),
      differences: new Map([[0x38, "bracelefttp"]]),
    });
    expect(resolveGlyph(piece, 0x38)).toEqual({ text: "⎧", source: "name" });
    // Nothing else knows the code: unmapped, never the code's WinAnsi letter.
    expect(resolveGlyph(piece, 0x7a).source).toBe("none");
    expect(resolveGlyph(piece, 0x41).source).toBe("none");
    // A symbol font still has its base encoding.
    expect(resolveGlyph(piece, 0xb7).source).toBe("none");
    expect(resolveGlyph({ ...piece, base: "symbol" }, 0xb7)).toEqual({ text: "•", source: "base" });
  });

  it("reads Microsoft's symbol area by the Symbol encoding in a font with no name", () => {
    // A composite font whose ToUnicode gives U+F000 + the Symbol code (Word's SymbolMT, or a
    // font that does not name itself): each glyph id read as its Symbol character.
    const codes: [number, string][] = [
      [0xb1, "±"],
      [0xbb, "≈"],
      [0x6d, String.fromCharCode(0xb5)],
      [0xb4, "×"],
      // As the glyph names read: the ohm sign, the micro sign, the increment.
      [0x57, String.fromCharCode(0x2126)],
      [0x65, "ε"],
      [0x44, String.fromCharCode(0x2206)],
      [0x40, "≅"],
      [0x6e, "ν"],
    ];
    const toUnicode = new Map(codes.map(([c], i) => [i + 1, String.fromCharCode(0xf000 + c)]));
    for (const base of ["none", "win", "symbol"] as const) {
      const f = font({ twoByte: true, toUnicode, base });
      codes.forEach(([, text], i) => {
        expect(resolveGlyph(f, i + 1)).toEqual({ text, source: "base" });
      });
    }
    // The bullets of Word's lists keep their reading, also where Symbol has another sign.
    const bullets = font({
      toUnicode: new Map([
        [0xb7, String.fromCharCode(0xf0b7)],
        [0xa7, String.fromCharCode(0xf0a7)],
        [0xd8, String.fromCharCode(0xf0d8)],
      ]),
    });
    expect(resolveGlyph(bullets, 0xb7).text).toBe("•");
    expect(resolveGlyph(bullets, 0xa7).text).toBe("▪");
    expect(resolveGlyph(bullets, 0xd8).text).toBe("➢");
  });

  it("reads a symbol-area value by a source that names the code, else loses the glyph", () => {
    const f = font({
      toUnicode: new Map([
        [0x41, String.fromCharCode(0xf0b1)],
        [0x42, String.fromCharCode(0xf0f0)],
        [0x43, String.fromCharCode(0xf080)],
      ]),
      differences: new Map([[0x41, "minus"]]),
    });
    expect(resolveGlyph(f, 0x41)).toEqual({ text: "−", source: "name" });
    // Codes the Symbol encoding leaves unused: lost, never a private-use value or a WinAnsi letter.
    expect(resolveGlyph(f, 0x42)).toEqual({ text: "", source: "none", lost: "symbol" });
    expect(resolveGlyph(f, 0x43)).toEqual({ text: "", source: "none", lost: "symbol" });
    expect(symbolAreaChar(0xf0)).toBeNull();
    // Symbol's own private-use marks and pieces read as their characters.
    expect(symbolAreaChar(0xd2)).toBe("®");
    expect(symbolAreaChar(0xe6)).toBe("⎛");
    expect(symbolAreaChar(0xbd)).toBe("⏐");
  });

  it("tells the fonts whose symbol area is the Symbol encoding by their names", () => {
    for (const name of ["SymbolMT", "ABCDEF+Symbol", "Symbol-Bold", "StandardSymL", "CambriaMath"])
      expect(symbolAreaFont(name)).toBe("symbol");
    for (const name of ["Cambria Math", "STIXTwoMath-Regular", "", undefined, "F1", "TT0", "T3_2"])
      expect(symbolAreaFont(name)).toBe("symbol");
    for (const name of ["Wingdings-Regular", "ABCDEF+Wingdings", "Wingdings2", "Wingdings 3"])
      expect(symbolAreaFont(name)).toBe("wingdings");
    for (const name of ["FontAwesome", "FontAwesome5Free-Solid", "Font Awesome 6 Brands"])
      expect(symbolAreaFont(name)).toBe("icons");
    for (const name of ["GLYPHICONSHalflings-Regular", "icomoon", "MaterialIcons-Regular"])
      expect(symbolAreaFont(name)).toBe("icons");
    for (const name of ["Webdings", "ZapfDingbats", "Dingbats", "MTExtra", "Marlett"])
      expect(symbolAreaFont(name)).toBe("other");
    for (const name of ["BookshelfSymbol7", "ArialMT", "TimesNewRomanPSMT", "Calibri"])
      expect(symbolAreaFont(name)).toBe("other");
  });

  it("reads the Symbol encoding in Symbol, a math font and a font with no telling name", () => {
    for (const name of ["SymbolMT", "CambriaMath", "F3", ""]) {
      expect(symbolAreaChar(0xb1, name)).toBe("±");
      expect(symbolAreaChar(0x6e, name)).toBe("ν");
      expect(symbolAreaChar(0x6c, name)).toBe("λ");
      expect(symbolAreaChar(0xb7, name)).toBe("•");
      expect(symbolAreaChar(0xa7, name)).toBe("▪");
      expect(symbolAreaChar(0xf0, name)).toBeNull();
    }
  });

  it("reads Wingdings' bullets and loses its other pictures, never a Symbol letter", () => {
    expect(symbolAreaChar(0x6e, "Wingdings-Regular")).toBe("■");
    expect(symbolAreaChar(0x6c, "Wingdings-Regular")).toBe("●");
    expect(symbolAreaChar(0x71, "Wingdings-Regular")).toBe("❑");
    expect(symbolAreaChar(0xa7, "Wingdings-Regular")).toBe("▪");
    expect(symbolAreaChar(0xd8, "Wingdings-Regular")).toBe("➢");
    expect(symbolAreaChar(0xfc, "Wingdings-Regular")).toBe("✓");
    // ☑, ☒, ☎, ✉, ☺, ➔: pictures with no reading here.
    for (const c of [0xfe, 0x78, 0x28, 0x2a, 0x4a, 0xe8, 0xb1])
      expect(symbolAreaChar(c, "Wingdings-Regular")).toBeNull();
  });

  it("reads only Word's list bullets in Webdings, Dingbats and text fonts", () => {
    for (const name of ["Webdings", "ZapfDingbats", "ArialMT"]) {
      expect(symbolAreaChar(0xb7, name)).toBe("•");
      expect(symbolAreaChar(0xd8, name)).toBe("➢");
      for (const c of [0x6e, 0x6c, 0xb1, 0x57, 0xfe]) expect(symbolAreaChar(c, name)).toBeNull();
    }
  });

  it("reads no code of an icon font, a bullet's code included", () => {
    // FontAwesome: F0E0 is an envelope, F0E1 the LinkedIn sign, F0FC a beer mug.
    for (const name of ["FontAwesome", "GLYPHICONSHalflings-Regular"])
      for (const c of [0xe0, 0xe1, 0xfc, 0xb7, 0x6e, 0xb1])
        expect(symbolAreaChar(c, name)).toBeNull();
  });

  it("reads a symbol-area value of a glyph by its font's name", () => {
    const toUnicode = new Map([
      [1, String.fromCharCode(0xf06e)],
      [2, String.fromCharCode(0xf0fe)],
      [3, String.fromCharCode(0xf0b1)],
      [4, String.fromCharCode(0xf0e0)],
      [5, String.fromCharCode(0xf0b7)],
    ]);
    const read = (name: string) => {
      const f = font({ twoByte: true, toUnicode, base: "none", name });
      return [1, 2, 3, 4, 5].map((code) => resolveGlyph(f, code).text);
    };
    expect(read("SymbolMT")).toEqual(["ν", "⎭", "±", "→", "•"]);
    // The pictures no character names stay at their values, which the font draws.
    expect(read("Wingdings-Regular")).toEqual(["■", "\uf0fe", "\uf0b1", "→", "•"]);
    expect(read("FontAwesome")).toEqual(["\uf06e", "\uf0fe", "\uf0b1", "\uf0e0", "\uf0b7"]);
    expect(read("Webdings")).toEqual(["\uf06e", "\uf0fe", "\uf0b1", "→", "•"]);
    expect(read("ZapfDingbats")).toEqual(["\uf06e", "\uf0fe", "\uf0b1", "→", "•"]);
    const f = font({ twoByte: true, toUnicode, base: "none", name: "FontAwesome" });
    expect(resolveGlyph(f, 4)).toEqual({ text: "\uf0e0", source: "private" });
    // A text font's symbol-area value is no picture of its own: the glyph is lost.
    const arial = font({ twoByte: true, toUnicode, base: "none", name: "ArialMT" });
    expect(resolveGlyph(arial, 2)).toEqual({ text: "", source: "none", lost: "symbol" });
  });

  it("keeps the private-use values of symbol and icon fonts, not of text fonts", () => {
    // Glyphicons, OpenSymbol and icomoon map their pictures to values of their own (E086 a
    // check mark, E09E an arrow), as their ToUnicode maps say; Word draws them in the font.
    const toUnicode = new Map([
      [0x71, "\ue086"],
      [0x04, "\ue09e"],
      [0x05, "\uf0b7   "],
    ]);
    for (const name of ["GLYPHICONSHalflings-Regular", "OpenSymbol", "icomoon", "Webdings"]) {
      const f = font({ toUnicode, name });
      expect(resolveGlyph(f, 0x71)).toEqual({ text: "\ue086", source: "private" });
      expect(resolveGlyph(f, 0x04)).toEqual({ text: "\ue09e", source: "private" });
      // A reading of several characters is kept whole (LibreOffice's Webdings separator).
      expect(resolveGlyph(f, 0x05).text).toBe("\uf0b7   ");
    }
    // A text font's private-use value names nothing: the glyph is lost.
    const stix = font({ toUnicode, name: "STIXGeneral-Regular" });
    expect(resolveGlyph(stix, 0x71)).toEqual({ text: "", source: "none", lost: "private-use" });
    // A code no source reads at all keeps nothing.
    expect(resolveGlyph(font({ name: "Wingdings-Regular", base: "symbol" }), 0x41)).toEqual({
      text: "",
      source: "none",
      lost: "symbol",
    });
    for (const name of ["Wingdings3", "ABCDEF+Webdings", "Marlett", "SegoeUISymbol", "Symbol"])
      expect(symbolFont(name)).toBe(true);
    for (const name of ["FontAwesome5Free-Solid", "ZapfDingbatsITC", "OpenSymbol", "icomoon"])
      expect(symbolFont(name)).toBe(true);
    for (const name of ["ArialMT", "Calibri", "STIXTwoMath-Regular", "F1", "", undefined])
      expect(symbolFont(name)).toBe(false);
  });

  it("reads the built-in encodings of Symbol and Zapf Dingbats", () => {
    // OpenOffice's /Symbol, not embedded and with no /Encoding (dc-libre-2677868): ω ≅ ≥ =.
    for (const name of ["Symbol", "SymbolMT", "ABCDEF+Symbol", "StandardSymbolsPS"]) {
      const f = font({ base: "symbol", name });
      expect([0x77, 0x40, 0xb3, 0x3d, 0x61].map((c) => resolveGlyph(f, c).text)).toEqual([
        "ω",
        "≅",
        "≥",
        "=",
        "α",
      ]);
    }
    for (const name of ["ZapfDingbats", "ZapfDingbatsITC", "Dingbats"]) {
      const f = font({ base: "symbol", name });
      // a20 ✔, a1 ✁, a71 ●, a120 ①, a160 ➔; 0xF0 is unused.
      expect([0x34, 0x21, 0x6c, 0xac, 0xd4].map((c) => resolveGlyph(f, c).text)).toEqual([
        "✔",
        "✁",
        "●",
        "①",
        "➔",
      ]);
      expect(resolveGlyph(f, 0xf0).source).toBe("none");
    }
    // Other symbol fonts have no such table: their codes are pictures of their own.
    expect(resolveGlyph(font({ base: "symbol", name: "Wingdings" }), 0x77).source).toBe("none");
    expect(resolveGlyph(font({ base: "symbol", name: "SegoeUISymbol" }), 0x77).source).toBe("none");
  });

  it("reads no code of a TeX font that its table does not list", () => {
    const cmex = font({
      builtin: new Map([[0x75, "⏐"]]),
      differences: new Map([[0x7a, "bracehtipdownleft"]]),
    });
    expect(resolveGlyph(cmex, 0x75).text).toBe("⏐");
    expect(resolveGlyph(cmex, 0x76).source).toBe("none");
    // A piece with no character is no text, not a lost glyph.
    expect(resolveGlyph(cmex, 0x7a)).toEqual({ text: "", source: "name" });
    expect(
      resolveGlyph(font({ builtin: new Map(), embedded: new Map([[0x76, "x"]]) }), 0x76).source,
    ).toBe("cmap");
  });

  it("gives composite and Type 3 fonts no base encoding", () => {
    expect(resolveGlyph(font({ twoByte: true }), 0x41).source).toBe("none");
    expect(resolveGlyph(font({ base: "none" }), 0x41).source).toBe("none");
  });

  it("reads MacRoman, Standard and symbol bases", () => {
    expect(resolveGlyph(font({ base: "mac" }), 0xa5).text).toBe("•");
    expect(resolveGlyph(font({ base: "standard" }), 0x27).text).toBe("’");
    expect(resolveGlyph(font({ base: "standard" }), 0xae).text).toBe("fi");
    expect(resolveGlyph(font({ base: "symbol" }), 0xb7).text).toBe("•");
    expect(resolveGlyph(font({ base: "symbol" }), 0x41).source).toBe("none");
  });
});

describe("lost glyphs", () => {
  it("says why nothing names a glyph", () => {
    const lost = (f: FontDecoding, code: number) => resolveGlyph(f, code).lost;
    // The PDF's own map gives U+FFFD: its producer did not know the character.
    const word = font({ twoByte: true, toUnicode: new Map([[1, "x"]]), unknown: new Set([2]) });
    expect(lost(word, 1)).toBeUndefined();
    expect(lost(word, 2)).toBe("unknown");
    expect(lost(word, 3)).toBe("unnamed");
    // A Type 3 glyph named by its code only.
    const bitmap = font({ base: "none", differences: new Map([[49, "a49"]]) });
    expect(lost(bitmap, 49)).toBe("numbered");
    // A private-use value no table reads, in a text font and in a symbol font.
    const pua = new Map([[0x41, String.fromCharCode(0xe22d)]]);
    expect(lost(font({ toUnicode: pua }), 0x41)).toBe("private-use");
    // A symbol font Word can be given by name keeps it (`source` "private"): not lost.
    expect(lost(font({ toUnicode: pua, base: "symbol", name: "Marlett" }), 0x41)).toBeUndefined();
    expect(lost(font({ toUnicode: pua, base: "symbol" }), 0x41)).toBe("symbol");
    // A code of a symbol font with no character.
    expect(lost(font({ base: "symbol" }), 0x41)).toBe("symbol");
  });

  it("reads the private-use values of a font's own table in every source", () => {
    const stix = fontPua("ZXAFCH+STIXMathCalligraphy-Regular");
    const f = font({
      toUnicode: new Map([[0x41, String.fromCharCode(0xe22d)]]),
      differences: new Map([[0x4c, "uniE238"]]),
      pua: stix,
    });
    expect(resolveGlyph(f, 0x41)).toEqual({ text: "𝒜", source: "tounicode" });
    expect(resolveGlyph(f, 0x4c)).toEqual({ text: "ℒ", source: "name" });
    expect(fontPua("STIXMathCalligraphy-Bold")).toBe(stix);
    expect(fontPua("STIXGeneral-Regular")).toBeNull();
    expect(fontPua("STIXTwoMath-Regular")).toBeNull();
  });

  it("names the glyphs of a composite font whose codes are glyph numbers and nothing more", () => {
    const lost = (f: FontDecoding, code: number) => resolveGlyph(f, code).lost;
    expect(lost(font({ twoByte: true, base: "none", glyphIds: true }), 0x1234)).toBe("glyph-ids");
    expect(lost(font({ twoByte: true, base: "none" }), 0x1234)).toBe("unnamed");
    // A code its program reads is no loss.
    const read = font({ twoByte: true, glyphIds: true, embedded: new Map([[5, "x"]]) });
    expect(resolveGlyph(read, 5).text).toBe("x");
  });

  it("reads the bars of CMEX's clones by their names", () => {
    expect(glyphNameToUnicode("vextendsingle")).toBe("|");
    expect(glyphNameToUnicode("vextenddouble")).toBe("∥");
  });
});

describe("echoReadByNames", () => {
  const echo = (...codes: number[]) =>
    new Map(codes.map((c): [number, string] => [c, String.fromCodePoint(c)]));

  it("reads a map that echoes its codes by the glyph names it contradicts", () => {
    // matplotlib's Cmsy10: code 161 mapped to "¡", its glyph named "minus".
    const read = echoReadByNames(
      echo(0x41, 0xa1, 0xa3, 0x2219),
      new Map([
        [0x41, "A"],
        [0xa1, "minus"],
        [0xa3, "multiply"],
        [0x2219, "kappa"],
      ]),
    );
    expect(read && [...read.values()].join("")).toBe("A−×κ");
    // A code without a name keeps the map's reading.
    expect(echoReadByNames(echo(0xa1, 0xb0), new Map([[0xa1, "minus"]]))?.get(0xb0)).toBe("°");
  });

  it("keeps a map that is no echo, or that only names say something else of", () => {
    const names = new Map([
      [32, "uni00A0"],
      [45, "uni00AD"],
      [0x394, "Delta"],
      [0xb5, "mu"],
      [0xa1, "minus"],
    ]);
    // A no-break space and a soft hyphen say nothing against " " and "-".
    const spaces = echo(32, 45);
    expect(echoReadByNames(spaces, names)).toBe(spaces);
    // A font numbered by Unicode writes Δ at 916: a code above 255 starts nothing.
    const unicode = echo(0x394, 0x41);
    expect(echoReadByNames(unicode, names)).toBe(unicode);
    // µ and μ are one character after compatibility folding.
    const micro = echo(0x3bc);
    expect(echoReadByNames(micro, new Map([[0x3bc, "mu"]]))).toBe(micro);
    // One entry that is not its own code: the producer knew the characters.
    const known = new Map([...echo(0xa1), [0x42, "β"]]);
    expect(echoReadByNames(known, names)).toBe(known);
    expect(echoReadByNames(null, names)).toBeNull();
  });
});

describe("namesAreCodes", () => {
  const numbered = (codes: number[]) => new Map(codes.map((c): [number, string] => [c, `a${c}`]));
  const digits = [48, 49, 50, 51, 52, 53, 54, 55, 56, 57];
  const text = numbered([...digits, 65, 97, 101]);

  it("takes digits of one advance, a text face's figures, for evidence", () => {
    expect(namesAreCodes(text, null, () => 0.53)).toBe(true);
    // Five digits suffice; four do not.
    const five = numbered([49, 50, 51, 52, 56, 101]);
    expect(namesAreCodes(five, null, () => 0.57)).toBe(true);
    expect(namesAreCodes(numbered([49, 50, 51, 52, 101]), null, () => 0.57)).toBe(false);
    // No advances: nothing tells.
    expect(namesAreCodes(text)).toBe(false);
  });

  it("takes no symbol font's codes 48-57 for figures", () => {
    // CMSY: ′ ∞ ∈ ∋ △ ▽ … of many advances.
    const cmsy = [0.275, 1, 0.667, 0.667, 0.889, 0.889, 0, 0, 0.556, 0.556];
    expect(namesAreCodes(text, null, (c) => cmsy[c - 48])).toBe(false);
    // CMEX's bracket pieces at 50-55: one advance, wider than figures.
    expect(namesAreCodes(numbered([50, 51, 52, 53, 54, 55]), null, () => 0.667)).toBe(false);
    // A ToUnicode entry that is no WinAnsi character of its code outweighs the figures.
    expect(namesAreCodes(text, new Map([[65, "𝒜"]]), () => 0.53)).toBe(false);
  });
});

describe("winAnsiChar", () => {
  it("maps unused codes above octal 40 to the bullet", () => {
    expect(winAnsiChar(127)).toBe("•");
    expect(winAnsiChar(0x81)).toBe("•");
    expect(winAnsiChar(0x93)).toBe("“");
    expect(winAnsiChar(0x1f)).toBe("");
  });
});
