import { describe, expect, it } from "vitest";
import { NO_DECODING, namesAreCodes, resolveGlyph } from "./_pdf-font-decode.js";
import { cidFontText, cidGlyphNames, simpleFontText } from "./_pdf-font-program.js";
import { packSfnt } from "./_sfnt.js";

/** Big-endian bytes of 16-bit values. */
const u16 = (...values: number[]) => {
  const out = new Uint8Array(values.length * 2);
  values.forEach((v, i) => {
    out[2 * i] = v >> 8;
    out[2 * i + 1] = v & 0xff;
  });
  return out;
};
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** A `cmap` with one format 6 subtable: codes first… to glyphs 1, 2, … */
function cmap6(platform: number, encoding: number, first: number, count: number): Uint8Array {
  const sub = u16(
    6,
    10 + 2 * count,
    0,
    first,
    count,
    ...Array.from({ length: count }, (_, i) => i + 1),
  );
  return concat(u16(0, 1, platform, encoding), u16(0, 12), sub);
}

/** A `post` table of format 2 naming glyphs 1… with `names` (none of them Macintosh names). */
function post2(names: string[]): Uint8Array {
  const head = new Uint8Array(32);
  head.set(u16(2, 0), 0);
  const index = u16(names.length + 1, 0, ...names.map((_, i) => 258 + i));
  const strings = names.flatMap((n) => [n.length, ...[...n].map((c) => c.charCodeAt(0))]);
  return concat(head, index, new Uint8Array(strings));
}

describe("simpleFontText", () => {
  it("reads a symbol TrueType font through its (3,0) cmap and post names", () => {
    const font = packSfnt([
      ["cmap", cmap6(3, 0, 0xf041, 2)],
      ["post", post2(["bullet", "g17"])],
    ]);
    const map = simpleFontText("truetype", font);
    expect(map.get(0x41)).toBe("•");
    expect(map.has(0x42)).toBe(false); // "g17" names nothing
  });

  it("reads the clear-text encoding of a Type 1 font", () => {
    const text =
      "%!PS-AdobeFont-1.0\n/Encoding 256 array\ndup 1 /sigma put\ndup 65 /A put\nreadonly def\ncurrentfile eexec\n";
    const map = simpleFontText("type1", new TextEncoder().encode(text));
    expect(map.get(1)).toBe("σ");
    expect(map.get(65)).toBe("A");
  });

  it("returns nothing for a damaged program", () => {
    expect(simpleFontText("cff", new Uint8Array([1, 0, 4, 1, 0, 0])).size).toBe(0);
    expect(simpleFontText("truetype", new Uint8Array(20)).size).toBe(0);
  });
});

describe("cidFontText", () => {
  it("takes CIDs as glyph numbers, or maps them through CIDToGIDMap", () => {
    const font = packSfnt([
      ["cmap", cmap6(3, 1, 0x61, 2)],
      ["maxp", u16(0, 0x5000, 3)],
    ]);
    expect(cidFontText("truetype", font, null).get(2)).toBe("b");
    expect(cidFontText("truetype", font, u16(0, 2, 1)).get(1)).toBe("b");
  });
});

/**
 * A ligature substitution subtable (GSUB lookup type 4, format 1): each record is its
 * components and the ligature glyph they make.
 */
function ligatureSubst(records: Array<[number[], number]>): Uint8Array {
  const firsts = [...new Set(records.map(([c]) => c[0]))].sort((a, b) => a - b);
  const coverage = u16(1, firsts.length, ...firsts);
  const sets = firsts.map((first) => {
    const ligs = records
      .filter(([c]) => c[0] === first)
      .map(([c, glyph]) => u16(glyph, c.length, ...c.slice(1)));
    let at = 2 + 2 * ligs.length;
    const offsets = ligs.map((l) => {
      const o = at;
      at += l.length;
      return o;
    });
    return concat(u16(ligs.length, ...offsets), ...ligs);
  });
  const head = 6 + 2 * sets.length;
  let at = head + coverage.length;
  const setOffsets = sets.map((set) => {
    const o = at;
    at += set.length;
    return o;
  });
  return concat(u16(1, head, sets.length, ...setOffsets), coverage, ...sets);
}

/** A GSUB table of one lookup of type 4 and one of type 7 that holds a type 4 subtable. */
function gsub(direct: Uint8Array, extended: Uint8Array): Uint8Array {
  const first = concat(u16(4, 0, 1, 8), direct);
  const second = concat(u16(7, 0, 1, 8), u16(1, 4, 0, 8), extended);
  const list = concat(u16(2, 6, 6 + first.length), first, second);
  return concat(u16(1, 0, 10, 10, 10), list);
}

describe("GSUB ligatures", () => {
  it("reads a ligature glyph that nothing else names as the characters of its components", () => {
    // f g h i are glyphs 1–4.
    const font = packSfnt([
      ["cmap", cmap6(3, 1, 0x66, 4)],
      ["maxp", u16(0, 0x5000, 14)],
      [
        "GSUB",
        gsub(
          ligatureSubst([
            [[1, 4], 10],
            // Two records that read differently: no reading.
            [[2, 3], 12],
            [[3, 2], 12],
            // A record with a component nothing reads (glyph 9) says nothing; the other one does.
            [[9, 4], 13],
            [[1, 2], 13],
            // A glyph the cmap reads keeps its own character.
            [[1, 1], 2],
          ]),
          ligatureSubst([[[1, 1, 4], 11]]),
        ),
      ],
    ]);
    const map = cidFontText("truetype", font, null);
    expect([10, 11, 12, 13, 2].map((g) => map.get(g))).toEqual(["fi", "ffi", undefined, "fg", "g"]);
    // The same through a CIDToGIDMap: CID 1 is glyph 10.
    expect(cidFontText("truetype", font, u16(0, 10)).get(1)).toBe("fi");
    // A GSUB table whose offsets point out of it reads as no ligatures.
    const damaged = packSfnt([
      ["cmap", cmap6(3, 1, 0x66, 4)],
      ["maxp", u16(0, 0x5000, 14)],
      ["GSUB", u16(1, 0, 10, 10, 0xfff0, 3, 0xff00, 0xfff0, 0xffff)],
    ]);
    const read = cidFontText("truetype", damaged, null);
    expect([read.get(1), read.has(10)]).toEqual(["f", false]);
  });

  it("reads a table that points many lookups at one subtable in bounded time and memory", () => {
    // 120 lookup offsets all point at one lookup whose 120 subtable offsets all point at one
    // ligature subtable; its coverage holds glyphs 1–65534, and its set a record of three
    // components and one of forty.
    const lookups = 120;
    const subtables = 120;
    const coverage = u16(2, 1, 1, 65534, 0);
    const records = [u16(20, 3, 2, 3), u16(21, 40, ...Array.from({ length: 39 }, () => 2))];
    const set = concat(u16(2, 6, 6 + records[0].length), ...records);
    const subtable = concat(u16(1, 8, 1, 8 + coverage.length), coverage, set);
    const lookup = concat(
      u16(4, 0, subtables, ...Array.from({ length: subtables }, () => 6 + 2 * subtables)),
      subtable,
    );
    const list = concat(
      u16(lookups, ...Array.from({ length: lookups }, () => 2 + 2 * lookups)),
      lookup,
    );
    const font = packSfnt([
      ["cmap", cmap6(3, 1, 0x66, 4)],
      ["maxp", u16(0, 0x5000, 30)],
      ["GSUB", concat(u16(1, 0, 10, 10, 10), list)],
    ]);
    const start = performance.now();
    const map = cidFontText("truetype", font, null);
    expect(performance.now() - start).toBeLessThan(2000);
    // The short record is read; one of more components than any ligature has is left out.
    expect([map.get(20), map.get(21)]).toEqual(["fgh", undefined]);
  });
});

describe("cidGlyphNames", () => {
  it("names CIDs by the post names of their glyphs, through CIDToGIDMap or as glyph numbers", () => {
    const font = packSfnt([
      ["post", post2(["gamma", "slash"])],
      ["maxp", u16(0, 0x5000, 3)],
    ]);
    const map = u16(...Array.from({ length: 0xb1 }, (_, cid) => (cid === 0xb0 ? 1 : 0)));
    expect([...cidGlyphNames("truetype", font, map, [0xb0, 0x3d, 0x400])]).toEqual([
      [0xb0, "gamma"],
    ]);
    expect([...cidGlyphNames("truetype", font, null, [1, 2, 3])]).toEqual([
      [1, "gamma"],
      [2, "slash"],
    ]);
    // No post table: nothing is named.
    expect(cidGlyphNames("truetype", packSfnt([["maxp", u16(0, 0x5000, 3)]]), null, [1]).size).toBe(
      0,
    );
  });
});

describe("Type 3 numbered names", () => {
  it("reads the code of names like a49 as its character", () => {
    const differences = new Map([
      [49, "a49"],
      [79, "a79"],
      [50, ".notdef"],
    ]);
    // Names alone do not say the codes are text: pdfTeX names its bitmap fonts so, math too.
    expect(namesAreCodes(differences)).toBe(false);
    expect(namesAreCodes(differences, new Map([[50, "2"]]))).toBe(true);
    expect(namesAreCodes(new Map([...differences, [51, "three"]]))).toBe(true);
    // cmsy: what the font says of a code is not its WinAnsi character.
    expect(namesAreCodes(differences, new Map([[50, "\u2208"]]))).toBe(false);
    const font = { ...NO_DECODING, base: "none" as const, differences, numbered: true };
    expect(resolveGlyph(font, 49).text).toBe("1");
    expect(resolveGlyph({ ...font, numbered: false }, 49).source).toBe("none");
    expect(namesAreCodes(new Map([[49, "a50"]]))).toBe(false);
  });
});

describe("damaged cmap subtables", () => {
  const u32 = (...values: number[]) =>
    concat(...values.map((v) => u16(Math.floor(v / 0x10000), v & 0xffff)));
  const table = (sub: Uint8Array) => concat(u16(0, 1, 3, 1), u16(0, 12), sub);
  const timed = (data: Uint8Array) => {
    const t0 = performance.now();
    const map = simpleFontText("truetype", packSfnt([["cmap", data]]));
    return { ms: performance.now() - t0, size: map.size };
  };

  it("stops a format 4 table of 1000 segments over all codes", () => {
    const n = 1000;
    const seg = (v: number) => u16(...Array.from({ length: n }, () => v));
    const sub = concat(
      u16(4, 16 + 8 * n, 0, 2 * n, 0, 0, 0),
      seg(0xfffe),
      u16(0),
      seg(0),
      seg(1),
      seg(0),
    );
    const { ms } = timed(table(sub));
    expect(ms).toBeLessThan(1000);
  });

  it("stops a format 12 table of 300 groups over all codes", () => {
    const n = 300;
    const groups = Array.from({ length: n }, (_, k) => u32(k * 0x10000, k * 0x10000 + 0xffff, 1));
    const sub = concat(u16(12, 0), u32(16 + 12 * n, 0, n), ...groups);
    const heap = process.memoryUsage().heapUsed;
    const { ms } = timed(table(sub));
    expect(ms).toBeLessThan(1000);
    expect(process.memoryUsage().heapUsed - heap).toBeLessThan(200 * 2 ** 20);
  });
});
