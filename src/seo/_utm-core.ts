/**
 * UTM parameters of a campaign URL: the nine names GA4 reads, encoding that leaves ad-platform
 * placeholders intact, and the URL assembly itself.
 */

export interface UtmCampaignUrlInput {
  baseUrl: string;
  id?: string;
  source: string;
  medium: string;
  campaign: string;
  term: string;
  content: string;
  /** utm_source_platform — the platform that routed the traffic (Search Ads 360, DV360). */
  sourcePlatform?: string;
  /** utm_creative_format — the "Manual creative format" dimension of GA4's Data API. */
  creativeFormat?: string;
  /** utm_marketing_tactic — the "Manual marketing tactic" dimension of GA4's Data API. */
  marketingTactic?: string;
}

/** The input fields that hold a utm_* value. */
export type UtmField = Exclude<keyof UtmCampaignUrlInput, "baseUrl">;

export interface UtmCampaignUrlResult {
  url: string;
  isValid: boolean;
  utmParamCount: number;
  urlLength: number;
  /**
   * utm_* parameters that were already in the pasted URL. They are removed from the
   * result (the form's values replace them), so a UI can offer to move them into the form.
   */
  existingUtm: Array<[string, string]>;
}

export interface UtmOptions {
  /** Lowercase every value (placeholders keep their case). Default `false`. */
  lowercase?: boolean;
  /** What a run of spaces inside a value becomes. Default `"keep"` (written as %20). */
  spaces?: "keep" | "_" | "-";
}

const EMPTY_RESULT: UtmCampaignUrlResult = {
  url: "",
  isValid: false,
  utmParamCount: 0,
  urlLength: 0,
  existingUtm: [],
};

/**
 * All nine GA4 campaign parameters with the input field each one comes from, in the order
 * Google's own Campaign URL Builder emits them (utm_id first), then the three newer ones.
 */
export const UTM_FIELDS: ReadonlyArray<[UtmField, string]> = [
  ["id", "utm_id"],
  ["source", "utm_source"],
  ["medium", "utm_medium"],
  ["campaign", "utm_campaign"],
  ["term", "utm_term"],
  ["content", "utm_content"],
  ["sourcePlatform", "utm_source_platform"],
  ["creativeFormat", "utm_creative_format"],
  ["marketingTactic", "utm_marketing_tactic"],
];

export const UTM_NAMES: ReadonlySet<string> = new Set(UTM_FIELDS.map(([, name]) => name));

/**
 * Placeholders ad platforms replace at click time: `{{campaign.name}}` (Meta, LinkedIn, Reddit),
 * `{campaignid}` (Google, Microsoft, Pinterest, Yandex), `__CAMPAIGN_NAME__` (TikTok).
 */
const MACRO_SOURCE = "\\{\\{[^{}\\s&#?=]+\\}\\}|\\{[^{}\\s&#?=]+\\}|__[A-Z][A-Z0-9_]*?__(?!_)";

/** The placeholders in a value, in order. */
export function findMacros(value: string): string[] {
  return value.match(new RegExp(MACRO_SOURCE, "g")) ?? [];
}

export type MacroStyle = "double" | "single" | "underscore";

export function macroStyle(macro: string): MacroStyle {
  if (macro.startsWith("{{")) return "double";
  return macro.startsWith("{") ? "single" : "underscore";
}

/** Applies `fn` to the text between placeholders and leaves the placeholders themselves alone. */
export function mapOutsideMacros(value: string, fn: (text: string) => string): string {
  let out = "";
  let last = 0;
  for (const m of value.matchAll(new RegExp(MACRO_SOURCE, "g"))) {
    const at = m.index ?? 0;
    out += fn(value.slice(last, at)) + m[0];
    last = at + m[0].length;
  }
  return out + fn(value.slice(last));
}

/** A value as it will be written: trimmed, then lowercased / spaces replaced if asked. */
export function cleanUtmValue(value: string, options: UtmOptions = {}): string {
  const { lowercase = false, spaces = "keep" } = options;
  return mapOutsideMacros(value.trim(), (text) => {
    const s = spaces === "keep" ? text : text.replace(/\s+/g, spaces);
    return lowercase ? s.toLowerCase() : s;
  });
}

function encodeText(text: string): string {
  // A lone surrogate (half of an emoji) makes encodeURIComponent throw; write U+FFFD instead.
  return encodeURIComponent(text.replace(/\p{Cs}/gu, "�"));
}

/**
 * Percent-encodes a value the way Google's campaign builder does (a space is %20, not "+") but
 * keeps placeholders literal: an ad platform does not recognise `%7Bcampaignid%7D`.
 */
export function encodeUtmValue(value: string): string {
  return mapOutsideMacros(value, encodeText);
}

/** The non-empty parameters in output order. */
export function collectParams(
  input: Partial<UtmCampaignUrlInput>,
  options: UtmOptions = {},
): Array<[string, string]> {
  const params: Array<[string, string]> = [];
  for (const [field, name] of UTM_FIELDS) {
    const value = cleanUtmValue(input[field] ?? "", options);
    if (value) params.push([name, value]);
  }
  return params;
}

export function joinParams(params: ReadonlyArray<readonly [string, string]>): string {
  return params.map(([k, v]) => `${k}=${encodeUtmValue(v)}`).join("&");
}

/**
 * The parameters alone, without "?" — the form Google Ads and Microsoft Ads take as a Final URL
 * suffix and Meta takes in its URL parameters field.
 */
export function utmQuery(input: Partial<UtmCampaignUrlInput>, options: UtmOptions = {}): string {
  return joinParams(collectParams(input, options));
}

/** Decodes a query component the way servers read it ("+" is a space). */
export function decodeComponent(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

/**
 * A scheme without "//" (mailto:, tel:, javascript:) is not a page a campaign can link to.
 * "example.com:8080/a" is a host with a port, not a scheme, so a digit after ":" is allowed.
 */
const OPAQUE_SCHEME = /^[a-z][a-z0-9+.-]*:(?!\/\/)(?!\d)/i;

/** `{lpurl}` and its variants: the base of a Google or Microsoft Ads tracking template. */
const TEMPLATE_BASE = /^\{(?:un)?(?:escaped)?lpurl(?:\+[23])?\}/i;

export function isTemplateBase(url: string): boolean {
  return TEMPLATE_BASE.test(url.trim());
}

/** The URL with https:// added if needed, or null when it is not a web page address. */
export function parseWebUrl(raw: string): URL | null {
  const s = raw.trim();
  if (!s || OPAQUE_SCHEME.test(s)) return null;
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s) ? s : `https://${s}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  // Some browsers percent-encode a bad host ("exa mple.com") instead of refusing it.
  const host = withScheme.match(/^[^/]*\/\/(?:[^/?#\\]*@)?([^/?#\\]*)/)?.[1] ?? "";
  if (/[\s<>^`{|}"]|%(?:20|09|0a|0d)/i.test(host)) return null;
  if (!parsed.hostname.includes(".") && parsed.hostname !== "localhost") return null;
  return parsed;
}

/** Splits a query into the pairs to keep and the old values of the nine known parameters. */
function splitQuery(search: string): { kept: string[]; existingUtm: Array<[string, string]> } {
  // Pairs are kept byte for byte (q=a+b stays q=a+b, a bare "flag" stays bare, signed URLs keep
  // their signature). Any other utm_* key (utm_reader, utm_brand…) stays exactly as it was.
  const kept: string[] = [];
  const existingUtm: Array<[string, string]> = [];
  for (const pair of search.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const key = decodeComponent(eq < 0 ? pair : pair.slice(0, eq)).toLowerCase();
    if (UTM_NAMES.has(key))
      existingUtm.push([key, eq < 0 ? "" : decodeComponent(pair.slice(eq + 1))]);
    else kept.push(pair);
  }
  return { kept, existingUtm };
}

/** Builds the tagged link. The base may also be `{lpurl}` (a tracking template). */
export function buildUtmUrl(
  input: UtmCampaignUrlInput,
  options: UtmOptions = {},
): UtmCampaignUrlResult {
  const raw = input.baseUrl.trim();

  let base: string;
  let search: string;
  let hash: string;
  if (isTemplateBase(raw)) {
    if (/\s/.test(raw)) return EMPTY_RESULT;
    const parts = raw.match(/^([^?#]*)(?:\?([^#]*))?(#.*)?$/) ?? [];
    base = parts[1] ?? "";
    search = parts[2] ?? "";
    hash = parts[3] ?? "";
  } else {
    const parsed = parseWebUrl(raw);
    if (!parsed) return EMPTY_RESULT;
    // href keeps a user:password@ part and the punycode host; cut it before the query.
    // A raw "?" or "#" cannot occur before the query, so the first one starts it.
    base = parsed.href.split(/[?#]/)[0];
    search = parsed.search.replace(/^\?/, "");
    hash = parsed.hash;
  }

  const { kept, existingUtm } = splitQuery(search);
  const params = collectParams(input, options);
  const query = [...kept, ...(params.length ? [joinParams(params)] : [])].join("&");
  const url = `${base}${query ? `?${query}` : ""}${hash}`;

  return { url, isValid: true, utmParamCount: params.length, urlLength: url.length, existingUtm };
}
