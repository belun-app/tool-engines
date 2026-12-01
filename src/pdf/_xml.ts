/**
 * A small XML reader for Office Open XML parts. It builds a plain tree and rewrites every
 * element and attribute name to a canonical prefix chosen by its namespace URI, so a file
 * written with unusual prefixes (or with the ISO "strict" namespaces) reads the same way.
 * The walk is iterative and the depth is capped, so a hostile file cannot overflow the stack.
 */

export interface XmlNode {
  /** Canonical name, for example "w:p". */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Text directly inside this element (children's text is not included). */
  text: string;
}

const MAX_DEPTH = 256;

const NAMESPACES: Record<string, string> = {
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main": "w",
  "http://purl.oclc.org/ooxml/wordprocessingml/main": "w",
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships": "r",
  "http://purl.oclc.org/ooxml/officeDocument/relationships": "r",
  "http://schemas.openxmlformats.org/drawingml/2006/main": "a",
  "http://purl.oclc.org/ooxml/drawingml/main": "a",
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing": "wp",
  "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing": "wp",
  "http://schemas.openxmlformats.org/drawingml/2006/picture": "pic",
  "http://purl.oclc.org/ooxml/drawingml/picture": "pic",
  "http://schemas.openxmlformats.org/drawingml/2006/chart": "c",
  "http://purl.oclc.org/ooxml/drawingml/chart": "c",
  "http://schemas.openxmlformats.org/drawingml/2006/diagram": "dgm",
  "http://purl.oclc.org/ooxml/drawingml/diagram": "dgm",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingShape": "wps",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup": "wpg",
  "http://schemas.openxmlformats.org/officeDocument/2006/math": "m",
  "http://purl.oclc.org/ooxml/officeDocument/math": "m",
  "http://schemas.openxmlformats.org/markup-compatibility/2006": "mc",
  "http://schemas.microsoft.com/office/word/2010/wordml": "w14",
  "urn:schemas-microsoft-com:vml": "v",
  "urn:schemas-microsoft-com:office:office": "o",
  "http://schemas.openxmlformats.org/package/2006/relationships": "rel",
  "http://schemas.openxmlformats.org/package/2006/metadata/core-properties": "cp",
  "http://purl.org/dc/elements/1.1/": "dc",
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeXml(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, ent: string) => {
    if (ent[0] === "#") {
      const code =
        ent[1] === "x" || ent[1] === "X"
          ? Number.parseInt(ent.slice(2), 16)
          : Number.parseInt(ent.slice(1), 10);
      // an out-of-range reference (&#99999999;) is kept as written instead of throwing
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[ent] ?? whole;
  });
}

type Scope = Record<string, string>;

/** Prefixes assumed when a document does not declare them (hand-made or truncated files). */
const DEFAULT_PREFIX = new Set(["w", "r", "a", "wp", "pic", "v", "m", "mc", "w14", "wps", "o"]);

function canonical(name: string, scope: Scope, isAttr: boolean): string {
  const colon = name.indexOf(":");
  if (colon < 0) {
    if (isAttr) return name;
    const uri = scope[""];
    const p = uri ? NAMESPACES[uri] : undefined;
    return p ? `${p}:${name}` : name;
  }
  const prefix = name.slice(0, colon);
  const uri = scope[prefix];
  if (!uri) return DEFAULT_PREFIX.has(prefix) ? name : `?:${name.slice(colon + 1)}`;
  const p = NAMESPACES[uri];
  return p ? `${p}:${name.slice(colon + 1)}` : name;
}

function readAttrs(src: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const re = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    out.push([m[1], decodeXml(m[2] ?? m[3] ?? "")]);
  }
  return out;
}

/** Index of the ">" that closes the tag opened at `from`, skipping quoted attribute values. */
function tagEnd(xml: string, from: number): number {
  let quote = 0;
  for (let i = from; i < xml.length; i++) {
    const c = xml.charCodeAt(i);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 62) return i;
  }
  return -1;
}

/** Parses an XML part. Returns null when there is no root element. */
export function parseXml(xml: string): XmlNode | null {
  let root: XmlNode | null = null;
  const stack: Array<{ node: XmlNode; scope: Scope; raw: string }> = [];
  let pos = 0;
  while (pos < xml.length) {
    const lt = xml.indexOf("<", pos);
    const textEnd = lt < 0 ? xml.length : lt;
    if (stack.length > 0 && textEnd > pos) {
      stack[stack.length - 1].node.text += decodeXml(xml.slice(pos, textEnd));
    }
    if (lt < 0) break;
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      pos = end < 0 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      const stop = end < 0 ? xml.length : end;
      if (stack.length > 0) stack[stack.length - 1].node.text += xml.slice(lt + 9, stop);
      pos = end < 0 ? xml.length : end + 3;
      continue;
    }
    const gt = tagEnd(xml, lt + 1);
    if (gt < 0) break;
    const body = xml.slice(lt + 1, gt);
    pos = gt + 1;
    if (body[0] === "?" || body[0] === "!") continue;
    if (body[0] === "/") {
      const raw = body.slice(1).trim();
      // close the nearest matching element; a stray closing tag is ignored
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].raw === raw) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const selfClose = body.endsWith("/");
    const inner = selfClose ? body.slice(0, -1) : body;
    const nameMatch = inner.match(/^[^\s/]+/);
    if (!nameMatch) continue;
    const raw = nameMatch[0];
    const pairs = readAttrs(inner.slice(raw.length));
    let scope: Scope = stack.length > 0 ? stack[stack.length - 1].scope : {};
    if (pairs.some(([k]) => k === "xmlns" || k.startsWith("xmlns:"))) {
      scope = { ...scope };
      for (const [k, v] of pairs) {
        if (k === "xmlns") scope[""] = v;
        else if (k.startsWith("xmlns:")) scope[k.slice(6)] = v;
      }
    }
    const attrs: Record<string, string> = {};
    for (const [k, v] of pairs) {
      if (k === "xmlns" || k.startsWith("xmlns:")) continue;
      attrs[canonical(k, scope, true)] = v;
    }
    const node: XmlNode = { name: canonical(raw, scope, false), attrs, children: [], text: "" };
    if (stack.length > 0) {
      if (stack.length < MAX_DEPTH) stack[stack.length - 1].node.children.push(node);
    } else if (root === null) root = node;
    else break;
    if (!selfClose) stack.push({ node, scope, raw });
  }
  return root;
}

export function child(node: XmlNode | undefined | null, name: string): XmlNode | undefined {
  return node?.children.find((c) => c.name === name);
}

export function childrenOf(node: XmlNode | undefined | null, name: string): XmlNode[] {
  return node ? node.children.filter((c) => c.name === name) : [];
}

/** Every descendant with this name, in document order. */
export function findAll(node: XmlNode | undefined | null, name: string): XmlNode[] {
  const out: XmlNode[] = [];
  if (!node) return out;
  const stack = [...node.children].reverse();
  while (stack.length > 0) {
    const n = stack.pop() as XmlNode;
    if (n.name === name) out.push(n);
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
  }
  return out;
}

/** First descendant with this name (document order), or undefined. */
export function find(node: XmlNode | undefined | null, name: string): XmlNode | undefined {
  return findAll(node, name)[0];
}

/** All text inside an element, descendants included. */
export function textOf(node: XmlNode): string {
  return node.text + node.children.map(textOf).join("");
}
