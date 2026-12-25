import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  type PVal,
  decodeStream,
  dictOf,
  findEncryption,
  intOf,
  nameOf,
  parseDocument,
} from "./_pdf-lib.js";
import {
  A4_LONG_IN,
  type CompressDeps,
  type ImageRecoder,
  type ImageSource,
  LETTER_LONG_IN,
  LEVELS,
  TARGET_LADDER,
  compressPdf,
  dpiAt,
  jpegComponents,
  jpegOrientation,
  jpegUpright,
  readCompressInfo,
} from "./compress-pdf.js";
import { extractPdfText } from "./pdf-to-word.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const deflate = async (d: Uint8Array) => new Uint8Array(deflateSync(d));
const enc = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));
const fromBase64 = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));

/* ------------------------------------------------------------------ fixtures */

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

/**
 * Minimal JPEG-shaped bytes: SOI, an APP0 segment, then an SOF0 frame header whose component
 * count is `nf`, padded to `size` bytes. The engine only reads the SOF header; the pixels are
 * never decoded here (the recoder is a stub).
 */
function fakeJpeg(nf: number, size = 4000, marker = 0xc0): Uint8Array {
  const out = new Uint8Array(size);
  out.set([0xff, 0xd8]);
  out.set([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0], 2);
  out.set([0xff, marker, 0x00, 8 + 3 * nf, 8, 0, 16, 0, 16, nf], 20);
  out.set([0xff, 0xd9], size - 2);
  return out;
}

/**
 * fakeJpeg with an EXIF APP1 segment right after SOI whose IFD0 holds `extra` tags and then
 * Orientation = `orientation`, in Intel ("II") or Motorola ("MM") byte order.
 */
function exifJpeg(orientation: number, little: boolean, size = 4000): Uint8Array {
  const u16 = (n: number) => (little ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n: number) => (little ? [n, 0, 0, 0] : [0, 0, 0, n]);
  // IFD0: ImageWidth (0x0100, LONG) first, so the walk has to look past one entry.
  const entries = [
    ...u16(0x0100),
    ...u16(4),
    ...u32(1),
    ...u32(16),
    ...u16(0x0112),
    ...u16(3),
    ...u32(1),
    ...u16(orientation),
    0,
    0,
  ];
  const tiff = [
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(42),
    ...u32(8),
    ...u16(2),
    ...entries,
    0,
    0,
    0,
    0,
  ];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const app1 = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  const plain = fakeJpeg(3, size - app1.length);
  const out = new Uint8Array(size);
  out.set(plain.subarray(0, 2));
  out.set(app1, 2);
  out.set(plain.subarray(2), 2 + app1.length);
  return out;
}

/** Bytes that do not compress (a linear congruential sequence). */
function noise(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

type Body = string | { dict: string; data: Uint8Array };

function build(objects: Record<number, Body>, trailer = "/Root 1 0 R"): Uint8Array {
  const parts: Uint8Array[] = [enc("%PDF-1.5\n")];
  for (const [n, body] of Object.entries(objects)) {
    if (typeof body === "string") {
      parts.push(enc(`${n} 0 obj\n${body}\nendobj\n`));
    } else {
      parts.push(enc(`${n} 0 obj\n<< ${body.dict} /Length ${body.data.length} >>\nstream\n`));
      parts.push(body.data, enc("\nendstream\nendobj\n"));
    }
  }
  parts.push(enc(`trailer\n<< ${trailer} >>\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(parts));
}

const IMG = "/Type /XObject /Subtype /Image /BitsPerComponent 8";
const JPEG_RGB = `${IMG} /Width 16 /Height 16 /ColorSpace /DeviceRGB /Filter /DCTDecode`;

/** One page drawing every image; images are objects 10, 11, 12… */
function withImages(
  images: Array<{ dict: string; data: Uint8Array }>,
  extra: Record<number, Body> = {},
): Uint8Array {
  const names = images.map((_, i) => `/Im${i} ${10 + i} 0 R`).join(" ");
  const draw = images.map((_, i) => `q 10 0 0 10 0 0 cm /Im${i} Do Q`).join(" ");
  const objects: Record<number, Body> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << ${names} >> >> /Contents 4 0 R >>`,
    4: { dict: "", data: enc(draw) },
    ...extra,
  };
  images.forEach((img, i) => {
    objects[10 + i] = img;
  });
  return build(objects);
}

/** Half the size on each side, 500 bytes: a downscale that keeps the proportions. */
const smaller: ImageRecoder = async (src) => ({
  data: new Uint8Array(500).fill(7),
  width: Math.ceil(src.width / 2),
  height: Math.ceil(src.height / 2),
});

function deps(recode: ImageRecoder = smaller, more: Partial<CompressDeps> = {}): CompressDeps {
  return { inflate, recode, ...more };
}

const FIXED = { quality: 0.7, maxDimension: 1600 };

async function images(bytes: Uint8Array) {
  const { doc } = await parseDocument(bytes, inflate);
  return [...(doc?.objects.values() ?? [])].filter(
    (v): v is Extract<PVal, { k: "stream" }> =>
      v.k === "stream" && nameOf(v.d, "Subtype") === "Image",
  );
}

/* ------------------------------------------------------------------ reading */

describe("readCompressInfo", () => {
  it("counts JPEG and lossless pictures and says which ones it leaves alone", async () => {
    const flate = (dict: string, length = 12288) => ({
      dict: `${dict} /Filter /FlateDecode`,
      data: new Uint8Array(deflateSync(noise(length))),
    });
    const pdf = withImages([
      { dict: JPEG_RGB, data: fakeJpeg(3) },
      {
        dict: `${IMG} /Width 16 /Height 16 /ColorSpace /DeviceGray /Filter /DCT`,
        data: fakeJpeg(1, 4000, 0xc2),
      },
      { dict: JPEG_RGB, data: fakeJpeg(3, 1000) }, // thumbnail: ignored
      {
        dict: `${IMG} /Width 16 /Height 16 /ColorSpace /DeviceCMYK /Filter /DCTDecode`,
        data: fakeJpeg(4),
      },
      flate(`${IMG} /Width 64 /Height 48 /ColorSpace /DeviceCMYK`), // cmyk
      flate(`${IMG} /Width 64 /Height 64 /ColorSpace /DeviceRGB`), // lossless RGB: counted
      flate(`${IMG} /Width 64 /Height 64 /ColorSpace /DeviceRGB /Decode [1 0 1 0 1 0]`), // other
      {
        dict: `${IMG} /Width 16 /Height 16 /ColorSpace [/Separation /Gold /DeviceCMYK 30 0 R] /Filter /DCTDecode`,
        data: fakeJpeg(1),
      }, // spot colour: other
      flate(
        "/Type /XObject /Subtype /Image /BitsPerComponent 16 /Width 64 /Height 32 /ColorSpace /DeviceRGB",
      ),
      flate("/Type /XObject /Subtype /Image /ImageMask true /Width 512 /Height 192"), // a mask: ignored
      {
        dict: `${IMG} /Width 16 /Height 16 /ColorSpace /DeviceRGB /Filter /JPXDecode`,
        data: noise(9000),
      }, // compact
      {
        dict: "/Type /XObject /Subtype /Image /BitsPerComponent 1 /Width 2480 /Height 3508 /ColorSpace /DeviceGray /Filter /JBIG2Decode",
        data: noise(900),
      }, // compact: a scanned page
      {
        dict: "/Type /XObject /Subtype /Image /BitsPerComponent 1 /Width 1728 /Height 2200 /ColorSpace /DeviceGray /Filter [/CCITTFaxDecode]",
        data: noise(700),
      }, // compact: a fax
      {
        dict: "/Type /XObject /Subtype /Image /BitsPerComponent 1 /Width 2480 /Height 3508 /ColorSpace /DeviceGray /Filter /FlateDecode",
        data: new Uint8Array(deflateSync(noise(9000))),
      }, // 1-bit lossless scan: other
    ]);
    const info = await readCompressInfo(pdf, inflate);
    expect(info).toMatchObject({ ok: true, pageCount: 1, imageCount: 3 });
    expect(info.skipped).toEqual({ cmyk: 2, other: 4, compact: 3 });
  });

  it("re-encodes a picture with a soft mask, never the mask itself", async () => {
    const pdf = withImages([
      { dict: `${JPEG_RGB} /SMask 11 0 R`, data: fakeJpeg(3) },
      {
        dict: `${IMG} /Width 16 /Height 16 /ColorSpace /DeviceGray /Filter /DCTDecode`,
        data: fakeJpeg(1),
      },
    ]);
    expect((await readCompressInfo(pdf, inflate)).imageCount).toBe(1);
    const r = await compressPdf(pdf, FIXED, deps());
    const out = await images(r.bytes);
    const base = out.find((s) => s.d.v.has("SMask"));
    expect(base?.raw).toHaveLength(500);
    const mask = dictOf(base?.d.v.get("SMask"));
    expect(mask).toBeNull(); // still a reference
    expect(
      out.some((s) => s.raw.length === 4000 && nameOf(s.d, "ColorSpace") === "DeviceGray"),
    ).toBe(true);
  });

  it("names every failure with a code the page translates", async () => {
    const code = async (data: Uint8Array) => (await readCompressInfo(data, inflate)).error;
    expect(await code(new Uint8Array())).toBe("empty");
    expect(await code(enc("hello, not a PDF"))).toBe("not_pdf");
    expect(await code(fromBase64(USER_PW))).toBe("password");
    expect(await code(build({ 1: "<< /Type /Catalog /Pages 2 0 R >>" }))).toBe("no_pages");
    expect(
      await code(build({ 1: "<<>>", 2: "<<>>" }, "/Root 1 0 R /Encrypt << /Filter /Weird /V 9 >>")),
    ).toBe("encryption");
  });

  it("calls a file whose page content is missing damaged instead of making blank pages", async () => {
    // What is left of a PDF cut in half: the page tree survived, the content streams did not.
    const cut = build({
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
      3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 20 0 R >>",
      5: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents [21 0 R] >>",
    });
    expect((await readCompressInfo(cut, inflate)).error).toBe("damaged");
    const r = await compressPdf(cut, FIXED, deps());
    expect(r).toMatchObject({ ok: false, error: "damaged" });
    expect(r.bytes).toHaveLength(0);
  });

  it("opens a copy-protected file and says so; spots a digital signature", async () => {
    const info = await readCompressInfo(fromBase64(OWNER_ONLY), inflate);
    expect(info).toMatchObject({ ok: true, pageCount: 1, restricted: true, signed: false });
    const signed = withImages([], {
      1: "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [7 0 R] /SigFlags 3 >> >>",
      7: "<< /FT /Sig /T (Sig1) /V 8 0 R >>",
      8: "<< /Type /Sig /ByteRange [0 10 20 10] /Contents <00> >>",
    });
    expect((await readCompressInfo(signed, inflate)).signed).toBe(true);
  });
});

/* ------------------------------------------------------------------ pictures */

describe("compressPdf: pictures", () => {
  it("swaps in a smaller JPEG and rewrites the image dictionary", async () => {
    const pdf = withImages(
      [
        {
          dict: `${IMG} /Width 16 /Height 16 /ColorSpace [/ICCBased 20 0 R] /Filter /DCTDecode /DecodeParms << /ColorTransform 0 >>`,
          data: fakeJpeg(3),
        },
      ],
      { 20: { dict: "/N 3", data: noise(300) } },
    );
    const recode = vi.fn<ImageRecoder>(smaller);
    const r = await compressPdf(pdf, { quality: 0.5, maxDimension: 0 }, deps(recode));
    expect(r).toMatchObject({ ok: true, imagesRecompressed: 1, imagesTotal: 1 });
    expect(r.settings).toEqual({ quality: 0.5, maxDimension: 0 });
    expect(recode.mock.calls[0][0]).toMatchObject({ kind: "jpeg", width: 16, height: 16 });
    expect(r.compressedSize).toBe(r.bytes.length);
    expect(r.savedBytes).toBe(pdf.length - r.bytes.length);

    const [image] = await images(r.bytes);
    expect(image.raw).toHaveLength(500);
    expect(intOf(image.d, "Width")).toBe(8);
    expect(intOf(image.d, "Height")).toBe(8);
    expect(nameOf(image.d, "ColorSpace")).toBe("DeviceRGB");
    expect(nameOf(image.d, "Filter")).toBe("DCTDecode");
    expect(image.d.v.has("DecodeParms")).toBe(false);
  });

  it("re-encodes lossless screenshots: Flate RGB with a PNG predictor reaches the recoder as pixels", async () => {
    const w = 64;
    const h = 64;
    const pixels = noise(w * h * 3, 7);
    // PNG rows: a filter byte (0 = None) before each row of 64 RGB pixels.
    const rows = new Uint8Array(h * (1 + w * 3));
    for (let y = 0; y < h; y++)
      rows.set(pixels.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
    const pdf = withImages([
      {
        dict: `${IMG} /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /Columns ${w} >>`,
        data: new Uint8Array(deflateSync(rows)),
      },
    ]);
    const seen: ImageSource[] = [];
    const r = await compressPdf(
      pdf,
      FIXED,
      deps(async (src, o) => {
        seen.push(src);
        return smaller(src, o);
      }),
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ kind: "pixels", width: w, height: h, channels: 3 });
    expect(seen[0].kind === "pixels" && Buffer.from(seen[0].data).equals(Buffer.from(pixels))).toBe(
      true,
    );
    expect(r.imagesRecompressed).toBe(1);
    const [image] = await images(r.bytes);
    expect(nameOf(image.d, "Filter")).toBe("DCTDecode");
    expect(image.d.v.has("DecodeParms")).toBe(false);
  });

  it("expands 1-bit and 8-bit palettes into the base colours", async () => {
    // 256×256 at 1 bit = 8,192 bytes, stored without a filter.
    const oneBit = new Uint8Array(8192).fill(0b10000000); // pixel 0 of every byte is index 1
    const eightBit = new Uint8Array(96 * 96).map((_, i) => (i % 3 === 0 ? 2 : 0));
    const pdf = withImages(
      [
        {
          dict: "/Type /XObject /Subtype /Image /Width 256 /Height 256 /BitsPerComponent 1 /ColorSpace [/Indexed /DeviceRGB 1 <ff000000ff00>]",
          data: oneBit,
        },
        {
          dict: "/Type /XObject /Subtype /Image /Width 96 /Height 96 /BitsPerComponent 8 /ColorSpace [/Indexed /DeviceGray 1 21 0 R]",
          data: eightBit,
        },
      ],
      { 21: { dict: "", data: Uint8Array.of(10, 200) } },
    ); // index 2 is past /hival 1: clamps to 1
    const seen: ImageSource[] = [];
    await compressPdf(
      pdf,
      FIXED,
      deps(async (src, o) => {
        seen.push(src);
        return smaller(src, o);
      }),
    );
    const [rgb, gray] = seen;
    expect(rgb).toMatchObject({ kind: "pixels", width: 256, height: 256, channels: 3 });
    if (rgb.kind !== "pixels" || gray.kind !== "pixels") throw new Error("pixels expected");
    expect([...rgb.data.subarray(0, 9)]).toEqual([0, 255, 0, 255, 0, 0, 255, 0, 0]);
    expect(gray.channels).toBe(1);
    expect([...gray.data.subarray(0, 4)]).toEqual([200, 10, 10, 200]);
  });

  it("hands the recoder a phone JPEG with its EXIF orientation reset, so it is not turned", async () => {
    for (const little of [true, false]) {
      for (const orientation of [6, 8, 3]) {
        const jpeg = exifJpeg(orientation, little);
        expect(jpegOrientation(jpeg)).toBe(orientation);
        const pdf = withImages([
          {
            dict: `${IMG} /Width 32 /Height 24 /ColorSpace /DeviceRGB /Filter /DCTDecode`,
            data: jpeg,
          },
        ]);
        const seen: ImageSource[] = [];
        await compressPdf(
          pdf,
          FIXED,
          deps(async (src, o) => {
            seen.push(src);
            return smaller(src, o);
          }),
        );
        expect(seen).toHaveLength(1);
        const handed = seen[0].kind === "jpeg" ? seen[0].data : new Uint8Array();
        expect(jpegOrientation(handed)).toBe(1);
        // Only the two bytes of the orientation value differ.
        const diff = [...handed].flatMap((b, i) => (b === jpeg[i] ? [] : [i]));
        expect(diff.length).toBeGreaterThan(0);
        expect(diff.length).toBeLessThanOrEqual(2);
        expect(handed).toHaveLength(jpeg.length);
      }
    }
    const plain = fakeJpeg(3);
    expect(jpegOrientation(plain)).toBe(1);
    expect(jpegUpright(plain)).toBe(plain);
    expect(jpegUpright(exifJpeg(1, true))).toEqual(exifJpeg(1, true));
  });

  it("keeps the original picture when the recoder turns it by 90 degrees", async () => {
    const turned: ImageRecoder = async (src) => ({
      data: new Uint8Array(500),
      width: Math.round(src.height / 2),
      height: Math.round(src.width / 2),
    });
    const pdf = withImages([
      {
        dict: `${IMG} /Width 1600 /Height 1200 /ColorSpace /DeviceRGB /Filter /DCTDecode`,
        data: fakeJpeg(3),
      },
    ]);
    const r = await compressPdf(pdf, FIXED, deps(turned));
    expect(r.imagesRecompressed).toBe(0);
    expect(r.bytes).toBe(pdf);
    // A plain downscale with rounding passes: 1600x1200 -> 1001x751 (exact 750.75).
    const scaled: ImageRecoder = async () => ({
      data: new Uint8Array(500),
      width: 1001,
      height: 751,
    });
    expect((await compressPdf(pdf, FIXED, deps(scaled))).imagesRecompressed).toBe(1);
  });

  it("keeps the original picture when the recoder fails, returns null, empty or bigger data", async () => {
    const recoders: ImageRecoder[] = [
      async () => {
        throw new Error("decode failed");
      },
      async () => null,
      async () => ({ data: new Uint8Array(0), width: 1, height: 1 }),
      async () => ({ data: new Uint8Array(5000), width: 1, height: 1 }),
    ];
    for (const recode of recoders) {
      const pdf = withImages([{ dict: JPEG_RGB, data: fakeJpeg(3) }]);
      const r = await compressPdf(pdf, FIXED, deps(recode));
      expect(r.ok).toBe(true);
      expect(r.imagesRecompressed).toBe(0);
      expect(r.bytes).toBe(pdf);
    }
  });

  it("clamps quality to 0.1..1 and the size cap to >= 0", async () => {
    const recode = vi.fn<ImageRecoder>(async () => null);
    const pdf = withImages([{ dict: JPEG_RGB, data: fakeJpeg(3) }]);
    await compressPdf(pdf, { quality: 0, maxDimension: -50 }, deps(recode));
    await compressPdf(pdf, { quality: 7, maxDimension: Number.NaN }, deps(recode));
    await compressPdf(pdf, { quality: 0.6, maxDimension: 1600 }, deps(recode));
    expect(recode.mock.calls.map((c) => c[1])).toEqual([
      { quality: 0.1, maxDimension: 0 },
      { quality: 1, maxDimension: 0 },
      { quality: 0.6, maxDimension: 1600 },
    ]);
  });

  it("re-encodes a shared picture once and reports progress", async () => {
    const recode = vi.fn<ImageRecoder>(smaller);
    const onProgress = vi.fn();
    const pdf = withImages([{ dict: JPEG_RGB, data: fakeJpeg(3) }]);
    const twice = enc(
      Buffer.from(pdf).toString("latin1").replace("/Im0 10 0 R", "/Im0 10 0 R /Im9 10 0 R"),
    );
    const r = await compressPdf(twice, FIXED, deps(recode, { onProgress }));
    expect(recode).toHaveBeenCalledTimes(1);
    expect(r.imagesRecompressed).toBe(1);
    expect(onProgress.mock.calls.map((c) => [c[0].done, c[0].total])).toEqual([
      [0, 1],
      [1, 1],
    ]);
  });
});

/* ------------------------------------------------------------------ structure */

describe("compressPdf: the rest of the document", () => {
  it("keeps bookmarks, links, form fields, page labels, title and the file ID", async () => {
    const pdf = build(
      {
        1: "<< /Type /Catalog /Pages 2 0 R /Outlines 30 0 R /AcroForm << /Fields [40 0 R] >> /PageLabels << /Nums [0 << /S /r >>] >> /Names << /Dests 50 0 R >> >>",
        2: "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 /MediaBox [0 0 200 200] >>",
        3: "<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 10 0 R >> >> /Contents 4 0 R /Annots [41 0 R 40 0 R] >>",
        4: { dict: "", data: enc("q 100 0 0 100 0 0 cm /Im0 Do Q") },
        5: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
        6: { dict: "", data: enc("BT /F1 12 Tf 10 10 Td (two) Tj ET") },
        10: { dict: JPEG_RGB, data: fakeJpeg(3, 20000) },
        30: "<< /Type /Outlines /First 31 0 R /Last 31 0 R /Count 1 >>",
        31: "<< /Title (Chapter 2) /Parent 30 0 R /Dest [5 0 R /Fit] >>",
        40: "<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Ann) /Rect [0 0 50 20] /P 3 0 R >>",
        41: "<< /Type /Annot /Subtype /Link /Rect [0 0 10 10] /Dest [5 0 R /XYZ 0 200 0] >>",
        50: "<< /Names [(ch2) [5 0 R /Fit]] >>",
        60: "<< /Title (Quarterly report) /Author (Ann) >>",
      },
      "/Root 1 0 R /Info 60 0 R /ID [<0102> <0304>]",
    );
    const r = await compressPdf(pdf, FIXED, deps());
    expect(r.imagesRecompressed).toBe(1);
    const { doc } = await parseDocument(r.bytes, inflate);
    if (!doc) throw new Error("output does not parse");
    const resolve = (v: PVal | undefined) => (v?.k === "ref" ? doc.objects.get(v.n) : v);
    const text = Buffer.from(r.bytes).toString("latin1");
    const catalog = dictOf(doc.objects.get(1));
    expect(nameOf(catalog, "Type")).toBe("Catalog");
    const second = doc.pages[1].num;

    const outline = dictOf(resolve(dictOf(resolve(catalog?.v.get("Outlines")))?.v.get("First")));
    const dest = outline?.v.get("Dest");
    expect(dest?.k === "arr" && dest.v[0]).toEqual({ k: "ref", n: second });

    const link = dictOf(
      resolve((resolve(doc.pages[0].dict.v.get("Annots")) as { v: PVal[] }).v[0]),
    );
    const linkDest = link?.v.get("Dest");
    expect(linkDest?.k === "arr" && linkDest.v[0]).toEqual({ k: "ref", n: second });

    const form = dictOf(resolve(catalog?.v.get("AcroForm")));
    const fields = resolve(form?.v.get("Fields"));
    expect(fields?.k === "arr" && fields.v).toHaveLength(1);
    expect(catalog?.v.has("PageLabels")).toBe(true);
    expect(catalog?.v.has("Names")).toBe(true);
    expect(text).toMatch(/\/Info \d+ 0 R \/ID \[<0102> <0304>\]/);
    expect(text).toContain(Buffer.from("Quarterly report").toString("hex"));
  });

  it("returns the original file untouched when there is nothing to gain", async () => {
    const text = withImages([], {
      4: { dict: "/Filter /FlateDecode", data: new Uint8Array(deflateSync(enc("BT (hi) Tj ET"))) },
    });
    const r = await compressPdf(text, FIXED, deps(smaller, { deflate }));
    expect(r.bytes).toBe(text);
    expect(r).toMatchObject({
      unchanged: "nothing",
      savedBytes: 0,
      savedPercent: 0,
      settings: null,
    });

    // A re-encode that saves 100 bytes of a 100 KB file is not worth a lossy copy.
    const big = withImages([{ dict: JPEG_RGB, data: fakeJpeg(3) }], {
      7: { dict: "/Filter /FlateDecode", data: noise(100_000) },
      3: "<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 10 0 R /Pad 7 0 R >> >> /Contents 4 0 R >>",
    });
    const tiny: ImageRecoder = async () => ({ data: new Uint8Array(3900), width: 16, height: 16 });
    const s = await compressPdf(big, FIXED, deps(tiny));
    expect(s.bytes).toBe(big);
    expect(s).toMatchObject({ unchanged: "small_gain", imagesRecompressed: 0, imagesTotal: 1 });
  });

  it("drops objects nothing refers to and Flate-compresses unfiltered streams, XMP aside", async () => {
    const content = "BT /F1 12 Tf 10 10 Td (repeated line) Tj ET\n".repeat(200);
    const xmp = `<?xpacket begin?>${" ".repeat(2000)}<?xpacket end?>`;
    const pdf = build({
      1: "<< /Type /Catalog /Pages 2 0 R /Metadata 9 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>",
      4: { dict: "", data: enc(content) },
      8: { dict: "", data: noise(20_000) }, // an old revision nothing points at
      9: { dict: "/Type /Metadata /Subtype /XML", data: enc(xmp) },
    });
    const r = await compressPdf(pdf, FIXED, deps(smaller, { deflate }));
    expect(r.savedPercent).toBeGreaterThan(80);
    expect(r.settings).toBeNull();
    const { doc } = await parseDocument(r.bytes, inflate);
    if (!doc) throw new Error("output does not parse");
    expect(doc.objects.size).toBe(5);
    const page = doc.objects.get(doc.pages[0].num);
    const stream = doc.objects.get((dictOf(page)?.v.get("Contents") as { n: number }).n);
    if (stream?.k !== "stream") throw new Error("no content stream");
    expect(nameOf(stream.d, "Filter")).toBe("FlateDecode");
    expect(Buffer.from((await decodeStream(stream, inflate)) ?? []).toString("latin1")).toBe(
      content,
    );
    expect(Buffer.from(r.bytes).toString("latin1")).toContain("<?xpacket begin?>");
  });

  it("writes a copy-protected file out without the protection, text and title intact", async () => {
    const data = fromBase64(OWNER_ONLY);
    // A target just under the original forces the rewrite even for a small gain.
    const r = await compressPdf(data, { targetBytes: data.length - 1 }, deps(smaller, { deflate }));
    expect(r).toMatchObject({ ok: true, restricted: true });
    expect(r.unchanged).toBeUndefined();
    const { doc } = await parseDocument(r.bytes, inflate);
    if (!doc) throw new Error("output does not parse");
    expect(findEncryption(r.bytes, doc.objects).encrypt).toBeNull();
    const pages = (await extractPdfText(r.bytes, inflate)).pages;
    expect(pages[0]).toContain("Payslip May");
    expect(Buffer.from(r.bytes).toString("latin1")).toContain(
      Buffer.from("Payslip").toString("hex"),
    );
  });

  it("writes a reference to a missing object as null when nothing was lost", async () => {
    const bad = withImages([], {
      3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 70 0 R >> >> /Contents 4 0 R >>",
      70: { dict: "/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode", data: enc("junk") },
    });
    // Object 70 is an object stream (never copied); without lost objects a dangling ref is null.
    const r = await compressPdf(bad, FIXED, deps(smaller, { deflate }));
    expect(r.ok).toBe(true);
  });
});

/* ------------------------------------------------------------------ target size */

describe("compressPdf: fit under a size", () => {
  /** A recoder whose output size follows quality: 10,000 bytes at quality 1. */
  const byQuality: ImageRecoder = async (_src, o) => ({
    data: new Uint8Array(Math.round(o.quality * 10_000)),
    width: 16,
    height: 16,
  });
  const photo = () => withImages([{ dict: JPEG_RGB, data: fakeJpeg(3, 20_000) }]);

  it("returns the file as it is when it already fits", async () => {
    const pdf = photo();
    const recode = vi.fn<ImageRecoder>(byQuality);
    const r = await compressPdf(pdf, { targetBytes: pdf.length }, deps(recode));
    expect(r.bytes).toBe(pdf);
    expect(r).toMatchObject({
      unchanged: "under_target",
      target: { bytes: pdf.length, met: true },
    });
    expect(recode).not.toHaveBeenCalled();
  });

  it("picks the mildest settings that fit", async () => {
    const pdf = photo();
    const overhead = pdf.length - 20_000;
    // 6,000 bytes of picture fit (quality 0.6), 7,000 do not.
    const r = await compressPdf(pdf, { targetBytes: overhead + 6_500 }, deps(byQuality));
    expect(r.target).toEqual({ bytes: overhead + 6_500, met: true });
    expect(r.settings).toEqual(TARGET_LADDER[4]);
    expect(r.compressedSize).toBeLessThanOrEqual(overhead + 6_500);
  });

  it("gives the strongest result and says the target was missed when nothing fits", async () => {
    const pdf = photo();
    const r = await compressPdf(pdf, { targetBytes: 100 }, deps(byQuality));
    expect(r.target).toEqual({ bytes: 100, met: false });
    expect(r.settings).toEqual(TARGET_LADDER[TARGET_LADDER.length - 1]);
    expect(r.compressedSize).toBeLessThan(pdf.length);
  });

  it("tries the lossless rewrite first and leaves pictures alone when it is enough", async () => {
    const pdf = withImages([{ dict: JPEG_RGB, data: fakeJpeg(3) }], {
      8: { dict: "", data: noise(30_000) }, // unreferenced
    });
    const recode = vi.fn<ImageRecoder>(byQuality);
    const r = await compressPdf(pdf, { targetBytes: pdf.length - 20_000 }, deps(recode));
    expect(recode).not.toHaveBeenCalled();
    expect(r).toMatchObject({ settings: null, imagesRecompressed: 0, target: { met: true } });
  });
});

/* ------------------------------------------------------------------ constants */

describe("settings", () => {
  it("levels and the target ladder get stronger in order", () => {
    const cap = (n: number) => (n === 0 ? Number.POSITIVE_INFINITY : n);
    for (const list of [LEVELS, TARGET_LADDER]) {
      for (let i = 1; i < list.length; i++) {
        expect(list[i].quality).toBeLessThanOrEqual(list[i - 1].quality);
        expect(cap(list[i].maxDimension)).toBeLessThanOrEqual(cap(list[i - 1].maxDimension));
      }
    }
  });

  it("converts a pixel cap into the dpi of a full-page scan", () => {
    expect(dpiAt(1600, A4_LONG_IN)).toBe(137);
    expect(dpiAt(2400, A4_LONG_IN)).toBe(205);
    expect(dpiAt(1600, LETTER_LONG_IN)).toBe(145);
  });

  it("reads the component count of baseline and progressive JPEGs", () => {
    expect(jpegComponents(fakeJpeg(3))).toBe(3);
    expect(jpegComponents(fakeJpeg(4, 4000, 0xc2))).toBe(4);
    expect(jpegComponents(new Uint8Array(10))).toBeNull();
  });
});
