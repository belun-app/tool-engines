/**
 * JPEG 2000 pictures (JPXDecode): the decoder against the pictures it was given (lossless
 * synthetic ones in every progression order, with tiles, precincts, 16-bit samples and an alpha
 * component) and against OpenJPEG's decodes of real streams; what it refuses; the filter chain;
 * pictures drawn by the PDF → JPG reader with their soft masks and colour spaces, and written
 * into the Word file.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateRawSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodeFilters, filtersLeft } from "./_pdf-filters.js";
import {
  type JpxFixture,
  grey16,
  greyOddOrigin,
  greyPcrlPrecincts,
  greyRlcpPrecincts,
  greyRpclPrecincts,
  jpxPattern,
  resetProb,
  rgbCprlPrecincts,
  rgbLossy,
  rgbLrcpTiles,
  rgba,
  usgsCmyk,
  usgsCmykMask,
  usgsCmykTiles,
} from "./_pdf-jpx.fixture.js";
import { decodeJpx } from "./_pdf-jpx.js";
import { ImageMemo, type RenderedPage, openPdf, renderPage } from "./pdf-to-jpg.js";
import { convertPdf } from "./pdf-to-word.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const bytesOf = (f: JpxFixture) => Uint8Array.from(Buffer.from(f.jpx.replace(/\s/g, ""), "base64"));
const openjpegOf = (f: JpxFixture) =>
  new Uint8Array(inflateSync(Buffer.from((f.openjpeg ?? "").replace(/\s/g, ""), "base64")));
const sha256 = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");

/** The samples a synthetic picture was made from. */
function pattern(f: JpxFixture): Uint8Array {
  const out = new Uint8Array(f.width * f.height * f.components);
  let at = 0;
  for (let y = 0; y < f.height; y++)
    for (let x = 0; x < f.width; x++)
      for (let c = 0; c < f.components; c++) out[at++] = jpxPattern(x, y, c);
  return out;
}

/** The largest difference between two runs of samples of one length. */
function maxDifference(a: Uint8Array, b: Uint8Array): number {
  expect(a.length).toBe(b.length);
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
  return max;
}

/** The offset of the `nth` marker `code` (0xFF51 …) in a codestream, the first by default. */
function markerAt(data: Uint8Array, code: number, nth = 1): number {
  let seen = 0;
  for (let i = 0; i + 1 < data.length; i++)
    if (data[i] === 0xff && data[i + 1] === (code & 0xff) && ++seen === nth) return i;
  throw new Error(`no marker ${code.toString(16)}`);
}

const setU16 = (d: Uint8Array, at: number, v: number) => d.set([v >>> 8, v & 0xff], at);
const setU32 = (d: Uint8Array, at: number, v: number) =>
  d.set([v >>> 24, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff], at);
const getU32 = (d: Uint8Array, at: number) =>
  ((d[at] << 24) | (d[at + 1] << 16) | (d[at + 2] << 8) | d[at + 3]) >>> 0;
/** `bytes` with `extra` put in at `at`. */
const inserted = (bytes: Uint8Array, at: number, extra: number[]) =>
  Uint8Array.from([...bytes.subarray(0, at), ...extra, ...bytes.subarray(at)]);

/**
 * The bytes of a packet header from its bits (B.10.1): after a byte 0xFF the next one holds
 * seven bits, its first one 0.
 */
function headerBytes(bits: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < bits.length; ) {
    const width = out.at(-1) === 0xff ? 7 : 8;
    out.push(Number.parseInt(bits.slice(i, i + width).padEnd(width, "0"), 2));
    i += width;
  }
  return out;
}

/** The RGB samples of `rgbLrcpTiles` in the first of its tiles (12 by 8 at the picture's origin). */
const firstTile = (data: Uint8Array, width: number) => {
  const out: number[] = [];
  for (let y = 0; y < 8; y++) out.push(...data.subarray(y * width * 3, (y * width + 12) * 3));
  return out;
};

type StripTypes = (code: string, options: { mode: "transform" }) => string;

/**
 * JavaScript of a TypeScript source: by the TypeScript compiler where the package has it, else
 * by Node's own transform (Node 22.13 to 25); null when neither is there.
 */
function javaScriptOf(path: string): string | null {
  const source = readFileSync(path, "utf8");
  let ts:
    | {
        transpileModule(s: string, o: object): { outputText: string };
        ModuleKind: { ESNext: number };
        ScriptTarget: { ES2022: number };
      }
    | undefined;
  try {
    ts = nodeModule.createRequire(import.meta.url)("typescript");
  } catch {
    ts = undefined;
  }
  if (ts) {
    const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 };
    return ts.transpileModule(source, { compilerOptions }).outputText;
  }
  const strip = (nodeModule as { stripTypeScriptTypes?: StripTypes }).stripTypeScriptTypes;
  if (!strip) return null;
  try {
    return strip(source, { mode: "transform" });
  } catch {
    // Node 26 strips types only and refuses the transform.
    return null;
  }
}

/**
 * The decoder and its fixtures as the child loads them. Both files import nothing, so their
 * JavaScript is written to a temporary folder and the child needs no flags; where no transform
 * is at hand, the child loads the TypeScript itself (childTsFlags).
 */
function childModules(): { jpx: string; fixtures: string; flags: string[]; dir?: string } {
  const jpx = fileURLToPath(new URL("./_pdf-jpx.ts", import.meta.url));
  const fixtures = fileURLToPath(new URL("./_pdf-jpx.fixture.ts", import.meta.url));
  const jpxJs = javaScriptOf(jpx);
  const fixturesJs = javaScriptOf(fixtures);
  if (jpxJs === null || fixturesJs === null) {
    return {
      jpx: pathToFileURL(jpx).href,
      fixtures: pathToFileURL(fixtures).href,
      flags: childTsFlags(),
    };
  }
  const dir = mkdtempSync(joinPath(tmpdir(), "jpx-cuts-"));
  writeFileSync(joinPath(dir, "jpx.mjs"), jpxJs);
  writeFileSync(joinPath(dir, "fixtures.mjs"), fixturesJs);
  return {
    jpx: pathToFileURL(joinPath(dir, "jpx.mjs")).href,
    fixtures: pathToFileURL(joinPath(dir, "fixtures.mjs")).href,
    flags: [],
    dir,
  };
}

/**
 * Node flags for a child that loads the TypeScript sources of the monorepo. Up to Node 25,
 * --experimental-transform-types; Node 26 only strips types and refuses that flag, so there tsx
 * from the workspace store is loaded instead.
 */
function childTsFlags(): string[] {
  if (Number(process.versions.node.split(".")[0]) < 26) return ["--experimental-transform-types"];
  const store = fileURLToPath(new URL("../../../../node_modules/.pnpm/", import.meta.url));
  const dir = existsSync(store)
    ? readdirSync(store)
        .filter((d) => d.startsWith("tsx@"))
        .sort()
        .at(-1)
    : undefined;
  if (!dir) throw new Error(`Node ${process.versions.node} needs tsx in ${store}`);
  return [
    "--import",
    pathToFileURL(joinPath(store, dir, "node_modules/tsx/dist/esm/index.mjs")).href,
  ];
}

/**
 * Decodes every cut of each named fixture (its first n bytes, for every n) in a child process,
 * so that a decoding that never returns fails the test at `timeout` instead of stopping it.
 */
function decodeEveryCut(names: string[], timeout: number) {
  const modules = childModules();
  const script = `
    const { decodeJpx } = await import(${JSON.stringify(modules.jpx)});
    const fixtures = await import(${JSON.stringify(modules.fixtures)});
    const out = {};
    for (const name of ${JSON.stringify(names)}) {
      const f = fixtures[name];
      const bytes = Uint8Array.from(Buffer.from(f.jpx.replace(/\\s/g, ""), "base64"));
      const r = { cuts: 0, partial: 0, refused: 0, wrong: [] };
      for (let n = 2; n < bytes.length; n++, r.cuts++) {
        try {
          const p = decodeJpx(bytes.slice(0, n));
          if (p.partial) r.partial++;
          if (p.width !== f.width || p.height !== f.height || p.components !== f.components || !p.partial)
            r.wrong.push(n);
        } catch {
          r.refused++;
        }
      }
      out[name] = r;
    }
    process.stdout.write(JSON.stringify(out));
  `;
  return new Promise<{ code: number | null; out: string }>((done) => {
    const child = execFile(
      process.execPath,
      [...modules.flags, "--no-warnings", "--input-type=module", "-e", script],
      { timeout },
      (_error, stdout, stderr) => {
        if (modules.dir) rmSync(modules.dir, { recursive: true, force: true });
        done({ code: child.exitCode, out: stdout || stderr });
      },
    );
  });
}

describe("decodeJpx", () => {
  it("decodes lossless pictures to the samples they were made from, in every progression order", () => {
    for (const [name, f] of Object.entries({
      rgbLrcpTiles,
      greyRlcpPrecincts,
      greyRpclPrecincts,
      greyPcrlPrecincts,
      rgbCprlPrecincts,
      grey16,
      rgba,
    })) {
      const picture = decodeJpx(bytesOf(f));
      expect([picture.width, picture.height, picture.components], name).toEqual([
        f.width,
        f.height,
        f.components,
      ]);
      expect(maxDifference(picture.data, pattern(f)), name).toBe(0);
      expect(picture.partial, name).toBe(false);
    }
  });

  it("decodes real streams as OpenJPEG does: exactly when lossless, within 1 when not", () => {
    for (const [name, f] of Object.entries({ resetProb, usgsCmykMask, usgsCmykTiles })) {
      const picture = decodeJpx(bytesOf(f));
      expect([picture.width, picture.height, picture.components], name).toEqual([
        f.width,
        f.height,
        f.components,
      ]);
      expect(sha256(picture.data), name).toBe(f.sha256);
    }
    for (const [name, f] of Object.entries({ rgbLossy, usgsCmyk })) {
      const picture = decodeJpx(bytesOf(f));
      expect(maxDifference(picture.data, openjpegOf(f)), name).toBeLessThanOrEqual(1);
    }
  });

  it("reports the colour space a JP2 file names, none for a bare codestream", () => {
    expect(decodeJpx(bytesOf(rgba)).colorSpace).toBe("rgb");
    expect(decodeJpx(bytesOf(greyPcrlPrecincts)).colorSpace).toBe("gray");
    expect(decodeJpx(bytesOf(usgsCmyk)).colorSpace).toBe("cmyk");
    expect(decodeJpx(bytesOf(rgbLrcpTiles)).colorSpace).toBeNull();
  });

  it("refuses odd tile origins, unsupported coding styles and oversized pictures", () => {
    expect(() => decodeJpx(bytesOf(greyOddOrigin))).toThrow(/odd tile-component origin/);

    // The code-block style byte of COD with selective arithmetic coding bypass set.
    const bypass = bytesOf(rgbLrcpTiles);
    bypass[markerAt(bypass, 0xff52) + 12] |= 1;
    expect(() => decodeJpx(bypass)).toThrow(/Unsupported COD options/);

    // Xsiz of SIZ raised to 2^31: a picture of 2^31 by 38 pixels is never allocated.
    const huge = bytesOf(rgbLrcpTiles);
    huge.set([0x80, 0, 0, 0], markerAt(huge, 0xff51) + 6);
    expect(() => decodeJpx(huge)).toThrow(/bad picture size/);

    expect(() => decodeJpx(new Uint8Array(0))).toThrow();
    expect(() => decodeJpx(latin1("not a picture at all"))).toThrow();
  });

  it("decodes damaged tile data as far as it goes, and refuses a stream with none", () => {
    const whole = bytesOf(usgsCmykTiles);
    const cut = whole.slice(0, Math.floor(whole.length * 0.7));
    const picture = decodeJpx(cut);
    expect([picture.width, picture.height, picture.components]).toEqual([405, 52, 4]);
    expect(picture.partial).toBe(true);
    expect(decodeJpx(whole).partial).toBe(false);
    expect(() => decodeJpx(whole.slice(0, markerAt(whole, 0xff93)))).toThrow(/no tile data/);
  });

  it("returns from a stream cut at any byte: a partial picture of its own size, or a refusal", async () => {
    const names = ["grey16", "rgba", "rgbLossy", "usgsCmykMask"];
    const { code, out } = await decodeEveryCut(names, 25_000);
    expect(code, out).toBe(0);
    const result = JSON.parse(out) as Record<
      string,
      { cuts: number; partial: number; wrong: number[] }
    >;
    for (const name of names) {
      expect(result[name].wrong, name).toEqual([]);
      // Most cuts fall in the packets, and decode as far as they go.
      expect(result[name].partial, name).toBeGreaterThan(result[name].cuts / 4);
    }
  }, 30_000);

  it("ends a tile-part that claims more bytes than the codestream holds with the codestream", () => {
    const bytes = bytesOf(grey16);
    setU32(bytes, markerAt(bytes, 0xff90) + 6, 0xffffffff);
    const picture = decodeJpx(bytes);
    expect(maxDifference(picture.data, pattern(grey16))).toBe(0);
    expect(picture.partial).toBe(true);
  });

  it("cuts a code-block's data at the end of its tile-part", () => {
    // The first packet of grey16: one code-block, included, no zero bit-plane, one coding pass,
    // Lblock 20, and a length of 2^20 - 1 bytes, far past the tile-part's 839.
    const bytes = bytesOf(grey16);
    const header = headerBytes(`1110${"1".repeat(17)}0${"1".repeat(20)}`);
    bytes.set(header, markerAt(bytes, 0xff93) + 2);
    const picture = decodeJpx(bytes);
    expect([picture.width, picture.height, picture.components]).toEqual([33, 21, 1]);
    expect(picture.partial).toBe(true);
  });

  it("goes on after a tile's last packet to the next tile-part", () => {
    // Bytes after the last packet of the first tile: they end that tile-part, not the picture.
    const bytes = bytesOf(rgbLrcpTiles);
    const sot = markerAt(bytes, 0xff90);
    const padded = inserted(bytes, markerAt(bytes, 0xff90, 2), [0, 0, 0, 0, 0, 0]);
    setU32(padded, sot + 6, getU32(bytes, sot + 6) + 6);
    const picture = decodeJpx(padded);
    expect(maxDifference(picture.data, pattern(rgbLrcpTiles))).toBe(0);
    expect(picture.partial).toBe(false);
  });

  it("stops at a marker it does not know in a tile's header: the tiles before it, and partial", () => {
    // A region-of-interest marker (RGN) in the header of the second tile-part.
    const bytes = bytesOf(rgbLrcpTiles);
    const second = markerAt(bytes, 0xff90, 2);
    const marked = inserted(bytes, second + 12, [0xff, 0x5e, 0, 5, 0, 0, 0]);
    setU32(marked, second + 6, getU32(bytes, second + 6) + 7);
    const picture = decodeJpx(marked);
    expect(picture.partial).toBe(true);
    expect(firstTile(picture.data, 40)).toEqual(firstTile(pattern(rgbLrcpTiles), 40));
  });

  it("refuses what the standard does not allow in SIZ and COD, and sizes past its bounds", () => {
    const siz = (edit: (d: Uint8Array, at: number) => void, f: JpxFixture = rgbLrcpTiles) => {
      const d = bytesOf(f);
      edit(d, markerAt(d, 0xff51));
      return () => decodeJpx(d);
    };
    const cod = (edit: (d: Uint8Array, at: number) => void, f: JpxFixture = rgbLrcpTiles) => {
      const d = bytesOf(f);
      edit(d, markerAt(d, 0xff52));
      return () => decodeJpx(d);
    };
    // SIZ: Lsiz, Xsiz +6, Ysiz +10, XOsiz +14, XTsiz +22, YTsiz +26, Csiz +38, Ssiz +40.
    expect(siz((d, at) => setU16(d, at + 2, 50))).toThrow(/bad SIZ length/);
    expect(
      siz((d, at) => {
        d[at + 40] = 40;
      }),
    ).toThrow(/bad sample precision/);
    // Tiles of 2 from 0 never reach the picture's origin at x = 4.
    expect(siz((d, at) => setU32(d, at + 22, 2))).toThrow(/bad tile grid/);
    // 5000 × 5000 pixels of three components.
    expect(
      siz((d, at) => {
        setU32(d, at + 6, 5004);
        setU32(d, at + 10, 5008);
      }),
    ).toThrow(/too many samples/);
    // 196 × 197 tiles of 24 × 24, three components each.
    expect(
      siz((d, at) => {
        setU32(d, at + 6, 4704);
        setU32(d, at + 10, 4708);
        setU32(d, at + 22, 24);
        setU32(d, at + 26, 24);
      }),
    ).toThrow(/too many tile-components/);
    // 126 × 126 tiles of 32 × 32 of three components, at three resolution levels each.
    expect(
      siz((d, at) => {
        setU32(d, at + 6, 4004);
        setU32(d, at + 10, 4008);
        setU32(d, at + 22, 32);
        setU32(d, at + 26, 32);
      }),
    ).toThrow(/too many resolution levels/);

    // COD: progression +5, layers +6, levels +9, xcb +10, ycb +11, precinct sizes from +14.
    expect(
      cod((d, at) => {
        d[at + 10] = 9;
      }),
    ).toThrow(/bad code-block size/);
    expect(
      cod((d, at) => {
        d[at + 10] = 6;
        d[at + 11] = 6;
      }),
    ).toThrow(/bad code-block size/);
    expect(
      cod((d, at) => {
        d[at + 9] = 31;
      }),
    ).toThrow(/too many decomposition levels/);
    expect(cod((d, at) => setU16(d, at + 6, 0))).toThrow(/bad layer count/);
    expect(
      cod((d, at) => {
        d[at + 5] = 5;
      }),
    ).toThrow(/unknown progression order/);
    // A precinct of one sample at the second resolution level.
    expect(
      cod((d, at) => {
        d[at + 15] = 0;
      }, greyRlcpPrecincts),
    ).toThrow(/bad precinct sizes/);
  });

  it("refuses a coding style of its own for a component (COC)", () => {
    const bytes = bytesOf(rgbLrcpTiles);
    const at = markerAt(bytes, 0xff52);
    // Ccoc 0, Scoc 0, then the COD's levels, code-block sizes, style and transform.
    const coc = [0xff, 0x53, 0, 9, 0, 0, ...bytes.subarray(at + 9, at + 14)];
    expect(() => decodeJpx(inserted(bytes, at + 14, coc))).toThrow(/COC/);
  });
});

describe("JPXDecode in the filter chain", () => {
  it("decodes JPXDecode as the last filter and reports the picture's own shape", async () => {
    expect(filtersLeft(["JPXDecode"])).toEqual([]);
    expect(filtersLeft(["FlateDecode", "JPXDecode"])).toEqual([]);
    expect(filtersLeft(["JPXDecode", "FlateDecode"])).toEqual(["JPXDecode", "FlateDecode"]);

    const { deflateSync } = await import("node:zlib");
    const packed = new Uint8Array(deflateSync(bytesOf(rgba)));
    const decoded = await decodeFilters(
      packed,
      [
        { name: "FlateDecode", parms: null },
        { name: "JPXDecode", parms: null },
      ],
      inflate,
    );
    expect(decoded?.rest).toEqual([]);
    expect(decoded?.jpx).toEqual({ width: 24, height: 20, components: 4, colorSpace: "rgb" });
    expect(decoded && maxDifference(decoded.data, pattern(rgba))).toBe(0);

    // Broken data is a stream that cannot be decoded, not an empty one.
    const broken = [{ name: "JPXDecode", parms: null }];
    expect(await decodeFilters(Uint8Array.of(1, 2, 3), broken, inflate)).toBeNull();
  });
});

type Body = string | Array<string | Uint8Array>;

const stream = (data: Uint8Array, dict: string): Body => [
  `<< /Length ${data.length} ${dict} >>\nstream\n`,
  data,
  "\nendstream",
];

/** One page (object 3, content 4) plus extra objects. */
function makePdf(content: string, resources: string, extra: Record<number, Body> = {}) {
  const bodies: Record<number, Body> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources ${resources} /Contents 4 0 R >>`,
    4: stream(latin1(content), ""),
    ...extra,
  };
  const parts: Uint8Array[] = [latin1("%PDF-1.4\n")];
  for (const [n, body] of Object.entries(bodies)) {
    parts.push(latin1(`${n} 0 obj\n`));
    for (const piece of typeof body === "string" ? [body] : body)
      parts.push(typeof piece === "string" ? latin1(piece) : piece);
    parts.push(latin1("\nendobj\n"));
  }
  parts.push(latin1("trailer\n<< /Root 1 0 R >>\n%%EOF\n"));
  return join(...parts);
}

/** A JPEG 2000 image XObject; its /Width and /Height on purpose not the picture's own. */
const jpxImage = (f: JpxFixture, dict: string) =>
  stream(
    bytesOf(f),
    `/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /Filter /JPXDecode ${dict}`,
  );

async function render(pdf: Uint8Array): Promise<RenderedPage> {
  const opened = await openPdf(pdf, inflate);
  if (!opened.doc) throw new Error(opened.error);
  const page = await renderPage(opened.doc, 0, inflate, { text: true });
  if (!page) throw new Error("no page");
  return page;
}

/** The RGBA pixels of the pictures a page draws. */
function pictures(page: RenderedPage) {
  return page.ops.flatMap((op) =>
    op.t === "image" && op.image.kind === "rgba"
      ? [{ width: op.image.width, height: op.image.height, data: op.image.data }]
      : [],
  );
}

describe("JPEG 2000 pictures in a PDF", () => {
  it("draws JPEG 2000 pictures at their own size, in the given or their own colour space", async () => {
    const names = ["Im0", "Im1", "Im2", "Im3"];
    const xobjects = names.map((n, i) => `/${n} ${10 + i} 0 R`).join(" ");
    const draws = names.map((n) => `q 100 0 0 100 50 50 cm /${n} Do Q\n`).join("");
    const pdf = makePdf(draws, `<< /XObject << ${xobjects} >> >>`, {
      // RGB and its alpha component with /SMaskInData: the alpha is the picture's.
      10: jpxImage(rgba, "/ColorSpace /DeviceRGB /SMaskInData 1"),
      // No /ColorSpace: the sRGB the file names, the fourth component dropped.
      11: jpxImage(rgba, ""),
      // CMYK with a JPEG 2000 soft mask of another size (70 by 50), sampled at the nearest pixel.
      12: jpxImage(usgsCmyk, "/ColorSpace /DeviceCMYK /SMask 14 0 R"),
      // One component drawn as grey, its /Decode not applied.
      13: jpxImage(greyPcrlPrecincts, "/ColorSpace /DeviceGray /Decode [1 0]"),
      14: jpxImage(greyRlcpPrecincts, "/ColorSpace /DeviceGray"),
    });
    const page = await render(pdf);
    expect(page.skippedImages).toBe(0);
    const [withAlpha, opaque, cmyk, grey] = pictures(page);

    const source = pattern(rgba);
    const pixel = (p: { width: number; data: Uint8Array }, x: number, y: number) => [
      ...p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4),
    ];
    expect([withAlpha.width, withAlpha.height]).toEqual([24, 20]);
    const at = (5 * 24 + 7) * 4;
    expect(pixel(withAlpha, 7, 5)).toEqual([...source.subarray(at, at + 4)]);
    expect(pixel(opaque, 7, 5)).toEqual([...source.subarray(at, at + 3), 255]);

    expect([cmyk.width, cmyk.height]).toEqual([162, 35]);
    for (const [x, y] of [
      [0, 0],
      [17, 3],
      [100, 20],
      [161, 34],
    ])
      expect(cmyk.data[(y * 162 + x) * 4 + 3]).toBe(
        jpxPattern(Math.floor((x * 70) / 162), Math.floor((y * 50) / 35), 0),
      );

    expect([grey.width, grey.height]).toEqual([70, 50]);
    expect(pixel(grey, 9, 4)).toEqual([
      jpxPattern(9, 4, 0),
      jpxPattern(9, 4, 0),
      jpxPattern(9, 4, 0),
      255,
    ]);
  });

  it("decodes a JPEG 2000 picture once a document, whatever its size, within a budget of its own", async () => {
    const pdf = makePdf(
      "q 100 0 0 100 50 50 cm /Im0 Do Q\n".repeat(3),
      "<< /XObject << /Im0 10 0 R >> >>",
      {
        10: jpxImage(usgsCmykTiles, "/ColorSpace /DeviceCMYK"),
      },
    );
    const opened = await openPdf(pdf, inflate);
    if (!opened.doc) throw new Error(opened.error);
    const memo = new ImageMemo();
    await renderPage(opened.doc, 0, inflate, { text: true, imageMemo: memo });
    const stream = opened.doc.objects.get(10);
    if (stream?.k !== "stream") throw new Error("no stream");
    const kept = memo.get(stream);
    // 405 × 52 × 4 samples: more than a decoded picture of another kind may keep.
    expect(kept?.data.byteLength).toBe(405 * 52 * 4);
    expect(kept && kept.data.byteLength > ImageMemo.ITEM_BYTES).toBe(true);
    // Drawn again, the picture is the one kept.
    const again = await renderPage(opened.doc, 0, inflate, { text: true, imageMemo: memo });
    expect(again?.skippedImages).toBe(0);
    expect(memo.get(stream)).toBe(kept);

    const budget = new ImageMemo();
    const jpx = { width: 1, height: 1, components: 1, colorSpace: null };
    const big = { raw: new Uint8Array(4) };
    const over = { raw: new Uint8Array(4) };
    budget.set(big, { data: new Uint8Array(ImageMemo.JPX_BUDGET_BYTES - 8), jpeg: false, jpx });
    budget.set(over, { data: new Uint8Array(16), jpeg: false, jpx });
    expect(budget.get(big)?.data.byteLength).toBe(ImageMemo.JPX_BUDGET_BYTES - 8);
    expect(budget.get(over)).toBeUndefined();
    // Pictures of other kinds keep their own budget.
    const small = { raw: new Uint8Array(4) };
    budget.set(small, { data: new Uint8Array(16), jpeg: false });
    expect(budget.get(small)?.data.byteLength).toBe(16);
  });

  it("writes a JPEG 2000 picture into the Word file", async () => {
    const text = "BT /F1 11 Tf 1 0 0 1 72 760 Tm (Figure 1. A map.) Tj ET\n";
    const pdf = makePdf(
      `${text}q 324 0 0 70 72 600 cm /Im0 Do Q\n`,
      "<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> /XObject << /Im0 10 0 R >> >>",
      { 10: jpxImage(usgsCmykTiles, "/ColorSpace /DeviceCMYK") },
    );
    const result = await convertPdf(pdf, inflate);
    expect(result.ok).toBe(true);
    expect(result.stats.skippedImages).toBe(0);
    const pngs = [...unzip(result.docx)].filter(([name]) => /^word\/media\/.*\.png$/.test(name));
    expect(pngs).toHaveLength(1);
    const png = pngs[0][1];
    const view = new DataView(png.buffer, png.byteOffset);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([405, 52]);
    expect(result.stats.partialImages).toBe(0);
  });

  it("counts a JPEG 2000 picture cut short as partial, and writes what it holds", async () => {
    const whole = bytesOf(usgsCmykTiles);
    const cut = {
      ...usgsCmykTiles,
      jpx: Buffer.from(whole.slice(0, Math.floor(whole.length * 0.7))).toString("base64"),
    };
    const pdf = makePdf("q 324 0 0 70 72 600 cm /Im0 Do Q\n", "<< /XObject << /Im0 10 0 R >> >>", {
      10: jpxImage(cut, "/ColorSpace /DeviceCMYK"),
    });
    const result = await convertPdf(pdf, inflate);
    expect(result.stats).toMatchObject({ images: 1, skippedImages: 0, partialImages: 1 });
  });
});

function unzip(zip: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const v = new DataView(zip.buffer, zip.byteOffset);
  let at = 0;
  while (v.getUint32(at, true) === 0x04034b50) {
    const method = v.getUint16(at + 8, true);
    const size = v.getUint32(at + 18, true);
    const nameLen = v.getUint16(at + 26, true);
    const start = at + 30 + nameLen;
    const name = new TextDecoder().decode(zip.subarray(at + 30, start));
    const body = zip.slice(start, start + size);
    files.set(name, method === 8 ? new Uint8Array(inflateRawSync(body)) : body);
    at = start + size;
  }
  return files;
}
