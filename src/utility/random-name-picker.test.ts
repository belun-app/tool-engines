import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptedRandom, seededRandom } from "../_random.js";
import {
  SANTA_MAX,
  decodeSantaCard,
  drawSecretSanta,
  encodeSantaCard,
  hatDrawSuccess,
  parseExclusions,
  parseNames,
  pickNames,
  uniqueNames,
} from "./random-name-picker.js";

function stubUint32(values: number[]) {
  let i = 0;
  return vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(((arr: Uint32Array) => {
    for (let k = 0; k < arr.length; k++) arr[k] = values[i++ % values.length];
    return arr;
  }) as typeof crypto.getRandomValues);
}

afterEach(() => vi.restoreAllMocks());

describe("parseNames", () => {
  it("splits on LF and CRLF, trims and drops blank lines", () => {
    expect(parseNames("  Alice \r\n\nBob\n   \nАнна\n")).toEqual(["Alice", "Bob", "Анна"]);
  });

  it("returns [] for empty or non-string input", () => {
    expect(parseNames("")).toEqual([]);
    expect(parseNames(42 as unknown as string)).toEqual([]);
  });

  it("keeps duplicates and commas inside a line", () => {
    expect(parseNames("Smith, John\nSmith, John")).toEqual(["Smith, John", "Smith, John"]);
  });
});

describe("pickNames", () => {
  const names = ["Alice", "Bob", "Carol", "Dave"];

  it("draws with a partial Fisher–Yates shuffle", () => {
    // i=0: j = 0 + (2 % 4) = 2 -> swap 0,2 -> [2,1,0,3]; i=1: j = 1 + (0 % 3) = 1 -> no swap
    stubUint32([2, 0]);
    expect(pickNames(names, 2)).toEqual({
      winners: ["Carol", "Bob"],
      remaining: ["Alice", "Dave"],
      total: 4,
    });
  });

  it("rejects random words from the biased tail", () => {
    // first draw over 4: limit = 2^32 (4 divides it) -> none rejected; over 3: limit = 4294967295
    const spy = stubUint32([1, 4_294_967_295, 2]);
    const r = pickNames(names, 2);
    // i=0: j = 1 -> [1,0,2,3]; i=1: 4294967295 rejected, then 2 % 3 = 2 -> j = 3 -> [1,3,2,0]
    expect(r.winners).toEqual(["Bob", "Dave"]);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("caps the count at the list size and keeps the remaining order", () => {
    const r = pickNames(names, 10);
    expect(r.winners).toHaveLength(4);
    expect([...r.winners].sort()).toEqual([...names].sort());
    expect(r.remaining).toEqual([]);
  });

  it("returns no winners for an empty list or a non-positive count", () => {
    expect(pickNames([], 3)).toEqual({ winners: [], remaining: [], total: 0 });
    expect(pickNames(names, 0)).toEqual({ winners: [], remaining: names, total: 4 });
    expect(pickNames(names, Number.NaN).winners).toEqual([]);
    expect(pickNames(null as unknown as string[], 1).total).toBe(0);
  });

  it("filters empty strings and non-strings out of the list", () => {
    const r = pickNames(["A", "", 5 as unknown as string, "B"], 1);
    expect(r.total).toBe(2);
  });

  it("never picks the same entry twice and partitions the list (real randomness)", () => {
    for (let k = 0; k < 20; k++) {
      const r = pickNames(names, 2);
      expect(new Set(r.winners).size).toBe(2);
      expect([...r.winners, ...r.remaining].sort()).toEqual([...names].sort());
    }
  });

  it("gives every name a chance to win (1 200 draws)", () => {
    const wins = new Map<string, number>();
    for (let k = 0; k < 1200; k++) {
      const w = pickNames(names, 1).winners[0];
      wins.set(w, (wins.get(w) ?? 0) + 1);
    }
    // expected 300 each; 150..450 is > 10 sigma wide
    for (const n of names) {
      expect(wins.get(n)).toBeGreaterThan(150);
      expect(wins.get(n)).toBeLessThan(450);
    }
  });
});

describe("pickNames randomness", () => {
  const names = ["Alice", "Bob", "Carol", "Dave"];

  it("uses an injected source and is reproducible with a seed", () => {
    expect(pickNames(names, 1, { rng: scriptedRandom([3]) }).winners).toEqual(["Dave"]);
    const a = pickNames(names, 3, { rng: seededRandom(8) });
    expect(pickNames(names, 3, { rng: seededRandom(8) })).toEqual(a);
  });

  it("rejects biased words instead of wrapping them", () => {
    // 2^32 % 3 = 1: the single top word 2^32 - 1 is rejected for a 3-name list.
    const r = pickNames(["a", "b", "c"], 1, { rng: scriptedRandom([2 ** 32 - 1, 2]) });
    expect(r.winners).toEqual(["c"]);
  });

  it("reports missing Web Crypto instead of throwing", () => {
    vi.stubGlobal("crypto", undefined);
    expect(pickNames(names, 2)).toEqual({
      winners: [],
      remaining: names,
      total: 4,
      error: "no-secure-random",
    });
  });
});

describe("uniqueNames", () => {
  it("keeps one entry per person: case, leading @ and extra spaces ignored", () => {
    expect(
      uniqueNames(["@Anna_K", "Boris", "anna_k", "Anna_K ", "boris", "Vera  Li", "vera li"]),
    ).toEqual({
      names: ["@Anna_K", "Boris", "Vera  Li"],
      removed: 4,
    });
  });

  it("skips blanks and non-strings without counting them as removed", () => {
    expect(uniqueNames(["A", "", "  ", 5 as unknown as string, "a"])).toEqual({
      names: ["A"],
      removed: 1,
    });
    expect(uniqueNames(null as unknown as string[])).toEqual({ names: [], removed: 0 });
  });
});

describe("parseExclusions", () => {
  it("reads groups split by dashes, commas, plus and ampersand", () => {
    expect(
      parseExclusions("Анна — Борис\nVera, Gleb, Dasha\nEgor + Zhenya\nIlya & Katya\nLev - Mila"),
    ).toEqual([
      ["Анна", "Борис"],
      ["Vera", "Gleb", "Dasha"],
      ["Egor", "Zhenya"],
      ["Ilya", "Katya"],
      ["Lev", "Mila"],
    ]);
  });

  it("splits on slash, «и» and «and», keeps hyphenated names whole", () => {
    expect(
      parseExclusions("Анна / Борис\nВера и Глеб\nAnn and Bob\nАнна-Мария — Пётр\n\n"),
    ).toEqual([
      ["Анна", "Борис"],
      ["Вера", "Глеб"],
      ["Ann", "Bob"],
      ["Анна-Мария", "Пётр"],
    ]);
    expect(parseExclusions(7 as unknown as string)).toEqual([]);
  });

  it("keeps a line it cannot split as one name, so the draw reports it", () => {
    expect(parseExclusions("Анна-Борис\nAnna Boris")).toEqual([["Анна-Борис"], ["Anna Boris"]]);
    const r = drawSecretSanta(["Анна", "Борис", "Вера"], { groups: parseExclusions("Анна-Борис") });
    expect(r).toEqual({ pairs: [], error: "unknown-name", name: "Анна-Борис" });
  });
});

describe("drawSecretSanta", () => {
  const people = ["Anna", "Boris", "Vera", "Gleb", "Dasha", "Egor"];

  function check(
    pairs: { giver: string; receiver: string }[],
    names: string[],
    groups: string[][] = [],
  ) {
    expect(pairs.map((p) => p.giver)).toEqual(names);
    expect([...pairs.map((p) => p.receiver)].sort()).toEqual([...names].sort());
    for (const p of pairs) {
      expect(p.receiver).not.toBe(p.giver);
      for (const g of groups) expect(g.includes(p.giver) && g.includes(p.receiver)).toBe(false);
    }
  }

  it("gives everyone one recipient, never themselves (real randomness)", () => {
    for (let k = 0; k < 200; k++) {
      const r = drawSecretSanta(people);
      expect(r.error).toBeUndefined();
      check(r.pairs, people);
    }
  });

  it("keeps couples apart", () => {
    const groups = [
      ["Anna", "Boris"],
      ["Vera", "Gleb"],
    ];
    for (let k = 0; k < 200; k++) check(drawSecretSanta(people, { groups }).pairs, people, groups);
  });

  it("is uniform over all valid assignments (3 people: two cycles, 3 000 draws)", () => {
    const counts = new Map<string, number>();
    for (let k = 0; k < 3000; k++) {
      const key = drawSecretSanta(["A", "B", "C"])
        .pairs.map((p) => p.receiver)
        .join("");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual(["BCA", "CAB"]);
    for (const v of counts.values()) {
      expect(v).toBeGreaterThan(1200);
      expect(v).toBeLessThan(1800);
    }
  });

  it("finds the only valid assignment of a tightly constrained list", () => {
    // 4 people, two couples: A,B must give to C,D and C,D to A,B.
    const groups = [
      ["A", "B"],
      ["C", "D"],
    ];
    for (let k = 0; k < 50; k++)
      check(drawSecretSanta(["A", "B", "C", "D"], { groups }).pairs, ["A", "B", "C", "D"], groups);
  });

  it("falls back to a valid matching when random tries keep failing", () => {
    // A scripted source that always returns 0 makes every Fisher–Yates shuffle the same
    // rotation; the fallback must still return a valid assignment.
    const groups = [["P1", "P2", "P3"]];
    const names = ["P1", "P2", "P3", "Q1", "Q2", "Q3"];
    const r = drawSecretSanta(names, { groups, rng: () => 0 });
    expect(r.error).toBeUndefined();
    check(r.pairs, names, groups);
  });

  it("reports impossible lists", () => {
    expect(drawSecretSanta(["A", "B", "C"], { groups: [["A", "B"]] }).error).toBe("impossible");
    expect(drawSecretSanta(people, { groups: [["Anna", "Boris", "Vera", "Gleb"]] }).error).toBe(
      "impossible",
    );
  });

  it("reports too few, too many, duplicates and unknown names", () => {
    expect(drawSecretSanta(["A", "B"]).error).toBe("too-few");
    expect(drawSecretSanta(Array.from({ length: SANTA_MAX + 1 }, (_, i) => `P${i}`)).error).toBe(
      "too-many",
    );
    expect(drawSecretSanta(["Anna", "Boris", "anna "])).toEqual({
      pairs: [],
      error: "duplicate",
      name: "anna",
    });
    expect(drawSecretSanta(people, { groups: [["Anna", "Zoe"]] })).toEqual({
      pairs: [],
      error: "unknown-name",
      name: "Zoe",
    });
  });

  it("matches exclusion names case-insensitively", () => {
    const groups = [["anna", "BORIS"]];
    for (let k = 0; k < 50; k++)
      check(drawSecretSanta(people, { groups }).pairs, people, [["Anna", "Boris"]]);
  });

  it("handles the maximum list size quickly", () => {
    const names = Array.from({ length: SANTA_MAX }, (_, i) => `P${i}`);
    const t = performance.now();
    check(drawSecretSanta(names, { rng: seededRandom(3) }).pairs, names);
    expect(performance.now() - t).toBeLessThan(2000);
  });

  it("is reproducible with a seed and reports missing Web Crypto", () => {
    expect(drawSecretSanta(people, { rng: seededRandom(5) })).toEqual(
      drawSecretSanta(people, { rng: seededRandom(5) }),
    );
    vi.stubGlobal("crypto", undefined);
    expect(drawSecretSanta(people).error).toBe("no-secure-random");
  });
});

describe("Santa links", () => {
  it("round-trips Cyrillic, emoji and a note", () => {
    const card = { giver: "Анна", receiver: "Борис 🎄", note: "до 1 500 ₽, обмен 27 декабря" };
    const code = encodeSantaCard(card);
    expect(code).toMatch(/^1\.[A-Za-z0-9_-]+$/);
    expect(code).not.toContain("Борис");
    expect(decodeSantaCard(code)).toEqual(card);
  });

  it("cuts long names and notes", () => {
    const d = decodeSantaCard(
      encodeSantaCard({ giver: "x".repeat(150), receiver: "y", note: "z".repeat(400) }),
    );
    expect(d?.giver).toHaveLength(100);
    expect(d?.note).toHaveLength(300);
  });

  it("rejects anything that is not a card", () => {
    const bad = (json: string) => `1.${Buffer.from(json).toString("base64url")}`;
    for (const code of [
      "",
      "2.abc",
      "1.***",
      "1.",
      bad("{}"),
      bad('["a","b"]'),
      bad('["a","b",3]'),
      bad('["","b",""]'),
      bad(`["${"a".repeat(101)}","b",""]`),
      `1.${Buffer.from([0xff, 0xfe]).toString("base64url")}`,
      42 as unknown as string,
    ]) {
      expect(decodeSantaCard(code)).toBeNull();
    }
  });
});

describe("hatDrawSuccess", () => {
  it("equals derangements over n! for small n", () => {
    // D(n): 0, 1, 2, 9, 44, 265
    const fact = [1, 1, 2, 6, 24, 120, 720];
    const d = [1, 0, 1, 2, 9, 44, 265];
    for (let n = 1; n <= 6; n++) expect(hatDrawSuccess(n)).toBeCloseTo(d[n] / fact[n], 12);
  });

  it("tends to 1/e and rejects bad input", () => {
    expect(hatDrawSuccess(20)).toBeCloseTo(1 / Math.E, 12);
    expect(hatDrawSuccess(0)).toBe(0);
    expect(hatDrawSuccess(2.5)).toBe(0);
  });
});

describe("Santa draw speed and link cuts", () => {
  it("teams that give only outside the team: valid and fast", () => {
    const names = Array.from({ length: 30 }, (_, i) => `P${i}`);
    const groups = [names.slice(0, 10), names.slice(10, 20), names.slice(20)];
    // Seeded: with a random draw, both the result and the time it takes varied run to run.
    const t = performance.now();
    const r = drawSecretSanta(names, { groups, rng: seededRandom(7) });
    expect(performance.now() - t).toBeLessThan(1000);
    expect(r.error).toBeUndefined();
    for (const p of r.pairs) {
      const team = groups.find((g) => g.includes(p.giver));
      expect(team?.includes(p.receiver)).toBe(false);
    }
  });

  it("does not split an emoji at the length limit", () => {
    const giver = `${"a".repeat(99)}🎄`;
    const d = decodeSantaCard(encodeSantaCard({ giver, receiver: "b", note: "" }));
    expect(d?.giver).toBe("a".repeat(99));
  });
});

describe("half-typed exclusion lines", () => {
  const people = ["Anna", "Boris", "Vera", "Gleb"];
  it("a line with one person is an error, not silently ignored", () => {
    expect(drawSecretSanta(people, { groups: parseExclusions("Anna —") })).toEqual({
      pairs: [],
      error: "lonely",
      name: "Anna",
    });
    expect(drawSecretSanta(people, { groups: parseExclusions("Anna — anna") }).error).toBe(
      "lonely",
    );
  });
});
