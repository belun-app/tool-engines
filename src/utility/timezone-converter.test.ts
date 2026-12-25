import { describe, expect, it } from "vitest";
import {
  CITIES,
  COMMON_TIMEZONES,
  LEGACY_ZONES,
  allPlaces,
  canonicalZone,
  convertToZones,
  decodeShare,
  encodeShare,
  findTransitions,
  formatDiff,
  formatOffset,
  getLocalTimeZone,
  getZoneOffsetMinutes,
  getZoneWallFields,
  hourGrid,
  isValidTimeZone,
  listZones,
  nextTransition,
  parseOffsetQuery,
  placeAbbreviation,
  placeByKey,
  placeCountry,
  placeForZone,
  placeName,
  prettyZoneName,
  resolveWallTime,
  runtimeZone,
  searchPlaces,
  workingOverlap,
  yearTransitions,
  zonedWallTimeToEpoch,
} from "./timezone-converter.js";

// Fixed instants (no real clock): 2024-07-04 12:00 UTC (northern summer) and 2024-01-15 12:00 UTC.
const JULY = Date.UTC(2024, 6, 4, 12, 0);
const JAN = Date.UTC(2024, 0, 15, 12, 0);

describe("isValidTimeZone / getLocalTimeZone / CITIES", () => {
  it("accepts IANA ids and rejects junk", () => {
    expect(isValidTimeZone("Europe/Minsk")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });

  it("every city has a valid, current zone, a unique key and both names", () => {
    for (const c of CITIES) {
      expect(isValidTimeZone(c.zone), c.key).toBe(true);
      expect(canonicalZone(c.zone), c.key).toBe(c.zone);
      expect(c.en && c.ru, c.key).toBeTruthy();
    }
    expect(new Set(CITIES.map((c) => c.key)).size).toBe(CITIES.length);
  });

  it("returns some valid local zone", () => {
    expect(isValidTimeZone(getLocalTimeZone())).toBe(true);
  });
});

describe("getZoneOffsetMinutes", () => {
  it("knows DST and half/quarter-hour zones", () => {
    expect(getZoneOffsetMinutes("UTC", JULY)).toBe(0);
    expect(getZoneOffsetMinutes("America/New_York", JULY)).toBe(-240); // EDT
    expect(getZoneOffsetMinutes("America/New_York", JAN)).toBe(-300); // EST
    expect(getZoneOffsetMinutes("Europe/London", JULY)).toBe(60); // BST
    expect(getZoneOffsetMinutes("Europe/London", JAN)).toBe(0);
    expect(getZoneOffsetMinutes("Australia/Sydney", JULY)).toBe(600); // AEST (southern winter)
    expect(getZoneOffsetMinutes("Australia/Sydney", JAN)).toBe(660); // AEDT
    expect(getZoneOffsetMinutes("Asia/Kolkata", JULY)).toBe(330);
    expect(getZoneOffsetMinutes("Asia/Kathmandu", JULY)).toBe(345);
    expect(getZoneOffsetMinutes("America/St_Johns", JAN)).toBe(-210);
    expect(getZoneOffsetMinutes("Europe/Moscow", JULY)).toBe(180);
  });

  it("uses historical offsets (Moscow was UTC+4 in 2011–2014)", () => {
    expect(getZoneOffsetMinutes("Europe/Moscow", Date.UTC(2013, 6, 1))).toBe(240);
  });

  it("returns NaN for invalid zones or instants", () => {
    expect(getZoneOffsetMinutes("Nope/Nope", JULY)).toBeNaN();
    expect(getZoneOffsetMinutes("UTC", Number.NaN)).toBeNaN();
  });
});

describe("formatOffset", () => {
  it("formats signed hh:mm", () => {
    expect(formatOffset(0)).toBe("UTC+00:00");
    expect(formatOffset(120)).toBe("UTC+02:00");
    expect(formatOffset(-300)).toBe("UTC-05:00");
    expect(formatOffset(345)).toBe("UTC+05:45");
    expect(formatOffset(-210)).toBe("UTC-03:30");
    expect(formatOffset(840)).toBe("UTC+14:00");
    expect(formatOffset(Number.NaN)).toBe("");
  });
});

describe("zonedWallTimeToEpoch", () => {
  it("interprets a wall time in the given zone", () => {
    expect(zonedWallTimeToEpoch("2024-07-04", "08:00", "America/New_York")).toBe(JULY);
    // 15:00 in Moscow (UTC+3) = 12:00 UTC
    expect(zonedWallTimeToEpoch("2024-01-15", "15:00", "Europe/Moscow")).toBe(JAN);
    // 17:30 in Kolkata (UTC+5:30) = 12:00 UTC
    expect(zonedWallTimeToEpoch("2024-07-04", "17:30", "Asia/Kolkata")).toBe(JULY);
  });

  it("crosses the date line correctly", () => {
    // 2024-07-05 00:00 in Auckland (NZST +12) = 2024-07-04 12:00 UTC
    expect(zonedWallTimeToEpoch("2024-07-05", "00:00", "Pacific/Auckland")).toBe(JULY);
  });

  it("resolves the repeated hour of a DST fall-back to its first (summer-time) occurrence", () => {
    // 2024-11-03 01:30 happens twice in New York; EDT (UTC-4) -> 05:30 UTC
    expect(zonedWallTimeToEpoch("2024-11-03", "01:30", "America/New_York")).toBe(
      Date.UTC(2024, 10, 3, 5, 30),
    );
  });

  it("returns a nearby instant for a wall time skipped by spring-forward", () => {
    // 2024-03-10 02:30 does not exist in New York; any answer must be within an hour of 07:00 UTC
    const t = zonedWallTimeToEpoch("2024-03-10", "02:30", "America/New_York");
    expect(Math.abs(t - Date.UTC(2024, 2, 10, 7, 0))).toBeLessThanOrEqual(3_600_000);
  });

  it("returns NaN for malformed input or an invalid zone", () => {
    expect(zonedWallTimeToEpoch("", "08:00", "UTC")).toBeNaN();
    expect(zonedWallTimeToEpoch("2024-07-04", "", "UTC")).toBeNaN();
    expect(zonedWallTimeToEpoch("2024-07-04", "08:00", "Bad/Zone")).toBeNaN();
  });
});

describe("convertToZones", () => {
  it("returns [] for no zones or a bad instant", () => {
    expect(convertToZones(JULY, [])).toEqual([]);
    expect(convertToZones(Number.NaN, ["UTC"])).toEqual([]);
  });

  it("formats one instant across zones with offsets and day differences", () => {
    // 2024-07-04 20:00 UTC: New York 16:00 Thu, Tokyo 05:00 Fri (+1 day)
    const t = Date.UTC(2024, 6, 4, 20, 0);
    const [ny, tokyo, utc] = convertToZones(t, ["America/New_York", "Asia/Tokyo", "UTC"]);
    expect(ny).toEqual({
      timeZone: "America/New_York",
      time: "16:00",
      date: "Thu, Jul 4",
      offsetLabel: "UTC-04:00",
      offsetMinutes: -240,
      dayDiff: 0,
      diffMinutes: 0,
      isValid: true,
    });
    expect(tokyo).toMatchObject({
      time: "05:00",
      date: "Fri, Jul 5",
      offsetLabel: "UTC+09:00",
      dayDiff: 1,
      diffMinutes: 780,
    });
    expect(utc).toMatchObject({ time: "20:00", dayDiff: 0 });
  });

  it("uses an explicit reference zone for dayDiff", () => {
    // 2024-07-04 02:00 UTC is still Jul 3 in Los Angeles
    const t = Date.UTC(2024, 6, 4, 2, 0);
    const [la] = convertToZones(t, ["America/Los_Angeles"], { referenceTimeZone: "UTC" });
    expect(la.dayDiff).toBe(-1);
  });

  it("supports a 12-hour clock and other locales", () => {
    const [ny] = convertToZones(JULY, ["America/New_York"], { hour12: true });
    expect(ny.time).toMatch(/^08:00\sAM$/);
    const [msk] = convertToZones(JULY, ["Europe/Moscow"], { locale: "ru-RU" });
    expect(msk.time).toBe("15:00");
    expect(msk.date).toMatch(/4 июл/);
  });

  it("flags invalid zones instead of throwing", () => {
    const [bad, ok] = convertToZones(JULY, ["Nope/Nope", "UTC"]);
    expect(bad).toMatchObject({ timeZone: "Nope/Nope", isValid: false, time: "", dayDiff: 0 });
    expect(bad.offsetMinutes).toBeNaN();
    expect(ok.isValid).toBe(true);
  });
});

describe("getZoneWallFields / prettyZoneName", () => {
  it("returns HTML input values for a zone", () => {
    expect(getZoneWallFields("Asia/Tokyo", JULY)).toEqual({ date: "2024-07-04", time: "21:00" });
    expect(getZoneWallFields("Pacific/Honolulu", Date.UTC(2024, 0, 1, 5, 5))).toEqual({
      date: "2023-12-31",
      time: "19:05",
    });
  });

  it("falls back to UTC for invalid zones", () => {
    expect(getZoneWallFields("Bad/Zone", JULY)).toEqual({ date: "2024-07-04", time: "12:00" });
  });

  it("prettifies IANA ids", () => {
    expect(prettyZoneName("America/New_York")).toBe("America / New York");
    expect(prettyZoneName("America/Argentina/Buenos_Aires")).toBe(
      "America / Argentina / Buenos Aires",
    );
    expect(prettyZoneName("UTC")).toBe("UTC");
  });
});

describe("UTC and current zone names", () => {
  it("lists UTC and current spellings, never the old ones", () => {
    const zones = listZones();
    expect(zones[0]).toBe("UTC");
    for (const current of ["Asia/Kolkata", "Europe/Kyiv", "Asia/Ho_Chi_Minh", "Asia/Kathmandu"]) {
      expect(zones).toContain(current);
    }
    for (const old of Object.keys(LEGACY_ZONES)) expect(zones).not.toContain(old);
  });

  it("maps old spellings to current ones and back to what the runtime accepts", () => {
    expect(canonicalZone("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(canonicalZone("Europe/Kiev")).toBe("Europe/Kyiv");
    expect(canonicalZone("America/Buenos_Aires")).toBe("America/Argentina/Buenos_Aires");
    expect(canonicalZone("Etc/UTC")).toBe("UTC");
    expect(runtimeZone("Asia/Saigon")).not.toBeNull();
    expect(runtimeZone("Mars/Base")).toBeNull();
    expect(placeForZone("Asia/Calcutta")?.key).toBe("kolkata");
    expect(placeForZone("Europe/Kiev")?.key).toBe("kyiv");
    expect(placeForZone("UTC")?.key).toBe("utc");
  });

  it("keeps old stored zone ids working as keys", () => {
    expect(placeByKey("America/New_York")?.key).toBe("new-york");
    expect(placeByKey("Asia/Tokyo")?.key).toBe("tokyo");
    expect(placeByKey("washington")?.zone).toBe("America/New_York");
    expect(placeByKey("America/Indiana/Knox")).toMatchObject({ key: "America/Indiana/Knox" });
    expect(placeByKey("nope")).toBeNull();
  });

  it("puts every zone in allPlaces once: as a city or as a bare zone", () => {
    const places = allPlaces();
    const bare = places.filter((p) => !p.city).map((p) => p.zone);
    expect(new Set(bare).size).toBe(bare.length);
    expect(bare).not.toContain("Asia/Kolkata");
    expect(bare).not.toContain("UTC");
  });
});

describe("search by city, country, abbreviation, IANA id and offset", () => {
  const epochMs = JAN;
  const keys = (q: string) => searchPlaces(q, { epochMs }).map((p) => p.key);

  it("finds cities in English and Russian, accents and ё ignored", () => {
    expect(keys("Москва")[0]).toBe("moscow");
    expect(keys("екат")[0]).toBe("yekaterinburg");
    expect(keys("San Fran")[0]).toBe("san-francisco");
    expect(keys("Beijing")[0]).toBe("beijing");
    expect(keys("Mumbai")[0]).toBe("mumbai");
    expect(keys("Munich")[0]).toBe("munich");
    expect(keys("Sao Paulo")[0]).toBe("sao-paulo");
    expect(keys("Кишинев")[0]).toBe("chisinau");
    expect(keys("питер")[0]).toBe("saint-petersburg");
  });

  it("finds old names and IANA ids", () => {
    expect(keys("Calcutta")[0]).toBe("kolkata");
    expect(keys("Kiev")[0]).toBe("kyiv");
    expect(keys("Saigon")[0]).toBe("ho-chi-minh-city");
    expect(keys("Asia/Calcutta")[0]).toBe("kolkata");
    expect(keys("America/New_York")).toContain("new-york");
    expect(keys("UTC")[0]).toBe("utc");
    expect(keys("GMT")[0]).toBe("utc");
  });

  it("finds abbreviations", () => {
    expect(keys("EST")[0]).toBe("new-york");
    expect(keys("PST")[0]).toBe("los-angeles");
    expect(keys("CET")).toContain("berlin");
    expect(keys("IST")).toEqual(expect.arrayContaining(["kolkata", "dublin", "jerusalem"]));
    expect(keys("MSK")[0]).toBe("moscow");
    expect(keys("МСК")[0]).toBe("moscow");
  });

  it("finds countries in both languages", () => {
    expect(keys("Germany")).toContain("berlin");
    expect(keys("Германия")).toContain("munich");
  });

  it("reads UTC±N, GMT±H:MM and МСК±N", () => {
    expect(parseOffsetQuery("UTC+3")).toBe(180);
    expect(parseOffsetQuery("gmt-5:30")).toBe(-330);
    expect(parseOffsetQuery("+05:45")).toBe(345);
    expect(parseOffsetQuery("МСК+4")).toBe(420);
    expect(parseOffsetQuery("msk-1")).toBe(120);
    expect(parseOffsetQuery("UTC+15")).toBeNull();
    expect(parseOffsetQuery("Moscow")).toBeNull();
    expect(keys("UTC+3")).toEqual(expect.arrayContaining(["moscow", "istanbul", "minsk"]));
    expect(keys("МСК+4")).toEqual(expect.arrayContaining(["novosibirsk", "krasnoyarsk"]));
    expect(keys("UTC+5:45")).toContain("kathmandu");
    expect(keys("UTC+3")).not.toContain("london");
  });

  it("returns nothing for an empty or unknown query", () => {
    expect(keys("")).toEqual([]);
    expect(keys("   ")).toEqual([]);
    expect(keys("qqqzzz")).toEqual([]);
  });

  it("names places in the page language", () => {
    const msk = placeByKey("moscow");
    expect(msk && placeName(msk, "ru")).toBe("Москва");
    expect(msk && placeName(msk, "en")).toBe("Moscow");
    const knox = placeByKey("America/Indiana/Knox");
    expect(knox && placeName(knox, "ru")).toBe("Knox");
  });
});

describe("a time skipped or repeated by a clock change", () => {
  it("moves a skipped time forward and says so", () => {
    // 2026-03-08 02:30 does not exist in New York (02:00 EST → 03:00 EDT)
    const r = resolveWallTime("2026-03-08", "02:30", "America/New_York");
    expect(r).toMatchObject({ ok: true, kind: "gap", gapMinutes: 60, time: "03:30" });
    if (r.ok) expect(r.epoch).toBe(Date.UTC(2026, 2, 8, 7, 30));
    expect(zonedWallTimeToEpoch("2026-03-08", "02:30", "America/New_York")).toBe(
      Date.UTC(2026, 2, 8, 7, 30),
    );
    // Europe: 2026-03-29 02:30 in Berlin → 03:30 CEST
    expect(resolveWallTime("2026-03-29", "02:30", "Europe/Berlin")).toMatchObject({
      kind: "gap",
      time: "03:30",
      date: "2026-03-29",
    });
    // Lord Howe Island moves 30 minutes
    expect(resolveWallTime("2026-10-04", "02:15", "Australia/Lord_Howe")).toMatchObject({
      kind: "gap",
      gapMinutes: 30,
      time: "02:45",
    });
  });

  it("names both instants of a repeated time and takes the first", () => {
    const r = resolveWallTime("2026-11-01", "01:30", "America/New_York");
    expect(r).toEqual({
      ok: true,
      kind: "overlap",
      epoch: Date.UTC(2026, 10, 1, 5, 30),
      laterEpoch: Date.UTC(2026, 10, 1, 6, 30),
    });
  });

  it("reads ordinary times exactly and refuses bad ones in words", () => {
    expect(resolveWallTime("2026-12-25", "15:00", "Europe/Moscow")).toEqual({
      ok: true,
      kind: "exact",
      epoch: Date.UTC(2026, 11, 25, 12, 0),
    });
    expect(resolveWallTime("2026-02-30", "10:00", "UTC")).toEqual({ ok: false, error: "date" });
    expect(resolveWallTime("2026-12-25", "25:00", "UTC")).toEqual({ ok: false, error: "date" });
    expect(resolveWallTime("1800-01-01", "10:00", "UTC")).toEqual({ ok: false, error: "range" });
    expect(resolveWallTime("2026-12-25", "10:00", "Bad/Zone")).toEqual({
      ok: false,
      error: "zone",
    });
    expect(resolveWallTime("25.12.2026", "10:00", "UTC")).toEqual({ ok: false, error: "format" });
  });
});

describe("clock changes", () => {
  it("finds the 2026 changes of New York, Berlin, Sydney and none for Moscow", () => {
    const ny = yearTransitions("America/New_York", 2026);
    expect(ny.map((t) => new Date(t.epoch).toISOString())).toEqual([
      "2026-03-08T07:00:00.000Z",
      "2026-11-01T06:00:00.000Z",
    ]);
    expect(ny[0]).toMatchObject({ before: -300, after: -240 });
    const berlin = yearTransitions("Europe/Berlin", 2026);
    expect(berlin.map((t) => new Date(t.epoch).toISOString())).toEqual([
      "2026-03-29T01:00:00.000Z",
      "2026-10-25T01:00:00.000Z",
    ]);
    expect(yearTransitions("Australia/Sydney", 2026)).toHaveLength(2);
    expect(yearTransitions("Europe/Moscow", 2026)).toEqual([]);
  });

  it("finds Moscow's 2011 and 2014 changes", () => {
    const t = findTransitions("Europe/Moscow", Date.UTC(2011, 0, 1), Date.UTC(2015, 0, 1));
    expect(t.map((x) => [new Date(x.epoch).toISOString().slice(0, 10), x.before, x.after])).toEqual(
      [
        ["2011-03-26", 180, 240],
        ["2014-10-25", 240, 180],
      ],
    );
  });

  it("reports the next change within a window", () => {
    const tr = nextTransition("America/New_York", Date.UTC(2026, 2, 1), 14);
    expect(tr?.epoch).toBe(Date.UTC(2026, 2, 8, 7, 0));
    expect(nextTransition("America/New_York", Date.UTC(2026, 0, 1), 14)).toBeNull();
  });

  it("picks the abbreviation by season", () => {
    const ny = placeByKey("new-york");
    const sydney = placeByKey("sydney");
    if (!ny || !sydney) throw new Error("missing city");
    expect(placeAbbreviation(ny, JAN)).toBe("EST");
    expect(placeAbbreviation(ny, JULY)).toBe("EDT");
    expect(placeAbbreviation(sydney, JAN)).toBe("AEDT");
    expect(placeAbbreviation(sydney, JULY)).toBe("AEST");
  });
});

describe("formatDiff", () => {
  const units = { h: "h", min: "min", same: "same time" };
  it("writes signed hours and minutes", () => {
    expect(formatDiff(480, units)).toBe("+8 h");
    expect(formatDiff(-210, units)).toBe("−3 h 30 min");
    expect(formatDiff(45, units)).toBe("+45 min");
    expect(formatDiff(0, units)).toBe("same time");
    expect(formatDiff(Number.NaN, units)).toBe("");
  });
});

describe("hourGrid / workingOverlap (meeting planner)", () => {
  it("lays out a day of the source zone with each zone's local hour", () => {
    const rows = hourGrid("2026-12-25", "Europe/Moscow", ["Europe/Moscow", "America/New_York"]);
    expect(rows).toHaveLength(24);
    expect(rows[0].epoch).toBe(Date.UTC(2026, 11, 24, 21, 0));
    expect(rows[0].cells[1]).toEqual({ hour: 16, minute: 0, dayDiff: -1, kind: "work" });
    expect(rows[2].cells[1]).toMatchObject({ hour: 18, kind: "rest" });
    expect(rows[17].cells[1]).toMatchObject({ hour: 9, dayDiff: 0, kind: "work" });
    expect(rows[3].cells[0].kind).toBe("night");
  });

  it("has 23 or 25 rows on clock-change days and half-hour cells", () => {
    expect(hourGrid("2026-03-08", "America/New_York", ["UTC"])).toHaveLength(23);
    expect(hourGrid("2026-11-01", "America/New_York", ["UTC"])).toHaveLength(25);
    const india = hourGrid("2026-12-25", "UTC", ["Asia/Kolkata"]);
    expect(india[0].cells[0]).toMatchObject({ hour: 5, minute: 30 });
  });

  it("finds the hours when everyone is at work", () => {
    const rows = hourGrid("2026-12-25", "Europe/Moscow", ["Europe/Moscow", "Europe/London"]);
    // Moscow 12:00–18:00 = London 09:00–15:00
    expect(workingOverlap(rows)).toEqual([[12, 17]]);
    const none = hourGrid("2026-12-25", "Europe/Moscow", [
      "Europe/Moscow",
      "Asia/Tokyo",
      "America/Los_Angeles",
    ]);
    expect(workingOverlap(none)).toEqual([]);
    const custom = hourGrid("2026-12-25", "UTC", ["UTC"], { workStart: 10, workEnd: 12 });
    expect(workingOverlap(custom)).toEqual([[10, 11]]);
  });

  it("returns [] for a bad date or zone", () => {
    expect(hourGrid("nope", "UTC", ["UTC"])).toEqual([]);
    expect(hourGrid("2026-12-25", "Bad/Zone", ["UTC"])).toEqual([]);
  });
});

describe("share links", () => {
  it("round-trips the state and drops unknown places", () => {
    const hash = encodeShare({
      from: "moscow",
      at: "2026-12-25T15:00",
      cities: ["moscow", "london", "America/Indiana/Knox"],
    });
    expect(decodeShare(hash)).toEqual({
      from: "moscow",
      at: "2026-12-25T15:00",
      cities: ["moscow", "london", "America/Indiana/Knox"],
    });
    expect(decodeShare("#from=moscow&cities=london,nope,Asia/Calcutta")).toEqual({
      from: "moscow",
      cities: ["london", "kolkata"],
    });
    expect(decodeShare("#from=moscow&at=garbage&cities=london")).toEqual({
      from: "moscow",
      cities: ["london"],
    });
    expect(decodeShare("")).toBeNull();
    expect(decodeShare("#something")).toBeNull();
  });
});

describe("provinces that stopped changing clocks in 2026", () => {
  const at = (iso: string) => Date.parse(iso);
  const abbr = (key: string, iso: string) => {
    const p = placeByKey(key);
    if (!p) throw new Error(`missing city ${key}`);
    return placeAbbreviation(p, at(iso));
  };

  // The offsets come from the runtime's time-zone database (Intl). One older than the change
  // (Node 22.17's ICU, for one) still moves these clocks in 2027, so the tests that read the
  // new offsets run only where the database has them.
  const knowsChange = getZoneOffsetMinutes("America/Vancouver", at("2027-01-15T17:00Z")) === -420;

  it.runIf(knowsChange)("reads the year-round offsets from the time-zone database", () => {
    expect(yearTransitions("America/Vancouver", 2027)).toEqual([]);
    expect(getZoneOffsetMinutes("America/Vancouver", at("2027-01-15T17:00Z"))).toBe(-420);
    const calgaryNoChange = {
      key: "x",
      zone: "America/Edmonton",
      city: { ...placeByKey("calgary")?.city, abbrSince: undefined },
    };
    // Without the year-round name, UTC-6 in winter 2027 is neither MST (UTC-7) nor a daylight time.
    expect(placeAbbreviation(calgaryNoChange as never, at("2027-01-15T12:00Z"))).toBe("");
  });

  it("labels Vancouver, Calgary and Winnipeg by the time they keep from November 2026", () => {
    expect(abbr("vancouver", "2027-01-15T17:00Z")).toBe("PCT");
    expect(abbr("calgary", "2027-01-15T17:00Z")).toBe("ABT");
    expect(abbr("winnipeg", "2027-01-15T17:00Z")).toBe("MBT");
    expect(abbr("vancouver", "2026-12-01T12:00Z")).toBe("PCT");
  });

  it("keeps the old pair for dates before the change", () => {
    expect(abbr("vancouver", "2026-01-15T12:00Z")).toBe("PST");
    expect(abbr("vancouver", "2026-07-15T12:00Z")).toBe("PDT");
    expect(abbr("calgary", "2025-01-15T12:00Z")).toBe("MST");
    expect(abbr("winnipeg", "2025-07-15T12:00Z")).toBe("CDT");
  });

  it("gives no label while a zone is off the offset its abbreviation stands for", () => {
    // Moscow kept UTC+4 all year from 2011 to 2014; MSK is UTC+3.
    expect(abbr("moscow", "2012-01-15T12:00Z")).toBe("");
    expect(abbr("moscow", "2010-01-15T12:00Z")).toBe("MSK");
    expect(abbr("moscow", "2010-07-15T12:00Z")).toBe("MSD");
  });

  it("labels every city of the table in 2025 by its own pair", () => {
    for (const c of CITIES) {
      if (!c.abbr) continue;
      const p = placeByKey(c.key);
      if (!p) throw new Error(c.key);
      const got = [at("2025-01-15T12:00Z"), at("2025-07-15T12:00Z")].map((e) =>
        placeAbbreviation(p, e),
      );
      for (const a of got) expect([c.abbr[0], c.abbr[1]], c.key).toContain(a);
    }
  });

  it("finds an abbreviation only where it is in use", () => {
    const keys = (q: string, iso: string) =>
      searchPlaces(q, { epochMs: at(iso) }).map((p) => p.key);
    expect(keys("PST", "2027-01-15T12:00Z")).not.toContain("vancouver");
    expect(keys("PST", "2027-01-15T12:00Z")).toContain("los-angeles");
    expect(keys("PST", "2026-01-15T12:00Z")).toContain("vancouver");
    expect(keys("PCT", "2027-01-15T12:00Z")[0]).toBe("vancouver");
    expect(keys("ABT", "2027-01-15T12:00Z")[0]).toBe("calgary");
  });
});

describe("search by country names people type", () => {
  const keys = (q: string) => searchPlaces(q, { epochMs: JAN, limit: 200 }).map((p) => p.key);

  it("finds the US and the UK by their short and Russian names, not by zone substrings", () => {
    for (const q of ["USA", "США", "Америка", "United States"]) {
      expect(keys(q), q).toContain("new-york");
      expect(keys(q), q).not.toContain("jerusalem");
      expect(keys(q), q).not.toContain("tel-aviv");
    }
    expect(keys("USA")).not.toContain("Africa/Lusaka");
    for (const q of ["UK", "England", "Англия", "Великобритания"])
      expect(keys(q), q).toContain("london");
    expect(keys("Белоруссия")).toContain("minsk");
  });

  it("finds countries of zones that have no city row", () => {
    expect(placeCountry({ key: "Asia/Famagusta", zone: "Asia/Famagusta" })).toBe("CY");
    expect(placeCountry({ key: "Pacific/Fiji", zone: "Pacific/Fiji" })).toBe("FJ");
    expect(placeCountry({ key: "Europe/Simferopol", zone: "Europe/Simferopol" })).toBe("");
    expect(keys("Cyprus")).toEqual(expect.arrayContaining(["nicosia", "Asia/Famagusta"]));
    expect(keys("Кипр")).toContain("nicosia");
    expect(keys("Черногория")).toContain("podgorica");
    expect(keys("Мальдивы")).toContain("male");
    expect(keys("Камбоджа")).toContain("phnom-penh");
    expect(keys("Saskatchewan").length + keys("Canada").length).toBeGreaterThan(0);
    expect(keys("Canada")).toContain("America/Regina");
  });

  it("knows the Russian names of resort and regional cities", () => {
    expect(keys("Анталья")[0]).toBe("antalya");
    expect(keys("Хургада")[0]).toBe("hurghada");
    expect(keys("Симферополь")[0]).toBe("simferopol");
    expect(keys("Севастополь")[0]).toBe("sevastopol");
    expect(keys("Оренбург")[0]).toBe("orenburg");
    expect(keys("Сургут")[0]).toBe("surgut");
  });

  it("reads GMT+5:30 as India's offset", () => {
    expect(parseOffsetQuery("GMT+5:30")).toBe(330);
    expect(keys("GMT+5:30")).toContain("kolkata");
  });
});

describe("findTransitions on any range", () => {
  it("ends when the range is not a whole number of minutes", () => {
    const t = Date.UTC(2026, 2, 8, 7);
    const found = findTransitions("America/New_York", t - 86460000, t + 30000);
    expect(found).toHaveLength(1);
    expect(Math.abs(found[0].epoch - t)).toBeLessThanOrEqual(60000);
  });
});

describe("older exports", () => {
  it("keeps COMMON_TIMEZONES with valid zones", () => {
    expect(COMMON_TIMEZONES.length).toBeGreaterThan(20);
    for (const z of COMMON_TIMEZONES) expect(isValidTimeZone(z.id)).toBe(true);
  });
});
