import { describe, expect, it } from "vitest";
import {
  CLOUD_PALETTES,
  CLOUD_SHAPES,
  type CloudLayoutOptions,
  type CloudOptions,
  STOP_LANGUAGES,
  STOP_LISTS,
  buildCloud,
  cleanAnswer,
  cloudFontSize,
  contrast,
  detectStopLanguages,
  formatWeightedList,
  layoutCloud,
  looksLikeWeightedList,
  maskFromCells,
  paletteColor,
  parseExclude,
  parseWeightedList,
  polygonArea,
  readableColor,
  requiredContrast,
  shapeAspect,
  shapeMask,
  shapeOutline,
  sizeShare,
  traceContours,
} from "./word-cloud-generator.js";

const EN: CloudOptions = { locale: "en-US" };
const pairs = (text: string, options: CloudOptions = {}) =>
  Object.fromEntries(buildCloud(text, { ...EN, ...options }).entries.map((e) => [e.word, e.count]));

describe("words", () => {
  it("counts words and leaves out function words of the language of the text", () => {
    const r = buildCloud("The cat saw the dog. A cat!", EN);
    expect(r.entries.map((e) => [e.word, e.count, e.weight])).toEqual([
      ["cat", 2, 1],
      ["dog", 1, 0.5],
      ["saw", 1, 0.5],
    ]);
    // the, the (the "A" is one letter)
    expect(r.stopped).toBe(2);
    expect(r.languages).toEqual(["en"]);
  });

  it("names only the languages whose words were dropped", () => {
    expect(buildCloud("cat dog", EN).languages).toEqual([]);
    expect(buildCloud("кот и пёс на окне the", EN).languages).toEqual(["en", "ru"]);
  });

  it("keeps names and abbreviations, not the capital of a sentence", () => {
    expect(pairs("Paste text. The NASA team met Microsoft. Paste again.")).toMatchObject({
      paste: 2,
      NASA: 1,
      Microsoft: 1,
      text: 1,
    });
    // Seen in lower case anywhere: lower case.
    expect(pairs("we like Apple and one apple")).toMatchObject({ apple: 2 });
    // A name that also opens a sentence keeps its capital.
    expect(pairs("Berlin grows. People like Berlin.")).toMatchObject({ Berlin: 2 });
  });

  it("reads a text in capitals as ordinary text", () => {
    expect(pairs("GREAT COFFEE GREAT STAFF")).toEqual({ great: 2, coffee: 1, staff: 1 });
  });

  it("changes letter case on request", () => {
    expect(pairs("NASA rocket", { letterCase: "lower" })).toEqual({ nasa: 1, rocket: 1 });
    expect(pairs("ёлка", { letterCase: "upper" })).toEqual({ ЁЛКА: 1 });
  });

  it("joins words with a tilde", () => {
    expect(pairs("New~York is near. New~York!")).toMatchObject({ "New York": 2 });
  });

  it("drops links and can drop numbers", () => {
    expect(pairs("see https://example.com/a?b=c and www.example.org/x cat")).toEqual({ cat: 1 });
    expect(pairs("cat 2024 1,234", { numbers: false })).toEqual({ cat: 1 });
    expect(pairs("cat 1,234")).toEqual({ cat: 1, "1,234": 1 });
  });

  it("leaves out what the user lists, with asterisks", () => {
    const text = "promo promotion sale resale cat";
    expect(pairs(text, { exclude: parseExclude("promo*, SALE") })).toEqual({ cat: 1, resale: 1 });
    expect(pairs(text, { exclude: parseExclude("*sale") })).toEqual({
      cat: 1,
      promo: 1,
      promotion: 1,
    });
    expect(pairs("ёлка кот", { exclude: parseExclude("елка") })).toEqual({ кот: 1 });
    expect(parseExclude("New York, tea", "phrases")).toEqual(["New York", "tea"]);
  });

  it("takes out single entries by key", () => {
    expect(pairs("Cat cat dog", { removed: new Set(["cat"]) })).toEqual({ dog: 1 });
  });

  it("joins word forms with a dictionary and shows the headword", () => {
    const stems = (w: string) => (/^доставк/.test(w) ? ["доставка"] : []);
    const r = buildCloud("доставку доставки доставка кот", { merge: stems, locale: "ru" });
    expect(r.entries[0]).toMatchObject({ word: "доставка", count: 3 });
    expect(r.entries[0].forms?.sort()).toEqual(["доставка", "доставки", "доставку"]);
    expect(r.entries[1].forms).toBeUndefined();
  });

  it("splits scripts written without spaces", () => {
    expect(pairs("我喜欢喝咖啡。咖啡很好喝。")).toMatchObject({ 咖啡: 2 });
  });
});

describe("phrases", () => {
  it("finds phrases of two and three words that repeat", () => {
    expect(
      pairs("Friendly staff, great coffee. Friendly staff and quiet. Great coffee!", {
        mode: "phrases",
      }),
    ).toEqual({ "friendly staff": 2, "great coffee": 2 });
  });

  it("shows a repeated triple once, without the pairs inside it", () => {
    expect(pairs("cost of living up. cost of living down", { mode: "phrases" })).toEqual({
      "cost of living": 2,
    });
  });

  it("does not run over punctuation or begin with a function word", () => {
    expect(pairs("cat, dog. cat, dog.", { mode: "phrases" })).toEqual({});
    expect(pairs("the cat the cat", { mode: "phrases" })).toEqual({});
  });
});

describe("lines", () => {
  it("adds up equal answers whatever their case, bullet and full stop", () => {
    expect(pairs("- Pizza.\n2) pizza\n“Pizza”\nSushi\n---\n\n", { mode: "lines" })).toEqual({
      Pizza: 3,
      Sushi: 1,
    });
  });

  it("splits at commas on request", () => {
    expect(pairs("Tacos, pizza\nPizza", { mode: "lines" })).toEqual({
      Pizza: 1,
      "Tacos, pizza": 1,
    });
    expect(pairs("Tacos, pizza\nPizza", { mode: "lines", splitCommas: true })).toEqual({
      pizza: 2,
      Tacos: 1,
    });
  });

  it("cuts a very long answer and cleans quickly", () => {
    const r = buildCloud("x".repeat(300), { mode: "lines" });
    expect([...r.entries[0].word]).toHaveLength(80);
    const t = performance.now();
    expect(cleanAnswer(`a${" ".repeat(100_000)}b`)).toBe("a b");
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("lists", () => {
  const items = (text: string) =>
    Object.fromEntries(parseWeightedList(text).items.map((i) => [i.word, i.weight]));

  it("reads the usual ways to write a word with a number", () => {
    expect(
      items(
        'coffee, 12\ntea: 3\nmilk\t4\n5 x juice\nwater (6)\n"New York, NY",7\nrice 8%\ncake = 1,234',
      ),
    ).toMatchObject({
      coffee: 12,
      tea: 3,
      milk: 4,
      juice: 5,
      water: 6,
      "New York, NY": 7,
      cake: 1234,
    });
    expect(items("a; 2,5")).toEqual({ a: 2.5 });
  });

  it("takes a number after a space only when the whole list is written so", () => {
    expect(items("apple 3\nWindows 11 5\npear 2")).toEqual({ apple: 3, "Windows 11": 5, pear: 2 });
    expect(items("Windows 11, 5\nWindows 10\npear, 2")).toEqual({
      "Windows 11": 5,
      "Windows 10": 1,
      pear: 2,
    });
  });

  it("skips the header, zeros and lone numbers, and says so", () => {
    const r = parseWeightedList("word,count\na,1\nb,0\n7\nc,2");
    expect(r.header).toBe(true);
    expect(r.items.map((i) => i.word)).toEqual(["a", "c"]);
    expect(r.skipped).toBe(2);
  });

  it("reads the sign of multiplication in both alphabets", () => {
    expect(items("3 x вода\n7 х сок\n2 Х чай\n4 × мёд\nкофе х 5\nхлеб × 6")).toEqual({
      вода: 3,
      сок: 7,
      чай: 2,
      мёд: 4,
      кофе: 5,
      хлеб: 6,
    });
  });

  it("reads a decimal comma after a space where the language writes it so", () => {
    const ru = (text: string) =>
      Object.fromEntries(
        parseWeightedList(text, { decimalComma: true }).items.map((i) => [i.word, i.weight]),
      );
    expect(ru("вода 2,5")).toEqual({ вода: 2.5 });
    expect(ru("вода 2,5\nсок 3\nчай 1,5")).toEqual({ вода: 2.5, сок: 3, чай: 1.5 });
    expect(ru("кофе, 12\nвода 2,5\nсок - 1,5\n2,5 х чай")).toEqual({
      кофе: 12,
      вода: 2.5,
      сок: 1.5,
      чай: 2.5,
    });
    expect(ru("кофе;1 234,5\nчай х 2,5")).toEqual({ кофе: 1234.5, чай: 2.5 });
    // Commas between the cells of a .csv, and the list the tool writes itself.
    expect(ru("Windows 10,5\nLinux,3")).toEqual({ "Windows 10": 5, Linux: 3 });
    expect(ru("Windows 10, 5\nLinux, 3")).toEqual({ "Windows 10": 5, Linux: 3 });
    expect(items("Windows 10,5")).toEqual({ "Windows 10": 5 });
    expect(pairs("вода 2,5\nсок 3\nчай 1", { mode: "list", decimalComma: true })).toEqual({
      сок: 3,
      вода: 2.5,
      чай: 1,
    });
  });

  it("skips negative numbers like zeros", () => {
    for (const line of [
      "minus,-4",
      "minus, -4",
      "minus;-4,5",
      "minus: −4",
      "minus\t-4",
      '"minus",-4',
      "minus = -1,234",
      "-4, minus",
      "-4 x minus",
      "-4",
    ]) {
      const r = parseWeightedList(`tea,3\n${line}\nmilk,2`);
      expect(r.items, line).toEqual([
        { word: "tea", weight: 3 },
        { word: "milk", weight: 2 },
      ]);
      expect(r.skipped, line).toBe(1);
    }
    expect(parseWeightedList("tea 5\ncoffee -4\nmilk 3")).toMatchObject({
      items: [
        { word: "tea", weight: 5 },
        { word: "milk", weight: 3 },
      ],
      skipped: 1,
    });
    // A dash between the word and the number is not a minus.
    expect(items("coffee - 12\ntea – 5\nmilk -3")).toEqual({ coffee: 12, tea: 5, milk: 3 });
  });

  it("adds up equal words and sorts by number", () => {
    expect(pairs("tea, 1\nTea, 2\ncoffee, 2", { mode: "list" })).toEqual({ tea: 3, coffee: 2 });
  });

  it("writes a list it reads back exactly", () => {
    const list = [
      { word: "New York, NY", count: 12 },
      { word: "Windows 11", count: 2.5 },
      { word: 'a "b"', count: 1 },
    ];
    expect(parseWeightedList(formatWeightedList(list)).items).toEqual(
      list.map(({ word, count }) => ({ word, weight: count })),
    );
  });

  it("recognises a pasted list and not prose", () => {
    expect(looksLikeWeightedList("a,1\nb,2\nc,3")).toBe(true);
    expect(looksLikeWeightedList("Hello there.\nIt was 5.\nOk")).toBe(false);
    expect(looksLikeWeightedList("a,1\nb,2")).toBe(false);
  });

  it("recognises a table with the names of its columns", () => {
    expect(looksLikeWeightedList("Word,Count\ncoffee,12\ntea,5\nmilk,3")).toBe(true);
    expect(looksLikeWeightedList("Слово;Частота\nкофе;12\nчай;5")).toBe(true);
    expect(looksLikeWeightedList("Word\tCount\ncoffee\t12\ntea\t5")).toBe(true);
    expect(looksLikeWeightedList('"Word","Count"\n"coffee",12\n"tea",5')).toBe(true);
    expect(looksLikeWeightedList("вода 2,5\nсок 3,5\nчай 1,5", { decimalComma: true })).toBe(true);
    expect(looksLikeWeightedList("We came late, as usual.\nIt was, 5\nok, 6")).toBe(false);
    expect(looksLikeWeightedList("Hello, there\nIt was fine\nok, 6")).toBe(false);
  });
});

describe("stop words", () => {
  it("are lower case, with straight apostrophes", () => {
    for (const lang of STOP_LANGUAGES) {
      expect(STOP_LISTS[lang].size, lang).toBeGreaterThan(80);
      for (const w of STOP_LISTS[lang]) expect(w).toBe(w.toLowerCase().replace(/’/g, "'"));
    }
  });

  it("detects the language, and stays with English when in doubt", () => {
    const of = (text: string) => detectStopLanguages(text.toLowerCase().split(/\s+/));
    expect(of("der hund und die katze sind nicht im haus weil der ball fehlt").latin).toBe("de");
    expect(of("el perro y los gatos no están en la casa porque es muy tarde").latin).toBe("es");
    expect(of("the die is cast and the war was not over").latin).toBe("en");
    expect(of("кошка не спит, бо їй не подобається дощ").cyrillic).toBe("uk");
    expect(of("кошка не спит потому что дождь").cyrillic).toBe("ru");
  });

  it("does not drop an English word that is a function word elsewhere", () => {
    expect(pairs("the war was long and the die was cast")).toMatchObject({ war: 1, die: 1 });
  });
});

const measure: CloudLayoutOptions["measure"] = (word, size) => ({
  left: 0,
  right: word.length * size * 0.56,
  ascent: size * 0.72,
  descent: size * 0.2,
});
const list = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    word: "abcdefghijkl".slice(0, 3 + (i % 8)),
    count: Math.ceil(60 / (i + 1)),
    weight: 1 / (i + 1),
  }));
const base: CloudLayoutOptions = { width: 900, height: 480, minFont: 13, maxFont: 86, measure };

const apart = (rects: Array<{ x: number; y: number; w: number; h: number }>) => {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const [a, b] = [rects[i], rects[j]];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      if (overlap) return false;
    }
  }
  return true;
};

describe("layout", () => {
  it("keeps every word inside each shape, apart from the others", () => {
    for (const shape of CLOUD_SHAPES) {
      const mask = shapeMask(shape, 900, 600);
      const r = layoutCloud(list(40), { ...base, height: 600, mask, rotation: "half", grow: true });
      expect(r.dropped, shape).toBe(0);
      expect(apart(r.placements), shape).toBe(true);
      for (const p of r.placements) {
        if (mask) expect(mask.inside(p.x, p.y, p.w, p.h), `${shape} ${p.word}`).toBe(true);
        expect(p.x >= 0 && p.y >= 0 && p.x + p.w <= 900 && p.y + p.h <= 600).toBe(true);
      }
    }
  });

  it("turns words upright with the baseline at the bottom right of the ink", () => {
    const r = layoutCloud(list(30), { ...base, rotation: "half" });
    const upright = r.placements.filter((p) => p.vertical);
    expect(upright.length).toBeGreaterThan(5);
    expect(r.placements[0].vertical).toBe(false);
    for (const p of upright) {
      expect(p.h).toBeCloseTo(p.word.length * p.fontSize * 0.56);
      expect(p.baseX).toBeCloseTo(p.x + p.fontSize * 0.72);
      expect(p.baseY).toBeCloseTo(p.y + p.h);
    }
    expect(layoutCloud(list(30), base).placements.some((p) => p.vertical)).toBe(false);
  });

  it("enlarges a short list on request", () => {
    const small = layoutCloud(list(4), base).placements[0].fontSize;
    expect(small).toBe(86);
    expect(layoutCloud(list(4), { ...base, grow: true }).placements[0].fontSize).toBeGreaterThan(
      86,
    );
  });

  it("repeats words in the room that is left, smaller and apart", () => {
    const mask = shapeMask("heart", 680, 630);
    const options = { ...base, width: 680, height: 630, mask, grow: true };
    const once = layoutCloud(list(12), options);
    const r = layoutCloud(list(12), { ...options, repeat: true });
    expect(r.placements.length).toBeGreaterThan(once.placements.length * 2);
    expect(r.placements.slice(0, 12)).toEqual(once.placements);
    expect(apart(r.placements)).toBe(true);
    const smallest = Math.min(...once.placements.map((p) => p.fontSize));
    for (const p of r.placements.slice(12)) {
      expect(p.fontSize).toBeLessThan(smallest);
      expect(mask?.inside(p.x, p.y, p.w, p.h)).toBe(true);
    }
  });

  it("turns counts into sizes by the chosen scale", () => {
    expect(sizeShare(25, 100)).toBe(0.5);
    expect(sizeShare(25, 100, "linear")).toBe(0.25);
    expect(sizeShare(25, 100, "log")).toBeCloseTo(Math.log(26) / Math.log(101));
    expect(sizeShare(0, 100)).toBe(0);
    expect(cloudFontSize(100, 100, 13, 86)).toBe(86);
    expect(cloudFontSize(25, 100, 13, 86)).toBe(50);
  });
});

describe("shapes", () => {
  it("fit the frame and have a sensible area", () => {
    for (const shape of CLOUD_SHAPES) {
      const outline = shapeOutline(shape, 800, 500);
      if (!outline) {
        expect(shape).toBe("rectangle");
        continue;
      }
      for (const p of outline) {
        expect(p.x >= 0 && p.x <= 800 && p.y >= 0 && p.y <= 500, shape).toBe(true);
      }
      const area = polygonArea(outline);
      expect(Math.abs((shapeMask(shape, 800, 500)?.area ?? 0) / area - 1), shape).toBeLessThan(
        0.02,
      );
    }
    expect(shapeAspect("rectangle")).toBe(0);
  });

  it("tell whether a rectangle is inside", () => {
    const circle = shapeMask("circle", 400, 400);
    expect(circle?.inside(180, 180, 40, 40)).toBe(true);
    expect(circle?.inside(2, 2, 40, 40)).toBe(false);
    expect(circle?.inside(380, 190, 60, 10)).toBe(false);
    expect(maskFromCells(new Uint8Array(9), 3, 3, 2)).toBeNull();
  });
});

describe("colours", () => {
  it("keep every palette readable on white and on dark, at any size", () => {
    for (const palette of Object.values(CLOUD_PALETTES)) {
      for (const color of palette) {
        for (const back of ["#ffffff", "#18181b", "#fef3c7", "#777777"]) {
          for (const size of [12, 40]) {
            const ratio = requiredContrast(size);
            expect(contrast(readableColor(color, back, ratio), back)).toBeGreaterThanOrEqual(ratio);
          }
        }
      }
    }
  });

  it("leave a readable colour alone and survive nonsense", () => {
    expect(readableColor("#0c4a6e", "#ffffff", 4.5)).toBe("#0c4a6e");
    expect(readableColor("nope", "#ffffff", 3)).toBe("#000000");
    expect(contrast("#000", "#fff")).toBeCloseTo(21);
  });

  it("go by word or by rank", () => {
    const p = ["a", "b"];
    expect([0, 1, 2, 3].map((i) => paletteColor(p, i, 4, "word"))).toEqual(["a", "b", "a", "b"]);
    expect([0, 1, 2, 3].map((i) => paletteColor(p, i, 4, "frequency"))).toEqual([
      "a",
      "a",
      "b",
      "b",
    ]);
  });
});

describe("letters as outlines", () => {
  const map = (w: number, h: number, value: (x: number, y: number) => number) =>
    Uint8Array.from({ length: w * h }, (_, i) => value(i % w, Math.floor(i / w)));
  /** Signed areas cancel out inside holes, like the even-odd fill. */
  const area = (points: ReadonlyArray<{ x: number; y: number }>) =>
    points.reduce((sum, p, i) => {
      const q = points[(i + 1) % points.length];
      return sum + (p.x * q.y - q.x * p.y) / 2;
    }, 0);
  const disc = (cx: number, cy: number, r: number) => (x: number, y: number) =>
    255 * Math.max(0, Math.min(1, r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5));

  it("follows the edge of a disc between the pixels", () => {
    const contours = traceContours(map(60, 60, disc(30, 30, 20)), 60, 60);
    expect(contours.length).toBe(1);
    for (const p of contours[0]) {
      expect(Math.abs(Math.hypot(p.x - 30, p.y - 30) - 20)).toBeLessThan(0.1);
    }
  });

  it("keeps the hole of a letter, with the opposite direction", () => {
    const outer = disc(30, 30, 20);
    const inner = disc(30, 30, 10);
    const contours = traceContours(
      map(60, 60, (x, y) => outer(x, y) - inner(x, y)),
      60,
      60,
      0.2,
    );
    expect(contours.length).toBe(2);
    const total = contours.reduce((sum, c) => sum + area(c), 0);
    expect(Math.abs(Math.abs(total) / (Math.PI * (400 - 100)) - 1)).toBeLessThan(0.02);
  });

  it("drops points that change nothing, and stays within the tolerance", () => {
    const pixels = map(60, 60, disc(30, 30, 20));
    const full = traceContours(pixels, 60, 60)[0];
    const short = traceContours(pixels, 60, 60, 0.2)[0];
    expect(short.length).toBeLessThan(full.length / 2);
    expect(Math.abs(area(short) / area(full) - 1)).toBeLessThan(0.02);
    const square = traceContours(
      map(20, 20, (x, y) => (x >= 5 && x < 15 && y >= 5 && y < 15 ? 255 : 0)),
      20,
      20,
      0.2,
    );
    expect(square.length).toBe(1);
    expect(square[0].length).toBeLessThanOrEqual(8);
    expect(Math.abs(Math.abs(area(square[0])) - 100)).toBeLessThan(1);
  });

  it("closes shapes at the border, separates diagonal pixels, survives an empty map", () => {
    expect(
      traceContours(
        map(4, 4, () => 255),
        4,
        4,
      ).length,
    ).toBe(1);
    expect(
      traceContours(
        map(4, 4, () => 0),
        4,
        4,
      ),
    ).toEqual([]);
    const diagonal = traceContours(
      map(4, 4, (x, y) => ((x === 1 && y === 1) || (x === 2 && y === 2) ? 200 : 0)),
      4,
      4,
    );
    expect(diagonal.length).toBe(2);
    const joined = traceContours(
      map(4, 4, (x, y) => (x === y && x > 0 && x < 3 ? 255 : 100)),
      4,
      4,
    );
    expect(joined.length).toBe(1);
  });
});
