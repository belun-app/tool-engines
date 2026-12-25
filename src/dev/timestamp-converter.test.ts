import { describe, expect, it } from "vitest";
import {
  type ConvertResult,
  autoUnit,
  convert,
  convertWallTime,
  formatOffset,
  formatRelativeEn,
  fromMs,
  humanDate,
  inUnit,
  isValidZone,
  isoInZone,
  isoUtc,
  relativeParts,
  rfc2822,
  splitNumber,
  toMs,
  zoneOffsetSeconds,
  zonedInstants,
} from "./timestamp-converter.js";

// The review ran on 2026-12-23; its examples are checked against that "now".
const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const S = 1_000_000_000n;

function ok(r: ConvertResult) {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r;
}
const seconds = (r: ConvertResult) => inUnit(ok(r).ns, "s");

describe("numbers: unit by size", () => {
  it("reads 10 digits as seconds, 13 as ms, 16 as µs, 19 as ns, all to the same instant", () => {
    const cases: [string, string][] = [
      ["1700000000", "s"],
      ["1700000000000", "ms"],
      ["1700000000000000", "us"],
      ["1700000000000000000", "ns"],
    ];
    for (const [input, unit] of cases) {
      const r = ok(convert(input));
      expect(r.reading, input).toMatchObject({ kind: "timestamp", unit, auto: true });
      expect(isoUtc(r.ns), input).toBe("2023-11-14T22:13:20.000Z");
    }
  });

  it("keeps every digit of a nanosecond stamp (a Number would round it)", () => {
    const r = ok(convert("1700000000123456789"));
    expect(isoUtc(r.ns)).toBe("2023-11-14T22:13:20.123456789Z");
    expect(inUnit(r.ns, "s")).toBe("1700000000");
    expect(inUnit(r.ns, "ms")).toBe("1700000000123");
    expect(inUnit(r.ns, "us")).toBe("1700000000123456");
    expect(inUnit(r.ns, "ns")).toBe("1700000000123456789");
    expect(isoUtc(ok(convert("1700000000123456")).ns)).toBe("2023-11-14T22:13:20.123456Z");
  });

  it("puts the borders where the date would pass 2286-11-20", () => {
    expect(autoUnit("10000000000")).toBe("s");
    expect(isoUtc(ok(convert("10000000000")).ns)).toBe("2286-11-20T17:46:40.000Z");
    expect(autoUnit("10000000001")).toBe("ms");
    expect(autoUnit("10000000000000")).toBe("ms");
    expect(autoUnit("10000000000001")).toBe("us");
    expect(autoUnit("10000000000000001")).toBe("ns");
    // a 12-digit millisecond value from 2000 is milliseconds
    expect(isoUtc(ok(convert("946684800000")).ns)).toBe("2000-01-01T00:00:00.000Z");
  });

  it("counts digits without leading zeros", () => {
    expect(ok(convert("0")).reading).toMatchObject({ unit: "s", digits: 1 });
    expect(ok(convert("-1700000000000")).reading).toMatchObject({ unit: "ms", digits: 13 });
  });

  it("follows a unit the caller sets", () => {
    const r = ok(convert("1700000000", { unit: "ms" }));
    expect(r.reading).toMatchObject({ unit: "ms", auto: false });
    expect(isoUtc(r.ns)).toBe("1970-01-20T16:13:20.000Z");
    expect(isoUtc(ok(convert("1700000000000", { unit: "s" })).ns)).toBe(
      "+055840-11-08T22:13:20.000Z",
    );
  });

  it("handles the epoch, negative stamps and fractions of a second", () => {
    expect(isoUtc(ok(convert("0")).ns)).toBe("1970-01-01T00:00:00.000Z");
    expect(isoUtc(ok(convert("-86400")).ns)).toBe("1969-12-31T00:00:00.000Z");
    expect(isoUtc(ok(convert("\u221286400")).ns)).toBe("1969-12-31T00:00:00.000Z");
    expect(isoUtc(ok(convert("1700000000.5")).ns)).toBe("2023-11-14T22:13:20.500Z");
    // -0.5 s is 1969-12-31T23:59:59.5, so its whole second is -1
    const half = ok(convert("-0.5")).ns;
    expect(inUnit(half, "s")).toBe("-1");
    expect(isoUtc(half)).toBe("1969-12-31T23:59:59.500Z");
  });
});

describe("numbers: what counts as a number", () => {
  it("drops spaces, underscores and thousands commas", () => {
    for (const input of [
      "1,700,000,000",
      "1 700 000 000",
      "1\u00a0700\u00a0000\u00a0000",
      "1_700_000_000",
      " 1700000000 ",
      "+1700000000",
    ]) {
      expect(seconds(convert(input)), input).toBe("1700000000");
    }
  });

  it("reads a single comma that is not grouping as a decimal comma", () => {
    expect(isoUtc(ok(convert("1700000000,25")).ns)).toBe("2023-11-14T22:13:20.250Z");
    expect(splitNumber("1,700,000,000.5")).toEqual({
      negative: false,
      int: "1700000000",
      frac: "5",
    });
  });

  it("refuses hex, exponents and other non-digits instead of guessing", () => {
    for (const input of [
      "0x10",
      "1e9",
      "1.7e9",
      "Infinity",
      "NaN",
      "12abc",
      "1.700.000",
      "1,70,0",
      "--5",
      "1,5,5",
    ]) {
      const r = convert(input);
      expect(r.ok, input).toBe(false);
      if (!r.ok) expect(r.error, input).toBe("unreadable");
    }
  });

  it("names empty and out-of-range input", () => {
    expect(convert("")).toEqual({ ok: false, error: "empty" });
    expect(convert("   ")).toEqual({ ok: false, error: "empty" });
    expect(convert(undefined)).toEqual({ ok: false, error: "empty" });
    expect(convert("8640000000001", { unit: "s" })).toEqual({ ok: false, error: "out-of-range" });
    expect(convert("99999999999999999999999999")).toEqual({ ok: false, error: "out-of-range" });
    expect(convert("1".repeat(80))).toEqual({ ok: false, error: "unreadable" });
    // the last second a JavaScript Date holds is still fine
    expect(isoUtc(ok(convert("8640000000000", { unit: "s" })).ns)).toBe(
      "+275760-09-13T00:00:00.000Z",
    );
  });

  it("accepts a Number argument", () => {
    expect(seconds(convert(1700000000))).toBe("1700000000");
  });
});

describe("dates", () => {
  it("reads ISO 8601 with Z or an offset", () => {
    expect(seconds(convert("2024-02-29T12:00:00Z"))).toBe("1709208000");
    expect(seconds(convert("2024-02-29T12:00:00+01:00"))).toBe("1709204400");
    expect(seconds(convert("2024-02-29T12:00:00+0100"))).toBe("1709204400");
    expect(seconds(convert("2024-02-29 12:00 UTC"))).toBe("1709208000");
    const r = ok(convert("2024-02-29T12:00:00.123456789+05:30"));
    expect(inUnit(r.ns, "s")).toBe("1709188200");
    expect(isoUtc(r.ns)).toBe("2024-02-29T06:30:00.123456789Z");
    expect(r.reading).toMatchObject({ kind: "date", offsetMinutes: 330, zone: null });
  });

  it("reads a date without an offset in the zone it is given, and says so", () => {
    // The review's case: 2024-02-29 12:00 in Warsaw is 11:00 UTC.
    const warsaw = ok(convert("2024-02-29 12:00", { zone: "Europe/Warsaw" }));
    expect(inUnit(warsaw.ns, "s")).toBe("1709204400");
    expect(warsaw.reading).toMatchObject({ kind: "date", zone: "Europe/Warsaw", gap: false });
    expect(seconds(convert("2024-02-29 12:00", { zone: "UTC" }))).toBe("1709208000");
    expect(seconds(convert("2024-02-29"))).toBe("1709164800");
  });

  it("reads RFC 2822 and the dotted Russian form", () => {
    expect(seconds(convert("Thu, 29 Feb 2024 12:00:00 +0000"))).toBe("1709208000");
    expect(seconds(convert("Tue, 14 Nov 2023 22:13:20 GMT"))).toBe("1700000000");
    const dotted = ok(convert("29.02.2024 12:00", { zone: "Europe/Moscow" }));
    expect(inUnit(dotted.ns, "s")).toBe("1709197200");
    expect(dotted.reading).toMatchObject({ format: "dotted", zone: "Europe/Moscow" });
    expect(seconds(convert("15.11.2023, 01:13:20", { zone: "Europe/Moscow" }))).toBe("1700000000");
  });

  it("refuses dates that do not exist and leap seconds", () => {
    expect(convert("2023-02-29")).toEqual({ ok: false, error: "bad-date" });
    expect(convert("2024-13-01")).toEqual({ ok: false, error: "bad-date" });
    expect(convert("31.04.2024")).toEqual({ ok: false, error: "bad-date" });
    expect(convert("2024-01-01T24:00:00Z")).toEqual({ ok: false, error: "bad-date" });
    expect(convert("2016-12-31T23:59:60Z")).toEqual({ ok: false, error: "leap-second" });
    expect(convert("2024-01-01 12:00", { zone: "Mars/Olympus" })).toEqual({
      ok: false,
      error: "bad-zone",
    });
    expect(convert("not a date")).toEqual({ ok: false, error: "unreadable" });
  });

  it("flags a skipped wall time and a repeated one", () => {
    // Warsaw, 2024-03-31: 02:00 CET jumps to 03:00 CEST.
    const gap = ok(convert("2024-03-31 02:30", { zone: "Europe/Warsaw" }));
    expect(gap.reading).toMatchObject({ gap: true });
    expect(isoUtc(gap.ns)).toBe("2024-03-31T01:30:00.000Z");
    // Warsaw, 2024-10-27: 03:00 CEST goes back to 02:00 CET, so 02:30 happens twice.
    const twice = ok(convert("2024-10-27 02:30", { zone: "Europe/Warsaw" }));
    expect(isoUtc(twice.ns)).toBe("2024-10-27T00:30:00.000Z");
    if (twice.reading.kind !== "date") throw new Error("date expected");
    expect(twice.reading.laterNs).not.toBeNull();
    expect(isoUtc(twice.reading.laterNs as bigint)).toBe("2024-10-27T01:30:00.000Z");
    expect(
      zonedInstants(
        { year: 2024, month: 7, day: 1, hour: 12, minute: 0, second: 0 },
        "Europe/Warsaw",
      ),
    ).toEqual([Date.UTC(2024, 6, 1, 10)]);
  });

  it("reads a date-and-time field value with seconds in a zone", () => {
    expect(seconds(convertWallTime("2024-02-29T12:00", "Europe/Warsaw"))).toBe("1709204400");
    expect(seconds(convertWallTime("2024-02-29T12:00:05", "UTC"))).toBe("1709208005");
    expect(convertWallTime("", "UTC")).toEqual({ ok: false, error: "empty" });
    expect(convertWallTime("garbage", "UTC")).toEqual({ ok: false, error: "unreadable" });
  });
});

describe("output formats", () => {
  const ns = 1_700_000_000n * S;

  it("writes ISO in UTC exactly like toISOString, far years included", () => {
    for (const ms of [
      0, -1, 1_700_000_000_123, -62_198_755_200_000, 253_402_300_800_000, -8.64e15, 8.64e15,
    ]) {
      expect(isoUtc(fromMs(ms)), String(ms)).toBe(new Date(ms).toISOString());
    }
  });

  it("writes ISO with the zone offset (M3: the zone is in the result)", () => {
    expect(isoInZone(ns, "Europe/Warsaw")).toBe("2023-11-14T23:13:20.000+01:00");
    expect(isoInZone(ns, "Asia/Kolkata")).toBe("2023-11-15T03:43:20.000+05:30");
    expect(isoInZone(ns, "America/New_York")).toBe("2023-11-14T17:13:20.000-05:00");
    expect(isoInZone(ns, "UTC")).toBe("2023-11-14T22:13:20.000Z");
  });

  it("writes RFC 2822 in UTC and in a zone, and nothing outside 1900–9999", () => {
    expect(rfc2822(ns)).toBe("Tue, 14 Nov 2023 22:13:20 +0000");
    expect(rfc2822(ns, "Europe/Warsaw")).toBe("Tue, 14 Nov 2023 23:13:20 +0100");
    expect(rfc2822(ns, "America/St_Johns")).toBe("Tue, 14 Nov 2023 18:43:20 -0330");
    expect(rfc2822(-3_000_000_000n * S)).toBe("");
  });

  it("reads era years from Intl for dates before year 1", () => {
    expect(zoneOffsetSeconds("Etc/GMT-3", Date.UTC(2000, 0, 1))).toBe(10800);
    const bc = new Date(0);
    bc.setUTCFullYear(-500, 0, 1);
    expect(zoneOffsetSeconds("Etc/GMT-3", bc.getTime())).toBe(10800);
  });

  it("formats offsets", () => {
    expect(formatOffset(0)).toBe("+00:00");
    expect(formatOffset(-12600)).toBe("-03:30");
    expect(formatOffset(5040)).toBe("+01:24");
    expect(formatOffset(3600, "")).toBe("+0100");
  });

  it("writes the date in words with the zone", () => {
    expect(humanDate(ns, "UTC", "en-US")).toContain("November 14, 2023");
    expect(humanDate(ns, "Europe/Moscow", "ru-RU")).toContain("15 ноября 2023");
  });

  it("knows valid zones", () => {
    expect(isValidZone("Europe/Warsaw")).toBe(true);
    expect(isValidZone("Mars/Olympus")).toBe(false);
    expect(isValidZone("")).toBe(false);
  });

  it("round-trips ms", () => {
    expect(toMs(fromMs(1_700_000_000_123))).toBe(1_700_000_000_123);
    expect(toMs(-1n)).toBe(-1);
  });
});

describe("relative time on the calendar", () => {
  it("does not say 'in 0 years' for a date 364 days ago", () => {
    // The review's input: 1766614811 = 2025-12-24T22:20:11Z, seen on 2026-12-23.
    expect(relativeParts(1_766_614_811_000, NOW)).toEqual({ value: -11, unit: "month" });
    for (let d = 360; d <= 364; d++) {
      const p = relativeParts(NOW - d * 86_400_000, NOW);
      expect(p.value, String(d)).toBeLessThan(0);
      expect(p.unit, String(d)).toBe("month");
    }
  });

  it("counts years on the calendar: 1970-01-01 is 56 years before 2026-12-23", () => {
    expect(relativeParts(0, NOW)).toEqual({ value: -56, unit: "year" });
    expect(relativeParts(Date.UTC(2025, 11, 23, 12), NOW)).toEqual({ value: -1, unit: "year" });
    expect(relativeParts(Date.UTC(2027, 11, 23, 11), NOW)).toEqual({ value: 11, unit: "month" });
    expect(relativeParts(Date.UTC(2027, 11, 23, 12), NOW)).toEqual({ value: 1, unit: "year" });
  });

  it("uses seconds to days below a month and never a zero unit", () => {
    expect(relativeParts(NOW - 90_000, NOW)).toEqual({ value: -1, unit: "minute" });
    expect(relativeParts(NOW + 7_200_000, NOW)).toEqual({ value: 2, unit: "hour" });
    expect(relativeParts(NOW - 3 * 86_400_000, NOW)).toEqual({ value: -3, unit: "day" });
    // Jan 31 -> Feb 28 is not a whole month yet
    expect(relativeParts(Date.UTC(2026, 0, 31), Date.UTC(2026, 1, 28))).toEqual({
      value: -28,
      unit: "day",
    });
    expect(relativeParts(NOW, NOW)).toEqual({ value: 0, unit: "second" });
    expect(relativeParts(NOW - 999, NOW)).toEqual({ value: 0, unit: "second" });
    for (let step = 1; step < 3000; step += 7) {
      const p = relativeParts(NOW - step * 3_600_000 * 7, NOW);
      expect(p.value, String(step)).not.toBe(0);
    }
  });

  it("has an English fallback", () => {
    expect(formatRelativeEn({ value: -11, unit: "month" })).toBe("11 months ago");
    expect(formatRelativeEn({ value: 1, unit: "day" })).toBe("in 1 day");
    expect(formatRelativeEn({ value: 0, unit: "second" })).toBe("now");
  });
});
