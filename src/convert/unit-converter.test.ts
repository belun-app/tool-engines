import { describe, expect, it } from "vitest";
import {
  UNIT_CATEGORIES,
  type UnitCategory,
  allUnits,
  convertOne,
  convertUnits,
  convertUnitsDetailed,
  formatAmount,
  getUnits,
  roundAmount,
  splitAmount,
} from "./unit-converter.js";

const conv = (cat: UnitCategory, from: string, value: number) =>
  Object.fromEntries(convertUnits(cat, from, value).map((r) => [r.unitId, r.value]));
const amt = (cat: UnitCategory, from: string, value: number) =>
  Object.fromEntries(convertUnits(cat, from, value).map((r) => [r.unitId, r.amount]));

describe("units", () => {
  it("has eleven categories, each with units", () => {
    expect(UNIT_CATEGORIES).toEqual([
      "length",
      "weight",
      "temperature",
      "volume",
      "area",
      "speed",
      "time",
      "data",
      "pressure",
      "energy",
      "power",
    ]);
    for (const c of UNIT_CATEGORIES) expect(getUnits(c).length).toBeGreaterThanOrEqual(3);
    expect(getUnits("temperature").map((d) => d.id)).toEqual(["c", "f", "k"]);
    expect(getUnits("speed" as UnitCategory).map((d) => d.id)).toContain("kn");
  });

  it("keeps unit ids unique across categories (labels are looked up by id)", () => {
    const ids = allUnits().map((x) => x.unit.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("names US volume units as US and lists imperial ones apart", () => {
    const vol = getUnits("volume");
    for (const id of ["tsp", "tbsp", "fl_oz", "cup", "pt", "qt", "gal"]) {
      const d = vol.find((x) => x.id === id);
      expect(d?.system).toBe("us");
      expect(d?.label).toMatch(/^US /);
    }
    for (const id of ["imp_fl_oz", "imp_pt", "imp_gal"]) {
      expect(vol.find((x) => x.id === id)?.system).toBe("imperial");
    }
  });
});

describe("rounding and display", () => {
  it("shows a million and more as whole numbers, not 1.6093e+6", () => {
    expect(conv("length", "mi", 1).mm).toBe("1609344");
    expect(conv("weight", "t", 2.5).g).toBe("2500000");
    expect(conv("weight", "t", 2.5).mg).toBe("2500000000");
    expect(conv("length", "km", 42.195).cm).toBe("4219500");
    expect(conv("length", "km", 1000).mm).toBe("1000000000");
  });

  it("keeps whole digits that 7 significant digits would cut", () => {
    expect(amt("data", "TiB", 1).B).toBe(1_099_511_627_776);
    expect(amt("length", "mi", 1).um).toBe(1_609_344_000);
  });

  it("gives 7 significant digits for small values and an exponent only below 1e-6", () => {
    const r = conv("length", "mm", 1);
    expect(r.km).toBe("0.000001");
    expect(r.mi).toBe("6.213712e-7");
    expect(conv("length", "mm", 0.01).km).toBe("1e-8");
    expect(conv("length", "m", 1).ft).toBe("3.28084");
  });

  it("uses an exponent from 1e15 up, with 7 significant digits", () => {
    expect(conv("length", "km", 1e12).mm).toBe("1e18");
    expect(conv("area", "mi2", 1e9).cm2).toBe("2.589988e19");
  });

  it("roundAmount, splitAmount and formatAmount agree", () => {
    expect(roundAmount(1609344.0000000002)).toBe(1609344);
    expect(roundAmount(999_999.96)).toBe(1_000_000);
    expect(roundAmount(-0.00000000001)).toBe(-1e-11);
    expect(Object.is(roundAmount(-0.4e-300 * 0), 0)).toBe(true);
    expect(roundAmount(Number.NaN)).toBeNaN();
    expect(splitAmount(6.213712e-7)).toEqual({ mantissa: 6.213712, exponent: -7 });
    expect(splitAmount(1609344)).toEqual({ mantissa: 1609344, exponent: 0 });
    expect(splitAmount(0)).toEqual({ mantissa: 0, exponent: 0 });
    expect(formatAmount(Number.NaN)).toBe("—");
    expect(formatAmount(0.000001)).toBe("0.000001");
  });
});

describe("linear conversions", () => {
  it("converts length by the international yard (1959)", () => {
    const r = conv("length", "mi", 1);
    expect(r.km).toBe("1.609344");
    expect(r.m).toBe("1609.344");
    expect(r.ft).toBe("5280");
    expect(r.yd).toBe("1760");
    expect(r.in).toBe("63360");
    expect(conv("length", "in", 1).cm).toBe("2.54");
    expect(conv("length", "ft", 1).in).toBe("12");
    expect(conv("length", "nmi", 1).m).toBe("1852");
    expect(conv("length", "mm", 1).um).toBe("1000");
  });

  it("converts weight (1 lb = 16 oz, 1 st = 14 lb, 1 lb = 0.45359237 kg)", () => {
    const lb = conv("weight", "lb", 1);
    expect(lb.oz).toBe("16");
    expect(lb.kg).toBe("0.4535924");
    expect(conv("weight", "st", 1).lb).toBe("14");
    expect(conv("weight", "t", 1).kg).toBe("1000");
    expect(conv("weight", "q", 1).kg).toBe("100");
    expect(conv("weight", "ct", 5).g).toBe("1");
    expect(conv("weight", "short_ton", 1).lb).toBe("2000");
  });

  it("keeps US and imperial volumes apart", () => {
    const usPint = conv("volume", "pt", 1);
    expect(usPint.ml).toBe("473.1765");
    expect(conv("volume", "imp_pt", 1).ml).toBe("568.2613");
    expect(conv("volume", "imp_gal", 1).l).toBe("4.54609");
    expect(conv("volume", "imp_gal", 1).imp_pt).toBe("8");
    expect(conv("volume", "imp_gal", 1).imp_fl_oz).toBe("160");
    expect(conv("volume", "imp_fl_oz", 1).ml).toBe("28.41306");
    expect(conv("volume", "gal", 1).imp_gal).toBe("0.8326742");
    const gal = conv("volume", "gal", 1);
    expect(gal.qt).toBe("4");
    expect(gal.l).toBe("3.785412");
    expect(conv("volume", "cup", 1).ml).toBe("236.5882");
    expect(conv("volume", "cup", 1).tbsp).toBe("16");
    expect(conv("volume", "tbsp", 1).tsp).toBe("3");
    expect(conv("volume", "m3", 1).l).toBe("1000");
    expect(conv("volume", "ft3", 1).l).toBe("28.31685");
  });

  it("converts area, including ares and hectares", () => {
    expect(conv("area", "ha", 1).m2).toBe("10000");
    expect(conv("area", "a", 6).m2).toBe("600");
    expect(conv("area", "ac", 1).m2).toBe("4046.856");
    expect(conv("area", "ft2", 1).m2).toBe("0.09290304");
    expect(conv("area", "mi2", 1).ac).toBe("640");
    expect(conv("area", "km2", 1).ha).toBe("100");
  });

  it("converts speed, time and data", () => {
    expect(conv("speed", "mps", 1).kmh).toBe("3.6");
    expect(conv("speed", "mph", 60).kmh).toBe("96.56064");
    expect(conv("speed", "kn", 1).kmh).toBe("1.852");
    expect(conv("time", "d", 1).s).toBe("86400");
    expect(conv("time", "yr", 1).d).toBe("365");
    expect(conv("time", "h", 1.5).min).toBe("90");
    expect(conv("data", "B", 1).bit).toBe("8");
    expect(conv("data", "TB", 1).GiB).toBe("931.3226");
    expect(conv("data", "GiB", 1).MB).toBe("1073.742");
    expect(conv("data", "KiB", 1).B).toBe("1024");
  });

  it("converts pressure, energy and power", () => {
    expect(conv("pressure", "atm", 1).mmHg).toBe("759.9999");
    expect(conv("pressure", "atm", 1).kPa).toBe("101.325");
    expect(conv("pressure", "bar", 2.2).psi).toBe("31.9083");
    expect(conv("pressure", "at", 1).bar).toBe("0.980665");
    expect(conv("energy", "kcal", 1).kJ).toBe("4.184");
    expect(conv("energy", "kWh", 1).kJ).toBe("3600");
    expect(conv("energy", "BTU", 1).J).toBe("1055.056");
    expect(amt("power", "hp_metric", 1).W).toBeCloseTo(735.49875, 3);
    expect(conv("power", "hp", 1).W).toBe("745.6999");
    expect(conv("power", "kW", 100).hp_metric).toBe("135.9622");
  });

  it("handles negative values and zero", () => {
    expect(conv("length", "m", -1).cm).toBe("-100");
    expect(conv("length", "m", 0).km).toBe("0");
  });

  it("convertOne returns the rounded amount, NaN for an unknown target", () => {
    expect(convertOne("length", "in", "cm", 1)).toBe(2.54);
    expect(convertOne("length", "in", "furlong", 1)).toBeNaN();
  });
});

describe("temperature", () => {
  it("converts between C, F and K", () => {
    expect(conv("temperature", "c", 100)).toEqual({ c: "100", f: "212", k: "373.15" });
    expect(conv("temperature", "f", 32)).toEqual({ c: "0", f: "32", k: "273.15" });
    expect(conv("temperature", "k", 0)).toEqual({ c: "-273.15", f: "-459.67", k: "0" });
    expect(conv("temperature", "c", -40).f).toBe("-40");
    expect(conv("temperature", "f", 98.6).c).toBe("37");
    expect(conv("temperature", "f", 350).c).toBe("176.6667");
  });

  it("accepts exactly absolute zero in every scale", () => {
    expect(convertUnitsDetailed("temperature", "c", -273.15).error).toBeUndefined();
    expect(convertUnitsDetailed("temperature", "f", -459.67).error).toBeUndefined();
    expect(convertUnitsDetailed("temperature", "k", 0).error).toBeUndefined();
  });

  it("refuses temperatures below absolute zero", () => {
    for (const [unit, v] of [
      ["c", -300],
      ["k", -5],
      ["f", -460],
    ] as const) {
      const r = convertUnitsDetailed("temperature", unit, v);
      expect(r.error).toBe("below-absolute-zero");
      expect(r.rows.map((x) => x.value)).toEqual(["—", "—", "—"]);
    }
  });
});

describe("errors", () => {
  it("returns dashes for non-finite input and [] for an unknown unit", () => {
    expect(convertUnits("length", "m", Number.NaN).every((r) => r.value === "—")).toBe(true);
    expect(convertUnits("weight", "kg", Number.POSITIVE_INFINITY)[0].value).toBe("—");
    expect(convertUnits("length", "furlong", 1)).toEqual([]);
  });

  it("names the reason when there is nothing to convert", () => {
    expect(convertUnitsDetailed("length", "m", Number.NaN).error).toBe("not-a-number");
    expect(convertUnitsDetailed("length", "m", Number.NaN).rows.length).toBeGreaterThan(0);
    expect(convertUnitsDetailed("length", "furlong", 1)).toEqual({
      rows: [],
      error: "unknown-unit",
    });
    expect(convertUnitsDetailed("temperature", "m", 1)).toEqual({
      rows: [],
      error: "unknown-unit",
    });
    expect(convertUnitsDetailed("fuel" as UnitCategory, "m", 1)).toEqual({
      rows: [],
      error: "unknown-category",
    });
    expect(convertUnitsDetailed("length", "m", "5" as unknown as number).error).toBe(
      "not-a-number",
    );
    const ok = convertUnitsDetailed("length", "m", 1);
    expect(ok).not.toHaveProperty("error");
    expect(ok.rows).toEqual(convertUnits("length", "m", 1));
  });
});
