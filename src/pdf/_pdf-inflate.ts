/**
 * zlib data (RFC 1950, DEFLATE of RFC 1951) inflated in JavaScript, for the Flate streams the
 * platform's inflater refuses: a stream cut before its last block or its checksum, or followed by
 * junk. Other PDF readers (MuPDF, Python's zlib) keep what such a stream holds; so does this one.
 * The platform's inflater stays the first choice (`decodeFilters`): it is faster, and this one is
 * only loaded when it fails.
 */

/** No stream inflates to more than this here (a picture of 50 million pixels of four bytes). */
export const INFLATE_MAX_BYTES = 256 * 2 ** 20;

/** The data ended before the last block did. */
class Truncated extends Error {}
/** The data is not DEFLATE. */
class Corrupt extends Error {}

const LEN_BASE = Uint16Array.from([
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
]);
const LEN_EXTRA = Uint8Array.from([
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
]);
const DIST_BASE = Uint16Array.from([
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
]);
const DIST_EXTRA = Uint8Array.from([
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
]);
/** The order the code lengths of the code-length code come in. */
const CL_ORDER = Uint8Array.from([
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
]);

/**
 * A canonical Huffman code as a lookup table indexed by the next `bits` bits of the input (least
 * significant first): an entry is symbol << 4 | code length, 0 where no code starts.
 */
interface Code {
  lut: Int32Array;
  bits: number;
}

function buildCode(lengths: Uint8Array, n: number): Code {
  const count = new Uint16Array(16);
  let bits = 0;
  for (let i = 0; i < n; i++) {
    count[lengths[i]]++;
    if (lengths[i] > bits) bits = lengths[i];
  }
  count[0] = 0;
  // Over-subscribed lengths are no code; incomplete ones are allowed (a single distance code).
  let left = 1;
  for (let len = 1; len <= 15; len++) {
    left = (left << 1) - count[len];
    if (left < 0) throw new Corrupt("over-subscribed code");
  }
  const next = new Uint16Array(16);
  for (let len = 1, code = 0; len <= 15; len++) {
    code = (code + count[len - 1]) << 1;
    next[len] = code;
  }
  const lut = new Int32Array(1 << Math.max(1, bits));
  for (let sym = 0; sym < n; sym++) {
    const len = lengths[sym];
    if (len === 0) continue;
    const code = next[len]++;
    let rev = 0;
    for (let i = 0; i < len; i++) rev |= ((code >> i) & 1) << (len - 1 - i);
    for (let k = rev; k < lut.length; k += 1 << len) lut[k] = (sym << 4) | len;
  }
  return { lut, bits: Math.max(1, bits) };
}

const FIXED = (() => {
  const lit = new Uint8Array(288);
  lit.fill(8, 0, 144);
  lit.fill(9, 144, 256);
  lit.fill(7, 256, 280);
  lit.fill(8, 280, 288);
  const dist = new Uint8Array(30).fill(5);
  return { lit: buildCode(lit, 288), dist: buildCode(dist, 30) };
})();

class Inflater {
  private pos: number;
  private bitBuf = 0;
  private bitCount = 0;
  out: Uint8Array;
  length = 0;

  constructor(
    private readonly input: Uint8Array,
    start: number,
  ) {
    this.pos = start;
    this.out = new Uint8Array(Math.min(INFLATE_MAX_BYTES, Math.max(1024, input.length * 4)));
  }

  /** Loads bytes until `n` bits are held or the input ends. */
  private fill(n: number): void {
    while (this.bitCount < n && this.pos < this.input.length) {
      this.bitBuf |= this.input[this.pos++] << this.bitCount;
      this.bitCount += 8;
    }
  }

  private bitsOf(n: number): number {
    if (n === 0) return 0;
    this.fill(n);
    if (this.bitCount < n) throw new Truncated();
    const v = this.bitBuf & ((1 << n) - 1);
    this.bitBuf >>>= n;
    this.bitCount -= n;
    return v;
  }

  private symbol(code: Code): number {
    this.fill(code.bits);
    const e = code.lut[this.bitBuf & ((1 << code.bits) - 1)];
    const len = e & 15;
    if (len === 0 || len > this.bitCount) {
      if (this.bitCount < code.bits) throw new Truncated();
      throw new Corrupt("no such code");
    }
    this.bitBuf >>>= len;
    this.bitCount -= len;
    return e >> 4;
  }

  private room(n: number): void {
    if (this.length + n <= this.out.length) return;
    if (this.length + n > INFLATE_MAX_BYTES) throw new Corrupt("too large");
    let size = this.out.length * 2;
    while (size < this.length + n) size *= 2;
    const grown = new Uint8Array(Math.min(INFLATE_MAX_BYTES, size));
    grown.set(this.out.subarray(0, this.length));
    this.out = grown;
  }

  private stored(): void {
    // Drop the bits left in the byte, then read LEN and NLEN.
    this.bitsOf(this.bitCount & 7);
    const len = this.bitsOf(16);
    const nlen = this.bitsOf(16);
    if ((len ^ nlen) !== 0xffff) throw new Corrupt("stored length");
    this.room(len);
    let n = 0;
    // Whole bytes may still sit in the bit buffer.
    while (n < len && this.bitCount >= 8) {
      this.out[this.length++] = this.bitBuf & 0xff;
      this.bitBuf >>>= 8;
      this.bitCount -= 8;
      n++;
    }
    const take = Math.min(len - n, this.input.length - this.pos);
    this.out.set(this.input.subarray(this.pos, this.pos + take), this.length);
    this.length += take;
    this.pos += take;
    if (n + take < len) throw new Truncated();
  }

  private dynamicCodes(): { lit: Code; dist: Code } {
    const hlit = this.bitsOf(5) + 257;
    const hdist = this.bitsOf(5) + 1;
    const hclen = this.bitsOf(4) + 4;
    if (hlit > 286 || hdist > 30) throw new Corrupt("code counts");
    const cl = new Uint8Array(19);
    for (let i = 0; i < hclen; i++) cl[CL_ORDER[i]] = this.bitsOf(3);
    const clCode = buildCode(cl, 19);
    const lengths = new Uint8Array(hlit + hdist);
    for (let i = 0; i < hlit + hdist; ) {
      const sym = this.symbol(clCode);
      if (sym < 16) lengths[i++] = sym;
      else {
        let repeat: number;
        let value = 0;
        if (sym === 16) {
          if (i === 0) throw new Corrupt("repeat with no length");
          value = lengths[i - 1];
          repeat = 3 + this.bitsOf(2);
        } else if (sym === 17) repeat = 3 + this.bitsOf(3);
        else repeat = 11 + this.bitsOf(7);
        if (i + repeat > hlit + hdist) throw new Corrupt("too many lengths");
        lengths.fill(value, i, i + repeat);
        i += repeat;
      }
    }
    if (lengths[256] === 0) throw new Corrupt("no end-of-block code");
    return { lit: buildCode(lengths, hlit), dist: buildCode(lengths.subarray(hlit), hdist) };
  }

  private codes(lit: Code, dist: Code): void {
    for (;;) {
      const sym = this.symbol(lit);
      if (sym < 256) {
        this.room(1);
        this.out[this.length++] = sym;
      } else if (sym === 256) return;
      else {
        const l = sym - 257;
        if (l >= 29) throw new Corrupt("length code");
        const len = LEN_BASE[l] + this.bitsOf(LEN_EXTRA[l]);
        const d = this.symbol(dist);
        if (d >= 30) throw new Corrupt("distance code");
        const back = DIST_BASE[d] + this.bitsOf(DIST_EXTRA[d]);
        if (back > this.length) throw new Corrupt("distance too far");
        this.room(len);
        const out = this.out;
        for (let i = 0, from = this.length - back; i < len; i++) out[this.length++] = out[from + i];
      }
    }
  }

  /** Inflates block after block; true when the last block ended. */
  run(): boolean {
    let last = 0;
    do {
      last = this.bitsOf(1);
      const type = this.bitsOf(2);
      if (type === 0) this.stored();
      else if (type === 1) this.codes(FIXED.lit, FIXED.dist);
      else if (type === 2) {
        const { lit, dist } = this.dynamicCodes();
        this.codes(lit, dist);
      } else throw new Corrupt("block type 3");
    } while (!last);
    return true;
  }
}

/** A zlib header: deflate method, a window of at most 32 KB, its check, no preset dictionary. */
const isZlibHeader = (d: Uint8Array) =>
  d.length >= 2 &&
  (d[0] & 0x0f) === 8 &&
  d[0] >> 4 <= 7 &&
  ((d[0] << 8) | d[1]) % 31 === 0 &&
  !(d[1] & 0x20);

/**
 * Inflates zlib data as far as it goes: the bytes of every block up to the last one, the
 * checksum not read; when the data ends early, the bytes decoded until then. Null when the data
 * is not zlib, breaks DEFLATE's rules before its end, or yields nothing.
 * The bytes are a view of the output buffer when they fill half of it or more (the buffer grows
 * by doubling, so they do once it has grown), else a copy: no more than one and a half times
 * the buffer is ever held at once.
 */
export function inflateKept(data: Uint8Array): Uint8Array | null {
  if (!isZlibHeader(data)) return null;
  const inflater = new Inflater(data, 2);
  try {
    inflater.run();
  } catch (err) {
    if (!(err instanceof Truncated)) return null;
  }
  const { out, length } = inflater;
  if (length === 0) return null;
  return 2 * length >= out.length ? out.subarray(0, length) : out.slice(0, length);
}
