import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type PVal, dictOf, pageBox, pageRotation, parseDocument } from "./_pdf-lib.js";
import { readOutline } from "./_pdf-tags.js";
import {
  baseNameOf,
  formatPageList,
  halvesRanges,
  openPdfForSplit,
  parseRangeGroups,
  planSplit,
  rangesFromStarts,
  readPdfInfo,
  splitPdf,
  zipPdfFiles,
} from "./pdf-splitter.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));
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

interface TestPage {
  box?: [number, number];
  rotate?: number;
  text: string;
}

/** Catalog, page tree, then each page followed by its content stream. */
function makePdf(pages: TestPage[], contentsLast = false) {
  const bodies: string[] = [];
  const kids: string[] = [];
  pages.forEach((p, i) => {
    const pageNum = 3 + i * 2;
    kids.push(`${pageNum} 0 R`);
    const box = p.box ? ` /MediaBox [0 0 ${p.box[0]} ${p.box[1]}]` : "";
    const rot = p.rotate !== undefined ? ` /Rotate ${p.rotate}` : "";
    bodies[pageNum] = `<< /Type /Page /Parent 2 0 R${box}${rot} /Contents ${pageNum + 1} 0 R >>`;
    const s = `BT (${p.text}) Tj ET`;
    bodies[pageNum + 1] = `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
  });
  bodies[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  bodies[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;
  const order = Array.from({ length: bodies.length - 1 }, (_, i) => i + 1);
  // Pages first and content streams at the end, like many writers do.
  if (contentsLast)
    order.sort((a, b) => (a > 2 && a % 2 === 0 ? 1 : 0) - (b > 2 && b % 2 === 0 ? 1 : 0));
  let out = "%PDF-1.4\n";
  for (const n of order) out += `${n} 0 obj\n${bodies[n]}\nendobj\n`;
  out += "trailer\n<< /Root 1 0 R >>\n%%EOF\n";
  return latin1(out);
}

const nPages = (n: number) => makePdf(Array.from({ length: n }, (_, i) => ({ text: `p${i + 1}` })));

async function open(bytes: Uint8Array) {
  const { doc, error } = await parseDocument(bytes, inflate);
  if (!doc) throw new Error(error);
  return doc;
}

async function texts(bytes: Uint8Array) {
  const doc = await open(bytes);
  return doc.pages.map((p) => {
    const c = p.dict.v.get("Contents");
    const s = c?.k === "ref" ? doc.objects.get(c.n) : undefined;
    return /\((.*)\)/.exec(s?.k === "stream" ? Buffer.from(s.raw).toString("latin1") : "")?.[1];
  });
}

/**
 * Five pages with everything a real report has: bookmarks (one nested, one web link), a named
 * destination, links on page 1 to page 3 (explicit) and to page 4 (by name), a form field on
 * pages 1 and 2, page labels i, ii, A-1, A-2, A-3, a title in /Info.
 */
function richPdf(): Uint8Array {
  const o: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R /Outlines 30 0 R /Names << /Dests 50 0 R >> /AcroForm << /Fields [40 0 R 41 0 R] /DA (/Helv 0 Tf 0 g) >> /PageLabels << /Nums [0 << /S /r >> 2 << /S /D /P (A-) >>] >> /PageMode /UseOutlines >>",
    2: "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R 7 0 R] /Count 5 >>",
    3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 13 0 R /Annots [20 0 R 21 0 R 22 0 R 40 0 R] >>",
    4: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 14 0 R /Annots [41 0 R] >>",
    5: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 15 0 R >>",
    6: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 16 0 R >>",
    7: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 17 0 R >>",
    20: "<< /Type /Annot /Subtype /Link /Rect [0 0 50 20] /Dest [5 0 R /Fit] >>",
    21: "<< /Type /Annot /Subtype /Link /Rect [0 30 50 50] /A << /S /GoTo /D (sec4) >> >>",
    22: "<< /Type /Annot /Subtype /Link /Rect [0 60 50 80] /A << /S /URI /URI (https://example.com/) >> >>",
    30: "<< /Type /Outlines /First 31 0 R /Last 33 0 R /Count 4 >>",
    31: "<< /Title (Intro) /Parent 30 0 R /Next 32 0 R /Dest [3 0 R /Fit] >>",
    32: "<< /Title (Part B) /Parent 30 0 R /Prev 31 0 R /Next 33 0 R /Dest (sec4) /First 34 0 R /Last 34 0 R /Count 1 >>",
    33: "<< /Title (Website) /Parent 30 0 R /Prev 32 0 R /A << /S /URI /URI (https://example.com/) >> >>",
    34: "<< /Title (B.1) /Parent 32 0 R /Dest [7 0 R /XYZ 0 200 0] >>",
    40: "<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /Rect [60 0 150 20] /P 3 0 R >>",
    41: "<< /Type /Annot /Subtype /Widget /FT /Tx /T (city) /Rect [60 0 150 20] /P 4 0 R >>",
    50: "<< /Names [(sec4) [6 0 R /Fit]] >>",
    60: "<< /Title (Report Q3) /Author (Finance) >>",
  };
  let out = "%PDF-1.7\n";
  for (const [n, body] of Object.entries(o)) out += `${n} 0 obj\n${body}\nendobj\n`;
  for (let i = 0; i < 5; i++) {
    const s = `BT (p${i + 1}) Tj ET`;
    out += `${13 + i} 0 obj\n<< /Length ${s.length} >>\nstream\n${s}\nendstream\nendobj\n`;
  }
  out += "trailer\n<< /Root 1 0 R /Info 60 0 R >>\n%%EOF\n";
  return latin1(out);
}

/** What a reader sees of the document-level parts of an output file. */
async function documentOf(bytes: Uint8Array) {
  const doc = await open(bytes);
  const resolve = (v: PVal | undefined) => (v?.k === "ref" ? doc.objects.get(v.n) : v);
  const catalog = dictOf(doc.objects.get(doc.root ?? 1));
  const str = (v: PVal | undefined) => {
    const r = resolve(v);
    return r?.k === "str" ? Buffer.from(r.v).toString("latin1") : undefined;
  };
  const info = dictOf(resolve(doc.info));
  const form = dictOf(resolve(catalog?.v.get("AcroForm")));
  const fields = resolve(form?.v.get("Fields"));
  const pageIndex = new Map(doc.pages.map((p, i) => [p.num, i]));
  const links = doc.pages.map((p) => {
    const annots = resolve(p.dict.v.get("Annots"));
    if (annots?.k !== "arr") return [];
    return annots.v.map((a) => {
      const d = dictOf(resolve(a));
      const dest = resolve(d?.v.get("Dest"));
      const action = dictOf(resolve(d?.v.get("A")));
      if (dest?.k === "arr") {
        const first = dest.v[0];
        const index = first?.k === "ref" ? pageIndex.get(first.n) : undefined;
        return `→${index === undefined ? "null" : index + 1}`;
      }
      if (action) return str(action.v.get("D")) ?? str(action.v.get("URI")) ?? "?";
      return str(d?.v.get("T")) ?? "?";
    });
  });
  const labelsDict = dictOf(resolve(catalog?.v.get("PageLabels")));
  const nums = resolve(labelsDict?.v.get("Nums"));
  const labels: string[] = [];
  if (nums?.k === "arr") {
    for (let i = 0; i + 1 < nums.v.length; i += 2) {
      const at = nums.v[i];
      const d = dictOf(resolve(nums.v[i + 1]));
      const s = resolve(d?.v.get("S"));
      const st = resolve(d?.v.get("St"));
      labels.push(
        `${at.k === "num" ? at.v : "?"}:${str(d?.v.get("P")) ?? ""}${s?.k === "name" ? s.v : ""}${st?.k === "num" ? st.v : ""}`,
      );
    }
  }
  const named = dictOf(resolve(dictOf(resolve(catalog?.v.get("Names")))?.v.get("Dests")));
  const namedList = resolve(named?.v.get("Names"));
  return {
    title: str(info?.v.get("Title")),
    author: str(info?.v.get("Author")),
    outline: readOutline(doc).map((i) => `${"  ".repeat(i.level - 1)}${i.title} p${i.page + 1}`),
    fields:
      fields?.k === "arr" ? fields.v.map((f) => str(dictOf(resolve(f))?.v.get("T")) ?? "?") : [],
    links,
    labels,
    names: namedList?.k === "arr" ? namedList.v.filter((_, i) => i % 2 === 0).map(str) : [],
    pageMode: resolve(catalog?.v.get("PageMode")),
  };
}

/* ------------------------------------------------------------------ reading */

describe("readPdfInfo", () => {
  it("counts pages and lists top-level bookmarks as chapters", async () => {
    expect(await readPdfInfo(nPages(4), inflate)).toEqual({
      ok: true,
      pageCount: 4,
      restricted: false,
      chapters: [],
      bookmarkCount: 0,
      hasForm: false,
    });
    const rich = await readPdfInfo(richPdf(), inflate);
    expect(rich.chapters).toEqual([
      { title: "Intro", page: 1 },
      { title: "Part B", page: 4 },
    ]);
    expect(rich.bookmarkCount).toBe(4);
    expect(rich.hasForm).toBe(true);
  });

  it("names what is wrong with a file instead of reading it", async () => {
    const err = async (d: Uint8Array) => (await readPdfInfo(d, inflate)).error;
    expect(await err(new Uint8Array())).toBe("empty");
    expect(await err(latin1("plain text, not a PDF"))).toBe("not_pdf");
    expect(await err(latin1("%PDF-1.4\ngarbage"))).toBe("damaged");
    expect(await err(fromBase64(USER_PW))).toBe("password");
  });

  it("opens a file that only has an owner password and says it was restricted", async () => {
    const info = await readPdfInfo(fromBase64(OWNER_ONLY), inflate);
    expect(info.ok).toBe(true);
    expect(info.restricted).toBe(true);
    expect(info.pageCount).toBe(1);
    const r = await splitPdf(fromBase64(OWNER_ONLY), { mode: "each" }, inflate);
    expect(r.ok).toBe(true);
    const out = Buffer.from(r.files[0].bytes).toString("latin1");
    expect(out).not.toContain("/Encrypt");
    expect((await documentOf(r.files[0].bytes)).title).toBe("Payslip");
  });

  it("refuses a file cut short instead of writing blank pages", async () => {
    // Pages first, contents at the end: the cut leaves every page without its content.
    const late = makePdf(
      Array.from({ length: 5 }, (_, i) => ({ text: `p${i + 1}` })),
      true,
    );
    const cut = late.subarray(0, Math.floor(late.length * 0.6));
    expect((await readPdfInfo(cut, inflate)).error).toBe("damaged");
    expect((await splitPdf(cut, { mode: "each" }, inflate)).error).toBe("damaged");
    // Contents next to their pages: the cut loses whole pages, which the page tree still counts.
    const whole = nPages(6);
    const half = whole.subarray(0, Math.floor(whole.length * 0.5));
    expect((await readPdfInfo(half, inflate)).error).toBe("damaged");
  });
});

/* ------------------------------------------------------------------ ranges */

describe("parseRangeGroups", () => {
  it("keeps each range as a group, in the order typed", () => {
    expect(parseRangeGroups("4-5, 1-2", 5)).toEqual({
      ok: true,
      groups: [
        [4, 5],
        [1, 2],
      ],
    });
    expect(parseRangeGroups("1-3 4 5-", 6)).toEqual({ ok: true, groups: [[1, 2, 3], [4], [5, 6]] });
    expect(parseRangeGroups("-2; 3", 5)).toEqual({ ok: true, groups: [[1, 2], [3]] });
  });

  it("reads en dashes, em dashes and minus signs as hyphens", () => {
    for (const dash of ["–", "—", "−", " — "]) {
      expect(parseRangeGroups(`2${dash}4`, 5)).toEqual({ ok: true, groups: [[2, 3, 4]] });
    }
  });

  it("counts a backwards range upwards and cuts ranges at the last page", () => {
    expect(parseRangeGroups("5-3", 9)).toEqual({ ok: true, groups: [[3, 4, 5]] });
    expect(parseRangeGroups("4-99999999999, 20", 5)).toEqual({ ok: true, groups: [[4, 5]] });
  });

  it("returns the bad part, or why nothing matched", () => {
    expect(parseRangeGroups("1, abc", 5)).toEqual({ ok: false, error: "bad_range", token: "abc" });
    expect(parseRangeGroups("1-2-3", 5)).toMatchObject({ error: "bad_range", token: "1-2-3" });
    expect(parseRangeGroups("-", 5)).toMatchObject({ error: "bad_range" });
    expect(parseRangeGroups("  ", 5)).toEqual({ ok: false, error: "no_ranges" });
    expect(parseRangeGroups("0, 9-12", 5)).toEqual({ ok: false, error: "out_of_range" });
  });
});

describe("range helpers", () => {
  it("formats pages and builds ranges from split points", () => {
    expect(formatPageList([1, 2, 3, 7, 9, 10])).toBe("1-3, 7, 9-10");
    expect(rangesFromStarts([4, 8], 10)).toBe("1-3, 4-7, 8-10");
    expect(rangesFromStarts([1, 10], 10)).toBe("1-9, 10");
    expect(halvesRanges(10)).toBe("1-5, 6-10");
    expect(halvesRanges(7)).toBe("1-4, 5-7");
    expect(halvesRanges(1)).toBe("1");
  });
});

describe("planSplit", () => {
  const chapters = [
    { title: "One", page: 3 },
    { title: "Two", page: 6 },
  ];
  it("plans every mode", () => {
    const pages = (r: ReturnType<typeof planSplit>) => (r.ok ? r.parts.map((p) => p.pages) : r);
    expect(pages(planSplit(7, { mode: "ranges", ranges: "1-2, 5-" }))).toEqual([
      [1, 2],
      [5, 6, 7],
    ]);
    expect(pages(planSplit(7, { mode: "extract", ranges: "5, 1-2, 2" }))).toEqual([[1, 2, 5]]);
    expect(pages(planSplit(3, { mode: "each" }))).toEqual([[1], [2], [3]]);
    expect(pages(planSplit(5, { mode: "every", everyN: 2 }))).toEqual([[1, 2], [3, 4], [5]]);
    expect(pages(planSplit(5, { mode: "every", everyN: 2.9 }))).toEqual([[1, 2], [3, 4], [5]]);
    // Pages before the first chapter are a part of their own.
    expect(planSplit(7, { mode: "bookmarks" }, chapters)).toEqual({
      ok: true,
      parts: [
        { pages: [1, 2] },
        { pages: [3, 4, 5], title: "One" },
        { pages: [6, 7], title: "Two" },
      ],
    });
  });

  it("rejects bad settings with a code", () => {
    for (const everyN of [0, 0.5, -3, Number.NaN, undefined]) {
      expect(planSplit(5, { mode: "every", everyN })).toEqual({ ok: false, error: "bad_every" });
    }
    expect(planSplit(5, { mode: "bookmarks" }, [])).toEqual({ ok: false, error: "no_bookmarks" });
    expect(planSplit(5, { mode: "ranges", ranges: "x" })).toEqual({
      ok: false,
      error: "bad_range",
      errorToken: "x",
    });
  });
});

/* ------------------------------------------------------------------ splitting */

describe("splitPdf", () => {
  it("writes one file per range, named after the source and its pages", async () => {
    const r = await splitPdf(
      nPages(7),
      { mode: "ranges", ranges: "1-3, 4, 5-", baseName: "report.pdf" },
      inflate,
    );
    expect(r.ok).toBe(true);
    expect(r.files.map((f) => f.name)).toEqual([
      "report-1-p1-3.pdf",
      "report-2-p4.pdf",
      "report-3-p5-7.pdf",
    ]);
    expect(r.zipName).toBe("report-split.zip");
    expect(r.totalPages).toBe(7);
    expect(await texts(r.files[2].bytes)).toEqual(["p5", "p6", "p7"]);
    expect(r.files[0].sizeBytes).toBe(r.files[0].bytes.length);
  });

  it("extracts chosen pages into one file in page order", async () => {
    const r = await splitPdf(
      nPages(9),
      { mode: "extract", ranges: "7, 1-3", baseName: "a.pdf" },
      inflate,
    );
    expect(r.files.map((f) => f.name)).toEqual(["a-p1-3_7.pdf"]);
    expect(await texts(r.files[0].bytes)).toEqual(["p1", "p2", "p3", "p7"]);
    const long = await splitPdf(
      nPages(40),
      { mode: "extract", ranges: "1,3,5,7,9,11,13,15,17,19,21", baseName: "a" },
      inflate,
    );
    expect(long.files[0].name).toBe("a-11-pages.pdf");
  });

  it("names single pages with zero padding so they sort in order", async () => {
    const r = await splitPdf(nPages(12), { mode: "each", baseName: "doc" }, inflate);
    expect(r.files[0].name).toBe("doc-p01.pdf");
    expect(r.files[11].name).toBe("doc-p12.pdf");
    const chunks = await splitPdf(nPages(25), { mode: "every", everyN: 2, baseName: "d" }, inflate);
    expect(chunks.files[0].name).toBe("d-01-p1-2.pdf");
    expect(chunks.files[12].name).toBe("d-13-p25.pdf");
  });

  it("keeps page size and rotation", async () => {
    const pdf = makePdf([{ text: "a" }, { text: "b", box: [100, 50], rotate: 270 }]);
    const r = await splitPdf(pdf, { mode: "extract", ranges: "2" }, inflate);
    const doc = await open(r.files[0].bytes);
    expect(pageBox(doc, doc.pages[0])).toEqual({ x0: 0, y0: 0, width: 100, height: 50 });
    expect(pageRotation(doc.pages[0])).toBe(270);
  });

  it("splits by top-level bookmarks and names files after them", async () => {
    const r = await splitPdf(richPdf(), { mode: "bookmarks", baseName: "Отчёт" }, inflate);
    expect(r.files.map((f) => [f.name, f.pages])).toEqual([
      ["Отчёт-1 Intro.pdf", [1, 2, 3]],
      ["Отчёт-2 Part B.pdf", [4, 5]],
    ]);
    expect((await splitPdf(nPages(3), { mode: "bookmarks" }, inflate)).error).toBe("no_bookmarks");
  });

  it("passes range errors on as codes with the bad part", async () => {
    const err = async (ranges?: string) => {
      const r = await splitPdf(nPages(2), { mode: "extract", ranges }, inflate);
      return [r.error, r.errorToken];
    };
    expect(await err(undefined)).toEqual(["no_ranges", undefined]);
    expect(await err("5")).toEqual(["out_of_range", undefined]);
    expect(await err("1,x")).toEqual(["bad_range", "x"]);
  });
});

describe("splitPdf — by size", () => {
  /** Pages carrying incompressible-looking streams of the given sizes. */
  function heavyPdf(sizes: number[]) {
    const bodies: string[] = [];
    const kids: string[] = [];
    sizes.forEach((size, i) => {
      const pageNum = 3 + i * 2;
      kids.push(`${pageNum} 0 R`);
      bodies[pageNum] = `<< /Type /Page /Parent 2 0 R /Contents ${pageNum + 1} 0 R >>`;
      const data = `BT (p${i + 1}) Tj ET\n%${"x".repeat(size)}`;
      bodies[pageNum + 1] = `<< /Length ${data.length} >>\nstream\n${data}\nendstream`;
    });
    bodies[1] = "<< /Type /Catalog /Pages 2 0 R >>";
    bodies[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${sizes.length} >>`;
    let out = "%PDF-1.4\n";
    for (let n = 1; n < bodies.length; n++) out += `${n} 0 obj\n${bodies[n]}\nendobj\n`;
    return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
  }

  it("packs as many pages as fit under the limit", async () => {
    const pdf = heavyPdf(Array(10).fill(30_000));
    const r = await splitPdf(pdf, { mode: "size", maxBytes: 100_000, baseName: "s" }, inflate);
    expect(r.ok).toBe(true);
    expect(r.files.map((f) => f.pageCount)).toEqual([3, 3, 3, 1]);
    for (const f of r.files) expect(f.sizeBytes).toBeLessThanOrEqual(100_000);
    expect(r.files.map((f) => f.name)).toEqual([
      "s-1-p1-3.pdf",
      "s-2-p4-6.pdf",
      "s-3-p7-9.pdf",
      "s-4-p10.pdf",
    ]);
    expect(await texts(r.files[3].bytes)).toEqual(["p10"]);
    expect(r.totalPages).toBe(10);
  });

  it("puts a page bigger than the limit alone in its file and marks it", async () => {
    const r = await splitPdf(
      heavyPdf([10_000, 150_000, 10_000]),
      { mode: "size", maxBytes: 100_000 },
      inflate,
    );
    expect(r.files.map((f) => [f.pages, f.oversize ?? false])).toEqual([
      [[1], false],
      [[2], true],
      [[3], false],
    ]);
  });

  it("refuses a limit that is not a size", async () => {
    for (const maxBytes of [0, 1000, Number.NaN, undefined]) {
      expect((await splitPdf(nPages(2), { mode: "size", maxBytes }, inflate)).error).toBe(
        "bad_size",
      );
    }
  });

  it("reports progress after every file", async () => {
    const seen: string[] = [];
    await splitPdf(
      nPages(3),
      { mode: "each", onProgress: (done, total) => void seen.push(`${done}/${total}`) },
      inflate,
    );
    expect(seen).toEqual(["1/3", "2/3", "3/3"]);
  });
});

/* ------------------------------------------------------------------ what the parts keep */

describe("splitPdf — document parts", () => {
  it("keeps bookmarks, links, named destinations, fields, labels and title on all pages", async () => {
    const r = await splitPdf(richPdf(), { mode: "extract", ranges: "1-5" }, inflate);
    expect(await documentOf(r.files[0].bytes)).toEqual({
      title: "Report Q3",
      author: "Finance",
      outline: ["Intro p1", "Part B p4", "  B.1 p5", "Website p0"],
      fields: ["name", "city"],
      links: [["→3", "sec4", "https://example.com/", "name"], ["city"], [], [], []],
      labels: ["0:r1", "2:A-D1"],
      names: ["sec4"],
      pageMode: { k: "name", v: "UseOutlines" },
    });
  });

  it("drops bookmarks, links and fields of pages left out and points the rest at new pages", async () => {
    const r = await splitPdf(richPdf(), { mode: "ranges", ranges: "1-2, 3-5" }, inflate);
    const first = await documentOf(r.files[0].bytes);
    // Both links on page 1 led to pages now in the other file.
    expect(first.links).toEqual([["https://example.com/", "name"], ["city"]]);
    expect(first.outline).toEqual(["Intro p1", "Website p0"]);
    expect(first.names).toEqual([]);
    expect(first.fields).toEqual(["name", "city"]);
    expect(first.title).toBe("Report Q3");

    const second = await documentOf(r.files[1].bytes);
    expect(second.outline).toEqual(["Part B p2", "  B.1 p3", "Website p0"]);
    expect(second.names).toEqual(["sec4"]);
    expect(second.fields).toEqual([]);
    expect(second.labels).toEqual(["0:A-D1"]);
  });

  it("keeps the label each page had when pages are picked out", async () => {
    const r = await splitPdf(richPdf(), { mode: "extract", ranges: "2, 4" }, inflate);
    const d = await documentOf(r.files[0].bytes);
    expect(d.labels).toEqual(["0:r2", "1:A-D2"]);
    expect(d.fields).toEqual(["city"]);
  });

  it("opens a heading whose page is gone at its first kept sub-bookmark", async () => {
    // Part B is page 4; only its sub-bookmark B.1 (page 5) is kept.
    const r = await splitPdf(richPdf(), { mode: "extract", ranges: "5" }, inflate);
    expect((await documentOf(r.files[0].bytes)).outline).toEqual([
      "Part B p1",
      "  B.1 p1",
      "Website p0",
    ]);
  });
});

/* ------------------------------------------------------------------ names, zip */

describe("file names", () => {
  it("keeps the source name readable, spaces and Cyrillic included", () => {
    expect(baseNameOf("Договор аренды №5 (копия).pdf")).toBe("Договор аренды №5 (копия)");
    expect(baseNameOf("My Report (final).PDF")).toBe("My Report (final)");
    expect(baseNameOf('a<b>c:d"e/f\\g|h?i*j\tk.pdf')).toBe("a_b_c_d_e_f_g_h_i_jk");
    expect(baseNameOf("")).toBe("document");
    expect(baseNameOf(undefined)).toBe("document");
    expect(baseNameOf("  .pdf")).toBe("document");
    expect(baseNameOf("...")).toBe("document");
  });

  it("uses the source name for parts and the archive", async () => {
    const r = await splitPdf(
      nPages(5),
      { mode: "ranges", ranges: "1-2, 3-5", baseName: "Договор аренды №5 (копия).pdf" },
      inflate,
    );
    expect(r.files[0].name).toBe("Договор аренды №5 (копия)-1-p1-2.pdf");
    expect(r.zipName).toBe("Договор аренды №5 (копия)-split.zip");
  });
});

describe("zipPdfFiles", () => {
  it("bundles every output into one ZIP", async () => {
    const r = await splitPdf(nPages(3), { mode: "each", baseName: "z" }, inflate);
    const zip = zipPdfFiles(r.files);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const eocd = zip.length - 22;
    expect(view.getUint32(eocd, true)).toBe(0x06054b50);
    expect(view.getUint16(eocd + 10, true)).toBe(3);
    const asText = Buffer.from(zip).toString("latin1");
    for (const f of r.files) expect(asText).toContain(f.name);
  });
});

describe("openPdfForSplit", () => {
  it("parses once for the renderer and the splitter", async () => {
    const opened = await openPdfForSplit(nPages(2), inflate);
    expect(opened.ok && opened.value.doc.pages.length).toBe(2);
  });
});
