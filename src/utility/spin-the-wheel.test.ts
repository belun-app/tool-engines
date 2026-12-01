import { afterEach, describe, expect, it, vi } from "vitest";
import { SecureRandomUnavailableError, scriptedRandom, seededRandom } from "../_random.js";
import {
  DEFAULT_PALETTE,
  MAX_ENTRIES,
  MAX_LABEL_LENGTH,
  MAX_WEIGHT,
  POINTER_ANGLE,
  type Removal,
  WHEEL_MODES,
  atLeastOnce,
  buildSegments,
  decodeWheel,
  encodeWheel,
  fairnessReport,
  formatEntry,
  historyCsv,
  knockoutChances,
  knockoutUnits,
  lineOf,
  normaliseColor,
  numberRange,
  parseEntries,
  parseEntry,
  parsePalette,
  parseWheel,
  pickWeighted,
  readWheelQuery,
  removeLine,
  resolveWeights,
  restoreLines,
  segmentAtPointer,
  setWeight,
  shuffleLines,
  simulateKnockout,
  simulateSpins,
  sortLines,
  spinSegments,
  spinWheel,
  spinsFor,
  spinsUntilAll,
  takeOne,
  tallyHistory,
  textColorFor,
  ticketUnits,
  uniqueLines,
  wheelQuery,
  wheelTemplates,
} from "./spin-the-wheel.js";

const TAU = Math.PI * 2;

afterEach(() => vi.restoreAllMocks());

describe("parseEntries", () => {
  it("trims, drops blanks and splits on LF/CRLF", () => {
    expect(parseEntries(" Pizza \r\n\nSushi\n  \nБорщ 🍲\n")).toEqual([
      "Pizza",
      "Sushi",
      "Борщ 🍲",
    ]);
    expect(parseEntries(null as unknown as string)).toEqual([]);
  });

  it("caps the label length and the entry count", () => {
    expect(parseEntries("x".repeat(500))[0]).toHaveLength(MAX_LABEL_LENGTH);
    const many = Array.from({ length: 600 }, (_, i) => `e${i}`).join("\n");
    expect(parseEntries(many)).toHaveLength(MAX_ENTRIES);
  });
});

describe("colours", () => {
  it("normalises 3- and 6-digit hex, with or without #", () => {
    expect(normaliseColor("#ABC")).toBe("#aabbcc");
    expect(normaliseColor("1d4ed8")).toBe("#1d4ed8");
    expect(normaliseColor(" #FFF ")).toBe("#ffffff");
    expect(normaliseColor("#abcd")).toBeNull();
    expect(normaliseColor("red")).toBeNull();
    expect(normaliseColor(5 as unknown as string)).toBeNull();
  });

  it("parses a palette from mixed separators, skipping junk", () => {
    expect(parsePalette("#f00, 00ff00;\n#0000FF nope")).toEqual(["#ff0000", "#00ff00", "#0000ff"]);
    expect(parsePalette("")).toEqual([]);
  });

  it("chooses dark text on light slices and white on dark ones", () => {
    expect(textColorFor("#ffff00")).toBe("#18181b");
    expect(textColorFor("#ffffff")).toBe("#18181b");
    expect(textColorFor("#1d4ed8")).toBe("#ffffff");
    expect(textColorFor("garbage")).toBe("#ffffff");
    for (const c of DEFAULT_PALETTE) expect(textColorFor(c)).toBe("#ffffff");
  });
});

describe("buildSegments", () => {
  it("returns [] for no entries", () => {
    expect(buildSegments([])).toEqual([]);
    expect(buildSegments(["", "  "])).toEqual([]);
  });

  it("slices the circle into equal wedges", () => {
    const segs = buildSegments(["a", "b", "c", "d"]);
    expect(segs.map((s) => s.startAngle)).toEqual([0, TAU / 4, TAU / 2, (3 * TAU) / 4]);
    expect(segs[3].endAngle).toBeCloseTo(TAU, 12);
    expect(segs[0].midAngle).toBeCloseTo(TAU / 8, 12);
    expect(segs.map((s) => s.color)).toEqual(DEFAULT_PALETTE.slice(0, 4));
  });

  it("nudges the last colour so first and last slices never match", () => {
    // 7 slices, 6 colours: the 7th would reuse colour 0 next to slice 0 -> colour 1 instead
    const segs = buildSegments(Array.from({ length: 7 }, (_, i) => `e${i}`));
    expect(segs[6].color).toBe(DEFAULT_PALETTE[1]);
    expect(segs[6].color).not.toBe(segs[0].color);
    expect(segs[6].color).not.toBe(segs[5].color);
  });

  it("cycles a custom palette", () => {
    const segs = buildSegments(["a", "b", "c", "d"], ["#000000", "#ffffff"]);
    expect(segs.map((s) => s.color)).toEqual(["#000000", "#ffffff", "#000000", "#ffffff"]);
    expect(segs.map((s) => s.textColor)).toEqual(["#ffffff", "#18181b", "#ffffff", "#18181b"]);
  });

  it("a single entry fills the whole wheel", () => {
    const [s] = buildSegments(["only"]);
    expect(s.startAngle).toBe(0);
    expect(s.endAngle).toBeCloseTo(TAU, 12);
  });
});

describe("spinWheel / segmentAtPointer", () => {
  it("returns null without entries", () => {
    expect(spinWheel([])).toBeNull();
  });

  it("parks the chosen winner under the pointer (inverse check)", () => {
    for (const n of [1, 2, 3, 7, 12, 50]) {
      const entries = Array.from({ length: n }, (_, i) => `e${i}`);
      for (let w = 0; w < n; w += Math.max(1, Math.floor(n / 5))) {
        const spin = spinWheel(entries, { winnerIndex: w, from: 1.234 });
        expect(spin?.winnerIndex).toBe(w);
        expect(spin?.winner).toBe(`e${w}`);
        expect(segmentAtPointer(spin?.rotation ?? 0, n)).toBe(w);
      }
    }
  });

  it("always turns forward by at least `turns` full revolutions", () => {
    const from = 10;
    const spin = spinWheel(["a", "b", "c"], { from, turns: 4 });
    const travelled = (spin?.rotation ?? 0) - from;
    expect(travelled).toBeGreaterThanOrEqual(4 * TAU);
    expect(travelled).toBeLessThan(5 * TAU);
    expect(spin?.durationMs).toBeGreaterThanOrEqual(4200);
    expect(spin?.durationMs).toBeLessThanOrEqual(4800);
  });

  it("sanitises from / turns / forced winner", () => {
    const spin = spinWheel(["a", "b"], { from: Number.NaN, turns: 0, winnerIndex: 9 });
    expect(spin?.rotation).toBeGreaterThanOrEqual(TAU);
    expect([0, 1]).toContain(spin?.winnerIndex);
    expect(spinWheel(["a"], { turns: Number.POSITIVE_INFINITY })?.rotation).toBeGreaterThanOrEqual(
      6 * TAU,
    );
  });

  it("draws the winner from the random source with jitter inside the slice", () => {
    // 1st word -> winner (2 of 4); words 2-3 make the float 0.5 -> jitter 0; 4-5 -> duration
    const rng = scriptedRandom([2, 0x80000000, 0, 0, 0]);
    const spin = spinWheel(["a", "b", "c", "d"], { from: 0, turns: 1, rng });
    expect(spin?.winner).toBe("c");
    // target = 3π/2 - 2.5 * π/2 = π/4 -> rotation = 2π + π/4
    expect(spin?.rotation).toBeCloseTo(TAU + Math.PI / 4, 10);
    expect(spin?.durationMs).toBe(4200);
  });

  it("is roughly uniform over 800 real spins of a 4-slice wheel", () => {
    const counts = [0, 0, 0, 0];
    for (let k = 0; k < 800; k++) counts[spinWheel(["a", "b", "c", "d"])?.winnerIndex ?? 0]++;
    for (const c of counts) {
      expect(c).toBeGreaterThan(120);
      expect(c).toBeLessThan(280);
    }
  });

  it("segmentAtPointer maps rotation 0 to the slice under 12 o'clock", () => {
    // pointer at 3π/2; with 4 slices that is slice 3 (3π/2 .. 2π)
    expect(segmentAtPointer(0, 4)).toBe(3);
    expect(segmentAtPointer(POINTER_ANGLE - 0.1, 4)).toBe(0);
    expect(segmentAtPointer(0, 0)).toBe(-1);
    expect(segmentAtPointer(Number.NaN, 4)).toBe(-1);
    expect(segmentAtPointer(0, 2.5)).toBe(-1);
  });
});

describe("tallyHistory", () => {
  it("counts wins, most frequent first, ties alphabetical", () => {
    expect(tallyHistory(["b", "a", "b", "c", "a", "b"])).toEqual([
      { label: "b", count: 3, percent: 50 },
      { label: "a", count: 2, percent: 33.3 },
      { label: "c", count: 1, percent: 16.7 },
    ]);
  });

  it("orders ties with the collation of the given locale", () => {
    // Swedish sorts "ä" after "z"; German sorts it with "a".
    const labels = (locale: string) => tallyHistory(["z", "ä", "a"], locale).map((t) => t.label);
    expect(labels("sv")).toEqual(["a", "z", "ä"]);
    expect(labels("de")).toEqual(["a", "ä", "z"]);
  });

  it("ignores junk and empty history", () => {
    expect(tallyHistory([])).toEqual([]);
    expect(tallyHistory(["", 4 as unknown as string, "x"])).toEqual([
      { label: "x", count: 1, percent: 100 },
    ]);
  });
});

describe("encodeWheel / decodeWheel", () => {
  it("round-trips Cyrillic and emoji through a URL-safe string", () => {
    const entries = ["Пицца", "Sushi 🍣", "a+b/c=d"];
    const code = encodeWheel(entries);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeWheel(code)).toEqual(entries);
  });

  it("encodes the known base64url of a simple list", () => {
    // "a\nb" = 0x61 0x0a 0x62 -> base64 "YQpi"
    expect(encodeWheel(["a", "b"])).toBe("YQpi");
    expect(encodeWheel([])).toBe("");
  });

  it("returns [] for malformed input", () => {
    expect(decodeWheel("")).toEqual([]);
    expect(decodeWheel("!!!")).toEqual([]);
    // 0xFF is not valid UTF-8 -> "_w"
    expect(decodeWheel("_w")).toEqual([]);
    expect(decodeWheel(undefined as unknown as string)).toEqual([]);
  });
});

describe("spinWheel randomness", () => {
  it("is reproducible with a seeded source", () => {
    const a = spinWheel(["a", "b", "c"], { rng: seededRandom(4) });
    expect(spinWheel(["a", "b", "c"], { rng: seededRandom(4) })).toEqual(a);
  });

  it("throws a typed error without Web Crypto, and works with an injected source", () => {
    vi.stubGlobal("crypto", undefined);
    expect(() => spinWheel(["a", "b"])).toThrow(SecureRandomUnavailableError);
    expect(spinWheel(["a", "b"], { rng: seededRandom(1) })?.winner).toMatch(/^[ab]$/);
  });
});

describe("parseEntry: chance at the end of a line", () => {
  const read = (raw: string) => {
    const e = parseEntry(raw);
    return e && [e.label, e.weight, e.percent];
  };

  it("reads *3, ×3, | 30, | 5%, a spreadsheet column and CSV", () => {
    expect(read("Кружка *3")).toEqual(["Кружка", 3, false]);
    expect(read("Кружка ×3")).toEqual(["Кружка", 3, false]);
    expect(read("Приз | 30")).toEqual(["Приз", 30, false]);
    expect(read("Приз|5%")).toEqual(["Приз", 5, true]);
    expect(read("Приз | 0,5 %")).toEqual(["Приз", 0.5, true]);
    expect(read("Anna\t2.25")).toEqual(["Anna", 2.25, false]);
    expect(read("Anna;4")).toEqual(["Anna", 4, false]);
    expect(read("Скидка 10% | 25%")).toEqual(["Скидка 10%", 25, true]);
    expect(read("А | Б | 2")).toEqual(["А | Б", 2, false]);
  });

  it("leaves ordinary labels alone", () => {
    for (const label of [
      "Скидка 10%",
      "Windows 11 x64",
      "Кубик 3×3",
      "10 × 15",
      "2*3",
      "Матч 3:2",
      "a | b",
      "100",
      "*5",
      "| 5",
      "Приз | много",
      "Приз *-3",
    ]) {
      expect(read(label)).toEqual([label, 1, false]);
    }
    expect(parseEntry("   ")).toBeNull();
  });

  it("keeps zero, clamps huge weights and keeps three decimals", () => {
    expect(read("Нет | 0")).toEqual(["Нет", 0, false]);
    expect(read("x | 99999999")).toEqual(["x", MAX_WEIGHT, false]);
    expect(read("x | 0.12345")).toEqual(["x", 0.123, false]);
    expect(parseEntry(`${"я".repeat(300)} *7`)?.label).toHaveLength(MAX_LABEL_LENGTH);
    expect(parseEntry(`${"я".repeat(300)} *7`)?.weight).toBe(7);
  });

  it("parseWheel reports line numbers, duplicates and what did not fit", () => {
    const wheel = parseWheel("Аня\r\n\r\nБорис *2\nаня\n");
    expect(wheel.entries.map((e) => [e.label, e.line])).toEqual([
      ["Аня", 0],
      ["Борис", 2],
      ["аня", 3],
    ]);
    expect(wheel.duplicates).toBe(1);
    const many = parseWheel(Array.from({ length: 503 }, (_, i) => `e${i}`).join("\n"));
    expect(many.entries).toHaveLength(MAX_ENTRIES);
    expect(many.truncated).toBe(3);
    expect(parseWheel(null as unknown as string).entries).toEqual([]);
  });
});

describe("resolveWeights", () => {
  const weights = (text: string) => resolveWeights(parseWheel(text).entries);

  it("equal lines are 1 : 1 : 1, plain numbers are proportions in lowest terms", () => {
    expect(weights("a\nb\nc")).toEqual({
      units: [1, 1, 1],
      total: 3,
      percentSum: null,
      note: "exact",
      crowdedOut: 0,
    });
    expect(weights("a *20\nb *10\nc *30").units).toEqual([2, 1, 3]);
    expect(weights("a | 0.5\nb").units).toEqual([1, 2]);
    expect(weights("a | 0\nb").units).toEqual([0, 1]);
    expect(weights("a | 0").total).toBe(0);
  });

  it("percentages that add up to 100 are used as they are", () => {
    const w = weights("a | 1%\nb | 4%\nc | 95%");
    expect(w).toEqual({
      units: [1, 4, 95],
      total: 100,
      percentSum: 100,
      note: "exact",
      crowdedOut: 0,
    });
    expect(weights("a | 33.3%\nb | 66.7%").note).toBe("exact");
  });

  it("lines without a percentage share the rest of 100 % by their weights", () => {
    const w = weights("Главный | 10%\nb\nc *2");
    expect(w.note).toBe("rest");
    expect(w.percentSum).toBe(10);
    // 10 % : 30 % : 60 %
    expect(w.units.map((u) => u / w.total)).toEqual([0.1, 0.3, 0.6]);
  });

  it("percentages that do not add up become proportions", () => {
    const short = weights("a | 20%\nb | 30%");
    expect(short.note).toBe("scaled");
    expect(short.units).toEqual([2, 3]);
    expect(short.percentSum).toBe(50);
    const over = weights("a | 60%\nb | 90%");
    expect(over.note).toBe("scaled");
    expect(over.units).toEqual([2, 3]);
    expect(over.crowdedOut).toBe(0);
  });

  it("lines without a percentage get nothing when the others take 100 % or more", () => {
    const full = weights("Главный приз | 100%\nУтешительный");
    expect(full).toMatchObject({ units: [1, 0], percentSum: 100, note: "exact", crowdedOut: 1 });
    // `*0` is off the wheel anyway and is not counted; `*5` without a percentage is.
    const three = weights("A | 60%\nB | 40%\nC\nD *5\nE *0");
    expect(three).toMatchObject({ units: [3, 2, 0, 0, 0], note: "exact", crowdedOut: 2 });
    const over = weights("A | 70%\nB | 50%\nC");
    expect(over).toMatchObject({
      units: [7, 5, 0],
      percentSum: 120,
      note: "scaled",
      crowdedOut: 1,
    });
    // A hair under 100 % still leaves something to share.
    const hair = weights("A | 99.999%\nB");
    expect(hair).toMatchObject({ units: [99_999, 1], note: "rest", crowdedOut: 0 });
  });

  it("stays a drawable integer total on the worst input", () => {
    const rest = Array.from({ length: 499 }, (_, i) => `e${i} | ${9999.001 + i / 1000}`);
    const w = weights(["p | 99.999%", ...rest].join("\n"));
    expect(Number.isSafeInteger(w.total)).toBe(true);
    const ko = knockoutUnits(w.units).reduce((a, b) => a + b, 0);
    expect(Number.isSafeInteger(ko)).toBe(true);
    expect(w.units[0] / w.total).toBeCloseTo(0.99999, 8);
    expect(w.units.every((u) => Number.isInteger(u) && u > 0)).toBe(true);
  });
});

describe("editing the list", () => {
  it("formatEntry always reads back as the same entry", () => {
    for (const [label, weight, percent] of [
      ["Кружка", 1, false],
      ["Кружка", 3, false],
      ["Кружка", 0, false],
      ["Кружка", 0.5, false],
      ["Приз", 2.5, true],
      ["А | 5", 1, false],
      ["А *5", 2, false],
    ] as const) {
      const back = parseEntry(formatEntry(label, weight, percent));
      expect([back?.label, back?.weight, back?.percent]).toEqual([label, weight, percent]);
    }
    expect(formatEntry("Кружка", 1)).toBe("Кружка");
    expect(formatEntry("Кружка", 3)).toBe("Кружка *3");
    expect(formatEntry("Приз", 5, true)).toBe("Приз | 5%");
  });

  it("setWeight changes one line only", () => {
    expect(setWeight("a\n\nb *2\nc", 2, 7)).toBe("a\n\nb *7\nc");
    expect(setWeight("a\nb", 0, 5, true)).toBe("a | 5%\nb");
    expect(setWeight("a", 9, 5)).toBe("a");
  });

  it("removeLine and takeOne return what is needed to undo", () => {
    const gone = removeLine("a\nb *2\nc", 1);
    expect(gone.text).toBe("a\nc");
    expect(gone.removal).toEqual({ label: "b", kind: "line", at: 1, raw: "b *2" });
    expect(removeLine("a", 5)).toEqual({ text: "a", removal: null });

    const first = takeOne("Кружка *2\nБлокнот", 0);
    expect(first.text).toBe("Кружка\nБлокнот");
    const second = takeOne(first.text, 0);
    expect(second.text).toBe("Блокнот");
    expect(second.removal?.kind).toBe("line");
    // a percentage is a chance, not a quantity
    expect(takeOne("Приз | 50%\nb", 0).text).toBe("b");
    // half a unit left still counts as the last one
    expect(takeOne("a *1.5\nb", 0).text).toBe("a *0.5\nb");
    expect(takeOne("a *0.5\nb", 0).text).toBe("b");
  });

  it("restoreLines brings an untouched list back exactly", () => {
    const start = "Наушники\nКружка *3\nБлокнот *2";
    let text = start;
    const removals: Removal[] = [];
    for (const line of [1, 0, 0, 0]) {
      const r = takeOne(text, line);
      text = r.text;
      if (r.removal) removals.push(r.removal);
    }
    expect(text).toBe("Блокнот *2");
    expect(restoreLines(text, removals)).toBe(start);
    expect(restoreLines("", [{ label: "a", kind: "line", at: 4, raw: "a" }])).toBe("a");
    // the line was deleted by hand meanwhile: the unit comes back as a line of its own
    expect(restoreLines("x", [{ label: "a", kind: "one", at: 1, raw: "a *2" }])).toBe("x\na");
  });

  it("lineOf follows an entry through an edit and says when it is gone", () => {
    expect(lineOf("a\nb *2\nc", "b", 1)).toBe(1);
    expect(lineOf("new\na\nb | 5%", "b", 1)).toBe(2);
    expect(lineOf("b\nb", "b", 1)).toBe(1);
    expect(lineOf("x\ny", "b", 1)).toBe(-1);
    expect(lineOf("", "b", 0)).toBe(-1);
  });

  it("uniqueLines keeps the first of each label", () => {
    expect(uniqueLines("Аня *2\n\nБорис\nАНЯ\nборис *3")).toBe("Аня *2\nБорис");
  });

  it("shuffleLines and sortLines keep every line with its chance", () => {
    const text = "Б *2\n\nА 10\nА 9 | 5%\nВ";
    const mixed = shuffleLines(text, seededRandom(5)).split("\n");
    expect([...mixed].sort()).toEqual(["А 10", "А 9 | 5%", "Б *2", "В"]);
    expect(sortLines(text, "ru")).toBe("А 9 | 5%\nА 10\nБ *2\nВ");
  });

  it("numberRange fills a list or says why it cannot", () => {
    expect(numberRange(1, 5).lines).toEqual(["1", "2", "3", "4", "5"]);
    expect(numberRange(-2, 4, 3).lines).toEqual(["-2", "1", "4"]);
    expect(numberRange(7, 7).lines).toEqual(["7"]);
    expect(numberRange(1, 500).lines).toHaveLength(500);
    expect(numberRange(1, 501).error).toBe("too-many");
    expect(numberRange(5, 1).error).toBe("empty");
    expect(numberRange(1, 5, 0).error).toBe("empty");
    expect(numberRange(1.5, 5).error).toBe("not-integer");
    expect(numberRange(Number.NaN, 5).error).toBe("not-integer");
  });
});

describe("weighted slices", () => {
  it("are as wide as their weights and skip zero", () => {
    const segs = buildSegments(["a", "b", "c", "d"], [], [1, 0, 2, 1]);
    expect(segs.map((s) => [s.index, s.chance])).toEqual([
      [0, 0.25],
      [2, 0.5],
      [3, 0.25],
    ]);
    expect(segs[1].startAngle).toBeCloseTo(TAU / 4, 12);
    expect(segs[1].endAngle).toBeCloseTo((TAU * 3) / 4, 12);
    expect(buildSegments(["a"], [], [0])).toEqual([]);
  });

  it("spinSegments parks any winner under the pointer, however thin its slice", () => {
    const segs = buildSegments(["big", "thin", "mid"], [], [9989, 1, 10]);
    for (const winnerIndex of [0, 1, 2]) {
      for (let k = 0; k < 40; k++) {
        const spin = spinSegments(segs, { winnerIndex, from: 500 + k, turns: 9 });
        expect(segmentAtPointer(spin?.rotation ?? 0, segs)).toBe(winnerIndex);
      }
    }
    expect(spinSegments([])).toBeNull();
    expect(spinSegments(segs, { durationMs: 9000 })?.durationMs).toBe(9000);
    expect(segmentAtPointer(0, [])).toBe(-1);
  });

  it("returns list positions, not slice positions, when a line has weight 0", () => {
    const segs = buildSegments(["off", "on"], [], [0, 1]);
    const spin = spinSegments(segs, { rng: seededRandom(1) });
    expect(spin?.winnerIndex).toBe(1);
    expect(spin?.winner).toBe("on");
    expect(segmentAtPointer(spin?.rotation ?? 0, segs)).toBe(1);
  });

  it("pickWeighted maps every ticket to its owner", () => {
    const owners = [0, 1, 2, 3, 4, 5].map((t) => pickWeighted([1, 0, 3, 2], scriptedRandom([t])));
    expect(owners).toEqual([0, 2, 2, 2, 3, 3]);
    expect(pickWeighted([0, 0])).toBe(-1);
    expect(pickWeighted([])).toBe(-1);
  });
});

describe("knockout odds", () => {
  it("gives the last place standing exactly in proportion to the tickets", () => {
    for (const units of [
      [1, 1, 1],
      [5, 3, 2, 1],
      [50, 30, 15, 5],
      [1, 2, 3, 4, 5, 6, 7],
      [97, 1, 1, 1],
    ]) {
      const total = units.reduce((a, b) => a + b, 0);
      const chances = knockoutChances(units);
      expect(chances).toHaveLength(units.length);
      for (const [i, c] of chances.entries()) expect(c).toBeCloseTo(units[i] / total, 12);
    }
  });

  it("the plain wheel used as a knockout punishes the ticket holders", () => {
    // two players, 3 : 1 — the leader drops out in 3 spins of 4
    expect(knockoutChances([3, 1], ticketUnits)).toEqual([0.25, 0.75]);
    const naive = knockoutChances([50, 30, 15, 5], ticketUnits);
    expect(naive.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(naive[0]).toBeLessThan(0.05);
    expect(naive[3]).toBeGreaterThan(0.5);
  });

  it("sizes: (1 - p) / (n - 1) of the circle, idle entries stay out", () => {
    expect(knockoutUnits([5, 3, 2])).toEqual([5, 7, 8]);
    expect(knockoutUnits([5, 0, 3])).toEqual([3, 0, 5]);
    expect(knockoutUnits([0, 4])).toEqual([0, 1]);
    expect(knockoutChances([])).toEqual([]);
    expect(knockoutChances(new Array(17).fill(1))).toEqual([]);
  });

  it("simulated games agree with the exact odds", () => {
    const games = 6000;
    const counts = simulateKnockout([5, 3, 2, 0], games, seededRandom(11));
    expect(counts[3]).toBe(0);
    expect(Math.abs(counts[0] / games - 0.5)).toBeLessThan(0.03);
    expect(Math.abs(counts[1] / games - 0.3)).toBeLessThan(0.03);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(games);
    expect(simulateKnockout([0, 0], 5)).toEqual([0, 0]);
  });
});

describe("fairness check and spin counts", () => {
  it("counts every spin and flags a share outside the usual spread", () => {
    const counts = simulateSpins([1, 2, 1, 0], 8000, seededRandom(3));
    expect(counts.reduce((a, b) => a + b, 0)).toBe(8000);
    const report = fairnessReport([1, 2, 1, 0], counts);
    expect(report.map((r) => r.expected)).toEqual([0.25, 0.5, 0.25, 0]);
    expect(report.every((r) => r.inRange)).toBe(true);
    const rigged = fairnessReport([1, 1], [5300, 4700]);
    expect(rigged.map((r) => r.inRange)).toEqual([false, false]);
    // 1.96 · sqrt(0.25 / 10000) = 0.0098
    expect(rigged[0].high).toBeCloseTo(0.5098, 6);
    expect(rigged[0].low).toBeCloseTo(0.4902, 6);
    expect(fairnessReport([1], [0])).toEqual([]);
    expect(simulateSpins([0], 10)).toEqual([0]);
  });

  it("matches textbook values", () => {
    expect(atLeastOnce(1 / 6, 4)).toBeCloseTo(0.5177, 4); // de Méré's bet
    expect(atLeastOnce(0.01, 100)).toBeCloseTo(0.634, 3);
    expect(spinsFor(0.01, 0.5)).toBe(69);
    expect(spinsFor(0.01, 0.95)).toBe(299);
    expect(spinsFor(0.5, 0.5)).toBe(1);
    expect(spinsFor(1, 0.95)).toBe(1);
    expect(spinsFor(0, 0.95)).toBe(Number.POSITIVE_INFINITY);
    expect(spinsUntilAll(6)).toBeCloseTo(14.7, 10);
    expect(spinsUntilAll(1)).toBe(1);
  });
});

describe("links, history and templates", () => {
  it("wheelQuery round-trips everything and stays short by default", () => {
    const state = {
      entries: ["Кружка *3", "Приз | 5%"],
      mode: "stock" as const,
      title: "Розыгрыш & призы",
      seconds: 12,
      colors: ["#ff0000", "#00ff00"],
    };
    expect(readWheelQuery(wheelQuery(state))).toEqual(state);
    expect(wheelQuery({ entries: ["a", "b"], mode: "keep", seconds: 5 })).toBe("w=YQpi");
    expect(wheelQuery({})).toBe("");
  });

  it("old links (w only) still open, junk falls back to the defaults", () => {
    expect(readWheelQuery("?w=YQpi").entries).toEqual(["a", "b"]);
    expect(readWheelQuery("w=!!!&m=rigged&s=abc&c=zzz")).toEqual({
      entries: [],
      mode: "keep",
      title: "",
      seconds: 5,
      colors: [],
    });
    expect(readWheelQuery("s=9999").seconds).toBe(60);
    expect(readWheelQuery("s=0.2").seconds).toBe(1);
  });

  it("links keep the chance of a label that fills the whole line", () => {
    const line = `${"я".repeat(MAX_LABEL_LENGTH)} *3`;
    expect(decodeWheel(encodeWheel([line]))).toEqual([line]);
  });

  it("historyCsv quotes separators and defuses formulas", () => {
    const at = new Date(2026, 10, 24, 9, 5, 7).getTime();
    const csv = historyCsv(
      [
        { label: 'A;"B"', at, kind: "win" },
        { label: "=SUM(1)", at, kind: "out" },
      ],
      ["№", "Вариант", "Итог", "Время"],
      { win: "выпал", out: "выбыл", last: "победил" },
    );
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split("\r\n")).toEqual([
      "№;Вариант;Итог;Время",
      '1;"A;""B""";выпал;2026-11-24 09:05:07',
      "2;'=SUM(1);выбыл;2026-11-24 09:05:07",
      "",
    ]);
  });

  it("historyCsv with commas for English Excel: only what contains a comma is quoted", () => {
    const at = new Date(2026, 10, 24, 9, 5, 7).getTime();
    const csv = historyCsv(
      [
        { label: "Smith, John", at, kind: "win" },
        { label: "a;b", at, kind: "last" },
      ],
      ["#", "Entry", "Result", "Time"],
      { win: "won", out: "out", last: "last one standing" },
      ",",
    );
    expect(csv.slice(1).split("\r\n")).toEqual([
      "#,Entry,Result,Time",
      '1,"Smith, John",won,2026-11-24 09:05:07',
      "2,a;b,last one standing,2026-11-24 09:05:07",
      "",
    ]);
  });

  it("every template is a playable wheel, percentages add up to 100", () => {
    for (const lang of ["ru", "en"] as const) {
      const ids = new Set<string>();
      for (const t of wheelTemplates(lang)) {
        ids.add(t.id);
        const { entries, duplicates, truncated } = parseWheel(t.lines.join("\n"));
        expect(entries.length).toBeGreaterThan(1);
        expect(duplicates + truncated).toBe(0);
        expect(resolveWeights(entries).note).toBe("exact");
        expect(WHEEL_MODES).toContain(t.mode);
      }
      expect(ids.size).toBe(wheelTemplates(lang).length);
    }
    expect(wheelTemplates("ru").find((t) => t.id === "letters")?.lines).toHaveLength(28);
  });
});
