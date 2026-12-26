import { existsSync, readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type PVal, type PdfDocument, dictOf, nameOf, parseDocument } from "./_pdf-lib.js";
import { parseFont } from "./_sfnt.js";
import {
  addPageNumbers,
  clampedValues,
  mirrorPosition,
  needsUnicodeFont,
  pageNumberLabel,
  parseHexColor,
  positionForPage,
  readPdfInfo,
} from "./add-page-numbers-to-pdf.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));

interface TestPage {
  box?: [number, number];
  rotate?: number;
  crop?: [number, number, number, number];
}

function makePdf(pages: TestPage[]) {
  const bodies: string[] = [];
  const kids: string[] = [];
  pages.forEach((p, i) => {
    const pageNum = 3 + i * 2;
    kids.push(`${pageNum} 0 R`);
    const box = ` /MediaBox [0 0 ${p.box?.[0] ?? 612} ${p.box?.[1] ?? 792}]`;
    const rot = p.rotate !== undefined ? ` /Rotate ${p.rotate}` : "";
    const crop = p.crop ? ` /CropBox [${p.crop.join(" ")}]` : "";
    bodies[pageNum] =
      `<< /Type /Page /Parent 2 0 R${box}${crop}${rot} /Contents ${pageNum + 1} 0 R >>`;
    const s = `BT (p${i + 1}) Tj ET`;
    bodies[pageNum + 1] = `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
  });
  bodies[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  bodies[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;
  let out = "%PDF-1.4\n";
  for (let n = 1; n < bodies.length; n++) out += `${n} 0 obj\n${bodies[n]}\nendobj\n`;
  out += "trailer\n<< /Root 1 0 R >>\n%%EOF\n";
  return latin1(out);
}

const nPages = (n: number) => makePdf(Array.from({ length: n }, () => ({})));

/** The stamp stream of each page (last element of its Contents array), or null if unstamped. */
async function stamps(
  bytes: Uint8Array,
): Promise<{ doc: PdfDocument; stamps: Array<string | null> }> {
  const { doc, error } = await parseDocument(bytes, inflate);
  if (!doc) throw new Error(error);
  return {
    doc,
    stamps: doc.pages.map((p) => {
      const c = p.dict.v.get("Contents");
      if (c?.k !== "arr") return null;
      const last = c.v[c.v.length - 1];
      const s = last.k === "ref" ? doc.objects.get(last.n) : undefined;
      return s?.k === "stream" ? Buffer.from(s.raw).toString("latin1") : null;
    }),
  };
}

const hex = (s: string) => Buffer.from(s, "latin1").toString("hex");

const fromBase64 = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));

/**
 * Made with PyMuPDF 1.27: one page "Payslip May", title "Payslip", one bookmark, AES-128,
 * owner password "owner". OWNER_ONLY opens without a password (printing allowed only);
 * USER_PW needs the user password "secret".
 */
const OWNER_ONLY =
  "JVBERi0xLjcKJcK1wrYKJSBXcml0dGVuIGJ5IE11UERGIDEuMjcuMgoKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFn" +
  "ZXMgMiAwIFIvSW5mbzw8L1Byb2R1Y2VyPDQ4MjkxQkQ1NjRBNkIxNDVCODZEMDNCMjRGRkZDQTFCNEFGMUFFN0Q0MDYz" +
  "OTc0RDgzQkY4NTExQ0ZFNkNBQTM+Pj4vT3V0bGluZXMgOCAwIFI+PgplbmRvYmoKCjIgMCBvYmoKPDwvVHlwZS9QYWdl" +
  "cy9Db3VudCAxL0tpZHNbNCAwIFJdPj4KZW5kb2JqCgozIDAgb2JqCjw8L0ZvbnQ8PC9oZWx2IDUgMCBSPj4+PgplbmRv" +
  "YmoKCjQgMCBvYmoKPDwvVHlwZS9QYWdlL01lZGlhQm94WzAgMCAyMDAgMjAwXS9Sb3RhdGUgMC9SZXNvdXJjZXMgMyAw" +
  "IFIvUGFyZW50IDIgMCBSL0NvbnRlbnRzWzYgMCBSXT4+CmVuZG9iagoKNSAwIG9iago8PC9UeXBlL0ZvbnQvU3VidHlw" +
  "ZS9UeXBlMS9CYXNlRm9udC9IZWx2ZXRpY2EvRW5jb2RpbmcvV2luQW5zaUVuY29kaW5nPj4KZW5kb2JqCgo2IDAgb2Jq" +
  "Cjw8L0xlbmd0aCA5Ni9GaWx0ZXIvRmxhdGVEZWNvZGU+PgpzdHJlYW0K6KxDSn1Ty2NxRRKcVUj/C2ZrHawTrvqdZa/z" +
  "vqJVNuSrNVSZeyE+WC/u0xOEKA6sMHdVL/VF5aKnwgkTh2M91ErcAHjhvS9xwVE7ZeuP24pCwia/MBkty+cyWn7KtQl2" +
  "CmVuZHN0cmVhbQplbmRvYmoKCjcgMCBvYmoKPDwvVGl0bGU8NTdCNzIwOUE0N0M3Q0MxODQ3RTREODZBMEYzQUYyREZD" +
  "OUE2QjZFOUE2REU0REM3OEU2RUJERTREM0VBODZEMD4+PgplbmRvYmoKCjggMCBvYmoKPDwvVHlwZS9PdXRsaW5lcy9D" +
  "b3VudCAxL0ZpcnN0IDkgMCBSL0xhc3QgOSAwIFI+PgplbmRvYmoKCjkgMCBvYmoKPDwvQTw8L1MvR29Uby9EWzQgMCBS" +
  "L1hZWiA3MiAxNjQgMF0+Pi9QYXJlbnQgOCAwIFIvVGl0bGU8REE0RjlEQTFGMUNEQzk0NkQyNUUwRTg2RkRCMDg1MDhD" +
  "OTAzQkI1QTIyNDBBNUE3Qjk0NkQxQTJDNThGNDQ5RT4+PgplbmRvYmoKCnhyZWYKMCAxMAowMDAwMDAwMDAwIDY1NTM1" +
  "IGYgCjAwMDAwMDAwNDIgMDAwMDAgbiAKMDAwMDAwMDE4NyAwMDAwMCBuIAowMDAwMDAwMjM5IDAwMDAwIG4gCjAwMDAw" +
  "MDAyODAgMDAwMDAgbiAKMDAwMDAwMDM4NyAwMDAwMCBuIAowMDAwMDAwNDc2IDAwMDAwIG4gCjAwMDAwMDA2NDAgMDAw" +
  "MDAgbiAKMDAwMDAwMDczMyAwMDAwMCBuIAowMDAwMDAwNzk5IDAwMDAwIG4gCgp0cmFpbGVyCjw8L1NpemUgMTAvSW5m" +
  "byA3IDAgUi9Sb290IDEgMCBSL0lEWzw3QjQ5NUZDMzgyQzJBRDBCMEVDM0FGNjc1RDNEQzI4Qz48RDA0QTVEODY2RjEy" +
  "MEVGRTI3NjY4RjY1MjBBMjEwQkY+XS9FbmNyeXB0PDwvRmlsdGVyL1N0YW5kYXJkL1IgNC9WIDQvTGVuZ3RoIDEyOC9Q" +
  "IC0zOTAwL0VuY3J5cHRNZXRhZGF0YSB0cnVlL1N0bUYvU3RkQ0YvU3RyRi9TdGRDRi9DRjw8L1N0ZENGPDwvQXV0aEV2" +
  "ZW50L0RvY09wZW4vQ0ZNL0FFU1YyL0xlbmd0aCAxNj4+Pj4vTzw1NjZGQTg3M0VFMzNDNzk3Q0QzQjkwNEZEQURGODE0" +
  "QUZBMzRERjlBMzhGNkVENDFCOTg0RTJDNkRBMkFBNkY1Pi9VPEY1Rjk4MTZEOTU4Q0U2QTE4MjcxNDY5NTg2REMyNUFC" +
  "MjhCRjRFNUU0RTc1OEE0MTY0MDA0RTU2RkZGQTAxMDg+Pj4+PgpzdGFydHhyZWYKOTQwCiUlRU9GCg==";
const USER_PW =
  "JVBERi0xLjcKJcK1wrYKJSBXcml0dGVuIGJ5IE11UERGIDEuMjcuMgoKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFn" +
  "ZXMgMiAwIFIvSW5mbzw8L1Byb2R1Y2VyPDA3NkU1NzQ4NjAyQ0JBNDlFRjk4RkRBMTQ5QUMzOUMyNjk0NkQwM0ZFRTQz" +
  "RUM4MzdFREI1MjYxMUNCRUJBOEY+Pj4vT3V0bGluZXMgOCAwIFI+PgplbmRvYmoKCjIgMCBvYmoKPDwvVHlwZS9QYWdl" +
  "cy9Db3VudCAxL0tpZHNbNCAwIFJdPj4KZW5kb2JqCgozIDAgb2JqCjw8L0ZvbnQ8PC9oZWx2IDUgMCBSPj4+PgplbmRv" +
  "YmoKCjQgMCBvYmoKPDwvVHlwZS9QYWdlL01lZGlhQm94WzAgMCAyMDAgMjAwXS9Sb3RhdGUgMC9SZXNvdXJjZXMgMyAw" +
  "IFIvUGFyZW50IDIgMCBSL0NvbnRlbnRzWzYgMCBSXT4+CmVuZG9iagoKNSAwIG9iago8PC9UeXBlL0ZvbnQvU3VidHlw" +
  "ZS9UeXBlMS9CYXNlRm9udC9IZWx2ZXRpY2EvRW5jb2RpbmcvV2luQW5zaUVuY29kaW5nPj4KZW5kb2JqCgo2IDAgb2Jq" +
  "Cjw8L0xlbmd0aCA5Ni9GaWx0ZXIvRmxhdGVEZWNvZGU+PgpzdHJlYW0KIeT6Gdv63J2uyb6IdFOmI9QMnJeGRLVagXtO" +
  "ERUqYm6FWFIjNOtOpyHWzbSubK5hWYGsLCjcwhvuLx3vDejlEYLNnn6k1wMdOL164ljAm+le7eLavomjlvZvXBGthNJe" +
  "CmVuZHN0cmVhbQplbmRvYmoKCjcgMCBvYmoKPDwvVGl0bGU8MTFERTMxQjk3RTM5QjVBRDcxMUNGNUE4QUJBRDdGRUE4" +
  "MDg1MUIzMTU5MDI5NTUzMTY3MTMyQkI3MzlCM0I1Qj4+PgplbmRvYmoKCjggMCBvYmoKPDwvVHlwZS9PdXRsaW5lcy9D" +
  "b3VudCAxL0ZpcnN0IDkgMCBSL0xhc3QgOSAwIFI+PgplbmRvYmoKCjkgMCBvYmoKPDwvQTw8L1MvR29Uby9EWzQgMCBS" +
  "L1hZWiA3MiAxNjQgMF0+Pi9QYXJlbnQgOCAwIFIvVGl0bGU8REQxRkE2QzIzODc1MTgxOTkwNjUxQjI4MkI1NzY4NEE5" +
  "Mzc1QUVGNTczMjIyRjNGNjQ1MzlDRjk1MDlGNjhDNz4+PgplbmRvYmoKCnhyZWYKMCAxMAowMDAwMDAwMDAwIDY1NTM1" +
  "IGYgCjAwMDAwMDAwNDIgMDAwMDAgbiAKMDAwMDAwMDE4NyAwMDAwMCBuIAowMDAwMDAwMjM5IDAwMDAwIG4gCjAwMDAw" +
  "MDAyODAgMDAwMDAgbiAKMDAwMDAwMDM4NyAwMDAwMCBuIAowMDAwMDAwNDc2IDAwMDAwIG4gCjAwMDAwMDA2NDAgMDAw" +
  "MDAgbiAKMDAwMDAwMDczMyAwMDAwMCBuIAowMDAwMDAwNzk5IDAwMDAwIG4gCgp0cmFpbGVyCjw8L1NpemUgMTAvSW5m" +
  "byA3IDAgUi9Sb290IDEgMCBSL0lEWzw1QUMyOTg0MzU1NEE1MjczQzNBRTQ4QzNBNjBGNzgzQz48NUNENjNFQ0ZCRjYz" +
  "MUQyRTgwRDNENkU5OEIzRDM2Qjk+XS9FbmNyeXB0PDwvRmlsdGVyL1N0YW5kYXJkL1IgNC9WIDQvTGVuZ3RoIDEyOC9Q" +
  "IC0zOTAwL0VuY3J5cHRNZXRhZGF0YSB0cnVlL1N0bUYvU3RkQ0YvU3RyRi9TdGRDRi9DRjw8L1N0ZENGPDwvQXV0aEV2" +
  "ZW50L0RvY09wZW4vQ0ZNL0FFU1YyL0xlbmd0aCAxNj4+Pj4vTzwwREI1ODU1RkM1MzI2NTY5RTc2NTkwNkNBRjY0RTQ0" +
  "MjlBNEMyMEQ2RTk5NkZERUY5NjNFOUI1MDgwRjlFMDgzPi9VPDdBNkQ1NzdDNTEyOUVGNDI2QjBBRUM2RTk4RTU2NTEy" +
  "MjhCRjRFNUU0RTc1OEE0MTY0MDA0RTU2RkZGQTAxMDg+Pj4+PgpzdGFydHhyZWYKOTQwCiUlRU9GCg==";

// A TrueType face with Latin, Cyrillic and some symbols, for the labels the standard fonts
// cannot print (the page loads one). It does not ship with the package: point SANS_FONT_FILE
// at a .ttf to run the tests that need it; without it they are skipped.
const FONT_FILE = process.env.SANS_FONT_FILE ?? "";
const SANS =
  FONT_FILE !== "" && existsSync(FONT_FILE) ? new Uint8Array(readFileSync(FONT_FILE)) : null;

const resolve = (doc: PdfDocument, v: PVal | undefined): PVal | undefined =>
  v?.k === "ref" ? doc.objects.get(v.n) : v;

/** The stamp font of page `i` as a dictionary. */
function stampFont(doc: PdfDocument, i: number) {
  const fonts = dictOf(resolve(doc, dictOf(doc.pages[i].dict.v.get("Resources"))?.v.get("Font")));
  const ref = fonts?.v.get("PageNumberFont");
  return { ref: ref?.k === "ref" ? ref.n : null, dict: dictOf(resolve(doc, ref)) };
}

/** Two pages with a bookmark, a link and a form field on page 1, and a title and author. */
function richPdf() {
  const o: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R /Outlines 20 0 R /PageMode /UseOutlines /AcroForm << /Fields [30 0 R] >> >>",
    2: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [30 0 R 31 0 R] /Contents 5 0 R >>",
    4: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R >>",
    5: "<< /Length 11 >>\nstream\nBT (a) Tj ET\nendstream",
    6: "<< /Length 11 >>\nstream\nBT (b) Tj ET\nendstream",
    20: "<< /Type /Outlines /First 21 0 R /Last 21 0 R /Count 1 >>",
    21: "<< /Title (Chapter 2) /Parent 20 0 R /Dest [4 0 R /Fit] >>",
    30: "<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (typed value) /Rect [60 700 300 730] /P 3 0 R >>",
    31: "<< /Type /Annot /Subtype /Link /Rect [72 600 300 630] /Dest [4 0 R /Fit] >>",
    40: "<< /Title (Annual report) /Author (A. Writer) >>",
  };
  let out = "%PDF-1.7\n";
  for (const [n, body] of Object.entries(o)) out += `${n} 0 obj\n${body}\nendobj\n`;
  return latin1(`${out}trailer\n<< /Root 1 0 R /Info 40 0 R >>\n%%EOF\n`);
}

describe("pageNumberLabel", () => {
  it("fills {n} and {total}", () => {
    expect(pageNumberLabel({}, 0, 5)).toBe("1");
    expect(pageNumberLabel({ format: "Page {n} of {total}" }, 2, 12)).toBe("Page 3 of 12");
    expect(pageNumberLabel({ format: "{n}/{n}" }, 0, 1)).toBe("1/1");
    expect(pageNumberLabel({ format: "- {n} -", startNumber: 10 }, 1, 3)).toBe("- 11 -");
  });

  it("renders roman numerals, falling back to digits outside 1..3999", () => {
    expect(pageNumberLabel({ style: "roman-lower" }, 3, 1)).toBe("iv");
    expect(pageNumberLabel({ style: "roman-upper", startNumber: 1994 }, 0, 1)).toBe("MCMXCIV");
    expect(pageNumberLabel({ style: "roman-upper", startNumber: 3999 }, 0, 1)).toBe("MMMCMXCIX");
    expect(pageNumberLabel({ style: "roman-upper", startNumber: 3999 }, 1, 2)).toBe("4000");
    expect(pageNumberLabel({ style: "roman-lower", startNumber: 0 }, 0, 1)).toBe("0");
  });

  it("renders spreadsheet-style letters", () => {
    // 26 -> z, 27 -> aa, 52 -> az, 53 -> ba, 702 -> zz, 703 -> aaa
    const alpha = (n: number) => pageNumberLabel({ style: "alpha-lower", startNumber: n }, 0, 1);
    expect([1, 26, 27, 52, 53, 702, 703].map(alpha)).toEqual([
      "a",
      "z",
      "aa",
      "az",
      "ba",
      "zz",
      "aaa",
    ]);
    expect(pageNumberLabel({ style: "alpha-upper", startNumber: 28 }, 0, 1)).toBe("AB");
    expect(pageNumberLabel({ style: "alpha-lower", startNumber: 0 }, 0, 1)).toBe("0");
  });

  it("normalises the start number (rounded, clamped to 0..99999, NaN -> 1)", () => {
    expect(pageNumberLabel({ startNumber: Number.NaN }, 0, 1)).toBe("1");
    expect(pageNumberLabel({ startNumber: -5 }, 0, 1)).toBe("0");
    expect(pageNumberLabel({ startNumber: 2.6 }, 0, 1)).toBe("3");
    expect(pageNumberLabel({ startNumber: 1e9 }, 0, 1)).toBe("99999");
  });

  it("keeps an em dash, which WinAnsi fonts can draw", () => {
    expect(pageNumberLabel({ format: "— {n} —", startNumber: 10 }, 1, 3)).toBe("— 11 —");
  });

  it("keeps Cyrillic in the preview and drops control characters", () => {
    expect(pageNumberLabel({ format: "Стр. {n}" }, 0, 1)).toBe("Стр. 1");
    expect(pageNumberLabel({ format: "Страница {n} из {total}" }, 2, 12)).toBe("Страница 3 из 12");
    expect(pageNumberLabel({ format: "{n}\u0007\tx" }, 0, 1)).toBe("1 x");
  });
});

describe("clampedValues", () => {
  it("returns the size, margin and first number the engine will really use", () => {
    expect(clampedValues({ fontSize: 500, margin: 9999, startNumber: -3 })).toEqual({
      fontSize: 72,
      margin: 200,
      startNumber: 0,
    });
    expect(clampedValues({ fontSize: 1, margin: -4, startNumber: 2.6 })).toEqual({
      fontSize: 4,
      margin: 0,
      startNumber: 3,
    });
    expect(clampedValues({})).toEqual({ fontSize: 11, margin: 36, startNumber: 1 });
  });
});

describe("readPdfInfo", () => {
  it("counts pages, gives their visible size and rejects empty input", async () => {
    expect(await readPdfInfo(nPages(2), inflate)).toEqual({
      ok: true,
      pageCount: 2,
      pages: [
        { width: 612, height: 792 },
        { width: 612, height: 792 },
      ],
      restricted: false,
    });
    const cropped = await readPdfInfo(
      makePdf([{ crop: [100, 150, 500, 700], rotate: 90 }]),
      inflate,
    );
    expect(cropped.pages).toEqual([{ width: 550, height: 400 }]);
    expect((await readPdfInfo(new Uint8Array(), inflate)).error).toBe("empty");
  });

  it("opens a file that only restricts printing or copying, and says so", async () => {
    const info = await readPdfInfo(fromBase64(OWNER_ONLY), inflate);
    expect(info.ok).toBe(true);
    expect(info.pageCount).toBe(1);
    expect(info.restricted).toBe(true);
    expect((await readPdfInfo(fromBase64(USER_PW), inflate)).error).toBe("password");
  });

  it("names the error with a code the page translates", async () => {
    expect((await readPdfInfo(latin1("hello, not a pdf"), inflate)).error).toBe("not_pdf");
    expect((await readPdfInfo(latin1("%PDF-1.7 nothing"), inflate)).error).toBe("damaged");
  });
});

describe("addPageNumbers", () => {
  it("stamps every page by default, bottom centre, Helvetica 11 pt, 36 pt margin", async () => {
    const r = await addPageNumbers(nPages(3), {}, inflate);
    expect(r.ok).toBe(true);
    expect(r.numberedCount).toBe(3);
    expect([r.firstLabel, r.lastLabel]).toEqual(["1", "3"]);
    expect(r.embeddedFont).toBe(false);
    expect(r.sizeBytes).toBe(r.bytes.length);
    const { doc, stamps: s } = await stamps(r.bytes);
    // "1" is 556/1000 em -> 6.116 pt wide at 11 pt; x = (612 - 6.116) / 2 = 302.942
    expect(s[0]).toBe(
      `Q\nq\n1 0 0 1 0 0 cm\nBT\n/PageNumberFont 11 Tf\n0 g\n302.94 36 Td\n<${hex("1")}> Tj\nET\nQ\n`,
    );
    expect(s[2]).toContain(`<${hex("3")}> Tj`);
    const font = dictOf(dictOf(doc.pages[0].dict.v.get("Resources"))?.v.get("Font"))?.v.get(
      "PageNumberFont",
    );
    const fontDict = font?.k === "ref" ? dictOf(doc.objects.get(font.n)) : null;
    expect(nameOf(fontDict, "BaseFont")).toBe("Helvetica");
  });

  it("places the stamp at each position", async () => {
    const td = async (
      position: Parameters<typeof addPageNumbers>[1]["position"],
      font?: "courier",
    ) => {
      const r = await addPageNumbers(nPages(1), { position, font }, inflate);
      return /\n([\d.-]+ [\d.-]+) Td/.exec((await stamps(r.bytes)).stamps[0] ?? "")?.[1];
    };
    // Helvetica "1" = 6.116 pt. right: 612 - 36 - 6.116 = 569.884; top: 792 - 36 - 11 = 745
    expect(await td("bottom-left")).toBe("36 36");
    expect(await td("bottom-right")).toBe("569.88 36");
    expect(await td("top-left")).toBe("36 745");
    expect(await td("top-center")).toBe("302.94 745");
    expect(await td("top-right")).toBe("569.88 745");
    // Courier "1" = 600/1000 em -> 6.6 pt: right = 612 - 36 - 6.6 = 569.4 (written with 2 decimals)
    expect(await td("bottom-right", "courier")).toBe("569.40 36");
  });

  it("works in the viewer's orientation on a rotated page", async () => {
    const r = await addPageNumbers(makePdf([{ rotate: 90 }]), {}, inflate);
    const s = (await stamps(r.bytes)).stamps[0] ?? "";
    // Viewed 792 wide: x = (792 - 6.116) / 2 = 392.942; matrix maps view space onto the page.
    expect(s).toContain("0 1 -1 0 612 0 cm");
    expect(s).toContain("392.94 36 Td");
  });

  it("clamps size and margin, and keeps the stamp on a tiny page", async () => {
    const r = await addPageNumbers(
      makePdf([{ box: [100, 100] }]),
      { fontSize: 1000, margin: 500, position: "bottom-left" },
      inflate,
    );
    const s = (await stamps(r.bytes)).stamps[0] ?? "";
    // fontSize clamps to 72 and margin to 200; "1" is then 40.032 pt wide, so x = 200 is pulled
    // back to 100 - 40.032 and y = 200 to 100 - 72.
    expect(s).toContain("/PageNumberFont 72 Tf");
    expect(s).toContain("59.97 28 Td");
    const small = await addPageNumbers(nPages(1), { fontSize: 1 }, inflate);
    expect((await stamps(small.bytes)).stamps[0]).toContain("/PageNumberFont 4 Tf");
  });

  it("numbers only the selected pages, counting from the first selected one", async () => {
    const r = await addPageNumbers(nPages(4), { ranges: "2-", format: "{n} of {total}" }, inflate);
    expect(r.numberedCount).toBe(3);
    expect([r.firstLabel, r.lastLabel]).toEqual(["1 of 3", "3 of 3"]);
    const s = (await stamps(r.bytes)).stamps;
    expect(s[0]).toBeNull();
    expect(s[1]).toContain(`<${hex("1 of 3")}>`);
  });

  it("advances numbers with the physical page across gaps", async () => {
    const r = await addPageNumbers(nPages(5), { ranges: "1, 3, 5", startNumber: 10 }, inflate);
    expect(r.numberedCount).toBe(3);
    expect([r.firstLabel, r.lastLabel]).toEqual(["10", "14"]);
    const s = (await stamps(r.bytes)).stamps;
    expect(s[1]).toBeNull();
    expect(s[2]).toContain(`<${hex("12")}>`);
  });

  it("rejects a format without {n}, empty input, bad ranges and broken files", async () => {
    expect((await addPageNumbers(nPages(1), { format: "Page" }, inflate)).error).toBe("no_n");
    expect((await addPageNumbers(new Uint8Array(), {}, inflate)).error).toBe("empty");
    const bad = await addPageNumbers(nPages(2), { ranges: "5-9" }, inflate);
    expect(bad.error).toBe("out_of_range");
    expect(bad.pageCount).toBe(2);
    const token = await addPageNumbers(nPages(2), { ranges: "1, x" }, inflate);
    expect([token.error, token.errorToken]).toEqual(["bad_range", "x"]);
    expect((await addPageNumbers(latin1("%PDF-1.7 nothing"), {}, inflate)).error).toBe("damaged");
    expect((await addPageNumbers(fromBase64(USER_PW), {}, inflate)).error).toBe("password");
  });

  it("numbers a file that only has an owner password, writing it unencrypted", async () => {
    const r = await addPageNumbers(fromBase64(OWNER_ONLY), {}, inflate);
    expect(r.ok).toBe(true);
    expect(Buffer.from(r.bytes).toString("latin1")).not.toContain("/Encrypt");
    const { stamps: s } = await stamps(r.bytes);
    expect(s[0]).toContain(`<${hex("1")}> Tj`);
  });
});

describe("book layout, odd or even pages, colour", () => {
  const tdOf = (stamp: string | null) => /\n([\d.-]+ [\d.-]+) Td/.exec(stamp ?? "")?.[1];

  it("mirrors left and right on even pages in the facing layout", async () => {
    const r = await addPageNumbers(
      nPages(4),
      { position: "bottom-right", layout: "facing" },
      inflate,
    );
    const s = (await stamps(r.bytes)).stamps;
    // Odd pages keep bottom-right (612 - 36 - 6.116); even pages move to the left margin.
    expect(s.map(tdOf)).toEqual(["569.88 36", "36 36", "569.88 36", "36 36"]);
  });

  it("keeps every page on the chosen side in the single layout", async () => {
    const r = await addPageNumbers(nPages(2), { position: "top-left" }, inflate);
    expect((await stamps(r.bytes)).stamps.map(tdOf)).toEqual(["36 745", "36 745"]);
  });

  it("leaves centred positions alone when mirroring", () => {
    expect(mirrorPosition("top-center")).toBe("top-center");
    expect(mirrorPosition("bottom-left")).toBe("bottom-right");
    expect(positionForPage("top-right", "facing", 2)).toBe("top-left");
    expect(positionForPage("top-right", "facing", 3)).toBe("top-right");
    expect(positionForPage("top-right", "single", 2)).toBe("top-right");
  });

  it("numbers only odd or only even pages, counting every page", async () => {
    const odd = await addPageNumbers(nPages(5), { parity: "odd" }, inflate);
    expect([odd.numberedCount, odd.firstLabel, odd.lastLabel]).toEqual([3, "1", "5"]);
    expect((await stamps(odd.bytes)).stamps.map((x) => x !== null)).toEqual([
      true,
      false,
      true,
      false,
      true,
    ]);
    const even = await addPageNumbers(nPages(5), { parity: "even", ranges: "2-" }, inflate);
    expect([even.numberedCount, even.firstLabel, even.lastLabel]).toEqual([2, "1", "3"]);
  });

  it("says so when the selection has no page of that parity", async () => {
    const r = await addPageNumbers(nPages(1), { parity: "even" }, inflate);
    expect([r.ok, r.error, r.pageCount]).toEqual([false, "parity_empty", 1]);
  });

  it("draws the number in the chosen colour", async () => {
    const red = await addPageNumbers(nPages(1), { color: "#c00000" }, inflate);
    expect((await stamps(red.bytes)).stamps[0]).toContain("\n0.753 0 0 rg\n");
    const short = await addPageNumbers(nPages(1), { color: "36f" }, inflate);
    expect((await stamps(short.bytes)).stamps[0]).toContain("\n0.2 0.4 1 rg\n");
    const black = await addPageNumbers(nPages(1), { color: "#000" }, inflate);
    expect((await stamps(black.bytes)).stamps[0]).toContain("\n0 g\n");
  });

  it("refuses a colour that is not a hex value instead of guessing", async () => {
    const r = await addPageNumbers(nPages(1), { color: "red" }, inflate);
    expect([r.ok, r.error, r.errorToken]).toEqual([false, "color", "red"]);
    expect(parseHexColor("#12345")).toBeNull();
    expect(parseHexColor("#FFFFFF")).toEqual([1, 1, 1]);
  });
});

describe("cropped pages", () => {
  it("places the number inside the CropBox, not the MediaBox", async () => {
    const r = await addPageNumbers(
      makePdf([{ crop: [100, 150, 500, 700] }, {}]),
      { position: "bottom-left" },
      inflate,
    );
    const s = (await stamps(r.bytes)).stamps;
    // The crop's corner is the origin: 36 pt in from its left edge and up from its bottom.
    expect(s[0]).toContain("1 0 0 1 100 150 cm");
    expect(s[0]).toContain("\n36 36 Td");
    expect(s[1]).toContain("1 0 0 1 0 0 cm");
  });

  it("centres on the visible part when the CropBox overhangs the MediaBox", async () => {
    const r = await addPageNumbers(makePdf([{ crop: [-50, 0, 400, 900] }]), {}, inflate);
    const s = (await stamps(r.bytes)).stamps[0] ?? "";
    // Visible: 0..400 x 0..792. "1" is 6.116 pt: x = (400 - 6.116) / 2 = 196.942.
    expect(s).toContain("1 0 0 1 0 0 cm");
    expect(s).toContain("196.94 36 Td");
  });

  it("ignores a CropBox outside the MediaBox, as viewers do", async () => {
    const r = await addPageNumbers(makePdf([{ crop: [700, 0, 900, 100] }]), {}, inflate);
    expect((await stamps(r.bytes)).stamps[0]).toContain("302.94 36 Td");
  });
});

describe("document parts", () => {
  it("keeps bookmarks, internal links, form fields and the title", async () => {
    const r = await addPageNumbers(richPdf(), {}, inflate);
    expect(r.ok).toBe(true);
    const { doc } = await stamps(r.bytes);
    const catalog = dictOf(resolve(doc, { k: "ref", n: doc.root ?? 0 }));
    expect(nameOf(catalog, "PageMode")).toBe("UseOutlines");
    const page2 = doc.pages[1].num;

    const outlines = dictOf(resolve(doc, catalog?.v.get("Outlines")));
    const first = dictOf(resolve(doc, outlines?.v.get("First")));
    const dest = resolve(doc, first?.v.get("Dest"));
    expect(dest?.k === "arr" && dest.v[0]).toEqual({ k: "ref", n: page2 });

    const annots = resolve(doc, doc.pages[0].dict.v.get("Annots"));
    const link = annots?.k === "arr" ? annots.v.map((a) => dictOf(resolve(doc, a))) : [];
    const linkDest = resolve(doc, link.find((a) => nameOf(a, "Subtype") === "Link")?.v.get("Dest"));
    expect(linkDest?.k === "arr" && linkDest.v[0]).toEqual({ k: "ref", n: page2 });

    const form = dictOf(resolve(doc, catalog?.v.get("AcroForm")));
    const fields = resolve(doc, form?.v.get("Fields"));
    expect(fields?.k === "arr" && fields.v.length).toBe(1);

    const info = dictOf(resolve(doc, doc.info));
    const title = info?.v.get("Title");
    expect(title?.k === "str" && Buffer.from(title.v).toString("latin1")).toBe("Annual report");
  });
});

describe("labels outside Latin-1", () => {
  it("knows which formats need the embedded font", () => {
    expect(needsUnicodeFont("Стр. {n}")).toBe(true);
    expect(needsUnicodeFont("Σελίδα {n}")).toBe(true);
    expect(needsUnicodeFont("Page {n} of {total}")).toBe(false);
    expect(needsUnicodeFont("— {n} —")).toBe(false);
    expect(needsUnicodeFont("Página {n}")).toBe(false);
  });

  it("refuses instead of printing what is left when no font is given", async () => {
    const r = await addPageNumbers(nPages(2), { format: "Стр. {n}" }, inflate);
    expect([r.ok, r.error]).toEqual([false, "font"]);
    const bad = await addPageNumbers(
      nPages(1),
      { format: "Стр. {n}", unicodeFont: latin1("not a font") },
      inflate,
    );
    expect(bad.error).toBe("font");
  });

  it.skipIf(!SANS)("embeds a font subset and prints «Страница 3 из 12» as text", async () => {
    const font = SANS as Uint8Array;
    const r = await addPageNumbers(
      nPages(3),
      { format: "Страница {n} из {total}", unicodeFont: font },
      inflate,
    );
    expect(r.ok).toBe(true);
    expect(r.embeddedFont).toBe(true);
    expect([r.firstLabel, r.lastLabel]).toEqual(["Страница 1 из 3", "Страница 3 из 3"]);
    expect(r.bytes.length).toBeLessThan(font.length);

    const { doc, stamps: s } = await stamps(r.bytes);
    const f0 = stampFont(doc, 0);
    expect(f0.ref).not.toBeNull();
    expect(stampFont(doc, 2).ref).toBe(f0.ref);
    expect(nameOf(f0.dict, "Subtype")).toBe("Type0");
    expect(nameOf(f0.dict, "Encoding")).toBe("Identity-H");
    expect(nameOf(f0.dict, "BaseFont")).toMatch(/^[A-Z]{6}\+BelunSans-Regular$/);
    const kids = resolve(doc, f0.dict?.v.get("DescendantFonts"));
    const cid = dictOf(resolve(doc, kids?.k === "arr" ? kids.v[0] : undefined));
    expect(nameOf(cid, "Subtype")).toBe("CIDFontType2");
    const desc = dictOf(resolve(doc, cid?.v.get("FontDescriptor")));
    const file = resolve(doc, desc?.v.get("FontFile2"));
    // A TrueType program (glyph numbers kept, unused outlines dropped), smaller than the face.
    const program = file?.k === "stream" ? file.raw : new Uint8Array();
    expect(Buffer.from(program.subarray(0, 4)).toString("hex")).toBe("00010000");
    expect(program.length).toBeLessThan(font.length / 2);
    const cmap = resolve(doc, f0.dict?.v.get("ToUnicode"));
    // С (U+0421) is mapped back for copy and search.
    expect(cmap?.k === "stream" && Buffer.from(cmap.raw).toString("latin1")).toContain("<0421>");

    // The string is 2-byte glyph numbers, centred with the font's own widths.
    const ttf = parseFont(font);
    if (!ttf) throw new Error("font");
    const label = "Страница 1 из 3";
    const gids = Array.from(label, (ch) => ttf.glyphOf(ch.codePointAt(0) ?? 0));
    const width = gids.reduce((sum, g) => sum + ttf.advance(g) * 11, 0);
    const x = Math.round(((612 - width) / 2) * 100) / 100;
    const body = gids.map((g) => g.toString(16).padStart(4, "0")).join("");
    expect(s[0]).toContain(`<${body}> Tj`);
    expect(s[0]).toContain(`${Number.isInteger(x) ? x : x.toFixed(2)} 36 Td`);
  });

  it.skipIf(!SANS)("names the characters the font has no glyph for", async () => {
    const r = await addPageNumbers(
      nPages(1),
      { format: "第{n}页", unicodeFont: SANS as Uint8Array },
      inflate,
    );
    expect([r.ok, r.error, r.errorToken]).toEqual([false, "glyphs", "第页"]);
  });

  it.skipIf(!SANS)(
    "keeps Latin labels on the built-in font even when a font is given",
    async () => {
      const r = await addPageNumbers(nPages(1), { unicodeFont: SANS as Uint8Array }, inflate);
      const { doc } = await stamps(r.bytes);
      expect(r.embeddedFont).toBe(false);
      expect(nameOf(stampFont(doc, 0).dict, "BaseFont")).toBe("Helvetica");
    },
  );
});
