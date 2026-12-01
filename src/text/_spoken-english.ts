/**
 * English text the way it is said: "$48.6 million" is one word and a half on paper and six
 * out loud. Every token is turned into the words a reader would say, so a script full of
 * figures is not timed as if "$17,350,000" took as long as "a".
 */

export interface SpokenToken {
  /** Words as said, in order, lower-cased only where they were spelled out here. */
  words: string[];
  /** True when the token is not simply read as written. */
  changed: boolean;
  /** Tokens after this one that were consumed ("million" after "$48.6"). */
  consumed: number;
}

const ONES =
  /* @__PURE__ */ "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const TENS = /* @__PURE__ */ "x x twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SCALES = ["", "thousand", "million", "billion", "trillion"];
const ORDINALS: Record<string, string> = {
  one: "first",
  two: "second",
  three: "third",
  five: "fifth",
  eight: "eighth",
  nine: "ninth",
  twelve: "twelfth",
};
const MONTHS =
  /* @__PURE__ */ "January February March April May June July August September October November December".split(
    " ",
  );

const below100 = (n: number): string[] =>
  n < 20 ? [ONES[n]] : n % 10 ? [TENS[Math.floor(n / 10)], ONES[n % 10]] : [TENS[n / 10]];

const below1000 = (n: number): string[] =>
  n < 100
    ? below100(n)
    : [ONES[Math.floor(n / 100)], "hundred", ...(n % 100 ? below100(n % 100) : [])];

const digits = (s: string): string[] => [...s].map((d) => ONES[Number(d)]);

/** A whole number as American English says it, without "and". Digits one by one above 999 trillion. */
export function integerWords(value: string): string[] {
  const clean = value.replace(/^0+(?=\d)/, "");
  if (clean.length > 15) return digits(clean);
  if (clean === "0") return ["zero"];
  const out: string[] = [];
  const groups: string[] = [];
  for (let end = clean.length; end > 0; end -= 3) {
    groups.unshift(clean.slice(Math.max(0, end - 3), end));
  }
  groups.forEach((group, i) => {
    const n = Number(group);
    if (n === 0) return;
    out.push(...below1000(n));
    const scale = SCALES[groups.length - 1 - i];
    if (scale) out.push(scale);
  });
  return out;
}

/** 2026 → twenty twenty six; 1905 → nineteen oh five; 2000 → two thousand. */
export function yearWords(year: number): string[] {
  const hi = Math.floor(year / 100);
  const lo = year % 100;
  if (year % 1000 === 0 || (hi === 20 && lo < 10)) return integerWords(String(year));
  if (lo === 0) return [...below100(hi), "hundred"];
  return [...below100(hi), ...(lo < 10 ? ["oh", ONES[lo]] : below100(lo))];
}

function ordinalWords(value: string): string[] {
  const words = integerWords(value);
  const last = words[words.length - 1];
  const next = ORDINALS[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return [...words.slice(0, -1), next];
}

/** "1,250" → whole number; "3.14" → three point one four; "007" → digit by digit. */
function numberWords(raw: string): string[] {
  const [whole, fraction] = raw.replace(/,/g, "").split(".");
  const head = /^0\d/.test(whole) && !fraction ? digits(whole) : integerWords(whole || "0");
  return fraction ? [...head, "point", ...digits(fraction)] : head;
}

const isOne = (raw: string) => /^1$/.test(raw);

/** A number where a bare four-digit figure is most likely a year. */
function plainNumber(raw: string): string[] {
  if (/^(1[1-9]|20)\d\d$/.test(raw)) return yearWords(Number(raw));
  return numberWords(raw);
}

const CURRENCY: Record<string, [string, string]> = {
  $: ["dollar", "dollars"],
  "£": ["pound", "pounds"],
  "€": ["euro", "euros"],
  "¥": ["yen", "yen"],
  "₹": ["rupee", "rupees"],
};

const SUFFIX_SCALE: Record<string, string> = {
  k: "thousand",
  m: "million",
  mn: "million",
  b: "billion",
  bn: "billion",
  t: "trillion",
  tn: "trillion",
};

const SCALE_WORD = /^(hundred|thousand|million|billion|trillion)$/i;

const UNITS: Record<string, string> = {
  km: "kilometers",
  m: "meters",
  cm: "centimeters",
  mm: "millimeters",
  kg: "kilograms",
  g: "grams",
  mg: "milligrams",
  lb: "pounds",
  lbs: "pounds",
  oz: "ounces",
  ft: "feet",
  ml: "milliliters",
  l: "liters",
  mph: "miles per hour",
  "km/h": "kilometers per hour",
  kb: "kilobytes",
  mb: "megabytes",
  gb: "gigabytes",
  tb: "terabytes",
  hz: "hertz",
  khz: "kilohertz",
  mhz: "megahertz",
  ghz: "gigahertz",
  w: "watts",
  kw: "kilowatts",
  kwh: "kilowatt hours",
  ms: "milliseconds",
  s: "seconds",
  sec: "seconds",
  min: "minutes",
  h: "hours",
  hr: "hours",
  hrs: "hours",
  x: "times",
  "°c": "degrees Celsius",
  "°f": "degrees Fahrenheit",
  "°": "degrees",
};

const ABBREVIATIONS: Record<string, string> = {
  "dr.": "doctor",
  "mr.": "mister",
  "mrs.": "missus",
  "ms.": "miz",
  "prof.": "professor",
  "vs.": "versus",
  vs: "versus",
  "etc.": "et cetera",
  "e.g.": "for example",
  "i.e.": "that is",
  "a.m.": "A M",
  "p.m.": "P M",
  "approx.": "approximately",
  "dept.": "department",
  "w/": "with",
  "w/o": "without",
};

/** Initialisms with a vowel in them; those without one are spelled out anyway. */
const INITIALISMS = /* @__PURE__ */ new Set(
  "AI API ATM BA CEO CFO CIO CIA COO CTO DIY DNA EPA ETA EU EV FAQ FBI FDA GDP GPA HIV HR IBM ID IMF IP IPO IQ IRS IT IV KPI LA MBA MIT MRI NBA NFL NGO NHS NYU OECD OK PC PHD PR QA RAM ROI ROIC RNA SEO TV UAE UCLA UFO UI UK UN URL US USA USB UX VAT VIP VPN WHO XML".split(
    " ",
  ),
);

const letters = (s: string): string[] => [...s.replace(/[^A-Za-z]/g, "")];

const isTime = /^([01]?\d|2[0-4]):([0-5]\d)(?:\s?(am|pm))?$/i;

function timeWords(hour: string, minute: string, half?: string): string[] {
  const h = below100(Number(hour));
  const m = Number(minute);
  const mins = m === 0 ? (half ? [] : ["o'clock"]) : m < 10 ? ["oh", ONES[m]] : below100(m);
  return [...h, ...mins, ...(half ? letters(half.toUpperCase()) : [])];
}

function dateWords(month: number, day: number, year?: string): string[] {
  const y = year ? (year.length === 2 ? `20${year}` : year) : "";
  return [MONTHS[month - 1], ...ordinalWords(String(day)), ...(y ? yearWords(Number(y)) : [])];
}

/** www.belun.app/text → belun dot app slash text. The protocol and "www." are not said. */
function addressWords(core: string): string[] {
  const body = core.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  const out: string[] = [];
  const said: Record<string, string> = {
    ".": "dot",
    "/": "slash",
    "@": "at",
    "-": "dash",
    _: "underscore",
    ":": "colon",
    "?": "question mark",
    "=": "equals",
    "&": "and",
    "#": "hash",
  };
  for (const part of body.replace(/\/$/, "").match(/[A-Za-z]+|\d+|[^A-Za-z\d]/g) ?? []) {
    if (/^\d+$/.test(part)) out.push(...numberWords(part));
    else out.push(...(said[part] ?? part).split(" "));
  }
  return out;
}

const ADDRESS =
  /^(https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.]+|[a-z\d-]+\.(com|org|net|edu|gov|io|app|ai|dev|co|uk|us|eu|info|tv|me)(\/\S*)?)$/i;

const NUM = "(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?";
const MONEY = /* @__PURE__ */ new RegExp(`^([$£€¥₹])(${NUM})(k|mn|m|bn|b|tn|t)?$`, "i");
const PERCENT = /* @__PURE__ */ new RegExp(`^([+−-]?)(${NUM})%$`);
const RANGE = /* @__PURE__ */ new RegExp(`^([$£€¥₹]?)(${NUM})[–—-](${NUM})(%?)$`);
const UNIT = /* @__PURE__ */ new RegExp(`^(${NUM})(km/h|°[cf]?|[a-z]{1,4})$`, "i");
const PLAIN = /* @__PURE__ */ new RegExp(`^([+−-]?)(${NUM})$`);

/** Words of one token with its outer punctuation removed, or null when it is read as written. */
function expand(core: string, next: string): { words: string[]; consumed?: number } | null {
  let m: RegExpMatchArray | null;
  const scaleNext = SCALE_WORD.test(next);

  m = core.match(MONEY);
  if (m) {
    const [, symbol, value, suffix] = m;
    const [one, many] = CURRENCY[symbol];
    const scale = suffix ? [SUFFIX_SCALE[suffix.toLowerCase()]] : [];
    if (!suffix && scaleNext) {
      return { words: [...numberWords(value), next.toLowerCase(), many], consumed: 1 };
    }
    const cents = value.match(/^([\d,]+)\.(\d\d)$/);
    if (cents && !suffix) {
      const whole = cents[1].replace(/,/g, "");
      const minor = Number(cents[2]);
      return {
        words: [
          ...numberWords(whole),
          isOne(whole) ? one : many,
          ...(minor ? below100(minor) : []),
        ],
      };
    }
    return { words: [...numberWords(value), ...scale, isOne(value) && !suffix ? one : many] };
  }

  m = core.match(PERCENT);
  if (m) {
    const sign = m[1] === "+" ? ["plus"] : m[1] ? ["minus"] : [];
    return { words: [...sign, ...numberWords(m[2]), "percent"] };
  }

  m = core.match(isTime);
  if (m) return { words: timeWords(m[1], m[2], m[3]) };
  m = core.match(/^(1[0-2]|[1-9])(am|pm)$/i);
  if (m) return { words: timeWords(m[1], "00", m[2]) };

  m = core.match(/^(\d{4})-(\d\d)-(\d\d)$/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
    return { words: dateWords(Number(m[2]), Number(m[3]), m[1]) };
  }
  m = core.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d\d)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const [month, day] = a > 12 ? [b, a] : [a, b];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { words: dateWords(month, day, m[3]) };
    }
  }

  // Phone numbers are said digit by digit.
  if (/^\+?\d[\d().-]{8,}\d$/.test(core) && /^\+?[\d().-]+$/.test(core)) {
    const only = core.replace(/\D/g, "");
    const separators = core.replace(/[\d+]/g, "").length;
    if (separators >= 2 && only.length >= 7 && only.length <= 15) {
      return { words: [...(core.startsWith("+") ? ["plus"] : []), ...digits(only)] };
    }
  }

  m = core.match(/^([\d,]+)(st|nd|rd|th)$/i);
  if (m) return { words: ordinalWords(m[1].replace(/,/g, "")) };

  m = core.match(/^(\d{2}|\d{4})s$/);
  if (m) {
    const words = m[1].length === 4 ? yearWords(Number(m[1])) : below100(Number(m[1]));
    const last = words[words.length - 1];
    const plural = last.endsWith("y") ? `${last.slice(0, -1)}ies` : `${last}s`;
    return { words: [...words.slice(0, -1), plural] };
  }

  m = core.match(RANGE);
  if (m) {
    const unit = m[1] ? [CURRENCY[m[1]][1]] : m[4] ? ["percent"] : [];
    return { words: [...plainNumber(m[2]), "to", ...plainNumber(m[3]), ...unit] };
  }

  m = core.match(/^(\d{1,3})\/(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if ((a === 24 && b === 7) || (a === 50 && b === 50)) {
      return { words: [...below100(a), ...below100(b)] };
    }
    if (b === 2) return { words: [...below1000(a), a === 1 ? "half" : "halves"] };
    if (b === 4) return { words: [...below1000(a), a === 1 ? "quarter" : "quarters"] };
    if (a < b && b <= 20 && b > 2) {
      const part = ordinalWords(String(b)).join(" ");
      return { words: [...below1000(a), a === 1 ? part : `${part}s`] };
    }
    return { words: [...below1000(a), "over", ...below1000(b)] };
  }

  m = core.match(PLAIN);
  if (m) {
    const sign = m[1] === "+" ? ["plus"] : m[1] ? ["minus"] : [];
    const words = scaleNext ? numberWords(m[2]) : plainNumber(m[2]);
    return { words: [...sign, ...words] };
  }

  m = core.match(/^#(\d[\d,]*)$/);
  if (m) return { words: ["number", ...numberWords(m[1])] };

  m = core.match(UNIT);
  if (m) {
    const unit = m[2].toLowerCase();
    // "5M" is five million, "5m" is five meters; "5K" is five thousand.
    if (/^[KMB]$/.test(m[2]) || /^(bn|mn|tn|k)$/.test(unit)) {
      return { words: [...numberWords(m[1]), SUFFIX_SCALE[unit]] };
    }
    // "5G" is a network, "5g" is a weight; watts and liters are written in capitals.
    const name = /^[A-Z]$/.test(m[2]) && !/[WL]/.test(m[2]) ? undefined : UNITS[unit];
    if (name) {
      const words = name.split(" ");
      if (isOne(m[1]) && /s$/.test(words[0]) && words[0] !== "degrees") {
        words[0] = words[0] === "feet" ? "foot" : words[0].replace(/s$/, "");
      }
      return { words: [...numberWords(m[1]), ...words] };
    }
    return { words: [...numberWords(m[1]), ...letters(m[2].toUpperCase())] };
  }

  if (core === "&") return { words: ["and"] };
  if (core === "@") return { words: ["at"] };
  if (core === "+") return { words: ["plus"] };
  if (core === "=") return { words: ["equals"] };
  if (core === "%") return { words: ["percent"] };

  if (ADDRESS.test(core)) return { words: addressWords(core) };

  // R&D, AT&T
  if (/^[A-Z]{1,3}(&[A-Z]{1,3})+$/.test(core)) {
    return { words: core.split("&").flatMap((p, i) => (i ? ["and", ...letters(p)] : letters(p))) };
  }
  // U.S., U.K., D.C.
  if (/^([A-Z]\.){2,}[A-Z]?$/.test(core)) return { words: letters(core) };
  // FBI, CEOs, PhD
  m = core.match(/^([A-Z]{2,5}|PhD)(?:['’]?s)?$/);
  if (m) {
    const name = m[1].toUpperCase();
    // "IT IS TIME" in capitals is a sentence; "US EPA" is two initialisms.
    const shouted = /^[A-Z]{2,}$/.test(next) && /[AEIOUY]/.test(next) && !INITIALISMS.has(next);
    if (shouted && /[AEIOUY]/.test(name)) return null;
    if (INITIALISMS.has(name) || !/[AEIOUY]/.test(name)) return { words: letters(name) };
  }
  // Q3, B2B, COVID-19, GPT-5, 4K
  if (/\d/.test(core) && /^[A-Za-z\d-]+$/.test(core) && core.length <= 14) {
    const words: string[] = [];
    for (const part of core.match(/\d+|[A-Za-z]+/g) ?? []) {
      if (/\d/.test(part)) words.push(...plainNumber(part));
      else if (part.length <= 4 && part === part.toUpperCase() && !/[AEIOU]/.test(part)) {
        words.push(...letters(part));
      } else words.push(part);
    }
    return { words };
  }
  return null;
}

/** A hyphenated number written in words is as long as the same number in digits. */
const TENS_UNITS =
  /^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-(one|two|three|four|five|six|seven|eight|nine|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)$/i;

const hasSound = (s: string) => /[\p{L}\p{Nd}]/u.test(s);

/**
 * The words said for `token`. `next` is the token after it, needed for "$48.6 million".
 * A token with no letter or digit (a lone dash, an emoji) is not said and returns no words.
 */
export function speakToken(token: string, next = ""): SpokenToken {
  const asIs = (): SpokenToken => ({
    words: hasSound(token) ? [token] : [],
    changed: false,
    consumed: 0,
  });

  // Most of any text: a plain word in small letters.
  if (/^[a-z'’]+[,;:!?]*$/.test(token) && token !== "vs") return asIs();

  const lower = token.replace(/^[("“‘'[]+|[)"”’'\],;:!?]+$/g, "").toLowerCase();
  if (lower in ABBREVIATIONS) {
    return { words: ABBREVIATIONS[lower].split(" "), changed: true, consumed: 0 };
  }

  // A dash without spaces joins two words: "ground—and".
  if (/\p{L}(?:[—–]|\.{3}|…)\p{L}/u.test(token) || /^\p{L}+\/\p{L}+\W*$/u.test(token)) {
    if (!ADDRESS.test(token)) {
      const parts = token.split(/[—–…/]|\.{3}/).filter(hasSound);
      const words = parts.flatMap((p) => speakToken(p).words);
      return { words, changed: true, consumed: 0 };
    }
  }

  let core = token.replace(/^[("“‘'[{<*_~`]+/, "").replace(/[)"”’'\]}>*_~`,;:!?]+$/, "");
  // The full stop of the sentence, but not that of "U.S."
  if (!/^([A-Za-z]\.){2,}$/.test(core)) core = core.replace(/[.…,;:!?]+$/, "");
  core = core.replace(/[)"”’'\]]+$/, "");
  if (!core) return asIs();

  const bareNext = next.replace(/[^A-Za-z].*$/, "");
  const said = expand(core, bareNext);
  if (said) return { words: said.words, changed: true, consumed: said.consumed ?? 0 };
  if (TENS_UNITS.test(core)) return { words: core.split("-"), changed: false, consumed: 0 };
  return asIs();
}

/** Words the spelling rules get wrong often enough to matter in running text. */
const IRREGULAR: Record<string, number> = {
  something: 2,
  sometimes: 2,
  someone: 2,
  somewhere: 2,
  everywhere: 3,
  anyone: 3,
  area: 3,
  areas: 3,
  idea: 3,
  ideas: 3,
  being: 2,
  create: 2,
  created: 3,
  creates: 2,
  creating: 3,
  science: 2,
  quiet: 2,
  quietly: 3,
  hour: 2,
  hours: 2,
  different: 3,
  every: 2,
  everyone: 3,
  everything: 3,
  everyday: 3,
  business: 2,
  unique: 2,
  people: 2,
  real: 1,
  really: 2,
  our: 1,
  one: 1,
  once: 1,
  entire: 3,
  entirely: 4,
  require: 3,
  requires: 3,
  therefore: 2,
  elsewhere: 2,
  evening: 2,
  interest: 2,
  several: 2,
  useful: 2,
  hundred: 2,
  million: 2,
  billion: 2,
  trillion: 2,
  ratio: 3,
  client: 2,
  clients: 2,
  layout: 2,
  metres: 2,
  missus: 2,
};

/** Spellings with a vowel letter that is not said. */
const SILENT = [
  /.ely$/,
  /[^aeiouyl]eless/,
  /[^aeiouy]eful/,
  /[^aeiouylr]ement/,
  /^(?:some|fore|use|side|like|where|there|here|name|line|time|type|note|space|base|home|safe|life)(?=[a-z]{3})/,
  /ically$/,
];

/** Neighbouring vowels said apart, and endings with a syllable of their own. */
const APART = [
  /(?:^|[^cstg])ia(?!r?$)/,
  /[^aeiou]ier$/,
  /riet/,
  /dien/,
  /iu/,
  /(?:^|[^cstgxn])io/,
  /ii/,
  /^mc/,
  /ism$/,
  /^coa[dglx]./,
  /(?:^|[^gq])ua[^uieoy]/,
  /dnt$/,
  /[aeouy]ing(?:ly)?$/,
  /^re[aeiou](?!d|l|ch|s|p)/,
  /eo(?!u|pl)/,
  /[aeo]yer/,
];

/**
 * Syllables of an English word by its spelling, for averages over a text. Against the CMU
 * Pronouncing Dictionary it is right for 98% of running words (30,000 words of this site's
 * English pages) and within 1% on the total.
 */
export function syllablesOf(word: string): number {
  // A letter of an initialism: one syllable, three for W.
  if (/^[A-Z]$/.test(word)) return word === "W" ? 3 : 1;
  const w = word
    .toLowerCase()
    .replace(/['’]s$/, "s")
    .replace(/[^a-z]/g, "");
  if (!w) return /[\p{L}\p{Nd}]/u.test(word) ? 1 : 0;
  if (Object.hasOwn(IRREGULAR, w)) return IRREGULAR[w];
  if (w.length <= 3) return Math.max(1, (w.replace(/e$/, "").match(/[aeiouy]+/g) ?? []).length);
  let s = w;
  if (/[^dt]ed$/.test(s)) s = s.replace(/([^e])ed$/, "$1d");
  else if (/es$/.test(s)) {
    if (!/(?:[cgsxz]|ch|sh|[^aeiouy]l)es$/.test(s)) s = s.replace(/es$/, "s");
  } else if (!/[^aeiouyl]le$/.test(s)) s = s.replace(/e$/, "");
  let n = (s.match(/[aeiouy]+/g) ?? []).length;
  for (const rule of SILENT) if (rule.test(w)) n--;
  for (const rule of APART) if (rule.test(w)) n++;
  return Math.max(1, n);
}
