/**
 * Descriptive statistics of a list of numbers: count, sum, mean, median, mode, range,
 * variance and standard deviation, quartiles, interquartile range, outliers, standard
 * error of the mean, coefficient of variation, skewness, kurtosis and a frequency table.
 */

export interface FrequencyRow {
  value: number;
  count: number;
}

export interface StatisticsResult {
  valid: boolean;
  count: number;
  sum: number;
  mean: number;
  median: number;
  /** Every value tied for the highest frequency; empty when no value repeats */
  mode: number[];
  modeFrequency: number;
  min: number;
  max: number;
  range: number;
  populationVariance: number;
  sampleVariance: number;
  populationStdDev: number;
  sampleStdDev: number;
  meanAbsoluteDeviation: number;
  /** Σ(x − mean)², the numerator of both variances */
  sumOfSquares: number;
  /** Sample standard deviation ÷ √n; null below two values */
  standardError: number | null;
  /** Sample standard deviation ÷ |mean|, as a fraction; null below two values or at mean 0 */
  coefficientOfVariation: number | null;
  /** Adjusted Fisher–Pearson skewness (Excel SKEW); null below three values or no spread */
  skewness: number | null;
  /** Excess kurtosis (Excel KURT); null below four values or no spread */
  kurtosis: number | null;
  q1: number;
  q3: number;
  iqr: number;
  /** Values outside the 1.5 × IQR fences */
  outliers: number[];
  sorted: number[];
  /** Every distinct value with how often it occurs, ascending by value */
  frequencies: FrequencyRow[];
}

const EMPTY: StatisticsResult = {
  valid: false,
  count: 0,
  sum: 0,
  mean: 0,
  median: 0,
  mode: [],
  modeFrequency: 0,
  min: 0,
  max: 0,
  range: 0,
  populationVariance: 0,
  sampleVariance: 0,
  populationStdDev: 0,
  sampleStdDev: 0,
  meanAbsoluteDeviation: 0,
  sumOfSquares: 0,
  standardError: null,
  coefficientOfVariation: null,
  skewness: null,
  kurtosis: null,
  q1: 0,
  q3: 0,
  iqr: 0,
  outliers: [],
  sorted: [],
  frequencies: [],
};

export type ParseLang = "en" | "ru";

/**
 * Why the input was read the way it was, for a hint under the field:
 * - `commasAsSeparators` (EN): one run like "100,200,300" could be a 1,000-style
 *   number, but with nothing else to separate the numbers the commas split it.
 * - `commaList` (RU): "1,5,2" has more than one comma without a space, so the
 *   commas split it into numbers instead of being decimal commas.
 * - `spaceGroups`: a standalone "000"-like group, as in "1 000" typed with an
 *   ordinary space, which separates numbers.
 * - `tooLarge`: a value beyond ±MAX_ABS_VALUE was skipped.
 */
export type ParseNote = "commasAsSeparators" | "commaList" | "spaceGroups" | "tooLarge";

export interface ParsedNumbers {
  values: number[];
  /** Entries that were not read as numbers, in input order */
  ignored: string[];
  notes: ParseNote[];
}

/**
 * Larger values are skipped: their squares would overflow a double and turn the
 * variance and the mean into Infinity.
 */
export const MAX_ABS_VALUE = 1e150;

const CURRENCY = "$€£¥₽₸₴₹₩¢";
// No-break, figure, thin and narrow no-break spaces and apostrophes group digits
// ("1 000" copied from a Russian spreadsheet or from this page's own output).
const GROUP_CHARS = "\u00a0\u2007\u2009\u202f'’";
const TOKEN = new RegExp(
  `^([+\\-\u2212\u2013]?)[${CURRENCY}]?([+\\-\u2212\u2013]?)([0-9.,${GROUP_CHARS} eE+\\-]+?)[${CURRENCY}]?%?$`,
);
const EXP = "(?:[eE][+-]?\\d+)?";
const PLAIN_EN = new RegExp(`^(?:\\d+(?:\\.\\d*)?|\\.\\d+)${EXP}$`);
const PLAIN_RU = new RegExp(`^(?:\\d+(?:[.,]\\d*)?|[.,]\\d+)${EXP}$`);
const COMMA_GROUPED = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const SPACE_GROUPED_EN = /^\d{1,3}(?: \d{3})+(?:\.\d+)?$/;
const SPACE_GROUPED_RU = /^\d{1,3}(?: \d{3})+(?:[.,]\d+)?$/;

type Read = { ok: true; value: number } | { ok: false; tooLarge?: boolean };

/**
 * Reads one entry: an optional sign (also the typographic minus U+2212), an
 * optional currency sign before or after, an optional trailing "%", and a number
 * in the page's notation. RU takes "3,5" as 3.5; EN takes "1,000" as 1000 only
 * when `commaGrouping` is set. Anything else, such as "12abc" or "1.2.3", is
 * rejected whole, never cut to its leading digits.
 */
function readNumber(raw: string, lang: ParseLang, commaGrouping: boolean): Read {
  const m = TOKEN.exec(raw);
  if (!m || (m[1] && m[2])) return { ok: false };
  const negative = /[-\u2212\u2013]/.test(m[1] || m[2]);
  let body = m[3].replace(new RegExp(`[${GROUP_CHARS}]`, "g"), " ");

  let normalized: string | null = null;
  if (body.includes(" ")) {
    const grouped = lang === "ru" ? SPACE_GROUPED_RU : SPACE_GROUPED_EN;
    if (grouped.test(body)) normalized = body.replace(/ /g, "").replace(",", ".");
  } else if (lang === "ru") {
    if (PLAIN_RU.test(body)) normalized = body.replace(",", ".");
  } else if (PLAIN_EN.test(body)) {
    normalized = body;
  } else if (commaGrouping && COMMA_GROUPED.test(body)) {
    normalized = body.replace(/,/g, "");
  }
  if (normalized === null) return { ok: false };

  body = normalized;
  const value = Number(body);
  if (!Number.isFinite(value) || Math.abs(value) > MAX_ABS_VALUE) {
    return { ok: false, tooLarge: true };
  }
  // "-0" would print as "-0" in the sorted list.
  return { ok: true, value: negative && value !== 0 ? -value : value };
}

/**
 * Splits a free-form list into numbers and reports what was skipped.
 *
 * Separators: line breaks, tabs and semicolons first; then ordinary spaces; then a
 * comma that is not part of a number. What counts as part of a number depends on
 * the page language:
 * - EN: "1,000" and "$40,000" are one number when the numbers are also separated
 *   by spaces or line breaks (or the entry has a currency sign or a decimal point);
 *   "1,2,3" and "12, 15" are lists.
 * - RU: a single comma between digits is the decimal comma ("3,5 4,5" and
 *   "3,5; 4,5" are two numbers); a comma followed by a space separates numbers
 *   ("3,5, 4,5"); "1,5,2" with two commas is a list of three.
 * - Both: "1 000" is one number when it sits alone on its line (or between
 *   semicolons), or when it is grouped with a no-break space as spreadsheets copy it.
 */
export function parseNumberInput(input: string, lang: ParseLang = "en"): ParsedNumbers {
  const values: number[] = [];
  const ignored: string[] = [];
  const notes = new Set<ParseNote>();
  if (!input) return { values, ignored, notes: [] };

  const pieces = input
    .split(/[\r\n\t;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const multiPiece = pieces.length > 1;

  // A whole piece such as "1 000" or "−1 250,5" is one number in a list that uses
  // line breaks or semicolons; otherwise the piece is split on spaces.
  const chunks: string[] = [];
  for (const piece of pieces) {
    if (multiPiece && piece.includes(" ")) {
      const r = readNumber(piece, lang, true);
      if (r.ok) {
        chunks.push(piece.replace(/ /g, "\u00a0"));
        continue;
      }
    }
    for (const part of piece.split(
      /[ \f\v\u1680\u2000-\u2006\u2008\u200a\u2028\u2029\u205f\u3000]+/,
    )) {
      const chunk = part.replace(/^,+|,+$/g, "");
      if (chunk) chunks.push(chunk);
    }
  }
  const multiChunk = chunks.length > 1;

  const skip = (entry: string, r: Read) => {
    ignored.push(entry);
    if (!r.ok && r.tooLarge) notes.add("tooLarge");
  };

  for (const chunk of chunks) {
    const decorated = /[.%]/.test(chunk) || new RegExp(`[${CURRENCY}]`).test(chunk);
    const whole = readNumber(chunk, lang, multiChunk || decorated);
    if (whole.ok) {
      values.push(whole.value);
      if (/^0\d{2}$/.test(chunk)) notes.add("spaceGroups");
      continue;
    }
    if (!chunk.includes(",")) {
      skip(chunk, whole);
      continue;
    }

    // The commas separate numbers inside this chunk.
    if (lang === "en" && readNumber(chunk, "en", true).ok) notes.add("commasAsSeparators");
    if (lang === "ru" && /\d,\d+,\d/.test(chunk)) notes.add("commaList");
    for (const part of chunk.split(",")) {
      if (!part) continue;
      const r = readNumber(part, lang, false);
      if (r.ok) values.push(r.value);
      else skip(part, r);
    }
  }

  return { values, ignored, notes: [...notes] };
}

/** The numbers of a free-form list; see `parseNumberInput` for the rules. */
export function parseNumberList(input: string, lang: ParseLang = "en"): number[] {
  return parseNumberInput(input, lang).values;
}

/** Linear-interpolation percentile, the same method Excel's QUARTILE.INC uses. */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];

  const position = (sorted.length - 1) * Math.min(1, Math.max(0, p));
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];

  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

/** Distinct values of an ascending list with their counts. */
function countRuns(sorted: number[]): FrequencyRow[] {
  const rows: FrequencyRow[] = [];
  for (const value of sorted) {
    const last = rows[rows.length - 1];
    if (last && last.value === value) last.count++;
    else rows.push({ value, count: 1 });
  }
  return rows;
}

function findMode(rows: FrequencyRow[]): { mode: number[]; frequency: number } {
  let frequency = 0;
  for (const row of rows) {
    if (row.count > frequency) frequency = row.count;
  }

  // Every value appears once — by convention the set has no mode.
  if (frequency < 2) return { mode: [], frequency: 1 };

  return { mode: rows.filter((r) => r.count === frequency).map((r) => r.value), frequency };
}

export function calculateStatistics(values: number[]): StatisticsResult {
  const numbers = values.filter((n) => Number.isFinite(n));
  if (numbers.length === 0) return { ...EMPTY };

  const sorted = [...numbers].sort((a, b) => a - b);
  const count = sorted.length;

  let sum = 0;
  for (const value of sorted) sum += value;
  const mean = sum / count;

  let squaredDeviations = 0;
  let absoluteDeviations = 0;
  for (const value of sorted) {
    const delta = value - mean;
    squaredDeviations += delta * delta;
    absoluteDeviations += Math.abs(delta);
  }

  const populationVariance = squaredDeviations / count;
  const sampleVariance = count > 1 ? squaredDeviations / (count - 1) : 0;
  const sampleStdDev = Math.sqrt(sampleVariance);

  // Skewness and kurtosis use deviations scaled by the sample standard deviation, as
  // Excel's SKEW and KURT do. Data equal to within rounding has no shape to measure.
  const scale = Math.max(Math.abs(sorted[0]), Math.abs(sorted[count - 1]));
  const hasSpread = sampleStdDev > scale * 1e-12;
  let cubed = 0;
  let fourth = 0;
  if (hasSpread) {
    for (const value of sorted) {
      const z = (value - mean) / sampleStdDev;
      cubed += z * z * z;
      fourth += z * z * z * z;
    }
  }
  const n = count;
  const skewness = hasSpread && n >= 3 ? (n / ((n - 1) * (n - 2))) * cubed : null;
  const kurtosis =
    hasSpread && n >= 4
      ? ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * fourth -
        (3 * (n - 1) * (n - 1)) / ((n - 2) * (n - 3))
      : null;

  const median = percentile(sorted, 0.5);
  const q1 = percentile(sorted, 0.25);
  const q3 = percentile(sorted, 0.75);
  const iqr = q3 - q1;

  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;
  const outliers = sorted.filter((value) => value < lowerFence || value > upperFence);

  const frequencies = countRuns(sorted);
  const { mode, frequency } = findMode(frequencies);

  return {
    valid: true,
    count,
    sum,
    mean,
    median,
    mode,
    modeFrequency: frequency,
    min: sorted[0],
    max: sorted[count - 1],
    range: sorted[count - 1] - sorted[0],
    populationVariance,
    sampleVariance,
    populationStdDev: Math.sqrt(populationVariance),
    sampleStdDev,
    meanAbsoluteDeviation: absoluteDeviations / count,
    sumOfSquares: squaredDeviations,
    standardError: count > 1 ? sampleStdDev / Math.sqrt(count) : null,
    coefficientOfVariation: count > 1 && mean !== 0 ? sampleStdDev / Math.abs(mean) : null,
    skewness,
    kurtosis,
    q1,
    q3,
    iqr,
    outliers,
    sorted,
    frequencies,
  };
}

/** Convenience wrapper: parse a raw string and run the full calculation. */
export function calculateStatisticsFromText(
  input: string,
  lang: ParseLang = "en",
): StatisticsResult {
  return calculateStatistics(parseNumberList(input, lang));
}
