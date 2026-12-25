import { describe, expect, it } from "vitest";
import {
  BINARY_ENCODINGS,
  type BinaryEncoding,
  type BinarySeparator,
  binaryToText,
  breakdown,
  byteToBits,
  encodeText,
  suggestEncodings,
  textScore,
  textToBinary,
} from "./text-to-binary.js";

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

describe("more encodings", () => {
  it("writes UTF-16 as 16-bit code units, an emoji as a surrogate pair", () => {
    // я = U+044F
    expect(textToBinary("я", { encoding: "utf-16" })).toMatchObject({
      binary: "0000010001001111",
      charCount: 1,
      byteCount: 2,
      bitCount: 16,
    });
    // U+1F600 = D83D DE00
    expect(textToBinary("😀", { encoding: "utf-16" }).binary).toBe(
      "1101100000111101 1101111000000000",
    );
    expect(encodeText("Hi", "utf-16").bytes).toEqual(Uint8Array.of(0, 0x48, 0, 0x69));
  });

  it("reads UTF-16 groups and long runs of 16-bit units", () => {
    expect(binaryToText("0000010001001111 0000000001001000", { encoding: "utf-16" })).toMatchObject(
      {
        text: "яH",
        byteCount: 4,
        isValid: true,
      },
    );
    expect(binaryToText("00000100010011110000000001001000", { encoding: "utf-16" }).text).toBe(
      "яH",
    );
    // A short group is a code unit with its leading zeros left off.
    expect(binaryToText("1001000", { encoding: "utf-16" }).text).toBe("H");
    // 24 bits are not whole 16-bit units.
    expect(binaryToText("1".repeat(24), { encoding: "utf-16" }).issues).toEqual([
      { kind: "not-whole-bytes", group: "1".repeat(24), bits: 24 },
    ]);
  });

  it("replaces a lone UTF-16 surrogate and says so", () => {
    const r = binaryToText("1101100000111101 0000000001001000", { encoding: "utf-16" });
    expect(r.text).toBe("\uFFFDH");
    expect(r.issues).toEqual([{ kind: "invalid-utf16" }]);
  });

  it("encodes KOI8-R and CP866 from the platform decoder (я = D1 and EF)", () => {
    expect(textToBinary("я", { encoding: "koi8-r" }).binary).toBe("11010001");
    expect(textToBinary("я", { encoding: "ibm866" }).binary).toBe("11101111");
    expect(textToBinary("А", { encoding: "ibm866" }).binary).toBe("10000000");
    const s = "Съешь же ещё этих мягких французских булок";
    for (const encoding of ["koi8-r", "ibm866"] as const) {
      const bin = textToBinary(s, { encoding }).binary;
      expect(binaryToText(bin, { encoding }).text).toBe(s);
    }
  });

  it("names № as missing from KOI8-R, which Windows-1251 and CP866 have", () => {
    expect(textToBinary("№", { encoding: "koi8-r" }).unencodable).toEqual(["№"]);
    expect(textToBinary("№", { encoding: "windows-1251" }).binary).toBe("10111001");
    expect(textToBinary("№", { encoding: "ibm866" }).binary).toBe("11111100");
  });

  it("writes code points in base 2, at least 8 digits, never without a separator", () => {
    expect(textToBinary("Hя", { encoding: "code-points" })).toEqual({
      binary: "01001000 10001001111",
      charCount: 2,
      byteCount: null,
      bitCount: 19,
      unencodable: [],
    });
    expect(textToBinary("Hя", { encoding: "code-points", separator: "none" }).binary).toBe(
      "01001000 10001001111",
    );
    expect(textToBinary("😀", { encoding: "code-points" }).binary).toBe("11111011000000000");
  });

  it("reads code points, including the unpadded form other converters write", () => {
    expect(binaryToText("1001000 10001001111", { encoding: "code-points" })).toEqual({
      text: "Hя",
      charCount: 2,
      byteCount: null,
      bitCount: 18,
      isValid: true,
      issues: [],
    });
    const r = binaryToText(`1101100000111101 1 ${"1".repeat(22)}`, {
      encoding: "code-points",
    });
    expect(r.issues).toEqual([
      { kind: "not-code-point", group: "1101100000111101" },
      { kind: "not-code-point", group: "1".repeat(22) },
    ]);
    expect(r.text).toBe("\u0001");
  });

  it("round-trips mixed text in every encoding that can hold it", () => {
    const s = "Hello, мир! 2026";
    for (const encoding of BINARY_ENCODINGS) {
      for (const separator of ["space", "none", "newline"] as const) {
        const bin = textToBinary(s, { encoding, separator }).binary;
        expect(binaryToText(bin, { encoding }).text, `${encoding}/${separator}`).toBe(s);
      }
    }
  });

  it("decodes a megabit run without separators (no stack overflow)", () => {
    const s = "Привет, мир! ".repeat(80000);
    const bin = textToBinary(s, { separator: "none" }).binary;
    expect(bin.length).toBeGreaterThan(10_000_000);
    expect(binaryToText(bin).text).toBe(s);
  });
});

describe("breakdown", () => {
  it("lists each character with its code point and groups", () => {
    expect(breakdown("Hя", "utf-8")).toEqual({
      rows: [
        { char: "H", codePoint: 72, groups: ["01001000"] },
        { char: "я", codePoint: 1103, groups: ["11010001", "10001111"] },
      ],
      total: 2,
    });
    expect(breakdown("😀", "utf-16").rows[0].groups).toEqual([
      "1101100000111101",
      "1101111000000000",
    ]);
    // A character the code page lacks has no groups.
    expect(breakdown("я😀", "windows-1251").rows.map((r) => r.groups)).toEqual([["11111111"], []]);
  });

  it("stops at the limit but counts every character", () => {
    const r = breakdown("a".repeat(100), "utf-8", 64);
    expect(r.rows).toHaveLength(64);
    expect(r.total).toBe(100);
  });
});

describe("suggestEncodings", () => {
  const bin = (s: string, encoding: BinaryEncoding, separator: BinarySeparator = "space") =>
    textToBinary(s, { encoding, separator }).binary;
  const suggest = (binary: string, current: BinaryEncoding) =>
    suggestEncodings(binary, current, binaryToText(binary, { encoding: current }));
  const CODE_PAGES = ["windows-1251", "koi8-r", "ibm866"] as const;

  it("finds the Cyrillic code page of bytes that are not UTF-8", () => {
    for (const encoding of CODE_PAGES) {
      expect(suggest(bin("Привет, мир", encoding), "utf-8")).toEqual([
        { encoding, text: "Привет, мир" },
      ]);
      expect(suggest(bin("ПРИВЕТ", encoding), "utf-8")[0]?.encoding).toBe(encoding);
    }
  });

  // Regression: the old letter-share test picked KOI8-R for «дом» in Windows-1251.
  const WORDS = (
    "дом мама папа мир код байт кофе компьютер буква привет пока нет хорошо спасибо человек " +
    "время жизнь работа слово друг голова вопрос вода город земля отец женщина ночь машина " +
    "любовь школа книга стол окно дверь улица небо солнце море лес снег хлеб молоко чай " +
    "кошка собака утро вечер зима лето музыка песня фильм урок учитель текст файл число " +
    "память экран телефон семья брат сестра бабушка тест ответ задача счастье дорога ёлка"
  ).split(" ");
  const PHRASES = ["Я тебя люблю", "Ты лучший", "С днём рождения", "Мама мыла раму", "Москва"];

  it("tells Windows-1251, KOI8-R and CP866 apart on short words, never a wrong page first", () => {
    const counts: string[] = [];
    const items = [...WORDS, ...PHRASES];
    for (const encoding of CODE_PAGES) {
      for (const current of ["utf-8", ...CODE_PAGES.filter((e) => e !== encoding)] as const) {
        let alone = 0;
        for (const w of items) {
          const s = suggest(bin(w, encoding), current).map((x) => x.encoding);
          // The right page alone, the right page among close candidates, or silence.
          if (s.length) expect(s, `${w}: ${encoding} read as ${current}`).toContain(encoding);
          if (s.length === 1) alone++;
        }
        counts.push(`${encoding} as ${current}: ${alone}/${items.length}`);
      }
    }
    // Measured 2026-12-21: the right page alone for 72–76 of 76 in every pair.
    for (const c of counts) {
      const [alone, total] = c.split(": ")[1].split("/").map(Number);
      expect(alone / total, counts.join("; ")).toBeGreaterThanOrEqual(0.9);
    }
    expect(suggest(bin("дом", "windows-1251"), "utf-8")).toEqual([
      { encoding: "windows-1251", text: "дом" },
    ]);
    expect(suggest(bin("мама", "koi8-r"), "utf-8")).toEqual([{ encoding: "koi8-r", text: "мама" }]);
    expect(suggest(bin("Я тебя люблю", "koi8-r"), "windows-1251")[0]?.encoding).toBe("koi8-r");
    expect(suggest(bin("Ты лучший", "windows-1251"), "koi8-r")[0]?.encoding).toBe("windows-1251");
  });

  it("stays quiet when the chosen encoding already reads right", () => {
    const extra = [
      "Hello",
      "café",
      "über",
      "£5",
      "€",
      "😀",
      "你好世界",
      "сам",
      "там",
      "сон",
      "Київ",
    ];
    for (const encoding of BINARY_ENCODINGS) {
      for (const w of [...WORDS, ...PHRASES, ...extra]) {
        const r = textToBinary(w, { encoding });
        if (r.unencodable.length) continue;
        expect(suggest(r.binary, encoding), `${w} in ${encoding}`).toEqual([]);
      }
    }
  });

  // Note: CP866 «сам» is E1 A0 AC, valid UTF-8 for the Mongolian ᠬ.
  it("does not offer UTF-8 for a code-page word that is UTF-8 by accident", () => {
    expect(binaryToText(bin("сам", "ibm866")).isValid).toBe(true);
    expect(suggest(bin("сам", "ibm866"), "ibm866")).toEqual([]);
  });

  // Regression: é as a code point is one byte, 11101001, and the old version
  // answered with KOI8-R «cafИ».
  it("reads Latin-1 / code-point bytes of accented Latin text as code points", () => {
    for (const w of [
      "café",
      "résumé",
      "naïve",
      "Hi é",
      "señor",
      "über",
      "garçon",
      "München",
      "déjà vu",
    ]) {
      expect(suggest(bin(w, "code-points"), "utf-8"), w).toEqual([
        { encoding: "code-points", text: w },
      ]);
    }
    expect(suggest(bin("£5", "code-points"), "utf-8")[0]).toEqual({
      encoding: "code-points",
      text: "£5",
    });
  });

  it("offers code points for 9–21-bit groups other converters write", () => {
    expect(suggest("10000111111 10001000000 10000111000", "utf-8")).toEqual([
      { encoding: "code-points", text: "при" },
    ]);
  });

  // Note: € as a code point is 14 bits, which also reads as two 7-bit characters.
  it("offers code points for a 14-bit group that UTF-8 mode reads as 7-bit ASCII", () => {
    expect(binaryToText("10000010101100").text).toBe("A,");
    expect(suggest("10000010101100", "utf-8")).toEqual([{ encoding: "code-points", text: "€" }]);
  });

  it("offers UTF-16 when 16-bit groups read as control characters", () => {
    expect(suggest(bin("привет", "utf-16"), "utf-8")).toEqual([
      { encoding: "utf-16", text: "привет" },
    ]);
    expect(suggest(bin("Hi", "utf-16"), "utf-8")).toEqual([{ encoding: "utf-16", text: "Hi" }]);
  });

  it("offers UTF-8 back from every other encoding", () => {
    for (const current of ["windows-1251", "koi8-r", "ibm866", "utf-16", "code-points"] as const) {
      expect(suggest(bin("привет", "utf-8"), current), current).toEqual([
        { encoding: "utf-8", text: "привет" },
      ]);
    }
  });

  it("lists every candidate when one byte could be a letter in several code pages", () => {
    const s = suggest(bin("Я", "koi8-r"), "utf-8");
    expect(s.length).toBeGreaterThan(1);
    expect(s.map((x) => x.encoding)).toContain("koi8-r");
  });

  // Regression: the old 2,048-group sample cut a two-byte letter in half, so valid
  // UTF-8 got a Windows-1251 suggestion and the way back from Windows-1251 was lost.
  it("never cuts a character when it samples a long input", () => {
    const base = "Привет, мир! Это проверка. ".repeat(100);
    const s = base.slice(0, 1177);
    for (const separator of ["space", "none", "newline"] as const) {
      const binary = bin(s, "utf-8", separator);
      const full = binaryToText(binary);
      expect(full.isValid).toBe(true);
      expect(full.text).toBe(s);
      expect(suggestEncodings(binary, "utf-8", full)).toEqual([]);
      expect(suggestEncodings(binary, "utf-8")).toEqual([]);
      expect(suggest(binary, "windows-1251")[0]?.encoding).toBe("utf-8");
    }
    for (let n = 1150; n < 1250; n++) {
      expect(suggestEncodings(bin(base.slice(0, n), "utf-8"), "utf-8"), String(n)).toEqual([]);
    }
  });

  it("stays fast on a megabyte of binary", () => {
    const text = "Съешь же ещё этих мягких французских булок, да выпей чаю. ".repeat(20000);
    const binary = bin(text, "koi8-r", "none");
    const t0 = performance.now();
    expect(suggestEncodings(binary, "utf-8")[0]?.encoding).toBe("koi8-r");
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it("ignores input that is not binary", () => {
    expect(suggest("01001000 2", "utf-8")).toEqual([]);
    expect(suggest("", "utf-8")).toEqual([]);
  });
});

describe("textScore", () => {
  it("scores real words above their misread forms", () => {
    expect(textScore("кофе")).toBeGreaterThan(textScore("ЙНТЕ"));
    expect(textScore("café")).toBeGreaterThan(textScore("cafИ"));
    expect(textScore("Привет")).toBeGreaterThan(textScore("РџСЂРёРІРµС‚"));
    expect(textScore("эхо")).toBeGreaterThan(textScore("¤їю"));
  });
});
