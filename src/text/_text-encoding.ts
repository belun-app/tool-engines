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
    return new TextDecoder(guessWindows(bytes) ?? fallback).decode(bytes);
  }
}
