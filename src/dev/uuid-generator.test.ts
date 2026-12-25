import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptedRandom, seededRandom } from "../_random.js";
import { MAX_UUIDS, MIN_UUIDS, formatUuid, generateUuids, uuidV7Time } from "./uuid-generator.js";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("generateUuids", () => {
  it("produces RFC 4122 v4 strings (version nibble 4, variant 8/9/a/b)", () => {
    const { uuids } = generateUuids(50, false);
    expect(uuids).toHaveLength(50);
    for (const u of uuids) expect(u).toMatch(V4);
    expect(new Set(uuids).size).toBe(50);
  });

  it("uppercases when asked", () => {
    const [u] = generateUuids(1, true).uuids;
    expect(u).toBe(u.toUpperCase());
    expect(u.toLowerCase()).toMatch(V4);
  });

  it("is deterministic given the random source (all-zero and max)", () => {
    const fill = (value: number) =>
      vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(((arr: Uint8Array) => {
        arr.fill(value);
        return arr;
      }) as typeof crypto.getRandomValues);
    fill(0);
    expect(generateUuids(1, false).uuids[0]).toBe("00000000-0000-4000-8000-000000000000");
    fill(0xff);
    expect(generateUuids(1, false).uuids[0]).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("clamps the count to MIN_UUIDS..MAX_UUIDS, flags it, and handles junk", () => {
    expect([MIN_UUIDS, MAX_UUIDS]).toEqual([1, 10_000]);
    expect(generateUuids(0, false)).toMatchObject({ clamped: true });
    expect(generateUuids(0, false).uuids).toHaveLength(1);
    expect(generateUuids(-5, false).uuids).toHaveLength(1);
    expect(generateUuids(Number.NaN, false).uuids).toHaveLength(1);
    expect(generateUuids(2.9, false)).toMatchObject({ clamped: true });
    expect(generateUuids(2.9, false).uuids).toHaveLength(2);
    // Regression: 500 used to be cut to 100; now it is generated in full.
    expect(generateUuids(500, false)).toMatchObject({ clamped: false });
    expect(generateUuids(500, false).uuids).toHaveLength(500);
    expect(generateUuids(10_000, false).uuids).toHaveLength(10_000);
    expect(generateUuids(10_001, false).uuids).toHaveLength(10_000);
    expect(generateUuids(10_001, false).clamped).toBe(true);
    expect(generateUuids(5, false)).toMatchObject({ clamped: false, error: "" });
  });

  it("uses an injected source, big-endian per word", () => {
    const rng = scriptedRandom([0x01234567, 0x89abcdef, 0x01234567, 0x89abcdef]);
    expect(generateUuids(1, false, { rng }).uuids[0]).toBe("01234567-89ab-4def-8123-456789abcdef");
    const a = generateUuids(3, false, { rng: seededRandom(9) }).uuids;
    expect(generateUuids(3, false, { rng: seededRandom(9) }).uuids).toEqual(a);
    for (const u of a) expect(u).toMatch(V4);
  });

  it("reports missing Web Crypto instead of throwing", () => {
    vi.stubGlobal("crypto", undefined);
    expect(generateUuids(2, false)).toEqual({
      uuids: [],
      clamped: false,
      error: "no-secure-random",
    });
  });

  it("does not derive UUIDs from Math.random", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const [u] = generateUuids(1, false).uuids;
    expect(u).not.toBe("00000000-0000-4000-8000-000000000000");
  });
});

describe("version 7", () => {
  const T = Date.UTC(2026, 11, 24, 9, 0, 0, 123);

  it("puts the Unix time in milliseconds first, then version 7 and the variant", () => {
    const [u] = generateUuids(1, false, { version: 7, now: () => T }).uuids;
    expect(u).toMatch(V7);
    expect(u.slice(0, 13).replace("-", "")).toBe(T.toString(16).padStart(12, "0"));
    expect(uuidV7Time(u)).toBe(T);
  });

  it("lays out a known source exactly (RFC 9562 field order)", () => {
    const rng = () => 0xffffffff;
    const [u] = generateUuids(1, false, { version: 7, now: () => 0x017f22e279b0, rng }).uuids;
    expect(u).toBe("017f22e2-79b0-7fff-bfff-ffffffffffff");
  });

  it("keeps a batch strictly increasing within one millisecond and when the clock steps back", () => {
    const times = [T, T, T, T - 5, T - 5, T + 1, T + 1];
    let i = 0;
    const now = () => times[Math.min(i++, times.length - 1)];
    const { uuids } = generateUuids(times.length, false, { version: 7, now });
    for (const u of uuids) expect(u).toMatch(V7);
    expect([...uuids].sort()).toEqual(uuids);
    expect(new Set(uuids).size).toBe(uuids.length);
    expect(uuids.map((u) => uuidV7Time(u))).toEqual([T, T, T, T, T, T + 1, T + 1]);
  });

  it("stays sorted and unique over a full batch on a frozen clock", () => {
    const { uuids } = generateUuids(MAX_UUIDS, false, { version: 7, now: () => T });
    expect(uuids).toHaveLength(MAX_UUIDS);
    expect([...uuids].sort()).toEqual(uuids);
    expect(new Set(uuids).size).toBe(MAX_UUIDS);
  });

  it("moves to the next millisecond when the random bits run out", () => {
    const rng = () => 0xffffffff;
    const { uuids } = generateUuids(2, false, { version: 7, now: () => T, rng });
    expect(uuidV7Time(uuids[0])).toBe(T);
    expect(uuidV7Time(uuids[1])).toBe(T + 1);
    expect(uuids[1] > uuids[0]).toBe(true);
  });

  it("is deterministic with a seeded source and a fixed clock", () => {
    const run = () => generateUuids(5, false, { version: 7, now: () => T, rng: seededRandom(3) });
    expect(run().uuids).toEqual(run().uuids);
  });

  it("v4 is still the default and is not time-ordered", () => {
    const [u] = generateUuids(1, false, { now: () => T }).uuids;
    expect(u).toMatch(V4);
    expect(uuidV7Time(u)).toBeNull();
  });
});

describe("written form", () => {
  it("drops the dashes when asked, in either version and case", () => {
    const v4 = generateUuids(3, false, { hyphens: false }).uuids;
    for (const u of v4) expect(u).toMatch(/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
    const [v7] = generateUuids(1, false, { version: 7, hyphens: false, uppercase: true }).uuids;
    expect(v7).toMatch(/^[0-9A-F]{12}7[0-9A-F]{3}[89AB][0-9A-F]{15}$/);
    expect(uuidV7Time(v7)).not.toBeNull();
  });

  it("formatUuid rewrites one value both ways without generating a new one", () => {
    const u = "0190b6a2-3c4d-7e8f-9a0b-1c2d3e4f5a6b";
    expect(formatUuid(u)).toBe(u);
    expect(formatUuid(u, { uppercase: true })).toBe("0190B6A2-3C4D-7E8F-9A0B-1C2D3E4F5A6B");
    expect(formatUuid(u, { hyphens: false })).toBe("0190b6a23c4d7e8f9a0b1c2d3e4f5a6b");
    expect(formatUuid(u, { uppercase: true, hyphens: false })).toBe(
      "0190B6A23C4D7E8F9A0B1C2D3E4F5A6B",
    );
  });

  it("uuidV7Time rejects other versions and junk", () => {
    expect(uuidV7Time("not a uuid")).toBeNull();
    expect(uuidV7Time("0190b6a2-3c4d-4e8f-9a0b-1c2d3e4f5a6b")).toBeNull();
    expect(uuidV7Time("0190b6a2-3c4d-7e8f-ca0b-1c2d3e4f5a6b")).toBeNull();
    expect(uuidV7Time("0190B6A23C4D7E8F9A0B1C2D3E4F5A6B")).toBe(0x0190b6a23c4d);
  });
});
