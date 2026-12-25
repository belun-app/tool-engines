/**
 * Converts HTML to Markdown (CommonMark plus GitHub tables, strikethrough and task lists)
 * with a small built-in parser: headings, paragraphs, emphasis, strikethrough, code, links,
 * images, quotes, lists, tables, rules and line breaks.
 *
 * The parser follows the HTML rules for omitted end tags (<li>One<li>Two, <p>a<p>b, table
 * cells without </td>), so valid HTML that leaves them out keeps its structure. Text is
 * escaped so that it stays text in Markdown, and block content inside a list item, a table
 * cell or a link is kept apart instead of being glued together.
 */
import { markdownToHtml } from "../text/markdown-to-html.js";

export interface HtmlToMarkdownOptions {
  /**
   * "atx" ("## Title", the default) or "setext" (the title underlined with === or ---).
   * Setext exists only for h1 and h2, so h3 to h6 stay ATX in both styles.
   */
  headingStyle?: "atx" | "setext";
  /** Bullet list marker, "-" by default. A list right after another one gets "*" (or "-"). */
  bullet?: "-" | "*" | "+";
  /**
   * "inline" ("[text](url)", the default) or "reference" ("[text][1]" with the URLs listed
   * as "[1]: url" at the end; a URL that repeats keeps its number).
   */
  linkStyle?: "inline" | "reference";
  /**
   * Writes the raw HTML tags the Markdown keeps: "<br>" in table cells, <sup>, <sub> and
   * their end tags. A preview passes markers here and puts the tags back after rendering.
   */
  rawTag?: (tag: string) => string;
}

export interface HtmlToMarkdownResult {
  markdown: string;
  lineCount: number;
  charCount: number;
}

type Node = ElementNode | TextNode;

interface ElementNode {
  type: "element";
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
  /** Cached: whether a block element sits somewhere inside. */
  hasBlock?: boolean;
}

interface TextNode {
  type: "text";
  value: string;
}

/**
 * Elements nested deeper than this are unwrapped: their content goes to the element at
 * this depth. Real pages stay far below it, and it keeps the recursive renderer from
 * running out of stack on input such as 20,000 nested <div>.
 */
const MAX_DEPTH = 256;

const VOID_TAGS = new Set([
  "br",
  "hr",
  "img",
  "input",
  "meta",
  "link",
  "area",
  "base",
  "col",
  "embed",
  "source",
  "track",
  "wbr",
]);

// Tags whose entire content is discarded
const IGNORE_TAGS = new Set([
  "script",
  "style",
  "head",
  "title",
  "noscript",
  "svg",
  "iframe",
  "template",
  "select",
]);

/** What may stand in <head>; any other start tag means the head ended without </head>. */
const HEAD_TAGS = new Set(["title", "meta", "link", "style", "script", "base", "noscript"]);

/**
 * Elements rendered as blocks. Anything else, including tags this list does not know
 * (<noindex>, <button>, <ruby>, <g-emoji>, Word's <st1:City>, any web component), is inline:
 * it stays in the sentence, and only a block inside it starts a new paragraph.
 */
const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "body",
  "caption",
  "center",
  "dd",
  "details",
  "dialog",
  "dir",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "frameset",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "html",
  "legend",
  "li",
  "listing",
  "main",
  "menu",
  "nav",
  "ol",
  "p",
  "plaintext",
  "pre",
  "search",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
  "xmp",
]);

/** Elements that end an open <p> when they start (HTML "close a p element"). */
const CLOSES_P = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "center",
  "details",
  "dialog",
  "dir",
  "div",
  "dl",
  "dd",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "li",
  "main",
  "menu",
  "nav",
  "ol",
  "p",
  "pre",
  "search",
  "section",
  "summary",
  "table",
  "ul",
]);

/** Where the search for an open <p> stops (HTML "button scope"). */
const P_SCOPE = new Set([
  "html",
  "table",
  "td",
  "th",
  "caption",
  "marquee",
  "object",
  "template",
  "applet",
  "button",
]);

/**
 * Special elements other than address, div and p: an implied </li>, </dd> or </dt> is not
 * looked for past one of them, so a new <li> inside a quote inside a list item is nested.
 */
const ITEM_SCOPE = new Set([
  ...P_SCOPE,
  "article",
  "aside",
  "blockquote",
  "body",
  "center",
  "details",
  "dir",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "main",
  "menu",
  "nav",
  "ol",
  "pre",
  "section",
  "summary",
  "tbody",
  "tfoot",
  "thead",
  "tr",
  "ul",
]);

/** Tag sets for the omitted-end-tag rules. */
const SET_P = new Set(["p"]);
const SET_LI = new Set(["li"]);
const SET_DT_DD = new Set(["dt", "dd"]);
const SET_TR = new Set(["tr"]);
const SET_TABLE = new Set(["table"]);
const SET_CELL = new Set(["td", "th"]);
const SET_TR_TABLE = new Set(["tr", "table"]);
const SET_SECTIONS = new Set(["thead", "tbody", "tfoot"]);
const SET_OPTION = new Set(["option"]);
const SET_SELECT = new Set(["select"]);
const SET_A = new Set(["a"]);

const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const LISTS = new Set(["ul", "ol", "menu"]);

/** The 252 named character references of HTML 4 (name:hex code point), plus apos. */
const ENTITY_LIST =
  "AElig:c6 Aacute:c1 Acirc:c2 Agrave:c0 Alpha:391 Aring:c5 Atilde:c3 Auml:c4 Beta:392 " +
  "Ccedil:c7 Chi:3a7 Dagger:2021 Delta:394 ETH:d0 Eacute:c9 Ecirc:ca Egrave:c8 Epsilon:395 " +
  "Eta:397 Euml:cb Gamma:393 Iacute:cd Icirc:ce Igrave:cc Iota:399 Iuml:cf Kappa:39a " +
  "Lambda:39b Mu:39c Ntilde:d1 Nu:39d OElig:152 Oacute:d3 Ocirc:d4 Ograve:d2 Omega:3a9 " +
  "Omicron:39f Oslash:d8 Otilde:d5 Ouml:d6 Phi:3a6 Pi:3a0 Prime:2033 Psi:3a8 Rho:3a1 " +
  "Scaron:160 Sigma:3a3 THORN:de Tau:3a4 Theta:398 Uacute:da Ucirc:db Ugrave:d9 Upsilon:3a5 " +
  "Uuml:dc Xi:39e Yacute:dd Yuml:178 Zeta:396 aacute:e1 acirc:e2 acute:b4 aelig:e6 " +
  "agrave:e0 alefsym:2135 alpha:3b1 amp:26 and:2227 ang:2220 aring:e5 asymp:2248 atilde:e3 " +
  "auml:e4 bdquo:201e beta:3b2 brvbar:a6 bull:2022 cap:2229 ccedil:e7 cedil:b8 cent:a2 " +
  "chi:3c7 circ:2c6 clubs:2663 cong:2245 copy:a9 crarr:21b5 cup:222a curren:a4 dArr:21d3 " +
  "dagger:2020 darr:2193 deg:b0 delta:3b4 diams:2666 divide:f7 eacute:e9 ecirc:ea egrave:e8 " +
  "empty:2205 emsp:2003 ensp:2002 epsilon:3b5 equiv:2261 eta:3b7 eth:f0 euml:eb euro:20ac " +
  "exist:2203 fnof:192 forall:2200 frac12:bd frac14:bc frac34:be frasl:2044 gamma:3b3 " +
  "ge:2265 gt:3e hArr:21d4 harr:2194 hearts:2665 hellip:2026 iacute:ed icirc:ee iexcl:a1 " +
  "igrave:ec image:2111 infin:221e int:222b iota:3b9 iquest:bf isin:2208 iuml:ef kappa:3ba " +
  "lArr:21d0 lambda:3bb lang:2329 laquo:ab larr:2190 lceil:2308 ldquo:201c le:2264 " +
  "lfloor:230a lowast:2217 loz:25ca lrm:200e lsaquo:2039 lsquo:2018 lt:3c macr:af " +
  "mdash:2014 micro:b5 middot:b7 minus:2212 mu:3bc nabla:2207 nbsp:a0 ndash:2013 ne:2260 " +
  "ni:220b not:ac notin:2209 nsub:2284 ntilde:f1 nu:3bd oacute:f3 ocirc:f4 oelig:153 " +
  "ograve:f2 oline:203e omega:3c9 omicron:3bf oplus:2295 or:2228 ordf:aa ordm:ba oslash:f8 " +
  "otilde:f5 otimes:2297 ouml:f6 para:b6 part:2202 permil:2030 perp:22a5 phi:3c6 pi:3c0 " +
  "piv:3d6 plusmn:b1 pound:a3 prime:2032 prod:220f prop:221d psi:3c8 quot:22 rArr:21d2 " +
  "radic:221a rang:232a raquo:bb rarr:2192 rceil:2309 rdquo:201d real:211c reg:ae " +
  "rfloor:230b rho:3c1 rlm:200f rsaquo:203a rsquo:2019 sbquo:201a scaron:161 sdot:22c5 " +
  "sect:a7 shy:ad sigma:3c3 sigmaf:3c2 sim:223c spades:2660 sub:2282 sube:2286 sum:2211 " +
  "sup:2283 sup1:b9 sup2:b2 sup3:b3 supe:2287 szlig:df tau:3c4 there4:2234 theta:3b8 " +
  "thetasym:3d1 thinsp:2009 thorn:fe tilde:2dc times:d7 trade:2122 uArr:21d1 uacute:fa " +
  "uarr:2191 ucirc:fb ugrave:f9 uml:a8 upsih:3d2 upsilon:3c5 uuml:fc weierp:2118 xi:3be " +
  "yacute:fd yen:a5 yuml:ff zeta:3b6 zwj:200d zwnj:200c";

const NAMED_ENTITIES: Record<string, string> = { apos: "'" };
for (const pair of ENTITY_LIST.split(" ")) {
  const colon = pair.indexOf(":");
  NAMED_ENTITIES[pair.slice(0, colon)] = String.fromCodePoint(
    Number.parseInt(pair.slice(colon + 1), 16),
  );
}
/** Capitalised spellings HTML still accepts. */
for (const name of ["AMP", "LT", "GT", "QUOT", "COPY", "REG"]) {
  NAMED_ENTITIES[name] = NAMED_ENTITIES[name.toLowerCase()];
}

/** &#128;-&#159; mean the Windows-1252 characters, as in a browser. */
const CP1252 = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152,
  0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122,
  0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
];

/**
 * Names a browser also decodes without the semicolon ("&copy 2020", "&amp "): the HTML 4
 * names of Latin-1 characters and &amp; &lt; &gt; &quot;. In text the longest such prefix
 * is taken ("&notit" is "¬it"); in an attribute only a whole name not followed by "=", so
 * "?a=1&copy=2" in a URL stays as written.
 */
const LEGACY_ENTITIES = new Set(
  Object.keys(NAMED_ENTITIES).filter(
    (k) => k !== "apos" && (NAMED_ENTITIES[k].codePointAt(0) ?? 0) <= 0xff,
  ),
);

function decodeEntities(s: string, attr = false): string {
  if (!s.includes("&")) return s;
  return s.replace(
    /&(?:#([xX][0-9a-fA-F]+|[0-9]+);?|([a-zA-Z][a-zA-Z0-9]*)(;?))/g,
    (full, num: string | undefined, name: string | undefined, semi: string, at: number) => {
      if (num !== undefined) {
        const hex = num[0] === "x" || num[0] === "X";
        const code = Number.parseInt(hex ? num.slice(1) : num, hex ? 16 : 10);
        if (!Number.isFinite(code) || code > 0x10ffff) return "\uFFFD";
        if (code === 0 || (code >= 0xd800 && code <= 0xdfff)) return "\uFFFD";
        if (code >= 0x80 && code <= 0x9f) return String.fromCodePoint(CP1252[code - 0x80]);
        return String.fromCodePoint(code);
      }
      if (name === undefined) return full;
      if (semi) {
        const v = NAMED_ENTITIES[name];
        if (v !== undefined) return v;
      }
      if (attr) {
        const after = s[at + full.length] ?? "";
        return !semi && LEGACY_ENTITIES.has(name) && after !== "=" ? NAMED_ENTITIES[name] : full;
      }
      for (let len = Math.min(name.length, 6); len >= 2; len--) {
        const prefix = name.slice(0, len);
        if (LEGACY_ENTITIES.has(prefix)) return NAMED_ENTITIES[prefix] + full.slice(1 + len);
      }
      return full;
    },
  );
}

function parseAttrs(s: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  // biome-ignore lint/suspicious/noAssignInExpressions: standard regex exec loop
  while ((m = re.exec(s)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

/** A comment, doctype or tag (markup), or a run of text. */
interface Token {
  value: string;
  markup: boolean;
}

/**
 * Split HTML into comment, tag and text tokens in one pass. Every search starts where the
 * previous one ended, and a failed search for ">" or "-->" is remembered, so input such as
 * thousands of unclosed "<" stays linear. A "<" that cannot start a tag ("a < b", or no
 * closing ">") is text, as in an HTML parser. A ">" inside a quoted attribute value
 * (title="Home > Shop", Tailwind's class="[&>p]:mt-2") does not end the tag.
 */
function tokenize(html: string): Token[] {
  const tokens: Token[] = [];
  const n = html.length;
  let noGtFrom = n + 1; // no ">" at or after this index
  let noCommentEndFrom = n + 1; // no "-->" at or after this index
  const noQuoteFrom: Record<string, number> = { '"': n + 1, "'": n + 1 };
  const find = (what: string, from: number): number => {
    if (from >= (what === ">" ? noGtFrom : noQuoteFrom[what])) return -1;
    const at = html.indexOf(what, from);
    if (at === -1) {
      if (what === ">") noGtFrom = Math.min(noGtFrom, from);
      else noQuoteFrom[what] = Math.min(noQuoteFrom[what], from);
    }
    return at;
  };
  /**
   * The ">" that ends the tag starting at `lt`, given `gt`, the first ">" after it. When a
   * quoted value is not closed, or nothing closes the tag after it, the first ">" is kept.
   */
  const tagEnd = (lt: number, gt: number): number => {
    let end = gt;
    for (let k = lt + 1; k < end; k++) {
      if (html[k] !== "=") continue;
      let v = k + 1;
      while (v < end && /[ \t\n\r\f]/.test(html[v])) v++;
      const q = html[v];
      if (q !== '"' && q !== "'") continue;
      const close = find(q, v + 1);
      if (close === -1) return gt;
      if (close >= end) {
        end = find(">", close + 1);
        if (end === -1) return gt;
      }
      k = close;
    }
    return end;
  };
  let text = "";
  let i = 0;
  const pushText = () => {
    if (text) tokens.push({ value: text, markup: false });
    text = "";
  };
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      text += html.slice(i);
      break;
    }
    text += html.slice(i, lt);
    if (html.startsWith("<!--", lt)) {
      const end = lt + 4 >= noCommentEndFrom ? -1 : html.indexOf("-->", lt + 4);
      if (end === -1) noCommentEndFrom = Math.min(noCommentEndFrom, lt + 4);
      pushText();
      // An unclosed comment runs to the end of the input.
      tokens.push({ value: end === -1 ? html.slice(lt) : html.slice(lt, end + 3), markup: true });
      i = end === -1 ? n : end + 3;
      continue;
    }
    const next = html[lt + 1] ?? "";
    const first = /[a-zA-Z/!?]/.test(next) ? find(">", lt + 1) : -1;
    const gt = first === -1 || next === "!" || next === "?" ? first : tagEnd(lt, first);
    if (gt === -1) {
      text += "<";
      i = lt + 1;
      continue;
    }
    pushText();
    const tag = html.slice(lt, gt + 1);
    tokens.push({ value: tag, markup: true });
    i = gt + 1;
    // Script and style content is raw text up to the matching end tag, even when it
    // holds "<" or ">" ("if (a<b) ...").
    const raw = /^<\s*(script|style)(?=[\s/>])/i.exec(tag);
    if (raw && !tag.endsWith("/>")) {
      const end = new RegExp(`</${raw[1]}`, "gi");
      end.lastIndex = i;
      const m = end.exec(html);
      const stop = m ? m.index : n;
      if (stop > i) tokens.push({ value: html.slice(i, stop), markup: false });
      i = stop;
    }
  }
  pushText();
  return tokens;
}

/** URL schemes a link or image may keep; anything else is dropped. */
const SAFE_SCHEMES = /^(?:https?|mailto|tel):/i;

/**
 * A link or image URL as it should appear in Markdown, or null when it is unsafe.
 * Markdown renderers decode entities in destinations and browsers drop control
 * characters, so the check runs on the decoded value without them: only http, https,
 * mailto, tel, relative URLs and #fragments pass, and an undecoded entity before the
 * path ("jav&colon;...") is refused. The URL is written as it was in the HTML, with
 * whitespace, angle brackets and unbalanced parentheses percent-encoded so it cannot
 * end the Markdown destination early.
 */
function safeUrl(raw: string): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
  const strip = (s: string) => s.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  const url = strip(raw);
  if (!url) return null;
  const decoded = strip(decodeEntities(url, true));
  const head = decoded.split(/[/?#]/, 1)[0];
  if (head.includes(":") && !SAFE_SCHEMES.test(decoded)) return null;
  if (head.includes("&")) return null;
  let depth = 0;
  let balanced = true;
  for (const c of url) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) balanced = false;
  }
  if (depth !== 0) balanced = false;
  return url.replace(/[\s<>()]/g, (c) =>
    (c === "(" || c === ")") && balanced
      ? c
      : `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
}

const isSpace = (c: string | undefined): boolean => c === " " || c === "\n";
const isWordChar = (c: string | undefined): boolean => !!c && /[\p{L}\p{N}]/u.test(c);

/**
 * Escape decoded text so that it reads as text in Markdown:
 * - backslash before punctuation, brackets and backticks, always;
 * - "*" and "~" unless spaces stand on both sides ("2 * 3" cannot become emphasis);
 * - "_" unless letters or digits stand on both sides (snake_case stays readable);
 * - "<" that could open an HTML tag or comment, and "&" that would read as an entity.
 * Line-start syntax (#, >, -, +, "1.") is escaped later, per line (escapeLineStarts).
 */
function escapeText(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    switch (c) {
      case "\\":
        out += /[!-/:-@[-`{-~]/.test(s[i + 1] ?? "") ? "\\\\" : "\\";
        break;
      case "[":
      case "]":
      case "`":
        out += `\\${c}`;
        break;
      case "*":
      case "~":
        out += isSpace(s[i - 1]) && isSpace(s[i + 1]) ? c : `\\${c}`;
        break;
      case "_":
        out += isWordChar(s[i - 1]) && isWordChar(s[i + 1]) ? c : "\\_";
        break;
      case "<":
        out += /[a-zA-Z/!?]/.test(s[i + 1] ?? "") ? "\\<" : "<";
        break;
      case "&":
        out += /^&#?[a-zA-Z0-9]+;/.test(s.slice(i, i + 40)) ? "\\&" : "&";
        break;
      default:
        out += c;
    }
  }
  return out;
}

/**
 * Text at the start of a line that Markdown would read as a heading, a quote, a list item
 * or a setext underline gets a backslash. Generated markup never starts a line with these
 * characters followed by a space (an emphasis marker always hugs its text), so the pass
 * only ever touches text. A "*" in text is left bare when spaces stand on both sides of it
 * ("2 * 3"), so a line can start with one after indented source or a <br>.
 */
function escapeLineStarts(md: string): string {
  return md
    .split("\n")
    .map((line) =>
      line
        .replace(/^(#{1,6})(?=[ \t]|$)/, "\\$1")
        .replace(/^>/, "\\>")
        .replace(/^([-+*])(?=[ \t]|$)/, "\\$1")
        .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/, "$1\\$2")
        .replace(/^([-=])(?=\1*[ \t]*$)/, "\\$1"),
    )
    .join("\n");
}

/** Backtick fence longer than any run of backticks in the text (at least `min`). */
function fence(text: string, min: number): string {
  let longest = 0;
  for (const m of text.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  return "`".repeat(Math.max(min, longest + 1));
}

/** An inline code span that the code itself cannot close early. */
function codeSpan(code: string): string {
  const inner = code.replace(/\r?\n/g, " ").trim();
  if (!inner) return "";
  const f = fence(inner, 1);
  const pad = inner.startsWith("`") || inner.endsWith("`") ? " " : "";
  return `${f}${pad}${inner}${pad}${f}`;
}

/** An open element on the parse stack; `node` receives its children. */
interface Open {
  tag: string;
  node: ElementNode;
}

function parseHtml(html: string): Node[] {
  const tokens = tokenize(html);
  const root: ElementNode = { type: "element", tag: "#root", attrs: {}, children: [] };
  const stack: Open[] = [{ tag: "#root", node: root }];
  /**
   * How many elements of each name are open. A search for an element that is not open at
   * all is skipped, so a start tag costs no walk down the whole stack: without this,
   * 20,000 nested <div> took seconds, each one looking for an open <p>.
   */
  const openCount = new Map<string, number>();
  const isOpen = (tag: string): boolean => (openCount.get(tag) ?? 0) > 0;
  const push = (o: Open): void => {
    stack.push(o);
    openCount.set(o.tag, (openCount.get(o.tag) ?? 0) + 1);
  };
  const closeFrom = (i: number): void => {
    if (i <= 0) return;
    for (let k = stack.length - 1; k >= i; k--) {
      const t = stack[k].tag;
      openCount.set(t, (openCount.get(t) ?? 1) - 1);
    }
    stack.length = i;
  };
  let skip: string | null = null;
  let skipDepth = 0;

  /**
   * Index of the nearest open element named in `targets`, unless a `stop` comes first.
   * The walk is bounded: past MAX_DEPTH elements the input is already unwrapped, and an
   * unbounded walk would make pathological input quadratic.
   */
  const openIndex = (targets: Set<string>, stop: Set<string>): number => {
    let any = false;
    for (const t of targets) any ||= isOpen(t);
    if (!any) return -1;
    const last = Math.max(1, stack.length - 2 * MAX_DEPTH);
    for (let i = stack.length - 1; i >= last; i--) {
      const t = stack[i].tag;
      if (targets.has(t)) return i;
      if (stop.has(t)) return -1;
    }
    return -1;
  };

  for (const { value: tok, markup } of tokens) {
    if (skip) {
      const m = markup && /^<(\/?)\s*([a-zA-Z][^\s/>]*)/.exec(tok);
      const name = m ? m[2].toLowerCase() : "";
      if (m && name === skip) {
        if (m[1]) {
          if (--skipDepth === 0) skip = null;
        } else if (!tok.endsWith("/>")) skipDepth++;
        continue;
      }
      // A head without </head> ends at the first tag that cannot stand in it.
      if (!(skip === "head" && m && !m[1] && !HEAD_TAGS.has(name))) continue;
      skip = null;
    }

    const top = stack[stack.length - 1];

    if (!markup) {
      top.node.children.push({ type: "text", value: tok });
      continue;
    }

    if (tok.startsWith("<!") || tok.startsWith("<?")) continue; // comments, doctype

    if (tok.startsWith("</")) {
      const m = tok.match(/^<\/\s*([a-zA-Z][^\s/>]*)/);
      if (!m) continue;
      const name = m[1].toLowerCase();
      if (!isOpen(name)) continue; // a stray end tag
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === name) {
          closeFrom(i);
          break;
        }
      }
      continue;
    }

    const m = tok.match(/^<\s*([a-zA-Z][^\s/>]*)([\s\S]*?)(\/?)>$/);
    if (!m) continue;
    const name = m[1].toLowerCase();
    const selfClose = m[3] === "/" || VOID_TAGS.has(name);
    if (IGNORE_TAGS.has(name)) {
      if (!selfClose) {
        skip = name;
        skipDepth = 1;
      }
      continue;
    }

    // End tags HTML lets an author leave out.
    if (CLOSES_P.has(name)) {
      // A block inside <p><a>…</a></p> (a card link) stays in the link: a browser would
      // split the link in two, which leaves an empty link behind in Markdown.
      const p = openIndex(SET_P, P_SCOPE);
      if (p > 0 && !(isOpen("a") && stack.slice(p + 1).some((o) => o.tag === "a"))) closeFrom(p);
    }
    if (name === "li") closeFrom(openIndex(SET_LI, ITEM_SCOPE));
    else if (name === "dt" || name === "dd") closeFrom(openIndex(SET_DT_DD, ITEM_SCOPE));
    else if (HEADINGS.has(name) && HEADINGS.has(stack[stack.length - 1].tag)) {
      closeFrom(stack.length - 1);
    } else if (name === "tr") closeFrom(openIndex(SET_TR, SET_TABLE));
    else if (name === "td" || name === "th") {
      closeFrom(openIndex(SET_CELL, SET_TR_TABLE));
    } else if (name === "thead" || name === "tbody" || name === "tfoot") {
      closeFrom(openIndex(SET_SECTIONS, SET_TABLE));
    } else if (name === "option") closeFrom(openIndex(SET_OPTION, SET_SELECT));
    else if (name === "a") closeFrom(openIndex(SET_A, ITEM_SCOPE));

    const parent = stack[stack.length - 1];
    if (stack.length > MAX_DEPTH) {
      // Too deep: keep the content, drop the element.
      if (!selfClose) push({ tag: name, node: parent.node });
      continue;
    }
    const el: ElementNode = { type: "element", tag: name, attrs: parseAttrs(m[2]), children: [] };
    parent.node.children.push(el);
    if (!selfClose) push({ tag: name, node: el });
  }

  return root.children;
}

function rawText(node: ElementNode): string {
  let out = "";
  for (const c of node.children) {
    if (c.type === "text") out += decodeEntities(c.value);
    else out += c.tag === "br" ? "\n" : rawText(c);
  }
  return out;
}

function isBlock(n: Node): boolean {
  return n.type === "element" && BLOCK_TAGS.has(n.tag);
}

function hasBlock(el: ElementNode): boolean {
  if (el.hasBlock === undefined) {
    el.hasBlock = el.children.some((c) => c.type === "element" && (isBlock(c) || hasBlock(c)));
  }
  return el.hasBlock;
}

/** Where inline content is written. */
interface Ctx {
  /** Inside a GitHub table cell: one line, <br> for breaks. */
  cell: boolean;
  /** Inside a heading: one line, a space for breaks. */
  oneLine: boolean;
  /** Emphasis already open around this content, so a nested <b><b> adds no markers. */
  open: string;
  /** The options with their defaults filled in. */
  opts: Settings;
  /** Reference-style links: definition number by "url title", and the definitions. */
  refs: { ids: Map<string, number>; defs: string[] };
}

interface Settings {
  headingStyle: "atx" | "setext";
  bullet: "-" | "*" | "+";
  linkStyle: "inline" | "reference";
  rawTag: (tag: string) => string;
}

const EMPHASIS: Record<string, string> = {
  strong: "**",
  b: "**",
  em: "*",
  i: "*",
  del: "~~",
  s: "~~",
  strike: "~~",
};

const ASCII_WS = /^[ \t\n\r\f]+|[ \t\n\r\f]+$/g;
const trimWs = (s: string): string => s.replace(ASCII_WS, "");

/** The emphasis marker an element writes around its content, or "". */
function emphasisOf(el: ElementNode): string {
  const marker = EMPHASIS[el.tag];
  if (marker) return marker === "**" && styleEmphasis(el).bold === false ? "" : marker;
  if (el.tag !== "span" && el.tag !== "font") return "";
  const { bold, italic } = styleEmphasis(el);
  return bold ? "**" : italic ? "*" : "";
}

/**
 * Inline content as one string. The pieces are collected in an array and the last one is
 * kept at hand, so a block with tens of thousands of inline nodes stays linear.
 */
function inline(nodes: Node[], ctx: Ctx): string {
  const parts: string[] = [];
  let lastMarker = "";
  for (const n of nodes) {
    const marker = n.type === "element" ? emphasisOf(n) : "";
    const wraps = marker !== "" && !ctx.open.includes(`|${marker}|`);
    let piece =
      n.type === "text"
        ? escapeText(decodeEntities(n.value).replace(/[ \t\n\r\f]+/g, " "))
        : inlineEl(n, ctx);
    const prev = parts.length ? parts[parts.length - 1] : "";
    // A space moved out of an emphasis element can meet a text node's own space; keep one.
    if (prev.endsWith(" ") && piece.startsWith(" ")) piece = piece.slice(1);
    if (wraps && marker === lastMarker && prev.endsWith(marker) && piece.startsWith(marker)) {
      // <b>a</b><b>b</b> is **ab**, not **a****b**; the same for two bold-styled spans.
      parts[parts.length - 1] = prev.slice(0, -marker.length);
      parts.push(piece.slice(marker.length));
    } else if (piece) {
      parts.push(piece);
    }
    lastMarker = wraps && piece.endsWith(marker) ? marker : "";
  }
  return parts.join("");
}

/**
 * Emphasis markers must hug the text ("**bold**"), but whitespace at the edges of the
 * element still separates words: "<b>bold </b>text" is "**bold** text", not "**bold**text".
 */
function wrapInline(nodes: Node[], marker: string, ctx: Ctx): string {
  if (ctx.open.includes(`|${marker}|`)) return inline(nodes, ctx);
  const raw = inline(nodes, { ...ctx, open: `${ctx.open}|${marker}|` });
  const inner = trimWs(raw);
  if (!inner) return /[ \n]/.test(raw) ? " " : "";
  const lead = /^[ \n]/.test(raw) ? " " : "";
  const trail = /[ \n]$/.test(raw) ? " " : "";
  return `${lead}${marker}${inner}${marker}${trail}`;
}

/**
 * Bold and italic set by an inline style, as Google Docs and many editors copy them:
 * <span style="font-weight:700">. `bold` is null when the style does not set the weight.
 */
function styleEmphasis(el: ElementNode): { bold: boolean | null; italic: boolean } {
  const style = (el.attrs.style || "").toLowerCase();
  const weight = /font-weight\s*:\s*([a-z0-9]+)/.exec(style)?.[1];
  return {
    bold: weight === undefined ? null : /^(bold|bolder|[6-9]00)$/.test(weight),
    italic: /font-style\s*:\s*(italic|oblique)/.test(style),
  };
}

/** The title attribute as a Markdown link title (` "Home > Shop"`), or "". */
function linkTitle(el: ElementNode): string {
  const title = trimWs(decodeEntities(el.attrs.title || "", true).replace(/\s+/g, " "));
  return title ? ` "${title.replace(/[\\"]/g, "\\$&")}"` : "";
}

function inlineEl(el: ElementNode, ctx: Ctx): string {
  const marker = EMPHASIS[el.tag];
  // Google Docs wraps a whole copied text in <b style="font-weight:normal">.
  if (marker === "**" && styleEmphasis(el).bold === false) return inline(el.children, ctx);
  if (marker) return wrapInline(el.children, marker, ctx);
  if (el.tag === "span" || el.tag === "font") {
    const { bold, italic } = styleEmphasis(el);
    if (bold || italic) {
      const nodes: Node[] =
        bold && italic
          ? [{ type: "element", tag: "em", attrs: {}, children: el.children }]
          : el.children;
      return wrapInline(nodes, bold ? "**" : "*", ctx);
    }
  }
  switch (el.tag) {
    case "br":
      return ctx.cell ? ctx.opts.rawTag("<br>") : ctx.oneLine ? " " : "  \n";
    case "wbr":
      return "";
    case "img": {
      const alt = escapeText(decodeEntities(el.attrs.alt || "", true).replace(/\s+/g, " "));
      const src = safeUrl(el.attrs.src || "");
      return src ? `![${alt}](${src}${linkTitle(el)})` : "";
    }
    case "input":
      // GitHub task list item: <li><input type="checkbox" checked> done</li>.
      if ((el.attrs.type || "").toLowerCase() !== "checkbox") return "";
      return "checked" in el.attrs ? "[x] " : "[ ] ";
    case "code":
      return codeSpan(rawText(el));
    case "sup":
    case "sub": {
      // Markdown has no superscript; GitHub and most renderers keep these two tags.
      const inner = trimWs(inline(el.children, ctx));
      const tag = ctx.opts.rawTag;
      return inner ? `${tag(`<${el.tag}>`)}${inner}${tag(`</${el.tag}>`)}` : "";
    }
    case "a": {
      const href = safeUrl(el.attrs.href || "");
      const label = trimWs(inline(el.children, ctx));
      if (!href) return label;
      const text = label || escapeText(decodeEntities(href, true));
      if (ctx.opts.linkStyle === "inline") return `[${text}](${href}${linkTitle(el)})`;
      const target = `${href}${linkTitle(el)}`;
      let id = ctx.refs.ids.get(target);
      if (id === undefined) {
        id = ctx.refs.defs.length + 1;
        ctx.refs.ids.set(target, id);
        ctx.refs.defs.push(`[${id}]: ${target}`);
      }
      return `[${text}][${id}]`;
    }
    default:
      // A block inside inline content (a heading inside a link): keep the words apart.
      if (isBlock(el)) return ` ${inline(el.children, ctx)} `;
      return inline(el.children, ctx);
  }
}

/** A rendered block; `list` is set for lists, so the next list can pick another marker. */
interface Block {
  md: string;
  list?: string;
  /** A list that may follow a paragraph line directly (CommonMark: bullets, or "1."). */
  interrupts?: boolean;
}

/** An inline run as a Markdown paragraph, or "" when it holds no text. */
function paragraph(nodes: Node[], ctx: Ctx): string {
  const text = trimWs(inline(nodes, ctx));
  if (!text) return "";
  const lines = text.split("\n").map((l) => l.replace(/^[ \t]+/, ""));
  const kept: string[] = [];
  for (const line of lines) {
    // Two <br> in a row make a paragraph break; more than two are still one.
    if (!line.trim()) {
      if (kept.length && kept[kept.length - 1] !== "") {
        kept[kept.length - 1] = kept[kept.length - 1].trimEnd();
        kept.push("");
      }
      continue;
    }
    kept.push(line);
  }
  return escapeLineStarts(kept.join("\n").trimEnd());
}

function renderBlocks(nodes: Node[], ctx: Ctx, out: Block[]): void {
  let buf: Node[] = [];
  const flush = (): void => {
    if (buf.length === 0) return;
    const md = paragraph(buf, ctx);
    buf = [];
    if (md) out.push({ md });
  };

  for (const n of nodes) {
    if (n.type === "text" || (!isBlock(n) && (n.tag === "a" || !hasBlock(n)))) {
      buf.push(n);
      continue;
    }
    flush();
    // An inline wrapper around blocks (<span><p>a</p><p>b</p></span>) is unwrapped.
    if (!isBlock(n)) renderBlocks(n.children, ctx, out);
    else renderBlockEl(n, ctx, out);
  }
  flush();
}

function joinBlocks(blocks: Block[]): string {
  return blocks.map((b) => b.md).join("\n\n");
}

function codeLanguage(pre: ElementNode, code: ElementNode | null): string {
  for (const el of [code, pre]) {
    if (!el) continue;
    const m = (el.attrs.class || "").match(/(?:^|\s)(?:language|lang)-([\w#+.-]+)/i);
    if (m) return m[1];
    const named = el.attrs["data-language"] || el.attrs["data-lang"] || el.attrs.lang || "";
    if (/^[\w#+.-]+$/.test(named)) return named;
  }
  return "";
}

function renderPre(el: ElementNode, ctx: Ctx): string {
  let codeEl: ElementNode | null = null;
  for (const c of el.children) {
    if (c.type === "element" && c.tag === "code") {
      codeEl = c;
      break;
    }
  }
  const text = rawText(codeEl ?? el)
    .replace(/^\r?\n/, "")
    .replace(/\s+$/, "");
  if (ctx.cell) {
    // A table cell holds one line: each code line becomes a code span.
    return text.split(/\r?\n/).map(codeSpan).filter(Boolean).join(ctx.opts.rawTag("<br>"));
  }
  // The fence is longer than any backtick run in the code, so the code cannot end it.
  const f = fence(text, 3);
  return `${f}${codeLanguage(el, codeEl)}\n${text}\n${f}`;
}

/** A list item: the first block after the marker, the rest indented to the marker's width. */
function formatItem(marker: string, blocks: Block[]): string {
  if (blocks.length === 0) return marker.trimEnd();
  let body = blocks[0].md;
  for (let i = 1; i < blocks.length; i++) {
    // A nested list may follow the item's text directly (a tight list); anything else
    // needs a blank line, or it would run into the paragraph above.
    body += (blocks[i].interrupts ? "\n" : "\n\n") + blocks[i].md;
  }
  const pad = " ".repeat(marker.length);
  return body
    .split("\n")
    .map((line, i) => (i === 0 ? marker + line : line ? pad + line : ""))
    .join("\n");
}

function intAttr(v: string | undefined): number | null {
  if (v === undefined || !/^\s*\d{1,9}\s*$/.test(v)) return null;
  return Number.parseInt(v, 10);
}

function renderList(el: ElementNode, ctx: Ctx, prev: Block | undefined): Block {
  const ordered = el.tag === "ol";
  // Two lists in a row with the same marker would merge into one, so the second one
  // switches: - and *, or 1. and 1).
  const bullet = ctx.opts.bullet;
  const marks = ordered ? [".", ")"] : [bullet, bullet === "-" ? "*" : "-"];
  const mark = prev?.list === marks[0] ? marks[1] : marks[0];
  const start = ordered ? (intAttr(el.attrs.start) ?? 1) : 1;
  const items: { marker: string; blocks: Block[] }[] = [];
  let num = start;
  for (const c of el.children) {
    if (c.type !== "element") continue;
    if (c.tag === "li") {
      if (ordered) num = intAttr(c.attrs.value) ?? num;
      const marker = ordered ? `${num}${mark} ` : `${mark} `;
      num++;
      const blocks: Block[] = [];
      renderBlocks(c.children, ctx, blocks);
      items.push({ marker, blocks });
    } else if (LISTS.has(c.tag)) {
      // <ul><li>a</li><ul>…</ul></ul>: a list straight inside a list belongs to the item
      // before it.
      if (items.length === 0)
        items.push({ marker: ordered ? `${num++}${mark} ` : `${mark} `, blocks: [] });
      const blocks = items[items.length - 1].blocks;
      renderBlockEl(c, ctx, blocks);
    }
  }
  const md = items.map((it) => formatItem(it.marker, it.blocks)).join("\n");
  return { md, list: mark, interrupts: !ordered || start === 1 };
}

function cellText(cell: ElementNode, ctx: Ctx): string {
  const blocks: Block[] = [];
  renderBlocks(cell.children, { ...ctx, cell: true }, blocks);
  const br = ctx.opts.rawTag("<br>");
  return blocks
    .map((b) =>
      b.md
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .join(br),
    )
    .filter(Boolean)
    .join(br)
    .replace(/\|/g, "\\|");
}

function renderTable(el: ElementNode, ctx: Ctx, out: Block[]): void {
  const rows: string[][] = [];
  let caption = "";
  const collect = (node: ElementNode): void => {
    for (const c of node.children) {
      if (c.type !== "element") continue;
      if (c.tag === "tr") {
        const cells: string[] = [];
        for (const cell of c.children) {
          if (cell.type !== "element" || (cell.tag !== "td" && cell.tag !== "th")) continue;
          cells.push(cellText(cell, ctx));
          // A merged cell keeps the columns after it in place.
          const span = Math.min(intAttr(cell.attrs.colspan) ?? 1, 50);
          for (let k = 1; k < span; k++) cells.push("");
        }
        if (cells.length) rows.push(cells);
      } else if (c.tag === "thead" || c.tag === "tbody" || c.tag === "tfoot") {
        collect(c);
      } else if (c.tag === "caption" && node === el) {
        caption = paragraph(c.children, ctx);
      }
    }
  };
  collect(el);
  if (caption) out.push({ md: caption });
  if (rows.length === 0) return;
  if (ctx.cell) {
    // A table inside a table cell: GitHub tables cannot nest, so its rows become lines.
    for (const r of rows) {
      const line = r.filter(Boolean).join(" ");
      if (line) out.push({ md: line });
    }
    return;
  }
  // A loop, not Math.max(...rows): spreading 130,000 rows overflows the call stack.
  let cols = 0;
  for (const r of rows) cols = Math.max(cols, r.length);
  const fmt = (r: string[]): string => {
    const cells = r.slice();
    while (cells.length < cols) cells.push("");
    return `| ${cells.join(" | ")} |`;
  };
  const sep = fmt(new Array(cols).fill("---"));
  out.push({ md: [fmt(rows[0]), sep, ...rows.slice(1).map(fmt)].join("\n") });
}

function renderBlockEl(el: ElementNode, ctx: Ctx, out: Block[]): void {
  switch (el.tag) {
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      const text = trimWs(inline(el.children, { ...ctx, oneLine: true }));
      if (!text) return;
      if (ctx.cell) {
        out.push({ md: escapeLineStarts(text) });
        return;
      }
      const level = Number(el.tag[1]);
      if (ctx.opts.headingStyle === "setext" && level <= 2) {
        // The title line must not read as other syntax ("# x", "- x") above its underline.
        const title = escapeLineStarts(text);
        const width = Math.max(3, [...title].length);
        out.push({ md: `${title}\n${(level === 1 ? "=" : "-").repeat(width)}` });
        return;
      }
      // A trailing " #" would be read as the heading's closing sequence and dropped.
      const safe = text.replace(/(^|\s)(#+)$/, "$1\\$2");
      out.push({ md: `${"#".repeat(level)} ${safe}` });
      return;
    }
    case "hr":
      if (!ctx.cell) out.push({ md: "---" });
      return;
    case "pre": {
      const md = renderPre(el, ctx);
      if (md) out.push({ md });
      return;
    }
    case "blockquote": {
      if (ctx.cell) {
        renderBlocks(el.children, ctx, out);
        return;
      }
      const inner: Block[] = [];
      renderBlocks(el.children, ctx, inner);
      if (inner.length === 0) return;
      const md = joinBlocks(inner)
        .split("\n")
        .map((l) => (l ? `> ${l}` : ">"))
        .join("\n");
      out.push({ md });
      return;
    }
    case "ul":
    case "ol":
    case "menu": {
      const list = renderList(el, ctx, out[out.length - 1]);
      if (list.md) out.push(list);
      return;
    }
    case "table":
      renderTable(el, ctx, out);
      return;
    default:
      // p, div, section, dl and any other container: their content, block by block.
      renderBlocks(el.children, ctx, out);
  }
}

export function htmlToMarkdown(
  html: string,
  options: HtmlToMarkdownOptions = {},
): HtmlToMarkdownResult {
  if (!html.trim()) {
    return { markdown: "", lineCount: 0, charCount: 0 };
  }

  const opts: Settings = {
    headingStyle: options.headingStyle === "setext" ? "setext" : "atx",
    bullet: options.bullet === "*" || options.bullet === "+" ? options.bullet : "-",
    linkStyle: options.linkStyle === "reference" ? "reference" : "inline",
    rawTag: options.rawTag ?? ((tag) => tag),
  };
  const ctx: Ctx = {
    cell: false,
    oneLine: false,
    open: "",
    opts,
    refs: { ids: new Map(), defs: [] },
  };
  const blocks: Block[] = [];
  renderBlocks(parseHtml(html), ctx, blocks);
  if (ctx.refs.defs.length) blocks.push({ md: ctx.refs.defs.join("\n") });
  const markdown = joinBlocks(blocks).replace(/^\n+|\n+$/g, "");

  const lineCount = markdown ? markdown.split("\n").length : 0;
  const charCount = markdown.length;

  return { markdown, lineCount, charCount };
}

/**
 * The HTML a browser puts on the clipboard for copied page text, without the page shell:
 * Chrome on Windows wraps the selection in <html><body><!--StartFragment-->…
 * <!--EndFragment--></body></html>.
 */
export function clipboardFragment(html: string): string {
  const start = html.indexOf("<!--StartFragment-->");
  const end = html.lastIndexOf("<!--EndFragment-->");
  if (start !== -1 && end > start) return html.slice(start + 20, end).trim();
  const body = /<body[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(html);
  return (body ? body[1] : html).trim();
}

/**
 * Whether pasted plain text is already HTML source (copied from a code editor or "View
 * source"). Such a paste is kept as typed; formatted text from a page is pasted as HTML.
 * Source starts with a tag, or holds an end tag or a tag with an attribute; page text that
 * only mentions a tag ("use the <b> tag", "List<String>") is not source.
 */
export function isHtmlSource(text: string): boolean {
  const t = text.trimStart();
  if (/^<(?:[a-zA-Z][^\s/>]*[\s/>]|!|\?)/.test(t)) return true;
  return /<\/[a-zA-Z][^\s/>]*\s*>/.test(t) || /<[a-zA-Z][\w:-]*\s+[\w:-]+\s*=\s*["']/.test(t);
}

/** "page.html" → "page.md"; any other name gets ".md" added. */
export function markdownFileName(name: string): string {
  const base = name.replace(/\.(html?|xhtml|txt)$/i, "").trim();
  return `${base || "converted"}.md`;
}

/**
 * The raw tags the converter writes into Markdown. The preview renderer shows raw HTML as
 * text, so for the preview the converter writes a marker instead (a private-use character
 * between two brackets that count as punctuation, so emphasis next to it parses the same)
 * and the tag goes back in after rendering. Only these five fixed strings are inserted.
 */
const RAW_TAGS = ["<br>", "<sup>", "</sup>", "<sub>", "</sub>"];
const rawMarker = (tag: string): string => `⟦\uE000${RAW_TAGS.indexOf(tag)}⟧`;
const RAW_MARKER = /⟦\uE000(\d)⟧/g;

/** The Markdown as GitHub would show it: the HTML of the site's CommonMark/GFM renderer. */
export function previewHtml(html: string, options: HtmlToMarkdownOptions): string {
  // Input that already holds the marker character cannot be told apart; show tags as text.
  const marked = !html.includes("\uE000") && !/&#(?:x0*e000|0*57344);/i.test(html);
  const md = htmlToMarkdown(html, marked ? { ...options, rawTag: rawMarker } : options).markdown;
  const out = markdownToHtml(md).html;
  return marked ? out.replace(RAW_MARKER, (_, i: string) => RAW_TAGS[Number(i)] ?? "") : out;
}
