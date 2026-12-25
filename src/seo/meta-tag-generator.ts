/**
 * Builds the HTML meta tags of a page (title, description, robots, canonical, Open Graph and
 * Twitter / X Card) and a Google snippet preview measured in pixels.
 *
 * Address fields are parsed, not copied: a bare host gets https://, a relative image path is
 * resolved against the page URL, and anything that cannot become an absolute http(s) address
 * (a relative canonical, javascript:, a typo with spaces) is left out of the output and
 * reported as an issue, so the block never carries a URL that resolves to the wrong place.
 */

import { hostToUnicode } from "./_punycode.js";
import {
  type SerpFieldPreview,
  type SerpUrlPreview,
  previewSerpSnippet,
} from "./serp-snippet-preview.js";

export const OG_TYPES = ["website", "article", "product", "profile"] as const;
export const TWITTER_CARDS = ["summary_large_image", "summary"] as const;
/** og:locale values offered in the form: language_TERRITORY, as in the Open Graph protocol. */
export const OG_LOCALES = [
  "en_US",
  "en_GB",
  "ru_RU",
  "uk_UA",
  "be_BY",
  "kk_KZ",
  "de_DE",
  "fr_FR",
  "es_ES",
  "pl_PL",
  "pt_BR",
] as const;

export interface MetaTagInput {
  title: string;
  description: string;
  url: string;
  siteName: string;
  imageUrl: string;
  /** Text alternative for the image: og:image:alt and twitter:image:alt. */
  imageAlt?: string;
  twitterHandle: string;
  ogType: string;
  twitterCard: string;
  /** og:locale, e.g. ru_RU. Empty or unknown: no tag. */
  locale?: string;
  /** false adds noindex. Default true. */
  index?: boolean;
  /** false adds nofollow. Default true. */
  follow?: boolean;
  /** Adds <meta charset> and the viewport tag, for a page that has neither yet. */
  basics?: boolean;
  /**
   * Comma-separated keywords for <meta name="keywords">. Google ignores the tag (Search Central
   * blog, September 2009); Yandex's webmaster help says it can affect relevance.
   */
  keywords?: string;
}

export type LengthStatus = "empty" | "short" | "ok" | "long";

export type MetaTagField = "url" | "imageUrl" | "twitterHandle";

/**
 * Machine-readable notes on the address fields and the handle; the mount maps them to
 * localised text.
 * - https-added: a bare host such as example.com/page got https:// in front (a fix, not an error)
 * - resolved: a relative image path was resolved against the page URL (a fix)
 * - encoded: a non-ASCII domain or path was written the way URLs carry it, as xn--… Punycode
 *   and %-escapes (a fix: the address is the same)
 * - relative: a relative path with no page URL to resolve it against (left out)
 * - scheme: a scheme other than http(s), such as javascript: or ftp: (left out)
 * - invalid: does not parse as an address, e.g. it has spaces (left out)
 * - handle: not a valid X username, 1-15 letters, digits or _ (left out)
 */
export type MetaTagIssueCode =
  | "https-added"
  | "resolved"
  | "encoded"
  | "relative"
  | "scheme"
  | "invalid"
  | "handle";

export interface MetaTagIssue {
  field: MetaTagField;
  code: MetaTagIssueCode;
  /** The value that went into the tags (fixes only). */
  value?: string;
}

export interface MetaTagResult {
  html: string;
  /** Number of tags in html. */
  tagCount: number;
  titleLength: number;
  descriptionLength: number;
  titleStatus: LengthStatus;
  descriptionStatus: LengthStatus;
  /** Values as they went into the tags; "" when left out. */
  url: string;
  imageUrl: string;
  twitterHandle: string;
  title: string;
  description: string;
  issues: MetaTagIssue[];
  /** The desktop Google snippet: pixel widths and the text as it would be cut. */
  serp: { title: SerpFieldPreview; description: SerpFieldPreview; url: SerpUrlPreview };
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Collapses line breaks, tabs and runs of spaces: a content attribute is one line. */
export function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Splits on commas (and the Arabic / CJK comma), trims, drops empties and repeats. */
export function normalizeKeywords(value: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of value.split(/[,،，;\n]/)) {
    const word = collapseWhitespace(part);
    const key = word.toLocaleLowerCase();
    if (!word || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
  }
  return out.join(", ");
}

const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

/**
 * Accepts "name", "@name" and profile links (x.com/name, https://twitter.com/name).
 * Returns "" when the input is empty, null when it is not a valid X username.
 */
export function normalizeTwitterHandle(handle: string): string | null {
  let name = handle.trim();
  if (!name) return "";
  const link = name.match(/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/([^/?#]+)/i);
  if (link) name = link[1];
  name = name.replace(/^@+/, "");
  if (!name) return "";
  return HANDLE_RE.test(name) ? `@${name}` : null;
}

/**
 * File extensions that make "og.png" or "v2/hero.heic" a relative path rather than a host
 * name. A few of them are also real top-level domains (.zip, .mov); a share image never is.
 */
const FILE_EXT_RE =
  /\.(?:png|jpe?g|jfif|gif|webp|avif|svg|bmp|ico|tiff?|heic|heif|jxl|html?|php|aspx?|jsp|txt|pdf|xml|json|css|js|mp4|webm|mov|zip)$/i;
/** The last label of a host: letters (any script) or Punycode, as every real TLD is. */
const TLD_RE = /^(?:\p{L}{2,63}|xn--[a-z0-9-]{1,59})$/iu;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** host:port typed without a scheme, e.g. localhost:3000 or example.com:8080/page. */
const HOST_PORT_RE = /^(?:localhost|[^\s:/?#]+\.[^\s:/?#]+):\d{1,5}(?:[/?#]|$)/i;

export interface UrlParse {
  /** Absolute http(s) URL, or "" when the input cannot become one. */
  value: string;
  code?: MetaTagIssueCode;
}

function isHttp(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

function absoluteHttp(candidate: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname;
  if (!host || (!host.includes(".") && host !== "localhost")) return null;
  return parsed.href;
}

/** Does the text before the first / ? # read as a host name (with an optional port)? */
function looksLikeHost(segment: string): boolean {
  const host = segment.replace(/:\d{1,5}$/, "");
  if (/^localhost$/i.test(host)) return true;
  if (!host.includes(".") || FILE_EXT_RE.test(host)) return false;
  if (IPV4_RE.test(host)) return true;
  const labels = host.split(".");
  return labels.every(Boolean) && TLD_RE.test(labels[labels.length - 1]);
}

/**
 * Turns what a person types into an absolute http(s) URL. base, when given, is an absolute
 * URL that relative paths are resolved against (the page URL, for the image).
 */
export function parseAddress(raw: string, base = ""): UrlParse {
  const input = raw.trim();
  if (!input) return { value: "" };
  const result = parseTrimmed(input, base);
  // A Cyrillic domain or path is carried as Punycode / %-escapes. Same address, but the
  // person should see why the tag differs from what they typed.
  if (result.value && !result.code && /[^ -~]/.test(input)) {
    return { value: result.value, code: "encoded" };
  }
  return result;
}

function parseTrimmed(input: string, base: string): UrlParse {
  if (/\s/.test(input)) return { value: "", code: "invalid" };

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    if (!/^https?:\/\//i.test(input)) return { value: "", code: "scheme" };
    const href = absoluteHttp(input);
    return href ? { value: href } : { value: "", code: "invalid" };
  }
  if (input.startsWith("//")) {
    const href = absoluteHttp(`https:${input}`);
    return href ? { value: href, code: "https-added" } : { value: "", code: "invalid" };
  }
  // A scheme without // (javascript:, data:, tel:, mailto:) — but not host:port.
  if (/^[a-z][a-z0-9+.-]*:/i.test(input) && !HOST_PORT_RE.test(input)) {
    return { value: "", code: "scheme" };
  }

  const firstSegment = input.split(/[/?#]/, 1)[0];
  if (!/^[./?#]/.test(input) && looksLikeHost(firstSegment)) {
    const href = absoluteHttp(`https://${input}`);
    return href ? { value: href, code: "https-added" } : { value: "", code: "invalid" };
  }

  if (!base) return { value: "", code: "relative" };
  let resolved: string;
  try {
    resolved = new URL(input, base).href;
  } catch {
    return { value: "", code: "invalid" };
  }
  // The header's promise: nothing but http(s) reaches the tags, whatever the base did.
  if (!isHttp(resolved)) return { value: "", code: "scheme" };
  return { value: resolved, code: "resolved" };
}

/** The host of an absolute URL as people read it (пример.рф, not xn--e1afmkfd.xn--p1ai). */
export function displayHost(href: string): string {
  try {
    return hostToUnicode(new URL(href).hostname);
  } catch {
    return "";
  }
}

function pick<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  const v = (value ?? "").trim();
  return (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

/** The robots content, or "" for the defaults (index, follow), which need no tag. */
export function robotsContent(index = true, follow = true): string {
  const parts: string[] = [];
  if (!index) parts.push("noindex");
  if (!follow) parts.push("nofollow");
  return parts.join(", ");
}

function toLengthStatus(field: SerpFieldPreview): LengthStatus {
  return field.status;
}

export function generateMetaTags(input: MetaTagInput): MetaTagResult {
  const title = collapseWhitespace(input.title);
  const description = collapseWhitespace(input.description);
  const siteName = collapseWhitespace(input.siteName);
  const imageAlt = collapseWhitespace(input.imageAlt ?? "");
  const ogType = pick(input.ogType, OG_TYPES, "website");
  const twitterCard = pick(input.twitterCard, TWITTER_CARDS, "summary_large_image");
  const locale = (OG_LOCALES as readonly string[]).includes((input.locale ?? "").trim())
    ? (input.locale ?? "").trim()
    : "";
  const robots = robotsContent(input.index ?? true, input.follow ?? true);
  const keywords = normalizeKeywords(input.keywords ?? "");

  const issues: MetaTagIssue[] = [];

  const page = parseAddress(input.url);
  if (page.code) issues.push({ field: "url", code: page.code, value: page.value || undefined });
  const url = page.value;

  const image = parseAddress(input.imageUrl, url);
  if (image.code) {
    issues.push({ field: "imageUrl", code: image.code, value: image.value || undefined });
  }
  const imageUrl = image.value;

  const handle = normalizeTwitterHandle(input.twitterHandle);
  if (handle === null) issues.push({ field: "twitterHandle", code: "handle" });
  const twitterHandle = handle ?? "";

  const head: string[] = [];
  if (input.basics) {
    head.push('<meta charset="utf-8">');
    head.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  }
  if (title) head.push(`<title>${escapeAttr(title)}</title>`);
  if (description) head.push(`<meta name="description" content="${escapeAttr(description)}">`);
  if (keywords) head.push(`<meta name="keywords" content="${escapeAttr(keywords)}">`);
  if (robots) head.push(`<meta name="robots" content="${robots}">`);
  if (url) head.push(`<link rel="canonical" href="${escapeAttr(url)}">`);

  const og: string[] = [];
  const tw: string[] = [];
  if (title || description || url || siteName || imageUrl) {
    og.push(`<meta property="og:type" content="${ogType}">`);
    if (title) og.push(`<meta property="og:title" content="${escapeAttr(title)}">`);
    if (description) {
      og.push(`<meta property="og:description" content="${escapeAttr(description)}">`);
    }
    if (url) og.push(`<meta property="og:url" content="${escapeAttr(url)}">`);
    if (siteName) og.push(`<meta property="og:site_name" content="${escapeAttr(siteName)}">`);
    if (locale) og.push(`<meta property="og:locale" content="${locale}">`);
    if (imageUrl) {
      og.push(`<meta property="og:image" content="${escapeAttr(imageUrl)}">`);
      if (imageAlt) og.push(`<meta property="og:image:alt" content="${escapeAttr(imageAlt)}">`);
    }

    tw.push(`<meta name="twitter:card" content="${twitterCard}">`);
    if (title) tw.push(`<meta name="twitter:title" content="${escapeAttr(title)}">`);
    if (description) {
      tw.push(`<meta name="twitter:description" content="${escapeAttr(description)}">`);
    }
    if (imageUrl) {
      tw.push(`<meta name="twitter:image" content="${escapeAttr(imageUrl)}">`);
      if (imageAlt) tw.push(`<meta name="twitter:image:alt" content="${escapeAttr(imageAlt)}">`);
    }
    if (twitterHandle) tw.push(`<meta name="twitter:site" content="${escapeAttr(twitterHandle)}">`);
  }

  const blocks: string[] = [];
  if (head.length) blocks.push(head.join("\n"));
  if (og.length) blocks.push(["<!-- Open Graph -->", ...og].join("\n"));
  if (tw.length) blocks.push(["<!-- Twitter / X -->", ...tw].join("\n"));

  const serp = previewSerpSnippet({ title, description, url, device: "desktop" });

  return {
    html: blocks.join("\n\n"),
    tagCount: head.length + og.length + tw.length,
    titleLength: [...title].length,
    descriptionLength: [...description].length,
    titleStatus: toLengthStatus(serp.title),
    descriptionStatus: toLengthStatus(serp.description),
    url,
    imageUrl,
    twitterHandle,
    title,
    description,
    issues,
    serp: { title: serp.title, description: serp.description, url: serp.url },
  };
}

export type ImageSizeAdvice = "too-small" | "small" | "ok";

/**
 * Meta's "Images in Link Shares" guide: the minimum is 200 × 200 px; an image under
 * 600 × 315 px is still shown, but much smaller. Facebook shows large link images at 1.91:1.
 */
export const IMAGE_MIN = { width: 200, height: 200 } as const;
export const IMAGE_LARGE = { width: 600, height: 315 } as const;
export const IMAGE_RATIO = 1.91;

export function imageSizeAdvice(width: number, height: number): ImageSizeAdvice {
  if (width < IMAGE_MIN.width || height < IMAGE_MIN.height) return "too-small";
  if (width < IMAGE_LARGE.width || height < IMAGE_LARGE.height) return "small";
  return "ok";
}

/**
 * Share of the image a 1.91:1 frame cuts away when it is filled edge to edge, in percent,
 * rounded to a whole number (0 for an image of that ratio).
 */
export function imageCropPercent(width: number, height: number): number {
  if (width <= 0 || height <= 0) return 0;
  const ratio = width / height;
  const kept = ratio > IMAGE_RATIO ? IMAGE_RATIO / ratio : ratio / IMAGE_RATIO;
  return Math.round((1 - kept) * 100);
}
