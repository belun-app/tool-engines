/**
 * State of one keyboard test: presses, hold times, double presses (chatter), keys down at once,
 * auto-repeat, key combinations, and the verdict / CSV made from them. No DOM: the page feeds it
 * timestamps in milliseconds.
 */

const MODIFIERS = new Set([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
]);

/** True for Shift, Ctrl, Alt and Win/Cmd on either side. */
export function isModifierCode(code: string): boolean {
  return MODIFIERS.has(code);
}

/**
 * Chatter (switch bounce): a fresh keydown of the same key that comes less than
 * `thresholdMs` after its keyup. Auto-repeat (`repeat`) is never chatter, and a
 * key with no earlier keyup cannot chatter.
 */
export function isChatter(
  lastUpAt: number | undefined,
  downAt: number,
  thresholdMs: number,
  repeat = false,
): boolean {
  if (repeat || lastUpAt === undefined || !Number.isFinite(lastUpAt)) return false;
  const gap = downAt - lastUpAt;
  return gap >= 0 && gap < thresholdMs;
}

/**
 * Keys still held after a keyup. macOS sends no keyup for keys released while Cmd is
 * down, so releasing Cmd also releases every non-modifier key; otherwise only the
 * released key goes.
 */
export function releaseKey(held: Iterable<string>, code: string): string[] {
  const rest = [...held].filter((c) => c !== code);
  if (code === "MetaLeft" || code === "MetaRight") return rest.filter(isModifierCode);
  return rest;
}

/**
 * A USB keyboard in the boot protocol reports one byte of modifiers plus at most six other keys
 * (USB HID 1.11, F.3: "The limit is six non-modifier keys for a Boot Keyboard").
 */
export const BOOT_REPORT_KEYS = 6;

/** Keys of a combination that count against a rollover limit: everything but the modifiers. */
export function countedKeys(codes: Iterable<string>): string[] {
  return [...new Set(codes)].filter((c) => !isModifierCode(c));
}

/** Whether a keyboard that reports `limit` non-modifier keys can report this combination. */
export function fitsRollover(codes: Iterable<string>, limit = BOOT_REPORT_KEYS): boolean {
  return countedKeys(codes).length <= limit;
}

export interface KeyCombo {
  id: string;
  codes: string[];
}

const keysOf = (list: string) => list.split(" ");

/**
 * Combinations worth testing. None holds Ctrl, Alt or Win: Ctrl+W would close the tab and
 * Alt+F4 the window before the test could show anything.
 */
export const KEY_COMBOS: readonly KeyCombo[] = [
  { id: "strafe", codes: keysOf("KeyW KeyA Space") },
  { id: "sprint", codes: keysOf("ShiftLeft KeyW KeyD Space") },
  { id: "reload", codes: keysOf("ShiftLeft KeyW KeyA KeyR Space") },
  { id: "lean", codes: keysOf("KeyW KeyD KeyQ KeyE") },
  { id: "arrows", codes: keysOf("ArrowUp ArrowLeft Space") },
  { id: "arrowsz", codes: keysOf("ArrowUp ArrowRight KeyZ KeyX") },
  { id: "twoplayers", codes: keysOf("KeyW KeyD ArrowUp ArrowRight") },
  { id: "rhythm4", codes: keysOf("KeyD KeyF KeyJ KeyK") },
  { id: "rhythm7", codes: keysOf("KeyS KeyD KeyF Space KeyJ KeyK KeyL") },
  { id: "six", codes: keysOf("KeyA KeyS KeyD KeyJ KeyK KeyL") },
  { id: "block", codes: keysOf("KeyQ KeyW KeyE KeyA KeyS KeyD KeyZ KeyX KeyC") },
];

export interface ComboCheck {
  arrived: string[];
  missing: string[];
  /** Keys down that are not part of the combination: the user's slip, or ghosting */
  extra: string[];
  complete: boolean;
}

/** Compare a combination with the keys the keyboard reports as down right now. */
export function checkCombo(combo: KeyCombo, held: Iterable<string>): ComboCheck {
  const down = new Set(held);
  const arrived = combo.codes.filter((c) => down.has(c));
  const missing = combo.codes.filter((c) => !down.has(c));
  const extra = [...down].filter((c) => !combo.codes.includes(c));
  return { arrived, missing, extra, complete: missing.length === 0 };
}

/**
 * The plain reading of "most keys at once" (modifiers not counted).
 * `low` is under 3 keys, `mid` 3–5, `six` exactly the boot-report limit, `many` above it.
 */
export function rolloverClass(maxCounted: number): "none" | "low" | "mid" | "six" | "many" {
  if (maxCounted < 2) return "none";
  if (maxCounted < 3) return "low";
  if (maxCounted < BOOT_REPORT_KEYS) return "mid";
  return maxCounted === BOOT_REPORT_KEYS ? "six" : "many";
}

/** A key reported as down for longer than this without a keyup is listed as possibly stuck. */
export const STUCK_MS = 10_000;

/** Gaps up to this long are kept, so the threshold can be changed after the presses. */
export const MAX_GAP_MS = 200;

const MAX_EVENTS = 5000;

export interface KeyStat {
  code: string;
  presses: number;
  /** Release → next press gaps shorter than MAX_GAP_MS */
  gaps: number[];
  lastUpAt?: number;
  holds: number;
  holdTotal: number;
  holdMin: number;
  holdMax: number;
}

export interface KeyLogEvent {
  /** ms since the first event of the test */
  t: number;
  type: "down" | "up";
  code: string;
  key: string;
  /** down: ms since the same key was released */
  gap?: number;
  /** up: how long the key was held */
  hold?: number;
}

export interface DownResult {
  /** ms since this key was released, when it was released before */
  gap?: number;
  chatter: boolean;
  first: boolean;
}

export interface UpResult {
  hold?: number;
  /** No keydown came before this keyup (PrintScreen on Windows) */
  upOnly: boolean;
  /** Every code this keyup releases (Cmd on a Mac releases more than itself) */
  released: string[];
}

export interface RepeatStats {
  code: string;
  /** keydown → first repeat */
  delay: number;
  /** repeats per second after the first one */
  rate: number;
}

/** Auto-repeat delay and speed from one held key; null until three repeats came. */
export function repeatStats(
  downAt: number,
  repeats: readonly number[],
): Omit<RepeatStats, "code"> | null {
  if (repeats.length < 3) return null;
  const delay = repeats[0] - downAt;
  const span = repeats[repeats.length - 1] - repeats[0];
  if (!(delay >= 0) || !(span > 0)) return null;
  return { delay, rate: ((repeats.length - 1) * 1000) / span };
}

export class KeySession {
  readonly keys = new Map<string, KeyStat>();
  /** code → time of its keydown */
  readonly held = new Map<string, number>();
  readonly combos = new Map<string, ComboCheck>();
  events: KeyLogEvent[] = [];
  /** Events beyond the log limit that were not kept */
  dropped = 0;
  maxHeld = 0;
  /** Most non-modifier keys down at once */
  maxCounted = 0;
  repeat: RepeatStats | null = null;
  private start: number | undefined;
  private run: { code: string; downAt: number; times: number[] } | null = null;

  private stat(code: string): KeyStat {
    let s = this.keys.get(code);
    if (!s) {
      s = {
        code,
        presses: 0,
        gaps: [],
        holds: 0,
        holdTotal: 0,
        holdMin: Number.POSITIVE_INFINITY,
        holdMax: 0,
      };
      this.keys.set(code, s);
    }
    return s;
  }

  private log(event: Omit<KeyLogEvent, "t">, at: number): void {
    if (this.start === undefined) this.start = at;
    if (this.events.length >= MAX_EVENTS) {
      this.dropped++;
      return;
    }
    this.events.push({ t: at - this.start, ...event });
  }

  has(code: string): boolean {
    return (this.keys.get(code)?.presses ?? 0) > 0;
  }

  down(code: string, key: string, at: number, repeat: boolean, thresholdMs: number): DownResult {
    if (repeat) {
      if (this.run?.code === code) {
        this.run.times.push(at);
        const stats = repeatStats(this.run.downAt, this.run.times);
        if (stats) this.repeat = { code, ...stats };
      }
      // A key already down when the page opened sends only repeats: it still counts as a press.
      if (this.held.has(code)) return { chatter: false, first: false };
    }
    const s = this.stat(code);
    const first = s.presses === 0;
    const gap = s.lastUpAt === undefined || repeat ? undefined : at - s.lastUpAt;
    const chatter = isChatter(s.lastUpAt, at, thresholdMs, repeat);
    if (gap !== undefined && gap >= 0 && gap <= MAX_GAP_MS) s.gaps.push(gap);
    s.presses++;
    if (!this.held.has(code)) this.held.set(code, at);
    this.maxHeld = Math.max(this.maxHeld, this.held.size);
    this.maxCounted = Math.max(this.maxCounted, countedKeys(this.held.keys()).length);
    this.run = { code, downAt: at, times: [] };
    this.log({ type: "down", code, key, ...(gap === undefined ? {} : { gap }) }, at);
    return { ...(gap === undefined ? {} : { gap }), chatter, first };
  }

  up(code: string, key: string, at: number): UpResult {
    const s = this.stat(code);
    const downAt = this.held.get(code);
    const upOnly = downAt === undefined && s.presses === 0;
    const before = [...this.held.keys()];
    const still = new Set(releaseKey(before, code));
    const released = before.filter((c) => !still.has(c));
    for (const c of released) this.held.delete(c);
    let hold: number | undefined;
    if (downAt !== undefined) {
      hold = Math.max(0, at - downAt);
      s.holds++;
      s.holdTotal += hold;
      s.holdMin = Math.min(s.holdMin, hold);
      s.holdMax = Math.max(s.holdMax, hold);
    } else if (upOnly) {
      s.presses++;
    }
    s.lastUpAt = at;
    if (this.run?.code === code) this.run = null;
    this.log({ type: "up", code, key, ...(hold === undefined ? {} : { hold }) }, at);
    return { ...(hold === undefined ? {} : { hold }), upOnly, released };
  }

  /** Drop keys from "held" without a keyup: the window lost focus, or macOS Caps Lock. */
  release(codes: Iterable<string> = [...this.held.keys()]): string[] {
    const gone = [...codes].filter((c) => this.held.delete(c));
    if (this.run && gone.includes(this.run.code)) this.run = null;
    // The release was not seen, so the time to the next press means nothing.
    for (const c of gone) {
      const s = this.keys.get(c);
      if (s) s.lastUpAt = undefined;
    }
    return gone;
  }

  /** Double presses of one key, or of all keys, under a threshold. */
  chatterCount(thresholdMs: number, code?: string): number {
    const list = code === undefined ? [...this.keys.values()] : [this.keys.get(code)];
    return list.reduce((n, s) => n + (s?.gaps.filter((g) => g < thresholdMs).length ?? 0), 0);
  }

  /** Keep the best attempt at a combination: complete beats partial, more keys beat fewer. */
  noteCombo(combo: KeyCombo): ComboCheck {
    const now = checkCombo(combo, this.held.keys());
    const best = this.combos.get(combo.id);
    if (now.arrived.length > 0 && (!best || now.arrived.length > best.arrived.length))
      this.combos.set(combo.id, now);
    return now;
  }

  reset(): void {
    this.keys.clear();
    this.held.clear();
    this.combos.clear();
    this.events = [];
    this.dropped = 0;
    this.maxHeld = 0;
    this.maxCounted = 0;
    this.repeat = null;
    this.start = undefined;
    this.run = null;
  }
}

export interface ChatterFinding {
  code: string;
  count: number;
  presses: number;
  /** Shortest release → press gap, ms */
  minGap: number;
}

export interface Verdict {
  /** "empty": nothing pressed yet; "problem": chatter or a stuck key; "partial"; "ok" */
  state: "empty" | "problem" | "partial" | "ok";
  tested: number;
  total: number;
  untested: string[];
  chatter: ChatterFinding[];
  stuck: string[];
}

/** What the test found so far. `codes` are the keys the user's keyboard has. */
export function makeVerdict(
  session: KeySession,
  codes: readonly string[],
  options: { now: number; thresholdMs: number },
): Verdict {
  const untested = codes.filter((c) => !session.has(c));
  const chatter: ChatterFinding[] = [];
  for (const s of session.keys.values()) {
    const bad = s.gaps.filter((g) => g < options.thresholdMs);
    if (bad.length)
      chatter.push({
        code: s.code,
        count: bad.length,
        presses: s.presses,
        minGap: Math.min(...bad),
      });
  }
  chatter.sort((a, b) => b.count - a.count);
  const stuck = [...session.held]
    .filter(([, at]) => options.now - at >= STUCK_MS)
    .map(([code]) => code);
  const tested = codes.length - untested.length;
  const any = [...session.keys.values()].some((s) => s.presses > 0);
  const state =
    chatter.length || stuck.length
      ? "problem"
      : !any
        ? "empty"
        : untested.length
          ? "partial"
          : "ok";
  return { state, tested, total: codes.length, untested, chatter, stuck };
}

/** A CSV cell: quoted when needed, never a formula when the file is opened in a spreadsheet. */
function csvCell(value: string | number): string {
  const s = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) return `"'${s.replace(/"/g, '""')}"`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const ms = (n: number | undefined) => (n === undefined ? "" : Math.round(n * 10) / 10);

/** The event log as CSV: one row per keydown / keyup, times in milliseconds. */
export function eventsToCsv(events: readonly KeyLogEvent[]): string {
  const rows = [["time_ms", "event", "code", "key", "gap_ms", "held_ms"].join(",")];
  for (const e of events) {
    rows.push([ms(e.t), e.type, e.code, e.key, ms(e.gap), ms(e.hold)].map(csvCell).join(","));
  }
  return `${rows.join("\r\n")}\r\n`;
}

export type TypingLayout =
  | "qwerty"
  | "azerty"
  | "qwertz"
  | "dvorak"
  | "colemak"
  | "russian"
  | "ukrainian"
  | "belarusian";

/** code → character, for the keys that tell layouts apart. First full match wins. */
const LAYOUT_MARKS: readonly [TypingLayout, Record<string, string>, number][] = [
  // Belarusian, Ukrainian and Russian share ЙЦУКЕН; these keys differ.
  ["belarusian", { KeyO: "ў" }, 1],
  ["ukrainian", { KeyS: "і", BracketRight: "ї", Quote: "є" }, 1],
  ["russian", { KeyS: "ы", BracketRight: "ъ", Quote: "э" }, 1],
  ["azerty", { KeyQ: "a", KeyA: "q", KeyW: "z", KeyZ: "w" }, 2],
  ["qwertz", { KeyY: "z", KeyZ: "y" }, 1],
  ["colemak", { KeyE: "f", KeyR: "p", KeyS: "r", KeyD: "s", KeyT: "g" }, 2],
  ["dvorak", { KeyS: "o", KeyD: "e", KeyF: "u", KeyQ: "'", KeyW: "," }, 2],
  ["qwerty", { KeyQ: "q", KeyW: "w", KeyA: "a", KeyZ: "z", KeyY: "y", KeyS: "s", KeyE: "e" }, 4],
];

/**
 * Which typing layout the operating system uses, from the characters the keys produced.
 * `samples` maps `code` to the lower-case character typed without modifiers.
 */
export function guessTypingLayout(samples: ReadonlyMap<string, string>): TypingLayout | null {
  for (const [name, marks, need] of LAYOUT_MARKS) {
    const seen = Object.entries(marks).filter(([code]) => samples.has(code));
    const hits = seen.filter(([code, ch]) => samples.get(code) === ch);
    if (hits.length >= need && hits.length === seen.length) return name;
  }
  return null;
}

/**
 * Presses per second one finger would need to come under a chatter threshold: each press takes
 * its hold time plus the pause before the next press.
 */
export function pressesPerSecond(gapMs: number, holdMs: number): number {
  return 1000 / (gapMs + holdMs);
}
