import { domainToASCII, domainToUnicode as nodeDomainToUnicode } from "node:url";
import { describe, expect, it } from "vitest";
import {
  cp1251Byte,
  decode,
  detectScope,
  domainToAscii,
  domainToUnicode,
  encode,
  looksEncoded,
  punycodeDecode,
  punycodeEncode,
} from "./url-encoder.js";

function enc(input: string, options = {}) {
  const r = encode(input, options);
  if (!r.ok) throw new Error(`encode failed on ${input}`);
  return r;
}

describe("detectScope", () => {
  it("reads text with a scheme or www. as a whole URL, anything else as one value", () => {
    expect(detectScope("https://example.com/a")).toBe("url");
    expect(detectScope("  ftp://x")).toBe("url");
    expect(detectScope("www.example.com/a b")).toBe("url");
    expect(detectScope("hello world&a=b")).toBe("value");
    expect(detectScope("/path?x=1")).toBe("value");
    expect(detectScope("mailto:a@b.c")).toBe("value");
  });
});

describe("encode: one value", () => {
  it("matches encodeURIComponent", () => {
    const samples = ["a b&c=d/e?f#g", "AZaz09-_.!~*'()", "привет мир", "😀 €", "100%", ""];
    for (const s of samples) expect(enc(s, { scope: "value" }).output).toBe(encodeURIComponent(s));
    expect(enc("hello world&a=b").output).toBe("hello%20world%26a%3Db");
  });

  it("counts the characters it encoded", () => {
    expect(enc("a b&c", { scope: "value" }).encoded).toBe(2);
    expect(enc("abc", { scope: "value" }).encoded).toBe(0);
  });

  it("writes spaces as + like URLSearchParams when asked", () => {
    for (const s of ["a b!'()~*-._", "кот и пёс", "x=1&y=2"]) {
      const form = new URLSearchParams({ q: s }).toString().slice(2);
      expect(enc(s, { scope: "value", plusForSpace: true }).output).toBe(form);
    }
  });

  it("does not throw on a lone UTF-16 surrogate (writes U+FFFD)", () => {
    expect(enc("a\uD83D", { scope: "value" }).output).toBe("a%EF%BF%BD");
  });
});

describe("encode: whole URL", () => {
  it("keeps the scheme and the separators, encodes spaces and non-ASCII", () => {
    const r = enc("https://example.com/отчёт 2026.pdf?q=a b&x=1#top");
    expect(r.scope).toBe("url");
    expect(r.output).toBe(
      "https://example.com/%D0%BE%D1%82%D1%87%D1%91%D1%82%202026.pdf?q=a%20b&x=1#top",
    );
    expect(r.output).toBe(encodeURI("https://example.com/отчёт 2026.pdf?q=a b&x=1#top"));
  });

  it("does not encode existing escapes twice; a lone % becomes %25", () => {
    const r = enc("https://ex.com/a%20b c?p=100%");
    expect(r.output).toBe("https://ex.com/a%20b%20c?p=100%25");
    expect(r.kept).toBe(1);
    expect(looksEncoded("https://ex.com/a%20b")).toBe(true);
    expect(looksEncoded("https://ex.com/a b")).toBe(false);
    expect(looksEncoded("plain")).toBe(false);
  });

  it("writes a Cyrillic domain in punycode and keeps user, port and path", () => {
    const r = enc("https://Пример.рф/путь");
    expect(r.output).toBe("https://xn--e1afmkfd.xn--p1ai/%D0%BF%D1%83%D1%82%D1%8C");
    expect(r.punycode).toBe("xn--e1afmkfd.xn--p1ai");
    expect(enc("http://user@президент.рф:8080/").output).toBe(
      "http://user@xn--d1abbgf6aiiy.xn--p1ai:8080/",
    );
    expect(enc("www.пример.рф").output).toBe("www.xn--e1afmkfd.xn--p1ai");
    expect(enc("https://example.com/").punycode).toBeNull();
  });

  it("with + for spaces, uses + only in the query", () => {
    expect(enc("https://ex.com/a b?q=c d#e f", { plusForSpace: true }).output).toBe(
      "https://ex.com/a%20b?q=c+d#e%20f",
    );
  });
});

describe("encode: Windows-1251", () => {
  it("writes one byte per Cyrillic letter", () => {
    expect(enc("Привет", { scope: "value", charset: "windows-1251" }).output).toBe(
      "%CF%F0%E8%E2%E5%F2",
    );
    expect(enc("ёЁ №", { scope: "value", charset: "windows-1251" }).output).toBe("%B8%A8%20%B9");
  });

  it("reports the first character the charset has no code for", () => {
    expect(encode("ok 😀 €", { scope: "value", charset: "windows-1251" })).toEqual({
      ok: false,
      error: "charset",
      char: "😀",
      index: 3,
    });
    expect(cp1251Byte("€")).toBe(0x88);
    expect(cp1251Byte("A")).toBe(0x41);
    expect(cp1251Byte("中")).toBeNull();
  });
});

describe("decode: one value", () => {
  it("matches decodeURIComponent on valid input", () => {
    for (const s of ["привет мир", "a b&c=d/e?f#g", "😀", "q=кот & dog/😀?"]) {
      expect(decode(encodeURIComponent(s), { scope: "value" }).output).toBe(s);
    }
  });

  it("reads + as a space by default and keeps it when told", () => {
    expect(decode("a+b%20c").output).toBe("a b c");
    expect(decode("a+b%20c").plus).toBe(1);
    expect(decode("a+b%20c", { plusAsSpace: false }).output).toBe("a+b c");
    expect(decode("a%2Bb").output).toBe("a+b");
  });

  it("decodes what is valid and keeps bad sequences, listing them", () => {
    const r = decode("100% sure %D0%BF%zz");
    expect(r.output).toBe("100% sure п%zz");
    expect(r.invalid).toEqual(["%", "%zz"]);
    expect(r.invalidCount).toBe(2);
    const cut = decode("%E0%A4%A");
    expect(cut.output).toBe("%E0%A4%A");
    expect(cut.invalid).toEqual(["%E0", "%A4", "%A"]);
    expect(decode("%").invalid).toEqual(["%"]);
  });

  it("rejects overlong forms and surrogates like a fatal TextDecoder", () => {
    expect(decode("%C0%AF").invalid).toEqual(["%C0", "%AF"]);
    expect(decode("%ED%A0%80%D0%B0").invalidCount).toBe(3);
    expect(decode("%F4%90%80%80").invalidCount).toBe(4);
    expect(decode("%F0%9F%98%80").output).toBe("😀");
  });

  it("round-trips through encode", () => {
    const s = "q=кот & dog/😀? 100%";
    expect(decode(enc(s, { scope: "value" }).output, { scope: "value" }).output).toBe(s);
    expect(
      decode(enc(s, { scope: "value", plusForSpace: true }).output, { scope: "value" }).output,
    ).toBe(s);
  });
});

describe("decode: charsets", () => {
  it("finds Windows-1251 when the bytes are not UTF-8", () => {
    const r = decode("%CF%F0%E8%E2%E5%F2+%EC%E8%F0");
    expect(r.output).toBe("Привет мир");
    expect(r.charset).toBe("windows-1251");
    expect(r.charsetDetected).toBe(true);
    expect(r.invalidCount).toBe(0);
  });

  it("stays on UTF-8 when some bytes are valid UTF-8", () => {
    const r = decode("%D0%BF %FF");
    expect(r.charset).toBe("utf-8");
    expect(r.output).toBe("п %FF");
    expect(r.invalid).toEqual(["%FF"]);
  });

  it("decodes as asked", () => {
    expect(decode("%D0%BF", { charset: "windows-1251" }).output).toBe("Рї");
    expect(decode("%E0%E1%E2%E0", { charset: "utf-8" }).invalidCount).toBe(4);
  });

  it("does not guess Windows-1251 from bytes that are not Russian text", () => {
    expect(decode("%E0%A4%A").charset).toBe("utf-8");
    expect(decode("%FF%A4").charset).toBe("utf-8");
    expect(decode("%AB%D0%E0%E7%E4%E5%EB%BB %B9 1").output).toBe("«Раздел» № 1");
    expect(decode("%CF", { charset: "utf-8" }).invalid).toEqual(["%CF"]);
  });
});

describe("decode: whole URL", () => {
  it("keeps the escapes of separators, like decodeURI", () => {
    const url = "https://ex.com/%D0%B0%2Fb?next=https%3A%2F%2Fshop.example%2F%3Fa%3D1%26b%3D2";
    const r = decode(url);
    expect(r.scope).toBe("url");
    expect(r.output).toBe(decodeURI(url));
    expect(r.keptReserved).toEqual(["%2F", "%3A", "%3F", "%3D", "%26"]);
    expect(r.keptReservedCount).toBe(9);
    expect(decode(url, { scope: "value" }).output).toBe(decodeURIComponent(url));
  });

  it("reads + as a space only in the query", () => {
    const r = decode("https://ex.com/C++/?q=%D0%BA%D0%BE%D1%82+%D0%B8+%D0%BF%D1%91%D1%81#a+b");
    expect(r.output).toBe("https://ex.com/C++/?q=кот и пёс#a+b");
    expect(r.plus).toBe(2);
  });

  it("reads a punycode domain back", () => {
    const r = decode("https://xn--e1afmkfd.xn--p1ai/%D0%BF%D1%83%D1%82%D1%8C");
    expect(r.output).toBe("https://пример.рф/путь");
    expect(r.punycode).toBe("пример.рф");
    expect(decode("https://example.com/").punycode).toBeNull();
    expect(decode("https://xn--zz.com/").output).toBe("https://xn--zz.com/");
  });
});

describe("punycode", () => {
  it("encodes and decodes RFC 3492 labels, as node:url does", () => {
    const domains = [
      "пример.рф",
      "президент.рф",
      "münchen.de",
      "bücher.example",
      "例え.テスト",
      "ドメイン名例",
      "ПРИМЕР.РФ",
    ];
    for (const d of domains) {
      expect(domainToAscii(d)).toBe(domainToASCII(d));
      expect(domainToUnicode(domainToAscii(d))).toBe(nodeDomainToUnicode(domainToASCII(d)));
    }
    expect(punycodeEncode("bücher")).toBe("bcher-kva");
    expect(punycodeDecode("bcher-kva")).toBe("bücher");
    expect(punycodeEncode("abc")).toBe("abc-");
    expect(() => punycodeDecode("zz")).toThrow();
  });
});

describe("performance", () => {
  it("encodes and decodes 1 MB of text quickly", () => {
    const big = "Привет, мир & co / 100% ".repeat(45_000);
    const t0 = performance.now();
    const e = enc(big, { scope: "value" });
    const d = decode(e.output, { scope: "value" });
    expect(d.output).toBe(big);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});
