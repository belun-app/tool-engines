/**
 * Turns whatever the site owner already has into list lines for the generator: an existing
 * sitemap, a crawler's CSV export, the HTML of a page with links, or the files of a static
 * site. Also builds the console script that collects the list from a live site.
 */

import {
  type Alternate,
  IMAGE_RE,
  MAX_IMAGES_PER_URL,
  type Partner,
  type SitemapCheckIssue,
  checkSitemap,
  decodeXml,
  isFutureDate,
  isRealDate,
} from "./_sitemap-xml.js";

export type SourceKind = "sitemap" | "index" | "html" | "table" | "list" | "robots" | "empty";

export interface SourceSkips {
  /** Rows whose HTTP status is not 200. */
  status: number;
  /** Pages marked noindex or "Non-Indexable". */
  noindex: number;
  /** Pages whose canonical points at another address. */
  canonical: number;
  /** Pictures, scripts, archives and other non-pages. */
  files: number;
  /** Links to other sites. */
  external: number;
  /** Error pages, drafts and other service files of a static site. */
  service: number;
}

export interface SourceResult {
  kind: SourceKind;
  /** Lines for the URL list: `loc[\tlastmod][\tchangefreq][\tpriority][\timages…][\tlang=href…]`. */
  lines: string[];
  /** Origin the source itself names (canonical, majority of its addresses), or "". */
  base: string;
  titles: Map<string, string>;
  skipped: SourceSkips;
  /** Problems of the source file, when it was a sitemap. */
  issues: SitemapCheckIssue[];
  /** Every date in the source was the same day, so none was used. */
  droppedDates: string;
  /** Pictures and language versions that went into the lines. */
  images: number;
  alternates: number;
  /** Entries with video or news tags, which do not. */
  media: number;
}

const noSkips = (): SourceSkips => ({
  status: 0,
  noindex: 0,
  canonical: 0,
  files: 0,
  external: 0,
  service: 0,
});

function emptyResult(kind: SourceKind): SourceResult {
  return {
    kind,
    lines: [],
    base: "",
    titles: new Map(),
    skipped: noSkips(),
    issues: [],
    droppedDates: "",
    images: 0,
    alternates: 0,
    media: 0,
  };
}

const FREQS = new Set(["always", "hourly", "daily", "weekly", "monthly", "yearly", "never"]);

/** Extensions that are never pages; documents Google indexes (pdf, doc) are kept. */
export const ASSET_RE =
  /\.(?:jpe?g|png|gif|webp|avif|svg|ico|css|m?js|json|map|woff2?|ttf|eot|otf|mp[34]|webm|ogg|wav|avi|mov|zip|rar|7z|gz|tar|exe|dmg|apk|xml|rss|txt)$/i;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Any date a CMS, crawler or HTTP header writes, as YYYY-MM-DD; "" when it is not a date. */
export function toIsoDay(raw: string): string {
  const value = raw.trim();
  let day = "";
  const iso = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/);
  const dmy = value.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:[ ,T].*)?$/);
  const http = value.match(/^(?:[A-Za-z]{3,9},? )?(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -](\d{4})/);
  if (iso) day = `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  else if (dmy) day = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  else if (http) {
    const month = MONTHS.indexOf(http[2].toLowerCase()) + 1;
    if (month > 0) day = `${http[3]}-${String(month).padStart(2, "0")}-${http[1].padStart(2, "0")}`;
  }
  return isRealDate(day) ? day : "";
}

function originOf(loc: string): string {
  return loc.match(/^https?:\/\/[^/?#\s]+/i)?.[0].toLowerCase() ?? "";
}

function majority(values: Iterable<string>): string {
  const counts = new Map<string, number>();
  let best = "";
  for (const value of values) {
    if (!value) continue;
    const n = (counts.get(value) ?? 0) + 1;
    counts.set(value, n);
    if (n > (counts.get(best) ?? 0)) best = value;
  }
  return best;
}

/** The picture as a list field: its bare address when that is enough to recognise it. */
const imageField = (src: string) =>
  (IMAGE_RE.test(src) ? src : `image=${src}`).replace(/\s+/g, "%20");

interface Extras {
  images?: string[];
  alternates?: Alternate[];
}

/** One list line; values the generator would not accept are left out. */
function toLine(
  loc: string,
  lastmod = "",
  changefreq = "",
  priority = "",
  { images = [], alternates = [] }: Extras = {},
): string {
  const parts = [loc.replace(/[\t\r\n]+/g, " ").trim()];
  // Unreadable dates are left out: the check of the source has already reported them.
  const day = isRealDate(lastmod) ? lastmod : toIsoDay(lastmod);
  if (day) parts.push(day);
  const freq = changefreq.toLowerCase();
  if (FREQS.has(freq)) parts.push(freq);
  const weight = Number(priority.replace(",", "."));
  if (priority && weight >= 0 && weight <= 1) parts.push(weight.toFixed(1));
  parts.push(...images.map(imageField));
  parts.push(...alternates.map((a) => `${a.lang}=${a.href}`));
  return parts.join("\t");
}

/**
 * The same date on (nearly) every page is the date of a build or an export, not of an edit.
 * Google stops trusting lastmod on such sites, so the dates are worse than none.
 */
export function sharedDate(dates: string[]): string {
  const filled = dates.filter(Boolean);
  if (filled.length < 5) return "";
  const top = majority(filled);
  return filled.filter((d) => d === top).length >= filled.length * 0.9 ? top : "";
}

function fromSitemap(
  text: string,
  options: { encoding?: string; today?: string; partner?: Partner },
): SourceResult {
  const checked = checkSitemap(text, options);
  const out = emptyResult(checked.kind === "sitemapindex" ? "index" : "sitemap");
  out.issues = checked.issues;
  out.media = checked.media;
  for (const entry of checked.entries) {
    out.images += entry.images?.length ?? 0;
    out.alternates += entry.alternates?.length ?? 0;
  }
  out.base = majority(checked.entries.map((e) => originOf(e.loc)));
  const shared = checked.issues.find((i) => i.code === "same-lastmod");
  if (shared) out.droppedDates = shared.value;
  const { today } = options;
  // A date the check called wrong must not come back in the rebuilt file.
  const dateOf = (lastmod: string) =>
    shared || (today && isRealDate(lastmod) && isFutureDate(lastmod, today)) ? "" : lastmod;
  if (out.kind === "sitemap")
    out.lines = checked.entries.map((e) =>
      toLine(e.loc, dateOf(e.lastmod), e.changefreq, e.priority, e),
    );
  else out.lines = checked.entries.map((e) => e.loc);
  return out;
}

const attrOf = (tag: string, name: string): string => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return decodeXml(m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
};

function tagsOf(html: string, name: string): string[] {
  return html.match(new RegExp(`<${name}\\s[^>]{0,2000}>`, "gi")) ?? [];
}

const cleanText = (html: string) =>
  decodeXml(html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " "))
    .replace(/\s+/g, " ")
    .trim();

function canonicalOf(html: string): string {
  for (const tag of tagsOf(html, "link"))
    if (/^canonical$/i.test(attrOf(tag, "rel"))) return attrOf(tag, "href");
  return "";
}

const NOINDEX_RE = /\bnoindex\b|(?:^|,)\s*none\s*(?:,|$)/i;

function isNoindex(html: string): boolean {
  return tagsOf(html, "meta").some(
    (tag) =>
      /^(?:robots|googlebot|yandex)$/i.test(attrOf(tag, "name")) &&
      NOINDEX_RE.test(attrOf(tag, "content")),
  );
}

/** Addresses of the pictures in a page's markup, as written, each once. */
export function imageSources(html: string): string[] {
  const body = html.replace(/<!--[\s\S]*?-->|<(script|template)\b[\s\S]*?<\/\1\s*>/gi, "");
  const found = new Set<string>();
  for (const tag of tagsOf(body, "img")) {
    const src = attrOf(tag, "src");
    if (src && !/^(?:data|blob|javascript):/i.test(src)) found.add(src);
  }
  return [...found].slice(0, MAX_IMAGES_PER_URL);
}

/** Links of one HTML page (or any fragment of it): own pages only, each once. */
function fromHtml(html: string, base: string): SourceResult {
  const out = emptyResult("html");
  const baseHref = attrOf(tagsOf(html, "base")[0] ?? "", "href");
  const canonical = canonicalOf(html);
  const links: { href: string; title: string }[] = [];
  const re = /<a\s[^>]{0,2000}>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const href = attrOf(m[0], "href");
    if (!href || /^(?:#|mailto:|tel:|javascript:|data:|sms:|whatsapp:|tg:|viber:)/i.test(href))
      continue;
    const from = re.lastIndex;
    const end = html.slice(from, from + 600).search(/<\/a\s*>/i);
    links.push({ href, title: end >= 0 ? cleanText(html.slice(from, from + end)) : "" });
  }
  const absolute = (href: string) => (href.startsWith("//") ? `https:${href}` : href);
  out.base =
    originOf(base) ||
    originOf(canonical) ||
    originOf(baseHref) ||
    // A fragment with relative links does not say whose they are, and its absolute links are
    // more likely to lead away: better no domain than somebody else's.
    (links.every((l) => originOf(absolute(l.href)))
      ? majority(links.map((l) => originOf(absolute(l.href))))
      : "");
  const page = originOf(baseHref) || originOf(canonical) ? baseHref || canonical : `${out.base}/`;
  const seen = new Set<string>();
  for (const link of links) {
    let loc = absolute(link.href);
    if (out.base) {
      try {
        loc = new URL(loc, page).href;
      } catch {
        continue;
      }
      if (originOf(loc) !== out.base) {
        out.skipped.external += 1;
        continue;
      }
    } else if (originOf(loc)) {
      out.skipped.external += 1;
      continue;
    }
    loc = loc.replace(/#.*$/, "");
    if (ASSET_RE.test(loc.replace(/\?.*$/, ""))) {
      out.skipped.files += 1;
      continue;
    }
    if (!loc || seen.has(loc)) continue;
    seen.add(loc);
    out.lines.push(loc);
    if (link.title) out.titles.set(loc, link.title);
  }
  return out;
}

/** RFC 4180 rows, reading quotes; the delimiter is whichever the header row uses most. */
export function parseCsv(text: string): string[][] {
  const header = text.slice(0, text.search(/[\r\n]|$/)).replace(/"[^"]*"/g, "");
  const count = (ch: string) => header.split(ch).length - 1;
  const delimiter = [",", ";", "\t"].sort((a, b) => count(b) - count(a))[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const COLUMNS = {
  url: /^(?:address|url|loc|link|page|адрес|адрес страницы|страница|ссылка|top pages|url страницы)$/i,
  status:
    /^(?:status code|http code|http status|response code|код ответа(?: сервера)?|статус-код|http-код)$/i,
  indexable: /^(?:indexability|индексируемость)$/i,
  robots: /^(?:meta robots(?: 1)?|x-robots-tag(?: 1)?)$/i,
  type: /^(?:content type|content|content-type|тип контента|тип содержимого)$/i,
  canonical: /^(?:canonical|canonical link element 1|canonical url|каноникал|канонический url)$/i,
  lastmod: /^(?:last modified|last-modified|lastmod|last mod|дата изменения|изменено|modified)$/i,
  title: /^(?:title|title 1|заголовок|заголовок title)$/i,
  images: /^images$/i,
} as const;

type Column = keyof typeof COLUMNS;

function columnsOf(header: string[]): Partial<Record<Column, number>> {
  const found: Partial<Record<Column, number>> = {};
  header.forEach((cell, i) => {
    const name = cell.trim();
    for (const key of Object.keys(COLUMNS) as Column[])
      if (found[key] === undefined && COLUMNS[key].test(name)) found[key] = i;
  });
  return found;
}

const samePage = (a: string, b: string) => {
  try {
    return new URL(a).href === new URL(b, a).href;
  } catch {
    return a === b;
  }
};

/** A crawler or webmaster export with a header row; non-200, noindex and non-canonical go. */
function fromTable(text: string): SourceResult | null {
  const firstLine = text.slice(0, text.search(/[\r\n]|$/));
  if (/:\/\//.test(firstLine)) return null;
  const rows = parseCsv(text);
  const header = rows[0];
  if (!header || rows.length < 2) return null;
  const columns = columnsOf(header);
  // A header in unknown words: the URL column is the one that holds URLs.
  if (columns.url === undefined) {
    const at = rows[1].findIndex((value) => /^\s*https?:\/\//i.test(value));
    if (at < 0 || header.length < 2) return null;
    columns.url = at;
  }
  const out = emptyResult("table");
  const cell = (row: string[], key: Column) => {
    const i = columns[key];
    return i === undefined ? "" : (row[i] ?? "").trim();
  };
  const kept: { loc: string; date: string; images: string[] }[] = [];
  for (const row of rows.slice(1)) {
    const loc = cell(row, "url");
    if (!loc) continue;
    const status = cell(row, "status");
    const type = cell(row, "type");
    const canonical = cell(row, "canonical");
    if (status && status !== "200") out.skipped.status += 1;
    else if (ASSET_RE.test(loc.replace(/[?#].*$/, ""))) out.skipped.files += 1;
    else if (type && /\//.test(type) && !/html|pdf|msword|officedocument/i.test(type))
      out.skipped.files += 1;
    else if (/^non-indexable$|^неиндексируем/i.test(cell(row, "indexable")))
      if (canonical && !samePage(loc, canonical)) out.skipped.canonical += 1;
      else out.skipped.noindex += 1;
    else if (NOINDEX_RE.test(cell(row, "robots"))) out.skipped.noindex += 1;
    else if (canonical && !samePage(loc, canonical)) out.skipped.canonical += 1;
    else {
      // The crawl scripts write the pictures here; other tools put a number in this column.
      const images = cell(row, "images")
        .split(/\s+/)
        .filter((src) => /^https?:\/\//i.test(src));
      out.images += images.length;
      kept.push({ loc, date: toIsoDay(cell(row, "lastmod")), images });
      const title = cell(row, "title");
      if (title) out.titles.set(loc, title);
    }
  }
  out.droppedDates = sharedDate(kept.map((k) => k.date));
  out.lines = kept.map((k) => toLine(k.loc, out.droppedDates ? "" : k.date, "", "", k));
  out.base = majority(kept.map((k) => originOf(k.loc)));
  return out;
}

/** First bytes of formats people pick by mistake: PNG, JPEG, GIF, PDF, ZIP (xlsx, docx), xls. */
const BINARY_STARTS = ["89504e47", "ffd8ff", "47494638", "25504446", "504b0304", "d0cf11e0"];

/** Not text of any kind: a known binary format, or zero bytes, which no text has. */
export function isBinary(bytes: Uint8Array): boolean {
  const head = Array.from(bytes.subarray(0, 4), (b) => b.toString(16).padStart(2, "0")).join("");
  if (BINARY_STARTS.some((start) => head.startsWith(start))) return true;
  return bytes.subarray(0, 8192).includes(0);
}

const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

const XML_RE = /^\s*(?:<\?xml|<urlset|<sitemapindex|<(?:\w+:)?urlset)/i;

export function detectSource(text: string): SourceKind {
  const head = stripBom(text.slice(0, 4000));
  if (!head.trim()) return "empty";
  if (/<sitemapindex[\s>]/i.test(head)) return "index";
  if (/<(?:\w+:)?urlset[\s>]/i.test(head) || /<loc>/i.test(head)) return "sitemap";
  if (XML_RE.test(head)) return "sitemap";
  if (/^\s*<(?:!doctype html|html|head|body)[\s>]/i.test(head)) return "html";
  if (/<a\s[^>]{0,500}href\s*=/i.test(text.slice(0, 200_000))) return "html";
  if (/^\s*user-agent\s*:/im.test(head)) return "robots";
  return "list";
}

/** Reads pasted text or the text of one opened file. */
export function readSource(
  text: string,
  options: { base?: string; encoding?: string; today?: string; partner?: Partner } = {},
): SourceResult {
  const kind = detectSource(text);
  if (kind === "sitemap" || kind === "index") return fromSitemap(text, options);
  if (kind === "html") return fromHtml(text, options.base ?? "");
  if (kind === "robots" || kind === "empty") return emptyResult(kind);
  const clean = stripBom(text);
  const table = fromTable(clean);
  if (table) return table;
  const out = emptyResult("list");
  out.lines = clean.split(/\r\n|\r|\n/).filter((line) => line.trim());
  out.base = majority(out.lines.map((l) => originOf(l.trim())));
  return out;
}

export interface StaticPage {
  /** Path inside the chosen folder, with forward slashes: "blog/post.html". */
  path: string;
  html: string;
  /** Local date of the file, YYYY-MM-DD. */
  modified: string;
  /** What `imageSources` found in the whole file. */
  images?: string[];
}

/** Files of a static site that are worth opening at all. */
export function isStaticPage(path: string): boolean {
  if (!/\.x?html?$/i.test(path)) return false;
  return !/(?:^|\/)(?:\.[^/]+|node_modules|bower_components|vendor|__MACOSX)(?:\/|$)/i.test(path);
}

const SERVICE_RE =
  /(?:^|\/)(?:(?:40[0-9]|50[0-9x])(?:\.html?|\/index\.html?)|(?:google|yandex_)[0-9a-f]{10,}\.html)$/i;

/** "/blog/index.html" → "/blog/", "/about.html" → "/about" or "/about.html". */
export function staticUrlPath(path: string, dropExtension: boolean): string {
  const clean = `/${path.replace(/^\/+/, "")}`;
  if (/\/index\.x?html?$/i.test(clean)) return clean.replace(/index\.x?html?$/i, "");
  return dropExtension ? clean.replace(/\.x?html?$/i, "") : clean;
}

const sameStaticPath = (a: string, b: string) => {
  const norm = (p: string) =>
    p
      .replace(/index\.x?html?$/i, "")
      .replace(/\.x?html?$/i, "")
      .replace(/\/+$/, "");
  return norm(a) === norm(b);
};

const decodePath = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** The list for a built static site: one line per page that is meant to be indexed. */
export function readStaticSite(
  pages: StaticPage[],
  options: { base?: string; dropExtension?: boolean; images?: boolean } = {},
): SourceResult {
  const out = emptyResult("html");
  const canonicals = pages.map((p) => canonicalOf(p.html));
  out.base = originOf(options.base ?? "") || majority(canonicals.map(originOf));
  const kept: { loc: string; date: string; images: string[] }[] = [];
  pages.forEach((page, i) => {
    if (SERVICE_RE.test(`/${page.path}`)) {
      out.skipped.service += 1;
      return;
    }
    const refresh = tagsOf(page.html, "meta").some(
      (tag) =>
        /^refresh$/i.test(attrOf(tag, "http-equiv")) && /url\s*=/i.test(attrOf(tag, "content")),
    );
    if (isNoindex(page.html)) {
      out.skipped.noindex += 1;
      return;
    }
    const path = staticUrlPath(page.path, options.dropExtension ?? false);
    let loc = path;
    const canonical = canonicals[i];
    if (canonical) {
      let target = "";
      try {
        target = decodePath(
          new URL(canonical, `${out.base || "https://x.invalid"}${path}`).pathname,
        );
      } catch {
        target = path;
      }
      if (!sameStaticPath(target, path)) {
        out.skipped.canonical += 1;
        return;
      }
      // The page itself says how its address is spelled: with or without .html and the slash.
      loc = target;
    } else if (refresh) {
      out.skipped.canonical += 1;
      return;
    }
    const images: string[] = [];
    // A picture needs a full address, and only a known domain makes one.
    if (options.images && out.base) {
      const baseHref = attrOf(tagsOf(page.html, "base")[0] ?? "", "href");
      for (const src of page.images ?? []) {
        try {
          const href = new URL(src, new URL(baseHref, `${out.base}/${page.path}`)).href;
          if (/^https?:/.test(href) && !images.includes(href)) images.push(href);
        } catch {
          // Not an address at all.
        }
      }
      out.images += images.length;
    }
    kept.push({ loc, date: page.modified, images });
    const title = cleanText(page.html.match(/<title[^>]*>([\s\S]{0,400}?)<\/title>/i)?.[1] ?? "");
    if (title) out.titles.set(loc, title);
  });
  kept.sort((a, b) => (a.loc < b.loc ? -1 : 1));
  out.droppedDates = sharedDate(kept.map((k) => k.date));
  out.lines = kept.map((k) => toLine(k.loc, out.droppedDates ? "" : k.date, "", "", k));
  return out;
}

export interface CrawlOptions {
  /** Pages to visit at most. */
  max: number;
  /** Pause between requests, milliseconds. */
  pause: number;
  /** Adds a column with the addresses of every page's pictures. */
  images?: boolean;
}

/**
 * A script for the browser console of the user's own site. A web page cannot crawl another
 * site (CORS), but the site's own tab can fetch its own pages; the result is a CSV that
 * `readSource` understands.
 */
export function crawlScript({ max, pause, images }: CrawlOptions): string {
  const limit = Math.min(50000, Math.max(1, Math.round(max) || 500));
  const wait = Math.min(10000, Math.max(0, Math.round(pause) || 0));
  return `(async () => {
  const MAX = ${limit}, PAUSE = ${wait};
  const skip = ${ASSET_RE.toString()};
  const queue = [location.origin + "/"], seen = new Set(queue), rows = [];
  const add = (href, base) => {
    let u;
    try { u = new URL(href, base); } catch { return; }
    u.hash = "";
    if (u.origin !== location.origin || skip.test(u.pathname) || seen.has(u.href)) return;
    seen.add(u.href);
    queue.push(u.href);
  };
  while (queue.length && rows.length < MAX) {
    const url = queue.shift();
    try {
      const res = await fetch(url, { credentials: "omit" });
      const type = res.headers.get("content-type") || "";
      const doc = new DOMParser().parseFromString(
        /html/i.test(type) ? await res.text() : "", "text/html");
      const robots = [...doc.querySelectorAll("meta[name]")]
        .filter((m) => /^(robots|googlebot|yandex)$/i.test(m.name))
        .map((m) => m.content).concat(res.headers.get("x-robots-tag") || "").join(",");
      const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute("href");
      rows.push([url, res.redirected ? 301 : res.status, type, robots,
        canonical ? new URL(canonical, res.url).href : "",
        res.headers.get("last-modified") || "", doc.title.trim()${
          images
            ? `,
        [...new Set([...doc.querySelectorAll("img[src]")].map((i) => {
          try {
            return new URL(i.getAttribute("src"),
              new URL(doc.querySelector("base[href]")?.getAttribute("href") || "", res.url)).href;
          } catch { return ""; }
        }).filter((src) => /^https?:/.test(src)))].slice(0, ${MAX_IMAGES_PER_URL}).join(" ")`
            : ""
        }]);
      if (res.redirected) add(res.url, res.url);
      else if (res.ok) {
        const base = doc.querySelector("base[href]")?.getAttribute("href") || "";
        for (const a of doc.querySelectorAll("a[href]"))
          add(a.getAttribute("href"), new URL(base, res.url));
      }
    } catch {
      rows.push([url, 0, "", "", "", "", ""${images ? ', ""' : ""}]);
    }
    console.log(rows.length + " / " + seen.size, url);
    await new Promise((done) => setTimeout(done, PAUSE));
  }
  const head = ["URL", "Status Code", "Content Type", "Meta Robots", "Canonical", "Last Modified", "Title"${images ? ', "Images"' : ""}];
  const csv = [head, ...rows]
    .map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(","))
    .join("\\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "urls-" + location.hostname + ".csv";
  a.click();
})();`;
}
