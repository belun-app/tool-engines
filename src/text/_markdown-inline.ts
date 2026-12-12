/**
 * Inline half of the Markdown converter: the CommonMark inline rules (code spans, emphasis
 * by the delimiter-run algorithm, links and images with titles, reference links,
 * autolinks, backslash escapes, entities, hard and soft breaks) plus the GFM extensions
 * strikethrough and bare-URL links. Raw HTML is not recognised: "<b>" stays text.
 */
import { decodeEntity } from "./_markdown-entities.js";

export type InlineType =
  | "text"
  | "softbreak"
  | "linebreak"
  | "code"
  | "emph"
  | "strong"
  | "del"
  | "link"
  | "image";

/** A node of the inline tree (doubly linked children, as the delimiter algorithm needs). */
export class InlineNode {
  parent: InlineNode | null = null;
  first: InlineNode | null = null;
  last: InlineNode | null = null;
  prev: InlineNode | null = null;
  next: InlineNode | null = null;
  literal = "";
  destination = "";
  title = "";

  constructor(
    public type: InlineType | "root",
    literal = "",
  ) {
    this.literal = literal;
  }

  append(child: InlineNode): void {
    child.unlink();
    child.parent = this;
    if (this.last) {
      this.last.next = child;
      child.prev = this.last;
      this.last = child;
    } else {
      this.first = child;
      this.last = child;
    }
  }

  insertAfter(sibling: InlineNode): void {
    sibling.unlink();
    sibling.next = this.next;
    if (sibling.next) sibling.next.prev = sibling;
    sibling.prev = this;
    this.next = sibling;
    sibling.parent = this.parent;
    if (sibling.parent && !sibling.next) sibling.parent.last = sibling;
  }

  unlink(): void {
    if (this.prev) this.prev.next = this.next;
    else if (this.parent) this.parent.first = this.next;
    if (this.next) this.next.prev = this.prev;
    else if (this.parent) this.parent.last = this.prev;
    this.parent = null;
    this.next = null;
    this.prev = null;
  }
}

export interface LinkRef {
  destination: string;
  title: string;
}

export type RefMap = Map<string, LinkRef>;

const ESCAPABLE = "[!\"#$%&'()*+,./:;<=>?@[\\\\\\]^_`{|}~-]";
const ENTITY = "&(?:#x[a-f0-9]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});";
const reEscapable = new RegExp(`^${ESCAPABLE}`);
const reEntityHere = new RegExp(`^${ENTITY}`, "i");
const reEntityOrEscapedChar = new RegExp(`\\\\${ESCAPABLE}|${ENTITY}`, "gi");
const reBackslashOrAmp = /[\\&]/;
const reLinkTitle =
  /^(?:"(?:\\[\s\S]|[^\\"\0])*"|'(?:\\[\s\S]|[^\\'\0])*'|\((?:\\[\s\S]|[^\\()\0])*\))/;
const reLinkDestinationBraces = /^<(?:[^<>\n\\\0]|\\.)*>/;
const reEmailAutolink =
  /^<([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>/;
/** URI autolink: a scheme of 2–32 characters, then no spaces, controls or angle brackets. */
const reAutolink = /^<[A-Za-z][A-Za-z0-9.+-]{1,31}:[^<>\p{Cc} ]*>/u;
const reSpnl = /^ *(?:\n *)?/;
const reWhitespaceChar = /^[ \t\n\v\f\r]/;
const reUnicodeWhitespace = /^[\t\n\f\r \p{Zs}]/u;
const rePunctuation = /^[\p{P}\p{S}]/u;
const reInitialSpace = /^ */;
const reSpaceAtEndOfLine = /^ *(?:\n|$)/;
const reLinkLabel = /^\[(?:[^\\[\]]|\\.){0,1000}\]/s;
/** A run of characters with no inline meaning (stops at anything that might start syntax). */
const reMain = /^[^\n`[\]\\!<&*_~]+/;
/** Where a bare URL may start inside a run of plain text. */
const reBareUrlStart = /(?:https?:\/\/|ftp:\/\/|www\.)/gi;
const reBareUrl =
  /^(?:https?:\/\/|ftp:\/\/|www\.)(?:[\p{L}\p{N}_-]+\.)+[\p{L}\p{N}_-]+(?::\d+)?[^\s<]*/iu;

/** Characters a bare URL does not end with (GFM). */
const TRAILING_PUNCT = "?!.,:*_~'\"";

const C_NEWLINE = 10;
const C_ASTERISK = 42;
const C_UNDERSCORE = 95;
const C_TILDE = 126;
const C_BACKTICK = 96;
const C_OPEN_BRACKET = 91;
const C_CLOSE_BRACKET = 93;
const C_LESSTHAN = 60;
const C_BANG = 33;
const C_BACKSLASH = 92;
const C_AMPERSAND = 38;
const C_OPEN_PAREN = 40;
const C_CLOSE_PAREN = 41;
const C_COLON = 58;

/** Maximum nesting of unescaped parentheses in a link destination (as in cmark). */
const MAX_PARENS = 32;

function unescapeChar(s: string): string {
  return s.charCodeAt(0) === C_BACKSLASH ? s.charAt(1) : decodeEntity(s);
}

/** Resolves backslash escapes and entity references in a destination, title or info string. */
export function unescapeString(s: string): string {
  return reBackslashOrAmp.test(s) ? s.replace(reEntityOrEscapedChar, unescapeChar) : s;
}

/** Characters a URL keeps as they are; everything else is percent-encoded (as mdurl does). */
const URL_SAFE = /[A-Za-z0-9;/?:@&=+$,\-_.!~*'()#]/;

/** Percent-encodes a link destination, keeping existing %XX escapes. */
export function normalizeUri(uri: string): string {
  let out = "";
  for (let i = 0; i < uri.length; i++) {
    const ch = uri[i];
    if (ch === "%" && /^[0-9a-f]{2}$/i.test(uri.slice(i + 1, i + 3))) {
      out += uri.slice(i, i + 3);
      i += 2;
    } else if (URL_SAFE.test(ch)) {
      out += ch;
    } else {
      const code = ch.charCodeAt(0);
      if (code >= 0xd800 && code <= 0xdbff) {
        const low = uri.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          out += encodeURIComponent(ch + uri[i + 1]);
          i++;
          continue;
        }
        out += "%EF%BF%BD";
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        out += "%EF%BF%BD";
      } else {
        out += encodeURIComponent(ch);
      }
    }
  }
  return out;
}

/** The key a reference label is stored under: brackets off, whitespace collapsed, case folded. */
export function normalizeReference(label: string): string {
  return label
    .slice(1, -1)
    .trim()
    .replace(/[ \t\r\n]+/g, " ")
    .toLowerCase()
    .toUpperCase();
}

interface Delimiter {
  cc: number;
  numdelims: number;
  origdelims: number;
  node: InlineNode;
  previous: Delimiter | null;
  next: Delimiter | null;
  canOpen: boolean;
  canClose: boolean;
}

interface Bracket {
  node: InlineNode;
  previous: Bracket | null;
  previousDelimiter: Delimiter | null;
  index: number;
  image: boolean;
  active: boolean;
  bracketAfter: boolean;
}

/** Strips spaces, tabs and line breaks at both ends (loops: a regex here goes quadratic). */
function trimSpace(s: string): string {
  const ws = (c: string) => c === " " || c === "\t" || c === "\n";
  let a = 0;
  let b = s.length;
  while (a < b && ws(s[a])) a++;
  while (b > a && ws(s[b - 1])) b--;
  return s.slice(a, b);
}

function text(s: string): InlineNode {
  return new InlineNode("text", s);
}

/** The character before position i, whole code point (or "\n" at the start). */
function charBefore(s: string, i: number): string {
  if (i === 0) return "\n";
  const low = s.charCodeAt(i - 1);
  if (low >= 0xdc00 && low <= 0xdfff && i >= 2) {
    const high = s.charCodeAt(i - 2);
    if (high >= 0xd800 && high <= 0xdbff) return s.slice(i - 2, i);
  }
  return s.charAt(i - 1);
}

function charAt(s: string, i: number): string {
  if (i >= s.length) return "\n";
  const cp = s.codePointAt(i) ?? 10;
  return String.fromCodePoint(cp);
}

/** A bare e-mail address (GFM extended email autolink); starts only at the start of a run. */
const reBareEmail = /(?<![a-zA-Z0-9._+-])[a-zA-Z0-9._+-]+@[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+/g;

/**
 * Turns bare e-mail addresses in text into mailto: links. Runs after emphasis, on text
 * outside links; adjacent text nodes are joined first ("a_b@c.d" is parsed in pieces).
 */
function linkifyEmails(root: InlineNode): void {
  const stack: InlineNode[] = [root];
  while (stack.length) {
    const parent = stack.pop() as InlineNode;
    let node = parent.first;
    while (node) {
      if (node.type === "text") {
        while (node.next?.type === "text") {
          node.literal += node.next.literal;
          node.next.unlink();
        }
        if (node.literal.includes("@")) node = splitEmails(node);
      } else if (node.type !== "link" && node.type !== "image" && node.first) {
        stack.push(node);
      }
      node = node.next;
    }
  }
}

/** Splits one text node around the addresses in it; returns the last node it produced. */
function splitEmails(node: InlineNode): InlineNode {
  const s = node.literal;
  let last = node;
  let from = 0;
  const add = (piece: InlineNode) => {
    last.insertAfter(piece);
    last = piece;
  };
  reBareEmail.lastIndex = 0;
  for (let m = reBareEmail.exec(s); m !== null; m = reBareEmail.exec(s)) {
    // GFM: an address ending in "-" or "_" is not a link at all.
    if (/[-_]$/.test(m[0])) continue;
    if (m.index > from) add(text(s.slice(from, m.index)));
    const link = new InlineNode("link");
    link.destination = normalizeUri(`mailto:${m[0]}`);
    link.append(text(m[0]));
    add(link);
    from = m.index + m[0].length;
  }
  if (last === node) return node;
  if (from < s.length) add(text(s.slice(from)));
  node.unlink(); // its text now lives in the pieces after it
  return last;
}

export class InlineParser {
  private subject = "";
  private pos = 0;
  private delimiters: Delimiter | null = null;
  private brackets: Bracket | null = null;
  /** Backtick run lengths with no closing run after the recorded position. */
  private noCloser = new Map<number, number>();

  constructor(private refmap: RefMap) {}

  /** Parses a paragraph, heading or table cell into children of `block`. */
  parse(content: string, block: InlineNode): void {
    this.subject = trimSpace(content);
    this.pos = 0;
    this.delimiters = null;
    this.brackets = null;
    this.noCloser = new Map();
    while (this.parseInline(block)) {
      // keep going
    }
    this.processEmphasis(null);
    linkifyEmails(block);
  }

  private peek(): number {
    return this.pos < this.subject.length ? this.subject.charCodeAt(this.pos) : -1;
  }

  private match(re: RegExp): string | null {
    const m = re.exec(this.subject.slice(this.pos));
    if (m === null) return null;
    this.pos += m.index + m[0].length;
    return m[0];
  }

  private spnl(): true {
    this.match(reSpnl);
    return true;
  }

  private parseInline(block: InlineNode): boolean {
    const c = this.peek();
    if (c === -1) return false;
    let res = false;
    switch (c) {
      case C_NEWLINE:
        res = this.parseNewline(block);
        break;
      case C_BACKSLASH:
        res = this.parseBackslash(block);
        break;
      case C_BACKTICK:
        res = this.parseBackticks(block);
        break;
      case C_ASTERISK:
      case C_UNDERSCORE:
      case C_TILDE:
        res = this.handleDelim(c, block);
        break;
      case C_OPEN_BRACKET:
        res = this.parseOpenBracket(block);
        break;
      case C_BANG:
        res = this.parseBang(block);
        break;
      case C_CLOSE_BRACKET:
        res = this.parseCloseBracket(block);
        break;
      case C_LESSTHAN:
        res = this.parseAutolink(block);
        break;
      case C_AMPERSAND:
        res = this.parseEntity(block);
        break;
      default:
        res = this.parseBareUrl(block) || this.parseString(block);
    }
    if (!res) {
      this.pos += 1;
      block.append(text(String.fromCharCode(c)));
    }
    return true;
  }

  private parseNewline(block: InlineNode): boolean {
    this.pos += 1;
    const lastc = block.last;
    if (lastc && lastc.type === "text" && lastc.literal.endsWith(" ")) {
      const hard = lastc.literal.endsWith("  ");
      let end = lastc.literal.length;
      while (end > 0 && lastc.literal[end - 1] === " ") end--;
      lastc.literal = lastc.literal.slice(0, end);
      block.append(new InlineNode(hard ? "linebreak" : "softbreak"));
    } else {
      block.append(new InlineNode("softbreak"));
    }
    this.match(reInitialSpace);
    return true;
  }

  private parseBackslash(block: InlineNode): boolean {
    this.pos += 1;
    if (this.peek() === C_NEWLINE) {
      this.pos += 1;
      block.append(new InlineNode("linebreak"));
    } else if (reEscapable.test(this.subject.charAt(this.pos))) {
      block.append(text(this.subject.charAt(this.pos)));
      this.pos += 1;
    } else {
      block.append(text("\\"));
    }
    return true;
  }

  private parseBackticks(block: InlineNode): boolean {
    const ticks = this.match(/^`+/);
    if (ticks === null) return false;
    const afterOpen = this.pos;
    const known = this.noCloser.get(ticks.length);
    if (known === undefined || afterOpen < known) {
      let matched: string | null;
      // biome-ignore lint/suspicious/noAssignInExpressions: scanning loop
      while ((matched = this.match(/`+/)) !== null) {
        if (matched === ticks) {
          let contents = this.subject.slice(afterOpen, this.pos - ticks.length).replace(/\n/g, " ");
          // One space on each side is stripped, unless the span is all spaces.
          if (/[^ ]/.test(contents) && contents[0] === " " && contents.endsWith(" ")) {
            contents = contents.slice(1, -1);
          }
          block.append(new InlineNode("code", contents));
          return true;
        }
      }
      this.noCloser.set(ticks.length, afterOpen);
    }
    this.pos = afterOpen;
    block.append(text(ticks));
    return true;
  }

  /** Scans a run of *, _ or ~ and works out whether it can open or close emphasis. */
  private scanDelims(cc: number): { numdelims: number; canOpen: boolean; canClose: boolean } {
    const start = this.pos;
    let numdelims = 0;
    while (this.peek() === cc) {
      numdelims++;
      this.pos++;
    }
    const before = charBefore(this.subject, start);
    const after = charAt(this.subject, this.pos);
    const afterWs = reUnicodeWhitespace.test(after);
    const afterPunct = rePunctuation.test(after);
    const beforeWs = reUnicodeWhitespace.test(before);
    const beforePunct = rePunctuation.test(before);
    const leftFlanking = !afterWs && (!afterPunct || beforeWs || beforePunct);
    const rightFlanking = !beforeWs && (!beforePunct || afterWs || afterPunct);
    let canOpen: boolean;
    let canClose: boolean;
    if (cc === C_UNDERSCORE) {
      canOpen = leftFlanking && (!rightFlanking || beforePunct);
      canClose = rightFlanking && (!leftFlanking || afterPunct);
    } else {
      canOpen = leftFlanking;
      canClose = rightFlanking;
    }
    this.pos = start;
    return { numdelims, canOpen, canClose };
  }

  private handleDelim(cc: number, block: InlineNode): boolean {
    const res = this.scanDelims(cc);
    const start = this.pos;
    this.pos += res.numdelims;
    const node = text(this.subject.slice(start, this.pos));
    block.append(node);
    // GFM strikethrough uses one or two tildes; longer runs are plain text.
    if (cc === C_TILDE && res.numdelims > 2) return true;
    if (res.canOpen || res.canClose) {
      this.delimiters = {
        cc,
        numdelims: res.numdelims,
        origdelims: res.numdelims,
        node,
        previous: this.delimiters,
        next: null,
        canOpen: res.canOpen,
        canClose: res.canClose,
      };
      if (this.delimiters.previous) this.delimiters.previous.next = this.delimiters;
    }
    return true;
  }

  private removeDelimiter(delim: Delimiter): void {
    if (delim.previous !== null) delim.previous.next = delim.next;
    if (delim.next === null) this.delimiters = delim.previous;
    else delim.next.previous = delim.previous;
  }

  private processEmphasis(stackBottom: Delimiter | null): void {
    // Lower bounds for the opener search, per delimiter kind (CommonMark's openers_bottom).
    const openersBottom: (Delimiter | null)[] = new Array(17).fill(stackBottom);
    let closer = this.delimiters;
    while (closer !== null && closer.previous !== stackBottom) closer = closer.previous;

    while (closer !== null) {
      if (!closer.canClose) {
        closer = closer.next;
        continue;
      }
      const cc = closer.cc;
      let bottomIndex: number;
      if (cc === C_TILDE) bottomIndex = 14 + closer.numdelims;
      else
        bottomIndex =
          (cc === C_UNDERSCORE ? 2 : 8) + (closer.canOpen ? 3 : 0) + (closer.origdelims % 3);

      let opener = closer.previous;
      let found = false;
      while (opener !== null && opener !== stackBottom && opener !== openersBottom[bottomIndex]) {
        if (cc === C_TILDE) {
          if (opener.cc === C_TILDE && opener.canOpen && opener.numdelims === closer.numdelims) {
            found = true;
            break;
          }
        } else {
          const oddMatch =
            (closer.canOpen || opener.canClose) &&
            closer.origdelims % 3 !== 0 &&
            (opener.origdelims + closer.origdelims) % 3 === 0;
          if (opener.cc === cc && opener.canOpen && !oddMatch) {
            found = true;
            break;
          }
        }
        opener = opener.previous;
      }

      const oldCloser = closer;
      if (found && opener) {
        const use =
          cc === C_TILDE
            ? closer.numdelims
            : closer.numdelims >= 2 && opener.numdelims >= 2
              ? 2
              : 1;
        const openerNode = opener.node;
        const closerNode = closer.node;
        opener.numdelims -= use;
        closer.numdelims -= use;
        openerNode.literal = openerNode.literal.slice(0, openerNode.literal.length - use);
        closerNode.literal = closerNode.literal.slice(0, closerNode.literal.length - use);
        const wrap = new InlineNode(cc === C_TILDE ? "del" : use === 1 ? "emph" : "strong");
        let tmp = openerNode.next;
        while (tmp && tmp !== closerNode) {
          const next = tmp.next;
          wrap.append(tmp);
          tmp = next;
        }
        openerNode.insertAfter(wrap);
        // Delimiters between opener and closer can no longer match anything.
        if (opener.next !== closer) {
          opener.next = closer;
          closer.previous = opener;
        }
        if (opener.numdelims === 0) {
          openerNode.unlink();
          this.removeDelimiter(opener);
        }
        if (closer.numdelims === 0) {
          closerNode.unlink();
          const next = closer.next;
          this.removeDelimiter(closer);
          closer = next;
        }
      } else {
        closer = closer.next;
        openersBottom[bottomIndex] = oldCloser.previous;
        if (!oldCloser.canOpen) this.removeDelimiter(oldCloser);
      }
    }

    while (this.delimiters !== null && this.delimiters !== stackBottom) {
      this.removeDelimiter(this.delimiters);
    }
  }

  private addBracket(node: InlineNode, index: number, image: boolean): void {
    if (this.brackets !== null) this.brackets.bracketAfter = true;
    this.brackets = {
      node,
      previous: this.brackets,
      previousDelimiter: this.delimiters,
      index,
      image,
      active: true,
      bracketAfter: false,
    };
  }

  private parseOpenBracket(block: InlineNode): boolean {
    const start = this.pos;
    this.pos += 1;
    const node = text("[");
    block.append(node);
    this.addBracket(node, start, false);
    return true;
  }

  private parseBang(block: InlineNode): boolean {
    const start = this.pos;
    this.pos += 1;
    if (this.peek() === C_OPEN_BRACKET) {
      this.pos += 1;
      const node = text("![");
      block.append(node);
      this.addBracket(node, start + 1, true);
    } else {
      block.append(text("!"));
    }
    return true;
  }

  /** Parses a link destination at pos; returns null when there is none. */
  parseLinkDestination(): string | null {
    const braced = this.match(reLinkDestinationBraces);
    if (braced !== null) return normalizeUri(unescapeString(braced.slice(1, -1)));
    if (this.peek() === C_LESSTHAN) return null;
    const save = this.pos;
    let open = 0;
    let c = this.peek();
    while (c !== -1) {
      if (c === C_BACKSLASH && reEscapable.test(this.subject.charAt(this.pos + 1))) {
        this.pos += 2;
      } else if (c === C_OPEN_PAREN) {
        this.pos += 1;
        open += 1;
        if (open > MAX_PARENS) return null;
      } else if (c === C_CLOSE_PAREN) {
        if (open < 1) break;
        this.pos += 1;
        open -= 1;
      } else if (reWhitespaceChar.test(String.fromCharCode(c)) || c < 0x20 || c === 0x7f) {
        break;
      } else {
        this.pos += 1;
      }
      c = this.peek();
    }
    if (this.pos === save && c !== C_CLOSE_PAREN) return null;
    if (open !== 0) return null;
    return normalizeUri(unescapeString(this.subject.slice(save, this.pos)));
  }

  private parseLinkTitle(): string | null {
    const title = this.match(reLinkTitle);
    return title === null ? null : unescapeString(title.slice(1, -1));
  }

  private parseLinkLabel(): number {
    const m = this.match(reLinkLabel);
    return m === null || m.length > 1001 ? 0 : m.length;
  }

  private parseCloseBracket(block: InlineNode): boolean {
    this.pos += 1;
    const start = this.pos;
    let opener = this.brackets;
    if (opener === null) {
      block.append(text("]"));
      return true;
    }
    if (!opener.active) {
      block.append(text("]"));
      this.brackets = opener.previous;
      return true;
    }
    const isImage = opener.image;
    const save = this.pos;
    let dest: string | null = null;
    let title: string | null = null;
    let matched = false;

    // Inline link: [text](dest "title")
    if (this.peek() === C_OPEN_PAREN) {
      this.pos++;
      this.spnl();
      dest = this.parseLinkDestination();
      if (dest !== null) {
        this.spnl();
        if (reWhitespaceChar.test(this.subject.charAt(this.pos - 1))) {
          title = this.parseLinkTitle();
        }
        this.spnl();
        if (this.peek() === C_CLOSE_PAREN) {
          this.pos += 1;
          matched = true;
        }
      }
      if (!matched) this.pos = save;
    }

    // Reference link: [text][label], [label][] or [label]
    if (!matched) {
      const beforeLabel = this.pos;
      const n = this.parseLinkLabel();
      let reflabel = "";
      if (n > 2) reflabel = this.subject.slice(beforeLabel, beforeLabel + n);
      else if (!opener.bracketAfter) reflabel = this.subject.slice(opener.index, start);
      if (n === 0) this.pos = save;
      if (reflabel) {
        const ref = this.refmap.get(normalizeReference(reflabel));
        if (ref) {
          dest = ref.destination;
          title = ref.title;
          matched = true;
        }
      }
    }

    if (!matched) {
      this.brackets = opener.previous;
      this.pos = start;
      block.append(text("]"));
      return true;
    }

    const node = new InlineNode(isImage ? "image" : "link");
    node.destination = dest ?? "";
    node.title = title ?? "";
    let tmp = opener.node.next;
    while (tmp) {
      const next = tmp.next;
      node.append(tmp);
      tmp = next;
    }
    block.append(node);
    this.processEmphasis(opener.previousDelimiter);
    this.brackets = opener.previous;
    opener.node.unlink();
    // No links inside links: earlier [ openers can no longer make a link.
    if (!isImage) {
      opener = this.brackets;
      while (opener !== null) {
        if (!opener.image) {
          if (!opener.active) break; // everything below was switched off already
          opener.active = false;
        }
        opener = opener.previous;
      }
    }
    return true;
  }

  private parseAutolink(block: InlineNode): boolean {
    let m = this.match(reEmailAutolink);
    if (m !== null) {
      const addr = m.slice(1, -1);
      const node = new InlineNode("link");
      node.destination = normalizeUri(`mailto:${addr}`);
      node.append(text(addr));
      block.append(node);
      return true;
    }
    m = this.match(reAutolink);
    if (m !== null) {
      const dest = m.slice(1, -1);
      const node = new InlineNode("link");
      node.destination = normalizeUri(dest);
      node.append(text(dest));
      block.append(node);
      return true;
    }
    return false;
  }

  private parseEntity(block: InlineNode): boolean {
    const m = this.match(reEntityHere);
    if (m === null) return false;
    block.append(text(decodeEntity(m)));
    return true;
  }

  /**
   * GFM extended autolink: http://, https:// or www. after a space, the start of the
   * text or one of * _ ~ ( — trailing punctuation and an unbalanced ")" stay outside.
   */
  private parseBareUrl(block: InlineNode): boolean {
    const c = this.peek();
    if (!"hHwWfF".includes(String.fromCharCode(c))) return false;
    // As in cmark-gfm: no bare URLs inside link text, where "](" would be swallowed.
    if (this.brackets !== null) return false;
    const before = charBefore(this.subject, this.pos);
    if (!/[\s*_~(]/.test(before)) return false;
    const m = reBareUrl.exec(this.subject.slice(this.pos));
    if (m === null) return false;
    let url = m[0];
    // The last two domain labels may not contain "_".
    const host = url.replace(/^(?:https?:\/\/|ftp:\/\/)?/i, "").split(/[/?#:]/)[0];
    if (/_/.test(host.split(".").slice(-2).join("."))) return false;
    for (;;) {
      let end = url.length;
      while (end > 0 && TRAILING_PUNCT.includes(url[end - 1])) end--;
      let next = url.slice(0, end);
      if (next.endsWith(")")) {
        const opens = (next.match(/\(/g) ?? []).length;
        const closes = (next.match(/\)/g) ?? []).length;
        if (closes > opens) next = next.slice(0, -1);
      }
      const entity = /&[a-z0-9]+;$/i.exec(next);
      if (entity) next = next.slice(0, entity.index);
      if (next === url) break;
      url = next;
    }
    this.pos += url.length;
    const node = new InlineNode("link");
    node.destination = normalizeUri(/^www\./i.test(url) ? `http://${url}` : url);
    node.append(text(url));
    block.append(node);
    return true;
  }

  private parseString(block: InlineNode): boolean {
    const rest = this.subject.slice(this.pos);
    const m = reMain.exec(rest);
    if (m === null) return false;
    let s = m[0];
    // Stop before a bare URL so the next round can turn it into a link.
    reBareUrlStart.lastIndex = 1;
    let hit = reBareUrlStart.exec(s);
    while (hit !== null && !/[\s*_~(]/.test(s[hit.index - 1])) hit = reBareUrlStart.exec(s);
    if (hit !== null) s = s.slice(0, hit.index);
    this.pos += s.length;
    block.append(text(s));
    return true;
  }

  /**
   * Parses a link reference definition at the start of `s` and stores it in the map.
   * Returns the number of characters it used, or 0 when `s` does not start with one.
   */
  parseReference(s: string): number {
    this.subject = s;
    this.pos = 0;
    const n = this.parseLinkLabel();
    if (n === 0) return 0;
    const rawlabel = s.slice(0, n);
    if (this.peek() !== C_COLON) return 0;
    this.pos++;
    this.spnl();
    const dest = this.parseLinkDestination();
    if (dest === null) return 0;
    const beforeTitle = this.pos;
    this.spnl();
    let title: string | null = null;
    if (this.pos !== beforeTitle) title = this.parseLinkTitle();
    if (title === null) this.pos = beforeTitle;
    let atLineEnd = true;
    if (this.match(reSpaceAtEndOfLine) === null) {
      if (title === null) {
        atLineEnd = false;
      } else {
        title = null;
        this.pos = beforeTitle;
        atLineEnd = this.match(reSpaceAtEndOfLine) !== null;
      }
    }
    if (!atLineEnd) return 0;
    const key = normalizeReference(rawlabel);
    if (key === "") return 0;
    if (!this.refmap.has(key)) this.refmap.set(key, { destination: dest, title: title ?? "" });
    return this.pos;
  }
}
