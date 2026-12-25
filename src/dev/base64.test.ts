import { describe, expect, it } from "vitest";
import {
  BASE64_ALPHABET,
  decodeBase64,
  decodeEncodedWords,
  detectFileType,
  detectUtf16,
  encodeBase64,
  encodeBytes,
  encodeText,
  encodedLength,
  guessCodePage,
  hasBinaryBytes,
  hexDump,
  looksLikeBase64,
  parseBase64,
  textToBytes,
} from "./base64.js";

const bytesOf = (...b: number[]) => new Uint8Array(b);

describe("encodeBase64", () => {
  it("encodes RFC 4648 test vectors", () => {
    // RFC 4648 §10
    expect(encodeBase64("")).toBe("");
    expect(encodeBase64("f")).toBe("Zg==");
    expect(encodeBase64("fo")).toBe("Zm8=");
    expect(encodeBase64("foo")).toBe("Zm9v");
    expect(encodeBase64("foob")).toBe("Zm9vYg==");
    expect(encodeBase64("fooba")).toBe("Zm9vYmE=");
    expect(encodeBase64("foobar")).toBe("Zm9vYmFy");
  });

  it("encodes UTF-8 (Cyrillic, emoji)", () => {
    // "Привет" = D0 9F D1 80 D0 B8 D0 B2 D0 B5 D1 82
    expect(encodeBase64("Привет")).toBe("0J/RgNC40LLQtdGC");
    // U+1F600 = F0 9F 98 80
    expect(encodeBase64("😀")).toBe("8J+YgA==");
  });

  it("matches Buffer for every byte value and many lengths", () => {
    const all = Uint8Array.from({ length: 256 * 3 + 2 }, (_, i) => (i * 7) & 255);
    for (const len of [0, 1, 2, 3, 4, 5, 100, 255, 256, all.length]) {
      const b = all.subarray(0, len);
      expect(encodeBytes(b)).toBe(Buffer.from(b).toString("base64"));
      expect(encodeBytes(b, { urlSafe: true, padding: false })).toBe(
        Buffer.from(b).toString("base64url"),
      );
    }
  });

  it("base64url swaps + and / for - and _", () => {
    // FB FF BF → +/+/ in the standard alphabet.
    expect(encodeBytes(bytesOf(0xfb, 0xff, 0xbf))).toBe("+/+/");
    expect(encodeBytes(bytesOf(0xfb, 0xff, 0xbf), { urlSafe: true })).toBe("-_-_");
  });

  it("drops padding on request", () => {
    expect(encodeBase64("f", { padding: false })).toBe("Zg");
    expect(encodeBase64("fo", { padding: false })).toBe("Zm8");
    expect(encodeBase64("foo", { padding: false })).toBe("Zm9v");
  });

  it("wraps lines with CRLF at 76 (MIME) or 64 (PEM)", () => {
    const b = new Uint8Array(100).fill(0x41);
    const mime = encodeBytes(b, { lineLength: 76 });
    const lines = mime.split("\r\n");
    expect(lines.map((l) => l.length)).toEqual([76, 60]);
    expect(lines.join("")).toBe(encodeBytes(b));
    expect(encodeBytes(b, { lineLength: 64 }).split("\r\n")[0]).toHaveLength(64);
    expect(encodeBytes(new Uint8Array(57), { lineLength: 76 })).not.toContain("\n");
  });

  it("encodes megabytes quickly", () => {
    const big = new Uint8Array(8 * 1024 * 1024).map((_, i) => i & 255);
    const t = performance.now();
    const out = encodeBytes(big);
    expect(performance.now() - t).toBeLessThan(3000);
    expect(out).toHaveLength(encodedLength(big.length));
    expect(out.slice(0, 12)).toBe(Buffer.from(big.subarray(0, 9)).toString("base64"));
  });
});

describe("encodedLength", () => {
  it("is 4 characters per 3 bytes, rounded up", () => {
    expect([0, 1, 2, 3, 4, 100, 1024].map((n) => encodedLength(n))).toEqual([
      0, 4, 4, 4, 8, 136, 1368,
    ]);
    expect(encodedLength(1, { padding: false })).toBe(2);
    expect(encodedLength(2, { padding: false })).toBe(3);
  });

  it("counts CRLF between lines and agrees with encodeBytes", () => {
    for (const n of [0, 1, 56, 57, 58, 1000]) {
      for (const lineLength of [0, 64, 76]) {
        expect(encodeBytes(new Uint8Array(n), { lineLength })).toHaveLength(
          encodedLength(n, { lineLength }),
        );
      }
    }
  });
});

describe("textToBytes and encodeText", () => {
  it("encodes Cyrillic in Windows-1251 and KOI8-R", () => {
    // П р и в е т in Windows-1251: CF F0 E8 E2 E5 F2; in KOI8-R: F0 D2 C9 D7 C5 D4.
    const w = textToBytes("Привет", "windows-1251");
    expect(w.ok && Array.from(w.bytes)).toEqual([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
    const k = textToBytes("Привет", "koi8-r");
    expect(k.ok && Array.from(k.bytes)).toEqual([0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4]);
    expect(encodeText("Привет", { charset: "windows-1251" })).toEqual({
      ok: true,
      base64: "z/Do4uXy",
      byteLength: 6,
    });
    const yo = textToBytes("ёЁ№", "windows-1251");
    expect(yo.ok && Array.from(yo.bytes)).toEqual([0xb8, 0xa8, 0xb9]);
  });

  it("encodes Latin-1 letters and the euro sign in Windows-1252", () => {
    const r = textToBytes("café €", "windows-1252");
    expect(r.ok && Array.from(r.bytes)).toEqual([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80]);
  });

  it("reports a character the code page lacks instead of writing ?", () => {
    const r = encodeText("ok 😀", { charset: "windows-1251" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("unmappable");
      expect(r.char).toBe("😀");
      expect(r.index).toBe(3);
    }
    expect(encodeText("€", { charset: "koi8-r" }).ok).toBe(false);
  });

  it("encodes UTF-8 by default and passes the options through", () => {
    expect(encodeText("Привет")).toEqual({ ok: true, base64: "0J/RgNC40LLQtdGC", byteLength: 12 });
    const r = encodeText("\u00fb\u00ff", { urlSafe: true, padding: false });
    expect(r.ok && r.base64).toBe("w7vDvw");
  });
});

describe("parseBase64", () => {
  it("reads RFC 4648 vectors, with and without padding", () => {
    for (const [b64, text] of [
      ["Zg==", "f"],
      ["Zg", "f"],
      ["Zm8=", "fo"],
      ["Zm8", "fo"],
      ["Zm9vYmFy", "foobar"],
    ]) {
      const r = parseBase64(b64);
      expect(r.ok && Buffer.from(r.bytes).toString("latin1")).toBe(text);
    }
  });

  it("accepts base64url and says so", () => {
    const r = parseBase64("SGVsbG8_d29ybGQ-");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Array.from(r.bytes)).toEqual([...Buffer.from("SGVsbG8_d29ybGQ-", "base64url")]);
      expect(r.urlSafe).toBe(true);
    }
    const std = parseBase64("+/+/");
    expect(std.ok && std.urlSafe).toBe(false);
  });

  it("ignores whitespace and line breaks anywhere", () => {
    const r = parseBase64("  Zm9v\r\nYm\tFy \n");
    expect(r.ok && Buffer.from(r.bytes).toString()).toBe("foobar");
  });

  it("strips a data: URI prefix and keeps its MIME type", () => {
    const r = parseBase64("data:image/png;base64,iVBORw0KGgo=");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.mime).toBe("image/png");
      expect(Array.from(r.bytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }
    const t = parseBase64("data:text/plain;charset=utf-8;base64,SGk=");
    expect(t.ok && t.mime).toBe("text/plain");
  });

  it("strips quotes around a value copied from code", () => {
    const r = parseBase64('"SGk="');
    expect(r.ok && Buffer.from(r.bytes).toString()).toBe("Hi");
    const s = parseBase64("'SGk='");
    expect(s.ok && Buffer.from(s.bytes).toString()).toBe("Hi");
  });

  it("leaves MIME encoded words to decodeEncodedWords", () => {
    expect(parseBase64("=?UTF-8?B?0J/RgNC4?=")).toMatchObject({ ok: false, char: "?" });
  });

  it("names the bad character and its line and column", () => {
    const r = parseBase64("Zm9v\nYm!y");
    expect(r).toMatchObject({ ok: false, code: "invalid-char", char: "!", line: 2, column: 3 });
    const cyr = parseBase64("Zm9vЖ");
    expect(cyr).toMatchObject({ ok: false, code: "invalid-char", char: "Ж", line: 1, column: 5 });
  });

  it("rejects a dangling single character and padding in the middle", () => {
    expect(parseBase64("a")).toMatchObject({ ok: false, code: "bad-length" });
    expect(parseBase64("Zm9vY")).toMatchObject({ ok: false, code: "bad-length" });
    expect(parseBase64("Zm9v=YmFy")).toMatchObject({
      ok: false,
      code: "bad-padding",
      char: "=",
      column: 5,
    });
    expect(parseBase64("Zg===")).toMatchObject({ ok: false, code: "bad-padding" });
    expect(parseBase64("Zm8==")).toMatchObject({ ok: false, code: "bad-padding" });
  });

  it("gives zero bytes for empty or blank input", () => {
    for (const s of ["", "   \n"]) {
      const r = parseBase64(s);
      expect(r.ok && r.bytes.length).toBe(0);
    }
  });

  it("decodes megabytes quickly", () => {
    const big = Buffer.alloc(6 * 1024 * 1024, 7).toString("base64");
    const t = performance.now();
    const r = parseBase64(big);
    expect(performance.now() - t).toBeLessThan(3000);
    expect(r.ok && r.bytes.length).toBe(6 * 1024 * 1024);
  });
});

describe("decodeBase64", () => {
  it("decodes RFC 4648 vectors and UTF-8", () => {
    expect(decodeBase64("Zm9vYmFy")).toMatchObject({ result: "foobar", error: null, code: null });
    expect(decodeBase64("0J/RgNC40LLQtdGC").result).toBe("Привет");
    expect(decodeBase64("8J+YgA==").result).toBe("😀");
  });

  it("decodes empty input to empty text", () => {
    expect(decodeBase64("")).toMatchObject({ result: "", error: null });
  });

  it("round-trips arbitrary text", () => {
    const s = "Mixed: ÄÖÜ ß — 中文 — 👨‍👩‍👧\r\n\ttab";
    expect(decodeBase64(encodeBase64(s)).result).toBe(s);
    expect(decodeBase64(encodeBase64(s, { urlSafe: true, padding: false })).result).toBe(s);
    expect(decodeBase64(encodeBase64(s, { lineLength: 76 })).result).toBe(s);
  });

  it("returns an error, not a throw, for invalid Base64", () => {
    expect(decodeBase64("not base64!")).toMatchObject({
      result: null,
      error: "Invalid Base64 string",
      code: "invalid-char",
    });
    expect(decodeBase64("a").code).toBe("bad-length");
    expect(decodeBase64("Zm9v=YmFy").code).toBe("bad-padding");
  });

  it("decodes base64url that used to fail", () => {
    expect(decodeBase64("SGVsbG8_d29ybGQ-")).toMatchObject({ code: null, urlSafe: true });
    expect(decodeBase64("SGVsbG8_d29ybGQ-").result).toBe(
      Buffer.from("SGVsbG8_d29ybGQ-", "base64url").toString("utf8"),
    );
  });

  it("reports a JPEG as binary instead of replacement characters", () => {
    const r = decodeBase64("/9j/4AAQSkZJRgABAQ==");
    expect(r.result).toBeNull();
    expect(r.code).toBe("binary");
    expect(r.fileType).toMatchObject({ format: "JPEG", ext: "jpg", kind: "image" });
    expect(Array.from(r.bytes ?? [])).toEqual([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01,
    ]);
  });

  it("reports unknown bytes with control characters as binary", () => {
    const r = decodeBase64(Buffer.from([1, 2, 3, 0, 250]).toString("base64"));
    expect(r).toMatchObject({ result: null, code: "binary", fileType: null });
  });

  it("reads Windows-1251 text that is not UTF-8 and says it guessed", () => {
    // "Привет, мир" in Windows-1251.
    const r = decodeBase64("z/Do4uXyLCDs6PA=");
    expect(r).toMatchObject({ result: "Привет, мир", charset: "windows-1251", fallback: true });
  });

  it("reads KOI8-R text by the same guess", () => {
    const koi = Buffer.from([0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4, 0x20, 0xcd, 0xc9, 0xd2]);
    const r = decodeBase64(koi.toString("base64"));
    expect(r).toMatchObject({ result: "Привет мир", charset: "koi8-r", fallback: true });
  });

  it("uses the charset given, without guessing", () => {
    const r = decodeBase64("z/Do4uXy", "koi8-r");
    expect(r.charset).toBe("koi8-r");
    expect(r.fallback).toBe(false);
    expect(r.result).not.toBe("Привет");
    expect(decodeBase64("z/Do4uXy", "windows-1251").result).toBe("Привет");
    // 0x80 is the euro sign in Windows-1252, the same in Node and in browsers.
    expect(decodeBase64(Buffer.from([0x80, 0x31]).toString("base64"), "windows-1252").result).toBe(
      "€1",
    );
  });

  it("reads an encoded word in the charset it names", () => {
    const r = decodeBase64("=?windows-1251?B?z/Do4uXy?=");
    expect(r).toMatchObject({ result: "Привет", charset: "windows-1251", fallback: false });
  });
});

describe("guessCodePage", () => {
  it("tells Windows-1251, KOI8-R and Windows-1252 apart", () => {
    const w1251 = Buffer.from([0xef, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]); // привет
    const koi = Buffer.from([0xd0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4]); // привет
    const latin = Buffer.from("caf\u00e9 cr\u00e8me br\u00fbl\u00e9e", "latin1");
    expect(guessCodePage(w1251)).toBe("windows-1251");
    expect(guessCodePage(koi)).toBe("koi8-r");
    expect(guessCodePage(latin)).toBe("windows-1252");
  });
});

describe("detectFileType", () => {
  it("knows common signatures", () => {
    const png = bytesOf(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    expect(detectFileType(png)?.format).toBe("PNG");
    expect(detectFileType(Buffer.from("%PDF-1.7\n"))?.ext).toBe("pdf");
    expect(detectFileType(Buffer.from("GIF89a\x10\0\x10\0"))?.mime).toBe("image/gif");
    expect(detectFileType(bytesOf(0x50, 0x4b, 0x03, 0x04))?.kind).toBe("archive");
    expect(detectFileType(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))?.format).toBe("WebP");
    expect(detectFileType(Buffer.from("\0\0\0\x20ftypisom"))?.format).toBe("MP4");
    expect(detectFileType(Buffer.from("wOF2\0\x01\0\0"))?.format).toBe("WOFF2");
    expect(detectFileType(Buffer.from("Hello"))).toBeNull();
  });
});

describe("hasBinaryBytes", () => {
  it("allows tabs and line breaks, not NUL or ESC", () => {
    expect(hasBinaryBytes(Buffer.from("a\tb\r\nc\f"))).toBe(false);
    expect(hasBinaryBytes(bytesOf(0x61, 0x00))).toBe(true);
    expect(hasBinaryBytes(bytesOf(0x1b))).toBe(true);
    expect(hasBinaryBytes(bytesOf(0x7f))).toBe(true);
  });
});

describe("hexDump", () => {
  it("prints offset, hex and ASCII, 16 bytes a line", () => {
    const dump = hexDump(Buffer.from("Hello, World!\u0000\u0001\u0002ABC"));
    expect(dump.split("\n")).toEqual([
      "00000000  48 65 6c 6c 6f 2c 20 57  6f 72 6c 64 21 00 01 02  |Hello, World!...|",
      "00000010  41 42 43                                          |ABC|",
    ]);
  });

  it("stops at maxBytes", () => {
    expect(hexDump(new Uint8Array(100), 32).split("\n")).toHaveLength(2);
  });
});

describe("looksLikeBase64", () => {
  it("spots Base64 pasted into the encoder", () => {
    expect(looksLikeBase64("SGVsbG8sIFdvcmxkIQ==")).toBe(true);
    expect(looksLikeBase64("0J/RgNC40LLQtdGC")).toBe(true);
    expect(looksLikeBase64("/9j/4AAQSkZJRgABAQ==")).toBe(true);
  });

  it("leaves ordinary text alone", () => {
    for (const s of ["Hello, World!", "Encyclopaedia", "password", "Привет", "abc", "12345678"]) {
      expect(looksLikeBase64(s)).toBe(false);
    }
  });
});

describe("BASE64_ALPHABET", () => {
  it("has 64 distinct characters", () => {
    expect(new Set(BASE64_ALPHABET).size).toBe(64);
  });
});

const b64 = (text: string, enc: BufferEncoding = "utf8") =>
  Buffer.from(text, enc).toString("base64");

describe("text that starts like a file signature", () => {
  it("decodes text starting with BM, ID3, OTTO, GIF8, OggS, Rar!, fLaC, wOFF, RIFF as text", () => {
    for (const text of [
      "BMW X5 xDrive30d, 2020",
      "BMI: 23.4 (normal weight)",
      "ID3 tags hold the artist and title",
      "OTTO GmbH & Co KG",
      "GIF89a is the animated variant",
      "OggS is the page marker",
      "Rar! said the dog",
      "fLaC files are lossless",
      "wOFF and wOF2 web fonts",
      "RIFF....WAVE header text",
    ]) {
      const r = decodeBase64(b64(text));
      expect(r, text).toMatchObject({ result: text, code: null, fileType: null, charset: "utf-8" });
    }
    expect(decodeBase64("Qk1XIFg1IHhEcml2ZTMwZCwgMjAyMA==").result).toBe("BMW X5 xDrive30d, 2020");
  });

  it("still recognises real files with those signatures", () => {
    // BMP: "BM", file size 70 (LE), reserved zeros, pixel data offset 54.
    const bmp = bytesOf(0x42, 0x4d, 70, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0);
    expect(detectFileType(bmp)?.format).toBe("BMP");
    expect(decodeBase64(Buffer.from(bmp).toString("base64"))).toMatchObject({
      code: "binary",
      fileType: { format: "BMP" },
    });
    expect(detectFileType(Buffer.from("ID3     "))?.format).toBe("MP3");
    expect(detectFileType(Buffer.from("OTTO  "))?.format).toBe("OTF");
    expect(detectFileType(Buffer.from("OggS   "))?.format).toBe("Ogg");
    expect(detectFileType(Buffer.from("Rar! "))?.format).toBe("RAR");
    expect(detectFileType(Buffer.from("RIFF$  WAVEfmt "))?.format).toBe("WAV");
    expect(detectFileType(Buffer.from("%PDF-1.4\n"))?.format).toBe("PDF");
  });

  it("does not offer to decode text-like Base64 as a file", () => {
    expect(detectFileType(Buffer.from("BMW X5 xDrive30d"))).toBeNull();
    expect(looksLikeBase64(b64("OTTO GmbH & Co KG"))).toBe(true);
  });
});

describe("decodeEncodedWords", () => {
  it("keeps the plain text around the words", () => {
    expect(decodeBase64("Re: =?UTF-8?B?0J/RgNC40LLQtdGC?=")).toMatchObject({
      result: "Re: Привет",
      charset: "utf-8",
      words: 1,
      fallback: false,
      parseError: null,
    });
    expect(decodeBase64("Subject: =?UTF-8?B?0J/RgNC40LLQtdGC?= (2)").result).toBe(
      "Subject: Привет (2)",
    );
  });

  it("reads every word in its own charset", () => {
    const r = decodeBase64("=?UTF-8?B?0J/RgNC40LLQtdGC?= =?windows-1251?B?z/Do4uXy?=");
    expect(r).toMatchObject({ result: "ПриветПривет", charset: "utf-8, windows-1251", words: 2 });
    const koi = Buffer.from([0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4]).toString("base64");
    expect(decodeBase64(`=?koi8-r?B?${koi}?= - =?WINDOWS-1251?b?z/Do4uXy?=`).result).toBe(
      "Привет - Привет",
    );
  });

  it("joins a letter split between two words and drops the space between words", () => {
    // "Привет" = d0 9f d1 80 d0 b8 d0 b2 d0 b5 d1 82; the cut falls inside "и".
    const bytes = Buffer.from("Привет");
    const a = bytes.subarray(0, 5).toString("base64");
    const b = bytes.subarray(5).toString("base64");
    expect(decodeBase64(`=?utf-8?B?${a}?=\r\n =?utf-8?B?${b}?=`).result).toBe("Привет");
  });

  it("decodes Q words and the language suffix", () => {
    expect(decodeBase64("=?UTF-8?Q?Caf=C3=A9_cr=C3=A8me?=").result).toBe("Café crème");
    expect(decodeBase64("=?ISO-8859-1*fr?Q?caf=E9?= ok").result).toBe("café ok");
  });

  it("guesses when the named charset does not fit", () => {
    const r = decodeBase64("=?x-unknown?B?z/Do4uXy?=");
    expect(r).toMatchObject({ result: "Привет", charset: "windows-1251", fallback: true });
  });

  it("points at a bad character inside a word", () => {
    const r = decodeEncodedWords("Re: =?UTF-8?B?0J/R!gNC4?=");
    expect(r).toMatchObject({ ok: false, code: "invalid-char", char: "!", line: 1, column: 19 });
  });

  it("returns null without encoded words", () => {
    expect(decodeEncodedWords("SGk=")).toBeNull();
  });
});

describe("Cyrillic in capitals", () => {
  it("tells Windows-1251 from KOI8-R by letter frequency", () => {
    const w1251 = Buffer.from([0xcf, 0xd0, 0xc8, 0xc2, 0xc5, 0xd2, 0x20, 0xcc, 0xc8, 0xd0]);
    const koi = Buffer.from([0xf0, 0xf2, 0xe9, 0xf7, 0xe5, 0xf4, 0x20, 0xed, 0xe9, 0xf2]);
    expect(guessCodePage(w1251)).toBe("windows-1251");
    expect(guessCodePage(koi)).toBe("koi8-r");
    expect(decodeBase64(w1251.toString("base64")).result).toBe("ПРИВЕТ МИР");
    expect(decodeBase64(koi.toString("base64")).result).toBe("ПРИВЕТ МИР");
    // A 1С-style upper-case name.
    const name = "ООО РОМАШКА ИНН 7701234567";
    const r = decodeBase64(encodeTextOk(name, "windows-1251"));
    expect(r).toMatchObject({ result: name, charset: "windows-1251" });
  });
});

function encodeTextOk(text: string, charset: "windows-1251" | "koi8-r" | "utf-16le"): string {
  const r = encodeText(text, { charset });
  if (!r.ok) throw new Error(r.error);
  return r.base64;
}

describe("UTF-16", () => {
  it("reads a PowerShell -EncodedCommand payload", () => {
    const cmd = "Get-Process | Where-Object CPU -gt 100";
    const r = decodeBase64(b64(cmd, "utf16le"));
    expect(r).toMatchObject({ result: cmd, charset: "utf-16le", fallback: true, code: null });
  });

  it("reads Cyrillic UTF-16LE, and UTF-16BE with a byte order mark", () => {
    expect(decodeBase64(b64("Привет, мир", "utf16le")).result).toBe("Привет, мир");
    const be = Buffer.from([0xfe, 0xff, 0x00, 0x48, 0x00, 0x69]);
    expect(decodeBase64(be.toString("base64"))).toMatchObject({
      result: "Hi",
      charset: "utf-16be",
    });
  });

  it("keeps zeros and other binary data binary", () => {
    expect(decodeBase64(Buffer.alloc(64).toString("base64")).code).toBe("binary");
    expect(detectUtf16(bytesOf(1, 0, 2, 0, 3, 0, 4, 0))).toBe("utf-16le");
    expect(decodeBase64(Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]).toString("base64")).code).toBe(
      "binary",
    );
  });

  it("encodes and decodes UTF-16LE when it is chosen", () => {
    const cmd = "Get-Date";
    expect(encodeTextOk(cmd, "utf-16le")).toBe(b64(cmd, "utf16le"));
    expect(decodeBase64(b64("Привет", "utf16le"), "utf-16le").result).toBe("Привет");
  });
});
