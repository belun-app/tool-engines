import { describe, expect, it } from "vitest";
import { decodeTextBytes, decodeWindows1252, guessWindows } from "./_text-encoding.js";

/** Encodes А–я, Ё, ё and Latin-1 text; a Cyrillic letter takes its Windows-1251 byte. */
const cp = (text: string) =>
  Uint8Array.from(text, (ch) => {
    const c = ch.charCodeAt(0);
    if (c >= 0x410 && c <= 0x44f) return c - 0x350;
    if (c === 0x401) return 0xa8;
    if (c === 0x451) return 0xb8;
    return c;
  });

describe("guessWindows", () => {
  it.each([
    ["Привет мир", "windows-1251"],
    ["ДА", "windows-1251"],
    ["Ёлка и ёж", "windows-1251"],
    ["Текст с Latin words and URL https://belun.app/ внутри", "windows-1251"],
    ["a café", "windows-1252"],
    ["Über den Wäldern", "windows-1252"],
    ["déjà vu à la carte", "windows-1252"],
  ])("%s → %s", (text, encoding) => {
    expect(guessWindows(cp(text))).toBe(encoding);
  });

  it("does not guess when there is nothing to judge by", () => {
    expect(guessWindows(cp("plain ASCII"))).toBeNull();
    expect(guessWindows(new Uint8Array([0x61, 0x20, 0xe0, 0x20, 0x62]))).toBeNull();
    expect(guessWindows(new Uint8Array())).toBeNull();
  });
});

describe("decodeTextBytes", () => {
  // Regression: a Windows-1251 file opened as mojibake on the English page.
  it("reads Windows-1251 and Windows-1252 whatever the page falls back to", () => {
    for (const fallback of ["windows-1251", "windows-1252"] as const) {
      expect(decodeTextBytes(cp("Привет мир"), fallback)).toBe("Привет мир");
      expect(decodeTextBytes(cp("a café"), fallback)).toBe("a café");
    }
  });

  it("falls back to the encoding of the page for a lone letter", () => {
    const lone = new Uint8Array([0x61, 0x20, 0xe0, 0x20, 0x62]);
    expect(decodeTextBytes(lone, "windows-1252")).toBe("a à b");
    expect(decodeTextBytes(lone, "windows-1251")).toBe("a а b");
  });

  it("keeps UTF-8 and UTF-16 with a mark", () => {
    expect(decodeTextBytes(new TextEncoder().encode("Привет, café"), "windows-1252")).toBe(
      "Привет, café",
    );
    expect(decodeTextBytes(new Uint8Array([0xff, 0xfe, 0x1f, 0x04]), "windows-1252")).toBe("П");
    expect(decodeTextBytes(new Uint8Array([0xfe, 0xff, 0x04, 0x1f]), "windows-1252")).toBe("П");
  });
});

describe("decodeWindows1252", () => {
  it("reads 0x80–0x9F as browsers do, not as Latin-1 controls", () => {
    const bytes = new Uint8Array([
      0x80, 0x85, 0x8a, 0x91, 0x92, 0x93, 0x94, 0x96, 0x97, 0x99, 0x9f,
    ]);
    expect(decodeWindows1252(bytes)).toBe("€…Š‘’“”–—™Ÿ");
  });

  it("keeps the five undefined bytes as C1 controls and the rest as Latin-1", () => {
    const undefinedBytes = [0x81, 0x8d, 0x8f, 0x90, 0x9d];
    expect(decodeWindows1252(new Uint8Array(undefinedBytes))).toBe(
      String.fromCharCode(...undefinedBytes),
    );
    const rest = Array.from({ length: 256 }, (_, b) => b).filter((b) => b < 0x80 || b >= 0xa0);
    expect(decodeWindows1252(new Uint8Array(rest))).toBe(String.fromCharCode(...rest));
  });

  it("reads files longer than one chunk", () => {
    const bytes = new Uint8Array(20_000).fill(0x97);
    bytes[19_999] = 0x41;
    const text = decodeWindows1252(bytes);
    expect(text).toHaveLength(20_000);
    expect(text.slice(-2)).toBe("—A");
    expect(decodeTextBytes(new Uint8Array([0x61, 0x97, 0x62]), "windows-1252")).toBe("a—b");
  });
});
