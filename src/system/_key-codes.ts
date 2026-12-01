/**
 * Key codes of a PC keyboard: the DOM `code`, the US-layout `key`, the legacy `keyCode`, the
 * USB HID usage and the PS/2 Set 1 scan code ("Scan 1 Make") of every key on a 104/105-key
 * board, F13–F24 and the common media keys.
 *
 * HID usages and scan codes: Microsoft, "Keyboard Input Overview", the scan code table
 * (learn.microsoft.com/windows/win32/inputdev/about-keyboard-input), which agrees with
 * Chromium's dom_code_data.inc. keyCode: Windows virtual-key codes as Chromium reports them.
 */

type Row = readonly [
  code: string,
  key: string,
  keyCode: number,
  hidPage: number,
  hidId: number,
  scan: number,
];

const ROWS: readonly Row[] = [
  ["KeyA", "a", 65, 0x07, 0x04, 0x1e],
  ["KeyB", "b", 66, 0x07, 0x05, 0x30],
  ["KeyC", "c", 67, 0x07, 0x06, 0x2e],
  ["KeyD", "d", 68, 0x07, 0x07, 0x20],
  ["KeyE", "e", 69, 0x07, 0x08, 0x12],
  ["KeyF", "f", 70, 0x07, 0x09, 0x21],
  ["KeyG", "g", 71, 0x07, 0x0a, 0x22],
  ["KeyH", "h", 72, 0x07, 0x0b, 0x23],
  ["KeyI", "i", 73, 0x07, 0x0c, 0x17],
  ["KeyJ", "j", 74, 0x07, 0x0d, 0x24],
  ["KeyK", "k", 75, 0x07, 0x0e, 0x25],
  ["KeyL", "l", 76, 0x07, 0x0f, 0x26],
  ["KeyM", "m", 77, 0x07, 0x10, 0x32],
  ["KeyN", "n", 78, 0x07, 0x11, 0x31],
  ["KeyO", "o", 79, 0x07, 0x12, 0x18],
  ["KeyP", "p", 80, 0x07, 0x13, 0x19],
  ["KeyQ", "q", 81, 0x07, 0x14, 0x10],
  ["KeyR", "r", 82, 0x07, 0x15, 0x13],
  ["KeyS", "s", 83, 0x07, 0x16, 0x1f],
  ["KeyT", "t", 84, 0x07, 0x17, 0x14],
  ["KeyU", "u", 85, 0x07, 0x18, 0x16],
  ["KeyV", "v", 86, 0x07, 0x19, 0x2f],
  ["KeyW", "w", 87, 0x07, 0x1a, 0x11],
  ["KeyX", "x", 88, 0x07, 0x1b, 0x2d],
  ["KeyY", "y", 89, 0x07, 0x1c, 0x15],
  ["KeyZ", "z", 90, 0x07, 0x1d, 0x2c],
  ["Digit0", "0", 48, 0x07, 0x27, 0xb],
  ["Digit1", "1", 49, 0x07, 0x1e, 0x2],
  ["Digit2", "2", 50, 0x07, 0x1f, 0x3],
  ["Digit3", "3", 51, 0x07, 0x20, 0x4],
  ["Digit4", "4", 52, 0x07, 0x21, 0x5],
  ["Digit5", "5", 53, 0x07, 0x22, 0x6],
  ["Digit6", "6", 54, 0x07, 0x23, 0x7],
  ["Digit7", "7", 55, 0x07, 0x24, 0x8],
  ["Digit8", "8", 56, 0x07, 0x25, 0x9],
  ["Digit9", "9", 57, 0x07, 0x26, 0xa],
  ["Backquote", "`", 192, 0x07, 0x35, 0x29],
  ["Minus", "-", 189, 0x07, 0x2d, 0xc],
  ["Equal", "=", 187, 0x07, 0x2e, 0xd],
  ["BracketLeft", "[", 219, 0x07, 0x2f, 0x1a],
  ["BracketRight", "]", 221, 0x07, 0x30, 0x1b],
  ["Backslash", "\\", 220, 0x07, 0x31, 0x2b],
  ["Semicolon", ";", 186, 0x07, 0x33, 0x27],
  ["Quote", "'", 222, 0x07, 0x34, 0x28],
  ["Comma", ",", 188, 0x07, 0x36, 0x33],
  ["Period", ".", 190, 0x07, 0x37, 0x34],
  ["Slash", "/", 191, 0x07, 0x38, 0x35],
  ["IntlBackslash", "\\", 226, 0x07, 0x64, 0x56],
  ["Enter", "Enter", 13, 0x07, 0x28, 0x1c],
  ["Escape", "Escape", 27, 0x07, 0x29, 0x1],
  ["Backspace", "Backspace", 8, 0x07, 0x2a, 0xe],
  ["Tab", "Tab", 9, 0x07, 0x2b, 0xf],
  ["Space", " ", 32, 0x07, 0x2c, 0x39],
  ["CapsLock", "CapsLock", 20, 0x07, 0x39, 0x3a],
  ["ShiftLeft", "Shift", 16, 0x07, 0xe1, 0x2a],
  ["ShiftRight", "Shift", 16, 0x07, 0xe5, 0x36],
  ["ControlLeft", "Control", 17, 0x07, 0xe0, 0x1d],
  ["ControlRight", "Control", 17, 0x07, 0xe4, 0xe01d],
  ["AltLeft", "Alt", 18, 0x07, 0xe2, 0x38],
  ["AltRight", "Alt", 18, 0x07, 0xe6, 0xe038],
  ["MetaLeft", "Meta", 91, 0x07, 0xe3, 0xe05b],
  ["MetaRight", "Meta", 92, 0x07, 0xe7, 0xe05c],
  ["ContextMenu", "ContextMenu", 93, 0x07, 0x65, 0xe05d],
  ["PrintScreen", "PrintScreen", 44, 0x07, 0x46, 0xe037],
  ["ScrollLock", "ScrollLock", 145, 0x07, 0x47, 0x46],
  ["Pause", "Pause", 19, 0x07, 0x48, 0xe11d45],
  ["Insert", "Insert", 45, 0x07, 0x49, 0xe052],
  ["Home", "Home", 36, 0x07, 0x4a, 0xe047],
  ["PageUp", "PageUp", 33, 0x07, 0x4b, 0xe049],
  ["Delete", "Delete", 46, 0x07, 0x4c, 0xe053],
  ["End", "End", 35, 0x07, 0x4d, 0xe04f],
  ["PageDown", "PageDown", 34, 0x07, 0x4e, 0xe051],
  ["ArrowUp", "ArrowUp", 38, 0x07, 0x52, 0xe048],
  ["ArrowLeft", "ArrowLeft", 37, 0x07, 0x50, 0xe04b],
  ["ArrowDown", "ArrowDown", 40, 0x07, 0x51, 0xe050],
  ["ArrowRight", "ArrowRight", 39, 0x07, 0x4f, 0xe04d],
  ["NumLock", "NumLock", 144, 0x07, 0x53, 0x45],
  ["NumpadDivide", "/", 111, 0x07, 0x54, 0xe035],
  ["NumpadMultiply", "*", 106, 0x07, 0x55, 0x37],
  ["NumpadSubtract", "-", 109, 0x07, 0x56, 0x4a],
  ["NumpadAdd", "+", 107, 0x07, 0x57, 0x4e],
  ["NumpadEnter", "Enter", 13, 0x07, 0x58, 0xe01c],
  ["NumpadDecimal", ".", 110, 0x07, 0x63, 0x53],
  ["Numpad0", "0", 96, 0x07, 0x62, 0x52],
  ["Numpad1", "1", 97, 0x07, 0x59, 0x4f],
  ["Numpad2", "2", 98, 0x07, 0x5a, 0x50],
  ["Numpad3", "3", 99, 0x07, 0x5b, 0x51],
  ["Numpad4", "4", 100, 0x07, 0x5c, 0x4b],
  ["Numpad5", "5", 101, 0x07, 0x5d, 0x4c],
  ["Numpad6", "6", 102, 0x07, 0x5e, 0x4d],
  ["Numpad7", "7", 103, 0x07, 0x5f, 0x47],
  ["Numpad8", "8", 104, 0x07, 0x60, 0x48],
  ["Numpad9", "9", 105, 0x07, 0x61, 0x49],
  ["F1", "F1", 112, 0x07, 0x3a, 0x3b],
  ["F2", "F2", 113, 0x07, 0x3b, 0x3c],
  ["F3", "F3", 114, 0x07, 0x3c, 0x3d],
  ["F4", "F4", 115, 0x07, 0x3d, 0x3e],
  ["F5", "F5", 116, 0x07, 0x3e, 0x3f],
  ["F6", "F6", 117, 0x07, 0x3f, 0x40],
  ["F7", "F7", 118, 0x07, 0x40, 0x41],
  ["F8", "F8", 119, 0x07, 0x41, 0x42],
  ["F9", "F9", 120, 0x07, 0x42, 0x43],
  ["F10", "F10", 121, 0x07, 0x43, 0x44],
  ["F11", "F11", 122, 0x07, 0x44, 0x57],
  ["F12", "F12", 123, 0x07, 0x45, 0x58],
  ["F13", "F13", 124, 0x07, 0x68, 0x64],
  ["F14", "F14", 125, 0x07, 0x69, 0x65],
  ["F15", "F15", 126, 0x07, 0x6a, 0x66],
  ["F16", "F16", 127, 0x07, 0x6b, 0x67],
  ["F17", "F17", 128, 0x07, 0x6c, 0x68],
  ["F18", "F18", 129, 0x07, 0x6d, 0x69],
  ["F19", "F19", 130, 0x07, 0x6e, 0x6a],
  ["F20", "F20", 131, 0x07, 0x6f, 0x6b],
  ["F21", "F21", 132, 0x07, 0x70, 0x6c],
  ["F22", "F22", 133, 0x07, 0x71, 0x6d],
  ["F23", "F23", 134, 0x07, 0x72, 0x6e],
  ["F24", "F24", 135, 0x07, 0x73, 0x76],
  ["AudioVolumeMute", "AudioVolumeMute", 173, 0x0c, 0xe2, 0xe020],
  ["AudioVolumeDown", "AudioVolumeDown", 174, 0x0c, 0xea, 0xe02e],
  ["AudioVolumeUp", "AudioVolumeUp", 175, 0x0c, 0xe9, 0xe030],
  ["MediaTrackNext", "MediaTrackNext", 176, 0x0c, 0xb5, 0xe019],
  ["MediaTrackPrevious", "MediaTrackPrevious", 177, 0x0c, 0xb6, 0xe010],
  ["MediaStop", "MediaStop", 178, 0x0c, 0xb7, 0xe024],
  ["MediaPlayPause", "MediaPlayPause", 179, 0x0c, 0xcd, 0xe022],
  ["LaunchMail", "LaunchMail", 180, 0x0c, 0x18a, 0xe06c],
  ["LaunchApp2", "LaunchApplication2", 183, 0x0c, 0x192, 0xe021],
  ["BrowserBack", "BrowserBack", 166, 0x0c, 0x224, 0xe06a],
  ["BrowserForward", "BrowserForward", 167, 0x0c, 0x225, 0xe069],
  ["BrowserRefresh", "BrowserRefresh", 168, 0x0c, 0x227, 0xe067],
  ["BrowserSearch", "BrowserSearch", 170, 0x0c, 0x221, 0xe065],
  ["BrowserFavorites", "BrowserFavorites", 171, 0x0c, 0x22a, 0xe066],
  ["BrowserHome", "BrowserHome", 172, 0x0c, 0x223, 0xe032],
];

export type KeyCodeGroup =
  | "letters"
  | "digits"
  | "symbols"
  | "control"
  | "modifiers"
  | "navigation"
  | "function"
  | "numpad"
  | "media";

export interface KeyCodeRow {
  /** KeyboardEvent.code: the position, the same on every layout */
  code: string;
  /** KeyboardEvent.key on the US layout, unshifted */
  key: string;
  /** Legacy KeyboardEvent.keyCode in Chrome, Edge and Safari (US layout) = Windows virtual key */
  keyCode: number;
  /** keyCode in Firefox when it differs */
  keyCodeFirefox?: number;
  /** USB HID usage page: 0x07 keyboard, 0x0C consumer (media keys) */
  hidPage: number;
  hidId: number;
  /** PS/2 Set 1 make code with its E0/E1 prefix, e.g. 0xE01C for the numpad Enter */
  scan: number;
  group: KeyCodeGroup;
}

/** Firefox keeps the old Mozilla numbers for these (MDN, KeyboardEvent.keyCode). */
const FIREFOX: Record<string, number> = {
  Semicolon: 59,
  Equal: 61,
  Minus: 173,
  AudioVolumeMute: 181,
  AudioVolumeDown: 182,
  AudioVolumeUp: 183,
};

const CONTROL_KEYS = new Set(["Enter", "Escape", "Backspace", "Tab", "Space", "CapsLock"]);
const NAV_CODES = new Set([
  "PrintScreen",
  "ScrollLock",
  "Pause",
  "Insert",
  "Home",
  "PageUp",
  "Delete",
  "End",
  "PageDown",
  "ArrowUp",
  "ArrowLeft",
  "ArrowDown",
  "ArrowRight",
]);

function groupOf(code: string, hidPage: number): KeyCodeGroup {
  if (hidPage === 0x0c) return "media";
  if (/^Key[A-Z]$/.test(code)) return "letters";
  if (/^Digit\d$/.test(code)) return "digits";
  if (/^F\d+$/.test(code)) return "function";
  if (code.startsWith("Num")) return "numpad";
  if (CONTROL_KEYS.has(code)) return "control";
  if (NAV_CODES.has(code)) return "navigation";
  if (/^(Shift|Control|Alt|Meta)(Left|Right)$/.test(code) || code === "ContextMenu")
    return "modifiers";
  return "symbols";
}

export const KEY_CODES: readonly KeyCodeRow[] = ROWS.map(
  ([code, key, keyCode, hidPage, hidId, scan]) => ({
    code,
    key,
    keyCode,
    ...(FIREFOX[code] ? { keyCodeFirefox: FIREFOX[code] } : {}),
    hidPage,
    hidId,
    scan,
    group: groupOf(code, hidPage),
  }),
);

const BY_CODE = new Map(KEY_CODES.map((row) => [row.code, row]));

/** Codes of one physical key by its DOM `code`, or null when the table does not have it. */
export function keyCodeRow(code: string): KeyCodeRow | null {
  return BY_CODE.get(code) ?? null;
}

const hex = (n: number, digits: number) => n.toString(16).toUpperCase().padStart(digits, "0");

/** A Set 1 make code as the bytes the keyboard sends: 0xE01C → "E0 1C". */
export function formatScanCode(scan: number): string {
  const digits = hex(scan, 2);
  return (digits.length % 2 ? `0${digits}` : digits).replace(/(..)(?=.)/g, "$1 ");
}

/** The 33 letters of the Russian ЙЦУКЕН layout by `code`, as Windows places them. */
export const RUSSIAN_KEYS: Readonly<Record<string, string>> = {
  Backquote: "ё",
  KeyQ: "й",
  KeyW: "ц",
  KeyE: "у",
  KeyR: "к",
  KeyT: "е",
  KeyY: "н",
  KeyU: "г",
  KeyI: "ш",
  KeyO: "щ",
  KeyP: "з",
  BracketLeft: "х",
  BracketRight: "ъ",
  KeyA: "ф",
  KeyS: "ы",
  KeyD: "в",
  KeyF: "а",
  KeyG: "п",
  KeyH: "р",
  KeyJ: "о",
  KeyK: "л",
  KeyL: "д",
  Semicolon: "ж",
  Quote: "э",
  KeyZ: "я",
  KeyX: "ч",
  KeyC: "с",
  KeyV: "м",
  KeyB: "и",
  KeyN: "т",
  KeyM: "ь",
  Comma: "б",
  Period: "ю",
};

/** A HID usage: "0x04", and with the page for the consumer page: "0x0C/0xE2". */
export function formatHid(row: Pick<KeyCodeRow, "hidPage" | "hidId">): string {
  const id = `0x${hex(row.hidId, row.hidId > 0xff ? 4 : 2)}`;
  return row.hidPage === 0x07 ? id : `0x${hex(row.hidPage, 2)}/${id}`;
}

/** Unicode code points of a printable `key` value: "a" → "U+0061"; "" for named keys. */
export function formatCodePoint(key: string): string {
  const points = [...key];
  if (points.length !== 1) return "";
  return `U+${hex(points[0].codePointAt(0) ?? 0, 4)}`;
}
