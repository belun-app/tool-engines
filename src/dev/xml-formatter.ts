/**
 * XML formatter: a well-formedness checker for XML 1.0 (with the namespace prefix check as a
 * warning), a pretty-printer and a minifier built on the same parse, and the byte-level helpers
 * that open and save files in the encoding their `<?xml … encoding="…"?>` declaration names.
 *
 * Whitespace rule (the same as `xmllint --format`): whitespace-only text between tags is layout
 * and is replaced; an element that holds any other text, a CDATA section, or has
 * `xml:space="preserve"` keeps its content exactly as written. So `minify(format(x))` equals
 * `minify(x)` and no text node changes.
 */

export type XmlErrorCode =
  | "empty"
  | "no-root"
  | "text-before-root"
  | "looks-like-json"
  | "text-after-root"
  | "second-root"
  | "bare-lt"
  | "bad-name"
  | "unterminated-tag"
  | "bad-char-in-tag"
  | "attr-no-space"
  | "attr-no-value"
  | "attr-unquoted"
  | "attr-unterminated"
  | "attr-lt"
  | "attr-duplicate"
  | "close-junk"
  | "unexpected-close"
  | "mismatched-tag"
  | "unclosed"
  | "bare-amp"
  | "undefined-entity"
  | "bad-char-ref"
  | "illegal-char"
  | "cdata-end-in-text"
  | "cdata-outside-root"
  | "unterminated-cdata"
  | "unterminated-comment"
  | "comment-dashes"
  | "unterminated-pi"
  | "bad-pi-target"
  | "decl-not-first"
  | "bad-declaration"
  | "doctype-misplaced"
  | "unterminated-doctype"
  | "bad-doctype"
  | "unknown-markup"
  | "ns-undeclared"
  | "output-too-large";

export interface XmlIssue {
  code: XmlErrorCode;
  /** 1-based line and column (in characters) of the problem. */
  line: number;
  column: number;
  /** UTF-16 offset in the input as given (before line-break normalisation). */
  offset: number;
  /** Values for the message template: `name`, `expected`, `char`, `attr`, `openLine`… */
  args: Record<string, string>;
}

export interface XmlFormatResult {
  /** The output text; null when the input is not well-formed; "" for blank input. */
  formatted: string | null;
  /** The first well-formedness error, or null. */
  error: XmlIssue | null;
  /** Namespace problems that do not stop formatting (undeclared prefixes). */
  warnings: XmlIssue[];
  isValid: boolean;
  /** Name of the root element and the number of elements, when well-formed. */
  root: string | null;
  elements: number;
}

/** English message templates; `{x}` is replaced with `args.x`. */
export const XML_ERROR_TEMPLATES: Record<XmlErrorCode, string> = {
  empty: "The input is empty.",
  "no-root": "There is no root element: an XML document needs one element that holds the rest.",
  "text-before-root":
    "Text before the first tag: an XML document starts with <?xml …?> or its root element.",
  "looks-like-json": "This looks like JSON, not XML: an XML document starts with a tag.",
  "text-after-root": "Text after the root element </{name}> has closed.",
  "second-root":
    "Second root element <{name}>: XML allows one root. Wrap the elements in one parent.",
  "bare-lt": "A bare < in text: write &lt; instead.",
  "bad-name": "{name} is not a valid name: names start with a letter, _ or :, not a digit or sign.",
  "unterminated-tag": "The tag <{name} is not closed with >.",
  "bad-char-in-tag": "Unexpected {char} inside the tag <{name}>.",
  "attr-no-space": "A space is missing before the attribute {attr}.",
  "attr-no-value": 'The attribute {attr} has no value: write {attr}="…".',
  "attr-unquoted": 'The value of {attr} must be in quotes: {attr}="{value}".',
  "attr-unterminated": "The value of {attr} has no closing {char}.",
  "attr-lt": "A < inside the value of {attr}: write &lt; instead.",
  "attr-duplicate": "The attribute {attr} appears twice in <{name}>.",
  "close-junk": "The closing tag </{name}> cannot have attributes or other text.",
  "unexpected-close": "The closing tag </{name}> has no opening tag.",
  "mismatched-tag":
    "</{name}> does not close <{expected}>, opened on line {openLine}. Close </{expected}> first.",
  unclosed: "<{name}>, opened here, is never closed: add </{name}>.",
  "bare-amp": "A bare & : write &amp; (or a reference such as &lt; or &#160;).",
  "undefined-entity":
    "&{name}; is not defined: XML has only &lt; &gt; &amp; &quot; &apos;. Write &#{code}; instead.",
  "bad-char-ref": "{char} does not stand for a character allowed in XML.",
  "illegal-char": "The character {char} is not allowed in XML.",
  "cdata-end-in-text": "]]> is not allowed in text: write ]]&gt;.",
  "cdata-outside-root": "A CDATA section outside the root element.",
  "unterminated-cdata": "The CDATA section is not closed with ]]>.",
  "unterminated-comment": "The comment is not closed with -->.",
  "comment-dashes": "-- is not allowed inside a comment.",
  "unterminated-pi": "The processing instruction is not closed with ?>.",
  "bad-pi-target": "<? must be followed by a name, as in <?xml-stylesheet …?>.",
  "decl-not-first":
    "<?xml …?> must be the very first thing in the file: remove what comes before it.",
  "bad-declaration": 'Invalid declaration: write <?xml version="1.0" encoding="UTF-8"?>.',
  "doctype-misplaced": "<!DOCTYPE> must come once, before the root element.",
  "unterminated-doctype": "<!DOCTYPE is not closed with >.",
  "bad-doctype": "<!DOCTYPE must be followed by a space and the root name, as in <!DOCTYPE note>.",
  "unknown-markup": "Unknown markup <!…: only <!-- -->, <![CDATA[ ]]> and <!DOCTYPE> exist.",
  "ns-undeclared":
    "The prefix {prefix}: in {name} is not declared (no xmlns:{prefix}); namespace-aware parsers reject it.",
  "output-too-large":
    "The document is well-formed, but indented it would be too large to show: the nesting is too deep. Minify works.",
};

/** Fill a template with the issue's arguments. */
export function describeXmlIssue(
  issue: XmlIssue,
  templates: Record<XmlErrorCode, string> = XML_ERROR_TEMPLATES,
): string {
  return templates[issue.code].replace(/\{(\w+)\}/g, (_, k: string) => issue.args[k] ?? "");
}

/** The line of the issue and a caret under its column, e.g. "3 |   <b>\n        ^". */
export function xmlErrorExcerpt(input: string, issue: XmlIssue, maxWidth = 80): string {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const chars = Array.from(lines[issue.line - 1] ?? "");
  let col = issue.column - 1;
  let from = 0;
  if (chars.length > maxWidth) {
    from = Math.max(0, Math.min(col - Math.floor(maxWidth / 2), chars.length - maxWidth));
    col -= from;
  }
  const shown = chars
    .slice(from, from + maxWidth)
    .join("")
    .replace(/\t/g, " ");
  const prefix = `${issue.line} | `;
  return `${prefix}${shown}\n${" ".repeat(prefix.length + col)}^`;
}

// ---------------------------------------------------------------------------------------------
// Characters and names (XML 1.0, fifth edition, §2.2 and §2.3)

function isLegalChar(cp: number): boolean {
  return (
    cp === 0x9 ||
    cp === 0xa ||
    cp === 0xd ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

function isNameStart(cp: number): boolean {
  return (
    (cp >= 0x61 && cp <= 0x7a) ||
    (cp >= 0x41 && cp <= 0x5a) ||
    cp === 0x3a ||
    cp === 0x5f ||
    (cp >= 0xc0 && cp <= 0xd6) ||
    (cp >= 0xd8 && cp <= 0xf6) ||
    (cp >= 0xf8 && cp <= 0x2ff) ||
    (cp >= 0x370 && cp <= 0x37d) ||
    (cp >= 0x37f && cp <= 0x1fff) ||
    (cp >= 0x200c && cp <= 0x200d) ||
    (cp >= 0x2070 && cp <= 0x218f) ||
    (cp >= 0x2c00 && cp <= 0x2fef) ||
    (cp >= 0x3001 && cp <= 0xd7ff) ||
    (cp >= 0xf900 && cp <= 0xfdcf) ||
    (cp >= 0xfdf0 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0xeffff)
  );
}

function isNameChar(cp: number): boolean {
  return (
    isNameStart(cp) ||
    cp === 0x2d ||
    cp === 0x2e ||
    (cp >= 0x30 && cp <= 0x39) ||
    cp === 0xb7 ||
    (cp >= 0x300 && cp <= 0x36f) ||
    (cp >= 0x203f && cp <= 0x2040)
  );
}

const isWs = (c: string | undefined) => c === " " || c === "\n" || c === "\t" || c === "\r";

const HEX_DIGIT = /^[0-9a-fA-F]$/;
const DEC_DIGIT = /^[0-9]$/;

const PREDEFINED = new Set(["lt", "gt", "amp", "quot", "apos"]);

/** Code points of the HTML entities people paste into XML most often. */
const HTML_ENTITY_CODES: Record<string, number> = {
  nbsp: 160,
  copy: 169,
  reg: 174,
  laquo: 171,
  raquo: 187,
  deg: 176,
  plusmn: 177,
  times: 215,
  ndash: 8211,
  mdash: 8212,
  lsquo: 8216,
  rsquo: 8217,
  ldquo: 8220,
  rdquo: 8221,
  bdquo: 8222,
  hellip: 8230,
  euro: 8364,
  trade: 8482,
  bull: 8226,
  middot: 183,
  shy: 173,
};

function uplus(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

// ---------------------------------------------------------------------------------------------
// Parse

interface ElementNode {
  k: "el";
  name: string;
  start: number;
  /** End of the start tag (exclusive). */
  openEnd: number;
  /** Start of the end tag; equals `end` for an empty-element tag. */
  closeStart: number;
  end: number;
  selfClose: boolean;
  preserve: boolean;
  /** Holds non-whitespace text or CDATA. */
  hasText: boolean;
  children: XmlNode[];
}

interface LeafNode {
  k: "text" | "cdata" | "comment" | "pi" | "doctype";
  start: number;
  end: number;
  ws?: boolean;
}

type XmlNode = ElementNode | LeafNode;

interface ParseResult {
  /** The input with line breaks normalised to \n (XML 1.0 §2.11); offsets point into it. */
  src: string;
  nodes: XmlNode[];
  error: XmlIssue | null;
  warnings: XmlIssue[];
  root: string | null;
  elements: number;
}

/**
 * `indexOf(needle, pos)` for positions that only move forward: the answer is reused while it is
 * still ahead, so a search that finds nothing does not rescan the rest of the document each time
 * (a per-text-node `indexOf` made parsing quadratic).
 */
function forwardFinder(src: string, needle: string): (pos: number) => number {
  // Invariant: `needle` does not occur in [from, found), and `found` is -1 or an occurrence.
  let from = Number.POSITIVE_INFINITY;
  let found = -1;
  return (pos: number) => {
    if (pos < from || (found !== -1 && found < pos)) found = src.indexOf(needle, pos);
    from = pos;
    return found;
  };
}

class XmlError extends Error {
  constructor(
    readonly code: XmlErrorCode,
    readonly at: number,
    readonly args: Record<string, string> = {},
  ) {
    super(code);
  }
}

/** Offsets into the normalised text → line, column and the offset in the original input. */
function locate(original: string, src: string, at: number): Omit<XmlIssue, "code" | "args"> {
  let line = 1;
  let lineStart = 0;
  for (let i = src.indexOf("\n"); i !== -1 && i < at; i = src.indexOf("\n", i + 1)) {
    line++;
    lineStart = i + 1;
  }
  const column = Array.from(src.slice(lineStart, at)).length + 1;
  // Map back to the original offset: every \r\n before `at` was one character longer.
  let offset = at;
  if (original.length !== src.length) {
    let o = 0;
    let s = 0;
    while (s < at && o < original.length) {
      if (original[o] === "\r" && original[o + 1] === "\n") o += 2;
      else o++;
      s++;
    }
    offset = o;
  }
  return { line, column, offset };
}

function firstIllegalChar(s: string): number {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x20 && c < 0xd800) continue;
    if (c === 0x9 || c === 0xa || c === 0xd) continue;
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        i++;
        continue;
      }
      return i;
    }
    if (c >= 0xdc00 && c <= 0xdfff) return i;
    if (c >= 0xe000 && c <= 0xfffd) continue;
    return i;
  }
  return -1;
}

function parse(original: string): ParseResult {
  const src = original.replace(/\r\n?/g, "\n");
  const n = src.length;
  const nodes: XmlNode[] = [];
  const warnings: XmlIssue[] = [];
  const warned = new Set<string>();
  const stack: ElementNode[] = [];
  /** Namespace prefixes declared on each open element. */
  const nsStack: Set<string>[] = [];
  /** How many open elements declare each prefix (constant-time lookup at any depth). */
  const nsInScope = new Map<string, number>();
  const pushNs = (declared: Set<string>) => {
    nsStack.push(declared);
    for (const p of declared) nsInScope.set(p, (nsInScope.get(p) ?? 0) + 1);
  };
  const popNs = () => {
    const declared = nsStack.pop();
    if (declared) for (const p of declared) nsInScope.set(p, (nsInScope.get(p) ?? 1) - 1);
  };
  const nextAmp = forwardFinder(src, "&");
  const nextCdataEnd = forwardFinder(src, "]]>");
  const nextLt = forwardFinder(src, "<");
  let state: "prolog" | "in" | "after" = "prolog";
  let rootName: string | null = null;
  let rootClosedName = "";
  let elements = 0;
  let hasDoctype = false;
  const start = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  let i = start;

  const readName = (from: number): number => {
    let j = from;
    let first = true;
    while (j < n) {
      const cp = src.codePointAt(j) as number;
      if (first ? !isNameStart(cp) : !isNameChar(cp)) break;
      j += cp > 0xffff ? 2 : 1;
      first = false;
    }
    return j;
  };
  const skipWs = (from: number): number => {
    let j = from;
    while (j < n && isWs(src[j])) j++;
    return j;
  };
  const add = (node: XmlNode) => {
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else nodes.push(node);
  };
  const nsDeclared = (prefix: string): boolean => {
    if (prefix === "xml" || prefix === "xmlns") return true;
    return (nsInScope.get(prefix) ?? 0) > 0;
  };
  const warnNs = (qname: string, at: number) => {
    const colon = qname.indexOf(":");
    if (colon <= 0) return;
    const prefix = qname.slice(0, colon);
    if (warnings.length >= 5 || warned.has(prefix) || nsDeclared(prefix)) return;
    warned.add(prefix);
    warnings.push({
      code: "ns-undeclared",
      ...locate(original, src, at),
      args: { prefix, name: qname },
    });
  };

  /** Check & references and forbidden characters in text or an attribute value. */
  const checkRefs = (from: number, to: number) => {
    let a = nextAmp(from);
    while (a !== -1 && a < to) {
      if (src[a + 1] === "#") {
        const hex = src[a + 2] === "x";
        let d = a + (hex ? 3 : 2);
        const digitsFrom = d;
        const digit = hex ? HEX_DIGIT : DEC_DIGIT;
        while (d < to && digit.test(src[d])) d++;
        if (d === digitsFrom || src[d] !== ";" || d >= to) throw new XmlError("bare-amp", a);
        // Leading zeros are allowed in any number; only the value matters.
        const digits = src.slice(digitsFrom, d).replace(/^0+(?=.)/, "");
        const cp = digits.length > 8 ? -1 : Number.parseInt(digits, hex ? 16 : 10);
        if (!isLegalChar(cp)) throw new XmlError("bad-char-ref", a, { char: src.slice(a, d + 1) });
        a = nextAmp(d + 1);
        continue;
      }
      const e = readName(a + 1);
      if (e === a + 1 || src[e] !== ";" || e >= to) throw new XmlError("bare-amp", a);
      const name = src.slice(a + 1, e);
      if (!PREDEFINED.has(name) && !hasDoctype) {
        const code = HTML_ENTITY_CODES[name];
        throw new XmlError("undefined-entity", a, {
          name,
          code: code ? String(code) : "NNN",
        });
      }
      a = nextAmp(e + 1);
    }
  };

  try {
    while (i < n) {
      const c = src[i];
      if (c !== "<") {
        // Text up to the next tag.
        let k = src.indexOf("<", i);
        if (k === -1) k = n;
        let firstSolid = -1;
        for (let j = i; j < k; j++) {
          if (!isWs(src[j])) {
            firstSolid = j;
            break;
          }
        }
        if (stack.length === 0) {
          if (firstSolid !== -1) {
            if (state === "after") {
              throw new XmlError("text-after-root", firstSolid, { name: rootClosedName });
            }
            const ch = src[firstSolid];
            throw new XmlError(
              ch === "{" || ch === "[" ? "looks-like-json" : "text-before-root",
              firstSolid,
            );
          }
          i = k;
          continue;
        }
        if (firstSolid !== -1) {
          const cd = nextCdataEnd(i);
          if (cd !== -1 && cd < k) throw new XmlError("cdata-end-in-text", cd);
          checkRefs(i, k);
          stack[stack.length - 1].hasText = true;
        }
        add({ k: "text", start: i, end: k, ws: firstSolid === -1 });
        i = k;
        continue;
      }

      if (src.startsWith("<?", i)) {
        const tEnd = readName(i + 2);
        if (tEnd === i + 2) throw new XmlError("bad-pi-target", i);
        const target = src.slice(i + 2, tEnd);
        if (!src.startsWith("?>", tEnd) && !isWs(src[tEnd]) && tEnd < n) {
          throw new XmlError("bad-pi-target", i);
        }
        const end = src.indexOf("?>", tEnd);
        if (end === -1) throw new XmlError("unterminated-pi", i);
        if (target.toLowerCase() === "xml") {
          if (i !== start) throw new XmlError("decl-not-first", i);
          const body = src.slice(tEnd, end);
          if (
            target !== "xml" ||
            !/^\s+version\s*=\s*(["'])1\.[0-9]+\1(\s+encoding\s*=\s*(["'])[A-Za-z][A-Za-z0-9._-]*\3)?(\s+standalone\s*=\s*(["'])(yes|no)\5)?\s*$/.test(
              body,
            )
          ) {
            throw new XmlError("bad-declaration", i);
          }
        }
        add({ k: "pi", start: i, end: end + 2 });
        i = end + 2;
        continue;
      }

      if (src.startsWith("<!--", i)) {
        const end = src.indexOf("-->", i + 4);
        if (end === -1) throw new XmlError("unterminated-comment", i);
        const dd = src.indexOf("--", i + 4);
        if (dd < end) throw new XmlError("comment-dashes", dd);
        add({ k: "comment", start: i, end: end + 3 });
        i = end + 3;
        continue;
      }

      if (src.startsWith("<![CDATA[", i)) {
        if (stack.length === 0) throw new XmlError("cdata-outside-root", i);
        const end = src.indexOf("]]>", i + 9);
        if (end === -1) throw new XmlError("unterminated-cdata", i);
        stack[stack.length - 1].hasText = true;
        add({ k: "cdata", start: i, end: end + 3 });
        i = end + 3;
        continue;
      }

      if (src.startsWith("<!DOCTYPE", i)) {
        if (state !== "prolog" || hasDoctype) throw new XmlError("doctype-misplaced", i);
        if (!isWs(src[i + 9]) || readName(skipWs(i + 9)) === skipWs(i + 9)) {
          if (i + 9 >= n) throw new XmlError("unterminated-doctype", i);
          throw new XmlError("bad-doctype", i);
        }
        let j = i + 9;
        let quote: string | null = null;
        let subset = false;
        let end = -1;
        while (j < n) {
          const ch = src[j];
          if (quote) {
            if (ch === quote) quote = null;
          } else if (subset && src.startsWith("<!--", j)) {
            const e = src.indexOf("-->", j + 4);
            if (e === -1) break;
            j = e + 3;
            continue;
          } else if (ch === '"' || ch === "'") quote = ch;
          else if (ch === "[") subset = true;
          else if (ch === "]") subset = false;
          else if (ch === ">" && !subset) {
            end = j;
            break;
          }
          j++;
        }
        if (end === -1) throw new XmlError("unterminated-doctype", i);
        hasDoctype = true;
        add({ k: "doctype", start: i, end: end + 1 });
        i = end + 1;
        continue;
      }

      if (src.startsWith("<!", i)) throw new XmlError("unknown-markup", i);

      if (src[i + 1] === "/") {
        // End tag.
        const nEnd = readName(i + 2);
        const name = src.slice(i + 2, nEnd);
        if (!name) {
          const word = /^[^\s<>/]*/.exec(src.slice(i + 2, i + 40))?.[0] ?? "";
          if (!word) throw new XmlError("bare-lt", i);
          throw new XmlError("bad-name", i + 2, { name: word });
        }
        const j = skipWs(nEnd);
        if (j >= n) throw new XmlError("unterminated-tag", i, { name: `/${name}` });
        if (src[j] !== ">") throw new XmlError("close-junk", j, { name });
        const open = stack.pop();
        popNs();
        if (!open) throw new XmlError("unexpected-close", i, { name });
        if (open.name !== name) {
          throw new XmlError("mismatched-tag", i, {
            name,
            expected: open.name,
            openLine: String(locate(original, src, open.start).line),
          });
        }
        open.closeStart = i;
        open.end = j + 1;
        if (stack.length === 0) {
          state = "after";
          rootClosedName = name;
        }
        i = j + 1;
        continue;
      }

      // Start tag or empty-element tag.
      const next = src[i + 1];
      if (next === undefined || isWs(next)) throw new XmlError("bare-lt", i);
      const nEnd = readName(i + 1);
      if (nEnd === i + 1) {
        const word = /^[^\s<>/]*/.exec(src.slice(i + 1, i + 40))?.[0] ?? "";
        if (!word || /^[=<&]/.test(word)) throw new XmlError("bare-lt", i);
        throw new XmlError("bad-name", i + 1, { name: word });
      }
      const name = src.slice(i + 1, nEnd);
      if (state === "after") throw new XmlError("second-root", i, { name });
      const parent = stack[stack.length - 1];
      const attrs = new Set<string>();
      const declared = new Set<string>();
      const prefixed: [string, number][] = [];
      let preserve = parent ? parent.preserve : false;
      let j = nEnd;
      let selfClose = false;
      for (;;) {
        const before = j;
        j = skipWs(j);
        if (j >= n) throw new XmlError("unterminated-tag", i, { name });
        const ch = src[j];
        if (ch === ">") {
          j++;
          break;
        }
        if (ch === "/") {
          if (src[j + 1] !== ">") {
            if (j + 1 >= n) throw new XmlError("unterminated-tag", i, { name });
            throw new XmlError("bad-char-in-tag", j, { char: "/", name });
          }
          selfClose = true;
          j += 2;
          break;
        }
        const aEnd = readName(j);
        if (aEnd === j) {
          if (ch === "<") throw new XmlError("unterminated-tag", i, { name });
          const bad = Array.from(src.slice(j, j + 2))[0];
          throw new XmlError("bad-char-in-tag", j, {
            // A no-break space or a control character would be invisible in the message.
            char: /^[\p{Z}\p{C}]$/u.test(bad) ? uplus(bad.codePointAt(0) as number) : bad,
            name,
          });
        }
        const attr = src.slice(j, aEnd);
        if (j === before) throw new XmlError("attr-no-space", j, { attr });
        let v = skipWs(aEnd);
        if (src[v] !== "=") throw new XmlError("attr-no-value", j, { attr });
        v = skipWs(v + 1);
        if (v >= n) throw new XmlError("unterminated-tag", i, { name });
        const q = src[v];
        if (q !== '"' && q !== "'") {
          const value = /^[^\s>/]*/.exec(src.slice(v, v + 40))?.[0] ?? "";
          throw new XmlError("attr-unquoted", v, { attr, value });
        }
        const close = src.indexOf(q, v + 1);
        if (close === -1) throw new XmlError("attr-unterminated", v, { attr, char: q });
        const lt = nextLt(v + 1);
        if (lt !== -1 && lt < close) throw new XmlError("attr-lt", lt, { attr });
        checkRefs(v + 1, close);
        if (attrs.has(attr)) throw new XmlError("attr-duplicate", j, { attr, name });
        attrs.add(attr);
        const value = src.slice(v + 1, close);
        if (attr === "xmlns") declared.add("");
        else if (attr.startsWith("xmlns:")) declared.add(attr.slice(6));
        else if (attr === "xml:space") preserve = value === "preserve";
        else if (attr.includes(":")) prefixed.push([attr, j]);
        j = close + 1;
      }
      pushNs(declared);
      warnNs(name, i + 1);
      for (const [a, at] of prefixed) warnNs(a, at);
      const el: ElementNode = {
        k: "el",
        name,
        start: i,
        openEnd: j,
        closeStart: j,
        end: j,
        selfClose,
        preserve,
        hasText: false,
        children: [],
      };
      add(el);
      elements++;
      if (state === "prolog") {
        state = "in";
        rootName = name;
      }
      if (selfClose) {
        popNs();
        if (stack.length === 0) {
          state = "after";
          rootClosedName = name;
        }
      } else {
        stack.push(el);
      }
      i = j;
    }
    if (stack.length > 0) {
      const open = stack[stack.length - 1];
      throw new XmlError("unclosed", open.start, { name: open.name });
    }
    if (state === "prolog") throw new XmlError("no-root", Math.max(start, n));
  } catch (e) {
    if (!(e instanceof XmlError)) throw e;
    let code = e.code;
    let at = e.at;
    let args = e.args;
    const bad = firstIllegalChar(src);
    if (bad !== -1 && bad < at) {
      code = "illegal-char";
      at = bad;
      args = { char: uplus(src.codePointAt(bad) as number) };
    }
    return {
      src,
      nodes,
      error: { code, ...locate(original, src, at), args },
      warnings,
      root: null,
      elements: 0,
    };
  }
  const bad = firstIllegalChar(src);
  if (bad !== -1) {
    return {
      src,
      nodes,
      error: {
        code: "illegal-char",
        ...locate(original, src, bad),
        args: { char: uplus(src.codePointAt(bad) as number) },
      },
      warnings,
      root: null,
      elements: 0,
    };
  }
  return { src, nodes, error: null, warnings, root: rootName, elements };
}

// ---------------------------------------------------------------------------------------------
// Output

/** Collapse runs of whitespace outside quotes to one space so attributes line up cleanly. */
function normalizeTag(raw: string): string {
  let out = "";
  let quote: string | null = null;
  let prevSpace = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quote) {
      out += c;
      if (c === quote) quote = null;
      prevSpace = false;
    } else if (c === '"' || c === "'") {
      quote = c;
      out += c;
      prevSpace = false;
    } else if (isWs(c)) {
      if (!prevSpace) {
        out += " ";
        prevSpace = true;
      }
    } else {
      out += c;
      prevSpace = false;
    }
  }
  return out.replace(/\s+>$/, ">").replace(/\s+\/>$/, "/>");
}

interface Frame {
  el: ElementNode;
  next: number;
  depth: number;
}

/** Longest output this tool builds; JavaScript strings end at about 2^29 characters. */
const MAX_OUTPUT = 2 ** 28;

/** Thrown by render() when indentation alone would exceed MAX_OUTPUT (very deep nesting). */
class OutputTooLarge extends Error {
  constructor(readonly at: number) {
    super("output-too-large");
  }
}

function render(p: ParseResult, unit: string, minify: boolean): string {
  const { src } = p;
  const out: string[] = [];
  const stack: Frame[] = [];
  let total = 0;

  /** Write one line at `depth`; `at` is the node's offset, for the error when it is too big. */
  const line = (depth: number, text: string, at: number) => {
    const indent = minify ? 0 : unit.length * depth;
    total += indent + text.length + 1;
    if (total > MAX_OUTPUT) throw new OutputTooLarge(at);
    out.push(indent ? unit.repeat(depth) + text : text);
  };

  /** Write an element that fits on one line; returns false when it needs a frame. */
  const leaf = (el: ElementNode, depth: number): boolean => {
    const open = normalizeTag(src.slice(el.start, el.openEnd));
    if (el.selfClose) {
      line(depth, open, el.start);
      return true;
    }
    const close = normalizeTag(src.slice(el.closeStart, el.end));
    const solid = el.children.some((c) => !(c.k === "text" && c.ws));
    // Kept verbatim: text, CDATA, xml:space="preserve", and whitespace that is the only content
    // (xmllint --format keeps <sep> </sep> as it is too).
    if (!solid || el.hasText || el.preserve) {
      line(depth, open + src.slice(el.openEnd, el.closeStart) + close, el.start);
      return true;
    }
    line(depth, open, el.start);
    stack.push({ el, next: 0, depth });
    return false;
  };

  const emit = (node: XmlNode, depth: number) => {
    if (node.k === "el") leaf(node, depth);
    else if (node.k !== "text") line(depth, src.slice(node.start, node.end), node.start);
  };

  for (const node of p.nodes) {
    emit(node, 0);
    while (stack.length > 0) {
      const f = stack[stack.length - 1];
      if (f.next >= f.el.children.length) {
        stack.pop();
        line(f.depth, normalizeTag(src.slice(f.el.closeStart, f.el.end)), f.el.closeStart);
        continue;
      }
      emit(f.el.children[f.next++], f.depth + 1);
    }
  }
  return out.join(minify ? "" : "\n");
}

function run(input: string, unit: string, minify: boolean): XmlFormatResult {
  if (!input.trim()) {
    return {
      formatted: "",
      error: null,
      warnings: [],
      isValid: false,
      root: null,
      elements: 0,
    };
  }
  const p = parse(input);
  if (p.error) {
    return {
      formatted: null,
      error: p.error,
      warnings: p.warnings,
      isValid: false,
      root: null,
      elements: 0,
    };
  }
  let formatted: string;
  try {
    formatted = render(p, unit, minify);
  } catch (e) {
    if (!(e instanceof OutputTooLarge || e instanceof RangeError)) throw e;
    const at = e instanceof OutputTooLarge ? e.at : 0;
    return {
      formatted: null,
      error: { code: "output-too-large", ...locate(input, p.src, at), args: {} },
      warnings: p.warnings,
      isValid: false,
      root: null,
      elements: 0,
    };
  }
  return {
    formatted,
    error: null,
    warnings: p.warnings,
    isValid: true,
    root: p.root,
    elements: p.elements,
  };
}

/** Indentation: a number of spaces, or "tab" / "\t". */
export type XmlIndent = number | "tab" | "\t";

function indentUnit(indent: XmlIndent): string {
  if (indent === "tab" || indent === "\t") return "\t";
  return " ".repeat(Math.max(0, Math.min(16, Math.floor(indent))));
}

/** Check well-formedness and pretty-print: one element per line, indented by `indent`. */
export function formatXML(input: string, indent: XmlIndent = 2): XmlFormatResult {
  return run(input, indentUnit(indent), false);
}

/** Check well-formedness and drop layout whitespace between tags. */
export function minifyXML(input: string): XmlFormatResult {
  return run(input, "", true);
}

/** Well-formedness only: the first error, or none. */
export function checkXML(input: string): XmlFormatResult {
  if (!input.trim()) return run(input, "", true);
  const p = parse(input);
  return {
    formatted: null,
    error: p.error,
    warnings: p.warnings,
    isValid: p.error === null,
    root: p.error ? null : p.root,
    elements: p.error ? 0 : p.elements,
  };
}

// ---------------------------------------------------------------------------------------------
// Tree: the parsed document as nodes, for a collapsible view

export interface XmlTreeAttr {
  name: string;
  /** The value as a parser reports it: predefined entities and &#N; references decoded. */
  value: string;
}

export interface XmlTreeElement {
  kind: "element";
  name: string;
  attrs: XmlTreeAttr[];
  /**
   * The text of an element whose content is only text and CDATA (decoded, as written otherwise);
   * null when it has child elements, comments or PIs, which are then listed in `children`.
   */
  text: string | null;
  children: XmlTreeNode[];
  /** 1-based line of the start tag. */
  line: number;
  /**
   * UTF-16 offsets of the element in the input as given (start tag to end tag inclusive, before
   * line-break normalisation), for selecting it in the source.
   */
  start: number;
  end: number;
  /** Location path such as /catalog/book[2]/title ([n] only when the name repeats). */
  path: string;
  /**
   * An XPath 1.0 expression that selects this element without registering namespaces. It equals
   * `path` unless an element on the way is in a namespace (a prefix, or a default xmlns="…" in
   * scope): such a step is written *[local-name()='url'], since a bare `url` selects only
   * elements in no namespace. An element whose prefix is not declared (accepted here with a
   * warning) keeps the whole QName as its local name in libxml2, so it gets
   * *[local-name()='x:b']; lxml refuses such a document unless parsed with recover=True.
   * A first step starting with a non-ASCII letter gets `child::`, because libxml2 (xmllint,
   * lxml, PHP) refuses /Товар but accepts /child::Товар.
   */
  xpath: string;
}

export interface XmlTreeLeaf {
  kind: "text" | "cdata" | "comment" | "pi" | "doctype";
  /** Text and CDATA: the decoded content; the others: the markup as written. */
  value: string;
  line: number;
}

export type XmlTreeNode = XmlTreeElement | XmlTreeLeaf;

export interface XmlTreeResult {
  /** Top-level nodes (declaration, comments, DOCTYPE, the root element); [] on an error. */
  nodes: XmlTreeNode[];
  error: XmlIssue | null;
  warnings: XmlIssue[];
  elements: number;
  attributes: number;
  /** Nesting depth: 1 for a root without child elements. */
  depth: number;
}

const PREDEFINED_CHARS: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

/** Decode the five predefined entities and character references; other entities stay as written. */
function decodeRefs(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_][\w.-]*);/g, (m, ref: string) => {
    if (ref[0] !== "#") return PREDEFINED_CHARS[ref] ?? m;
    const cp = ref[1] === "x" ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1));
    return isLegalChar(cp) ? String.fromCodePoint(cp) : m;
  });
}

/** Attributes of a start tag the parser has already accepted. */
function tagAttrs(tag: string): XmlTreeAttr[] {
  const out: XmlTreeAttr[] = [];
  const re = /\s([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = re.exec(tag); m; m = re.exec(tag)) {
    // Attribute values are normalised: tabs and line breaks become spaces (XML 1.0 §3.3.3).
    out.push({ name: m[1], value: decodeRefs((m[2] ?? m[3]).replace(/[\t\n]/g, " ")) });
  }
  return out;
}

/** Parse and return the document as a tree; whitespace-only text between tags is left out. */
export function xmlTree(input: string): XmlTreeResult {
  const empty = { nodes: [], elements: 0, attributes: 0, depth: 0 };
  if (!input.trim()) return { ...empty, error: null, warnings: [] };
  const p = parse(input);
  if (p.error) return { ...empty, error: p.error, warnings: p.warnings };
  const { src } = p;
  // Offsets in `src` → offsets in the input: each \r\n became one \n. `crlf` lists, in src
  // offsets, the \n characters that were \r\n; an offset moves by how many lie before it.
  const crlf: number[] = [];
  if (input.length !== src.length) {
    for (let i = input.indexOf("\r\n"); i !== -1; i = input.indexOf("\r\n", i + 2)) {
      crlf.push(i - crlf.length);
    }
  }
  const orig = (at: number): number => {
    let lo = 0;
    let hi = crlf.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (crlf[mid] < at) lo = mid + 1;
      else hi = mid;
    }
    return at + lo;
  };

  // Nodes are visited in document order, so the line counter only moves forward. The next line
  // break is kept, not searched again per node (that rescanned a long last line every time).
  let line = 1;
  let nl = src.indexOf("\n");
  const lineAt = (at: number): number => {
    while (nl !== -1 && nl < at) {
      line++;
      nl = src.indexOf("\n", nl + 1);
    }
    return line;
  };

  let attributes = 0;
  let depth = 0;
  const leaf = (n: LeafNode): XmlTreeLeaf => {
    const raw = src.slice(n.start, n.end);
    const kind = n.k;
    const value = kind === "text" ? decodeRefs(raw) : kind === "cdata" ? raw.slice(9, -3) : raw;
    return { kind, value, line: lineAt(n.start) };
  };

  /** What the walk needs of one child element, computed once when its parent's frame opens. */
  interface ChildInfo {
    attrs: XmlTreeAttr[];
    /**
     * Selected by local name: in a namespace (a declared prefix, or unprefixed under a non-empty
     * default xmlns), or with an undeclared prefix.
     */
    inNs: boolean;
    /** The local name as libxml2 stores it: after the colon, or the whole QName when undeclared. */
    local: string;
    /** Whether a default namespace is in scope for this element's own children. */
    childNs: boolean;
    /** Prefixes declared on this element or its ancestors, for its own children. */
    childPrefixes: ReadonlySet<string>;
  }
  interface TreeFrame {
    from: XmlNode[];
    next: number;
    into: XmlTreeNode[];
    parentPath: string;
    parentXpath: string;
    level: number;
    info: Map<XmlNode, ChildInfo>;
    /** Siblings per QName (for `path`), per name in no namespace and per local name (`xpath`). */
    counts: Map<string, number>;
    seen: Map<string, number>;
  }
  const bump = (m: Map<string, number>, key: string) => {
    const v = (m.get(key) ?? 0) + 1;
    m.set(key, v);
    return v;
  };
  const frame = (
    from: XmlNode[],
    into: XmlTreeNode[],
    parentPath: string,
    parentXpath: string,
    level: number,
    defaultNs: boolean,
    prefixes: ReadonlySet<string>,
  ): TreeFrame => {
    const counts = new Map<string, number>();
    const info = new Map<XmlNode, ChildInfo>();
    for (const n of from) {
      if (n.k !== "el") continue;
      const attrs = tagAttrs(src.slice(n.start + 1 + n.name.length, n.openEnd));
      const xmlns = attrs.find((a) => a.name === "xmlns");
      const childNs = xmlns ? xmlns.value !== "" : defaultNs;
      let childPrefixes = prefixes;
      for (const a of attrs) {
        if (!a.name.startsWith("xmlns:")) continue;
        if (childPrefixes === prefixes) childPrefixes = new Set(prefixes);
        (childPrefixes as Set<string>).add(a.name.slice(6));
      }
      const colon = n.name.indexOf(":");
      const prefix = colon === -1 ? "" : n.name.slice(0, colon);
      // libxml2 reports an undeclared prefix and keeps "x:b" as the local name, in no namespace.
      const declared = prefix === "" || prefix === "xml" || childPrefixes.has(prefix);
      const inNs = colon !== -1 || childNs;
      const local = declared ? n.name.slice(colon + 1) : n.name;
      info.set(n, { attrs, inNs, local, childNs, childPrefixes });
      bump(counts, `q ${n.name}`);
      if (!inNs) bump(counts, `p ${n.name}`);
      // *[local-name()='x'] matches x in any namespace and in none, so every x counts.
      bump(counts, `l ${local}`);
    }
    return { from, next: 0, into, parentPath, parentXpath, level, info, counts, seen: new Map() };
  };
  const top: XmlTreeNode[] = [];
  // A pre-order walk with an explicit stack: document order for the line counter, and 100,000
  // levels of nesting do not overflow the call stack.
  const stack: TreeFrame[] = [frame(p.nodes, top, "", "", 1, false, new Set())];
  while (stack.length > 0) {
    const f = stack[stack.length - 1];
    if (f.next >= f.from.length) {
      stack.pop();
      continue;
    }
    const n = f.from[f.next++];
    if (n.k !== "el") {
      if (!(n.k === "text" && n.ws)) f.into.push(leaf(n));
      continue;
    }
    const { attrs, inNs, local, childNs, childPrefixes } = f.info.get(n) as ChildInfo;
    // Every element moves each counter that its siblings' tests would match, used or not.
    const qIndex = bump(f.seen, `q ${n.name}`);
    const lIndex = bump(f.seen, `l ${local}`);
    const pIndex = inNs ? 0 : bump(f.seen, `p ${n.name}`);
    const step = (key: string, test: string, index: number) =>
      (f.counts.get(key) ?? 0) > 1 ? `${test}[${index}]` : test;
    const path = `${f.parentPath}/${step(`q ${n.name}`, n.name, qIndex)}`;
    let test: string;
    if (inNs) test = step(`l ${local}`, `*[local-name()='${local}']`, lIndex);
    else {
      test = step(`p ${n.name}`, n.name, pIndex);
      if (f.parentXpath === "" && n.name.charCodeAt(0) > 0x7f) test = `child::${test}`;
    }
    const xpath = `${f.parentXpath}/${test}`;
    attributes += attrs.length;
    depth = Math.max(depth, f.level);
    const el: XmlTreeElement = {
      kind: "element",
      name: n.name,
      attrs,
      text: null,
      children: [],
      line: lineAt(n.start),
      start: orig(n.start),
      end: orig(n.end),
      path,
      xpath,
    };
    f.into.push(el);
    if (n.children.every((c) => c.k === "text" || c.k === "cdata")) {
      el.text = n.children
        .map((c) => {
          const raw = src.slice(c.start, c.end);
          return c.k === "cdata" ? raw.slice(9, -3) : decodeRefs(raw);
        })
        .join("");
    } else {
      stack.push(frame(n.children, el.children, path, xpath, f.level + 1, childNs, childPrefixes));
    }
  }
  return {
    nodes: top,
    error: null,
    warnings: p.warnings,
    elements: p.elements,
    attributes,
    depth,
  };
}

// ---------------------------------------------------------------------------------------------
// Files: bytes ⇄ text in the encoding the document declares

export interface DecodedXml {
  text: string;
  /** The encoding used to read the bytes (a WHATWG label, lowercase). */
  encoding: string;
  /** The file started with a byte order mark. */
  bom: boolean;
  /** Bytes that are not valid in the encoding were replaced with U+FFFD. */
  badBytes: boolean;
}

/** The encoding named in a leading `<?xml … encoding="…"?>`, or null. */
export function declaredEncoding(text: string): string | null {
  const m = /^<\?xml\s[^>]*?encoding\s*=\s*(["'])([A-Za-z][A-Za-z0-9._-]*)\1/.exec(
    text.slice(text.charCodeAt(0) === 0xfeff ? 1 : 0, 300),
  );
  return m ? m[2] : null;
}

function decoderFor(label: string): TextDecoder | null {
  try {
    return new TextDecoder(label);
  } catch {
    return null;
  }
}

/**
 * Read an XML file: a byte order mark wins, then UTF-16 without one, then the encoding in the
 * declaration (windows-1251, KOI8-R, ISO-8859-x…), then UTF-8 — the order of XML 1.0 Appendix F.
 */
export function decodeXmlBytes(bytes: Uint8Array): DecodedXml {
  let encoding = "utf-8";
  let bom = false;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bom = true;
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    encoding = "utf-16le";
    bom = true;
  } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    encoding = "utf-16be";
    bom = true;
  } else if (bytes[0] === 0x3c && bytes[1] === 0x00) encoding = "utf-16le";
  else if (bytes[0] === 0x00 && bytes[1] === 0x3c) encoding = "utf-16be";
  else {
    let head = "";
    for (let i = 0; i < Math.min(bytes.length, 300); i++) head += String.fromCharCode(bytes[i]);
    const label = declaredEncoding(head);
    const dec = label ? decoderFor(label) : null;
    if (dec) encoding = dec.encoding;
  }
  const decoder = decoderFor(encoding) ?? new TextDecoder("utf-8");
  const text = decoder.decode(bytes);
  return {
    text,
    encoding: decoder.encoding,
    bom,
    badBytes: text.includes(String.fromCharCode(0xfffd)),
  };
}

export interface EncodedXml {
  bytes: Uint8Array;
  encoding: string;
  /** Characters the encoding lacks, written as &#N; (in text and attribute values only). */
  replaced: number;
  /** The file is UTF-8 and its declaration now says so, although another encoding was declared. */
  switchedToUtf8: boolean;
  /**
   * Why it switched: true when the declared encoding lacks a character of a name, comment, CDATA
   * section or processing instruction, where a reference would be literal text or break the
   * document; false when this tool cannot write the declared encoding at all.
   */
  unencodable: boolean;
}

/** The single-byte encodings of the WHATWG Encoding Standard. */
const SINGLE_BYTE = /^(ibm866|iso-8859-\d+|koi8-[ru]|macintosh|windows-\d+|x-mac-cyrillic)$/;

const singleByteTables = new Map<string, Map<number, number> | null>();

/** Reverse table code point → byte for a single-byte encoding, or null if it is not one. */
function singleByteTable(encoding: string): Map<number, number> | null {
  if (singleByteTables.has(encoding)) return singleByteTables.get(encoding) ?? null;
  let table: Map<number, number> | null = null;
  const dec = decoderFor(encoding);
  if (dec) {
    const all = new Uint8Array(256);
    for (let b = 0; b < 256; b++) all[b] = b;
    const chars = dec.decode(all);
    if (chars.length === 256) {
      table = new Map();
      for (let b = 255; b >= 0; b--) {
        const cp = chars.charCodeAt(b);
        if (cp !== 0xfffd) table.set(cp, b);
      }
    }
  }
  singleByteTables.set(encoding, table);
  return table;
}

/**
 * Bytes to save: in the encoding the text's own declaration names (UTF-8 when there is none),
 * so a windows-1251 file stays windows-1251. `bom` adds a byte order mark to UTF-8.
 */
export function encodeXmlText(text: string, bom = false): EncodedXml {
  const label = declaredEncoding(text);
  const encoding = label ? (decoderFor(label)?.encoding ?? null) : "utf-8";
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const utf8 = (t: string, switched: boolean, unencodable = false): EncodedXml => {
    const data = new TextEncoder().encode(t);
    const rest = { encoding: "utf-8", replaced: 0, switchedToUtf8: switched, unencodable };
    if (!bom) return { bytes: data, ...rest };
    const withBom = new Uint8Array(data.length + 3);
    withBom.set([0xef, 0xbb, 0xbf]);
    withBom.set(data, 3);
    return { bytes: withBom, ...rest };
  };
  const toUtf8 = (unencodable: boolean) =>
    utf8(
      body.replace(
        /^(<\?xml\s[^>]*?encoding\s*=\s*)(["'])[A-Za-z][A-Za-z0-9._-]*\2/,
        "$1$2UTF-8$2",
      ),
      true,
      unencodable,
    );
  if (encoding === "utf-8") return utf8(body, false);
  if (encoding === "utf-16le" || encoding === "utf-16be") {
    const le = encoding === "utf-16le";
    const out = new Uint8Array(2 + body.length * 2);
    out[0] = le ? 0xff : 0xfe;
    out[1] = le ? 0xfe : 0xff;
    for (let i = 0; i < body.length; i++) {
      const u = body.charCodeAt(i);
      out[2 + i * 2] = le ? u & 0xff : u >> 8;
      out[3 + i * 2] = le ? u >> 8 : u & 0xff;
    }
    return { bytes: out, encoding, replaced: 0, switchedToUtf8: false, unencodable: false };
  }
  const table = encoding && SINGLE_BYTE.test(encoding) ? singleByteTable(encoding) : null;
  if (!encoding || !table) return toUtf8(false);
  const bytes: number[] = [];
  let replaced = 0;
  // A character reference stands for the character only in text and attribute values.
  let mode: "text" | "tag" | "value" | "other" = "text";
  let until = "";
  for (let i = 0; i < body.length; ) {
    if (mode === "other" && body.startsWith(until, i)) {
      for (let k = 0; k < until.length; k++) bytes.push(until.charCodeAt(k));
      i += until.length;
      mode = "text";
      continue;
    }
    const cp = body.codePointAt(i) as number;
    const ch = body[i];
    if (mode === "text" && ch === "<") {
      if (body.startsWith("<!--", i)) [mode, until] = ["other", "-->"];
      else if (body.startsWith("<![CDATA[", i)) [mode, until] = ["other", "]]>"];
      else if (body.startsWith("<?", i)) [mode, until] = ["other", "?>"];
      else if (body.startsWith("<!", i)) [mode, until] = ["other", ">"];
      else mode = "tag";
    } else if (mode === "tag") {
      if (ch === ">") mode = "text";
      else if (ch === '"' || ch === "'") [mode, until] = ["value", ch];
    } else if (mode === "value" && ch === until) mode = "tag";
    const b = table.get(cp);
    if (b !== undefined) bytes.push(b);
    else if (mode === "text" || mode === "value") {
      replaced++;
      for (const r of `&#${cp};`) bytes.push(r.charCodeAt(0));
    } else return toUtf8(true);
    i += cp > 0xffff ? 2 : 1;
  }
  return {
    bytes: Uint8Array.from(bytes),
    encoding,
    replaced,
    switchedToUtf8: false,
    unencodable: false,
  };
}
