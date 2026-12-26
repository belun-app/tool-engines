import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type PVal, dictOf, pageBox, pageRotation, parseDocument } from "./_pdf-lib.js";
import { readOutline } from "./_pdf-tags.js";
import {
  type PageShape,
  isLandscape,
  isPortrait,
  openPdfForRotate,
  pickPages,
  quarterTurn,
  readPdfInfo,
  rotateOpened,
  rotatePdf,
  rotatedName,
  turnsFor,
} from "./pdf-page-rotator.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));
const fromBase64 = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));

/**
 * Made with PyMuPDF 1.27: one page "Payslip May", title "Payslip", one bookmark, AES-128,
 * owner password "owner", empty user password: it opens without a password, printing only.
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

interface TestPage {
  box?: [number, number];
  rotate?: number;
  text: string;
}

/** Hand-written PDF: 1 = catalog, 2 = page tree, then a page + content pair per page. */
function makePdf(pages: TestPage[], tree: { rotate?: number } = {}) {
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
  const treeRot = tree.rotate !== undefined ? ` /Rotate ${tree.rotate}` : "";
  bodies[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  bodies[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length}${treeRot} >>`;
  let out = "%PDF-1.4\n";
  for (let n = 1; n < bodies.length; n++) out += `${n} 0 obj\n${bodies[n]}\nendobj\n`;
  out += "trailer\n<< /Root 1 0 R >>\n%%EOF\n";
  return latin1(out);
}

/**
 * Four pages of a report: bookmarks (one nested), a named destination, links on page 1 to
 * page 3 (explicit) and to page 4 (by name), a form field on page 2, page labels, a title.
 */
function reportPdf(): Uint8Array {
  const o: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R /Outlines 30 0 R /Names << /Dests 50 0 R >> /AcroForm << /Fields [41 0 R] /DA (/Helv 0 Tf 0 g) >> /PageLabels << /Nums [0 << /S /r >> 1 << /S /D >>] >> >>",
    2: "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R] /Count 4 /MediaBox [0 0 595 842] >>",
    3: "<< /Type /Page /Parent 2 0 R /Contents 13 0 R /Annots [20 0 R 21 0 R] >>",
    4: "<< /Type /Page /Parent 2 0 R /Contents 14 0 R /Annots [41 0 R] >>",
    5: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Contents 15 0 R >>",
    6: "<< /Type /Page /Parent 2 0 R /Rotate 90 /Contents 16 0 R >>",
    20: "<< /Type /Annot /Subtype /Link /Rect [0 0 50 20] /Dest [5 0 R /XYZ 0 595 0] >>",
    21: "<< /Type /Annot /Subtype /Link /Rect [0 30 50 50] /A << /S /GoTo /D (tables) >> >>",
    30: "<< /Type /Outlines /First 31 0 R /Last 32 0 R /Count 3 >>",
    31: "<< /Title (Summary) /Parent 30 0 R /Next 32 0 R /Dest [3 0 R /Fit] >>",
    32: "<< /Title (Data) /Parent 30 0 R /Prev 31 0 R /Dest [5 0 R /Fit] /First 33 0 R /Last 33 0 R /Count 1 >>",
    33: "<< /Title (Tables) /Parent 32 0 R /Dest (tables) >>",
    41: "<< /Type /Annot /Subtype /Widget /FT /Tx /T (signer) /Rect [60 0 150 20] /P 4 0 R >>",
    50: "<< /Names [(tables) [6 0 R /Fit]] >>",
    60: "<< /Title (Annual report) >>",
  };
  let out = "%PDF-1.7\n";
  for (const [n, body] of Object.entries(o)) out += `${n} 0 obj\n${body}\nendobj\n`;
  for (let i = 0; i < 4; i++) {
    const s = `BT (p${i + 1}) Tj ET`;
    out += `${13 + i} 0 obj\n<< /Length ${s.length} >>\nstream\n${s}\nendstream\nendobj\n`;
  }
  out += "trailer\n<< /Root 1 0 R /Info 60 0 R >>\n%%EOF\n";
  return latin1(out);
}

async function open(bytes: Uint8Array) {
  const { doc, error } = await parseDocument(bytes, inflate);
  if (!doc) throw new Error(error);
  return doc;
}

async function inspect(bytes: Uint8Array) {
  const doc = await open(bytes);
  return doc.pages.map((p) => {
    const c = p.dict.v.get("Contents");
    const s = c?.k === "ref" ? doc.objects.get(c.n) : undefined;
    const raw = s?.k === "stream" ? Buffer.from(s.raw).toString("latin1") : "";
    return { rotation: pageRotation(p), box: pageBox(doc, p), text: /\((.*)\)/.exec(raw)?.[1] };
  });
}

/** What a reader sees of the document-level parts: title, outline, fields, links, labels. */
async function documentOf(bytes: Uint8Array) {
  const doc = await open(bytes);
  const resolve = (v: PVal | undefined) => (v?.k === "ref" ? doc.objects.get(v.n) : v);
  const str = (v: PVal | undefined) => {
    const r = resolve(v);
    return r?.k === "str" ? Buffer.from(r.v).toString("latin1") : undefined;
  };
  const catalog = dictOf(doc.objects.get(doc.root ?? 1));
  const form = dictOf(resolve(catalog?.v.get("AcroForm")));
  const fields = resolve(form?.v.get("Fields"));
  const pageIndex = new Map(doc.pages.map((p, i) => [p.num, i]));
  const named = dictOf(resolve(dictOf(resolve(catalog?.v.get("Names")))?.v.get("Dests")));
  const namedList = resolve(named?.v.get("Names"));
  return {
    title: str(dictOf(resolve(doc.info))?.v.get("Title")),
    outline: readOutline(doc).map((i) => `${"  ".repeat(i.level - 1)}${i.title} p${i.page + 1}`),
    fields:
      fields?.k === "arr" ? fields.v.map((f) => str(dictOf(resolve(f))?.v.get("T")) ?? "?") : [],
    links: doc.pages.map((p) => {
      const annots = resolve(p.dict.v.get("Annots"));
      if (annots?.k !== "arr") return [];
      return annots.v.map((a) => {
        const d = dictOf(resolve(a));
        const dest = resolve(d?.v.get("Dest"));
        if (dest?.k === "arr") {
          const first = dest.v[0];
          const index = first?.k === "ref" ? pageIndex.get(first.n) : undefined;
          return `→${index === undefined ? "null" : index + 1}`;
        }
        const action = dictOf(resolve(d?.v.get("A")));
        return str(action?.v.get("D")) ?? str(d?.v.get("T")) ?? "?";
      });
    }),
    names:
      namedList?.k === "arr"
        ? namedList.v.flatMap((v, i) => {
            if (i % 2 === 0) return [];
            const first = resolve(v)?.k === "arr" ? (resolve(v) as { v: PVal[] }).v[0] : undefined;
            const index = first?.k === "ref" ? pageIndex.get(first.n) : undefined;
            return [`${str(namedList.v[i - 1])}→${index === undefined ? "null" : index + 1}`];
          })
        : [],
    hasLabels: resolve(catalog?.v.get("PageLabels")) !== undefined,
  };
}

const threePages = () =>
  makePdf([{ text: "a", box: [200, 300] }, { text: "b", rotate: 90 }, { text: "c" }], {
    rotate: 180,
  });

/* ------------------------------------------------------------------ reading */

describe("readPdfInfo", () => {
  it("counts pages and gives each page's rotation and size as shown", async () => {
    const info = await readPdfInfo(reportPdf(), inflate);
    expect(info).toMatchObject({ ok: true, pageCount: 4, bookmarkCount: 3, hasForm: true });
    expect(info.restricted).toBe(false);
    expect(info.pages).toEqual([
      { rotation: 0, width: 595, height: 842 },
      { rotation: 0, width: 595, height: 842 },
      { rotation: 0, width: 842, height: 595 },
      // A portrait sheet with /Rotate 90 is shown landscape.
      { rotation: 90, width: 842, height: 595 },
    ]);
  });

  it("names what is wrong with a file instead of reading it", async () => {
    const err = async (d: Uint8Array) => (await readPdfInfo(d, inflate)).error;
    expect(await err(new Uint8Array())).toBe("empty");
    expect(await err(latin1("plain text, not a PDF"))).toBe("not_pdf");
    expect(await err(latin1("%PDF-1.4\ngarbage"))).toBe("damaged");
    const needsPassword = latin1(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n5 0 obj\n<< /Filter /Standard /V 9 /R 9 >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 5 0 R >>\n",
    );
    expect(await err(needsPassword)).toMatch(/^(password|encryption)$/);
  });

  it("opens a file that only has an owner password and marks it restricted", async () => {
    const info = await readPdfInfo(fromBase64(OWNER_ONLY), inflate);
    expect(info.ok).toBe(true);
    expect(info.restricted).toBe(true);
    expect(info.pageCount).toBe(1);
  });
});

/* ------------------------------------------------------------------ choosing pages */

describe("pickPages and turnsFor", () => {
  const shapes: PageShape[] = [
    { rotation: 0, width: 595, height: 842 },
    { rotation: 0, width: 842, height: 595 },
    { rotation: 0, width: 500, height: 500 },
    { rotation: 90, width: 842, height: 595 },
    { rotation: 0, width: 595, height: 842 },
  ];

  it("tells landscape from portrait and leaves square pages out of both", () => {
    expect(shapes.map(isLandscape)).toEqual([false, true, false, true, false]);
    expect(shapes.map(isPortrait)).toEqual([true, false, false, false, true]);
  });

  it("picks all, odd, even, landscape, portrait and numbered pages", () => {
    const pages = (set: Parameters<typeof pickPages>[1], ranges?: string) => {
      const r = pickPages(shapes, set, ranges);
      return r.ok ? r.pages : r.error;
    };
    expect(pages("all")).toEqual([1, 2, 3, 4, 5]);
    expect(pages("odd")).toEqual([1, 3, 5]);
    expect(pages("even")).toEqual([2, 4]);
    expect(pages("landscape")).toEqual([2, 4]);
    expect(pages("portrait")).toEqual([1, 5]);
    expect(pages("ranges", "4-, 1")).toEqual([1, 4, 5]);
    expect(pages("ranges", "2 – 3")).toEqual([2, 3]);
    expect(pages("ranges", "  ")).toEqual([1, 2, 3, 4, 5]);
  });

  it("reports a set with no pages and a bad range as codes", () => {
    const portraitOnly = [shapes[0]];
    expect(pickPages(portraitOnly, "landscape")).toEqual({ ok: false, error: "no_match" });
    expect(pickPages(portraitOnly, "even")).toEqual({ ok: false, error: "no_match" });
    expect(pickPages(shapes, "ranges", "2, x")).toEqual({
      ok: false,
      error: "bad_range",
      errorToken: "x",
    });
    expect(pickPages(shapes, "ranges", "9-12")).toEqual({ ok: false, error: "out_of_range" });
    expect(pickPages([], "all")).toEqual({ ok: false, error: "no_pages" });
  });

  it("adds a turn to the turns chosen so far and wraps at a full turn", () => {
    const first = turnsFor(shapes, 90, "even");
    expect(first).toEqual({ ok: true, turns: [0, 90, 0, 90, 0] });
    const again = turnsFor(shapes, -90, "all", "", first.ok ? first.turns : []);
    expect(again).toEqual({ ok: true, turns: [270, 0, 270, 0, 270] });
    expect(turnsFor(shapes, 180, "ranges", "1", [180])).toEqual({
      ok: true,
      turns: [0, 0, 0, 0, 0],
    });
  });

  it("accepts only whole quarter turns", () => {
    expect([90, 180, 270, -90, 450, 0].map(quarterTurn)).toEqual([90, 180, 270, 270, 90, 0]);
    expect([45, 89.5, Number.NaN, Number.POSITIVE_INFINITY].map(quarterTurn)).toEqual([
      null,
      null,
      null,
      null,
    ]);
    for (const angle of [0, 360, 45, Number.NaN]) {
      expect(turnsFor(shapes, angle, "all")).toEqual({ ok: false, error: "bad_angle" });
    }
  });
});

/* ------------------------------------------------------------------ writing */

describe("rotatePdf", () => {
  it("adds the angle to each page's existing (own or inherited) rotation", async () => {
    // a inherits 180, b has 90, c inherits 180. +90 -> 270, 180, 270.
    const r = await rotatePdf(threePages(), { angle: 90 }, inflate);
    expect(r.ok).toBe(true);
    expect(r.pageCount).toBe(3);
    expect(r.rotatedCount).toBe(3);
    expect(r.sizeBytes).toBe(r.bytes.length);
    const pages = await inspect(r.bytes);
    expect(pages.map((p) => p.rotation)).toEqual([270, 180, 270]);
    expect(pages.map((p) => p.text)).toEqual(["a", "b", "c"]);
    expect(pages[0].box).toEqual({ x0: 0, y0: 0, width: 200, height: 300 });
  });

  it("wraps past 360 and accepts a quarter turn to the left", async () => {
    let pages = await inspect((await rotatePdf(threePages(), { angle: 180 }, inflate)).bytes);
    expect(pages.map((p) => p.rotation)).toEqual([0, 270, 0]);
    pages = await inspect((await rotatePdf(threePages(), { angle: -90 }, inflate)).bytes);
    expect(pages.map((p) => p.rotation)).toEqual([90, 0, 90]);
  });

  it("turns only the chosen pages and keeps the others as they were", async () => {
    const r = await rotatePdf(threePages(), { angle: 270, ranges: "2" }, inflate);
    expect(r.rotatedCount).toBe(1);
    expect((await inspect(r.bytes)).map((p) => p.rotation)).toEqual([180, 0, 180]);
  });

  it("turns each page by its own angle", async () => {
    const r = await rotatePdf(threePages(), { turns: [90, 0, 180] }, inflate);
    expect(r.rotatedCount).toBe(2);
    expect((await inspect(r.bytes)).map((p) => p.rotation)).toEqual([270, 90, 0]);
  });

  it("turns pages picked by kind", async () => {
    const r = await rotatePdf(reportPdf(), { angle: 270, pages: "landscape" }, inflate);
    expect(r.rotatedCount).toBe(2);
    expect((await inspect(r.bytes)).map((p) => p.rotation)).toEqual([0, 0, 270, 0]);
  });

  it("refuses to write a file in which no page changes", async () => {
    expect((await rotatePdf(threePages(), { turns: [0, 360, -720] }, inflate)).error).toBe(
      "nothing_turned",
    );
    expect((await rotatePdf(threePages(), { turns: [45, 0, 0] }, inflate)).error).toBe("bad_angle");
    for (const angle of [0, 360, Number.NaN]) {
      const r = await rotatePdf(threePages(), { angle }, inflate);
      expect(r.error).toBe("bad_angle");
      expect(r.bytes).toHaveLength(0);
    }
  });

  it("returns codes for a bad selection or file", async () => {
    expect(await rotatePdf(threePages(), { angle: 90, ranges: "x" }, inflate)).toMatchObject({
      ok: false,
      error: "bad_range",
      errorToken: "x",
      pageCount: 3,
    });
    expect((await rotatePdf(threePages(), { angle: 90, ranges: "7-9" }, inflate)).error).toBe(
      "out_of_range",
    );
    expect((await rotatePdf(new Uint8Array(), { angle: 90 }, inflate)).error).toBe("empty");
    expect((await rotatePdf(latin1("%PDF-1.4\n"), { angle: 90 }, inflate)).error).toBe("damaged");
  });

  it("keeps bookmarks, links, named destinations, the form, page labels and the title", async () => {
    const before = await documentOf(reportPdf());
    expect(before.outline).toEqual(["Summary p1", "Data p3", "  Tables p4"]);
    expect(before.links[0]).toEqual(["→3", "tables"]);
    const r = await rotatePdf(reportPdf(), { angle: 90 }, inflate);
    expect(r.ok).toBe(true);
    const after = await documentOf(r.bytes);
    expect(after).toEqual(before);
    expect(after).toMatchObject({
      title: "Annual report",
      fields: ["signer"],
      names: ["tables→4"],
      hasLabels: true,
    });
  });

  it("rotates a file with an owner password and writes it without the restriction", async () => {
    const r = await rotatePdf(fromBase64(OWNER_ONLY), { angle: 180 }, inflate);
    expect(r.ok).toBe(true);
    expect(Buffer.from(r.bytes).toString("latin1")).not.toContain("/Encrypt");
    const doc = await documentOf(r.bytes);
    expect(doc.title).toBe("Payslip");
    expect(doc.outline).toHaveLength(1);
    expect((await inspect(r.bytes))[0].rotation).toBe(180);
  });

  it("writes the same file from an opened document as in one call", async () => {
    const opened = await openPdfForRotate(threePages(), inflate);
    if (!opened.ok) throw new Error(opened.error);
    const a = rotateOpened(opened.value, [90, 90, 90]);
    const b = await rotatePdf(threePages(), { angle: 90 }, inflate);
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
  });
});

describe("rotatedName", () => {
  it("names the output after the source", () => {
    expect(rotatedName("scan.PDF")).toBe("scan-rotated.pdf");
    expect(rotatedName("Договор 12.pdf")).toBe("Договор 12-rotated.pdf");
    expect(rotatedName("a/b:c.pdf")).toBe("a_b_c-rotated.pdf");
    expect(rotatedName("")).toBe("document-rotated.pdf");
  });
});
