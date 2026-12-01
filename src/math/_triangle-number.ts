/** Lengths as they are written in a problem: 3.5, 3/4, 1 1/2, √2, 5√3, √3/2, 3 cm. */

import { parseDecimal } from "../_num.js";

const NUM = "(\\d+(?:[.,]\\d+)?)";
const ROOT = new RegExp(
  `^(?:${NUM}\\s*[*·×]?\\s*)?(?:√|sqrt|корень(?:\\s+из)?)\\s*(?:${NUM}|\\(\\s*${NUM}\\s*\\))\\s*(?:\\/\\s*${NUM})?$`,
  "i",
);
const FRACTION = new RegExp(`^(?:(\\d+)\\s+)?${NUM}\\s*[/⁄]\\s*${NUM}$`);

const num = (s: string | undefined, otherwise: number) =>
  s === undefined ? otherwise : Number(s.replace(",", "."));

/** "см" before "м" does not matter: a name must follow a digit or a bracket. */
const UNITS: ReadonlyArray<[unit: string, names: string]> = [
  ["mm", "mm|millimet(?:er|re)s?|мм|миллиметр(?:а|ов)?"],
  ["cm", "cm|centimet(?:er|re)s?|см|сантиметр(?:а|ов)?"],
  ["dm", "dm|decimet(?:er|re)s?|дм|дециметр(?:а|ов)?"],
  ["m", "m|met(?:er|re)s?|м|метр(?:а|ов)?"],
  ["km", "km|kilomet(?:er|re)s?|км|километр(?:а|ов)?"],
  ["in", "in|inch(?:es)?|дюйм(?:а|ов)?"],
  ["ft", "ft|foot|feet|фут(?:а|ов)?"],
  ["yd", "yds?|yards?|ярд(?:а|ов)?"],
  ["mi", "mi|miles?|мил[яиь]"],
];
const UNIT_TAILS = UNITS.map(([unit, names]) => ({
  unit,
  tail: new RegExp(`^(.*[\\d)])\\s*(?:${names})\\.?(²|\\^?2)?$`, "i"),
}));

/**
 * "3 cm" → { text: "3", unit: "cm" }. `area`: the unit may be squared (10 cm²); a squared
 * unit after a length is left in the text, which then is not a length.
 */
export function splitUnit(
  input: string | null | undefined,
  area = false,
): { text: string; unit: string | null } {
  const text = (input ?? "").trim();
  for (const { unit, tail } of UNIT_TAILS) {
    const found = tail.exec(text);
    if (found && (area || !found[2])) return { text: found[1].trim(), unit };
  }
  return { text, unit: null };
}

/** A length (or, with `area`, an area); a unit after the number is read past. */
export function parseLength(input: string | null | undefined, lang: string, area = false): number {
  return parseMagnitude(splitUnit(input, area).text, lang);
}

/** The number, or NaN when the text is not one of the forms above (without a unit). */
export function parseMagnitude(input: string | null | undefined, lang: string): number {
  const s = (input ?? "").replace(/\s+/g, " ").trim();
  if (s === "") return Number.NaN;
  const sign = /^[-−–]/.test(s) ? -1 : 1;
  const body = s.replace(/^[-−–+]\s*/, "");

  const root = ROOT.exec(body);
  if (root) {
    const d = num(root[4], 1);
    const value = num(root[1], 1) * Math.sqrt(num(root[2] ?? root[3], 0));
    return d === 0 ? Number.NaN : (sign * value) / d;
  }
  const fraction = FRACTION.exec(body);
  if (fraction) {
    const d = num(fraction[3], 1);
    return d === 0 ? Number.NaN : sign * (num(fraction[1], 0) + num(fraction[2], 0) / d);
  }
  const plain = parseDecimal(s, lang);
  return plain.ok ? plain.value : Number.NaN;
}
