import { describe, expect, it } from "vitest";
import {
  KM_PER_MILE,
  RACES,
  calculatePace,
  clockParts,
  convertDistance,
  convertPace,
  formatPace,
  formatTime,
  paceFromParts,
  paceFromSpeed,
  raceTimes,
  riegelTime,
  timeFromParts,
} from "./pace-calculator.js";

describe("calculatePace", () => {
  it("solves pace for a 10 km run in 50:00", () => {
    // 3000 s / 10 km = 300 s/km ; 10 km = 6.2137 mi -> 482.80 s/mi ; 12 km/h
    const r = calculatePace({
      solveFor: "pace",
      unit: "km",
      distance: 10,
      timeSeconds: 3000,
      paceSeconds: 0,
    });
    expect(r.valid).toBe(true);
    expect(r.paceSecondsPerKm).toBe(300);
    expect(r.paceSecondsPerMi).toBeCloseTo(482.8032, 4);
    expect(r.speedKmh).toBeCloseTo(12, 10);
    expect(r.speedMph).toBeCloseTo(7.4565, 4);
    expect(r.distanceMi).toBeCloseTo(6.21371, 5);
    expect(r.splits).toHaveLength(10);
    expect(r.splits[4]).toEqual({ distance: 5, cumulativeSeconds: 1500, halfway: true });
  });

  it("solves time from distance and pace in miles", () => {
    // 26.2 mi at 8:00/mi = 12576 s
    const r = calculatePace({
      solveFor: "time",
      unit: "mi",
      distance: 26.2,
      timeSeconds: 0,
      paceSeconds: 480,
    });
    expect(r.totalSeconds).toBeCloseTo(12_576, 6);
    expect(r.distanceKm).toBeCloseTo(26.2 * 1.609344, 10);
    // splits: 1..13, halfway 13.1, 14..26, then 26.2
    expect(r.splits).toHaveLength(28);
    expect(r.splits[13]).toMatchObject({ distance: 13.1, halfway: true });
    expect(r.splits[27].distance).toBe(26.2);
  });

  it("solves distance from time and pace", () => {
    const r = calculatePace({
      solveFor: "distance",
      unit: "km",
      distance: 0,
      timeSeconds: 1800,
      paceSeconds: 360,
    });
    expect(r.distance).toBe(5);
  });

  it("thins splits on very long distances to at most ~30 rows plus halfway and the finish", () => {
    // 42.195 km -> step 2: 2, 4, ... 20, halfway 21.0975, 22, ... 42, then 42.195
    const r = calculatePace({
      solveFor: "time",
      unit: "km",
      distance: 42.195,
      timeSeconds: 0,
      paceSeconds: 300,
    });
    expect(r.splits).toHaveLength(23);
    expect(r.splits[0].distance).toBe(2);
    expect(r.splits[10]).toMatchObject({ distance: 21.0975, halfway: true });
    expect(r.splits[22].distance).toBe(42.195);
  });

  it("gives a single split for sub-unit distances", () => {
    const r = calculatePace({
      solveFor: "pace",
      unit: "km",
      distance: 0.4,
      timeSeconds: 80,
      paceSeconds: 0,
    });
    expect(r.splits).toEqual([{ distance: 0.4, cumulativeSeconds: 80, halfway: false }]);
  });

  it("returns the invalid result when the needed inputs are zero, negative or NaN", () => {
    const bad = [
      { solveFor: "pace", distance: 0, timeSeconds: 100, paceSeconds: 0 },
      { solveFor: "pace", distance: 5, timeSeconds: -1, paceSeconds: 0 },
      { solveFor: "time", distance: 5, timeSeconds: 0, paceSeconds: 0 },
      { solveFor: "distance", distance: 0, timeSeconds: 0, paceSeconds: 300 },
      { solveFor: "pace", distance: Number.NaN, timeSeconds: 100, paceSeconds: 0 },
    ] as const;
    for (const b of bad) {
      const r = calculatePace({ ...b, unit: "km" });
      expect(r.valid).toBe(false);
      expect(r.splits).toEqual([]);
    }
  });
});

describe("formatTime / formatPace", () => {
  it("formats durations with and without hours", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(65)).toBe("1:05");
    expect(formatTime(3599.6)).toBe("1:00:00");
    expect(formatTime(12_600)).toBe("3:30:00");
  });

  it("formats paces as m:ss", () => {
    expect(formatPace(300)).toBe("5:00");
    expect(formatPace(298.61)).toBe("4:59"); // marathon in 3:30 per km
    expect(formatPace(59.6)).toBe("1:00");
  });
});

describe("errors name the missing input", () => {
  it("reports which field is zero, negative or not a number", () => {
    const base = { unit: "km" as const, distance: 10, timeSeconds: 3000, paceSeconds: 300 };
    expect(calculatePace({ ...base, solveFor: "pace", distance: 0 }).error).toBe("distance");
    expect(calculatePace({ ...base, solveFor: "pace", distance: -5 }).error).toBe("distance");
    expect(calculatePace({ ...base, solveFor: "pace", timeSeconds: 0 }).error).toBe("time");
    expect(calculatePace({ ...base, solveFor: "time", paceSeconds: 0 }).error).toBe("pace");
    expect(calculatePace({ ...base, solveFor: "distance", timeSeconds: Number.NaN }).error).toBe(
      "time",
    );
    expect(calculatePace({ ...base, solveFor: "pace", negativeSplitPercent: 25 }).error).toBe(
      "split",
    );
    expect(calculatePace({ ...base, solveFor: "pace" }).error).toBeNull();
  });

  it("does not read a negative clock field as a shorter time", () => {
    // 1 h and -10 min must not become 50 minutes
    expect(timeFromParts(1, -10, 0)).toBeNaN();
    expect(timeFromParts(0, 55, 0)).toBe(3300);
    expect(timeFromParts(1, 2, Number.NaN)).toBeNaN();
    expect(paceFromParts(5, 30)).toBe(330);
    expect(paceFromParts(-5, 30)).toBeNaN();
  });
});

describe("unit conversion keeps the same race", () => {
  it("converts a half marathon to 13.1094 miles and back", () => {
    const mi = convertDistance(21.0975, "km", "mi");
    expect(mi).toBeCloseTo(13.109379, 5);
    expect(convertDistance(mi, "mi", "km")).toBeCloseTo(21.0975, 9);
    expect(convertDistance(5, "km", "km")).toBe(5);
  });

  it("converts pace so the finish time is unchanged", () => {
    // 5:41.2 per km over a half = 2:00:00; the same run in miles keeps 2:00:00
    const perKm = 7200 / 21.0975;
    const perMi = convertPace(perKm, "km", "mi");
    expect(formatPace(perMi)).toBe("9:09");
    const r = calculatePace({
      solveFor: "time",
      unit: "mi",
      distance: convertDistance(21.0975, "km", "mi"),
      timeSeconds: 0,
      paceSeconds: perMi,
    });
    expect(r.totalSeconds).toBeCloseTo(7200, 6);
    expect(convertPace(perMi, "mi", "km")).toBeCloseTo(perKm, 10);
    expect(KM_PER_MILE).toBe(1.609344);
  });
});

describe("negative split", () => {
  it("keeps the finish time and runs the second half faster", () => {
    // 10 km in 50:00 with the second half 2 % faster: p1 = 6000 / (10 * 1.98)
    const r = calculatePace({
      solveFor: "pace",
      unit: "km",
      distance: 10,
      timeSeconds: 3000,
      paceSeconds: 0,
      negativeSplitPercent: 2,
    });
    expect(r.paceSeconds).toBe(300);
    expect(r.firstHalfPaceSeconds).toBeCloseTo(6000 / 19.8, 10);
    expect(r.secondHalfPaceSeconds).toBeCloseTo(r.firstHalfPaceSeconds * 0.98, 10);
    expect(r.splits[4]).toMatchObject({ distance: 5, halfway: true });
    expect(r.splits[4].cumulativeSeconds).toBeCloseTo(5 * r.firstHalfPaceSeconds, 9);
    expect(r.splits[4].cumulativeSeconds).toBeGreaterThan(1500);
    expect(r.splits[9].cumulativeSeconds).toBeCloseTo(3000, 9);
  });

  it("is an even split at 0 %", () => {
    const r = calculatePace({
      solveFor: "time",
      unit: "km",
      distance: 21.0975,
      timeSeconds: 0,
      paceSeconds: 330,
    });
    expect(r.firstHalfPaceSeconds).toBe(330);
    expect(r.secondHalfPaceSeconds).toBe(330);
    expect(formatTime(r.totalSeconds)).toBe("1:56:02");
  });
});

describe("race times", () => {
  it("lists the road races with the World Athletics half and marathon distances", () => {
    expect(RACES.map((r) => r.id)).toEqual(["5k", "10k", "10mi", "half", "marathon"]);
    expect(RACES.find((r) => r.id === "half")?.km).toBe(21.0975);
    expect(RACES.find((r) => r.id === "marathon")?.km).toBe(42.195);
  });

  it("gives the same-pace time and Riegel's estimate", () => {
    // 10 km in 50:00: marathon at the same pace 3:30:59; Riegel 3000 * 4.2195^1.06
    const rows = raceTimes(3000, 10);
    const marathon = rows.find((r) => r.race.id === "marathon");
    expect(formatTime(marathon?.samePaceSeconds ?? 0)).toBe("3:30:59");
    expect(marathon?.riegelSeconds).toBeCloseTo(3000 * 4.2195 ** 1.06, 6);
    expect(formatTime(marathon?.riegelSeconds ?? 0)).toBe("3:50:01");
    const tenK = rows.find((r) => r.race.id === "10k");
    expect(tenK?.riegelSeconds).toBeCloseTo(3000, 9);
    expect(raceTimes(0, 10)).toEqual([]);
    expect(riegelTime(3000, -1, 5)).toBeNaN();
  });
});

describe("helpers", () => {
  it("splits seconds into clock fields", () => {
    expect(clockParts(3725)).toEqual({ hours: 1, minutes: 2, seconds: 5 });
    expect(clockParts(3599.6)).toEqual({ hours: 1, minutes: 0, seconds: 0 });
  });

  it("turns treadmill speed into pace", () => {
    expect(paceFromSpeed(12)).toBe(300);
    expect(paceFromSpeed(0)).toBeNaN();
  });
});
