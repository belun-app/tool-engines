/**
 * UUIDs of version 4 (random) and version 7 (Unix time in milliseconds first, then random
 * bits), as in RFC 9562, in batches of up to MAX_UUIDS, from cryptographically random bytes.
 *
 * Version 7 values of one batch are strictly increasing: when two values fall into the same
 * millisecond (or the clock steps back), the 74 random bits of the previous value are
 * increased by a random step instead of being drawn again (RFC 9562, section 6.2, method 2),
 * so a batch sorted as strings stays in the order it was generated.
 */
import { type RandomSource, hasSecureRandom, randomUint32 } from "../_random.js";

export type UuidVersion = 4 | 7;

export interface UuidGenerateResult {
  uuids: string[];
  /** True when the requested count was outside MIN_UUIDS..MAX_UUIDS, fractional or not a number. */
  clamped: boolean;
  /** "no-secure-random" when there is no Web Crypto and no `rng`; "" otherwise. */
  error: "" | "no-secure-random";
}

export interface UuidFormat {
  /** A-F instead of a-f. Default false. */
  uppercase?: boolean;
  /** The four dashes of the 8-4-4-4-12 form. Default true; false gives 32 hex digits. */
  hyphens?: boolean;
}

export interface UuidOptions extends UuidFormat {
  /** Source of random 32-bit words; defaults to `crypto.getRandomValues` (see `_random`). */
  rng?: RandomSource;
  /** 4 (default) or 7. */
  version?: UuidVersion;
  /** Clock for version 7, in Unix milliseconds; defaults to `Date.now`. */
  now?: () => number;
}

export const MIN_UUIDS = 1;
export const MAX_UUIDS = 10_000;
export const UUID_VERSIONS: readonly UuidVersion[] = [4, 7];

/** The largest Unix millisecond a version-7 UUID can hold (48 bits, the year 10889). */
const MAX_V7_MS = 2 ** 48 - 1;
/** rand_a (12 bits) and rand_b (62 bits) of a version-7 UUID, as one number. */
const RAND_BITS = 74n;
const RAND_LIMIT = 1n << RAND_BITS;

function randomBytes(n: number, rng?: RandomSource): Uint8Array {
  const bytes = new Uint8Array(n);
  if (rng) {
    for (let i = 0; i < n; i += 4) {
      const word = randomUint32(rng);
      for (let k = 0; k < 4 && i + k < n; k++) bytes[i + k] = (word >>> (24 - 8 * k)) & 0xff;
    }
  } else {
    globalThis.crypto.getRandomValues(bytes);
  }
  return bytes;
}

function toHyphenated(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Sets the version nibble (byte 6) and the RFC variant bits 10 (byte 8). */
function stamp(bytes: Uint8Array, version: UuidVersion): void {
  bytes[6] = (bytes[6] & 0x0f) | (version << 4);
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
}

/** 16 random bytes with the version nibble set to 4 and the variant bits to 10. */
function generateUuidV4(rng?: RandomSource): string {
  const bytes = randomBytes(16, rng);
  stamp(bytes, 4);
  return toHyphenated(bytes);
}

/**
 * The 74 random bits of a version-7 layout: the low 4 bits of byte 6, byte 7, the low 6 bits
 * of byte 8 and bytes 9-15.
 */
function readRand(bytes: Uint8Array): bigint {
  let v = BigInt(bytes[6] & 0x0f);
  v = (v << 8n) | BigInt(bytes[7]);
  v = (v << 6n) | BigInt(bytes[8] & 0x3f);
  for (let i = 9; i < 16; i++) v = (v << 8n) | BigInt(bytes[i]);
  return v;
}

function writeRand(bytes: Uint8Array, rand: bigint): void {
  let v = rand;
  for (let i = 15; i >= 9; i--) {
    bytes[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  bytes[8] = Number(v & 0x3fn);
  v >>= 6n;
  bytes[7] = Number(v & 0xffn);
  v >>= 8n;
  bytes[6] = Number(v & 0x0fn);
}

function writeMs(bytes: Uint8Array, ms: number): void {
  const hi = Math.floor(ms / 2 ** 32);
  const lo = ms >>> 0;
  bytes[0] = (hi >>> 8) & 0xff;
  bytes[1] = hi & 0xff;
  bytes[2] = lo >>> 24;
  bytes[3] = (lo >>> 16) & 0xff;
  bytes[4] = (lo >>> 8) & 0xff;
  bytes[5] = lo & 0xff;
}

function clampMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.min(MAX_V7_MS, Math.floor(ms));
}

/** A generator of strictly increasing version-7 UUIDs (state: the last time and random bits). */
function v7Generator(now: () => number, rng?: RandomSource): () => string {
  let lastMs = -1;
  let lastRand = 0n;
  return () => {
    const ms = clampMs(now());
    const bytes = randomBytes(16, rng);
    let useMs = ms;
    let rand = readRand(bytes);
    if (ms <= lastMs) {
      // Same millisecond, or the clock went back: keep the time, step the random bits up by
      // 1 to 2^32 so the order holds and the next value is still hard to guess.
      useMs = lastMs;
      rand = lastRand + BigInt(randomUint32(rng)) + 1n;
      if (rand >= RAND_LIMIT) {
        // 74 bits used up within one millisecond (practically never): borrow the next one.
        useMs = Math.min(MAX_V7_MS, lastMs + 1);
        rand = readRand(randomBytes(16, rng));
      }
    }
    writeMs(bytes, useMs);
    writeRand(bytes, rand);
    stamp(bytes, 7);
    lastMs = useMs;
    lastRand = rand;
    return toHyphenated(bytes);
  };
}

/** Rewrites a hyphenated lowercase UUID in the given form (case, with or without dashes). */
export function formatUuid(uuid: string, format: UuidFormat = {}): string {
  let out = format.hyphens === false ? uuid.replace(/-/g, "") : uuid;
  if (format.uppercase) out = out.toUpperCase();
  return out;
}

/**
 * The Unix time in milliseconds stored in a version-7 UUID (any case, with or without
 * dashes), or null when the value is not a version-7 UUID.
 */
export function uuidV7Time(uuid: string): number | null {
  const hex = uuid.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{12}7[0-9a-f]{3}[89ab][0-9a-f]{15}$/.test(hex)) return null;
  return Number.parseInt(hex.slice(0, 12), 16);
}

/**
 * Generate `count` UUIDs of `options.version` (4 by default). The count is floored and
 * clamped to MIN_UUIDS..MAX_UUIDS (a missing or non-numeric count gives one UUID); `clamped`
 * says when that happened. `uppercase` (the second argument, or `options.uppercase`) and
 * `options.hyphens` choose the written form.
 */
export function generateUuids(
  count: number,
  uppercase = false,
  options: UuidOptions = {},
): UuidGenerateResult {
  const floored = Math.floor(count);
  const n = Math.max(MIN_UUIDS, Math.min(MAX_UUIDS, floored || MIN_UUIDS));
  const clamped = n !== count;
  const rng = options.rng;
  if (!rng && !hasSecureRandom()) return { uuids: [], clamped, error: "no-secure-random" };
  const format: UuidFormat = {
    uppercase: uppercase || options.uppercase === true,
    hyphens: options.hyphens !== false,
  };
  const next =
    options.version === 7
      ? v7Generator(options.now ?? (() => Date.now()), rng)
      : () => generateUuidV4(rng);
  const uuids: string[] = [];
  for (let i = 0; i < n; i++) uuids.push(formatUuid(next(), format));
  return { uuids, clamped, error: "" };
}
