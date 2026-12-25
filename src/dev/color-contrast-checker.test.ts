import { describe, expect, it } from "vitest";
import {
  blend,
  checkContrast,
  contrastRatio,
  pairQuery,
  parseColor,
  readPairQuery,
  relativeLuminance,
  rgbToHsl,
  suggestFix,
  toHex,
  truncateRatio,
} from "./color-contrast-checker.js";

describe("parseColor / toHex", () => {
  it("parses 3- and 6-digit hex with or without #, any case", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("1A2b3C")).toEqual({ r: 26, g: 43, b: 60, a: 1 });
    expect(parseColor("  #000000 ")).toEqual({ r: 0, g: 0, b: 0, a: 1 });
  });

  it("parses 4- and 8-digit hex with alpha", () => {
    expect(parseColor("#ffffff80")).toEqual({ r: 255, g: 255, b: 255, a: 128 / 255 });
    expect(parseColor("#0008")).toEqual({ r: 0, g: 0, b: 0, a: 136 / 255 });
  });

  it("parses rgb()/rgba() with alpha and rejects channels above 255", () => {
    expect(parseColor("rgb(10, 20, 30)")).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(parseColor("RGBA(1,2,3,0.5)")).toEqual({ r: 1, g: 2, b: 3, a: 0.5 });
    expect(parseColor("rgb(256, 0, 0)")).toBeNull();
    expect(parseColor("rgba(0, 0, 0, 1.5)")).toBeNull();
  });

  it("parses the space syntax and percentages", () => {
    expect(parseColor("rgb(0 0 0)")).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(parseColor("rgb(0 0 0 / 50%)")).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(parseColor("rgb(10%, 20%, 30%)")).toEqual({ r: 26, g: 51, b: 77, a: 1 });
    expect(parseColor("rgb(10.4, 20.6, 30)")).toEqual({ r: 10, g: 21, b: 30, a: 1 });
  });

  it("parses hsl()/hsla() and hue units", () => {
    expect(parseColor("hsl(0, 100%, 50%)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor("hsl(120deg 100% 25%)")).toEqual({ r: 0, g: 128, b: 0, a: 1 });
    expect(parseColor("hsla(240, 100%, 50%, 0.25)")).toEqual({ r: 0, g: 0, b: 255, a: 0.25 });
    expect(parseColor("hsl(0.5turn 100% 50%)")).toEqual({ r: 0, g: 255, b: 255, a: 1 });
    expect(parseColor("hsl(0, 0%, 0%)")).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(parseColor("hsl(0, 120%, 50%)")).toBeNull();
  });

  it("parses CSS named colours and transparent", () => {
    expect(parseColor("red")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor("White")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("rebeccapurple")).toEqual({ r: 102, g: 51, b: 153, a: 1 });
    expect(parseColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });

  it("returns null for junk, an unclosed bracket and non-sRGB spaces", () => {
    for (const bad of [
      "",
      "#ff",
      "#ggg",
      "#12345",
      "nope",
      "rgb(0,0,0",
      "rgb(0, 0)",
      "rgb(0 0 0 0)",
      "rgb(0, 0, 0, 0.5, 1)",
      "rgb(0 0 0 /)",
      "oklch(0.5 0.1 120)",
      "rgb(a, b, c)",
    ]) {
      expect(parseColor(bad), bad).toBeNull();
    }
  });

  it("formats lowercase #rrggbb", () => {
    expect(toHex({ r: 255, g: 0, b: 10 })).toBe("#ff000a");
  });
});

describe("relativeLuminance / contrastRatio / blend", () => {
  it("matches the WCAG reference values", () => {
    expect(relativeLuminance({ r: 0, g: 0, b: 0 })).toBe(0);
    expect(relativeLuminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 10);
    // black on white = (1 + 0.05) / (0 + 0.05) = 21
    expect(contrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })).toBeCloseTo(21, 10);
    // order does not matter
    expect(contrastRatio({ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 })).toBeCloseTo(21, 10);
  });

  it("composites source-over into 8-bit channels", () => {
    expect(blend({ r: 0, g: 0, b: 0, a: 0.5 }, { r: 255, g: 255, b: 255 })).toEqual({
      r: 128,
      g: 128,
      b: 128,
    });
    expect(blend({ r: 10, g: 20, b: 30, a: 1 }, { r: 255, g: 255, b: 255 })).toEqual({
      r: 10,
      g: 20,
      b: 30,
    });
  });
});

describe("checkContrast", () => {
  it("passes everything for black on white", () => {
    expect(checkContrast("#000", "#fff")).toMatchObject({
      valid: true,
      foregroundValid: true,
      backgroundValid: true,
      ratio: 21,
      ratioText: "21.00:1",
      aaNormal: true,
      aaLarge: true,
      aaaNormal: true,
      aaaLarge: true,
      uiComponents: true,
      foregroundHex: "#000000",
      backgroundHex: "#ffffff",
      foregroundAlpha: 1,
      backgroundAlpha: 1,
    });
    expect(checkContrast("#fff", "#000").ratioText).toBe("21.00:1");
  });

  it("applies the 4.5 boundary on the unrounded ratio (#767676 passes, #777777 fails)", () => {
    // #767676 on white = 4.5415:1 (the darkest grey that passes AA); #777777 = 4.4781:1
    const pass = checkContrast("#767676", "#ffffff");
    expect(pass.ratio).toBe(4.54);
    expect(pass.aaNormal).toBe(true);
    expect(pass.aaaNormal).toBe(false);
    const fail = checkContrast("#777777", "#ffffff");
    expect(fail.ratio).toBe(4.47);
    expect(fail.aaNormal).toBe(false);
    expect(fail.aaLarge).toBe(true);
    expect(fail.uiComponents).toBe(true);
  });

  it("truncates the shown ratio so it never equals a missed threshold", () => {
    // #070707 on #777777 = 4.4983:1 — rounding would show 4.50:1 next to "Fail".
    const near = checkContrast("#070707", "#777777");
    expect(near.ratioText).toBe("4.49:1");
    expect(near.aaNormal).toBe(false);
    // #000000 on #595959 = 2.998:1 — rounding would show 3.00:1.
    const large = checkContrast("#000000", "#595959");
    expect(large.ratioText).toBe("2.99:1");
    expect(large.aaLarge).toBe(false);
    expect(large.uiComponents).toBe(false);
    // red on white = 3.998:1, not 4.00:1
    expect(checkContrast("red", "white").ratioText).toBe("3.99:1");
    expect(truncateRatio(4.4999)).toBe(4.49);
    expect(truncateRatio(20.999999999999996)).toBe(21);
  });

  it("blends a see-through text colour with the background", () => {
    // rgba(0,0,0,0.5) on white shows as #808080: 3.94:1, fails AA for normal text.
    const r = checkContrast("rgba(0, 0, 0, 0.5)", "#ffffff");
    expect(r.foregroundHex).toBe("#808080");
    expect(r.foregroundAlpha).toBe(0.5);
    expect(r.ratioText).toBe("3.94:1");
    expect(r.aaNormal).toBe(false);
    expect(r.aaLarge).toBe(true);
    // #00000080 is alpha 128/255, so 127 of white shows through
    expect(checkContrast("#00000080", "#fff").foregroundHex).toBe("#7f7f7f");
    // fully transparent text is invisible: 1:1
    expect(checkContrast("transparent", "#123456").ratioText).toBe("1.00:1");
  });

  it("measures a see-through background over white", () => {
    const r = checkContrast("#000000", "rgb(0 0 0 / 50%)");
    expect(r.backgroundHex).toBe("#808080");
    expect(r.backgroundAlpha).toBe(0.5);
    expect(r.ratioText).toBe("5.31:1");
    // text with alpha over a see-through background: background first, then the text
    const both = checkContrast("rgba(255, 255, 255, 0.5)", "rgba(0, 0, 0, 0.5)");
    expect(both.backgroundHex).toBe("#808080");
    expect(both.foregroundHex).toBe("#c0c0c0");
  });

  it("fails everything for identical colours (1:1)", () => {
    const r = checkContrast("rgb(128,128,128)", "#808080");
    expect(r.ratio).toBe(1);
    expect(r.ratioText).toBe("1.00:1");
    expect(r.aaLarge).toBe(false);
  });

  it("says which colour could not be read", () => {
    const r = checkContrast("nope", "#fff");
    expect(r.valid).toBe(false);
    expect(r.ratioText).toBe("—");
    expect(r.foregroundValid).toBe(false);
    expect(r.backgroundValid).toBe(true);
    const b = checkContrast("#000", "rgb(0,0,0");
    expect(b.foregroundValid).toBe(true);
    expect(b.backgroundValid).toBe(false);
  });
});

describe("rgbToHsl", () => {
  it("converts back through hsl() parsing", () => {
    expect(rgbToHsl({ r: 255, g: 102, b: 0 })).toMatchObject({ s: 1, l: 0.5 });
    expect(rgbToHsl({ r: 255, g: 102, b: 0 }).h).toBeCloseTo(24, 9);
    expect(rgbToHsl({ r: 119, g: 119, b: 119 })).toEqual({ h: 0, s: 0, l: 119 / 255 });
    for (const hex of ["#3b82f6", "#c95100", "#1a1a2e", "#00ff00", "#808000"]) {
      const c = parseColor(hex);
      if (!c) throw new Error(hex);
      const { h, s, l } = rgbToHsl(c);
      expect(toHex(parseColor(`hsl(${h} ${s * 100}% ${l * 100}%)`) ?? c), hex).toBe(hex);
    }
  });
});

describe("suggestFix", () => {
  it("finds the one-step-darker grey for #777777 on white", () => {
    const fix = suggestFix("#777777", "#ffffff", 4.5);
    expect(fix?.passes).toBe(false);
    expect(fix?.foreground).toEqual({ hex: "#767676", ratio: 4.54, ratioText: "4.54:1" });
    // white cannot get lighter, so the background has to go almost to black
    expect(fix?.background?.hex).toBe("#060606");
  });

  it("keeps the hue of a brand colour", () => {
    const fix = suggestFix("#ffffff", "#ff6600", 4.5);
    expect(fix?.background).toEqual({ hex: "#c95100", ratio: 4.5, ratioText: "4.50:1" });
    expect(rgbToHsl(parseColor("#c95100") ?? { r: 0, g: 0, b: 0 }).h).toBeCloseTo(24, 0);
    // 3:1 for large text needs only a nudge
    expect(suggestFix("#ffffff", "#ff6600", 3)?.background?.hex).toBe("#fb6500");
  });

  it("returns a colour that really passes, and the nearest one", () => {
    for (const [fg, bg, target] of [
      ["#3b82f6", "#ffffff", 4.5],
      ["#0000ff", "#000000", 4.5],
      ["#ff6600", "#ffffff", 7],
      ["#777777", "#cccccc", 3],
    ] as const) {
      const fix = suggestFix(fg, bg, target);
      const f = fix?.foreground;
      if (!f) throw new Error(`${fg} on ${bg}`);
      const exact = checkContrast(f.hex, bg).exactRatio;
      expect(exact, `${fg} on ${bg}`).toBeGreaterThanOrEqual(target);
      // one lightness step back toward the original colour no longer passes
      const { h, s, l } = rgbToHsl(parseColor(f.hex) ?? { r: 0, g: 0, b: 0 });
      const lOrig = rgbToHsl(parseColor(fg) ?? { r: 0, g: 0, b: 0 }).l;
      const back = l + Math.sign(lOrig - l) * 0.004;
      const prev = toHex(
        parseColor(`hsl(${h} ${s * 100}% ${back * 100}%)`) ?? { r: 0, g: 0, b: 0 },
      );
      if (prev !== fg) expect(checkContrast(prev, bg).exactRatio, prev).toBeLessThan(target);
    }
  });

  it("says when the pair already passes", () => {
    expect(suggestFix("#1a1a2e", "#f5f0e8", 7)).toEqual({
      target: 7,
      passes: true,
      foreground: null,
      background: null,
    });
  });

  it("returns null candidates when no lightness of the hue reaches the target", () => {
    // #777777: black gives 4.69:1, white 4.48:1, so nothing reaches 7:1
    expect(suggestFix("#777777", "#777777", 7)).toMatchObject({
      passes: false,
      foreground: null,
      background: null,
    });
  });

  it("measures see-through text the same way as checkContrast", () => {
    const fix = suggestFix("rgba(0, 0, 0, 0.5)", "#ffffff", 4.5);
    expect(fix?.passes).toBe(false);
    expect(fix?.foreground?.hex).toBe("#767676");
    // half-black text cannot reach 4.5:1 on any grey: it darkens the background it sits on
    expect(fix?.background).toBeNull();
  });

  it("returns null for unreadable colours and impossible targets", () => {
    expect(suggestFix("nope", "#fff", 4.5)).toBeNull();
    expect(suggestFix("#000", "#fff", 22)).toBeNull();
    expect(suggestFix("#000", "#fff", Number.NaN)).toBeNull();
  });
});

describe("pairQuery / readPairQuery", () => {
  it("writes opaque colours as bare hex and keeps alpha as typed", () => {
    expect(pairQuery("#777", "white")).toBe("?fg=777777&bg=ffffff");
    expect(pairQuery("rgba(0, 0, 0, 0.5)", "#fff")).toBe(
      "?fg=rgba%280%2C+0%2C+0%2C+0.5%29&bg=ffffff",
    );
  });

  it("round-trips through the query string", () => {
    const q = readPairQuery(pairQuery("rgba(0, 0, 0, 0.5)", "hsl(24 100% 50%)"));
    expect(q).toEqual({ fg: "rgba(0, 0, 0, 0.5)", bg: "ff6600" });
    expect(checkContrast(q.fg ?? "", q.bg ?? "").ratioText).toBe(
      checkContrast("rgba(0, 0, 0, 0.5)", "#ff6600").ratioText,
    );
  });

  it("ignores missing, empty and over-long values", () => {
    expect(readPairQuery("")).toEqual({ fg: undefined, bg: undefined });
    expect(readPairQuery("?fg=&bg=%20")).toEqual({ fg: undefined, bg: undefined });
    expect(readPairQuery(`?fg=${"a".repeat(65)}&bg=000`)).toEqual({ fg: undefined, bg: "000" });
  });
});
