import { describe, expect, it } from "vitest";
import { decodePunycode, hostToUnicode } from "./_punycode.js";

describe("punycode decoding", () => {
  it("decodes RFC 3492 samples and common IDN labels", () => {
    expect(decodePunycode("e1afmkfd")).toBe("пример");
    expect(decodePunycode("p1ai")).toBe("рф");
    expect(decodePunycode("bcher-kva")).toBe("bücher");
    expect(decodePunycode("ihqwcrb4cv8a8dqg056pqjye")).toBe("他们为什么不说中文");
    expect(decodePunycode("b1abfaaepdrnnbgefbadotcwatmq2g4l")).toBe("почемужеонинеговорятпорусски");
  });

  it("returns null for broken input instead of garbage", () => {
    expect(decodePunycode("!!")).toBeNull();
    expect(decodePunycode("99999")).toBeNull(); // ends inside a number
    expect(decodePunycode("ab-z")).toBeNull();
    // Decodes to a lone surrogate, which is no character.
    expect(decodePunycode("zzzzzzzzzzzzzzzzzzzzzzzzz")).toBeNull();
  });

  it("converts only xn-- labels of a host", () => {
    expect(hostToUnicode("xn--e1afmkfd.xn--p1ai")).toBe("пример.рф");
    expect(hostToUnicode("www.xn--bcher-kva.de")).toBe("www.bücher.de");
    expect(hostToUnicode("example.com")).toBe("example.com");
    expect(hostToUnicode("xn--!!.com")).toBe("xn--!!.com");
  });
});
