/**
 * The crawler the page offers for download: one Node.js file with no dependencies that walks a
 * live site and writes sitemap.xml next to itself. A browser tab cannot read another site
 * (CORS), and a hosted crawler needs a page cap; a script on the owner's machine needs neither.
 */

import { ASSET_RE } from "./_sitemap-import.js";
import { MAX_IMAGES_PER_URL } from "./_sitemap-xml.js";

export interface CrawlerFileOptions {
  /** Where the crawl starts when the command line names no address. */
  start: string;
  /** Pages to request at most; 0 means no limit. */
  max: number;
  /** Pause between requests, milliseconds. */
  pause: number;
  images?: boolean;
  /** Parts of an address that keep a page out, one per line. */
  exclude?: string;
  /** What the script prints is in Russian. */
  ru?: boolean;
}

/** What the script prints while it runs, as JavaScript expressions. */
const SAY = {
  en: {
    head: `// Sitemap crawler. Needs Node.js 18 or newer, nothing to install.
//   node sitemap-crawler.mjs https://example.com
//   node sitemap-crawler.mjs https://example.com public
// The second word is the folder for the files: sitemap.xml and crawl-report.csv.
// Ctrl+C stops the crawl and writes what was found so far.`,
    stopping: '"Stopping, writing what was found…"',
    cannot: '"Cannot open "',
    requested: '" requested, "',
    waiting: '" waiting"',
    done: 'requested + " pages requested, " + pages.length + " in "',
    many: 'files.length + " sitemaps and an index"',
    shared: '"; no lastmod, nearly every page had the same date"',
    nothing: '"Nothing to list: see crawl-report.csv for the answers of the site."',
  },
  ru: {
    head: `// Обход сайта для sitemap.xml. Нужен Node.js 18 или новее, больше ничего.
//   node sitemap-crawler.mjs https://example.ru
//   node sitemap-crawler.mjs https://example.ru public
// Второе слово — папка для файлов sitemap.xml и crawl-report.csv.
// Ctrl+C останавливает обход и записывает то, что уже найдено.`,
    stopping: '"Останавливаемся, записываем найденное…"',
    cannot: '"Не открывается "',
    requested: '" запрошено, в очереди "',
    waiting: '""',
    done: '"Запрошено страниц: " + requested + ", в карту вошло " + pages.length + ": "',
    many: '"файлов " + files.length + " и индекс"',
    shared: '"; без lastmod: почти у всех страниц одна дата"',
    nothing: '"Карта пустая: ответы сайта записаны в crawl-report.csv."',
  },
} as const;

const whole = (n: number, top: number) => Math.min(top, Math.max(0, Math.round(n) || 0));

/** Text of `sitemap-crawler.mjs`. Node 18 is the first version with fetch built in. */
export function crawlerFile(options: CrawlerFileOptions): string {
  const { start, max, pause, images, exclude, ru } = options;
  const say = SAY[ru ? "ru" : "en"];
  const skip = (exclude ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  return `${say.head}
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const START = process.argv[2] || ${JSON.stringify(start)};
const OUT = process.argv[3] || ".";
const MAX = ${whole(max, 1e7)}; // pages to request at most, 0 = no limit
const PAUSE = ${whole(pause, 60000)}; // milliseconds between requests
const IMAGES = ${images ? "true" : "false"}; // write <image:image> entries
const SKIP = ${JSON.stringify(skip)}; // masks: "/tag/", "?sort=", "*.pdf$"
const PER_FILE = 50000, MAX_BYTES = 52428800;

const ASSET = ${ASSET_RE.toString()};
const PAGE = /html|pdf|msword|officedocument/i;
const NOINDEX = /\\bnoindex\\b|(?:^|,)\\s*none\\s*(?:,|$)/i;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(?:#(\\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, d, x, n) => {
  if (n) return ENTITIES[n.toLowerCase()] ?? all;
  const code = d ? Number(d) : parseInt(x, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const tags = (html, name) => html.match(new RegExp("<" + name + "\\\\s[^>]{0,2000}>", "gi")) ?? [];
const attr = (tag, name) => {
  const m = tag.match(new RegExp("\\\\s" + name + "\\\\s*=\\\\s*(?:\\"([^\\"]*)\\"|'([^']*)'|([^\\\\s>]+))", "i"));
  return decode(m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
};
const resolve = (href, base) => {
  try {
    const u = new URL(href, base);
    u.hash = "";
    return /^https?:$/.test(u.protocol) ? u.href : "";
  } catch { return ""; }
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// robots.txt, as Google reads it: own group or *, the longest rule wins, Allow wins a tie.
const normal = (s) => s.replace(/[^ -~]+/g, encodeURIComponent)
  .replace(/%[0-9a-f]{2}/gi, (c) => c.toUpperCase());
const matches = (path, mask) => {
  const anchored = mask.endsWith("$");
  const parts = (anchored ? mask.slice(0, -1) : mask).split("*");
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  if (parts.length === 1) return !anchored || at === path.length;
  const last = parts.pop();
  for (const part of parts.slice(1)) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return anchored ? path.length - last.length >= at && path.endsWith(last) : path.indexOf(last, at) >= 0;
};
const readRobots = (text) => {
  const groups = [];
  let group = null, naming = false;
  for (const raw of text.split(/\\r\\n|\\r|\\n/)) {
    const line = raw.replace(/(^|\\s)#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase(), value = line.slice(colon + 1).trim();
    if (field === "user-agent") {
      if (!naming) groups.push(group = { agents: [], rules: [] });
      naming = true;
      group.agents.push(value.toLowerCase());
    } else if (field === "allow" || field === "disallow") {
      naming = false;
      if (group && value) group.rules.push([normal(value), field === "allow"]);
    }
  }
  const own = groups.filter((g) => g.agents.includes("googlebot"));
  return (own.length ? own : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
};
const masks = SKIP.map((m) => normal(m.replace(/^https?:\\/\\/[^/]+/i, ""))).map((m) => (/^[/*]/.test(m) ? m : "*" + m));

let stopped = false;
process.on("SIGINT", () => {
  if (stopped) process.exit(1);
  stopped = true;
  console.log(${say.stopping});
});

async function get(url, redirect = "manual") {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      redirect,
      headers: { "user-agent": "sitemap-crawler", accept: "text/html,*/*" },
      signal: AbortSignal.timeout(30000),
    });
    if (attempt > 1 || (res.status !== 429 && res.status !== 503)) return res;
    await res.body?.cancel();
    await wait(Math.min(60, Number(res.headers.get("retry-after")) || 5) * 1000);
  }
}

const first = await get(/^https?:\\/\\//i.test(START) ? START : "https://" + START, "follow")
  .catch((error) => {
    console.error(${say.cannot} + START + ": " + (error.cause?.code ?? error.message));
    process.exit(1);
  });
await first.body?.cancel();
const origin = new URL(first.url).origin;
const robots = await get(origin + "/robots.txt", "follow").catch(() => null);
const rules = robots?.ok ? readRobots(await robots.text()) : [];
const pathOf = (url) => normal(new URL(url).pathname + new URL(url).search);
const allowed = (url) => {
  const path = pathOf(url);
  let best = -1, ok = true;
  for (const [mask, allow] of rules) {
    if (mask.length < best || !matches(path, mask)) continue;
    if (mask.length > best || allow) ok = allow;
    best = mask.length;
  }
  return ok;
};

const queue = [], seen = new Set(), rows = [], pages = [];
const add = (url) => {
  if (!url || seen.has(url) || !url.startsWith(origin + "/")) return;
  if (ASSET.test(new URL(url).pathname)) return;
  seen.add(url);
  if (masks.some((mask) => matches(pathOf(url), mask))) return;
  queue.push(url);
};
add(origin + "/");
add(resolve(first.url));

let requested = 0;
for (let at = 0; at < queue.length && !stopped && (!MAX || requested < MAX); at++) {
  const url = queue[at];
  queue[at] = "";
  if (!allowed(url)) {
    rows.push([url, "blocked by robots.txt", "", "", "", "", ""]);
    continue;
  }
  if (requested++ && PAUSE) await wait(PAUSE);
  try {
    const res = await get(url);
    const type = res.headers.get("content-type") || "";
    const target = res.status >= 300 && res.status < 400 ? res.headers.get("location") : "";
    if (target) add(resolve(target, url));
    const isHtml = res.ok && /html/i.test(type);
    const html = isHtml
      ? (await res.text()).replace(/<!--[\\s\\S]*?-->|<(script|style|template)\\b[\\s\\S]*?<\\/\\1\\s*>/gi, "")
      : "";
    if (!isHtml) await res.body?.cancel();
    const base = resolve(attr(tags(html, "base")[0] ?? "", "href") || url, url) || url;
    const robotsTag = tags(html, "meta")
      .filter((t) => /^(?:robots|googlebot)$/i.test(attr(t, "name")))
      .map((t) => attr(t, "content"))
      .concat(res.headers.get("x-robots-tag") || [])
      .join(",");
    const link = tags(html, "link").find((t) => /^canonical$/i.test(attr(t, "rel")));
    const canonical = link ? resolve(attr(link, "href"), base) : "";
    if (canonical) add(canonical);
    for (const a of tags(html, "a")) {
      const href = attr(a, "href");
      if (href) add(resolve(href, base));
    }
    const modified = res.headers.get("last-modified") || "";
    const title = decode(html.match(/<title[^>]*>([\\s\\S]{0,400}?)<\\/title>/i)?.[1] ?? "")
      .replace(/\\s+/g, " ").trim();
    const images = IMAGES
      ? [...new Set(tags(html, "img").map((t) => attr(t, "src")).filter(Boolean)
          .map((src) => resolve(src, base)).filter(Boolean))].slice(0, ${MAX_IMAGES_PER_URL})
      : [];
    rows.push([url, res.status, type, robotsTag, canonical, modified, title]);
    const own = !canonical || canonical === url;
    if (res.status === 200 && PAGE.test(type) && !NOINDEX.test(robotsTag) && own) {
      const time = new Date(modified);
      pages.push({ url, day: modified && !isNaN(time) ? time.toISOString().slice(0, 10) : "", images });
    }
  } catch (error) {
    rows.push([url, 0, "", "", "", "", String(error?.cause?.code ?? error?.name ?? error)]);
  }
  if (requested % 25 === 0) console.log(requested + ${say.requested} + (queue.length - at - 1) + ${say.waiting});
}

// One date on nearly every page is the date of a build, and Google stops trusting it.
const days = new Map();
for (const p of pages) if (p.day) days.set(p.day, (days.get(p.day) ?? 0) + 1);
const dated = [...days.values()].reduce((a, b) => a + b, 0);
const shared = dated >= 5 && Math.max(...days.values()) >= dated * 0.9;
pages.sort((a, b) => (a.url < b.url ? -1 : 1));

const head = '<?xml version="1.0" encoding="UTF-8"?>\\n';
const ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
const imageNs = pages.some((p) => p.images.length)
  ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : "";
const open = head + '<urlset xmlns="' + ns + '"' + imageNs + ">\\n", close = "</urlset>\\n";
const files = [];
let body = [], bytes = open.length + close.length;
const flush = () => {
  if (body.length) files.push(open + body.join("") + close);
  body = [];
  bytes = open.length + close.length;
};
for (const p of pages) {
  const block = "  <url>\\n    <loc>" + escape(p.url) + "</loc>\\n"
    + (p.day && !shared ? "    <lastmod>" + p.day + "</lastmod>\\n" : "")
    + p.images.map((src) => "    <image:image>\\n      <image:loc>" + escape(src)
      + "</image:loc>\\n    </image:image>\\n").join("")
    + "  </url>\\n";
  if (body.length >= PER_FILE || bytes + block.length > MAX_BYTES) flush();
  body.push(block);
  bytes += block.length;
}
flush();

await mkdir(OUT, { recursive: true });
if (files.length === 1) await writeFile(join(OUT, "sitemap.xml"), files[0]);
if (files.length > 1) {
  for (let i = 0; i < files.length; i++) await writeFile(join(OUT, "sitemap-" + (i + 1) + ".xml"), files[i]);
  await writeFile(join(OUT, "sitemap.xml"), head + '<sitemapindex xmlns="' + ns + '">\\n'
    + files.map((_, i) => "  <sitemap>\\n    <loc>" + escape(origin + "/sitemap-" + (i + 1) + ".xml")
      + "</loc>\\n  </sitemap>\\n").join("") + "</sitemapindex>\\n");
}
const cell = (v) => '"' + String(v).replace(/"/g, '""') + '"';
await writeFile(join(OUT, "crawl-report.csv"),
  [["URL", "Status Code", "Content Type", "Meta Robots", "Canonical", "Last Modified", "Title"], ...rows]
    .map((r) => r.map(cell).join(",")).join("\\n") + "\\n");
console.log(${say.done}
  + (files.length > 1 ? ${say.many} : "sitemap.xml")
  + (shared ? ${say.shared} : ""));
if (!pages.length) {
  console.log(${say.nothing});
  process.exitCode = 1;
}
`;
}
