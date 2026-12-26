/**
 * The fonts Word is given for Chinese, Japanese and Korean text: the families of the CJK fonts by
 * the names Word knows them by (`cjkFamily`), and the East Asian face of each run (`w:eastAsia`),
 * never a Latin face for CJK text. Fixtures are small PDFs drawn here; the .docx is unpacked.
 */
import { inflateRawSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { cjkFamily } from "./_pdf-font-decode.js";
import { wordFontName } from "./_pdf-page.js";
import { convertPdf } from "./pdf-to-word.js";

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const SANS = "Helvetica, Arial, sans-serif";
const SERIF = '"Times New Roman", Times, serif';

/** A PDF of one page; fonts /F1 (Helvetica) and those of `fonts`, objects from 100 on. */
function makePdf(content: string, fonts: string, objects: Record<number, string>): Uint8Array {
  const all: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: `<< /Type /Pages /Kids [10 0 R] /Count 1 /Resources << /Font << /F1 3 0 R ${fonts} >> >> >>`,
    3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    10: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 11 0 R >>",
    11: `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...objects,
  };
  let out = "%PDF-1.4\n";
  for (const [n, body] of Object.entries(all)) out += `${n} 0 obj\n${body}\nendobj\n`;
  return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

/** The characters the CJK fonts of the fixtures draw, code 1 on (Identity-H, one em each). */
const CHARS = "中華民國政府年度報告書第一章總則本法依據規定辦理事項如下ABC";
const code = (c: string) => (CHARS.indexOf(c) + 1).toString(16).padStart(4, "0");

/** A composite font named `name` (PDF name syntax) drawing CHARS, as objects `at`, `at + 1`, `at + 2`. */
function cjkFont(at: number, name: string): Record<number, string> {
  const pairs = [...CHARS].map((c, i) => {
    const u = c.charCodeAt(0).toString(16).padStart(4, "0");
    return `<${(i + 1).toString(16).padStart(4, "0")}> <${u}>`;
  });
  const cmap = `begincodespacerange <0000> <FFFF> endcodespacerange ${pairs.length} beginbfchar ${pairs.join(" ")} endbfchar`;
  return {
    [at]: `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /ToUnicode ${at + 1} 0 R /DescendantFonts [${at + 2} 0 R] >>`,
    [at + 1]: `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`,
    [at + 2]:
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /DW 1000 /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> >>`,
  };
}

/** A line of CJK text in font `font` at (x, y), 11 pt. */
const C = (x: number, y: number, s: string, font: string) =>
  `BT /${font} 11 Tf 1 0 0 1 ${x} ${y} Tm <${[...s].map(code).join("")}> Tj ET\n`;
const T = (x: number, y: number, s: string) => `BT /F1 11 Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET\n`;

const LINE_A = "中華民國政府年度報告書第一章總則";
const LINE_B = "本法依據規定辦理事項如下中華民國";

function unzip(zip: Uint8Array): Map<string, string> {
  const files = new Map<string, string>();
  const v = new DataView(zip.buffer, zip.byteOffset);
  let at = 0;
  while (v.getUint32(at, true) === 0x04034b50) {
    const method = v.getUint16(at + 8, true);
    const size = v.getUint32(at + 18, true);
    const nameLen = v.getUint16(at + 26, true);
    const start = at + 30 + nameLen;
    const name = new TextDecoder().decode(zip.subarray(at + 30, start));
    const body = zip.slice(start, start + size);
    files.set(
      name,
      new TextDecoder().decode(method === 8 ? new Uint8Array(inflateRawSync(body)) : body),
    );
    at = start + size;
  }
  return files;
}

async function convert(pdf: Uint8Array) {
  const result = await convertPdf(pdf, inflate, {});
  if (!result.ok) throw new Error("conversion failed");
  const files = unzip(result.docx);
  const body = files.get("word/document.xml") ?? "";
  const styles = files.get("word/styles.xml") ?? "";
  const defaults = styles.match(/<w:rPrDefault><w:rPr>(<w:rFonts [^>]*\/>)/)?.[1] ?? "";
  // Every run with its fonts (those of the paragraph's style when it names none) and text.
  const runs = [...body.matchAll(/<w:r>(?:<w:rPr>(.*?)<\/w:rPr>)?(.*?)<\/w:r>/g)].map((m) => ({
    fonts: m[1]?.match(/<w:rFonts [^>]*\/>/)?.[0] ?? null,
    text: [...m[2].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join(""),
  }));
  return { body, styles, defaults, runs };
}

const fonts = (f: string, eastAsia: string | null = f) =>
  `<w:rFonts w:ascii="${f}" w:hAnsi="${f}"${eastAsia === null ? "" : ` w:eastAsia="${eastAsia}"`} w:cs="${f}"/>`;
const HAN = /\p{scx=Han}/u;

describe("CJK fonts in Word", () => {
  it("knows the families of the CJK fonts by their PostScript names", () => {
    const names: Array<[string, string]> = [
      ["ABCDEF+MingLiU", "MingLiU"],
      ["PMingLiU", "PMingLiU"],
      ["MingLiU_HKSCS-ExtB", "MingLiU_HKSCS-ExtB"],
      ["DFKaiShu-SB-Estd-BF", "DFKai-SB"],
      ["MicrosoftJhengHeiRegular", "Microsoft JhengHei"],
      ["MicrosoftJhengHeiBold", "Microsoft JhengHei"],
      ["SimSun", "SimSun"],
      ["NSimSun", "NSimSun"],
      ["SimHei", "SimHei"],
      ["KaiTi_GB2312", "KaiTi"],
      ["FangSong", "FangSong"],
      ["MicrosoftYaHei-Bold", "Microsoft YaHei"],
      ["DengXian-Light", "DengXian"],
      ["STZhongsong", "STZhongsong"],
      ["MS-Mincho", "MS Mincho"],
      ["MS-PGothic-90ms-RKSJ-H", "MS PGothic"],
      ["MSPGothic", "MS PGothic"],
      ["MS Gothic", "MS Gothic"],
      ["Meiryo-Bold", "Meiryo"],
      ["YuGothic-Light", "Yu Gothic"],
      ["YuMincho-Regular", "Yu Mincho"],
      ["BIZ-UDGothic-Bold", "BIZ UDGothic"],
      ["BIZ-UDPMincho-Medium", "BIZ UDPMincho"],
      ["HiraKakuProN-W3", "Hiragino Kaku Gothic ProN"],
      ["Batang", "Batang"],
      ["GulimChe", "GulimChe"],
      ["Dotum", "Dotum"],
      ["MalgunGothicBold", "Malgun Gothic"],
      ["NanumGothic", "NanumGothic"],
      ["NanumMyeongjoBold", "NanumMyeongjo"],
      ["NanumMyeongjoExtraBold", "NanumMyeongjo ExtraBold"],
      ["NanumMyeongjoOTFExtraBold", "NanumMyeongjoOTF ExtraBold"],
      ["AppleSDGothicNeo-Regular", "Apple SD Gothic Neo"],
      ["NotoSansCJKjp-Regular", "Noto Sans CJK JP"],
      ["NotoSerifCJKkr-Bold", "Noto Serif CJK KR"],
      ["NotoSansKR-Light", "Noto Sans KR"],
      ["SourceHanSerifTC-Regular", "Source Han Serif TC"],
      ["SourceHanSansK-Light", "Source Han Sans K"],
      ["SourceHanSans-Regular", "Source Han Sans"],
      ["KozGoPr6N-Medium", "Kozuka Gothic Pr6N R"],
      ["KozGoPro-Bold", "Kozuka Gothic Pro R"],
      ["KozMinPro-Regular", "Kozuka Mincho Pro R"],
      ["AdobeMingStd-Light", "Adobe Ming Std L"],
      ["AdobeSongStd-Light-Acro", "Adobe Song Std L"],
      ["PingFangSC-Regular", "PingFang SC"],
    ];
    expect(names.map(([n]) => cjkFamily(n))).toEqual(names.map(([, f]) => f));
  });

  it("reads a CJK font's own name in UTF-8 and in the legacy code pages", () => {
    const names: Array<[string, string]> = [
      ["\xcb\xce\xcc\xe5", "SimSun"], // 宋体, GBK
      ["EFKNNE+\xba\xda\xcc\xe5", "SimHei"], // 黑体, GBK
      ["\xbf\xac\xcc\xe5_GB2312", "KaiTi"], // 楷体_GB2312, GBK
      ["\xbc\xd0\xb7\xa2\xc5\xe9", "DFKai-SB"], // 標楷體, Big5
      ["\xb2\xd3\xa9\xfa\xc5\xe9", "MingLiU"], // 細明體, Big5
      ["\x82\x6c\x82\x72 \x96\xbe\x92\xa9", "MS Mincho"], // ＭＳ 明朝, Shift JIS
      ["\x82\x6c\x82\x72\x82\x6f\x83\x53\x83\x56\x83\x62\x83\x4e-WinCharSetFFFF-H", "MS PGothic"],
      ["\xb1\xbc\xb8\xb2", "Gulim"], // 굴림, EUC-KR
      ["\xe5\xbe\xae\xe8\xbb\x9f\xe6\xad\xa3\xe9\xbb\x91\xe9\xab\x94,Bold", "Microsoft JhengHei"],
    ];
    expect(names.map(([n]) => cjkFamily(n))).toEqual(names.map(([, f]) => f));
  });

  it("leaves the names of other fonts as they were", () => {
    for (const n of [
      "ArialMT",
      "TimesNewRomanPS-BoldMT",
      "Helvetica",
      "MyriadPro-Regular",
      "NotoSans-Regular",
      "NotoSerif-Bold",
      "NotoSansSymbols2-Regular",
      "SourceSansPro-Regular",
      "SourceSerif4-Regular",
      "ArialUnicodeMS",
      "F1",
      "\xe9t\xe9", // Latin-1 letters, no CJK name
    ])
      expect(cjkFamily(n)).toBeNull();
    expect(wordFontName("OpenSans-SemiBold", SANS)).toBe("Open Sans");
    expect(wordFontName("MinionPro-Regular", SERIF)).toBe("Minion");
    // A CJK font's own family, not its name split at the capitals ("Ming Li U", "Sim Sun").
    expect(wordFontName("ABCDEF+MingLiU", SERIF)).toBe("MingLiU");
    expect(wordFontName("DFKaiShu-SB-Estd-BF", SERIF)).toBe("DFKai-SB");
    expect(wordFontName("MicrosoftYaHei", SANS)).toBe("Microsoft YaHei");
    expect(wordFontName("BIZ-UDGothic", SANS)).toBe("BIZ UDGothic");
    // The weights of one face are one family, as their PostScript names make them; an ExtraBold
    // face, a family of its own there, stays one.
    expect(wordFontName("KozGoPro-Medium", SANS)).toBe("Kozuka Gothic Pro R");
    expect(wordFontName("KozGoPro-Bold", SANS)).toBe("Kozuka Gothic Pro R");
    expect(wordFontName("NanumMyeongjoBold", SERIF)).toBe("NanumMyeongjo");
    expect(wordFontName("NanumMyeongjoExtraBold", SERIF)).toBe("NanumMyeongjo ExtraBold");
    expect(wordFontName("NanumGothicCoding", SANS)).toBe("Nanum Gothic Coding");
    // A name that spells no family keeps the renderer's face for the Latin letters.
    expect(wordFontName("MS-Gothic", SANS)).toBe("Arial");
    expect(wordFontName("\xcb\xce\xcc\xe5", SERIF)).toBe("Times New Roman");
  });

  it("gives Word the family of the CJK font as the run's East Asian face", async () => {
    const pdf = makePdf(
      T(72, 760, "Annual report 2026") +
        C(72, 730, LINE_A, "M") +
        C(72, 714, LINE_B, "M") +
        C(72, 698, LINE_A, "M") +
        C(72, 660, LINE_B, "K"),
      "/M 100 0 R /K 110 0 R",
      { ...cjkFont(100, "ABCDEF+MingLiU"), ...cjkFont(110, "ABCDEF+DFKaiShu-SB-Estd-BF") },
    );
    const { body, styles, defaults, runs } = await convert(pdf);
    expect(body + styles).not.toMatch(/Ming Li U|DFKai Shu/);
    expect(defaults).toBe(fonts("MingLiU"));
    expect(runs.find((r) => r.text.startsWith("本法"))?.fonts).toBe(fonts("DFKai-SB"));
    // Latin text keeps its face, as in a Latin document.
    expect(runs.find((r) => r.text.includes("Annual"))?.fonts).toBe(fonts("Arial"));
  });

  it("reads the CJK family of a font named in a code page and keeps its Latin face", async () => {
    const pdf = makePdf(
      C(72, 730, LINE_A, "S") +
        C(72, 714, LINE_B, "S") +
        C(72, 698, LINE_A, "S") +
        C(72, 660, LINE_B, "H"),
      "/S 100 0 R /H 110 0 R",
      { ...cjkFont(100, "#CB#CE#CC#E5"), ...cjkFont(110, "EFKNNE+#BA#DA#CC#E5") },
    );
    const { defaults, runs } = await convert(pdf);
    expect(defaults).toBe(fonts("Arial", "SimSun"));
    // Same Latin face as the paragraph, another CJK family: the run names it.
    expect(runs.find((r) => r.text.startsWith("本法"))?.fonts).toBe(fonts("Arial", "SimHei"));
  });

  it("keeps two CJK families of one Latin face apart within a line", async () => {
    const pdf = makePdf(
      C(72, 730, LINE_A, "S") +
        C(72, 714, LINE_B, "S") +
        C(72, 698, "中華民國", "S") +
        C(116, 698, "政府年度", "H"),
      "/S 100 0 R /H 110 0 R",
      { ...cjkFont(100, "#CB#CE#CC#E5"), ...cjkFont(110, "EFKNNE+#BA#DA#CC#E5") },
    );
    const { runs } = await convert(pdf);
    expect(runs.find((r) => r.text.startsWith("政府年度"))?.fonts).toBe(fonts("Arial", "SimHei"));
    expect(runs.find((r) => r.text.endsWith("中華民國"))?.fonts ?? null).toBeNull();
  });

  it("keeps text with no CJK character in the run before it, whatever its font's CJK family", async () => {
    const pdf = makePdf(
      C(72, 730, LINE_A, "S") +
        C(72, 714, LINE_B, "S") +
        C(72, 698, "中華民國", "S") +
        C(116, 698, "ABC", "H"),
      "/S 100 0 R /H 110 0 R",
      { ...cjkFont(100, "#CB#CE#CC#E5"), ...cjkFont(110, "EFKNNE+#BA#DA#CC#E5") },
    );
    const { runs } = await convert(pdf);
    expect(runs.find((r) => r.text.includes("ABC"))?.text).toMatch(/中華民國ABC$/);
  });

  it("keeps the CJK family of text joined to a run that began in a Latin font", async () => {
    // Latin body text; one line opens with a Latin word, then CJK text in a CJK font whose name
    // spells no family (its Latin letters take the renderer's face, as the Latin word's do).
    const latin = "The office runs the system and offers its users a wide range of services";
    const pdf = makePdf(
      T(72, 760, latin) +
        T(72, 744, latin) +
        T(72, 728, latin) +
        T(72, 712, "WIPO") +
        C(106, 712, LINE_A, "K"),
      "/K 100 0 R",
      cjkFont(100, "ABCDEF+KozGoPr6N-Regular"),
    );
    const { runs } = await convert(pdf);
    const mixed = runs.find((r) => r.text.includes("WIPO"));
    expect(mixed?.text).toContain(LINE_A);
    expect(mixed?.fonts).toBe(fonts("Arial", "Kozuka Gothic Pr6N R"));
  });

  it("measures the lines of a CJK family by Word's own line of it", async () => {
    // Lines 16 pt apart at 12 pt: Microsoft JhengHei's single line (1.33 em) is that pitch, so
    // the paragraph needs no line spacing of its own; a Latin font's line (1.15 em) would.
    const J = (y: number, s: string) =>
      `BT /J 12 Tf 1 0 0 1 72 ${y} Tm <${[...s].map(code).join("")}> Tj ET\n`;
    const lines = [LINE_A, LINE_B, LINE_A, LINE_B].map((s, i) => J(700 - 16 * i, s)).join("");
    const { body, defaults } = await convert(
      makePdf(lines, "/J 100 0 R", cjkFont(100, "ABCDEF+MicrosoftJhengHeiRegular")),
    );
    expect(defaults).toBe(fonts("Microsoft JhengHei"));
    expect(body).not.toMatch(/w:lineRule="auto"/);
  });

  it("never gives CJK text a Latin face: the document's CJK family, else Word's own", async () => {
    const page =
      C(72, 730, LINE_A, "U") +
      C(72, 714, LINE_B, "U") +
      C(72, 698, LINE_A, "U") +
      T(72, 600, "Note 1");
    // CJK text drawn in a Latin font (Arial Unicode), with another line in MingLiU.
    const mixed = await convert(
      makePdf(page + C(72, 660, LINE_B, "M"), "/U 100 0 R /M 110 0 R", {
        ...cjkFont(100, "ABCDEF+ArialUnicodeMS"),
        ...cjkFont(110, "ABCDEF+MingLiU"),
      }),
    );
    expect(mixed.defaults).toBe(fonts("Arial", "MingLiU"));
    for (const run of mixed.runs.filter((r) => HAN.test(r.text) && r.fonts))
      expect(run.fonts).not.toContain('w:eastAsia="Arial"');
    expect(mixed.runs.find((r) => r.text.startsWith("本法"))?.fonts).toBe(fonts("MingLiU"));
    // No CJK font named at all: Word chooses the face.
    const alone = await convert(makePdf(page, "/U 100 0 R", cjkFont(100, "ABCDEF+ArialUnicodeMS")));
    expect(alone.defaults).toBe(fonts("Arial", null));
    expect(alone.body + alone.styles).not.toContain('w:eastAsia="Arial"');
  });
});
