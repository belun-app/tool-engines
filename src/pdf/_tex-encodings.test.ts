import { describe, expect, it } from "vitest";
import { NO_DECODING, resolveGlyph } from "./_pdf-font-decode.js";
import { texEncoding, texNames } from "./_tex-encodings.js";

describe("texEncoding", () => {
  it("knows the faces by their names", () => {
    expect(texEncoding("CMR10")?.get(0x0c)).toBe("fi");
    expect(texEncoding("CMMI10")?.get(0x0b)).toBe("α");
    expect(texEncoding("CMSY10")?.get(0x66)).toBe("{");
    expect(texEncoding("CMTT10")?.get(0x7b)).toBe("{");
    expect(texEncoding("Times-Roman")).toBeNull();
  });

  it("is whole: ASCII where the font has it, and no letter for a piece", () => {
    expect(texEncoding("CMR10")?.get(0x41)).toBe("A");
    expect(texEncoding("CMMI10")?.get(0x61)).toBe("a");
    const omx = texEncoding("CMEX10");
    // CMEX 0x75 is the radical's vertical piece, 0x7A a tip of a horizontal brace: no "u", no "z".
    expect(omx?.get(0x75)).toBe("");
    expect(omx?.get(0x7a)).toBe("");
    expect(omx?.has(0x80)).toBe(false);
    expect(omx?.get(0x38)).toBe("⎧");
    expect(omx?.get(0x58)).toBe("∑");
    // The wide accents are combining marks; the radicals of every size "√".
    expect(omx?.get(0x62)).toBe(String.fromCharCode(0x302));
    expect(omx?.get(0x67)).toBe(String.fromCharCode(0x303));
    expect([0x70, 0x71, 0x72, 0x73].map((c) => omx?.get(c))).toEqual(["√", "√", "√", "√"]);
    // A tall radical built from pieces is one "√": its bottom; the vertical and the corner are
    // no text.
    expect([0x74, 0x75, 0x76].map((c) => omx?.get(c))).toEqual(["√", "", ""]);
    // TeX's \epsilon and \phi are Unicode's ϵ and ϕ, \varepsilon and \varphi ε and φ (UTR #25).
    const oml = texEncoding("CMMI10");
    expect([0x0f, 0x1e, 0x22, 0x27].map((c) => oml?.get(c))).toEqual(["ϵ", "ϕ", "ε", "φ"]);
  });

  it("has an entry for every code of OT1 and OMS but the arrow piece", () => {
    const ot1 = texEncoding("CMR10");
    const oms = texEncoding("CMSY10");
    for (let c = 0; c < 0x80; c++) {
      expect(ot1?.has(c), `OT1 ${c}`).toBe(true);
      if (c !== 0x37) expect(oms?.has(c), `OMS ${c}`).toBe(true);
    }
  });
});

describe("a Computer Modern math face's own glyph names", () => {
  const faces = ["CMMI10", "CMSY10", "CMEX10"];
  it("names every code of OML, OMS and OMX", () => {
    for (const face of faces) {
      const names = texNames(face);
      expect(names).toHaveLength(128);
      expect(new Set(names).size).toBe(128);
    }
    expect(texNames("CMR10")).toBeNull();
  });

  it("reads a code its /Differences give its own name as the face's table, whatever the base encoding", () => {
    for (const face of faces) {
      const names = texNames(face) ?? [];
      const table = texEncoding(face);
      for (const [code, name] of names.entries()) {
        const font = {
          ...NO_DECODING,
          differences: new Map([[code, name]]),
          byName: table,
          ownNames: names,
        };
        expect([face, code, resolveGlyph(font, code).text]).toEqual([face, code, table?.get(code)]);
      }
    }
  });

  it("reads a name that is no known character by the face, never as the base letter", () => {
    // arxiv-2611.21227: CMSY10 on WinAnsiEncoding, its /Differences naming 104 "angbracketleft".
    const font = {
      ...NO_DECODING,
      differences: new Map([
        [104, "angbracketleft"],
        [105, "notaname"],
      ]),
      byName: texEncoding("CMSY10"),
      ownNames: null,
    };
    expect(resolveGlyph(font, 104).text).toBe("⟨");
    expect(resolveGlyph(font, 105).text).toBe("⟩");
    expect(resolveGlyph({ ...font, byName: null }, 105).text).toBe("i");
  });
});
