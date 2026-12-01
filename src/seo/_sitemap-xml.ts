/**
 * Reads a sitemap file the way a strict parser would and reports every problem with its line
 * number, but keeps going after an error so that the addresses can still be recovered.
 *
 * Issue codes follow Yandex Webmaster's sitemap error dictionary; the page owns the wording.
 * With `partner: "bing"` the file is judged by what Google reads: its extensions are checked
 * instead of being reported as ignored.
 */

export const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";
export const IMAGE_NS = "http://www.google.com/schemas/sitemap-image/1.1";
export const XHTML_NS = "http://www.w3.org/1999/xhtml";
/** Extensions Google reads, by the prefix everybody gives them. */
const EXTENSIONS: Record<string, string> = {
  image: IMAGE_NS,
  xhtml: XHTML_NS,
  video: "http://www.google.com/schemas/sitemap-video/1.1",
  news: "http://www.google.com/schemas/sitemap-news/0.9",
};
/** Google: up to 1,000 image:image tags in one url. */
export const MAX_IMAGES_PER_URL = 1000;

/** An address that is plainly a picture's. */
export const IMAGE_RE =
  /^https?:\/\/[^\s?#]+\.(?:jpe?g|png|gif|webp|avif|svg|bmp|tiff?)(?:\?[^\s#]*)?(?:#\S*)?$/i;

/** The engine a page is written for next to Google. */
export type Partner = "yandex" | "bing";

export interface Alternate {
  lang: string;
  href: string;
}

const ERROR_CODES = [
  "empty-file",
  "ampersand",
  "before-declaration",
  "broken-xml",
  "undeclared-prefix",
  "encoding",
  "root",
  "namespace",
  "unknown-tag",
  "duplicate-tag",
  "missing-loc",
  "empty-tag",
  "nested-tag",
  "bad-url",
  "location",
  "long-url",
  "too-many-urls",
  "too-big",
  "too-many-sitemaps",
  "nested-index",
  "no-urls",
  "missing-attribute",
  "bad-attribute",
] as const;

const WARNING_CODES = [
  "ignored-tag",
  "ignored-text",
  "ignored-attribute",
  "bad-lastmod",
  "bad-priority",
  "bad-changefreq",
  "duplicate-url",
  "fragment",
  "insecure",
  "mixed-host",
  "future-lastmod",
  "same-lastmod",
  "too-many-images",
  "hreflang-return",
] as const;

export type SitemapCheckCode = (typeof ERROR_CODES)[number] | (typeof WARNING_CODES)[number];

/** Every code the checker can report, errors first. */
export const SITEMAP_CHECK_CODES: SitemapCheckCode[] = [...ERROR_CODES, ...WARNING_CODES];

const IS_ERROR = new Set<SitemapCheckCode>(ERROR_CODES);

export interface SitemapCheckIssue {
  level: "error" | "warning";
  code: SitemapCheckCode;
  count: number;
  /** Up to five line numbers, in file order. */
  lines: number[];
  /** The first offending value, shortened. */
  value: string;
}

export interface SitemapCheckEntry {
  loc: string;
  lastmod: string;
  changefreq: string;
  priority: string;
  line: number;
  /** Addresses from image:loc; only read with `partner: "bing"`. */
  images?: string[];
  /** Language versions from xhtml:link; only read with `partner: "bing"`. */
  alternates?: Alternate[];
}

export interface SitemapCheckResult {
  kind: "urlset" | "sitemapindex" | "unknown";
  entries: SitemapCheckEntry[];
  issues: SitemapCheckIssue[];
  bytes: number;
  /** Entries with video or news tags, which the generator does not write. */
  media: number;
}

export interface SitemapCheckOptions {
  /** Where the file is published: turns on the "outside the sitemap's folder" check. */
  sitemapUrl?: string;
  /** Encoding the bytes were really in, when they were not UTF-8. */
  encoding?: string;
  /** YYYY-MM-DD, for the "lastmod is in the future" check. */
  today?: string;
  partner?: Partner;
}

const MAX_URLS = 50000;
const MAX_BYTES = 52428800;
/** Yandex's own cap on the path part of an address. */
export const YANDEX_MAX_PATH = 1024;

const FREQS = new Set(["always", "hourly", "daily", "weekly", "monthly", "yearly", "never"]);
/** W3C Datetime as sitemaps.org accepts it: a time needs its time zone (Z or ±hh:mm). */
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** W3C date format and a date that exists: 2024-02-29 passes, 2024-13-45 or 25:00 do not. */
export function isRealDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return false;
  }
  const time = value.match(/T(\d{2}):(\d{2})(?::(\d{2}))?/);
  return !(time && (Number(time[1]) > 23 || Number(time[2]) > 59 || Number(time[3] ?? 0) > 59));
}

/**
 * Has not come yet on the user's calendar. A timestamp carries its own time zone, where it can
 * already be tomorrow.
 */
export function isFutureDate(value: string, today: string): boolean {
  const day = value.slice(0, 10);
  if (day <= today || !isRealDate(today)) return false;
  if (value.length <= 10) return true;
  const [y, m, d] = today.split("-").map(Number);
  return day > new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Bytes the string takes in UTF-8, without building the byte array. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code < 0xdc00) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Decodes the five XML entities and numeric references; anything else is left as it is. */
export function decodeXml(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return ENTITIES[name] ?? whole;
    const code = dec ? Number(dec) : Number.parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

interface XmlNode {
  name: string;
  attrs: [string, string][];
  pos: number;
  parent: XmlNode | null;
  children: XmlNode[];
  /** Text directly inside the element, undecoded. */
  text: string;
  textPos: number;
}

type Report = (code: SitemapCheckCode, pos: number, value?: string) => void;

const NAME_RE = /[A-Za-z_:][\w:.-]*/y;
const BARE_AMP_RE = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g;

function nameAt(text: string, at: number): string {
  NAME_RE.lastIndex = at;
  return NAME_RE.exec(text)?.[0] ?? "";
}

/** Cuts before flattening: the value may be a megabyte of text between two tags. */
function short(value: string): string {
  const flat = value.slice(0, 400).replace(/\s+/g, " ").trim();
  return flat.length > 90 ? `${flat.slice(0, 90)}…` : flat;
}

const firstInk = (chunk: string) => chunk.length - chunk.trimStart().length;

/** Builds a tree out of any markup, reporting what makes it ill-formed. */
function parseTree(text: string, report: Report): { root: XmlNode | null; encoding: string } {
  const n = text.length;
  const body = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let encoding = "";
  let root: XmlNode | null = null;
  // Widened on purpose: narrowed to null, it would hide the assignments made in the loop.
  let current = null as XmlNode | null;
  let i = body;

  const bareAmps = (chunk: string, at: number) => {
    if (!chunk.includes("&")) return;
    BARE_AMP_RE.lastIndex = 0;
    for (let m = BARE_AMP_RE.exec(chunk); m; m = BARE_AMP_RE.exec(chunk))
      report("ampersand", at + m.index, chunk);
  };
  const addText = (from: number, to: number, cdata = false) => {
    if (to <= from) return;
    const chunk = text.slice(from, to);
    const inked = chunk.trim() !== "";
    if (!cdata) bareAmps(chunk, from);
    if (!current) {
      if (inked) report(root ? "broken-xml" : "before-declaration", from + firstInk(chunk), chunk);
      return;
    }
    if (inked && !current.text.trim()) current.textPos = from + firstInk(chunk);
    current.text += cdata ? chunk.replace(/&/g, "&amp;") : chunk;
  };

  while (i < n) {
    const lt = text.indexOf("<", i);
    addText(i, lt < 0 ? n : lt);
    if (lt < 0) break;
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end < 0) {
        report("broken-xml", lt, "<!--");
        break;
      }
      i = end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      if (end < 0) {
        report("broken-xml", lt, "<![CDATA[");
        break;
      }
      addText(lt + 9, end, true);
      i = end + 3;
      continue;
    }
    if (text.startsWith("<?", lt)) {
      const end = text.indexOf("?>", lt + 2);
      if (end < 0) {
        report("broken-xml", lt, text.slice(lt, lt + 40));
        break;
      }
      if (/^<\?xml[\s?]/i.test(text.slice(lt, lt + 6))) {
        if (lt > body) report("before-declaration", lt, text.slice(lt, end + 2));
        encoding = text.slice(lt, end).match(/encoding\s*=\s*["']([\w.-]+)["']/i)?.[1] ?? encoding;
      }
      i = end + 2;
      continue;
    }
    if (text.startsWith("<!", lt)) {
      const end = text.indexOf(">", lt);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (text[lt + 1] === "/") {
      const name = nameAt(text, lt + 2);
      const end = text.indexOf(">", lt);
      if (!name || end < 0) {
        report("broken-xml", lt, text.slice(lt, lt + 40));
        i = lt + 2;
        continue;
      }
      let open: XmlNode | null = current;
      while (open && open.name !== name) open = open.parent;
      if (!open) report("broken-xml", lt, `</${name}>`);
      else {
        for (let node = current; node && node !== open; node = node.parent)
          report("broken-xml", node.pos, `<${node.name}>`);
        current = open.parent;
      }
      i = end + 1;
      continue;
    }
    const name = nameAt(text, lt + 1);
    if (!name) {
      report("broken-xml", lt, text.slice(lt, lt + 40));
      i = lt + 1;
      continue;
    }
    const node: XmlNode = {
      name,
      attrs: [],
      pos: lt,
      parent: current,
      children: [],
      text: "",
      textPos: lt,
    };
    i = lt + 1 + name.length;
    let selfClosed = false;
    for (;;) {
      while (i < n && /\s/.test(text[i])) i += 1;
      if (i >= n) {
        report("broken-xml", lt, `<${name}`);
        break;
      }
      if (text[i] === ">") {
        i += 1;
        break;
      }
      if (text.startsWith("/>", i)) {
        selfClosed = true;
        i += 2;
        break;
      }
      const attr = nameAt(text, i);
      if (!attr) {
        report("broken-xml", lt, text.slice(lt, Math.min(n, i + 20)));
        // Skip to the end of the tag: the rest of it cannot be trusted.
        const end = text.indexOf(">", i);
        i = end < 0 ? n : end + 1;
        break;
      }
      i += attr.length;
      while (i < n && /\s/.test(text[i])) i += 1;
      if (text[i] !== "=") {
        report("broken-xml", lt, attr);
        continue;
      }
      i += 1;
      while (i < n && /\s/.test(text[i])) i += 1;
      const quote = text[i];
      if (quote !== '"' && quote !== "'") {
        report("broken-xml", lt, attr);
        while (i < n && !/[\s>]/.test(text[i])) i += 1;
        continue;
      }
      const close = text.indexOf(quote, i + 1);
      if (close < 0) {
        report("broken-xml", lt, attr);
        i = n;
        break;
      }
      const value = text.slice(i + 1, close);
      bareAmps(value, i + 1);
      node.attrs.push([attr, decodeXml(value)]);
      i = close + 1;
    }
    if (current) current.children.push(node);
    else if (root) report("broken-xml", lt, `<${name}>`);
    if (!root) root = node;
    if (!selfClosed) current = node;
  }
  for (let node = current; node; node = node.parent)
    report("broken-xml", node.pos, `<${node.name}>`);
  return { root, encoding };
}

/** Text with every child's text, for a loc that wraps its address in another tag. */
function deepText(node: XmlNode): string {
  return node.text + node.children.map(deepText).join("");
}

function splitName(name: string): [string, string] {
  const colon = name.indexOf(":");
  return colon < 0 ? ["", name] : [name.slice(0, colon), name.slice(colon + 1)];
}

const localName = (node: XmlNode) => splitName(node.name)[1];

/** The namespace bound to the element's prefix; null when the prefix is declared nowhere. */
function namespaceOf(node: XmlNode): string | null {
  const [prefix] = splitName(node.name);
  const key = prefix ? `xmlns:${prefix}` : "xmlns";
  for (let at: XmlNode | null = node; at; at = at.parent) {
    const hit = at.attrs.find(([name]) => name === key);
    if (hit) return hit[1];
  }
  return prefix ? null : "";
}

/** An element of the protocol itself, not of an extension with a prefix of its own. */
const isOwn = (node: XmlNode) => !splitName(node.name)[0] || namespaceOf(node) === SITEMAP_NS;

const LANG_RE = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2})?$/i;
/** Country codes people write where a language is expected; none of them is a language. */
const NOT_LANGUAGES = new Set(["cn", "jp", "us", "gb", "cz", "dk", "ua", "mx"]);
/** Reserved or grouping codes that are not ISO 3166-1 countries. */
const NOT_REGIONS = new Set(["uk", "eu", "un"]);

/** A hreflang value Google accepts: language, optional script and country, or x-default. */
export function isHreflang(value: string): boolean {
  if (value.toLowerCase() === "x-default") return true;
  if (!LANG_RE.test(value)) return false;
  const parts = value.toLowerCase().split("-");
  const region = parts.length > 1 && parts[parts.length - 1].length === 2 ? parts.pop() : "";
  return !NOT_LANGUAGES.has(parts[0]) && !NOT_REGIONS.has(region ?? "");
}

const attr = (node: XmlNode, name: string) =>
  (node.attrs.find(([key]) => key === name)?.[1] ?? "").trim();

/** A strict http(s) URL: the parser forgives a space or a missing scheme, the engines do not. */
function strictUrl(loc: string): URL | null {
  if (!/^https?:\/\//i.test(loc) || /\s/.test(loc)) return null;
  try {
    const url = new URL(loc);
    return url.hostname.includes(".") ? url : null;
  } catch {
    return null;
  }
}

export function checkSitemap(
  source: string,
  options: SitemapCheckOptions = {},
): SitemapCheckResult {
  const found = new Map<SitemapCheckCode, { count: number; pos: number[]; value: string }>();
  const report: Report = (code, pos, value = "") => {
    const hit = found.get(code);
    if (!hit) found.set(code, { count: 1, pos: [pos], value: short(value) });
    else {
      hit.count += 1;
      if (hit.pos.length < 5) hit.pos.push(pos);
    }
  };

  // Offsets of line starts, so a position turns into a line by binary search.
  const starts: number[] = [0];
  for (let at = source.indexOf("\n"); at >= 0; at = source.indexOf("\n", at + 1))
    starts.push(at + 1);
  const lineOf = (pos: number): number => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const bytes = utf8Length(source);
  const entries: SitemapCheckEntry[] = [];
  let kind: SitemapCheckResult["kind"] = "unknown";
  let media = 0;
  const google = options.partner === "bing";

  const finish = (): SitemapCheckResult => {
    const issues: SitemapCheckIssue[] = [];
    for (const [code, hit] of found) {
      const lines = [...new Set(hit.pos.map(lineOf))].sort((a, b) => a - b);
      issues.push({
        level: IS_ERROR.has(code) ? "error" : "warning",
        code,
        count: hit.count,
        lines,
        value: hit.value,
      });
    }
    issues.sort((a, b) => Number(a.level === "warning") - Number(b.level === "warning"));
    return { kind, entries, issues, bytes, media };
  };

  if (!source.trim()) {
    report("empty-file", 0);
    return finish();
  }
  if (bytes > MAX_BYTES) report("too-big", 0);

  const { root, encoding } = parseTree(source, report);
  const declared = options.encoding || encoding;
  if (declared && !/^utf-?8$/i.test(declared)) report("encoding", 0, declared);
  else if (source.includes("�")) report("encoding", source.indexOf("�"), "�");
  if (!root) {
    report("root", 0, source.slice(0, 60));
    return finish();
  }

  const rootName = localName(root);
  if (rootName !== "urlset" && rootName !== "sitemapindex") {
    report("root", root.pos, `<${root.name}>`);
    return finish();
  }
  kind = rootName;
  const rootNs = namespaceOf(root);
  if (rootNs !== SITEMAP_NS) report("namespace", root.pos, rootNs || "—");

  const itemName = kind === "urlset" ? "url" : "sitemap";
  const allowed =
    kind === "urlset" ? ["loc", "lastmod", "changefreq", "priority"] : ["loc", "lastmod"];

  const checkAttrs = (node: XmlNode) => {
    for (const [name] of node.attrs) {
      if (!/^xmlns(?::|$)/.test(name) && !/^xsi:/.test(name))
        report("ignored-attribute", node.pos, `${node.name} ${name}`);
    }
  };
  const foreign = (node: XmlNode): void => {
    if (namespaceOf(node) === null) report("undeclared-prefix", node.pos, `<${node.name}>`);
    else report("ignored-tag", node.pos, `<${node.name}>`);
  };

  interface Extra {
    images: string[];
    alternates: Alternate[];
    media: boolean;
  }

  const readImage = (node: XmlNode, extra: Extra) => {
    let loc = "";
    let hasLoc = false;
    for (const child of node.children) {
      const name = localName(child);
      if (name !== "loc") {
        // caption, title, geo_location and license: Google removed them.
        report("ignored-tag", child.pos, `<${child.name}>`);
        continue;
      }
      hasLoc = true;
      loc = decodeXml(deepText(child)).trim();
    }
    if (!hasLoc) report("missing-loc", node.pos, `<${node.name}>`);
    else if (!loc) report("empty-tag", node.pos, `<${node.name}>`);
    else if (!strictUrl(loc)) report("bad-url", node.pos, loc);
    else extra.images.push(loc);
  };

  const readAlternate = (node: XmlNode, extra: Extra) => {
    // A mobile version (media="…") is a link of another kind.
    if (attr(node, "media")) return;
    const missing = ["rel", "hreflang", "href"].filter((name) => !attr(node, name));
    if (missing.length > 0) {
      report("missing-attribute", node.pos, `<${node.name}> ${missing.join(", ")}`);
      return;
    }
    const lang = attr(node, "hreflang");
    const href = attr(node, "href");
    if (!isHreflang(lang)) report("bad-attribute", node.pos, `hreflang="${lang}"`);
    else if (!strictUrl(href)) report("bad-url", node.pos, href);
    else extra.alternates.push({ lang, href });
  };

  /** A tag of an extension inside one entry; true when it was one Google knows. */
  const extension = (node: XmlNode, extra: Extra): boolean => {
    const [prefix, name] = splitName(node.name);
    const ns = namespaceOf(node);
    const known = Object.keys(EXTENSIONS).find((key) => EXTENSIONS[key] === ns);
    const key = known ?? (prefix in EXTENSIONS ? prefix : "");
    if (!key) return false;
    // Undeclared or misspelled: an error, but what was meant is plain enough to recover.
    if (ns === null) report("undeclared-prefix", node.pos, `<${node.name}>`);
    else if (!known) report("namespace", node.pos, `xmlns:${prefix}="${ns}"`);
    if (key === "image" && name === "image") readImage(node, extra);
    else if (key === "xhtml" && name === "link") readAlternate(node, extra);
    else if (key === "video" || key === "news") extra.media = true;
    else report("ignored-tag", node.pos, `<${node.name}>`);
    return true;
  };

  let folder = "";
  let ownUrl = "";
  if (options.sitemapUrl) {
    const url = strictUrl(options.sitemapUrl);
    ownUrl = url?.href ?? "";
    folder = url ? new URL(".", url).href : "";
  }
  const seen = new Set<string>();
  const hosts = new Set<string>();
  const dates = new Map<string, number>();
  let dated = 0;
  /** Entries with language versions, by address: the links have to go both ways. */
  const versions = new Map<string, { at: number; hrefs: Set<string> }>();

  if (root.text.trim()) report("ignored-text", root.textPos, root.text);
  for (const item of root.children) {
    if (!isOwn(item)) {
      foreign(item);
      continue;
    }
    if (localName(item) !== itemName) {
      report("unknown-tag", item.pos, `<${item.name}>`);
      continue;
    }
    checkAttrs(item);
    if (item.text.trim()) report("ignored-text", item.textPos, item.text);
    const values: Record<string, string> = {};
    const nodes: Record<string, XmlNode> = {};
    const extra: Extra = { images: [], alternates: [], media: false };
    for (const child of item.children) {
      if (!isOwn(child)) {
        if (!google || kind !== "urlset" || !extension(child, extra)) foreign(child);
        continue;
      }
      const name = localName(child);
      if (!allowed.includes(name)) {
        report("unknown-tag", child.pos, `<${child.name}>`);
        continue;
      }
      checkAttrs(child);
      if (nodes[name]) {
        report("duplicate-tag", child.pos, `<${name}>`);
        continue;
      }
      if (child.children.length > 0) report("nested-tag", child.pos, `<${name}>`);
      nodes[name] = child;
      values[name] = decodeXml(deepText(child)).trim();
      if (!values[name]) report("empty-tag", child.pos, `<${name}>`);
    }

    const loc = values.loc ?? "";
    if (!nodes.loc) report("missing-loc", item.pos, `<${itemName}>`);
    if (loc) {
      const at = nodes.loc.pos;
      const url = strictUrl(loc);
      if (!url) report("bad-url", at, loc);
      else {
        hosts.add(url.host);
        const longPath = url.pathname.length + url.search.length > YANDEX_MAX_PATH;
        if (loc.length >= 2048 || (longPath && !google)) report("long-url", at, loc);
        if (extra.alternates.length > 0 && !versions.has(url.href))
          versions.set(url.href, {
            at,
            hrefs: new Set(extra.alternates.map((a) => new URL(a.href).href)),
          });
        if (folder && !url.href.startsWith(folder)) report("location", at, loc);
        if (url.hash) report("fragment", at, loc);
        if (url.protocol === "http:") report("insecure", at, loc);
        if (seen.has(url.href)) report("duplicate-url", at, loc);
        else seen.add(url.href);
        if (
          kind === "sitemapindex" &&
          (url.href === ownUrl || /sitemap[-_]?index[^/]*\.xml(?:\.gz)?$/i.test(url.pathname))
        )
          report("nested-index", at, loc);
      }
      entries.push({
        loc,
        lastmod: values.lastmod ?? "",
        changefreq: values.changefreq ?? "",
        priority: values.priority ?? "",
        line: lineOf(at),
        ...(extra.images.length > 0 && { images: extra.images }),
        ...(extra.alternates.length > 0 && { alternates: extra.alternates }),
      });
    }
    if (extra.media) media += 1;
    if (extra.images.length > MAX_IMAGES_PER_URL)
      report("too-many-images", item.pos, `${loc} (${extra.images.length})`);
    if (values.lastmod) {
      if (!isRealDate(values.lastmod)) report("bad-lastmod", nodes.lastmod.pos, values.lastmod);
      else {
        const day = values.lastmod.slice(0, 10);
        dated += 1;
        dates.set(day, (dates.get(day) ?? 0) + 1);
        if (options.today && isFutureDate(values.lastmod, options.today))
          report("future-lastmod", nodes.lastmod.pos, values.lastmod);
      }
    }
    if (values.changefreq && !FREQS.has(values.changefreq))
      report("bad-changefreq", nodes.changefreq.pos, values.changefreq);
    if (values.priority && !/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(values.priority))
      report("bad-priority", nodes.priority.pos, values.priority);
  }

  // Google drops a pair of language versions unless each lists the other and itself.
  for (const [href, own] of versions) {
    if (!own.hrefs.has(href)) report("hreflang-return", own.at, `${href} → ${href}`);
    for (const other of own.hrefs) {
      if (other === href || !seen.has(other)) continue;
      const back = versions.get(other);
      if (!back?.hrefs.has(href))
        report("hreflang-return", back?.at ?? own.at, `${other} → ${href}`);
    }
  }

  if (entries.length === 0) report("no-urls", root.pos);
  if (entries.length > MAX_URLS)
    report(
      kind === "urlset" ? "too-many-urls" : "too-many-sitemaps",
      root.pos,
      String(entries.length),
    );
  if (hosts.size > 1)
    report(
      "mixed-host",
      root.pos,
      [...hosts].slice(0, 3).join(", ") + (hosts.size > 3 ? `… (${hosts.size})` : ""),
    );
  if (kind === "urlset" && dated >= 5 && dates.size === 1)
    report("same-lastmod", root.pos, [...dates.keys()][0]);
  return finish();
}
