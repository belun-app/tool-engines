import { describe, expect, it } from "vitest";
import { parseToUnicode } from "./_pdf-cmap.js";

describe("parseToUnicode", () => {
  it("reads hex strings with spaces inside (callas pdfToolbox)", () => {
    // The ligatures of rfc9562: before, <0066 0069> broke the pairing of every later entry.
    const { map, twoByte } = parseToUnicode(`
      1 begincodespacerange <0000> <FFFF> endcodespacerange
      3 beginbfchar
      <087a> <0066 0066 0069>
      <087c> <0066 0069>
      <0041> <0041>
      endbfchar`);
    expect(twoByte).toBe(true);
    expect(map.get(0x087a)).toBe("ffi");
    expect(map.get(0x087c)).toBe("fi");
    expect(map.get(0x41)).toBe("A");
  });

  it("reads several entries on one line and bfrange arrays", () => {
    const { map } = parseToUnicode(
      "2 beginbfrange <01> <03> <0061> <10> <11> [<0078> <0079 007A>] endbfrange",
    );
    expect([1, 2, 3].map((c) => map.get(c))).toEqual(["a", "b", "c"]);
    expect(map.get(0x10)).toBe("x");
    expect(map.get(0x11)).toBe("yz");
  });

  it("counts U+FFFD, U+0000 and empty destinations as no mapping", () => {
    const { map } = parseToUnicode(
      "beginbfchar <01> <FFFD> <02> <0000> <03> <> <04> <0042> endbfchar",
    );
    expect(map.has(1)).toBe(false);
    expect(map.has(2)).toBe(false);
    expect(map.has(3)).toBe(false);
    expect(map.get(4)).toBe("B");
  });

  it("keeps the codes it gives as U+FFFD or U+0000 apart: their producer did not know them", () => {
    const { unknown } = parseToUnicode(
      "beginbfchar <01> <FFFD> <02> <0000> <04> <0042> endbfchar 1 beginbfrange <05> <06> <FFFD> endbfrange",
    );
    expect([...unknown].sort()).toEqual([1, 2, 5]);
  });

  it("skips comments, names and strings without losing step", () => {
    const { map, twoByte } = parseToUnicode(`
      /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
      /CMapName /Adobe-Identity-UCS def % a comment <99> <0099>
      1 begincodespacerange <00> <FF> endcodespacerange
      2 beginbfchar <20> /space <21> <0021> endbfchar`);
    expect(twoByte).toBe(false);
    expect(map.has(0x99)).toBe(false);
    expect(map.has(0x20)).toBe(false);
    expect(map.get(0x21)).toBe("!");
  });

  it("increments the last unit of a range destination", () => {
    const { map } = parseToUnicode("beginbfrange <0010> <0011> <D835DC00> endbfrange");
    expect(map.get(0x10)).toBe("\u{1D400}");
    expect(map.get(0x11)).toBe("\u{1D401}");
  });
});

describe("damaged ToUnicode CMaps", () => {
  it("maps no code past the end of the destination's last unit", () => {
    const { map } = parseToUnicode("beginbfrange <00> <02> <FFFF> endbfrange");
    expect(map.get(0)).toBe("￿");
    expect(map.has(1)).toBe(false);
    expect(map.has(2)).toBe(false);
  });

  it("stops after a two-byte code space of pairs in all", () => {
    const ranges = "<0000> <FFFF> <0041>\n".repeat(300);
    const t0 = performance.now();
    const { map } = parseToUnicode(`300 beginbfrange\n${ranges}endbfrange`);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(map.size).toBeLessThanOrEqual(65536);
  });
});
