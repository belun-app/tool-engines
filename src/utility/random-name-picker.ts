/**
 * Fair random draws from a list of names: winners (no repeats), giveaway clean-up
 * (one entry per person) and a Secret Santa draw with private per-person links.
 */
import { type RandomSource, hasSecureRandom, randomInt, shuffle } from "../_random.js";

export interface NamePickResult {
  /** The drawn names, in pick order */
  winners: string[];
  /** The list with the winners removed, original order preserved */
  remaining: string[];
  /** How many usable names were in the list */
  total: number;
  /** Set (and no winners drawn) when there is no Web Crypto and no `rng` was given. */
  error?: "no-secure-random";
}

export interface PickOptions {
  /** Source of random 32-bit words; defaults to `crypto.getRandomValues` (see `_random`). */
  rng?: RandomSource;
}

/** Split pasted text into one trimmed, non-empty name per line. */
export function parseNames(text: string): string[] {
  if (typeof text !== "string") return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * The key two entries are "the same person" by: case-insensitive, a leading @ dropped,
 * runs of spaces collapsed. "@Anna_K", "anna_k" and "Anna_K " are one person.
 */
export function nameKey(name: string): string {
  return name.trim().replace(/^@+/, "").replace(/\s+/g, " ").toLocaleLowerCase();
}

/**
 * One entry per person, for a giveaway among commenters where people comment several
 * times. Keeps the first spelling of each name and the list order.
 */
export function uniqueNames(names: string[]): { names: string[]; removed: number } {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of Array.isArray(names) ? names : []) {
    if (typeof n !== "string" || n.trim() === "") continue;
    const key = nameKey(n);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  const total = Array.isArray(names)
    ? names.filter((n) => typeof n === "string" && n.trim() !== "").length
    : 0;
  return { names: out, removed: total - out.length };
}

/**
 * Draw `count` winners from a list of names with a partial Fisher–Yates
 * shuffle over crypto.getRandomValues, so every name has exactly the same
 * chance. Pure logic — no DOM. An empty list or non-positive count yields
 * empty winners rather than an error.
 */
export function pickNames(
  names: string[],
  count: number,
  options: PickOptions = {},
): NamePickResult {
  const list = Array.isArray(names) ? names.filter((n) => typeof n === "string" && n !== "") : [];
  const total = list.length;
  const wanted = Number.isFinite(count) ? Math.floor(count) : 0;

  if (total === 0 || wanted < 1) {
    return { winners: [], remaining: list, total };
  }

  const { rng } = options;
  if (!rng && !hasSecureRandom()) {
    return { winners: [], remaining: list, total, error: "no-secure-random" };
  }

  const n = Math.min(wanted, total);
  const indices = list.map((_, i) => i);
  for (let i = 0; i < n; i++) {
    const j = i + randomInt(total - i, rng);
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const picked = new Set(indices.slice(0, n));
  return {
    winners: indices.slice(0, n).map((i) => list[i]),
    remaining: list.filter((_, i) => !picked.has(i)),
    total,
  };
}

// ── Secret Santa ────────────────────────────────────────────────────────────

/** Most participants one draw takes (each gets a link; beyond this a list is unwieldy). */
export const SANTA_MAX = 500;

/**
 * Groups of people who must not draw each other (couples, families), one group per line:
 * "Anna — Boris", "Anna, Boris, Vera", "Anna + Boris", "Anna / Boris", "Anna и Boris",
 * "Anna and Boris". A hyphen splits only with spaces around it, so "Anna-Maria" stays one
 * name. A line that does not split ("Анна-Борис", "Anna Boris") is kept as one name, so
 * `drawSecretSanta` reports it as unknown instead of silently ignoring the couple.
 */
export function parseExclusions(text: string): string[][] {
  if (typeof text !== "string") return [];
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .split(/\s*[—–,;+&/]\s*|\s+-\s+|\s+(?:и|and)\s+/iu)
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .filter((group) => group.length > 0);
}

export interface SantaPair {
  giver: string;
  receiver: string;
}

export type SantaError =
  | "too-few"
  | "too-many"
  | "duplicate"
  | "unknown-name"
  | "lonely"
  | "impossible"
  | "no-secure-random";

export interface SantaResult {
  /** One pair per participant, in list order of the giver. Empty on error. */
  pairs: SantaPair[];
  error?: SantaError;
  /** The offending name for "duplicate" and "unknown-name"; the line for "lonely". */
  name?: string;
}

export interface SantaOptions extends PickOptions {
  /** Groups whose members must not draw one another (see `parseExclusions`). */
  groups?: string[][];
}

/** Kuhn's augmenting paths: a perfect giver→receiver matching over `allowed`, or null. */
function perfectMatching(allowed: number[][], n: number): number[] | null {
  const recvOwner = new Array<number>(n).fill(-1);
  const tryGiver = (g: number, seen: boolean[]): boolean => {
    for (const r of allowed[g]) {
      if (seen[r]) continue;
      seen[r] = true;
      if (recvOwner[r] === -1 || tryGiver(recvOwner[r], seen)) {
        recvOwner[r] = g;
        return true;
      }
    }
    return false;
  };
  for (let g = 0; g < n; g++) {
    if (!tryGiver(g, new Array<boolean>(n).fill(false))) return null;
  }
  const out = new Array<number>(n);
  for (let r = 0; r < n; r++) out[recvOwner[r]] = r;
  return out;
}

/**
 * Random 32-bit words spent on rejection tries before falling back to a matching built
 * over shuffled choices: about 6 000 tries for 10 people, 120 for 500. A plain list or a
 * few couples succeeds within a handful of tries; only lists where most assignments are
 * forbidden (teams that give only outside the team) reach the fallback, in milliseconds.
 */
const SANTA_WORD_BUDGET = 60_000;

/**
 * Secret Santa: everyone gives exactly one gift and gets exactly one, nobody draws
 * themselves or anyone in their exclusion group. Assignments are drawn uniformly
 * among all valid ones (rejection sampling over Fisher–Yates permutations); for a
 * list so constrained that random tries keep failing, a valid assignment is built
 * from shuffled choices instead. "impossible" means no valid assignment exists
 * (for example a group holding more than half of the people).
 */
export function drawSecretSanta(names: string[], options: SantaOptions = {}): SantaResult {
  const list = Array.isArray(names)
    ? names.filter((n) => typeof n === "string" && n.trim() !== "").map((n) => n.trim())
    : [];
  const n = list.length;
  if (n < 3) return { pairs: [], error: "too-few" };
  if (n > SANTA_MAX) return { pairs: [], error: "too-many" };

  const index = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const key = nameKey(list[i]);
    if (index.has(key)) return { pairs: [], error: "duplicate", name: list[i] };
    index.set(key, i);
  }

  const forbidden = list.map((_, i) => new Set<number>([i]));
  for (const group of options.groups ?? []) {
    const members: number[] = [];
    for (const name of group) {
      const i = index.get(nameKey(name));
      if (i === undefined) return { pairs: [], error: "unknown-name", name };
      members.push(i);
    }
    // "Anna —", "Anna — anna": an exclusion line with one person is a half-typed couple.
    if (new Set(members).size < 2) return { pairs: [], error: "lonely", name: group.join(" — ") };
    for (const a of members) for (const b of members) forbidden[a].add(b);
  }

  const { rng } = options;
  if (!rng && !hasSecureRandom()) return { pairs: [], error: "no-secure-random" };

  const allowed = list.map((_, g) => list.map((_, r) => r).filter((r) => !forbidden[g].has(r)));
  if (!perfectMatching(allowed, n)) return { pairs: [], error: "impossible" };

  const ids = list.map((_, i) => i);
  let assign: number[] | null = null;
  const tries = Math.max(50, Math.floor(SANTA_WORD_BUDGET / n));
  for (let t = 0; t < tries && !assign; t++) {
    const p = shuffle(ids, rng);
    if (p.every((r, g) => !forbidden[g].has(r))) assign = p;
  }
  if (!assign) {
    const order = shuffle(ids, rng);
    const shuffled = allowed.map((rs) => shuffle(rs, rng));
    const byOrder = perfectMatching(
      order.map((g) => shuffled[g]),
      n,
    );
    // byOrder is indexed by position in `order`; map it back to givers.
    assign = new Array<number>(n);
    order.forEach((g, k) => {
      (assign as number[])[g] = (byOrder as number[])[k];
    });
  }
  return { pairs: list.map((giver, g) => ({ giver, receiver: list[assign[g]] })) };
}

// ── Private links ───────────────────────────────────────────────────────────

export interface SantaCard {
  giver: string;
  receiver: string;
  /** Organiser's note shown with the result: budget, date, place. */
  note: string;
}

const CARD_PREFIX = "1.";
const NAME_MAX = 100;
const NOTE_MAX = 300;

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * The text after `#santa=` in a participant's link. Base64url of UTF-8 JSON, so a
 * glance at the link (or a chat preview) does not show the name; the fragment never
 * reaches a server. Names are cut to 100 characters and the note to 300.
 */
export function encodeSantaCard(card: SantaCard): string {
  // Cut by code point, so an emoji at the limit is dropped whole, not split in half.
  const cut = (s: unknown, max: number) => {
    const str = String(s ?? "").slice(0, max);
    const last = str.charCodeAt(str.length - 1);
    return last >= 0xd800 && last <= 0xdbff ? str.slice(0, -1) : str;
  };
  const data = [cut(card.giver, NAME_MAX), cut(card.receiver, NAME_MAX), cut(card.note, NOTE_MAX)];
  return CARD_PREFIX + toBase64Url(new TextEncoder().encode(JSON.stringify(data)));
}

/** Reads a link's card back; null for anything that is not a valid card. */
export function decodeSantaCard(code: string): SantaCard | null {
  if (typeof code !== "string" || !code.startsWith(CARD_PREFIX)) return null;
  const bytes = fromBase64Url(code.slice(CARD_PREFIX.length));
  if (!bytes) return null;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (!Array.isArray(data) || data.length !== 3 || !data.every((x) => typeof x === "string")) {
    return null;
  }
  const [giver, receiver, note] = data as string[];
  if (!giver.trim() || !receiver.trim()) return null;
  if (giver.length > NAME_MAX || receiver.length > NAME_MAX || note.length > NOTE_MAX) return null;
  return { giver, receiver, note };
}

/**
 * Chance that a plain hat draw among `n` people (everyone pulls one slip) goes through
 * with nobody pulling their own name: derangements D(n) / n!, which tends to 1/e ≈ 0.368.
 */
export function hatDrawSuccess(n: number): number {
  if (!Number.isInteger(n) || n < 1) return 0;
  // p(n) = D(n)/n! satisfies p(n) = p(n-1) + (-1)^n / n!
  let p = 1;
  let term = 1;
  for (let k = 1; k <= n; k++) {
    term /= -k;
    p += term;
  }
  return p;
}
