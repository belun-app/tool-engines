/**
 * Builds an XML sitemap (sitemaps.org protocol) from a list of URLs with optional lastmod,
 * changefreq and priority, escaping and checking every URL. Also reads what the owner already
 * has (an old sitemap, a crawler export, HTML, a static site) and checks a finished sitemap.
 */

import { matchesMask, normalizeRobotsPath, robotsChecker } from "./_robots-match.js";
import {
  type Alternate,
  IMAGE_NS,
  IMAGE_RE,
  MAX_IMAGES_PER_URL,
  type Partner,
  XHTML_NS,
  YANDEX_MAX_PATH,
  isFutureDate,
  isHreflang,
  isRealDate,
} from "./_sitemap-xml.js";

export { buildZip } from "../_zip.js";
export { type CrawlerFileOptions, crawlerFile } from "./_sitemap-crawler.js";
export {
  SITEMAP_CHECK_CODES,
  type Alternate,
  type SitemapCheckCode,
  type SitemapCheckIssue,
  type SitemapCheckOptions,
  type SitemapCheckResult,
  type Partner,
  checkSitemap,
} from "./_sitemap-xml.js";
export {
  type CrawlOptions,
  type SourceKind,
  type SourceResult,
  type SourceSkips,
  type StaticPage,
  crawlScript,
  detectSource,
  imageSources,
  isBinary,
  isStaticPage,
  readSource,
  readStaticSite,
} from "./_sitemap-import.js";
export { parseRobots, robotsChecker } from "./_robots-match.js";

export type ChangeFreq = "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";

export type LastmodMode = "none" | "today" | "fixed";
export type PriorityMode = "none" | "fixed" | "auto";
/** One file until the protocol limits force a split, or one file per top-level section. */
export type SplitMode = "limit" | "section";
export type SlashMode = "keep" | "add" | "remove";

export interface SitemapInput {
  /**
   * Raw pasted list: one URL per line, optional `, lastmod, changefreq, priority` overrides,
   * image addresses and language versions (`de=https://…`).
   */
  urls: string;
  /** Used to resolve `/about` style paths and to detect URLs from a different host. */
  baseUrl: string;
  lastmodMode: LastmodMode;
  /** YYYY-MM-DD (or a full W3C datetime) used when lastmodMode is "fixed". */
  lastmodValue: string;
  /** Empty string omits the changefreq element entirely. */
  changefreq: ChangeFreq | "";
  priorityMode: PriorityMode;
  /** 0.0-1.0 used when priorityMode is "fixed". */
  priorityValue: string;
  /** YYYY-MM-DD for the "today" mode. Passed in so the engine stays deterministic. */
  today: string;
  /** Masks of URLs to leave out, one per line: "/tag/*", "*?sort=", a trailing "$" anchors. */
  exclude?: string;
  /** Text of the site's robots.txt: URLs closed to both Google and the partner are left out. */
  robots?: string;
  /** The second engine the list is checked for: Yandex unless the page says Bing. */
  partner?: Partner;
  /** Drop utm_*, yclid, gclid and other tracking parameters from the URLs. */
  stripTracking?: boolean;
  /** Write http:// URLs as https://. */
  forceHttps?: boolean;
  slash?: SlashMode;
  split?: SplitMode;
  /** Name of the main file, "sitemap.xml" when empty or unusable. */
  fileName?: string;
  /** Language versions: "ru=/, en=/en/" — a code and the prefix its pages start with. */
  locales?: string;
}

export interface SitemapEntry {
  loc: string;
  /** Language versions of the page, itself included; absent when it has no counterpart. */
  alternates?: Alternate[];
  /** Addresses of the page's pictures, for Google Images. */
  images?: string[];
  lastmod?: string;
  changefreq?: string;
  priority?: string;
}

export type SitemapIssueCode =
  | "empty"
  | "invalid-url"
  | "duplicate"
  | "mixed-host"
  | "insecure"
  | "bad-lastmod"
  | "future-lastmod"
  | "bad-priority"
  | "bad-field"
  | "several-urls"
  | "too-long"
  | "over-limit"
  | "over-size"
  | "long-path"
  | "excluded"
  | "robots-blocked"
  | "robots-partial"
  | "tracking"
  | "bad-locales"
  | "no-counterpart"
  | "hreflang-yandex"
  | "too-many-images"
  | "bad-hreflang"
  | "hreflang-completed"
  | "hosted";

export interface SitemapIssue {
  level: "info" | "warning" | "error";
  code: SitemapIssueCode;
  /** English wording; the page may swap it for a translation keyed on `code`. */
  message: string;
  /** The URL or value the issue refers to, for templated translations. */
  value?: string;
  /** How many entries the issue covers, when it was collapsed into one row. */
  count?: number;
}

export interface SitemapFile {
  name: string;
  content: string;
}

export interface SitemapResult {
  /** The file shown in the preview: the sitemap itself, or the index when it was split. */
  content: string;
  files: SitemapFile[];
  entries: SitemapEntry[];
  urlCount: number;
  skippedCount: number;
  bytes: number;
  issues: SitemapIssue[];
}

/** Hard caps from sitemaps.org, enforced by Google and Bing alike. */
export const MAX_URLS_PER_FILE = 50000;
export const MAX_BYTES_PER_FILE = 52428800;
/** sitemaps.org: a <loc> must be shorter than 2,048 characters (Yandex reports it as "URL too long"). */
export const MAX_URL_LENGTH = 2048;

export const CHANGE_FREQS: ChangeFreq[] = [
  "always",
  "hourly",
  "daily",
  "weekly",
  "monthly",
  "yearly",
  "never",
];

const FREQ_SET = new Set<string>(CHANGE_FREQS);
/** Anything that is plainly meant as a date, valid or not (2026-13-45, 2026-09-20T14:30). */
const DATE_LIKE_RE = /^\d{4}-\d{1,2}-\d{1,2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;
/** A day-first date as typed in Europe and Russia: 14.11.2026, 1.2.2026, 14/11/2026. */
const DMY_RE = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/;
/** Other ways to write a date, all with a four-digit year: 2026/09/20, 2026.09.20, 20-09-2026. */
const OTHER_DATE_RE = /^(?:\d{4}([./-])\d{1,2}\1\d{1,2}|\d{1,2}([./-])\d{1,2}\2\d{4})$/;
const PRIORITY_RE = /^(?:0(?:[.,]\d+)?|1(?:[.,]0+)?)$/;
const NUMBER_RE = /^[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)%?$/;
/** A field by its looks, right or wrong: one word or one number. */
const LONE_RE = /^(?:[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)%?|\p{L}+)$/u;
/** The two halves of "0,5", which a comma-separated row cuts in two. */
const DECIMAL_HEAD_RE = /^\s*"?[-+]?\d{1,3}$/;
const DECIMAL_TAIL_RE = /^\d+%?"?\s*$/;
/** "example.com/page", "пример.рф", "example.com:8080/". */
const DOMAIN_RE = /^[\p{L}\d-]+(?:\.[\p{L}\d-]+)+(?::\d{1,5})?(?:[/?#]|$)/u;
/** A file name is not a domain, whatever it looks like: "about.html", "feed.xml". */
const FILE_NAME_RE =
  /^[^/?#]+\.(?:[xs]?html?|php\d?|aspx?|jsp|pdf|xml|rss|txt|csv|json|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|svg)(?:[?#]|$)/i;
/** "mailto:", "ftp:", "javascript:"; also an e-mail address on its own. */
const NOT_WEB_RE = /^[a-z][a-z\d+.-]*:|^[^/?#]+@|^[^?#]*:\/\//i;

/**
 * An unescaped ampersand in a query string makes the whole file fail XML parsing,
 * which is the most common reason a hand-rolled sitemap gets rejected.
 */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function formatPriority(value: number): string {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped.toFixed(1);
}

/** Home page first, then one step down per path segment, floored at 0.3. */
export function priorityForDepth(depth: number): string {
  const table = ["1.0", "0.8", "0.6", "0.5", "0.4"];
  return table[depth] ?? "0.3";
}

function stripListMarkup(raw: string): string {
  const text = raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/^["'<]+/, "");
  let end = text.length;
  while (end > 0 && "\"'>,;".includes(text[end - 1])) end -= 1;
  return text.slice(0, end).trim();
}

function normalizeBase(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return "";
  }
}

type Override =
  | {
      kind:
        | "lastmod"
        | "bad-lastmod"
        | "changefreq"
        | "priority"
        | "bad-priority"
        | "image"
        | "bad-hreflang";
      value: string;
    }
  | { kind: "alternate"; value: string; lang: string };

/** "image=/img/a" for a picture whose address does not end like one. */
const NAMED_IMAGE_RE = /^image\s*=\s*(\S+)$/i;
const ALTERNATE_RE = /^([a-z]{2,3}(?:-[a-z0-9]{2,4}){0,2}|x-default)\s*=\s*(https?:\/\/\S+)$/i;

function classify(part: string): Override | null {
  // Spreadsheets quote their fields.
  const value = part
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .trim();
  if (!value) return null;
  if (DATE_LIKE_RE.test(value)) {
    return isRealDate(value) ? { kind: "lastmod", value } : { kind: "bad-lastmod", value };
  }
  // A day-first date is still a date field, never part of the URL: converted to
  // YYYY-MM-DD when the day exists, reported and left out when it does not.
  const dmy = value.match(DMY_RE);
  if (dmy) {
    const iso = `${dmy[4]}-${dmy[3].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    return isRealDate(iso) ? { kind: "lastmod", value: iso } : { kind: "bad-lastmod", value };
  }
  if (OTHER_DATE_RE.test(value)) return { kind: "bad-lastmod", value };
  if (FREQ_SET.has(value.toLowerCase())) return { kind: "changefreq", value: value.toLowerCase() };
  if (PRIORITY_RE.test(value)) {
    return { kind: "priority", value: formatPriority(Number(value.replace(",", "."))) };
  }
  const named = value.match(NAMED_IMAGE_RE);
  if (named) return { kind: "image", value: named[1] };
  if (IMAGE_RE.test(value)) return { kind: "image", value };
  const alternate = value.match(ALTERNATE_RE);
  if (alternate) {
    const lang = alternate[1].toLowerCase() === "x-default" ? "x-default" : alternate[1];
    return isHreflang(lang)
      ? { kind: "alternate", value: alternate[2], lang }
      : { kind: "bad-hreflang", value: lang };
  }
  return null;
}

interface ParsedLine {
  raw: string;
  loc: string;
  /** Set when the line's URL is too long for a sitemap: the line is skipped. */
  tooLong?: boolean;
  /** A per-row date that is not a W3C date; the element is left out. */
  badLastmod?: string;
  /** A per-row priority outside 0.0–1.0; the element is left out. */
  badPriority?: string;
  /** Fields that are nothing the generator knows; ignored. */
  badFields?: string[];
  lastmod?: string;
  changefreq?: string;
  priority?: string;
  images?: string[];
  alternates?: Alternate[];
  /** A language code Google does not know; that version is left out. */
  badHreflang?: string;
  /** More pictures than Google reads on one page: the rest were left out. */
  moreImages?: boolean;
  host: string;
  depth: number;
}

/** An http(s) address resolved against the page, without its fragment; "" when it is neither. */
function cleanHref(value: string, page: string): string {
  try {
    const url = new URL(value, page);
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) return "";
    url.hash = "";
    return url.href.length < MAX_URL_LENGTH ? url.href : "";
  } catch {
    return "";
  }
}

const separatorOf = (line: string) => (line.includes("\t") ? "\t" : line.includes("|") ? "|" : ",");

/** "https://…", "/path" or "example.com/path", with or without a bullet and quotes. */
function startsLikeAddress(text: string): boolean {
  const value = stripListMarkup(text);
  return /^(?:https?:\/\/|\/)/i.test(value) || DOMAIN_RE.test(value);
}

/** An address, or a path that stands on its own: where a row may have to be cut. */
const ADDRESS_START_RE = /https?:\/\/|(?<=[\s"'<])\/(?=\S)/gi;
/** A picture in a comma-separated row. Its own commas ("w_300,h_200/a.jpg") do not end it. */
const PICTURE_RE =
  /https?:\/\/(?:(?!(?:[,;]["'<]{0,2}|[\p{L}\d])https?:\/\/)[^\s?#])+?\.(?:jpe?g|png|gif|webp|avif|svg|bmp|tiff?)(?=["'>]{0,3}(?:[\s,?#]|$|;(?:\s|$|https?:)))(?:\?(?:(?![,;]["'<]{0,2}https?:\/\/)[^\s#,])*)?(?:#[^\s,]*)?/iuy;

interface Piece {
  text: string;
  /** Pictures of the row, taken out of its text. */
  images: string[];
}

/** The picture whose address starts at `from`, and the index after it. */
function pictureAt(line: string, from: number, separator: string): [string, number] | null {
  let end = from;
  if (separator === ",") {
    PICTURE_RE.lastIndex = from;
    end += PICTURE_RE.exec(line)?.[0].length ?? 0;
  } else {
    // Only a space, a tab or the separator itself ends a field here; commas belong to the address.
    while (end < line.length && line[end] !== separator && !/\s/.test(line[end])) end += 1;
  }
  let stop = end;
  while (stop > from && "\"'>,;".includes(line[stop - 1])) stop -= 1;
  const src = line.slice(from, stop);
  return IMAGE_RE.test(src) ? [src, end] : null;
}

/**
 * Several addresses on one line are several rows: "…/a<tab>…/b" must never become the page
 * "/ahttps://…/b". An address inside another one ("?url=https://…", "/web/https://…") stays, and
 * so do pictures ("…, https://…/a.jpg") and named fields ("de=https://…").
 */
function splitRow(line: string): Piece[] {
  const whole = [{ text: line, images: [] }];
  if (/^["'<]*https?:\/\//i.test(line) && line.indexOf("://", 8) < 0 && !/\s["'<]*\/\S/.test(line))
    return whole;
  if (!startsLikeAddress(line)) return whole;
  const separator = separatorOf(line);
  // The bullet, the number or the quote the row itself starts with.
  const lead = /^(?:[-*+]|\d+[.)])?\s*["'<]*/.exec(line)?.[0].length ?? 0;
  const pieces: Piece[] = [];
  let piece: Piece = { text: "", images: [] };
  let cursor = 0;
  for (const match of line.matchAll(ADDRESS_START_RE)) {
    const next = match.index;
    if (next <= lead || next < cursor) continue;
    // Back over a quote, spaces and one separator to the end of what stands before.
    let at = next;
    while (at > 0 && "\"'<".includes(line[at - 1])) at -= 1;
    const quote = at;
    while (at > 0 && /\s/.test(line[at - 1])) at -= 1;
    const spaced = at < quote;
    const mark = ",;|".includes(line[at - 1] ?? " ") ? line[at - 1] : "";
    if (mark) at -= 1;
    while (at > 0 && /\s/.test(line[at - 1])) at -= 1;
    const glued = !spaced && !mark;
    if (glued && (quote < next || !/[\p{L}\d]/u.test(line[next - 1]))) continue;
    if (!spaced && match[0] === "/") continue;
    if (line[at - 1] === "=") continue;
    // A path after a word is prose ("<tab>and /or"), unless it has a field of its own.
    if (match[0] === "/" && !mark && !line.slice(at, quote).includes("\t")) {
      const word = /\s(\p{L}+)$/u.exec(line.slice(Math.max(cursor, lead), at))?.[1];
      if (word && !FREQ_SET.has(word.toLowerCase())) continue;
    }
    if (!spaced && mark !== separator) {
      // A comma or nothing at all between the two. In a tab- or pipe-separated row a comma is
      // part of the address, and after a tab so is the rest.
      if (separator === "\t" || (mark && separator === "|")) continue;
    }
    if (!spaced) {
      // The same after another address in the query.
      const before = line.slice(cursor, at);
      const query = before.indexOf("?");
      if (query >= 0 && (glued || before.includes("://", query))) continue;
    }
    const picture = glued ? null : pictureAt(line, next, separator);
    const head = line.slice(cursor, Math.max(cursor, at));
    if (picture) {
      // A field of this row, whatever stands before it.
      piece.text = joinFields(piece.text, head, separator);
      piece.images.push(picture[0]);
      cursor = picture[1];
    } else {
      pieces.push({ ...piece, text: joinFields(piece.text, head, separator) });
      piece = { text: "", images: [] };
      cursor = next;
    }
  }
  pieces.push({ ...piece, text: joinFields(piece.text, line.slice(cursor), separator) });
  return pieces;
}

/** Puts together what stood before a picture and after it. */
function joinFields(head: string, tail: string, separator: string): string {
  if (!head) return tail;
  const rest = tail.replace(/^["'>]*\s*[,;|]?\s*/, "");
  return rest ? `${head}${separator === "\t" ? "\t" : `${separator} `}${rest}` : head;
}

function parseRow(raw: string, base: string): ParsedLine[] {
  const line = raw.trim();
  if (!line || line.startsWith("#")) return [];
  return splitRow(line).flatMap((piece) => parseLine(piece.text, base, piece.images) ?? []);
}

/** "0,5" in a comma-separated row is one number, not a 0 and a 5. */
function splitFields(line: string, separator: string): string[] {
  const parts = line.split(separator);
  if (separator !== ",") return parts;
  const out = [parts[0]];
  for (let i = 1; i < parts.length; i += 1) {
    const joined = `${parts[i]},${parts[i + 1]}`;
    const whole =
      DECIMAL_HEAD_RE.test(parts[i]) &&
      DECIMAL_TAIL_RE.test(parts[i + 1] ?? "") &&
      (/^\s/.test(joined) || classify(joined) !== null);
    out.push(whole ? joined : parts[i]);
    if (whole) i += 1;
  }
  return out;
}

function parseLine(raw: string, base: string, rowImages: string[] = []): ParsedLine | null {
  const line = raw.trim();
  const separator = separatorOf(line);
  const parts = splitFields(line, separator);
  const unreadable: ParsedLine = { raw: line, loc: "", host: "", depth: 0 };
  // "About us<tab>https://…": the address is not where it is expected, and a title is not one.
  if (
    !startsLikeAddress(parts[0]) &&
    parts.slice(1).some((part) => /^\s*["'<]*https?:/i.test(part) && classify(part) === null)
  )
    return unreadable;

  // Walk from the left until a field looks like an override; everything before
  // that belongs to the URL, so commas inside a query string survive intact.
  // Inside a query string a comma with no space after it is part of the URL
  // ("?ids=3,1"), so with comma separators an override there needs ", " before it.
  let inQuery = parts[0].includes("?");
  const gluedToQuery = (part: string) => separator === "," && inQuery && !/^\s/.test(part);
  // A tab is never part of an address; after ", " a lone word or number is a field, if a wrong one.
  const isField = (part: string) =>
    separator === "\t" ||
    (!gluedToQuery(part) &&
      (classify(part) !== null || (/^\s/.test(part) && LONE_RE.test(part.trim()))));
  let index = 1;
  while (index < parts.length && !isField(parts[index])) {
    inQuery ||= parts[index].includes("?");
    index += 1;
  }
  const urlText = stripListMarkup(parts.slice(0, index).join(separator));
  if (!urlText) return null;

  const overrides: Partial<ParsedLine> = {};
  const images = [...rowImages];
  const badFields: string[] = [];
  const alternates: Alternate[] = [];
  for (; index < parts.length; index += 1) {
    const hit = classify(parts[index]);
    if (!hit) {
      const value = parts[index].trim();
      if (NUMBER_RE.test(value)) overrides.badPriority ??= value;
      else if (value) badFields.push(value);
      continue;
    }
    if (hit.kind === "lastmod") overrides.lastmod = hit.value;
    if (hit.kind === "bad-lastmod") overrides.badLastmod = hit.value;
    if (hit.kind === "changefreq") overrides.changefreq = hit.value;
    if (hit.kind === "priority") overrides.priority = hit.value;
    if (hit.kind === "image") images.push(hit.value);
    if (hit.kind === "bad-hreflang") overrides.badHreflang ??= hit.value;
    if (hit.kind === "alternate") alternates.push({ lang: hit.lang, href: hit.value });
  }

  if (badFields.length > 0) overrides.badFields = badFields;

  let candidate = urlText;
  if (!/^https?:\/\//i.test(candidate)) {
    if (candidate.startsWith("//")) candidate = `https:${candidate}`;
    else if (candidate.startsWith("/") && base) candidate = base + candidate;
    else if (DOMAIN_RE.test(candidate) && !FILE_NAME_RE.test(candidate))
      candidate = `https://${candidate}`;
    // Only treat the leftovers as a relative path when they could plausibly be one, otherwise a
    // prose line like "not a url" turns into a fabricated entry, and "mailto:me@example.com" or
    // "ftp://example.com/file" into a page of the site.
    else if (base && !/\s/.test(candidate) && !NOT_WEB_RE.test(candidate))
      candidate = `${base}/${candidate}`;
    else return unreadable;
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return unreadable;
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) return unreadable;
  // Crawlers ignore the #fragment, so /a#top is the same page as /a.
  url.hash = "";
  if (url.href.length >= MAX_URL_LENGTH) return { ...unreadable, loc: url.href, tooLong: true };

  const pictures = new Set<string>();
  for (const src of images) {
    const href = cleanHref(src, url.href);
    if (href) pictures.add(href);
  }
  if (pictures.size > 0) overrides.images = [...pictures].slice(0, MAX_IMAGES_PER_URL);
  if (pictures.size > MAX_IMAGES_PER_URL) overrides.moreImages = true;
  const versions = new Map<string, Alternate>();
  for (const { lang, href } of alternates) {
    const target = cleanHref(href, url.href);
    if (target && !versions.has(lang.toLowerCase()))
      versions.set(lang.toLowerCase(), { lang, href: target });
  }
  // A page with no other version has nothing to declare.
  if ([...versions.values()].some((a) => a.href !== url.href))
    overrides.alternates = [...versions.values()];

  return {
    raw: line,
    // href normalises spaces, IDN hosts, and non-ASCII paths into percent-encoded
    // form, which is what the sitemap spec asks for.
    loc: url.href,
    host: url.host,
    depth: url.pathname.split("/").filter(Boolean).length,
    ...overrides,
  };
}

const TRACKING_RE =
  /^(?:utm_.*|[gdy]clid|gbraid|wbraid|gad_source|gclsrc|ysclid|fbclid|msclkid|_openstat|etext|mc_[ce]id|_g[al]|rb_clickid|phpsessid|jsessionid)$/i;

/** Removes tracking parameters without touching how the others are written. */
export function stripTrackingParams(href: string): string {
  const question = href.indexOf("?");
  if (question < 0) return href;
  const kept = href
    .slice(question + 1)
    .split("&")
    .filter((pair) => pair !== "" && !TRACKING_RE.test(pair.split("=", 1)[0]));
  return kept.length > 0 ? `${href.slice(0, question)}?${kept.join("&")}` : href.slice(0, question);
}

/** Path and query of an absolute URL, as robots.txt and the masks see it. */
function pathOf(loc: string): string {
  const slash = loc.indexOf("/", loc.indexOf("//") + 2);
  return slash < 0 ? "/" : loc.slice(slash);
}

function withSlash(loc: string, mode: SlashMode): string {
  if (mode === "keep") return loc;
  const question = loc.indexOf("?");
  const head = question < 0 ? loc : loc.slice(0, question);
  const query = question < 0 ? "" : loc.slice(question);
  const path = pathOf(head);
  if (path === "/") return loc;
  if (mode === "remove") return head.replace(/\/+$/, "") + query;
  // "/price.pdf" is a file, not a folder.
  if (path.endsWith("/") || /\.[a-z0-9]{1,5}$/i.test(path)) return loc;
  return `${head}/${query}`;
}

/** A mask without a leading "/" or "*" may appear anywhere in the address. */
function parseMasks(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => normalizeRobotsPath(line.replace(/^https?:\/\/[^/]+/i, "")))
    .map((mask) => (/^[/*]/.test(mask) ? mask : `*${mask}`));
}

interface Transformed {
  entry: ParsedLine;
  tracking: boolean;
  drop: "" | "mask" | "robots";
  partial: boolean;
}

let transformMemo: { key: string; done: WeakMap<ParsedLine, Transformed> } = {
  key: "",
  done: new WeakMap(),
};

/** Cleans every address and decides whether it stays; results are kept while nothing changes. */
function transformer(input: SitemapInput): ((line: ParsedLine) => Transformed) | null {
  const masks = parseMasks(input.exclude ?? "");
  const robots = input.robots?.trim() ? robotsChecker(input.robots) : null;
  const slash = input.slash ?? "keep";
  const active =
    masks.length > 0 || robots || slash !== "keep" || input.stripTracking || input.forceHttps;
  if (!active) return null;
  const partner = input.partner ?? "yandex";
  const key = JSON.stringify([
    partner,
    input.exclude,
    input.robots,
    slash,
    input.stripTracking,
    input.forceHttps,
  ]);
  if (transformMemo.key !== key) transformMemo = { key, done: new WeakMap() };
  const { done } = transformMemo;
  return (line) => {
    const hit = done.get(line);
    if (hit) return hit;
    const cleanLoc = (href: string) => {
      const untracked = input.stripTracking ? stripTrackingParams(href) : href;
      return withSlash(input.forceHttps ? untracked.replace(/^http:/, "https:") : untracked, slash);
    };
    const tracking = !!input.stripTracking && stripTrackingParams(line.loc) !== line.loc;
    const loc = cleanLoc(line.loc);
    const path = normalizeRobotsPath(pathOf(loc));
    const verdict = robots?.(path);
    const result: Transformed = {
      entry:
        loc === line.loc && !line.alternates && !line.images
          ? line
          : {
              ...line,
              loc,
              // The other versions are pages of the same site, written the same way.
              alternates: line.alternates?.map((a) => ({ ...a, href: cleanLoc(a.href) })),
              images: line.images?.map((src) =>
                input.forceHttps && src.startsWith(`http://${line.host}/`)
                  ? src.replace(/^http:/, "https:")
                  : src,
              ),
            },
      tracking,
      drop: masks.some((mask) => matchesMask(path, mask))
        ? "mask"
        : verdict && !verdict.google && !verdict[partner]
          ? "robots"
          : "",
      partial: verdict !== undefined && verdict.google !== verdict[partner],
    };
    done.set(line, result);
    return result;
  };
}

interface Locale {
  lang: string;
  prefix: string;
  /** Not a code Google accepts ("en-UK"): its pages get no hreflang. */
  bad?: true;
}

/** "ru=/, en=/en/" → locales; x-default may repeat another one's prefix. Null on a typo. */
export function parseLocales(text: string): Locale[] | null {
  const items = text
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const out: Locale[] = [];
  for (const item of items) {
    const m = item.match(/^([a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2})?|x-default)\s*[=:]\s*(\S+)$/i);
    if (!m) return null;
    const lang = m[1].toLowerCase() === "x-default" ? "x-default" : m[1];
    let prefix = m[2];
    if (/^https?:\/\//i.test(prefix)) {
      try {
        prefix = new URL(prefix).href;
      } catch {
        return null;
      }
    } else prefix = normalizeRobotsPath(prefix.startsWith("/") ? prefix : `/${prefix}`);
    if (!prefix.endsWith("/")) prefix += "/";
    if (out.some((l) => l.lang === lang)) return null;
    out.push(isHreflang(lang) ? { lang, prefix } : { lang, prefix, bad: true });
  }
  // One real language has nothing to be an alternate of.
  return out.filter((l) => l.lang !== "x-default").length >= 2 ? out : null;
}

/** Adds the language versions to every entry that has at least one counterpart. */
function linkLocales(entries: SitemapEntry[], locales: Locale[]): string[] {
  const real = locales.filter((l) => l.lang !== "x-default");
  const fallback = locales.find((l) => l.lang === "x-default");
  const groups = new Map<string, { locale: Locale; entry: SitemapEntry }[]>();
  // "/en" is the home page of "/en/" on sites without trailing slashes.
  const subjectOf = (loc: string, prefix: string) => {
    const subject = prefix.startsWith("/") ? pathOf(loc) : loc;
    return `${subject}/` === prefix ? prefix : subject;
  };
  for (const entry of entries) {
    let best: Locale | null = null;
    for (const locale of real) {
      if (!subjectOf(entry.loc, locale.prefix).startsWith(locale.prefix)) continue;
      if (!best || locale.prefix.length > best.prefix.length) best = locale;
    }
    if (!best || best.bad) continue;
    const rest = subjectOf(entry.loc, best.prefix).slice(best.prefix.length);
    const group = groups.get(rest) ?? [];
    group.push({ locale: best, entry });
    groups.set(rest, group);
  }
  const alone: string[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) {
      alone.push(group[0].entry.loc);
      continue;
    }
    const alternates = group.map((g) => ({ lang: g.locale.lang, href: g.entry.loc }));
    const base = fallback && group.find((g) => g.locale.prefix === fallback.prefix);
    if (base) alternates.push({ lang: "x-default", href: base.entry.loc });
    for (const g of group) g.entry.alternates = alternates;
  }
  return alone;
}

/**
 * Google drops a pair of versions unless each lists the other and itself. Where the list says
 * half of it, the other half follows: adds what is missing and never replaces what is there.
 */
function completeAlternates(entries: SitemapEntry[]): number {
  const linked = entries.filter((e) => e.alternates);
  if (linked.length === 0) return 0;
  const byLoc = new Map(entries.map((e) => [e.loc, e]));
  // The code other pages call each address by.
  const known = new Map<string, string>();
  for (const { alternates } of linked)
    for (const { lang, href } of alternates ?? [])
      if (lang !== "x-default" && !known.has(href)) known.set(href, lang);
  const touched = new Set<SitemapEntry>();
  const addTo = (entry: SitemapEntry, lang: string, href: string) => {
    const own = entry.alternates ?? [];
    if (own.some((a) => a.lang.toLowerCase() === lang.toLowerCase())) return;
    if (lang !== "x-default" && own.some((a) => a.href === href && a.lang !== "x-default")) return;
    entry.alternates = [...own, { lang, href }];
    touched.add(entry);
  };
  for (const entry of linked) {
    const lang = known.get(entry.loc);
    if (lang) addTo(entry, lang, entry.loc);
  }
  for (const entry of linked) {
    const own = entry.alternates ?? [];
    // A page that nobody names a language for cannot be anybody's version.
    if (!own.some((a) => a.href === entry.loc)) continue;
    for (const { href } of own) {
      const other = byLoc.get(href);
      if (!other || other === entry) continue;
      for (const alternate of own) addTo(other, alternate.lang, alternate.href);
    }
  }
  return touched.size;
}

/** The main file's name: a plain "name.xml", whatever was typed. */
export function cleanFileName(raw: string | undefined): string {
  const base = (raw ?? "").trim().split(/[\\/]/).pop() ?? "";
  const stem = base.replace(/\.xml(?:\.gz)?$/i, "").replace(/[^A-Za-z0-9._-]+/g, "-");
  const trimmed = stem.replace(/^[-.]+|[-.]+$/g, "");
  return trimmed ? `${trimmed}.xml` : "sitemap.xml";
}

/** The top-level folder of an address, as a file-name part; "" for pages in the root. */
export function sectionOf(loc: string): string {
  const path = pathOf(loc).split("?")[0];
  const first = path.split("/")[1] ?? "";
  if (!first || path.indexOf("/", 1) < 0) return "";
  return first
    .toLowerCase()
    .replace(/%[0-9a-f]{2}/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildIndex(names: string[], root: string, lastmod: string): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const name of names) {
    lines.push("  <sitemap>");
    lines.push(`    <loc>${escapeXml(`${root}/${name}`)}</loc>`);
    if (lastmod) lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
    lines.push("  </sitemap>");
  }
  lines.push("</sitemapindex>");
  return `${lines.join("\n")}\n`;
}

/**
 * Parsed lines, keyed by the raw line (and the base for relative ones). Typing in the
 * base-URL field re-runs the whole list; with 50,000 absolute URLs nothing about them
 * changes, so they come from here instead of being parsed again.
 */
const lineCache = new Map<string, ParsedLine[]>();
const LINE_CACHE_LIMIT = 200_000;

function parseRowCached(raw: string, base: string): ParsedLine[] {
  const absolute =
    /^\s*(?:[-*+]\s+|\d+[.)]\s+)?["'<]*https?:\/\//i.test(raw) && !/\s["'<]*\/\S/.test(raw);
  const key = absolute ? raw : `${base}\u0000${raw}`;
  const hit = lineCache.get(key);
  if (hit !== undefined) return hit;
  const parsed = parseRow(raw, base);
  if (lineCache.size >= LINE_CACHE_LIMIT) lineCache.clear();
  lineCache.set(key, parsed);
  return parsed;
}

/** The host most of the URLs share: where the split files are expected to live. */
function mainOrigin(entries: ParsedLine[]): string {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const origin = e.loc.slice(0, e.loc.indexOf("/", e.loc.indexOf("//") + 2));
    counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  let best = "";
  let bestCount = 0;
  for (const [origin, n] of counts) {
    if (n > bestCount) {
      best = origin;
      bestCount = n;
    }
  }
  return best;
}

/** One <url> block; every part is ASCII (loc is percent-encoded), so length = bytes. */
function urlBlock(entry: SitemapEntry): string {
  let block = `  <url>\n    <loc>${escapeXml(entry.loc)}</loc>\n`;
  for (const alt of entry.alternates ?? []) {
    block += `    <xhtml:link rel="alternate" hreflang="${alt.lang}" href="${escapeXml(alt.href)}"/>\n`;
  }
  if (entry.lastmod) block += `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>\n`;
  if (entry.changefreq) block += `    <changefreq>${entry.changefreq}</changefreq>\n`;
  if (entry.priority) block += `    <priority>${entry.priority}</priority>\n`;
  for (const src of entry.images ?? []) {
    block += `    <image:image>\n      <image:loc>${escapeXml(src)}</image:loc>\n    </image:image>\n`;
  }
  return `${block}  </url>\n`;
}

interface Body {
  unique: ParsedLine[];
  duplicates: number;
  entries: SitemapEntry[];
  /** One item per file; `part` is what its name carries after the main file's name. */
  files: { part: string; content: string }[];
  issues: SitemapIssue[];
  defaultLastmod: string;
  /** The host most of the URLs share. */
  origin: string;
}

/** Sections of one page each would make more files than sense, so they share "pages". */
function groupSections(entries: SitemapEntry[]): Map<string, SitemapEntry[]> {
  const sizes = new Map<string, number>();
  const sections = entries.map((entry) => sectionOf(entry.loc));
  for (const section of sections) sizes.set(section, (sizes.get(section) ?? 0) + 1);
  const groups = new Map<string, SitemapEntry[]>();
  entries.forEach((entry, i) => {
    const section = sections[i] && (sizes.get(sections[i]) ?? 0) > 1 ? sections[i] : "pages";
    const group = groups.get(section) ?? [];
    group.push(entry);
    groups.set(section, group);
  });
  return groups;
}

/**
 * The last build, reused when the parsed lines (same objects, same order) and the
 * per-entry options are unchanged — typing a base URL over 50,000 absolute URLs changes
 * nothing in the files themselves, only possibly the index.
 */
let memo: { parsed: ParsedLine[]; key: string; body: Body } | null = null;

function sameLines(a: ParsedLine[], b: ParsedLine[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function buildBody(parsed: ParsedLine[], input: SitemapInput): Body {
  const bodyIssues: SitemapIssue[] = [];
  const seen = new Set<string>();
  const unique: ParsedLine[] = [];
  let duplicates = 0;
  let firstDuplicate = "";
  for (const entry of parsed) {
    if (seen.has(entry.loc)) {
      duplicates += 1;
      if (!firstDuplicate) firstDuplicate = entry.loc;
      continue;
    }
    seen.add(entry.loc);
    unique.push(entry);
  }

  if (duplicates > 0) {
    bodyIssues.push({
      level: "warning",
      code: "duplicate",
      message: `${duplicates} duplicate URL${duplicates === 1 ? "" : "s"} removed, starting with ${firstDuplicate}. A sitemap should list each canonical URL exactly once.`,
      value: firstDuplicate,
      count: duplicates,
    });
  }

  const hosts = new Set(unique.map((entry) => entry.host));
  if (hosts.size > 1) {
    const named = Array.from(hosts).slice(0, 3).join(", ");
    const more = hosts.size - 3;
    bodyIssues.push({
      level: "warning",
      code: "mixed-host",
      message: `These URLs cover ${hosts.size} different hosts (${named}${more > 0 ? ` and ${more} more` : ""}). A sitemap may only list URLs from the host it is published on, unless you verify cross-submission in Search Console.`,
      value: more > 0 ? `${named}…` : named,
      count: hosts.size,
    });
  }

  const insecure = unique.filter((entry) => entry.loc.startsWith("http://")).length;
  if (insecure > 0) {
    bodyIssues.push({
      level: "warning",
      code: "insecure",
      message: `${insecure} URL${insecure === 1 ? " uses" : "s use"} http://. If your site redirects to https, list the https version so crawlers skip the redirect hop.`,
      count: insecure,
    });
  }

  let defaultLastmod = "";
  if (input.lastmodMode === "today") defaultLastmod = input.today;
  if (input.lastmodMode === "fixed") {
    const value = input.lastmodValue.trim();
    if (value && !isRealDate(value)) {
      bodyIssues.push({
        level: "error",
        code: "bad-lastmod",
        message: `"${value}" is not a W3C date. Use YYYY-MM-DD, or a full timestamp like 2026-09-20T14:30:00+00:00. The element was left out.`,
        value,
      });
    } else {
      defaultLastmod = value;
    }
  }
  const future: string[] = [];
  if (isFutureDate(defaultLastmod, input.today)) {
    future.push(defaultLastmod);
    defaultLastmod = "";
  }

  // A decimal comma ("0,5", as typed in a Russian locale) is accepted like per-line overrides.
  // An emptied field means "no value", not 0.0.
  const rawPriority = input.priorityValue.trim().replace(",", ".");
  const fixedPriorityNumber = rawPriority === "" ? Number.NaN : Number(rawPriority);
  const fixedPriority = formatPriority(fixedPriorityNumber);

  const entries: SitemapEntry[] = unique.map((entry) => {
    const built: SitemapEntry = { loc: entry.loc };
    if (entry.alternates) built.alternates = entry.alternates;
    if (entry.images) built.images = entry.images;
    // A row whose own date was unreadable or has not come yet gets no lastmod at all (as the
    // warning says), not today's or the fixed date in its place.
    if (entry.lastmod && isFutureDate(entry.lastmod, input.today)) future.push(entry.lastmod);
    else {
      const lastmod = entry.lastmod ?? (entry.badLastmod ? "" : defaultLastmod);
      if (lastmod) built.lastmod = lastmod;
    }
    const changefreq = entry.changefreq ?? input.changefreq;
    if (changefreq) built.changefreq = changefreq;
    if (entry.priority) built.priority = entry.priority;
    else if (entry.badPriority) return built;
    else if (input.priorityMode === "auto") built.priority = priorityForDepth(entry.depth);
    else if (input.priorityMode === "fixed" && Number.isFinite(fixedPriorityNumber)) {
      built.priority = fixedPriority;
    }
    return built;
  });

  if (future.length > 0) {
    bodyIssues.push({
      level: "warning",
      code: "future-lastmod",
      message: `Date in the future: "${future[0]}"${future.length > 1 ? ` (and ${future.length - 1} more)` : ""}. A lastmod says when the page was last changed, so the element was left out.`,
      value: future[0],
      count: future.length,
    });
  }
  const badPriorities = unique.filter((entry) => entry.badPriority);
  if (badPriorities.length > 0) {
    const value = badPriorities[0].badPriority ?? "";
    bodyIssues.push({
      level: "warning",
      code: "bad-priority",
      message: `"${value}" is not a priority from 0.0 to 1.0${badPriorities.length > 1 ? ` (and ${badPriorities.length - 1} more rows)` : ""}. The element was left out.`,
      value,
      count: badPriorities.length,
    });
  }
  const badFields = unique.flatMap((entry) => entry.badFields ?? []);
  if (badFields.length > 0) {
    bodyIssues.push({
      level: "warning",
      code: "bad-field",
      message: `"${badFields[0]}" is not a date, a changefreq, a priority, an image or a language version${badFields.length > 1 ? ` (and ${badFields.length - 1} more such fields)` : ""}, so it was ignored. changefreq is one of ${CHANGE_FREQS.join(", ")}.`,
      value: badFields[0],
      count: badFields.length,
    });
  }

  const forYandex = input.partner !== "bing";
  const longPaths = forYandex ? entries.filter((e) => pathOf(e.loc).length > YANDEX_MAX_PATH) : [];
  if (longPaths.length > 0) {
    const value = `${longPaths[0].loc.slice(0, 80)}…`;
    bodyIssues.push({
      level: "warning",
      code: "long-path",
      message: `${longPaths.length} URL${longPaths.length === 1 ? " has a path" : "s have paths"} longer than ${YANDEX_MAX_PATH} characters, starting with ${value} Yandex rejects such entries; Google accepts them.`,
      value,
      count: longPaths.length,
    });
  }

  const crowded = unique.filter((entry) => entry.moreImages);
  if (crowded.length > 0) {
    bodyIssues.push({
      level: "warning",
      code: "too-many-images",
      message: `${crowded.length} URL${crowded.length === 1 ? " has" : "s have"} more than 1,000 images, starting with ${crowded[0].loc}. Google reads 1,000 per page, so the rest were left out.`,
      value: crowded[0].loc,
      count: crowded.length,
    });
  }

  const misnamed = unique.filter((entry) => entry.badHreflang);
  if (misnamed.length > 0) {
    const value = misnamed[0].badHreflang ?? "";
    bodyIssues.push({
      level: "warning",
      code: "bad-hreflang",
      message: `"${value}" is not a language code Google accepts (${misnamed.length} ${misnamed.length === 1 ? "row" : "rows"}), so that version was left out. Use a language, or a language and a country: en, en-GB, x-default.`,
      value,
      count: misnamed.length,
    });
  }

  const completed = completeAlternates(entries);
  if (completed > 0) {
    bodyIssues.push({
      level: "info",
      code: "hreflang-completed",
      message: `${completed} URL${completed === 1 ? " was" : "s were"} missing hreflang links back to the other language versions or to ${completed === 1 ? "itself" : "themselves"}; the links were added.`,
      count: completed,
    });
  }

  const localeText = input.locales?.trim() ?? "";
  const locales = localeText ? parseLocales(localeText) : [];
  if (!locales) {
    bodyIssues.push({
      level: "error",
      code: "bad-locales",
      message: `"${localeText}" is not a list of language versions. Write at least two, like ru=/, en=/en/`,
      value: localeText,
    });
  } else if (locales.length > 0) {
    const wrong = locales.filter((l) => l.bad);
    if (wrong.length > 0) {
      const value = wrong.map((l) => l.lang).join(", ");
      bodyIssues.push({
        level: "error",
        code: "bad-hreflang",
        message: `"${value}" is not a language code Google accepts, so no hreflang was written for ${wrong.length === 1 ? "that version" : "those versions"}. Use a language, or a language and a country: en, en-GB, x-default.`,
        value,
        count: wrong.length,
      });
    }
    const alone = linkLocales(entries, locales);
    if (alone.length > 0) {
      bodyIssues.push({
        level: "warning",
        code: "no-counterpart",
        message: `${alone.length} URL${alone.length === 1 ? " has" : "s have"} no version in another language, starting with ${alone[0]}. No hreflang was written for them.`,
        value: alone[0],
        count: alone.length,
      });
    }
  }
  const linked = entries.filter((e) => e.alternates).length;
  if (linked > 0 && forYandex) {
    bodyIssues.push({
      level: "info",
      code: "hreflang-yandex",
      message: `hreflang was written for ${linked} URLs. Google reads it from the sitemap; Yandex ignores it there and reads it from the page's head.`,
      count: linked,
    });
  }

  // Split by both caps: 50,000 URLs and 50 MB per file, whichever comes first.
  const xhtml = entries.some((e) => e.alternates) ? `\n        xmlns:xhtml="${XHTML_NS}"` : "";
  const image = entries.some((e) => e.images) ? `\n        xmlns:image="${IMAGE_NS}"` : "";
  const HEAD = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${xhtml}${image}>\n`;
  const TAIL = "</urlset>\n";
  const groups =
    input.split === "section" ? groupSections(entries) : new Map([["", entries] as const]);
  const files: Body["files"] = [];
  for (const [section, members] of groups) {
    const chunks: string[][] = [[]];
    let chunkBytes = HEAD.length + TAIL.length;
    for (const entry of members) {
      const block = urlBlock(entry);
      let current = chunks[chunks.length - 1];
      if (
        current.length >= MAX_URLS_PER_FILE ||
        (current.length > 0 && chunkBytes + block.length > MAX_BYTES_PER_FILE)
      ) {
        current = [];
        chunks.push(current);
        chunkBytes = HEAD.length + TAIL.length;
      }
      current.push(block);
      chunkBytes += block.length;
    }
    chunks.forEach((blocks, i) => {
      const number = chunks.length > 1 ? `${i + 1}` : "";
      files.push({
        part: [section, number].filter(Boolean).join("-"),
        content: HEAD + blocks.join("") + TAIL,
      });
    });
  }
  const origin = mainOrigin(unique);
  return { unique, duplicates, entries, files, issues: bodyIssues, defaultLastmod, origin };
}

/**
 * Platforms that publish a sitemap of their own and give the owner no site root to upload to.
 * Each address was opened on a live site on 2026-11-24.
 */
const HOSTED: [string, string][] = [
  ["blogspot.com", "Blogger"],
  ["wordpress.com", "WordPress.com"],
  ["substack.com", "Substack"],
  ["tumblr.com", "Tumblr"],
  ["weebly.com", "Weebly"],
  ["myshopify.com", "Shopify"],
];

/** Without the pages that were left out: a version nobody may read is not a version. */
function dropAlternates(line: ParsedLine, gone: Set<string>): ParsedLine {
  if (!line.alternates?.some((a) => gone.has(a.href))) return line;
  const left = line.alternates.filter((a) => !gone.has(a.href));
  return { ...line, alternates: left.some((a) => a.href !== line.loc) ? left : undefined };
}

export function generateSitemap(input: SitemapInput): SitemapResult {
  const issues: SitemapIssue[] = [];
  const base = normalizeBase(input.baseUrl);

  let parsed: ParsedLine[] = [];
  const gone = new Set<string>();
  let invalid = 0;
  let firstInvalid = "";
  let tooLong = 0;
  let firstTooLong = "";
  let badDates = 0;
  let firstBadDate = "";
  const clean = transformer(input);
  const dropped = { mask: 0, robots: 0 };
  const firstDropped = { mask: "", robots: "" };
  let partial = 0;
  let firstPartial = "";
  let tracked = 0;
  let severalUrls = 0;
  let firstSeveral = "";

  function* rows() {
    for (const line of input.urls.split(/\r?\n/)) {
      const found = parseRowCached(line, base);
      if (found.length > 1) {
        severalUrls += 1;
        if (!firstSeveral) firstSeveral = line.trim().slice(0, 120);
      }
      yield* found;
    }
  }

  for (const entry of rows()) {
    if (entry.tooLong) {
      tooLong += 1;
      if (!firstTooLong) firstTooLong = `${entry.loc.slice(0, 80)}…`;
      continue;
    }
    if (!entry.loc) {
      invalid += 1;
      if (!firstInvalid) firstInvalid = entry.raw;
      continue;
    }
    if (entry.badLastmod) {
      badDates += 1;
      if (!firstBadDate) firstBadDate = entry.badLastmod;
    }
    if (!clean) {
      parsed.push(entry);
      continue;
    }
    const result = clean(entry);
    if (result.drop) {
      dropped[result.drop] += 1;
      if (!firstDropped[result.drop]) firstDropped[result.drop] = result.entry.loc;
      gone.add(result.entry.loc);
      continue;
    }
    if (result.tracking) tracked += 1;
    if (result.partial) {
      partial += 1;
      if (!firstPartial) firstPartial = result.entry.loc;
    }
    parsed.push(result.entry);
  }

  if (gone.size > 0) parsed = parsed.map((line) => dropAlternates(line, gone));

  const urls = (n: number) => `${n} ${n === 1 ? "URL" : "URLs"}`;
  if (severalUrls > 0) {
    issues.push({
      level: "info",
      code: "several-urls",
      message: `${severalUrls} ${severalUrls === 1 ? "line" : "lines"} held more than one address and became separate rows, starting with "${firstSeveral}". Write image=https://… before a picture and de=https://… before a language version.`,
      value: firstSeveral,
      count: severalUrls,
    });
  }
  if (dropped.mask > 0) {
    issues.push({
      level: "info",
      code: "excluded",
      message: `${urls(dropped.mask)} left out by your masks, starting with ${firstDropped.mask}.`,
      value: firstDropped.mask,
      count: dropped.mask,
    });
  }
  if (dropped.robots > 0) {
    issues.push({
      level: "info",
      code: "robots-blocked",
      message: `${urls(dropped.robots)} left out because robots.txt closes them, starting with ${firstDropped.robots}.`,
      value: firstDropped.robots,
      count: dropped.robots,
    });
  }
  if (partial > 0) {
    issues.push({
      level: "warning",
      code: "robots-partial",
      message: `robots.txt closes ${urls(partial)} to only one of Google and ${input.partner === "bing" ? "Bing" : "Yandex"}, starting with ${firstPartial}. They were kept.`,
      value: firstPartial,
      count: partial,
    });
  }
  if (tracked > 0) {
    issues.push({
      level: "info",
      code: "tracking",
      message: `Tracking parameters removed from ${urls(tracked)}.`,
      count: tracked,
    });
  }

  if (tooLong > 0) {
    issues.push({
      level: "warning",
      code: "too-long",
      message: `${tooLong} URL${tooLong === 1 ? " is" : "s are"} ${MAX_URL_LENGTH} characters or longer and ${tooLong === 1 ? "was" : "were"} skipped, starting with ${firstTooLong} Search engines reject such entries.`,
      value: firstTooLong,
      count: tooLong,
    });
  }

  if (badDates > 0) {
    issues.push({
      level: "warning",
      code: "bad-lastmod",
      message: `"${firstBadDate}" is not a W3C date${badDates > 1 ? ` (and ${badDates - 1} more row dates)` : ""}. Use YYYY-MM-DD, or a full timestamp like 2026-09-20T14:30:00+00:00. The element was left out.`,
      value: firstBadDate,
      count: badDates,
    });
  }

  if (invalid > 0) {
    issues.push({
      level: "warning",
      code: "invalid-url",
      message: `${invalid} line${invalid === 1 ? "" : "s"} could not be read as a URL and ${invalid === 1 ? "was" : "were"} skipped, starting with "${firstInvalid}". Add a base URL if you pasted bare paths.`,
      value: firstInvalid,
      count: invalid,
    });
  }

  if (parsed.length === 0) {
    issues.push({
      level: "warning",
      code: "empty",
      message: "Paste one URL per line to build the sitemap.",
    });
    return {
      content: "",
      files: [],
      entries: [],
      urlCount: 0,
      skippedCount: invalid + tooLong + dropped.mask + dropped.robots,
      bytes: 0,
      issues,
    };
  }

  const key = [
    input.partner ?? "",
    input.lastmodMode,
    input.lastmodValue,
    input.changefreq,
    input.priorityMode,
    input.priorityValue,
    input.today,
    input.split ?? "",
    input.locales ?? "",
  ].join("\u0000");
  const reuse = memo && memo.key === key && sameLines(memo.parsed, parsed);
  const body: Body = reuse ? (memo as { body: Body }).body : buildBody(parsed, input);
  if (!reuse) memo = { parsed, key, body };
  const { duplicates, entries, files: parts, defaultLastmod, origin } = body;
  issues.push(...body.issues);

  const host = origin.slice(origin.indexOf("//") + 2);
  const platform = HOSTED.find(([domain]) => host.endsWith(`.${domain}`));
  if (platform) {
    issues.push({
      level: "info",
      code: "hosted",
      message: `${host} is hosted on ${platform[1]}, which already publishes ${origin}/sitemap.xml and gives you no site root to upload another file to. Submit that address instead.`,
      value: `${origin}/sitemap.xml`,
    });
  }

  const files: SitemapFile[] = [];
  const skippedCount = invalid + duplicates + tooLong + dropped.mask + dropped.robots;
  const mainName = cleanFileName(input.fileName);

  if (parts.length === 1) {
    const { content } = parts[0];
    files.push({ name: mainName, content });
    return {
      content,
      files,
      entries,
      urlCount: entries.length,
      skippedCount,
      bytes: content.length,
      issues,
    };
  }

  const stem = mainName.replace(/\.xml$/, "");
  // "blog" cut in two makes "blog-1"; a folder of that name must not overwrite it.
  const taken = new Set<string>();
  const names = parts.map(({ part }) => {
    let name = `${stem}-${part}.xml`;
    for (let n = 2; taken.has(name); n += 1) name = `${stem}-${part}-${n}.xml`;
    taken.add(name);
    return name;
  });
  for (let i = 0; i < parts.length; i += 1) {
    files.push({ name: names[i], content: parts[i].content });
  }
  // The index must point where the files will live: the base URL, or else the host the
  // URLs themselves are on — never a placeholder domain.
  const root = base || origin;
  const index = buildIndex(names, root, defaultLastmod || input.today);
  files.unshift({ name: mainName, content: index });

  // Files the user asked for by section are not a limit that was hit.
  if (input.split !== "section") {
    const bySize = entries.length <= MAX_URLS_PER_FILE;
    issues.push({
      level: "warning",
      code: bySize ? "over-size" : "over-limit",
      message: bySize
        ? `One sitemap may be at most 50 MB uncompressed, so the list was split into ${parts.length} files plus a sitemap index. Submit ${mainName} — the index points at the rest.`
        : `One sitemap holds at most 50,000 URLs, so the list was split into ${parts.length} files plus a sitemap index. Submit ${mainName} — the index points at the rest.`,
      count: parts.length,
    });
  }

  return {
    content: index,
    files,
    entries,
    urlCount: entries.length,
    skippedCount,
    bytes: files.reduce((total, file) => total + file.content.length, 0),
    issues,
  };
}

/** The plain-text sitemap: one address per line, which both Google and Yandex accept. */
export function buildUrlList(entries: SitemapEntry[]): string {
  return entries.map((entry) => `${entry.loc}\n`).join("");
}

function readable(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export interface HtmlSitemapLabels {
  lang: string;
  title: string;
  /** Heading over the pages that sit in the site root. */
  root: string;
}

/** An HTML sitemap page for visitors: links grouped by top-level section. */
export function buildHtmlSitemap(
  entries: SitemapEntry[],
  titles: Map<string, string>,
  labels: HtmlSitemapLabels,
): string {
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    const path = pathOf(entry.loc);
    const section = path.indexOf("/", 1) > 0 ? readable(path.split("/")[1]) : "";
    const text =
      titles.get(entry.loc) ?? titles.get(path) ?? titles.get(readable(path)) ?? readable(path);
    const items = groups.get(section) ?? [];
    items.push(`    <li><a href="${escapeXml(entry.loc)}">${escapeXml(text)}</a></li>`);
    groups.set(section, items);
  }
  const blocks = [...groups].map(
    ([section, items]) =>
      `  <h2>${escapeXml(section || labels.root)}</h2>\n  <ul>\n${items.join("\n")}\n  </ul>\n`,
  );
  return `<!doctype html>
<html lang="${labels.lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeXml(labels.title)}</title>
</head>
<body>
  <h1>${escapeXml(labels.title)}</h1>
${blocks.join("")}</body>
</html>
`;
}
