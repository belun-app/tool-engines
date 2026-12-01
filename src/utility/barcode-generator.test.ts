import { describe, expect, it } from "vitest";
import { seededRandom } from "../_random.js";
import { crc32 } from "../_zip.js";
import {
  BARCODE_SAMPLES,
  BARCODE_SYMBOLOGIES,
  BULK_MAX,
  type BarcodeOptions,
  type BarcodeResult,
  type BarcodeSymbology,
  SHEETS,
  aiSpecs,
  barcodePdf,
  bulkCsv,
  code128FontText,
  code128Meaning,
  compressUpcA,
  decodeImage,
  decodeRow,
  detectSymbology,
  drawBarcode,
  drawingToSvg,
  expandUpcE,
  explainCode128,
  fitLabel,
  generateBarcode,
  gs1CheckOk,
  gtinForms,
  importList,
  labelOrigin,
  layoutSheet,
  parseBulk,
  parseGs1,
  prefixInfo,
  prefixInfo8,
  priceCheckDigit,
  printVerdict,
  randomBarcodeValue,
  randomLines,
  readBack,
  readEscapes,
  scanContrast,
  scanRow,
  sequenceLines,
  snapModule,
  splitGs1,
  uniqueName,
  weightLabel,
  withPngDpi,
} from "./barcode-generator.js";

/** Expand run-length module widths (bar first) back into a 1/0 module string. */
function toBinary(widths: number[]): string {
  return widths.map((w, i) => (i % 2 === 0 ? "1" : "0").repeat(w)).join("");
}

/** Split Code 128 widths into 6-wide symbols (the trailing stop symbol is 7 wide). */
function code128Symbols(widths: number[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < widths.length - 7; i += 6) out.push(widths.slice(i, i + 6).join(""));
  out.push(widths.slice(-7).join(""));
  return out;
}

// EAN/UPC digit encodings from the GS1 General Specifications (figure 5.2.1.2.1-2).
const L = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
// R = bitwise complement of L, G = R reversed.
const R = L.map((s) => [...s].map((b) => (b === "1" ? "0" : "1")).join(""));
const G = R.map((s) => [...s].reverse().join(""));

describe("EAN-13", () => {
  it("computes the GS1 check digit for real barcodes", () => {
    // Stabilo pen (Wikipedia's EAN-13 example), GS1's example number, an ISBN-13.
    expect(generateBarcode("400638133393", "ean13").text).toBe("4006381333931");
    expect(generateBarcode("590123412345", "ean13").text).toBe("5901234123457");
    expect(generateBarcode("978030640615", "ean13").text).toBe("9780306406157");
    // 12 zeros: sum 0 -> check 0
    expect(generateBarcode("000000000000", "ean13").text).toBe("0000000000000");
  });

  it("accepts a full code with the right check digit and refuses a wrong one", () => {
    expect(generateBarcode("4006381333931", "ean13").text).toBe("4006381333931");
    const r = generateBarcode("4006381333930", "ean13");
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBe("check-digit");
    expect(r.expectedCheckDigit).toBe("1");
    expect(r.typedCheckDigit).toBe("0");
    expect(r.widths).toEqual([]);
  });

  it("ignores spaces, dashes and invisible marks between digits", () => {
    for (const v of ["400–638−133393", "400 638 133 393", "‪400638133393‬"])
      expect(generateBarcode(v, "ean13").text).toBe("4006381333931");
    const r = generateBarcode(" 400-638 133-393 ", "ean13");
    expect(r.ok).toBe(true);
    expect(r.text).toBe("4006381333931");
    expect(r.displayText).toBe("4 006381 333931");
  });

  it("encodes the bars exactly per the GS1 tables (leading 4 -> parity LGLLGG)", () => {
    const r = generateBarcode("400638133393", "ean13");
    const left = [L[0], G[0], L[6], L[3], G[8], G[1]].join("");
    const right = [R[3], R[3], R[3], R[9], R[3], R[1]].join("");
    const expected = `101${left}01010${right}101`;
    expect(toBinary(r.widths)).toBe(expected);
    // 3 + 6*7 + 5 + 6*7 + 3 = 95 modules
    expect(r.widths.reduce((a, b) => a + b, 0)).toBe(95);
  });

  it("starts and ends every symbol with a bar and uses widths 1..4 only", () => {
    const r = generateBarcode("590123412345", "ean13");
    expect(r.widths.length % 2).toBe(1);
    expect(r.widths.every((w) => w >= 1 && w <= 4)).toBe(true);
  });

  it("returns an empty, error-free result for empty input and separators alone", () => {
    for (const input of ["", "   ", " - "]) {
      const r = generateBarcode(input, "ean13");
      expect(r.ok).toBe(false);
      expect(r.error).toBeNull();
      expect(r.widths).toEqual([]);
    }
  });

  it("refuses a letter instead of dropping it: the rest would be another product", () => {
    for (const [value, format, char, pos] of [
      ["4006381333O31", "ean13", "O", "11"],
      ["40063813339З1", "ean13", "З", "12"],
      ["4006381333931x", "ean13", "x", "14"],
      ["400638133393.1", "ean13", ".", "13"],
      ["4.00638E+12", "ean13", ".", "2"],
      ["03600O291452", "upca", "O", "6"],
      ["036000O91452", "upce", "O", "7"],
      ["963850l7", "ean8", "l", "7"],
      ["1540014l28876", "itf14", "l", "8"],
      ["12345O78", "itf", "O", "6"],
      ["12.34", "itf", ".", "3"],
      ["12З4567", "msi", "З", "3"],
      ["978O306406157", "isbn", "O", "4"],
      ["ISBN 978-0-3064O615-7", "isbn", "O", "16"],
      ["0-306-40615-X1", "isbn", "X", "13"],
      ["abc", "ean13", "a", "1"],
      ["4006381333😀1", "ean13", "😀", "11"],
    ] as const) {
      const r = generateBarcode(value, format);
      expect([value, r.ok, r.errorCode, r.errorParams, r.widths]).toEqual([
        value,
        false,
        "digits-only",
        { char, pos },
        [],
      ]);
    }
    expect(generateBarcode("0-8044-2957-x", "isbn").text).toBe("9780804429573");
  });

  it("rejects wrong lengths with an error", () => {
    for (const input of ["12345", "12345678901", "12345678901234"]) {
      const r = generateBarcode(input, "ean13");
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/12 digits/);
    }
  });

  it("reserves the GS1 quiet zones: EAN-13 11/7+, UPC-A 9/9+, Code 128 10/10", () => {
    const e = generateBarcode("400638133393", "ean13");
    expect(e.quietZoneModules).toBeGreaterThanOrEqual(11);
    expect(e.quietZoneRightModules).toBeGreaterThanOrEqual(7);
    const u = generateBarcode("03600029145", "upca");
    expect(Math.min(u.quietZoneModules, u.quietZoneRightModules)).toBeGreaterThanOrEqual(9);
    const c = generateBarcode("ABC", "code128");
    expect(Math.min(c.quietZoneModules, c.quietZoneRightModules)).toBeGreaterThanOrEqual(10);
  });

  it("returns an error code the page can translate", () => {
    expect(generateBarcode("123", "ean13").errorCode).toBe("ean13-length");
    expect(generateBarcode("123", "upca").errorCode).toBe("upca-length");
    expect(generateBarcode("x".repeat(81), "code128").errorCode).toBe("too-long");
    expect(generateBarcode("Привет", "code128").errorCode).toBe("non-ascii");
    expect(generateBarcode("036000291453", "upca")).toMatchObject({
      errorCode: "check-digit",
      expectedCheckDigit: "2",
    });
    expect(generateBarcode("ABC", "code128").errorCode).toBeNull();
  });
});

describe("UPC-A", () => {
  it("computes the check digit for real UPCs", () => {
    // Wrigley's gum (Wikipedia's UPC-A example) and the canonical 01234567890-5.
    expect(generateBarcode("03600029145", "upca").text).toBe("036000291452");
    expect(generateBarcode("01234567890", "upca").text).toBe("012345678905");
  });

  it("groups the display text as N NNNNN NNNNN C", () => {
    expect(generateBarcode("03600029145", "upca").displayText).toBe("0 36000 29145 2");
  });

  it("encodes L-codes on the left and R-codes on the right", () => {
    const r = generateBarcode("03600029145", "upca");
    const d = "036000291452".split("").map(Number);
    const expected = `101${d
      .slice(0, 6)
      .map((n) => L[n])
      .join("")}01010${d
      .slice(6)
      .map((n) => R[n])
      .join("")}101`;
    expect(toBinary(r.widths)).toBe(expected);
  });

  it("is bar-for-bar identical to the EAN-13 with a leading 0", () => {
    const upc = generateBarcode("03600029145", "upca");
    const ean = generateBarcode("003600029145", "ean13");
    expect(ean.text).toBe(`0${upc.text}`);
    expect(upc.widths).toEqual(ean.widths);
  });

  it("validates the length and tolerates empty input", () => {
    expect(generateBarcode("123", "upca").error).toMatch(/11 digits/);
    expect(generateBarcode("1234567890123", "upca").ok).toBe(false);
    expect(generateBarcode("", "upca")).toMatchObject({ ok: false, error: null });
  });
});

describe("Code 128", () => {
  it("uses Start B and the published pattern for text", () => {
    const r = generateBarcode("A", "code128");
    const syms = code128Symbols(r.widths);
    // Start B = 211214, 'A' (value 33) = 111323, check = (104 + 33*1) % 103 = 34 -> 131123, stop 2331112
    expect(syms).toEqual(["211214", "111323", "131123", "2331112"]);
  });

  it("computes the weighted mod-103 checksum", () => {
    // PJJ123C in subset B: 104 + 48*1 + 42*2 + 42*3 + 17*4 + 18*5 + 19*6 + 35*7 = 879; 879 % 103 = 55
    const r = generateBarcode("PJJ123C", "code128");
    const syms = code128Symbols(r.widths);
    expect(syms).toHaveLength(1 + 7 + 1 + 1);
    // value 55 in subset B is 'W' (55 + 32 = 87)
    const w = code128Symbols(generateBarcode("W", "code128").widths)[1];
    expect(syms[8]).toBe(w);
  });

  it("switches to subset C for an even number of digits", () => {
    const r = generateBarcode("123456", "code128");
    const syms = code128Symbols(r.widths);
    // Start C = 211232; pairs 12, 34, 56; check (105 + 12 + 34*2 + 56*3) % 103 = 353 % 103 = 44
    expect(syms[0]).toBe("211232");
    expect(syms).toHaveLength(1 + 3 + 1 + 1);
    // value 12 = 112232, value 34 = 131123, value 56 = 331121, value 44 = 132131 (ISO/IEC 15417 table)
    expect(syms.slice(1, 5)).toEqual(["112232", "131123", "331121", "132131"]);
  });

  it("starts an odd number of digits in subset B, then switches to C", () => {
    const syms = code128Symbols(generateBarcode("12345", "code128").widths);
    // Start B, "1", CODE C (99 = 113141), 23, 45, check, stop
    expect(syms[0]).toBe("211214");
    expect(syms[2]).toBe("113141");
    expect(syms).toHaveLength(7);
  });

  it("packs digit runs into subset C as label printers do", () => {
    const modules = (s: string) => generateBarcode(s, "code128").widths.reduce((a, b) => a + b, 0);
    // StartB 1 CodeC 23 45 67 89 chk stop: 8 symbols * 11 + 13
    expect(modules("123456789")).toBe(101);
    // StartB S N 0 CodeC 00 12 34 56 78 chk stop: 11 symbols * 11 + 13
    expect(modules("SN00012345678")).toBe(134);
    // A short run in the middle stays in B: "AB12CD" is 6 B symbols + start + check
    expect(modules("AB12CD")).toBe(8 * 11 + 13);
    // 6 digits in the middle switch to C and back: StartB A CodeC 12 34 56 CodeB B chk
    // = 9 symbols, against 10 in plain subset B
    expect(modules("A123456B")).toBe(9 * 11 + 13);
  });

  it("every one of the 100 subset-C symbols is 11 modules with an even bar sum (spec invariant)", () => {
    const seen = new Set<string>();
    for (let start = 0; start < 100; start += 24) {
      const pairs = [];
      for (let v = start; v < Math.min(start + 24, 100); v++)
        pairs.push(String(v).padStart(2, "0"));
      const syms = code128Symbols(generateBarcode(pairs.join(""), "code128").widths);
      for (const s of syms.slice(1, 1 + pairs.length)) {
        const n = s.split("").map(Number);
        expect(n.reduce((a, b) => a + b, 0)).toBe(11);
        expect((n[0] + n[2] + n[4]) % 2).toBe(0);
        seen.add(s);
      }
    }
    // all 100 values encode to distinct patterns
    expect(seen.size).toBe(100);
  });

  it("stop pattern makes the whole symbol 11*(n+2)+13 modules", () => {
    // "Hi": start + 2 chars + check = 4 symbols * 11 + stop 13 = 57
    const r = generateBarcode("Hi", "code128");
    expect(r.widths.reduce((a, b) => a + b, 0)).toBe(57);
  });

  it("trims the input and accepts printable ASCII including space", () => {
    const r = generateBarcode("  Hello World 123  ", "code128");
    expect(r.ok).toBe(true);
    expect(r.text).toBe("Hello World 123");
    expect(r.displayText).toBe("Hello World 123");
    expect(generateBarcode("~!@#", "code128").ok).toBe(true);
  });

  it("rejects non-ASCII (Cyrillic, emoji, control chars)", () => {
    for (const s of ["Привет", "hi 👍", "a\tb", "café"]) {
      const r = generateBarcode(s, "code128");
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/ASCII/);
    }
  });

  it("enforces the 80-character limit", () => {
    expect(generateBarcode("x".repeat(80), "code128").ok).toBe(true);
    const r = generateBarcode("x".repeat(81), "code128");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/80/);
  });

  it("returns the empty result for blank input", () => {
    expect(generateBarcode("   ", "code128")).toMatchObject({ ok: false, error: null, text: "" });
  });
});

/** Wide elements as 2, whatever their real ratio. */
const twoWidth = (widths: number[]) => widths.map((w) => (w > 1 ? "2" : "1")).join("");
const modulesOf = (r: BarcodeResult) => r.widths.reduce((a, b) => a + b, 0);
const ok = (v: string, s: BarcodeSymbology, o?: BarcodeOptions): BarcodeResult => {
  const r = generateBarcode(v, s, o);
  expect(r.errorCode, `${s} ${v}`).toBeNull();
  expect(r.ok, `${s} ${v}`).toBe(true);
  return r;
};
const code = (v: string, s: BarcodeSymbology, o?: BarcodeOptions) =>
  generateBarcode(v, s, o).errorCode;
const symbols128 = (v: string, o?: BarcodeOptions) => ok(v, "code128", o).symbols ?? [];

// Bar patterns produced by an independent encoder (bwip-js 4); in the two-width formats wide
// elements are written as 2.
describe("patterns against an independent encoder", () => {
  const exact: Array<[BarcodeSymbology, string, string]> = [
    ["ean8", "96385074", "1113112111414111213111111231321113121132111"],
    ["upce", "04252614", "111231121221321221211142221111111"],
    ["msi", "1234567", "211212122112122112121221211221121212211221122121121221212112211212121"],
    ["pharmacode", "1234", "1212323212321212323"],
    ["pharmacode", "131070", "3232323232323232323232323232323"],
    [
      "code93",
      "PART-1024",
      "1111411311212111132122112112211211311112131311121113121211132212111111231111411",
    ],
    [
      "gs1128",
      "(01)09521234543213(17)261231(10)ABC123",
      "2112324111312221222212132133111122321311233111232321211221321232213212211122322123212213121141311113231311231313211232212232112211322211322331112",
    ],
    [
      "code128",
      "RI 476 394 652 CH",
      "2112142311312313112122222212313121312231122122222211323211222212312122222231122132122232112122221313212311131341112331112",
    ],
  ];
  it.each(exact)("%s %s", (s, v, bars) => {
    expect(ok(v, s).widths.join("")).toBe(bars);
  });

  const ratio: Array<[BarcodeSymbology, string, string, BarcodeOptions?]> = [
    [
      "itf14",
      "15400141288763",
      "11112211121121111122122112112121121211211122122111122121111122121222211111211",
    ],
    ["itf", "1234567890", "111121121111222121121112211222111112111122211121122211211"],
    [
      "code39",
      "PART-1024",
      "1211212111112121121121111211212111112211111121221112111121212112111121111221211111221111211112211121121121211",
    ],
    [
      "code39",
      "CODE39",
      "12112121112121121111211121121111112211212111221111212211111111221121112221111111121121211",
      { check: true },
    ],
    ["codabar", "A40156B", "1122121111211211111112211111221121111211121111211212112"],
  ];
  it.each(ratio)("%s %s (narrow and wide)", (s, v, bars, o) => {
    expect(twoWidth(ok(v, s, o).widths)).toBe(bars);
  });

  it("wide elements are 3 modules, 2.5 in ITF-14 (GS1 target)", () => {
    expect(new Set(ok("PART-1024", "code39").widths)).toEqual(new Set([1, 3]));
    expect(new Set(ok("15400141288763", "itf14").widths)).toEqual(new Set([1, 2.5]));
  });

  it("add-ons: EAN-2 and EAN-5", () => {
    expect(ok("9780306406157", "isbn", { addon: "52495" }).addon?.widths.join("")).toBe(
      "1121321112122112311113112111231",
    );
    expect(ok("977123456789", "ean13", { addon: "05" }).addon?.widths.join("")).toBe(
      "1123211111321",
    );
    expect(code("977123456789", "ean13", { addon: "123" })).toBe("addon");
    // Formats without add-ons ignore the field.
    expect(ok("ABC", "code128", { addon: "12" }).addon).toBeUndefined();
  });
});

describe("Code 128 sets", () => {
  it("forces a set, and says why it cannot", () => {
    expect(symbols128("123456", { set: "B" })[0]).toBe(104);
    expect(symbols128("ABC", { set: "A" })[0]).toBe(103);
    expect(symbols128("123456", { set: "C" })).toHaveLength(6);
    expect(code("12345", "code128", { set: "C" })).toBe("set-c");
    expect(code("abc", "code128", { set: "A" })).toBe("set-a");
    expect(code("a\\tb", "code128", { set: "B", escapes: true })).toBe("set-b");
  });

  it("auto is never longer than any forced set", () => {
    for (const v of ["1234", "12345", "A1", "AB1234CD", "99AA99AA", "x000000y", "0000A0000"]) {
      const auto = modulesOf(ok(v, "code128"));
      for (const set of ["A", "B", "C"] as const) {
        const r = generateBarcode(v, "code128", { set });
        if (r.ok) expect(auto, `${v} ${set}`).toBeLessThanOrEqual(modulesOf(r));
      }
    }
  });

  it("escapes become control characters and read back", () => {
    const r = ok("name\\tpass\\r", "code128", { escapes: true });
    expect(r.text).toBe("name\tpass\r");
    expect(r.displayText).toBe("name pass");
    const row = scanRow(drawBarcode(r, { module: 2, barHeight: 20 }));
    expect(decodeRow(row)?.text).toBe("name\tpass\r");
    expect(readEscapes("a\\x1db\\\\t")).toBe("a\u001db\\t");
    // Without the option a backslash is a backslash.
    expect(ok("a\\tb", "code128").text).toBe("a\\tb");
  });

  it("one control character between lowercase letters uses a shift, not two switches", () => {
    const s = symbols128("ab\\tcd", { escapes: true });
    expect(s).toContain(98);
    expect(s).toHaveLength(1 + 4 + 2 + 2);
  });

  it("explains every symbol, and the sum gives the check symbol", () => {
    const s = symbols128("AB1234");
    const e = explainCode128(s);
    expect(e.steps.map((x) => x.kind)).toEqual([
      "start",
      "data",
      "data",
      "switch",
      "data",
      "data",
      "check",
      "stop",
    ]);
    expect(e.sum).toBe(104 + 33 + 34 * 2 + 99 * 3 + 12 * 4 + 34 * 5);
    expect(e.check).toBe(e.sum % 103);
    expect(s[s.length - 2]).toBe(e.check);
  });

  it("prints the Code 128 table", () => {
    expect(code128Meaning(0, "B")).toBe("space");
    expect(code128Meaning(33, "B")).toBe("A");
    expect(code128Meaning(33, "C")).toBe("33");
    expect(code128Meaning(73, "A")).toBe("TAB");
    expect(code128Meaning(99, "B")).toBe("CODE C");
    expect(code128Meaning(99, "C")).toBe("99");
    expect(code128Meaning(100, "C")).toBe("CODE B");
    expect(code128Meaning(106, "A")).toBe("STOP");
  });

  it("text for a Code 128 font (Libre Barcode 128 mapping)", () => {
    // Start B Ì, "A", "B", check (104 + 33 + 2 × 34) mod 103 = 102 Ê, stop Î.
    expect(code128FontText(symbols128("AB"))).toBe("ÌABÊÎ");
    expect(code128FontText([105, 99, 0])).toBe("ÍÇÂ");
  });
});

describe("GS1-128", () => {
  it("starts with FNC1 and separates variable fields only", () => {
    // Batch (variable) before serial (variable, last): one FNC1 between them.
    const p = parseGs1("(01)09521234543213(10)AB12(21)77");
    expect(p.data).toBe("010952123454321310AB12\u001d2177");
    // A fixed-length field needs none.
    expect(parseGs1("(17)261231(10)A").data).toBe("1726123110A");
    expect(ok("(10)A", "gs1128").symbols?.slice(0, 2)).toEqual([104, 102]);
  });

  it("checks identifiers, lengths, characters, check digits and dates", () => {
    expect(code("0109521234543213", "gs1128")).toBe("gs1-format");
    expect(code("(05)123", "gs1128")).toBe("gs1-unknown");
    expect(code("(01)123", "gs1128")).toBe("gs1-length");
    expect(code("(01)0952123454321X", "gs1128")).toBe("gs1-digits");
    expect(code("(10)A B^", "gs1128")).toBe("gs1-chars");
    expect(code("(17)261331", "gs1128")).toBe("gs1-date");
    expect(code("(17)260230", "gs1128")).toBe("gs1-date");
    expect(code("(17)260200", "gs1128")).toBeNull();
    expect(code(`(91)${"A".repeat(47)}`, "gs1128")).toBe("gs1-long");
    const bad = generateBarcode("(01)09521234543214", "gs1128");
    expect(bad.errorCode).toBe("gs1-check");
    expect(bad.expectedCheckDigit).toBe("3");
    // 13 digits under (01): the missing digit is named.
    expect(generateBarcode("(01)0952123454321", "gs1128").errorParams?.digit).toBe("3");
  });

  it("has the whole GS1 list and splits scanned data", () => {
    expect(aiSpecs().size).toBe(541);
    expect(aiSpecs().get("3103")?.title).toBe("NET WEIGHT (kg)");
    expect(aiSpecs().get("00")?.needsFnc1).toBe(false);
    expect(aiSpecs().get("10")?.needsFnc1).toBe(true);
    expect(splitGs1("010952123454321310AB12\u001d2177")).toEqual([
      { ai: "01", value: "09521234543213", title: "GTIN" },
      { ai: "10", value: "AB12", title: "BATCH/LOT" },
      { ai: "21", value: "77", title: "SERIAL" },
    ]);
  });
});

describe("numbers", () => {
  it("UPC-E shortens and expands per GS1 table 5-7", () => {
    for (const [short, full] of [
      ["04252614", "042100005264"],
      ["01234558", "012345000058"],
      ["01234531", "012300000451"],
      ["01234543", "012340000053"],
    ]) {
      expect(expandUpcE(short), short).toBe(full);
      expect(compressUpcA(full), full).toBe(short);
      expect(gs1CheckOk(full), full).toBe(true);
    }
    expect(compressUpcA("036000291452")).toBeNull();
    expect(ok("042100005264", "upce").text).toBe("04252614");
    expect(ok("425261", "upce").text).toBe("04252614");
    expect(code("036000291452", "upce")).toBe("upce-length");
    expect(code("04252615", "upce")).toBe("check-digit");
    expect(code("1425261", "upce")).toBe("upce-system");
  });

  it("ISBN: hyphens, ISBN-10 with X, wrong prefix and check", () => {
    expect(ok("0-306-40615-2", "isbn").text).toBe("9780306406157");
    expect(ok("080442957X", "isbn").text).toBe("9780804429573");
    expect(ok("ISBN 978-0-306-40615-7", "isbn").displayText).toBe("ISBN 978-0-306-40615-7");
    expect(code("0306406153", "isbn")).toBe("check-digit");
    expect(code("4006381333931", "isbn")).toBe("isbn-prefix");
    expect(code("12345", "isbn")).toBe("isbn-length");
  });

  it("one number in every form", () => {
    expect(gtinForms("036000291452")).toMatchObject({
      ean13: "0036000291452",
      upca: "036000291452",
      upce: null,
      gtin14: "00036000291452",
    });
    expect(gtinForms("9780306406157")?.isbn10).toBe("0306406152");
    expect(gtinForms("9791234567896")?.isbn10).toBeNull();
    expect(gtinForms("15400141288763")).toMatchObject({ ean13: null, upca: null });
    expect(gtinForms("4006381333930")).toBeNull();
    expect(gtinForms("12345")).toBeNull();
  });

  it("prefixes: countries, in-store ranges, books", () => {
    expect(prefixInfo("4006381333931")).toMatchObject({ kind: "org", regions: ["DE"] });
    expect(prefixInfo("4601234567893")).toMatchObject({ kind: "org", regions: ["RU"] });
    expect(prefixInfo("2012345678901").kind).toBe("region");
    expect(prefixInfo("0412345678901").kind).toBe("company");
    expect(prefixInfo("9780306406157").kind).toBe("isbn");
    expect(prefixInfo("9521234543213").kind).toBe("demo");
    expect(prefixInfo8("20123451").kind).toBe("company");
  });

  it("price check digit: the GS1 examples 2875 → 9 and 14685 → 6", () => {
    expect(priceCheckDigit("2875")).toBe(9);
    expect(priceCheckDigit("14685")).toBe(6);
    expect(priceCheckDigit("123")).toBeNull();
    expect(weightLabel("upca", "12345", "399")?.digits).toBe("212345203996");
    const eu = weightLabel("ean13-plain", "12345", "1250", "21");
    expect(eu?.digits.slice(0, 12)).toBe("211234501250");
    expect(gs1CheckOk(eu?.digits ?? "")).toBe(true);
    expect(weightLabel("upca", "123456", "399")).toBeNull();
    expect(weightLabel("ean13-plain", "1", "1", "30")).toBeNull();
  });

  it("random numbers are valid and stay in ranges nobody owns", () => {
    const rng = seededRandom(5);
    for (const s of BARCODE_SYMBOLOGIES) {
      if (s === "isbn") continue;
      for (let i = 0; i < 25; i++) ok(randomBarcodeValue(s, rng), s);
    }
    for (let i = 0; i < 50; i++) {
      expect(randomBarcodeValue("ean13", rng)).toMatch(/^2\d{12}$/);
      expect(randomBarcodeValue("upca", rng)).toMatch(/^4\d{11}$/);
      expect(randomBarcodeValue("ean8", rng)).toMatch(/^2\d{7}$/);
    }
  });

  it("detects a format only when the number is valid", () => {
    expect(detectSymbology("4006381333931")).toBe("ean13");
    expect(detectSymbology("4006381333930")).toBe("code128");
    expect(detectSymbology("036000291452")).toBe("upca");
    expect(detectSymbology("9780306406157")).toBe("isbn");
    expect(detectSymbology("15400141288763")).toBe("itf14");
    expect(detectSymbology("96385074")).toBe("ean8");
    expect(detectSymbology("(10)ABC")).toBe("gs1128");
    expect(detectSymbology("PART-1")).toBe("code128");
  });
});

describe("two-width formats and their limits", () => {
  it("Code 39: alphabet, Full ASCII, mod 43", () => {
    expect(code("abc", "code39")).toBe("code39-chars");
    expect(ok("a", "code39", { fullAscii: true }).raw).toBe("+A");
    expect(ok("a$", "code39", { fullAscii: true }).raw).toBe("+A/D");
    // CODE39: 12+24+13+14+3+9 = 75, 75 mod 43 = 32 = "W"
    expect(ok("CODE39", "code39", { check: true }).text).toBe("CODE39W");
  });

  it("Interleaved 2 of 5, Codabar, MSI, Pharmacode refuse what they cannot hold", () => {
    expect(code("12345", "itf")).toBe("itf-odd");
    expect(ok("12345", "itf", { check: true }).text).toBe("123457");
    expect(code("12A4", "itf")).toBe("digits-only");
    expect(ok("40156", "codabar").text).toBe("A40156A");
    expect(code("40X56", "codabar")).toBe("codabar-chars");
    expect(code("12a", "msi")).toBe("digits-only");
    expect(code("2", "pharmacode")).toBe("pharmacode-range");
    expect(code("131071", "pharmacode")).toBe("pharmacode-range");
    expect(code("1.5", "pharmacode")).toBe("pharmacode-range");
  });

  it("EAN-8 and ITF-14 check their digit", () => {
    expect(ok("9638507", "ean8").text).toBe("96385074");
    expect(code("96385075", "ean8")).toBe("check-digit");
    expect(code("123", "ean8")).toBe("ean8-length");
    expect(ok("1540014128876", "itf14").text).toBe("15400141288763");
    expect(code("15400141288764", "itf14")).toBe("check-digit");
    expect(code("123", "itf14")).toBe("itf14-length");
  });
});

describe("drawing", () => {
  it("every format reads back from its own drawing, at 1, 2 and 5 dots a module", () => {
    for (const s of BARCODE_SYMBOLOGIES) {
      const r = ok(BARCODE_SAMPLES[s], s);
      for (const module of [1, 2, 5]) {
        for (const showText of [true, false]) {
          const d = drawBarcode(r, { module, barHeight: 40, showText });
          expect(readBack(r, d)?.same, `${s} ${module}`).toBe(true);
        }
      }
    }
  });

  it("bars and digits stay inside the picture, on whole dots", () => {
    for (const s of BARCODE_SYMBOLOGIES) {
      const r = ok(BARCODE_SAMPLES[s], s);
      for (const module of [1, 3]) {
        const d = drawBarcode(r, { module, barHeight: 30, caption: "A caption" });
        for (const b of d.rects) {
          expect([b.x, b.y, b.w, b.h].every(Number.isInteger), s).toBe(true);
          expect(b.x >= 0 && b.x + b.w <= d.width && b.y + b.h <= d.height, s).toBe(true);
        }
        for (const t of d.texts) {
          const half = (t.fit ?? [...t.text].length * t.size * 0.6) / 2;
          expect(t.x - half >= -0.6 && t.x + half <= d.width + 0.6, `${s} ${t.text}`).toBe(true);
          expect(t.y <= d.height, `${s} ${t.text}`).toBe(true);
        }
      }
    }
  });

  it("retail layout: guard bars are longer, also the outer digits of UPC-A", () => {
    const heights = (s: BarcodeSymbology) => {
      const d = drawBarcode(ok(BARCODE_SAMPLES[s], s), { module: 2, barHeight: 50 });
      return d.rects.filter((r) => r.h === 60).length;
    };
    expect(heights("ean13")).toBe(6);
    expect(heights("ean8")).toBe(6);
    // Two guard bars + two bars of the digit, on each side, and two in the middle.
    expect(heights("upca")).toBe(10);
  });

  it("an SVG can be in millimetres and transparent, and escapes its text", () => {
    const r = ok("<b>&\"'", "code128");
    const d = drawBarcode(r, { module: 4, barHeight: 100 });
    const svg = drawingToSvg(d, { mmPerDot: 25.4 / 300, background: null, label: "x<y" });
    expect(svg).toContain('mm"');
    expect(svg).not.toContain("<b>");
    expect(svg).toContain("&lt;b&gt;&amp;&quot;&apos;");
    expect(svg).toContain('aria-label="x&lt;y"');
    expect(svg).not.toContain('fill="#ffffff"');
  });

  it("colours under red light", () => {
    expect(scanContrast("#000000", "#ffffff")).toMatchObject({ grade: "A", reason: "" });
    expect(scanContrast("#0000ff", "#ffffff").grade).toBe("A");
    expect(scanContrast("#ff0000", "#ffffff")).toMatchObject({ grade: "F", reason: "low" });
    expect(scanContrast("#ffffff", "#000000")).toMatchObject({ grade: "F", reason: "inverted" });
    expect(scanContrast("#dc2626", "#ffffff").reason).toBe("bars-light");
    const r = ok("4006381333931", "ean13");
    const d = drawBarcode(r, { module: 2, barHeight: 40 });
    expect(readBack(r, d, "#ff0000", "#ffffff")).toBeNull();
    expect(readBack(r, d, "#0000ff", "#ffffff")?.same).toBe(true);
  });

  it("print size: whole dots and GS1 limits", () => {
    expect(snapModule(0.33, 300).dots).toBe(4);
    expect(snapModule(0.001, 203).dots).toBe(1);
    expect(printVerdict("ean13", 0.33, 22.85).verdict).toBe("ok");
    expect(printVerdict("ean13", 0.264, 18.28).verdict).toBe("ok");
    expect(printVerdict("ean13", 0.25, 30).verdict).toBe("small");
    expect(printVerdict("ean13", 0.7, 90).verdict).toBe("large");
    expect(printVerdict("ean13", 0.33, 15).verdict).toBe("low");
    expect(printVerdict("gs1128", 0.495, 31.75).verdict).toBe("ok");
    expect(printVerdict("code128", 0.1, 5).verdict).toBe("none");
  });

  it("writes the resolution into a PNG once, with a right CRC", () => {
    const chunk = (type: string, data: number[]) => {
      const body = [...type].map((c) => c.charCodeAt(0)).concat(data);
      const c = crc32(Uint8Array.from(body));
      return [0, 0, 0, data.length, ...body, c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255];
    };
    const png = Uint8Array.from([
      ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      ...chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]),
      ...chunk("IEND", []),
    ]);
    const once = withPngDpi(png, 300);
    const twice = withPngDpi(once, 600);
    expect(twice.length).toBe(once.length);
    const at = 8 + 25;
    const view = new DataView(twice.buffer);
    expect(String.fromCharCode(...twice.subarray(at + 4, at + 8))).toBe("pHYs");
    expect(view.getUint32(at + 8)).toBe(Math.round(600 / 0.0254));
    expect(view.getUint32(at + 17)).toBe(crc32(twice.subarray(at + 4, at + 17)));
  });
});

describe("decoder", () => {
  const image = (value: string, s: BarcodeSymbology, module = 3) => {
    const d = drawBarcode(ok(value, s), { module, barHeight: 120, showText: false });
    const data = new Uint8ClampedArray(d.width * d.height * 4).fill(255);
    for (const r of d.rects)
      for (let y = r.y; y < r.y + r.h; y++)
        for (let x = r.x; x < r.x + r.w; x++)
          data.fill(0, (y * d.width + x) * 4, (y * d.width + x) * 4 + 3);
    return { width: d.width, height: d.height, data };
  };
  const rotate = (img: { width: number; height: number; data: Uint8ClampedArray }, deg: number) => {
    const size = Math.ceil(Math.hypot(img.width, img.height));
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    const a = (deg * Math.PI) / 180;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const dx = x - size / 2;
        const dy = y - size / 2;
        const u = Math.floor(dx * Math.cos(a) + dy * Math.sin(a) + img.width / 2);
        const v = Math.floor(-dx * Math.sin(a) + dy * Math.cos(a) + img.height / 2);
        if (u >= 0 && v >= 0 && u < img.width && v < img.height)
          data.set(
            img.data.subarray((v * img.width + u) * 4, (v * img.width + u) * 4 + 4),
            (y * size + x) * 4,
          );
      }
    return { width: size, height: size, data };
  };

  it("reads a picture upright, upside down, sideways and tilted", () => {
    for (const [v, s] of [
      ["PART-7", "code128"],
      ["4006381333931", "ean13"],
      ["96385074", "ean8"],
      ["PART-10", "code39"],
    ] as const) {
      for (const deg of [0, 90, 180, 270, 12, 45]) {
        expect(decodeImage(rotate(image(v, s), deg))[0]?.text, `${s} ${deg}`).toBe(v);
      }
    }
  });

  it("reports UPC-A for an EAN-13 with a leading zero, and the sets of Code 128", () => {
    expect(decodeImage(image("0036000291452", "ean13"))[0]).toMatchObject({
      format: "upca",
      text: "036000291452",
    });
    expect(decodeImage(image("AB123456", "code128"))[0]?.sets).toBe("BC");
    expect(decodeImage(image("(10)AB(21)7", "gs1128"))[0]).toMatchObject({
      format: "gs1128",
      text: "10AB\u001d217",
    });
  });

  it("a damaged bar is an error, not another number", () => {
    const r = ok("4006381333931", "ean13");
    const row = scanRow(drawBarcode(r, { module: 3, barHeight: 30 }));
    for (let cut = 40; cut < 300; cut += 7) {
      const bad = Uint8Array.from(row);
      bad.fill(0, cut, cut + 9);
      const hit = decodeRow(bad);
      if (hit) expect(hit.text).toBe("4006381333931");
    }
  });

  it("finds nothing in noise, stripes or an empty picture", () => {
    const rng = seededRandom(11);
    for (let k = 0; k < 6; k++) {
      const w = 300;
      const h = 60;
      const data = new Uint8ClampedArray(w * h * 4);
      const cols: number[] = [];
      let v = 255;
      while (cols.length < w) {
        const n = 1 + (rng() % 7);
        for (let i = 0; i < n; i++) cols.push(v);
        v = 255 - v;
      }
      for (let i = 0; i < w * h; i++)
        data.fill(k % 2 ? rng() % 256 : cols[i % w], i * 4, i * 4 + 4);
      expect(decodeImage({ width: w, height: h, data })).toEqual([]);
    }
    const blank = new Uint8ClampedArray(200 * 50 * 4).fill(255);
    expect(decodeImage({ width: 200, height: 50, data: blank })).toEqual([]);
    expect(decodeImage({ width: 1, height: 1, data: blank })).toEqual([]);
  });
});

describe("lists and labels", () => {
  it("reads values and captions, marks repeats and errors", () => {
    const list = parseBulk(
      '4006381333931;Blue mug\n\n036000291453\nWH3-A102\tShelf 3\n4006381333931\n"A;B";x',
      "auto",
    );
    expect(list.rows.map((r) => [r.line, r.result.symbology, r.result.ok, r.caption])).toEqual([
      [1, "ean13", true, "Blue mug"],
      // Twelve digits with a wrong check digit: an error, not a Code 128 in disguise.
      [3, "upca", false, ""],
      [4, "code128", true, "Shelf 3"],
      [5, "ean13", true, ""],
      [6, "code128", true, "x"],
    ]);
    expect(list.rows[1].result.errorCode).toBe("check-digit");
    expect(list.rows[3].duplicateOf).toBe(1);
    expect(list.rows[4].value).toBe("A;B");
  });

  const rowsOf = (text: string, type: Parameters<typeof parseBulk>[1] = "auto") =>
    parseBulk(text, type).rows.map((r) => [r.value, r.caption, r.result.symbology, r.result.ok]);

  it("opens a file with quotes, a header row and two delimiters", () => {
    const file =
      'code;name\r\n4006381333931;Mug\r\n"036000291452","Soup, tomato"\r\nWH3-A102\r\n4601234567893;Кружка синяя\r\n';
    const list = importList(file, { csv: true });
    expect([list.value, list.caption, list.symbology]).toEqual(["code", "name", null]);
    expect(rowsOf(list.text)).toEqual([
      ["4006381333931", "Mug", "ean13", true],
      ["036000291452", "Soup, tomato", "upca", true],
      ["WH3-A102", "", "code128", true],
      ["4601234567893", "Кружка синяя", "ean13", true],
    ]);
    // The same lines pasted into the list.
    const pasted = parseBulk(file, "auto");
    expect(pasted.header).toBe("code");
    expect(pasted.rows.map((r) => [r.line, r.value, r.caption])).toEqual([
      [2, "4006381333931", "Mug"],
      [3, "036000291452", "Soup, tomato"],
      [4, "WH3-A102", ""],
      [5, "4601234567893", "Кружка синяя"],
    ]);
  });

  it("reads back its own CSV export with captions and types", () => {
    for (const [text, type] of [
      ['4006381333931;a, b\n036000291453\n"A;B";say "hi"\nABC 1', "auto"],
      ["400638133393\n590123412345;x\nAB12", "ean13"],
      ["1234567\n7654321", "msi"],
      ["1234\n5678;Film", "itf"],
    ] as const) {
      const before = parseBulk(text, type);
      const csv = bulkCsv(
        before.rows,
        "line,typed,encoded,type,caption,code128_font,error".split(","),
      );
      const file = importList(`﻿${csv}`, { csv: true });
      const after = parseBulk(file.text, file.symbology ?? "auto");
      const view = (l: typeof before) =>
        l.rows.map((r) => [
          r.value,
          r.caption,
          r.result.text,
          r.result.symbology,
          r.result.errorCode,
        ]);
      expect(view(after)).toEqual(view(before));
      expect(after.header).toBeNull();
    }
  });

  it("finds the value column by its name, else takes the first", () => {
    const wb = importList("Артикул продавца;Наименование;Баркод\nA-1;Кружка;2012345678900\n", {
      csv: true,
    });
    expect([wb.value, wb.caption, wb.text]).toEqual([
      "Баркод",
      "Наименование",
      "2012345678900\tКружка",
    ]);
    expect(importList("SKU,EAN-13,Title\nA,4006381333931,Mug", { csv: true }).text).toBe(
      "4006381333931\tMug",
    );
    expect(importList("4006381333931,Mug, blue\nA1,\n", { csv: true })).toMatchObject({
      text: "4006381333931\tMug, blue\nA1",
      value: null,
    });
    expect(importList("sep=;\ncode;name\nA1;B", { csv: true }).text).toBe("A1\tB");
    // A chosen format of digits has no words in its values.
    expect(importList("Tovar;Imya\n4006381333931;Mug", { symbology: "ean13" }).value).toBe("Tovar");
  });

  it("keeps values as they are: commas in a text file, spaces, quotes, delimiters", () => {
    for (const [file, value, caption] of [
      ["A,B", "A,B", ""],
      ["A  B", "A  B", ""],
      ['"A  B"', "A  B", ""],
      ['"A;B"', "A;B", ""],
      ['"A|B";x', "A|B", "x"],
      ['"say ""hi""";x', 'say "hi"', "x"],
      ['"""q""";x', '"q"', "x"],
      ['15" screen', '15" screen', ""],
      ['"open;x', '"open', "x"],
      ['A1;"two\nlines"', "A1", "two lines"],
      ["A1;a;b", "A1", "a;b"],
      ["A1\ta\tb", "A1", "a b"],
    ])
      expect([file, ...rowsOf(importList(file).text)[0].slice(0, 2)]).toEqual([
        file,
        value,
        caption,
      ]);
    expect(importList("").text).toBe("");
    expect(importList("\r\n\r\n").text).toBe("");
  });

  it("a column name counts only above other lines", () => {
    expect(rowsOf("code")).toEqual([["code", "", "code128", true]]);
    expect(parseBulk("\nШтрих-код товара\nA1", "auto").header).toBe("Штрих-код товара");
    expect(parseBulk("A1\ncode\nB2", "auto")).toMatchObject({ header: null });
    expect(parseBulk("WH3-A102\nA1", "auto").header).toBeNull();
    expect(parseBulk("4006381333O31\n4006381333931", "ean13").header).toBeNull();
    expect(parseBulk("Product\n4006381333931", "ean13").header).toBe("Product");
    // In a format of text any word may be a value.
    expect(parseBulk("Product\nA1", "code128").header).toBeNull();
  });

  it("opens a big file of unclosed quotes without going quadratic", () => {
    const start = performance.now();
    importList('"a,""b\n'.repeat(50_000), { csv: true });
    expect(performance.now() - start).toBeLessThan(4000);
  });

  it("stops at the limit and says how many lines are left out", () => {
    const list = parseBulk(
      Array.from({ length: BULK_MAX + 5 }, (_, i) => `A${i}`).join("\n"),
      "code128",
    );
    expect(list.rows).toHaveLength(BULK_MAX);
    expect(list.dropped).toBe(5);
  });

  it("numbers a series with leading zeros and big numbers", () => {
    expect(sequenceLines({ prefix: "A-", start: "0098", count: 4 })).toEqual([
      "A-0098",
      "A-0099",
      "A-0100",
      "A-0101",
    ]);
    expect(sequenceLines({ start: "12345678901234567890", count: 2, step: 10 })[1]).toBe(
      "12345678901234567900",
    );
    expect(sequenceLines({ start: "2", count: 5, step: -1 })).toEqual(["2", "1", "0"]);
    expect(sequenceLines({ start: "x", count: 5 })).toEqual([]);
  });

  it("random lists hold distinct values", () => {
    const lines = randomLines("ean13", 300, seededRandom(3));
    expect(new Set(lines).size).toBe(300);
  });

  it("CSV carries the check digit and the font text, quoted", () => {
    const { rows } = parseBulk("400638133393;a, b\nX", "auto");
    const csv = bulkCsv(rows, ["n", "v", "e", "t", "c", "f", "x"]);
    const [, first, second] = csv.split("\r\n");
    // Twelve digits are read as a UPC-A, whose check digit does not fit.
    expect(first).toContain('"a, b"');
    expect(first).toContain("check-digit");
    expect(second.split(",")[5].startsWith("Ì")).toBe(true);
  });

  it("label grids are centred and fill row by row", () => {
    for (const s of SHEETS) {
      const per = s.cols * s.rows;
      const last = labelOrigin(s, per - 1);
      const first = labelOrigin(s, 0);
      expect(last.page).toBe(0);
      // The right and bottom margins equal the left and top ones, and nothing leaves the page.
      expect(s.page[0] - (last.x + s.label[0])).toBeCloseTo(first.x, 6);
      expect(s.page[1] - (last.y + s.label[1])).toBeCloseTo(first.y, 6);
      expect(first.x).toBeGreaterThanOrEqual(0);
      expect(first.y).toBeGreaterThanOrEqual(0);
      expect(labelOrigin(s, per).page).toBe(1);
    }
    const avery = SHEETS.find((s) => s.id === "5160");
    expect(avery && labelOrigin(avery, 0).x).toBeCloseTo(4.7625, 3);
    expect(avery && labelOrigin(avery, 0).y).toBeCloseTo(12.7, 3);
  });

  it("fits the widest whole-dot bars into a label and stays inside it", () => {
    for (const s of SHEETS) {
      for (const [v, f] of [
        ["4006381333931", "ean13"],
        ["WH3-A102-7", "code128"],
        ["15400141288763", "itf14"],
      ] as const) {
        const fit = fitLabel(ok(v, f), s.label, 300, "Caption");
        if (!fit) continue;
        expect(fit.drawing.width * fit.mmPerDot).toBeLessThanOrEqual(s.label[0]);
        expect(fit.drawing.height * fit.mmPerDot).toBeLessThanOrEqual(s.label[1]);
        expect(readBack(ok(v, f), fit.drawing)?.same).toBe(true);
      }
    }
    expect(fitLabel(ok("x".repeat(80), "code128"), [20, 10], 203)).toBeNull();
  });

  it("lays out copies, skips used labels and bad rows", () => {
    const { rows } = parseBulk("A1\n4006381333930\nB2", "auto");
    const sheet = SHEETS[0];
    const job = layoutSheet(rows, sheet, { dpi: 300, copies: 2, skip: 29 });
    expect(job.labels).toBe(4);
    expect(job.skipped).toBe(1);
    expect(job.pages).toHaveLength(2);
    expect(job.pages[0].items).toHaveLength(1);
    expect(job.pages[1].items).toHaveLength(3);
  });

  it("a PDF has its pages, sizes, vector bars and a right xref", () => {
    const { rows } = parseBulk("A1;Café (1)\nB2;Кружка", "code128");
    const job = layoutSheet(rows, SHEETS[0], { dpi: 300 });
    const mask = { width: 8, height: 2, baseline: 1, em: 8, bits: Uint8Array.from([255, 0]) };
    const bytes = barcodePdf(job.pages, { color: "#1d4ed8", masks: new Map([["Кружка", mask]]) });
    const text = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.match(/\/Type\/Page\//g)).toHaveLength(1);
    expect(text).toContain("/MediaBox[0 0 612 792]");
    expect(text).toContain("/ImageMask true");
    expect(text).toContain("/M0 Do");
    expect(text).toContain("(Café \\(1\\)) Tj");
    const bars = job.pages[0].items.reduce((n, i) => n + i.drawing.rects.length, 0);
    expect(text.match(/ re\n/g)).toHaveLength(bars);
    const xref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(text.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(barcodePdf([]).length).toBeGreaterThan(0);
  });

  it("file names are safe and distinct", () => {
    const used = new Set<string>();
    expect(uniqueName("a/b\\c", used)).toBe("a-b-c");
    expect(uniqueName("A/B/C", used)).toBe("A-B-C-2");
    expect(uniqueName("***", used)).toBe("barcode");
  });
});
