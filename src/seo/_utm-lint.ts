/**
 * Finds mistakes in UTM values (before a link is published) and in a finished tagged link, and
 * repairs what can be repaired without guessing the author's intent.
 */

import { slugify } from "../convert/url-slug-generator.js";
import {
  type Ga4MediumVerdict,
  ga4Channel,
  ga4ChannelForMedium,
  isSiteName,
  listedSource,
} from "./_utm-channels.js";
import {
  UTM_NAMES,
  cleanUtmValue,
  decodeComponent,
  encodeUtmValue,
  findMacros,
  isTemplateBase,
  mapOutsideMacros,
  parseWebUrl,
} from "./_utm-core.js";
import { macroProblem } from "./_utm-platforms.js";

export type UtmIssueLevel = "error" | "warning" | "note";

export const UTM_VALUE_CODES = [
  "missing-source",
  "missing-medium",
  "missing-campaign",
  "swapped",
  "unassigned",
  "campaign-channel",
  "source-list",
  "email",
  "sample",
  "source-url",
  "macro-style",
  "macro-missing",
  "uppercase",
  "spaces",
  "non-ascii",
  "long",
] as const;

export const UTM_LINK_CODES = [
  "not-a-link",
  "whitespace",
  "html-amp",
  "no-question",
  "second-question",
  "fragment",
  "typo",
  "key-case",
  "duplicate",
  "empty",
  "double-encoded",
  "macro-encoded",
  "macro-left",
  "unknown",
  "shortener",
  "separators",
] as const;

export type UtmIssueCode = (typeof UTM_VALUE_CODES)[number] | (typeof UTM_LINK_CODES)[number];

export interface UtmIssue {
  code: UtmIssueCode;
  level: UtmIssueLevel;
  /** The parameter the issue is about. */
  param?: string;
  /** The offending value (or the detail named in the code's description). */
  value?: string;
  /** What it should be, or the second detail. */
  to?: string;
  /** Parameter values to set to resolve the issue. */
  fix?: Record<string, string>;
}

/** GA4 reads at most this many characters of the page address. */
export const GA4_PAGE_LOCATION_MAX = 1000;

/** Frequent utm_medium values GA4 has no rule for → the value that says the same. */
const MEDIUM_FIX = new Map<string, string>();
const mediumFix = (to: string, from: string) => {
  for (const m of from.split(" ")) MEDIUM_FIX.set(m, to);
};
mediumFix(
  "referral",
  "qr qrcode qr_code qr-code print flyer offline blog guest_post guest-post article pr press web website partner partners listing",
);
mediumFix("email", "newsletter newsletters mail mailing mailer edm digest e-mailing");
mediumFix("affiliate", "affiliates affiliation aff");
mediumFix(
  "social",
  "facebook instagram telegram tg vk linkedin twitter tiktok pinterest reddit whatsapp post posts story stories bio reels organic_social organic-social socials smm",
);
mediumFix("display", "banner_ad banner_ads banners native programmatic display_ad display_ads");
mediumFix("audio", "podcast podcasts radio");
mediumFix("sms", "text text_message");
mediumFix("cpc", "search sem adwords google_ads googleads google-ads ads ad ppc_search");

/** Whether a word reads as a utm_medium: GA4 has a rule for it, or people use it as one. */
export function isMediumName(word: string): boolean {
  const m = word.trim().toLowerCase();
  return MEDIUM_FIX.has(m) || /^(channel|paid)$/.test(ga4ChannelForMedium(m).kind);
}

/** Values this tool's own presets put in for the user to replace. */
const SAMPLES = new Set(["partner_name", "site_name", "show_name"]);

/** Parameters whose values may keep capitals and spaces: IDs, keywords, Google's own examples. */
const FREE_CASE = new Set(["utm_id", "utm_source_platform"]);
const FREE_SPACES = new Set(["utm_term", "utm_source_platform"]);

const EMAIL_IN_VALUE = /[^\s@=&]+@[^\s@=&]+\.[a-z]{2,}/i;

const NON_ASCII = /[^\p{ASCII}]/u;

/** Letters outside Latin as a slug, with placeholders left where they are. */
function latinised(value: string): string {
  return mapOutsideMacros(value, (text) => {
    if (!text) return "";
    const slug = slugify(text, { separator: "_" }).slug;
    // Keep the joint between text and placeholder: "акция_{x}" → "aktsiya_{x}".
    const lead = /^[\s_-]/.test(text) ? "_" : "";
    const tail = text.length > 1 && /[\s_-]$/.test(text) ? "_" : "";
    return slug ? lead + slug + tail : lead || tail;
  });
}

const get = (params: ReadonlyArray<readonly [string, string]>, name: string) =>
  params.find(([k]) => k === name)?.[1].trim() ?? "";

const channelName = (v: Ga4MediumVerdict) => (v.kind === "channel" ? v.channel : v.kind);

/**
 * Mistakes in the parameter values. `urlLength` (the finished link, or 0) adds the length check.
 * Nothing is reported while no parameter is filled in.
 */
export function lintUtmValues(
  rawParams: ReadonlyArray<readonly [string, string]>,
  urlLength = 0,
): UtmIssue[] {
  const params = rawParams.map(([k, v]) => [k, v.trim()] as const).filter(([, v]) => v);
  if (!params.length) return [];
  const issues: UtmIssue[] = [];
  const source = get(params, "utm_source");
  const medium = get(params, "utm_medium");
  const campaign = get(params, "utm_campaign");

  if (!source) issues.push({ code: "missing-source", level: "error", param: "utm_source" });
  if (!medium) issues.push({ code: "missing-medium", level: "warning", param: "utm_medium" });
  if (!campaign) issues.push({ code: "missing-campaign", level: "note", param: "utm_campaign" });

  const swapped =
    !!source &&
    !!medium &&
    !isSiteName(source) &&
    /^(channel|paid)$/.test(ga4ChannelForMedium(source).kind) &&
    isSiteName(medium);
  const verdict = ga4Channel(source, medium, campaign);
  if (swapped) {
    issues.push({
      code: "swapped",
      level: "error",
      param: "utm_source",
      value: source,
      to: medium,
      fix: { utm_source: medium, utm_medium: source },
    });
  } else if (verdict.kind === "unassigned" && !findMacros(medium).length) {
    const to = MEDIUM_FIX.get(medium.toLowerCase());
    issues.push({
      code: "unassigned",
      level: "warning",
      param: "utm_medium",
      value: medium,
      ...(to ? { to, fix: { utm_medium: to } } : {}),
    });
  } else if (verdict.kind === "channel" && verdict.by.startsWith("campaign")) {
    const without = ga4Channel(source, medium);
    issues.push({
      code: "campaign-channel",
      level: "warning",
      param: "utm_campaign",
      value: verdict.channel,
      to: channelName(without),
    });
  } else if (verdict.kind === "channel" && verdict.channel === "Paid Other") {
    // "vk" + cpc: GA4 knows the site, but under another name. No one-click fix for t.me: Yandex
    // Metrica knows the messenger as "telegram" only.
    const to = listedSource(source);
    if (to)
      issues.push({
        code: "source-list",
        level: "warning",
        param: "utm_source",
        value: source,
        to,
        ...(to === "t.me" ? {} : { fix: { utm_source: to } }),
      });
  }

  for (const [name, value] of params) {
    if (EMAIL_IN_VALUE.test(value))
      issues.push({ code: "email", level: "error", param: name, value });
    if (SAMPLES.has(value.toLowerCase()))
      issues.push({ code: "sample", level: "warning", param: name, value });

    const macros = findMacros(value);
    for (const macro of macros) {
      const p = macroProblem(source, macro);
      if (p?.kind === "style")
        issues.push({
          code: "macro-style",
          level: "error",
          param: name,
          value: macro,
          to: { double: "{{…}}", single: "{…}", underscore: "__…__" }[p.expected],
        });
      else if (p?.kind === "missing")
        issues.push({
          code: "macro-missing",
          level: "error",
          param: name,
          value: macro,
          ...(p.use ? { to: p.use, fix: { [name]: value.replace(macro, p.use) } } : {}),
        });
    }

    if (
      name === "utm_source" &&
      (/^(https?:\/\/|www\.)/i.test(value) || /^[^\s{}]+\/\S*$/.test(value))
    ) {
      const host = parseWebUrl(value)?.hostname.replace(/^www\./, "");
      if (host && host !== value)
        issues.push({
          code: "source-url",
          level: "warning",
          param: name,
          value,
          to: host,
          fix: { [name]: host },
        });
    }

    const lower = cleanUtmValue(value, { lowercase: true });
    if (lower !== value && !FREE_CASE.has(name))
      issues.push({
        code: "uppercase",
        level: "warning",
        param: name,
        value,
        to: lower,
        fix: { [name]: lower },
      });
    if (NON_ASCII.test(value)) {
      const to = latinised(value);
      issues.push({
        code: "non-ascii",
        level: "note",
        param: name,
        value,
        ...(to && to !== value ? { to, fix: { [name]: to } } : {}),
      });
    } else if (/\s/.test(value) && !FREE_SPACES.has(name)) {
      const to = cleanUtmValue(value, { spaces: "_" });
      issues.push({
        code: "spaces",
        level: "warning",
        param: name,
        value,
        to,
        fix: { [name]: to },
      });
    }
  }

  if (urlLength > GA4_PAGE_LOCATION_MAX)
    issues.push({ code: "long", level: "warning", value: String(urlLength) });
  return issues;
}

export interface UtmLinkCheck {
  isLink: boolean;
  /** The nine known parameters found, after repair, in the order of the link. */
  params: Array<[string, string]>;
  issues: UtmIssue[];
  verdict: Ga4MediumVerdict;
  /** The link with every mechanical problem repaired; "" when it is not a link. */
  fixedUrl: string;
  /** Whether there was something to repair; a good link only differs in how it is written. */
  repaired: boolean;
  /** The same link without the nine known parameters. */
  cleanUrl: string;
}

/** Edit distance with a swap of neighbours counted as one step (utm_soruce). */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The known parameter a misspelt key stands for, or null. */
export function utmKeyFor(key: string): string | null {
  const k = key.toLowerCase();
  if (UTM_NAMES.has(k)) return k;
  if (k.length > 40) return null;
  // utm-source, utm source, utmsource, utm.source
  const squashed = k.replace(/[^a-z]/g, "");
  for (const name of UTM_NAMES) if (name.replace(/_/g, "") === squashed) return name;
  if (!/^(utm|umt|tum|ut_|um_|uttm|utmm)/.test(k)) return null;
  for (const name of UTM_NAMES) {
    // Short names get no tolerance: utm_cid and utm_ad are real keys, not a misspelt utm_id.
    const tolerance = name.length >= 12 ? 2 : name.length >= 10 ? 1 : 0;
    if (tolerance && distance(k, name) <= tolerance) return name;
  }
  return null;
}

const SHORTENERS =
  /^(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|lnkd\.in|cutt\.ly|clck\.ru|vk\.cc|goo\.su|shorturl\.at)$/;

/** Structure findings the repaired link leaves as they are. */
const NOT_REPAIRED: ReadonlySet<UtmIssueCode> = new Set(["unknown", "macro-left", "shortener"]);

/** Longer than any link a browser or ad account accepts. */
const MAX_LINK = 20_000;

/** Checks a finished tagged link: structure first, then the values. */
export function checkTaggedLink(input: string): UtmLinkCheck {
  const none: UtmLinkCheck = {
    isLink: false,
    params: [],
    issues: [],
    verdict: { kind: "empty" },
    fixedUrl: "",
    repaired: false,
    cleanUrl: "",
  };
  const trimmed = input.trim().replace(/^[<"'“«]+|[>"'”»]+$/g, "");
  if (!trimmed) return none;
  const bad = (): UtmLinkCheck => ({ ...none, issues: [{ code: "not-a-link", level: "error" }] });
  if (trimmed.length > MAX_LINK) return bad();

  const issues: UtmIssue[] = [];
  let s = trimmed;
  if (/\s/.test(s)) {
    // A line break inside a link comes from mail wrapping; a space was typed.
    s = s.replace(/[ \t]*[\r\n]+[ \t]*/g, "").replace(/\s+/g, "%20");
    issues.push({ code: "whitespace", level: "error" });
  }
  if (/&(?:amp|#38);/i.test(s)) {
    s = s.replace(/&(?:amp|#38);/gi, "&");
    issues.push({ code: "html-amp", level: "error" });
  }

  const template = isTemplateBase(s);
  let hash = "";
  const at = s.indexOf("#");
  if (at >= 0) {
    hash = s.slice(at);
    s = s.slice(0, at);
  }
  // Tags written after "#": move them into the query.
  const tagsInHash = hash.match(/[?&#](utm_[^#]*)$/i);
  if (tagsInHash) {
    hash = hash.slice(0, tagsInHash.index ?? 0);
    s += `${s.includes("?") ? "&" : "?"}${tagsInHash[1].replace(/\?/g, "&")}`;
    issues.push({ code: "fragment", level: "error" });
  }
  if (!s.includes("?") && /&utm[_-]/i.test(s)) {
    s = s.replace(/&(?=utm[_-])/i, "?");
    issues.push({ code: "no-question", level: "error" });
  }
  const q = s.indexOf("?");
  let base = q < 0 ? s : s.slice(0, q);
  let query = q < 0 ? "" : s.slice(q + 1);
  if (/\?(?=utm[_-]?[a-z])/i.test(query)) {
    query = query.replace(/\?(?=utm[_-]?[a-z])/gi, "&");
    issues.push({ code: "second-question", level: "error" });
  }

  if (!template) {
    const parsed = parseWebUrl(base);
    if (!parsed) return bad();
    base = parsed.href.split(/[?#]/)[0];
    if (SHORTENERS.test(parsed.hostname.replace(/^www\./, "")))
      issues.push({ code: "shortener", level: "warning", value: parsed.hostname });
  }

  // Every pair of the repaired link in its old place: a foreign one as it is, a known one by name.
  const pairs: Array<{ raw: string } | { name: string }> = [];
  const found = new Map<string, string>();
  const order: string[] = [];
  for (const pair of query.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const rawKey = eq < 0 ? pair : pair.slice(0, eq);
    const key = decodeComponent(rawKey).trim();
    const name = /^u\W?t|^um|^tu/i.test(key) ? utmKeyFor(key) : null;
    if (!name) {
      if (/^utm_/i.test(key)) issues.push({ code: "unknown", level: "note", value: key });
      pairs.push({ raw: pair });
      continue;
    }
    if (key !== name) {
      issues.push(
        key.toLowerCase() === name
          ? { code: "key-case", level: "warning", param: name, value: key, to: name }
          : { code: "typo", level: "error", param: name, value: key, to: name },
      );
    }
    const rawValue = eq < 0 ? "" : pair.slice(eq + 1);
    let value = decodeComponent(rawValue).trim();
    if (/%7B.*%7D/i.test(rawValue) && findMacros(value).length)
      issues.push({
        code: "macro-encoded",
        level: "error",
        param: name,
        value: findMacros(value)[0],
      });
    if (/%25[0-9a-f]{2}/i.test(rawValue)) {
      const again = decodeComponent(value).trim();
      if (again !== value) {
        issues.push({ code: "double-encoded", level: "warning", param: name, value, to: again });
        value = again;
      }
    }
    if (!value) {
      issues.push({ code: "empty", level: "warning", param: name });
      continue;
    }
    const before = found.get(name);
    if (before === undefined) {
      order.push(name);
      pairs.push({ name });
    } else {
      issues.push({
        code: "duplicate",
        level: before === value ? "warning" : "error",
        param: name,
        value: before,
        to: value,
      });
    }
    found.set(name, value);
  }

  const raw = order.map((name) => [name, found.get(name) ?? ""] as [string, string]);
  const macros = raw.flatMap(([, v]) => findMacros(v));
  if (macros.length && !template)
    issues.push({ code: "macro-left", level: "note", value: macros[0] });

  const join = (list: string[]) =>
    `${base}${list.length ? `?${list.join("&")}` : ""}${hash === "#" ? "" : hash}`;
  // The values as a naming convention would have them: lowercase, no spaces.
  const fixed = raw.map(([name, v]): [string, string] => [
    name,
    cleanUtmValue(v, {
      lowercase: !FREE_CASE.has(name),
      spaces: FREE_SPACES.has(name) ? "keep" : "_",
    }),
  ]);
  const fixedValues = new Map(fixed);
  const fixedUrl = join(
    pairs.map((p) =>
      "raw" in p ? p.raw : `${p.name}=${encodeUtmValue(fixedValues.get(p.name) ?? "")}`,
    ),
  );
  const repaired =
    issues.some((x) => !NOT_REPAIRED.has(x.code)) || fixed.some(([, v], i) => v !== raw[i][1]);
  const currentLength = trimmed.length;
  const valueIssues = raw.length
    ? lintUtmValues(raw, currentLength)
    : ([{ code: "missing-source", level: "error", param: "utm_source" }] as UtmIssue[]);

  return {
    isLink: true,
    params: raw,
    issues: [...issues, ...valueIssues],
    verdict: ga4Channel(get(raw, "utm_source"), get(raw, "utm_medium"), get(raw, "utm_campaign")),
    fixedUrl,
    repaired,
    cleanUrl: join(pairs.flatMap((p) => ("raw" in p ? [p.raw] : []))),
  };
}
