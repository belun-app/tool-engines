import { describe, expect, it } from "vitest";
import {
  breakdown,
  formatBytes,
  hexToText,
  parseHex,
  suggestEncodings,
  textToHex,
} from "./text-to-hex-converter.js";

describe("textToHex", () => {
  it("encodes ASCII as lowercase two-digit bytes ('Hi' = 48 69)", () => {
    expect(textToHex("Hi")).toEqual({ hex: "48 69", charCount: 2, byteCount: 2, unencodable: [] });
    expect(textToHex("\n").hex).toBe("0a");
  });

  it("encodes UTF-8 multi-byte characters", () => {
    expect(textToHex("я")).toMatchObject({ hex: "d1 8f", charCount: 1, byteCount: 2 });
    expect(textToHex("😀")).toMatchObject({ hex: "f0 9f 98 80", charCount: 1, byteCount: 4 });
  });

  it("returns zeros for empty input", () => {
    expect(textToHex("")).toEqual({ hex: "", charCount: 0, byteCount: 0, unencodable: [] });
  });

  it("writes uppercase, prefixes and every separator", () => {
    expect(textToHex("Hi!", { case: "upper" }).hex).toBe("48 69 21");
    expect(textToHex("я", { case: "upper" }).hex).toBe("D1 8F");
    expect(textToHex("Hi", { prefix: "0x", separator: "comma" }).hex).toBe("0x48, 0x69");
    expect(textToHex("Hi", { prefix: "\\x", separator: "none" }).hex).toBe("\\x48\\x69");
    expect(textToHex("Hi", { prefix: "%", separator: "none" }).hex).toBe("%48%69");
    expect(textToHex("Hi", { separator: "colon" }).hex).toBe("48:69");
    expect(textToHex("Hi", { separator: "newline" }).hex).toBe("48\n69");
    expect(textToHex("Hi", { separator: "none" }).hex).toBe("4869");
  });

  it("encodes Cyrillic in Windows-1251, KOI8-R and CP866 as one byte per letter", () => {
    expect(textToHex("Привет", { encoding: "windows-1251" }).hex).toBe("cf f0 e8 e2 e5 f2");
    expect(textToHex("Привет", { encoding: "koi8-r" }).hex).toBe("f0 d2 c9 d7 c5 d4");
    expect(textToHex("Привет", { encoding: "ibm866" }).hex).toBe("8f e0 a8 a2 a5 e2");
    expect(textToHex("ё", { encoding: "windows-1251" }).hex).toBe("b8");
  });

  it("encodes UTF-16 in both byte orders, surrogate pairs included", () => {
    expect(textToHex("П", { encoding: "utf-16le" }).hex).toBe("1f 04");
    expect(textToHex("П", { encoding: "utf-16be" }).hex).toBe("04 1f");
    expect(textToHex("😀", { encoding: "utf-16be" })).toMatchObject({
      hex: "d8 3d de 00",
      charCount: 1,
      byteCount: 4,
    });
  });

  it("leaves out and lists characters the code page lacks", () => {
    const r = textToHex("Aя€😀", { encoding: "windows-1252" });
    expect(r.hex).toBe("41 80");
    expect(r.unencodable).toEqual(["я", "😀"]);
    expect(textToHex("café", { encoding: "windows-1251" }).unencodable).toEqual(["é"]);
  });

  it("formats bytes directly", () => {
    expect(formatBytes(Uint8Array.of(0, 15, 255), { case: "upper", prefix: "0x" })).toBe(
      "0x00 0x0F 0xFF",
    );
  });
});

describe("hexToText", () => {
  it("decodes spaced, compact, uppercase and prefixed forms", () => {
    expect(hexToText("48 69").text).toBe("Hi");
    expect(hexToText("4869").text).toBe("Hi");
    expect(hexToText("0x48 0X69").text).toBe("Hi");
    expect(hexToText("0x48,0x69").text).toBe("Hi");
    expect(hexToText("48:69").text).toBe("Hi");
    expect(hexToText("48-69,21").text).toBe("Hi!");
    expect(hexToText("48|69;21_0a").text).toBe("Hi!\n");
    expect(hexToText("D1 8F")).toMatchObject({ text: "я", charCount: 1, byteCount: 2 });
  });

  it("reads \\x escapes, URL percent bytes and an h suffix", () => {
    expect(hexToText("\\x48\\x65\\x6c")).toMatchObject({ text: "Hel", isValid: true });
    expect(hexToText("%48%65")).toMatchObject({ text: "He", isValid: true });
    expect(hexToText("%D0%9F%D1%80%D0%B8")).toMatchObject({ text: "При", isValid: true });
    expect(hexToText("48h 65h")).toMatchObject({ text: "He", isValid: true });
  });

  it("treats empty input as valid and empty", () => {
    expect(hexToText("  ")).toMatchObject({ text: "", charCount: 0, byteCount: 0, isValid: true });
  });

  it("names a group with an odd number of digits and decodes the rest", () => {
    const r = hexToText("48 6 69");
    expect(r).toMatchObject({ text: "Hi", byteCount: 2, isValid: false });
    expect(r.issues).toEqual([{ kind: "odd-digits", group: "6", digits: 1 }]);
    expect(hexToText("4").issues).toEqual([{ kind: "odd-digits", group: "4", digits: 1 }]);
    expect(hexToText("486").text).toBe("");
  });

  it("names a group that is not hex instead of keeping an old result", () => {
    const r = hexToText("48 zz 69");
    expect(r).toMatchObject({ text: "Hi", isValid: false });
    expect(r.issues).toEqual([{ kind: "not-hex", group: "zz" }]);
    expect(hexToText("hello").issues).toEqual([{ kind: "not-hex", group: "hello" }]);
    expect(hexToText("hello").text).toBe("");
  });

  it("reports bytes that are not UTF-8 instead of showing bare replacement characters", () => {
    const r = hexToText("CF F0 E8 E2 E5 F2");
    expect(r.isValid).toBe(false);
    expect(r.issues).toEqual([{ kind: "invalid-utf8" }]);
    expect(hexToText("ff").issues).toEqual([{ kind: "invalid-utf8" }]);
  });

  it("decodes Cyrillic code pages", () => {
    expect(hexToText("CF F0 E8 E2 E5 F2", { encoding: "windows-1251" })).toMatchObject({
      text: "Привет",
      isValid: true,
    });
    expect(hexToText("f0 d2 c9 d7 c5 d4", { encoding: "koi8-r" }).text).toBe("Привет");
    expect(hexToText("8f e0 a8 a2 a5 e2", { encoding: "ibm866" }).text).toBe("Привет");
  });

  it("decodes UTF-16 and reports a missing last byte or a lone surrogate", () => {
    expect(hexToText("1f 04 40 04", { encoding: "utf-16le" }).text).toBe("Пр");
    expect(hexToText("04 1f 04 40", { encoding: "utf-16be" }).text).toBe("Пр");
    const odd = hexToText("1f 04 40", { encoding: "utf-16le" });
    expect(odd).toMatchObject({ text: "П", isValid: false });
    expect(odd.issues).toEqual([{ kind: "odd-bytes", bytes: 3 }]);
    expect(hexToText("d8 3d", { encoding: "utf-16be" }).issues).toEqual([
      { kind: "invalid-utf16" },
    ]);
  });

  it("reports a UTF-8 byte-order mark and keeps it out of the text", () => {
    const r = hexToText("ef bb bf 41");
    expect(r).toMatchObject({ text: "A", charCount: 1, byteCount: 4, bom: "utf-8", isValid: true });
    expect(hexToText("41").bom).toBeNull();
    // A mark of another encoding is not taken as a mark.
    expect(hexToText("ef bb bf 41", { encoding: "windows-1251" })).toMatchObject({
      text: "п»їA",
      bom: null,
    });
  });

  it("reports UTF-16 byte-order marks in their own encoding", () => {
    expect(hexToText("ff fe 48 00", { encoding: "utf-16le" })).toMatchObject({
      text: "H",
      bom: "utf-16le",
    });
    expect(hexToText("fe ff 00 48", { encoding: "utf-16be" })).toMatchObject({
      text: "H",
      bom: "utf-16be",
    });
  });

  it("reads an xxd dump without its offsets and text column", () => {
    const dump = [
      "00000000: 4865 6c6c 6f2c 2077 6f72 6c64 210a 4279  Hello, world!.By",
      "00000010: 65                                       e",
    ].join("\n");
    expect(hexToText(dump)).toMatchObject({
      text: "Hello, world!\nBye",
      isValid: true,
      dump: true,
    });
  });

  it("reads a hexdump -C dump without its offsets, text column and final offset", () => {
    const dump = [
      "00000000  48 65 6c 6c 6f 2c 20 77  6f 72 6c 64 21 0a 42 79  |Hello, world!.By|",
      "00000010  65                                                |e|",
      "00000011",
    ].join("\n");
    expect(hexToText(dump)).toMatchObject({
      text: "Hello, world!\nBye",
      isValid: true,
      dump: true,
    });
  });

  it("does not treat plain hex as a dump", () => {
    expect(parseHex("48656c6c 6f").dump).toBe(false);
    expect(hexToText("48656c6c6f").text).toBe("Hello");
    expect(hexToText("aa:bb:cc").byteCount).toBe(3);
  });

  it("round-trips Unicode in every encoding that can hold it", () => {
    const s = "Привет, 世界 👋";
    for (const encoding of ["utf-8", "utf-16le", "utf-16be"] as const) {
      expect(hexToText(textToHex(s, { encoding }).hex, { encoding }).text).toBe(s);
    }
    const ru = "Съешь же ещё этих мягких булок";
    for (const encoding of ["windows-1251", "koi8-r", "ibm866"] as const) {
      expect(hexToText(textToHex(ru, { encoding }).hex, { encoding }).text).toBe(ru);
    }
  });

  it("round-trips every output format", () => {
    for (const prefix of ["none", "0x", "\\x", "%"] as const) {
      for (const separator of ["space", "none", "comma", "colon", "newline"] as const) {
        for (const c of ["lower", "upper"] as const) {
          const hex = textToHex("Ёлка 🎄", { prefix, separator, case: c }).hex;
          // Without a separator only prefixed bytes can be told apart; plain hex too.
          expect(hexToText(hex).text, `${prefix} ${separator} ${c}`).toBe("Ёлка 🎄");
        }
      }
    }
  });

  it("handles a megabyte of hex quickly", () => {
    const text = "Привет, мир! ".repeat(40_000);
    const { hex } = textToHex(text);
    const start = performance.now();
    const r = hexToText(hex);
    expect(r.text).toBe(text);
    expect(performance.now() - start).toBeLessThan(5000);
    // One unseparated run of digits too.
    expect(hexToText(hex.replace(/ /g, "")).text).toBe(text);
  });
});

describe("suggestEncodings", () => {
  it("offers Windows-1251 for Russian text that is not UTF-8", () => {
    const hex = "CF F0 E8 E2 E5 F2 2C 20 EC E8 F0";
    const s = suggestEncodings(hex, "utf-8", hexToText(hex));
    expect(s[0]).toEqual({ encoding: "windows-1251", text: "Привет, мир" });
  });

  it("offers Windows-1251 first for one Russian word", () => {
    const hex = "CF F0 E8 E2 E5 F2";
    expect(suggestEncodings(hex, "utf-8", hexToText(hex))[0]).toEqual({
      encoding: "windows-1251",
      text: "Привет",
    });
  });

  it("offers KOI8-R and CP866 for their own bytes", () => {
    const koi = textToHex("Привет, как дела?", { encoding: "koi8-r" }).hex;
    expect(suggestEncodings(koi, "utf-8")[0]?.encoding).toBe("koi8-r");
    const dos = textToHex("Привет, как дела?", { encoding: "ibm866" }).hex;
    expect(suggestEncodings(dos, "utf-8")[0]?.encoding).toBe("ibm866");
  });

  it("offers UTF-8 when UTF-8 bytes are read as Windows-1251", () => {
    const hex = textToHex("Привет, мир").hex;
    expect(suggestEncodings(hex, "windows-1251")[0]).toEqual({
      encoding: "utf-8",
      text: "Привет, мир",
    });
  });

  it("offers UTF-16 LE for a Windows Unicode file with its mark", () => {
    const hex = "ff fe 1f 04 40 04 38 04 32 04 35 04 42 04";
    expect(suggestEncodings(hex, "utf-8")[0]).toEqual({ encoding: "utf-16le", text: "Привет" });
  });

  it("offers Windows-1252 for Western text with accents", () => {
    const hex = textToHex("Café crème, déjà vu", { encoding: "windows-1252" }).hex;
    expect(suggestEncodings(hex, "utf-8")[0]?.encoding).toBe("windows-1252");
  });

  it("stays quiet when the text already reads well", () => {
    expect(suggestEncodings(textToHex("Hello, world").hex, "utf-8")).toEqual([]);
    expect(suggestEncodings(textToHex("Привет, мир").hex, "utf-8")).toEqual([]);
    const ru = textToHex("Привет, мир", { encoding: "windows-1251" }).hex;
    expect(suggestEncodings(ru, "windows-1251")).toEqual([]);
  });

  it("stays quiet while a group is unreadable", () => {
    expect(suggestEncodings("CF F0 zz", "utf-8")).toEqual([]);
    expect(suggestEncodings("", "utf-8")).toEqual([]);
  });

  it("samples a long input at a character boundary", () => {
    // Byte 4096 falls inside a letter; the sample must stop before it and stay clean UTF-8.
    const text = `ab${"Привет мир ".repeat(400)}`;
    expect(new TextEncoder().encode(text)[4096] & 0xc0).toBe(0x80);
    const hex = textToHex(text).hex;
    expect(suggestEncodings(hex, "windows-1251")[0]?.encoding).toBe("utf-8");
  });
});

describe("breakdown", () => {
  it("lists each character with its code point and bytes", () => {
    expect(breakdown("Hя").rows).toEqual([
      { char: "H", codePoint: 0x48, hex: "48" },
      { char: "я", codePoint: 0x44f, hex: "d1 8f" },
    ]);
    expect(breakdown("я", { encoding: "windows-1251", case: "upper" }).rows[0].hex).toBe("FF");
    expect(breakdown("é", { encoding: "windows-1251" }).rows[0].hex).toBe("");
  });

  it("stops at the limit and gives the total", () => {
    const r = breakdown("abcdef", {}, 3);
    expect(r.rows.map((x) => x.char)).toEqual(["a", "b", "c"]);
    expect(r.total).toBe(6);
  });
});
