/** Decoding of a plain-text file that says nothing about its encoding. */

/** Letters of Windows-1251 above ASCII; in Windows-1252 almost all of them are letters too. */
const isHighLetter = (b: number) => b >= 0xc0 || b === 0xa8 || b === 0xb8;
const isAsciiLetter = (b: number) => (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a);

/**
 * Tells Windows-1251 from Windows-1252 by how the letters above ASCII stand: a Russian word is
 * made of nothing else ("Привет"), while a Western one has one or two of them among ASCII
 * letters ("café"). Null when there is nothing to judge by.
 */
export function guessWindows(bytes: Uint8Array): "windows-1251" | "windows-1252" | null {
  let russian = 0;
  let western = 0;
  for (let i = 0; i < bytes.length; ) {
    let high = 0;
    let ascii = 0;
    while (i < bytes.length && (isHighLetter(bytes[i]) || isAsciiLetter(bytes[i]))) {
      if (isAsciiLetter(bytes[i])) ascii++;
      else high++;
      i++;
    }
    if (high && ascii) western += high;
    // One letter on its own is "и" as well as "à".
    else if (high > 1) russian += high;
    i++;
  }
  if (russian === western) return null;
  return russian > western ? "windows-1251" : "windows-1252";
}

/**
 * 0x80–0x9F of Windows-1252 as the WHATWG Encoding Standard maps them; the five bytes it leaves
 * undefined stay C1 controls. Browsers decode these bytes as the characters below, while some
 * Node releases decode "windows-1252" as Latin-1 and give C1 controls for all 32.
 */
const CP1252_80 =
  "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f" +
  "\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";

/** Windows-1252 text as browsers read it, whatever the runtime's own decoder does. */
export function decodeWindows1252(bytes: Uint8Array): string {
  const parts: string[] = [];
  const units = new Array<number>(Math.min(bytes.length, 8192));
  for (let start = 0; start < bytes.length; start += 8192) {
    const end = Math.min(bytes.length, start + 8192);
    units.length = end - start;
    for (let i = start; i < end; i++) {
      const b = bytes[i];
      units[i - start] = b >= 0x80 && b < 0xa0 ? CP1252_80.charCodeAt(b - 0x80) : b;
    }
    parts.push(String.fromCharCode(...units));
  }
  return parts.join("");
}

/** Text in an old Windows code page; Windows-1252 by its table (see {@link decodeWindows1252}). */
export function decodeWindows(
  bytes: Uint8Array,
  encoding: "windows-1251" | "windows-1252",
): string {
  return encoding === "windows-1252"
    ? decodeWindows1252(bytes)
    : new TextDecoder(encoding).decode(bytes);
}

/** UTF-8, UTF-16 with a mark, or the old Windows encoding the bytes look like. */
export function decodeTextBytes(
  bytes: Uint8Array,
  fallback: "windows-1251" | "windows-1252",
): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return decodeWindows(bytes, guessWindows(bytes) ?? fallback);
  }
}
