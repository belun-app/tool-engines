import { describe, expect, it } from "vitest";
import { binaryToText, byteToBits, encodeText, textToBinary } from "./text-to-binary.js";

describe("textToBinary", () => {
  it("encodes ASCII as 8-bit groups ('A' = 65 = 01000001)", () => {
    expect(textToBinary("A")).toMatchObject({ binary: "01000001", charCount: 1, bitCount: 8 });
    // H=72=01001000, i=105=01101001
    expect(textToBinary("Hi")).toEqual({
      binary: "01001000 01101001",
      charCount: 2,
      byteCount: 2,
      bitCount: 16,
      unencodable: [],
    });
    expect(textToBinary(" ").binary).toBe("00100000");
  });

  it("returns zeros for empty input", () => {
    expect(textToBinary("")).toEqual({
      binary: "",
      charCount: 0,
      byteCount: 0,
      bitCount: 0,
      unencodable: [],
    });
  });

  it("writes UTF-8 bytes, not code points (я = D1 8F)", () => {
    expect(textToBinary("я")).toMatchObject({
      binary: "11010001 10001111",
      charCount: 1,
      bitCount: 16,
    });
    // U+1F600 = F0 9F 98 80
    expect(textToBinary("😀")).toMatchObject({
      binary: "11110000 10011111 10011000 10000000",
      charCount: 1,
      byteCount: 4,
      bitCount: 32,
    });
    // é = C3 A9
    expect(textToBinary("é").binary).toBe("11000011 10101001");
    // Every group is exactly 8 bits.
    for (const g of textToBinary("Привет, 世界 👋").binary.split(" ")) expect(g).toHaveLength(8);
  });

  it("matches TextEncoder byte for byte", () => {
    const s = "Mixed: abc ЁЖ € 😀";
    const expected = Array.from(new TextEncoder().encode(s), byteToBits).join(" ");
    expect(textToBinary(s).binary).toBe(expected);
  });

  it("counts characters by code point", () => {
    expect(textToBinary("😀").charCount).toBe(1);
    expect(textToBinary("a😀b").charCount).toBe(3);
  });

  it("joins bytes with the chosen separator", () => {
    expect(textToBinary("Hi", { separator: "none" }).binary).toBe("0100100001101001");
    expect(textToBinary("Hi", { separator: "newline" }).binary).toBe("01001000\n01101001");
    expect(textToBinary("Hi", { separator: "space" }).binary).toBe("01001000 01101001");
  });

  it("encodes Windows-1251: one byte per Russian letter (я = FF, А = C0, Ё = A8)", () => {
    expect(textToBinary("я", { encoding: "windows-1251" })).toMatchObject({
      binary: "11111111",
      bitCount: 8,
      unencodable: [],
    });
    expect(textToBinary("АЁ", { encoding: "windows-1251" }).binary).toBe("11000000 10101000");
    expect(textToBinary("Hi", { encoding: "windows-1251" }).binary).toBe("01001000 01101001");
  });

  it("reports characters Windows-1251 cannot encode and leaves them out", () => {
    const r = textToBinary("я😀世😀", { encoding: "windows-1251" });
    expect(r.unencodable).toEqual(["😀", "世"]);
    expect(r.binary).toBe("11111111");
    expect(encodeText("€", "windows-1251").bytes).toEqual(Uint8Array.of(0x88));
  });
});

describe("binaryToText", () => {
  it("decodes 8-bit groups separated by any whitespace", () => {
    expect(binaryToText("01001000 01101001")).toEqual({
      text: "Hi",
      charCount: 2,
      byteCount: 2,
      bitCount: 16,
      isValid: true,
      issues: [],
    });
    expect(binaryToText("  01001000\n\t01101001  ").text).toBe("Hi");
  });

  it("splits a run of bits without separators into bytes", () => {
    expect(binaryToText("0100100001101001")).toMatchObject({
      text: "Hi",
      charCount: 2,
      bitCount: 16,
      isValid: true,
    });
    expect(binaryToText("0100000101000010").text).toBe("AB");
  });

  it("falls back to 7-bit ASCII when a run is a multiple of 7 but not of 8", () => {
    // H = 1001000, i = 1101001
    expect(binaryToText("10010001101001")).toMatchObject({ text: "Hi", isValid: true });
  });

  it("accepts commas, semicolons, pipes and 0b prefixes", () => {
    expect(binaryToText("01001000,01101001").text).toBe("Hi");
    expect(binaryToText("01001000, 01101001;00100001").text).toBe("Hi!");
    expect(binaryToText("0b01001000 0B01101001").text).toBe("Hi");
    expect(binaryToText("01001000|01101001").text).toBe("Hi");
  });

  it("accepts unpadded groups", () => {
    expect(binaryToText("1000001").text).toBe("A");
  });

  it("treats empty input as valid and empty", () => {
    expect(binaryToText("   ")).toEqual({
      text: "",
      charCount: 0,
      byteCount: 0,
      bitCount: 0,
      isValid: true,
      issues: [],
    });
  });

  it("decodes standard UTF-8 binary from other tools (я, 😀)", () => {
    expect(binaryToText("11010001 10001111")).toMatchObject({ text: "я", charCount: 1 });
    expect(binaryToText("11110000100111111001100010000000")).toMatchObject({
      text: "😀",
      charCount: 1,
      byteCount: 4,
    });
  });

  it("names a group that is not binary and counts only decoded bits", () => {
    const r = binaryToText("01001000 2 01101001");
    expect(r.text).toBe("Hi");
    expect(r.bitCount).toBe(16);
    expect(r.isValid).toBe(false);
    expect(r.issues).toEqual([{ kind: "not-binary", group: "2" }]);

    const word = binaryToText("hello");
    expect(word).toMatchObject({ text: "", bitCount: 0, isValid: false });
    expect(word.issues).toEqual([{ kind: "not-binary", group: "hello" }]);
  });

  it("flags a run that is not a whole number of bytes instead of guessing", () => {
    const r = binaryToText("1".repeat(30));
    expect(r).toMatchObject({ text: "", bitCount: 0, isValid: false });
    expect(r.issues).toEqual([{ kind: "not-whole-bytes", group: "1".repeat(30), bits: 30 }]);
    // The old code-point form of я (11 bits) is reported, not decoded to garbage.
    expect(binaryToText("10001001111").issues[0]).toMatchObject({ kind: "not-whole-bytes" });
  });

  it("warns when the bytes are not valid UTF-8", () => {
    // é as a Latin-1 / code-point byte
    const r = binaryToText("11101001");
    expect(r.isValid).toBe(false);
    expect(r.issues).toEqual([{ kind: "invalid-utf8" }]);
    expect(r.text).toBe("�");
  });

  it("decodes Windows-1251 when asked (11111111 = я)", () => {
    expect(binaryToText("11111111 11000000", { encoding: "windows-1251" })).toMatchObject({
      text: "яА",
      isValid: true,
    });
  });

  it("round-trips Unicode in UTF-8 with every separator", () => {
    const s = "Hello, World! café Привет 世界 👋";
    for (const separator of ["space", "none", "newline"] as const) {
      expect(binaryToText(textToBinary(s, { separator }).binary).text).toBe(s);
    }
  });

  it("round-trips Russian text in Windows-1251", () => {
    const s = "Съешь же ещё этих мягких французских булок";
    const bin = textToBinary(s, { encoding: "windows-1251", separator: "none" }).binary;
    expect(binaryToText(bin, { encoding: "windows-1251" }).text).toBe(s);
  });
});
