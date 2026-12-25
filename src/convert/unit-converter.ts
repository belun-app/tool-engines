/**
 * Converts a value between units of one category (length, weight, temperature, volume, area,
 * speed, time, data size, pressure, energy, power) and returns the amount in every unit of
 * that category.
 *
 * Every factor is exact by definition unless its comment says otherwise: the international
 * yard and pound (1959), the US gallon of 231 cubic inches, the imperial gallon of
 * 4.54609 litres (UK Weights and Measures Act 1985), the standard atmosphere of 101,325 Pa,
 * the thermochemical calorie of 4.184 J, the metric horsepower of 75 kgf·m/s.
 */

export type UnitCategory =
  | "length"
  | "weight"
  | "temperature"
  | "volume"
  | "area"
  | "speed"
  | "time"
  | "data"
  | "pressure"
  | "energy"
  | "power";

/** The categories in the order a picker shows them. */
export const UNIT_CATEGORIES: readonly UnitCategory[] = [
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
];

/**
 * Which system a unit belongs to. `us` and `imperial` matter for volume: a US pint is
 * 473 ml, an imperial (UK) pint 568 ml.
 */
export type UnitSystem = "metric" | "us" | "imperial" | "us-imperial" | "other";

export interface UnitDef {
  /** Unique across all categories. */
  id: string;
  /** English name with the symbol, e.g. "US pints (US pt)". */
  label: string;
  symbol: string;
  system: UnitSystem;
}

export interface ConversionRow {
  unitId: string;
  label: string;
  /** Display string, en-US style without grouping: "1609344", "6.213712e-7", "—". */
  value: string;
  /**
   * The converted number: rounded to 7 significant digits, or to a whole number from
   * 1,000,000 up (so 1 mi is 1,609,344 mm, not 1,609,000); NaN when there is no result.
   */
  amount: number;
}

export interface LinearUnit extends UnitDef {
  /** How many base units (m, kg, l, m², m/s, s, B, Pa, J, W) one of this unit is. */
  factor: number;
}

const u = (
  id: string,
  label: string,
  symbol: string,
  factor: number,
  system: UnitSystem = "metric",
): LinearUnit => ({ id, label, symbol, factor, system });

// Base: metre.
const LENGTH: LinearUnit[] = [
  u("um", "Micrometers (µm)", "µm", 1e-6),
  u("mm", "Millimeters (mm)", "mm", 0.001),
  u("cm", "Centimeters (cm)", "cm", 0.01),
  u("m", "Meters (m)", "m", 1),
  u("km", "Kilometers (km)", "km", 1000),
  u("in", "Inches (in)", "in", 0.0254, "us-imperial"),
  u("ft", "Feet (ft)", "ft", 0.3048, "us-imperial"),
  u("yd", "Yards (yd)", "yd", 0.9144, "us-imperial"),
  u("mi", "Miles (mi)", "mi", 1609.344, "us-imperial"),
  u("nmi", "Nautical miles (nmi)", "nmi", 1852, "other"),
];

// Base: kilogram.
const WEIGHT: LinearUnit[] = [
  u("mg", "Milligrams (mg)", "mg", 1e-6),
  u("ct", "Carats (ct)", "ct", 0.0002),
  u("g", "Grams (g)", "g", 0.001),
  u("kg", "Kilograms (kg)", "kg", 1),
  u("q", "Quintals (q, 100 kg)", "q", 100),
  u("t", "Tonnes (t)", "t", 1000),
  u("oz", "Ounces (oz)", "oz", 0.028349523125, "us-imperial"),
  u("lb", "Pounds (lb)", "lb", 0.45359237, "us-imperial"),
  u("st", "Stone (st)", "st", 6.35029318, "imperial"),
  u("short_ton", "US tons (2,000 lb)", "US ton", 907.18474, "us"),
];

// US liquid gallon is exactly 231 in³ = 3.785411784 l; the smaller US units are exact fractions of it.
const US_GALLON_L = 3.785411784;
// Imperial gallon: exactly 4.54609 l; 8 pints, 160 fluid ounces.
const IMP_GALLON_L = 4.54609;

// Base: litre.
const VOLUME: LinearUnit[] = [
  u("ml", "Milliliters (ml)", "ml", 0.001),
  u("l", "Liters (l)", "l", 1),
  u("m3", "Cubic meters (m³)", "m³", 1000),
  u("tsp", "US teaspoons (tsp)", "tsp", US_GALLON_L / 768, "us"),
  u("tbsp", "US tablespoons (tbsp)", "tbsp", US_GALLON_L / 256, "us"),
  u("fl_oz", "US fluid ounces (fl oz)", "US fl oz", US_GALLON_L / 128, "us"),
  u("cup", "US cups (cup)", "cup", US_GALLON_L / 16, "us"),
  u("pt", "US pints (US pt)", "US pt", US_GALLON_L / 8, "us"),
  u("qt", "US quarts (US qt)", "US qt", US_GALLON_L / 4, "us"),
  u("gal", "US gallons (US gal)", "US gal", US_GALLON_L, "us"),
  u("imp_fl_oz", "Imperial fluid ounces (UK fl oz)", "UK fl oz", IMP_GALLON_L / 160, "imperial"),
  u("imp_pt", "Imperial pints (UK pt)", "UK pt", IMP_GALLON_L / 8, "imperial"),
  u("imp_gal", "Imperial gallons (UK gal)", "UK gal", IMP_GALLON_L, "imperial"),
  // 1 ft³ = 0.3048³ m³ = 28.316846592 l.
  u("ft3", "Cubic feet (ft³)", "ft³", 28.316846592, "us-imperial"),
];

// Base: square metre.
const AREA: LinearUnit[] = [
  u("cm2", "Square centimeters (cm²)", "cm²", 1e-4),
  u("m2", "Square meters (m²)", "m²", 1),
  u("a", "Ares (a, 100 m²)", "a", 100),
  u("ha", "Hectares (ha)", "ha", 10_000),
  u("km2", "Square kilometers (km²)", "km²", 1e6),
  u("in2", "Square inches (in²)", "in²", 0.00064516, "us-imperial"),
  u("ft2", "Square feet (ft²)", "ft²", 0.09290304, "us-imperial"),
  u("yd2", "Square yards (yd²)", "yd²", 0.83612736, "us-imperial"),
  u("ac", "Acres (ac)", "ac", 4046.8564224, "us-imperial"),
  u("mi2", "Square miles (mi²)", "mi²", 2_589_988.110336, "us-imperial"),
];

// Base: metre per second.
const SPEED: LinearUnit[] = [
  u("mps", "Meters per second (m/s)", "m/s", 1),
  u("kmh", "Kilometers per hour (km/h)", "km/h", 1000 / 3600),
  u("mph", "Miles per hour (mph)", "mph", 1609.344 / 3600, "us-imperial"),
  u("fps", "Feet per second (ft/s)", "ft/s", 0.3048, "us-imperial"),
  u("kn", "Knots (kn)", "kn", 1852 / 3600, "other"),
];

// Base: second. A year here is 365 days, a calendar year that is not a leap year.
const TIME: LinearUnit[] = [
  u("ms", "Milliseconds (ms)", "ms", 0.001),
  u("s", "Seconds (s)", "s", 1),
  u("min", "Minutes (min)", "min", 60),
  u("h", "Hours (h)", "h", 3600),
  u("d", "Days (d)", "d", 86_400),
  u("wk", "Weeks (wk)", "wk", 604_800),
  u("yr", "Years (365 days)", "yr", 31_536_000),
];

// Base: byte. Decimal prefixes (kB = 1,000 B) are what drive makers and network speeds use;
// binary ones (KiB = 1,024 B) are what Windows shows as "KB", "MB", "GB".
const DATA: LinearUnit[] = [
  u("bit", "Bits (bit)", "bit", 1 / 8, "other"),
  u("B", "Bytes (B)", "B", 1, "other"),
  u("kB", "Kilobytes (kB, 1,000 B)", "kB", 1e3, "other"),
  u("MB", "Megabytes (MB)", "MB", 1e6, "other"),
  u("GB", "Gigabytes (GB)", "GB", 1e9, "other"),
  u("TB", "Terabytes (TB)", "TB", 1e12, "other"),
  u("KiB", "Kibibytes (KiB, 1,024 B)", "KiB", 1024, "other"),
  u("MiB", "Mebibytes (MiB)", "MiB", 1024 ** 2, "other"),
  u("GiB", "Gibibytes (GiB)", "GiB", 1024 ** 3, "other"),
  u("TiB", "Tebibytes (TiB)", "TiB", 1024 ** 4, "other"),
];

// Base: pascal.
const PRESSURE: LinearUnit[] = [
  u("Pa", "Pascals (Pa)", "Pa", 1),
  u("kPa", "Kilopascals (kPa)", "kPa", 1000),
  u("MPa", "Megapascals (MPa)", "MPa", 1e6),
  u("bar", "Bars (bar)", "bar", 1e5),
  u("atm", "Standard atmospheres (atm)", "atm", 101_325, "other"),
  // Technical atmosphere, 1 kgf/cm² = 98,066.5 Pa.
  u("at", "Kilograms-force per cm² (kgf/cm²)", "kgf/cm²", 98_066.5, "other"),
  // Conventional millimetre of mercury.
  u("mmHg", "Millimeters of mercury (mmHg)", "mmHg", 133.322387415, "other"),
  // 1 lbf/in² = 0.45359237 kg × 9.80665 m/s² / 0.00064516 m².
  u("psi", "Pounds per square inch (psi)", "psi", 6894.757293168361, "us-imperial"),
];

// Base: joule.
const ENERGY: LinearUnit[] = [
  u("J", "Joules (J)", "J", 1),
  u("kJ", "Kilojoules (kJ)", "kJ", 1000),
  u("cal", "Calories (cal)", "cal", 4.184, "other"),
  u("kcal", "Kilocalories (kcal)", "kcal", 4184, "other"),
  u("Wh", "Watt-hours (Wh)", "Wh", 3600),
  u("kWh", "Kilowatt-hours (kWh)", "kWh", 3.6e6),
  // International Table BTU.
  u("BTU", "British thermal units (BTU)", "BTU", 1055.05585262, "us-imperial"),
];

// Base: watt.
const POWER: LinearUnit[] = [
  u("W", "Watts (W)", "W", 1),
  u("kW", "Kilowatts (kW)", "kW", 1000),
  // 75 kgf·m/s = 75 × 9.80665 W.
  u("hp_metric", "Metric horsepower (PS)", "PS", 735.49875, "other"),
  // 550 ft·lbf/s.
  u("hp", "Mechanical horsepower (hp)", "hp", 745.6998715822702, "us-imperial"),
];

const TEMPERATURE: UnitDef[] = [
  { id: "c", label: "Celsius (°C)", symbol: "°C", system: "metric" },
  { id: "f", label: "Fahrenheit (°F)", symbol: "°F", system: "us" },
  { id: "k", label: "Kelvin (K)", symbol: "K", system: "metric" },
];

const LINEAR: Record<Exclude<UnitCategory, "temperature">, LinearUnit[]> = {
  length: LENGTH,
  weight: WEIGHT,
  volume: VOLUME,
  area: AREA,
  speed: SPEED,
  time: TIME,
  data: DATA,
  pressure: PRESSURE,
  energy: ENERGY,
  power: POWER,
};

/** −273.15 °C: no temperature is lower. */
export const ABSOLUTE_ZERO_C = -273.15;

/** From this magnitude up, amounts are whole numbers instead of 7 significant digits. */
export const WHOLE_FROM = 1e6;
/** Amounts at or above this magnitude, or below {@link SMALL_BELOW}, are shown with an exponent. */
export const HUGE_FROM = 1e15;
export const SMALL_BELOW = 1e-6;

/**
 * Rounds a converted number for display: 7 significant digits, or the nearest whole
 * number from 1,000,000 to 10¹⁵ (whole digits are never cut). NaN for non-finite input.
 */
export function roundAmount(n: number): number {
  if (!Number.isFinite(n)) return Number.NaN;
  const abs = Math.abs(n);
  const r = abs >= WHOLE_FROM && abs < HUGE_FROM ? Math.round(n) : Number(n.toPrecision(7));
  return r === 0 ? 0 : r; // no "-0"
}

/**
 * Splits a rounded amount for display. `exponent` is 0 for plain numbers (1,609,344; 0.000001)
 * and the power of ten otherwise: 6.213712e-7 → { mantissa: 6.213712, exponent: -7 }.
 */
export function splitAmount(amount: number): { mantissa: number; exponent: number } {
  const abs = Math.abs(amount);
  if (!Number.isFinite(amount) || abs === 0 || (abs >= SMALL_BELOW && abs < HUGE_FROM)) {
    return { mantissa: amount, exponent: 0 };
  }
  const [m, e] = amount.toExponential().split("e");
  return { mantissa: Number(m), exponent: Number(e) };
}

/** en-US display string of a rounded amount, without grouping ("1609344", "6.213712e-7"). */
export function formatAmount(amount: number): string {
  if (!Number.isFinite(amount)) return "—";
  const { mantissa, exponent } = splitAmount(amount);
  if (exponent !== 0) return `${mantissa}e${exponent}`;
  // toString switches to "1e-7" style below 1e-6, which splitAmount already handled.
  return String(mantissa);
}

function toCelsius(value: number, fromUnit: string): number {
  if (fromUnit === "f") return ((value - 32) * 5) / 9;
  if (fromUnit === "k") return value - 273.15;
  return value;
}

function fromCelsius(celsius: number, toUnit: string): number {
  if (toUnit === "f") return (celsius * 9) / 5 + 32;
  if (toUnit === "k") return celsius + 273.15;
  return celsius;
}

/** The units of a category, in display order ([] for an unknown category). */
export function getUnits(category: UnitCategory): UnitDef[] {
  if (category === "temperature") return TEMPERATURE;
  return LINEAR[category] ?? [];
}

/** Every unit with its category, for label tables and pickers. */
export function allUnits(): { category: UnitCategory; unit: UnitDef }[] {
  return UNIT_CATEGORIES.flatMap((category) =>
    getUnits(category).map((unit) => ({ category, unit })),
  );
}

/**
 * Why a conversion produced no numbers:
 * - `not-a-number`: the value is NaN or infinite (rows are still listed, with NaN amounts).
 * - `below-absolute-zero`: a temperature colder than −273.15 °C / −459.67 °F / 0 K (rows with
 *   NaN amounts, as for `not-a-number`).
 * - `unknown-category`: the category is not one of {@link UnitCategory} (no rows).
 * - `unknown-unit`: the unit id is not in the category (no rows).
 */
export type UnitConversionError =
  | "not-a-number"
  | "below-absolute-zero"
  | "unknown-category"
  | "unknown-unit";

export interface UnitConversionResult {
  rows: ConversionRow[];
  /** Absent when every row holds a real number. */
  error?: UnitConversionError;
}

function emptyRows(units: UnitDef[]): ConversionRow[] {
  return units.map((d) => ({ unitId: d.id, label: d.label, value: "—", amount: Number.NaN }));
}

function row(d: UnitDef, n: number): ConversionRow {
  const amount = roundAmount(n);
  return { unitId: d.id, label: d.label, value: formatAmount(amount), amount };
}

/** {@link convertUnits} with the reason when there is nothing to show. */
export function convertUnitsDetailed(
  category: UnitCategory,
  fromUnit: string,
  value: number,
): UnitConversionResult {
  if (!UNIT_CATEGORIES.includes(category)) return { rows: [], error: "unknown-category" };
  const units = getUnits(category);
  if (!units.some((d) => d.id === fromUnit)) return { rows: [], error: "unknown-unit" };

  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { rows: emptyRows(units), error: "not-a-number" };
  }

  if (category === "temperature") {
    const celsius = toCelsius(value, fromUnit);
    // A small tolerance: −459.67 °F is exactly absolute zero but comes out a hair below it.
    if (celsius < ABSOLUTE_ZERO_C - 1e-9) {
      return { rows: emptyRows(units), error: "below-absolute-zero" };
    }
    return {
      rows: TEMPERATURE.map((d) => row(d, d.id === fromUnit ? value : fromCelsius(celsius, d.id))),
    };
  }

  const linear = units as LinearUnit[];
  const from = linear.find((d) => d.id === fromUnit) as LinearUnit;
  const base = value * from.factor;
  return { rows: linear.map((d) => row(d, d.id === fromUnit ? value : base / d.factor)) };
}

/**
 * Convert a value from one unit to every unit of its category. A value that is not a finite
 * number, or a temperature below absolute zero, gives rows with NaN amounts and "—"; an
 * unknown category or unit gives no rows. Use {@link convertUnitsDetailed} for the reason.
 */
export function convertUnits(
  category: UnitCategory,
  fromUnit: string,
  value: number,
): ConversionRow[] {
  return convertUnitsDetailed(category, fromUnit, value).rows;
}

/** One conversion, rounded like the rows: `convertOne("length", "in", "cm", 1)` → 2.54. */
export function convertOne(
  category: UnitCategory,
  fromUnit: string,
  toUnit: string,
  value: number,
): number {
  const hit = convertUnits(category, fromUnit, value).find((r) => r.unitId === toUnit);
  return hit ? hit.amount : Number.NaN;
}
