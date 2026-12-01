/**
 * Client-side PDF merger.
 *
 * Parses each source PDF into an object graph, copies the reachable objects of every page
 * into a fresh document with renumbered references, and writes a new file with a classic
 * cross-reference table. Content streams are copied byte-for-byte with their original
 * filters, so nothing is re-encoded and quality is untouched.
 *
 * Inflation is injected rather than implemented: the caller passes a function backed by the
 * browser's DecompressionStream. It is only needed to read object streams (PDF 1.5+), never
 * to write output. Reading is the shared core of the PDF tools (pdf/_pdf-lib.ts).
 */

import {
  INHERITABLE,
  LETTER_MEDIABOX,
  NULL_VAL,
  type PRef,
  type PVal,
  type PdfDocument,
  type PdfInflate,
  UNREADABLE_PARTS,
  dictOf,
  encodeLatin1,
  isDelim,
  nameOf,
  parseDocument,
} from "../pdf/_pdf-lib.js";

export type { PdfInflate };

export interface PdfFileInput {
  name: string;
  data: Uint8Array;
}

export interface PdfInfo {
  ok: boolean;
  error?: string;
  pageCount: number;
}

export interface PdfMergeResult {
  ok: boolean;
  error?: string;
  bytes: Uint8Array;
  pageCount: number;
  fileCount: number;
  sizeBytes: number;
}

/* ------------------------------------------------------------------ *
 * Writer
 * ------------------------------------------------------------------ */

class ByteWriter {
  private chunks: Uint8Array[] = [];
  private size = 0;

  get length(): number {
    return this.size;
  }

  bytes(data: Uint8Array): void {
    this.chunks.push(data);
    this.size += data.length;
  }

  text(s: string): void {
    this.bytes(encodeLatin1(s));
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.size);
    let at = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  }
}

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (Number.isInteger(n)) return String(n);
  const s = n.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
}

function encodeName(name: string): string {
  let out = "";
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c < 0x21 || c > 0x7e || isDelim(c) || c === 0x23) {
      out += `#${c.toString(16).padStart(2, "0")}`;
    } else {
      out += name[i];
    }
  }
  return out;
}

function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

function writeValue(w: ByteWriter, v: PVal): void {
  switch (v.k) {
    case "num":
      w.text(fmtNum(v.v));
      return;
    case "bool":
      w.text(v.v ? "true" : "false");
      return;
    case "null":
      w.text("null");
      return;
    case "name":
      w.text(`/${encodeName(v.v)}`);
      return;
    case "str":
      // Hex strings round-trip any byte sequence without escaping rules to get wrong.
      w.text(`<${toHex(v.v)}>`);
      return;
    case "ref":
      w.text(`${v.n} 0 R`);
      return;
    case "arr": {
      w.text("[");
      v.v.forEach((item, i) => {
        if (i > 0) w.text(" ");
        writeValue(w, item);
      });
      w.text("]");
      return;
    }
    case "dict": {
      w.text("<<");
      for (const [key, value] of v.v) {
        w.text(`/${encodeName(key)} `);
        writeValue(w, value);
        w.text(" ");
      }
      w.text(">>");
      return;
    }
    case "stream": {
      const dict = new Map(v.d.v);
      dict.set("Length", { k: "num", v: v.raw.length });
      writeValue(w, { k: "dict", v: dict });
      w.text("\nstream\n");
      w.bytes(v.raw);
      w.text("\nendstream");
      return;
    }
  }
}

function serialize(objects: Array<PVal | null>): Uint8Array {
  const w = new ByteWriter();
  w.text("%PDF-1.7\n");
  w.bytes(Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const offsets: number[] = [];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(w.length);
    w.text(`${i + 1} 0 obj\n`);
    writeValue(w, objects[i] ?? NULL_VAL);
    w.text("\nendobj\n");
  }

  const xrefAt = w.length;
  const size = objects.length + 1;
  w.text("xref\n");
  w.text(`0 ${size}\n`);
  w.text("0000000000 65535 f \n");
  for (const offset of offsets) {
    w.text(`${String(offset).padStart(10, "0")} 00000 n \n`);
  }

  w.text("trailer\n");
  w.text(`<</Size ${size} /Root 1 0 R>>\n`);
  w.text(`startxref\n${xrefAt}\n%%EOF\n`);

  return w.toUint8Array();
}

/* ------------------------------------------------------------------ *
 * Merge
 * ------------------------------------------------------------------ */

const CATALOG_OBJ = 1;
const PAGES_OBJ = 2;

function mergeDocuments(docs: PdfDocument[]): Uint8Array {
  const objects: Array<PVal | null> = [null, null]; // reserve the catalog and the page-tree root
  const pageRefs: PRef[] = [];

  const alloc = (): number => {
    objects.push(null);
    return objects.length;
  };

  for (const doc of docs) {
    const map = new Map<number, number>();

    // Page numbers are reserved up front so that links and annotations pointing back at a page
    // resolve to the very same object we emit into the merged page tree.
    for (const page of doc.pages) map.set(page.num, alloc());

    function copyRef(oldNum: number): number | null {
      const known = map.get(oldNum);
      if (known !== undefined) return known;

      const src = doc.objects.get(oldNum);
      if (src === undefined) {
        if (doc.lostObjects) throw new Error(UNREADABLE_PARTS);
        return null;
      }

      const type = nameOf(dictOf(src), "Type");
      // The source page tree and catalog are replaced wholesale; never drag them across.
      if (type === "Pages" || type === "Catalog") return null;

      const newNum = alloc();
      map.set(oldNum, newNum);
      objects[newNum - 1] = copyValue(src, 0);
      return newNum;
    }

    function copyValue(v: PVal, depth: number): PVal {
      if (depth > 96) return NULL_VAL;
      switch (v.k) {
        case "ref": {
          const mapped = copyRef(v.n);
          return mapped === null ? NULL_VAL : { k: "ref", n: mapped };
        }
        case "arr":
          return { k: "arr", v: v.v.map((item) => copyValue(item, depth + 1)) };
        case "dict": {
          const out = new Map<string, PVal>();
          for (const [key, value] of v.v) out.set(key, copyValue(value, depth + 1));
          return { k: "dict", v: out };
        }
        case "stream": {
          const out = new Map<string, PVal>();
          for (const [key, value] of v.d.v) out.set(key, copyValue(value, depth + 1));
          return { k: "stream", d: { k: "dict", v: out }, raw: v.raw };
        }
        default:
          return v;
      }
    }

    for (const page of doc.pages) {
      const newNum = map.get(page.num);
      if (newNum === undefined) continue;

      const dict = new Map<string, PVal>();
      for (const [key, value] of page.dict.v) {
        if (key === "Parent") continue; // rewritten below to point at the merged tree
        dict.set(key, copyValue(value, 0));
      }
      for (const key of INHERITABLE) {
        const inherited = page.inherited.get(key);
        if (!dict.has(key) && inherited !== undefined) dict.set(key, copyValue(inherited, 0));
      }

      dict.set("Type", { k: "name", v: "Page" });
      dict.set("Parent", { k: "ref", n: PAGES_OBJ });
      if (!dict.has("MediaBox")) dict.set("MediaBox", LETTER_MEDIABOX);

      objects[newNum - 1] = { k: "dict", v: dict };
      pageRefs.push({ k: "ref", n: newNum });
    }
  }

  const catalog = new Map<string, PVal>();
  catalog.set("Type", { k: "name", v: "Catalog" });
  catalog.set("Pages", { k: "ref", n: PAGES_OBJ });
  objects[CATALOG_OBJ - 1] = { k: "dict", v: catalog };

  const pagesRoot = new Map<string, PVal>();
  pagesRoot.set("Type", { k: "name", v: "Pages" });
  pagesRoot.set("Kids", { k: "arr", v: pageRefs });
  pagesRoot.set("Count", { k: "num", v: pageRefs.length });
  objects[PAGES_OBJ - 1] = { k: "dict", v: pagesRoot };

  return serialize(objects);
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

/** Reads a single PDF and reports how many pages it has. */
export async function readPdfInfo(data: Uint8Array, inflate: PdfInflate): Promise<PdfInfo> {
  if (!data || data.length === 0) return { ok: false, error: "empty file", pageCount: 0 };

  try {
    const { doc, error } = await parseDocument(data, inflate);
    if (!doc) return { ok: false, error: error ?? "could not read this PDF", pageCount: 0 };
    return { ok: true, pageCount: doc.pages.length };
  } catch {
    return { ok: false, error: "could not read this PDF", pageCount: 0 };
  }
}

/**
 * Merges PDFs in the order given. Pages keep their original size, rotation, and content;
 * bookmarks, form fields, and named destinations are not carried over.
 */
export async function mergePdfs(
  files: PdfFileInput[],
  inflate: PdfInflate,
): Promise<PdfMergeResult> {
  const empty: PdfMergeResult = {
    ok: false,
    bytes: new Uint8Array(0),
    pageCount: 0,
    fileCount: 0,
    sizeBytes: 0,
  };

  if (!files || files.length === 0) {
    return { ...empty, error: "add at least one PDF" };
  }

  const docs: PdfDocument[] = [];
  for (const file of files) {
    let parsed: { doc: PdfDocument | null; error?: string };
    try {
      parsed = await parseDocument(file.data, inflate);
    } catch {
      parsed = { doc: null, error: "could not be read" };
    }
    if (!parsed.doc) {
      return { ...empty, error: `${file.name}: ${parsed.error ?? "could not be read"}` };
    }
    docs.push(parsed.doc);
  }

  let bytes: Uint8Array;
  try {
    bytes = mergeDocuments(docs);
  } catch {
    return { ...empty, error: "merge failed — one of the files may be malformed" };
  }

  return {
    ok: true,
    bytes,
    pageCount: docs.reduce((sum, d) => sum + d.pages.length, 0),
    fileCount: docs.length,
    sizeBytes: bytes.length,
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
