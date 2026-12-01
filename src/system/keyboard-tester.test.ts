import { describe, expect, it } from "vitest";
import {
  KEYBOARD_LAYOUT,
  KEY_CODES,
  KEY_COMBOS,
  KeySession,
  LAYOUT_SIZES,
  RUSSIAN_KEYS,
  STUCK_MS,
  allKeyCodes,
  buildLayout,
  checkCombo,
  countedKeys,
  describeKeyEvent,
  eventsToCsv,
  findKey,
  fitsRollover,
  formatCodePoint,
  formatHid,
  formatScanCode,
  guessTypingLayout,
  isAltGrPair,
  isChatter,
  keyCodeRow,
  keyName,
  layoutSizeRows,
  makeVerdict,
  placeKeys,
  pressesPerSecond,
  releaseKey,
  repeatStats,
  rolloverClass,
  suggestLayout,
  summarizeProgress,
} from "./keyboard-tester.js";

describe("KEYBOARD_LAYOUT", () => {
  it("is a full-size ANSI 104-key board (74 main + 13 nav + 17 numpad)", () => {
    const count = (id: string) =>
      KEYBOARD_LAYOUT.find((s) => s.id === id)?.rows.reduce((n, r) => n + r.keys.length, 0);
    expect(count("main")).toBe(74);
    expect(count("nav")).toBe(13);
    expect(count("numpad")).toBe(17);
    expect(allKeyCodes()).toHaveLength(104);
  });

  it("has no duplicate KeyboardEvent.code values", () => {
    const codes = allKeyCodes();
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("uses the standard ANSI 15-unit row widths in the main block", () => {
    const main = KEYBOARD_LAYOUT.find((s) => s.id === "main");
    // number row .. bottom row (the F-row has gaps and is skipped)
    const widths = main?.rows.slice(1).map((r) => r.keys.reduce((n, k) => n + (k.width ?? 1), 0));
    expect(widths).toEqual([15, 15, 15, 15, 15]);
  });

  it("lists codes in reading order", () => {
    const codes = allKeyCodes();
    expect(codes[0]).toBe("Escape");
    expect(codes.at(-1)).toBe("NumpadDecimal");
    expect(codes.indexOf("KeyQ")).toBeLessThan(codes.indexOf("KeyA"));
  });
});

describe("findKey", () => {
  it("finds keys in every section", () => {
    expect(findKey("KeyA")).toEqual({ code: "KeyA", label: "A" });
    expect(findKey("Space")).toMatchObject({ code: "Space", label: "Space", width: 6.25 });
    expect(findKey("ArrowUp")?.label).toBe("↑");
    expect(findKey("NumpadEnter")?.label).toBe("Enter");
  });

  it("returns null for unknown or empty codes", () => {
    expect(findKey("")).toBeNull();
    expect(findKey("F13")).toBeNull();
    expect(findKey("keya")).toBeNull();
  });
});

describe("describeKeyEvent", () => {
  it("returns the empty readout without code and key", () => {
    expect(describeKeyEvent({})).toEqual({
      code: "",
      key: "",
      keyCode: 0,
      location: "Standard",
      locationIndex: 0,
      onLayout: false,
    });
  });

  it("describes a letter key", () => {
    expect(describeKeyEvent({ code: "KeyA", key: "a", keyCode: 65, location: 0 })).toEqual({
      code: "KeyA",
      key: "a",
      keyCode: 65,
      location: "Standard",
      locationIndex: 0,
      onLayout: true,
    });
  });

  it("names the space bar and maps locations", () => {
    expect(describeKeyEvent({ code: "Space", key: " ", keyCode: 32 }).key).toBe("Space");
    expect(describeKeyEvent({ code: "ShiftLeft", key: "Shift", location: 1 }).location).toBe(
      "Left",
    );
    expect(describeKeyEvent({ code: "ShiftRight", key: "Shift", location: 2 }).location).toBe(
      "Right",
    );
    expect(describeKeyEvent({ code: "Numpad5", key: "5", location: 3 }).location).toBe("Numpad");
    expect(describeKeyEvent({ code: "KeyA", key: "a", location: 9 }).location).toBe("Standard");
    // the index lets a page show its own words (RU "Левая") instead of the English ones
    expect(describeKeyEvent({ code: "AltRight", key: "Alt", location: 2 }).locationIndex).toBe(2);
    expect(describeKeyEvent({ code: "KeyA", key: "a", location: 9 }).locationIndex).toBe(0);
  });

  it("handles keys off the layout, Cyrillic keys and bad keyCodes", () => {
    const r = describeKeyEvent({ code: "F13", key: "F13", keyCode: -1 });
    expect(r.onLayout).toBe(false);
    expect(r.keyCode).toBe(0);
    // Russian layout: the KeyF position produces "а"
    expect(describeKeyEvent({ code: "KeyF", key: "а" })).toMatchObject({
      key: "а",
      onLayout: true,
    });
    // key without code (some virtual keyboards)
    expect(describeKeyEvent({ key: "Unidentified" })).toMatchObject({ code: "", onLayout: false });
  });
});

describe("summarizeProgress", () => {
  it("starts at 0 % with every label remaining", () => {
    const p = summarizeProgress([]);
    expect(p).toMatchObject({ tested: 0, total: 104, percent: 0, complete: false });
    expect(p.remaining).toHaveLength(104);
    expect(p.remaining[0]).toBe("Esc");
  });

  it("counts only layout keys and ignores duplicates / unknown codes", () => {
    const p = summarizeProgress(["KeyA", "KeyA", "Space", "F13", ""]);
    expect(p.tested).toBe(2);
    // 2 / 104 = 1.92 % -> 2
    expect(p.percent).toBe(2);
    expect(p.remaining).not.toContain("A");
  });

  it("names duplicate keys apart in the untested list", () => {
    const pressed = allKeyCodes().filter((c) => !["ShiftRight", "Numpad7", "Digit7"].includes(c));
    expect(summarizeProgress(pressed).remaining).toEqual(["7", "Right Shift", "Num 7"]);
    const comma = summarizeProgress(allKeyCodes().filter((c) => c !== "Comma" && c !== "Period"));
    expect(comma.remaining).toEqual(["Comma", "Period"]);
    expect(comma.remainingCodes).toEqual(["Comma", "Period"]);
  });

  it("takes the page's words for the names", () => {
    const words = { left: "Левый", right: "Правый", num: "Num", names: { Comma: "Запятая" } };
    const p = summarizeProgress(
      allKeyCodes().filter((c) => !["ShiftLeft", "Comma"].includes(c)),
      KEYBOARD_LAYOUT,
      words,
    );
    expect(p.remaining).toEqual(["Левый Shift", "Запятая"]);
  });

  it("rounds the percentage", () => {
    // 52 / 104 = 50 %
    expect(summarizeProgress(allKeyCodes().slice(0, 52)).percent).toBe(50);
    // 103 / 104 = 99.04 % -> 99, not complete
    const p = summarizeProgress(allKeyCodes().slice(1));
    expect(p.percent).toBe(99);
    expect(p.complete).toBe(false);
    expect(p.remaining).toEqual(["Esc"]);
  });

  it("is complete once every key is pressed (accepts any iterable)", () => {
    const p = summarizeProgress(new Set(allKeyCodes()));
    expect(p).toMatchObject({ tested: 104, percent: 100, complete: true, remaining: [] });
  });
});

describe("buildLayout", () => {
  const count = (o: Parameters<typeof buildLayout>[0]) => allKeyCodes(buildLayout(o)).length;

  it("builds the common sizes with their real key counts", () => {
    expect(count({})).toBe(104);
    expect(count({ standard: "iso" })).toBe(105);
    expect(count({ size: "tkl" })).toBe(87);
    expect(count({ size: "tkl", standard: "iso" })).toBe(88);
    expect(count({ size: "laptop" })).toBe(78);
  });

  it("has no duplicate codes and full 15-unit rows in every variant", () => {
    for (const size of ["full", "tkl", "laptop"] as const)
      for (const standard of ["ansi", "iso"] as const)
        for (const os of ["win", "mac"] as const) {
          const layout = buildLayout({ size, standard, os });
          const codes = allKeyCodes(layout);
          expect(new Set(codes).size, `${size}/${standard}/${os}`).toBe(codes.length);
          const placed = placeKeys(layout).keys.filter((key) => key.section === "main");
          // rows 1-5 (number row .. bottom row) end exactly at 15 units
          for (const row of [1.25, 2.25, 3.25, 4.25, 5.25]) {
            const right = Math.max(
              ...placed
                .filter((key) => key.y + key.h > row && key.y <= row)
                .map((key) => key.x + key.w),
            );
            expect(right, `${size}/${standard}/${os} row ${row}`).toBe(15);
          }
        }
  });

  it("ISO adds IntlBackslash and a tall Enter; ANSI has neither", () => {
    expect(findKey("IntlBackslash", buildLayout({ standard: "iso" }))).not.toBeNull();
    expect(findKey("Enter", buildLayout({ standard: "iso" }))?.height).toBe(2);
    expect(findKey("IntlBackslash")).toBeNull();
  });

  it("laptop drops the numpad and nav cluster but keeps the arrows", () => {
    const laptop = buildLayout({ size: "laptop" });
    expect(laptop.map((s) => s.id)).toEqual(["main"]);
    expect(findKey("ArrowUp", laptop)).not.toBeNull();
    expect(findKey("Numpad7", laptop)).toBeNull();
    expect(findKey("Home", laptop)).toBeNull();
  });

  it("Mac labels Cmd/Opt and drops keys a Mac keyboard does not have", () => {
    const mac = buildLayout({ os: "mac" });
    expect(findKey("MetaLeft", mac)?.label).toBe("Cmd");
    expect(findKey("AltLeft", mac)?.label).toBe("Opt");
    expect(findKey("ContextMenu", mac)).toBeNull();
    expect(findKey("Insert", mac)).toBeNull();
    expect(findKey("F13", mac)).not.toBeNull();
  });
});

describe("RUSSIAN_KEYS", () => {
  it("covers the 33 letters once, on keys the code table has", () => {
    const letters = Object.values(RUSSIAN_KEYS);
    expect([...letters].sort((a, b) => a.localeCompare(b, "ru")).join("")).toBe(
      "абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
    );
    for (const code of Object.keys(RUSSIAN_KEYS)) expect(keyCodeRow(code), code).not.toBeNull();
    expect(guessTypingLayout(new Map(Object.entries(RUSSIAN_KEYS)))).toBe("russian");
  });
});

describe("placeKeys", () => {
  const byCode = (code: string, opts?: Parameters<typeof placeKeys>[1]) =>
    placeKeys(KEYBOARD_LAYOUT, opts).keys.find((key) => key.code === code);

  it("draws a proportional board: 23 units wide, Backspace 2u, Space 6.25u", () => {
    const placed = placeKeys();
    expect(placed.width).toBe(23);
    expect(placed.height).toBe(6.25);
    expect(byCode("Backspace")?.w).toBe(2);
    expect(byCode("Space")?.w).toBe(6.25);
  });

  it("puts the up arrow above the down arrow and makes numpad + and Enter two rows tall", () => {
    const up = byCode("ArrowUp");
    const down = byCode("ArrowDown");
    expect(up?.x).toBe(down?.x);
    expect(up?.w).toBe(1);
    expect((down?.y ?? 0) - (up?.y ?? 0)).toBe(1);
    expect(byCode("NumpadAdd")?.h).toBe(2);
    expect(byCode("NumpadEnter")?.h).toBe(2);
    // the numpad is a 4-column grid: 4 and 7 share a column, + sits in the 4th
    expect(byCode("Numpad4")?.x).toBe(byCode("Numpad7")?.x);
    expect(byCode("NumpadAdd")?.x).toBe(byCode("NumpadSubtract")?.x);
  });

  it("stacks nav and numpad under the main block on narrow screens", () => {
    const opts = { stacked: true };
    const placed = placeKeys(KEYBOARD_LAYOUT, opts);
    expect(placed.width).toBe(15);
    expect(placed.lowerY).toBe(6.75);
    expect(placed.height).toBe(13);
    expect(placeKeys().lowerY).toBeNull();
    const esc = byCode("Escape", opts);
    const prt = byCode("PrintScreen", opts);
    expect(esc?.x).toBe(0);
    expect(prt?.x).toBe(0);
    expect(prt?.y).toBeGreaterThan(6);
    expect(prt?.y).toBe(placed.lowerY);
  });

  it("draws every block at one scale, stacked or not", () => {
    const size = (stacked: boolean) =>
      placeKeys(KEYBOARD_LAYOUT, { stacked }).keys.map((key) => [key.code, key.w, key.h]);
    expect(size(true)).toEqual(size(false));
    for (const code of ["KeyA", "PrintScreen", "ArrowUp", "Numpad7"]) {
      expect(byCode(code, { stacked: true }), code).toMatchObject({ w: 1, h: 1 });
    }
  });
});

describe("keyName", () => {
  it("adds the side or Num to paired keys", () => {
    expect(keyName({ code: "ShiftLeft", label: "Shift", side: "left" })).toBe("Left Shift");
    expect(keyName({ code: "Numpad7", label: "7", numpad: true })).toBe("Num 7");
    expect(keyName({ code: "KeyA", label: "A" })).toBe("A");
  });
});

describe("isChatter", () => {
  it("flags a fresh press that follows the release faster than the threshold", () => {
    expect(isChatter(1000, 1020, 50)).toBe(true);
    expect(isChatter(1000, 1080, 50)).toBe(false);
  });

  it("never flags auto-repeat or a first press", () => {
    expect(isChatter(1000, 1010, 50, true)).toBe(false);
    expect(isChatter(undefined, 1010, 50)).toBe(false);
  });
});

describe("isAltGrPair", () => {
  it("matches Windows' fake Left Ctrl in front of AltGr (same timeStamp)", () => {
    expect(
      isAltGrPair(
        { code: "ControlLeft", timeStamp: 1234.5 },
        { code: "AltRight", timeStamp: 1234.5 },
      ),
    ).toBe(true);
    expect(
      isAltGrPair({ code: "ControlLeft", timeStamp: 1000 }, { code: "AltRight", timeStamp: 1001 }),
    ).toBe(true);
  });

  it("keeps a real Left Ctrl: later Right Alt, another key, or Right Ctrl", () => {
    expect(
      isAltGrPair({ code: "ControlLeft", timeStamp: 1000 }, { code: "AltRight", timeStamp: 1080 }),
    ).toBe(false);
    expect(
      isAltGrPair({ code: "ControlLeft", timeStamp: 1000 }, { code: "KeyA", timeStamp: 1000 }),
    ).toBe(false);
    expect(
      isAltGrPair({ code: "ControlRight", timeStamp: 1000 }, { code: "AltRight", timeStamp: 1000 }),
    ).toBe(false);
    expect(
      isAltGrPair({ code: "ControlLeft", timeStamp: 1000 }, { code: "AltRight", timeStamp: 999 }),
    ).toBe(false);
    expect(
      isAltGrPair(
        { code: "ControlLeft", timeStamp: Number.NaN },
        { code: "AltRight", timeStamp: 1 },
      ),
    ).toBe(false);
  });
});

describe("releaseKey", () => {
  it("releases only the key that went up", () => {
    expect(releaseKey(["KeyA", "KeyS"], "KeyA")).toEqual(["KeyS"]);
  });

  it("releasing Cmd also releases letters macOS never sent a keyup for", () => {
    expect(releaseKey(["MetaLeft", "KeyC", "ShiftLeft"], "MetaLeft")).toEqual(["ShiftLeft"]);
  });
});

describe("compact layouts (75, 65, 60 %)", () => {
  it("have the key counts the boards are sold under, minus Fn", () => {
    const rows = Object.fromEntries(layoutSizeRows().map((r) => [r.size, r]));
    expect([rows.full.ansi, rows.full.iso]).toEqual([104, 105]);
    expect([rows.tkl.ansi, rows.tkl.iso]).toEqual([87, 88]);
    // 84- and 68-key boards: one key is Fn, which sends nothing.
    expect(rows["75"].ansi).toBe(83);
    expect(rows["65"].ansi).toBe(67);
    expect(rows["60"].ansi).toBe(61);
    for (const r of Object.values(rows)) {
      expect(r.iso, r.size).toBe(r.ansi + 1);
      expect(r.lacks.length, r.size).toBeGreaterThanOrEqual(104 - r.ansi);
    }
  });

  it("every row is 16 units (75, 65) or 15 (60), without duplicate codes", () => {
    for (const size of ["75", "65", "60"] as const)
      for (const standard of ["ansi", "iso"] as const)
        for (const os of ["win", "mac"] as const) {
          const layout = buildLayout({ size, standard, os });
          const want = size === "60" ? 15 : 16;
          const widths = layout[0].rows.map((r) =>
            r.keys.reduce((n, key) => n + (key.gap ?? 0) + (key.width ?? 1), 0),
          );
          // On a 60 % ISO board the A row ends before the tall Enter of the row above.
          const expected = widths.map((_, i) =>
            size === "60" && standard === "iso" && i === 2 ? 13.5 : want,
          );
          expect(widths, `${size} ${standard} ${os}`).toEqual(expected);
          const codes = allKeyCodes(layout);
          expect(new Set(codes).size).toBe(codes.length);
        }
  });

  it("no two keys overlap in any layout", () => {
    const overlaps: string[] = [];
    for (const size of LAYOUT_SIZES)
      for (const standard of ["ansi", "iso"] as const)
        for (const os of ["win", "mac"] as const) {
          const { keys } = placeKeys(buildLayout({ size, standard, os }));
          for (const [i, a] of keys.entries())
            for (const b of keys.slice(i + 1)) {
              const apart =
                a.x + a.w <= b.x + 1e-9 ||
                b.x + b.w <= a.x + 1e-9 ||
                a.y + a.h <= b.y + 1e-9 ||
                b.y + b.h <= a.y + 1e-9;
              if (!apart) overlaps.push(`${size} ${standard} ${os}: ${a.code} / ${b.code}`);
            }
        }
    expect(overlaps).toEqual([]);
  });

  it("65 % and 60 % start with Esc and have no gap under a function row", () => {
    for (const size of ["65", "60"] as const) {
      const layout = buildLayout({ size });
      expect(allKeyCodes(layout)[0]).toBe("Escape");
      expect(findKey("F1", layout)).toBeNull();
      expect(placeKeys(layout).height).toBe(5);
    }
    expect(placeKeys(buildLayout({ size: "75" })).height).toBe(6.25);
  });
});

describe("summarizeProgress with excluded keys", () => {
  it("leaves them out of the count and of the untested list", () => {
    const layout = buildLayout({ size: "60" });
    const rest = allKeyCodes(layout).filter((c) => c !== "ContextMenu");
    const p = summarizeProgress(rest, layout, undefined, ["ContextMenu"]);
    expect(p).toMatchObject({ tested: 60, total: 60, percent: 100, complete: true, remaining: [] });
  });
});

describe("suggestLayout", () => {
  it("IntlBackslash on ANSI means an ISO board", () => {
    expect(suggestLayout("IntlBackslash", { standard: "ansi" })).toBe("iso");
    expect(suggestLayout("IntlBackslash", { standard: "iso" })).toBeNull();
  });
  it("numpad codes without a numpad: Num Lock layer on laptops, full size on TKL", () => {
    expect(suggestLayout("Numpad4", { size: "laptop" })).toBe("numlock");
    expect(suggestLayout("Numpad4", { size: "60" })).toBe("numlock");
    expect(suggestLayout("Numpad4", { size: "tkl" })).toBe("full");
    expect(suggestLayout("Numpad4", { size: "full" })).toBeNull();
  });
  it("other keys only a bigger layout has; unknown keys and keys on the layout: nothing", () => {
    expect(suggestLayout("Home", { size: "laptop" })).toBe("full");
    expect(suggestLayout("AudioVolumeUp", { size: "laptop" })).toBeNull();
    expect(suggestLayout("AudioVolumeUp", {})).toBeNull();
    expect(suggestLayout("KeyA", { size: "60" })).toBeNull();
  });
});

describe("key code table", () => {
  it("has every key of every layout", () => {
    for (const size of LAYOUT_SIZES)
      for (const standard of ["ansi", "iso"] as const)
        for (const os of ["win", "mac"] as const)
          for (const code of allKeyCodes(buildLayout({ size, standard, os })))
            expect(keyCodeRow(code), code).not.toBeNull();
  });

  it("has no duplicate code, HID usage or scan code", () => {
    for (const pick of [
      (r: (typeof KEY_CODES)[number]) => r.code,
      (r: (typeof KEY_CODES)[number]) => formatHid(r),
      (r: (typeof KEY_CODES)[number]) => formatScanCode(r.scan),
    ]) {
      const all = KEY_CODES.map(pick);
      expect(new Set(all).size).toBe(all.length);
    }
  });

  // "USB" and "Win" columns of Chromium's ui/events/keycodes/dom/dom_code_data.inc (the engine's
  // own numbers come from Microsoft's table). Windows messages name Pause 0x45 and Num Lock
  // 0xE045; on the wire they are E1 1D 45 and 45, so those two are checked apart.
  it("agrees with Chromium's table", () => {
    const chromium: [string, number, number][] = [
      ["KeyA", 0x04, 0x1e],
      ["KeyM", 0x10, 0x32],
      ["KeyQ", 0x14, 0x10],
      ["KeyZ", 0x1d, 0x2c],
      ["Digit1", 0x1e, 0x02],
      ["Digit0", 0x27, 0x0b],
      ["Enter", 0x28, 0x1c],
      ["Escape", 0x29, 0x01],
      ["Backspace", 0x2a, 0x0e],
      ["Tab", 0x2b, 0x0f],
      ["Space", 0x2c, 0x39],
      ["Backslash", 0x31, 0x2b],
      ["Backquote", 0x35, 0x29],
      ["CapsLock", 0x39, 0x3a],
      ["F1", 0x3a, 0x3b],
      ["F11", 0x44, 0x57],
      ["F12", 0x45, 0x58],
      ["PrintScreen", 0x46, 0xe037],
      ["ScrollLock", 0x47, 0x46],
      ["Insert", 0x49, 0xe052],
      ["PageDown", 0x4e, 0xe051],
      ["ArrowRight", 0x4f, 0xe04d],
      ["ArrowUp", 0x52, 0xe048],
      ["NumpadDivide", 0x54, 0xe035],
      ["NumpadMultiply", 0x55, 0x37],
      ["NumpadEnter", 0x58, 0xe01c],
      ["Numpad1", 0x59, 0x4f],
      ["Numpad0", 0x62, 0x52],
      ["NumpadDecimal", 0x63, 0x53],
      ["IntlBackslash", 0x64, 0x56],
      ["ContextMenu", 0x65, 0xe05d],
      ["F13", 0x68, 0x64],
      ["F24", 0x73, 0x76],
    ];
    for (const [code, hidId, scan] of chromium)
      expect(keyCodeRow(code), code).toMatchObject({ hidPage: 7, hidId, scan });
    expect(keyCodeRow("Pause")).toMatchObject({ hidId: 0x48, scan: 0xe11d45 });
    expect(keyCodeRow("NumLock")).toMatchObject({ hidId: 0x53, scan: 0x45 });
    expect(keyCodeRow("MetaRight")).toMatchObject({ hidId: 0xe7, scan: 0xe05c, keyCode: 92 });
    expect(keyCodeRow("AudioVolumeMute")).toMatchObject({ hidPage: 0x0c, hidId: 0xe2 });
  });

  it("keyCode follows the code points of A–Z, 0–9 and F1 = 112", () => {
    for (let i = 0; i < 26; i++)
      expect(keyCodeRow(`Key${String.fromCharCode(65 + i)}`)?.keyCode).toBe(65 + i);
    for (let i = 0; i < 10; i++) {
      expect(keyCodeRow(`Digit${i}`)?.keyCode).toBe(48 + i);
      expect(keyCodeRow(`Numpad${i}`)?.keyCode).toBe(96 + i);
    }
    expect(keyCodeRow("F24")?.keyCode).toBe(135);
    expect(keyCodeRow("Semicolon")).toMatchObject({ keyCode: 186, keyCodeFirefox: 59 });
    expect(keyCodeRow("KeyA")?.keyCodeFirefox).toBeUndefined();
    expect(keyCodeRow("Fn")).toBeNull();
  });

  it("formats scan codes as bytes, HID usages with their page, characters as code points", () => {
    expect(formatScanCode(0x1e)).toBe("1E");
    expect(formatScanCode(0x01)).toBe("01");
    expect(formatScanCode(0xe01c)).toBe("E0 1C");
    expect(formatScanCode(0xe11d45)).toBe("E1 1D 45");
    expect(formatHid({ hidPage: 7, hidId: 4 })).toBe("0x04");
    expect(formatHid({ hidPage: 0x0c, hidId: 0xe2 })).toBe("0x0C/0xE2");
    expect(formatHid({ hidPage: 0x0c, hidId: 0x224 })).toBe("0x0C/0x0224");
    expect(formatCodePoint("a")).toBe("U+0061");
    expect(formatCodePoint("Й")).toBe("U+0419");
    expect(formatCodePoint("😀")).toBe("U+1F600");
    expect(formatCodePoint("Enter")).toBe("");
    expect(formatCodePoint("")).toBe("");
  });
});

describe("KeySession", () => {
  const press = (s: KeySession, code: string, at: number, hold = 60) => {
    const d = s.down(code, code, at, false, 50);
    const u = s.up(code, code, at + hold);
    return { d, u };
  };

  it("counts presses, hold times and gaps", () => {
    const s = new KeySession();
    expect(press(s, "KeyA", 1000, 80).d).toEqual({ chatter: false, first: true });
    const second = press(s, "KeyA", 1200, 40);
    expect(second.d).toEqual({ gap: 120, chatter: false, first: false });
    expect(second.u).toEqual({ hold: 40, upOnly: false, released: ["KeyA"] });
    expect(s.keys.get("KeyA")).toMatchObject({ presses: 2, holdMin: 40, holdMax: 80, holds: 2 });
    expect(s.held.size).toBe(0);
  });

  it("flags chatter and re-counts it under another threshold", () => {
    const s = new KeySession();
    press(s, "KeyE", 0);
    expect(press(s, "KeyE", 72).d).toMatchObject({ gap: 12, chatter: true });
    press(s, "KeyE", 200); // 68 ms after the release at 132
    expect(s.chatterCount(50)).toBe(1);
    expect(s.chatterCount(80)).toBe(2);
    expect(s.chatterCount(10)).toBe(0);
    expect(s.chatterCount(80, "KeyX")).toBe(0);
  });

  it("auto-repeat is one press; delay and speed are measured", () => {
    const s = new KeySession();
    s.down("KeyA", "a", 0, false, 50);
    for (let i = 0; i < 10; i++) s.down("KeyA", "a", 500 + i * 33, true, 50);
    expect(s.keys.get("KeyA")?.presses).toBe(1);
    expect(s.repeat?.code).toBe("KeyA");
    expect(s.repeat?.delay).toBe(500);
    expect(s.repeat?.rate).toBeCloseTo(30.3, 1);
    expect(s.chatterCount(80)).toBe(0);
  });

  it("repeatStats needs three repeats and a positive span", () => {
    expect(repeatStats(0, [500, 533])).toBeNull();
    expect(repeatStats(0, [500, 500, 500])).toBeNull();
    expect(repeatStats(0, [250, 350, 450])).toEqual({ delay: 250, rate: 10 });
  });

  it("a repeat of a key that was never seen going down counts as a press", () => {
    const s = new KeySession();
    expect(s.down("KeyA", "a", 10, true, 50)).toEqual({ chatter: false, first: true });
    expect(s.has("KeyA")).toBe(true);
  });

  it("PrintScreen: a keyup without a keydown counts once", () => {
    const s = new KeySession();
    expect(s.up("PrintScreen", "PrintScreen", 5)).toEqual({ upOnly: true, released: [] });
    expect(s.has("PrintScreen")).toBe(true);
    expect(s.up("PrintScreen", "PrintScreen", 50).upOnly).toBe(false);
  });

  it("most keys at once, with and without modifiers", () => {
    const s = new KeySession();
    for (const c of ["ShiftLeft", "KeyW", "KeyA", "Space"]) s.down(c, c, 0, false, 50);
    expect([s.maxHeld, s.maxCounted]).toEqual([4, 3]);
    s.up("KeyW", "w", 10);
    expect(s.maxHeld).toBe(4);
  });

  it("release() drops held keys without making the next press look like chatter", () => {
    const s = new KeySession();
    press(s, "KeyA", 0);
    s.down("KeyA", "a", 500, false, 50);
    expect(s.release()).toEqual(["KeyA"]);
    expect(s.down("KeyA", "a", 501, false, 50).chatter).toBe(false);
  });

  it("keeps at most 5000 log events and says how many it dropped", () => {
    const s = new KeySession();
    for (let i = 0; i < 2600; i++) press(s, "KeyA", i * 300);
    expect(s.events.length).toBe(5000);
    expect(s.dropped).toBe(200);
    s.reset();
    expect([s.events.length, s.dropped, s.keys.size]).toEqual([0, 0, 0]);
  });
});

describe("combinations and rollover", () => {
  it("no preset holds Ctrl, Alt or Win (Ctrl+W closes the tab)", () => {
    for (const c of KEY_COMBOS) {
      expect(c.codes.length, c.id).toBeGreaterThan(2);
      for (const code of c.codes) {
        expect(code, c.id).not.toMatch(/^(Control|Alt|Meta)/);
        expect(findKey(code), code).not.toBeNull();
      }
    }
    expect(new Set(KEY_COMBOS.map((c) => c.id)).size).toBe(KEY_COMBOS.length);
  });

  it("checkCombo: arrived, missing, extra", () => {
    const combo = { id: "x", codes: ["KeyW", "KeyA", "Space"] };
    expect(checkCombo(combo, ["KeyW", "Space", "KeyE"])).toEqual({
      arrived: ["KeyW", "Space"],
      missing: ["KeyA"],
      extra: ["KeyE"],
      complete: false,
    });
    expect(checkCombo(combo, combo.codes).complete).toBe(true);
  });

  it("noteCombo keeps the best attempt", () => {
    const s = new KeySession();
    const combo = { id: "x", codes: ["KeyW", "KeyA", "Space"] };
    s.down("KeyW", "w", 0, false, 50);
    s.down("KeyA", "a", 1, false, 50);
    s.noteCombo(combo);
    s.up("KeyA", "a", 2);
    s.noteCombo(combo);
    expect(s.combos.get("x")).toMatchObject({ arrived: ["KeyW", "KeyA"], missing: ["Space"] });
    s.down("KeyA", "a", 100, false, 50);
    s.down("Space", " ", 101, false, 50);
    expect(s.noteCombo(combo).complete).toBe(true);
    s.up("Space", " ", 102);
    s.noteCombo(combo);
    expect(s.combos.get("x")?.complete).toBe(true);
  });

  it("modifiers do not count against the six-key report", () => {
    expect(countedKeys(["ShiftLeft", "KeyW", "KeyW", "AltRight"])).toEqual(["KeyW"]);
    const six = ["KeyA", "KeyS", "KeyD", "KeyJ", "KeyK", "KeyL"];
    expect(fitsRollover(["ShiftLeft", "ControlLeft", ...six])).toBe(true);
    expect(fitsRollover([...six, "KeyF"])).toBe(false);
    expect(fitsRollover(six, 2)).toBe(false);
  });

  it("rolloverClass", () => {
    expect([0, 1, 2, 3, 5, 6, 7, 20].map(rolloverClass)).toEqual([
      "none",
      "none",
      "low",
      "mid",
      "mid",
      "six",
      "many",
      "many",
    ]);
  });
});

describe("makeVerdict", () => {
  const opt = { now: 1000, thresholdMs: 50 };
  it("empty → partial → ok", () => {
    const s = new KeySession();
    const codes = ["KeyA", "KeyB"];
    expect(makeVerdict(s, codes, opt)).toMatchObject({ state: "empty", untested: codes });
    s.down("KeyA", "a", 0, false, 50);
    s.up("KeyA", "a", 50);
    expect(makeVerdict(s, codes, opt)).toMatchObject({ state: "partial", tested: 1, total: 2 });
    s.down("KeyB", "b", 100, false, 50);
    s.up("KeyB", "b", 150);
    expect(makeVerdict(s, codes, opt)).toMatchObject({ state: "ok", untested: [] });
  });

  it("reports chatter with the count, presses and shortest gap, worst key first", () => {
    const s = new KeySession();
    const tap = (code: string, at: number) => {
      s.down(code, code, at, false, 50);
      s.up(code, code, at + 30);
    };
    tap("KeyA", 0);
    tap("KeyA", 50);
    tap("KeyB", 1000);
    tap("KeyB", 1038);
    tap("KeyB", 1100);
    tap("KeyB", 1135);
    const v = makeVerdict(s, ["KeyA", "KeyB"], { ...opt, now: 2000 });
    expect(v.state).toBe("problem");
    expect(v.chatter).toEqual([
      { code: "KeyB", count: 3, presses: 4, minGap: 5 },
      { code: "KeyA", count: 1, presses: 2, minGap: 20 },
    ]);
  });

  it("a key down for ten seconds is listed as stuck", () => {
    const s = new KeySession();
    s.down("KeyA", "a", 0, false, 50);
    expect(makeVerdict(s, ["KeyA"], { now: STUCK_MS - 1, thresholdMs: 50 }).stuck).toEqual([]);
    expect(makeVerdict(s, ["KeyA"], { now: STUCK_MS, thresholdMs: 50 })).toMatchObject({
      state: "problem",
      stuck: ["KeyA"],
    });
  });
});

describe("eventsToCsv", () => {
  it("writes one row per event with times in ms", () => {
    const s = new KeySession();
    s.down("KeyA", "a", 100, false, 50);
    s.up("KeyA", "a", 160.44);
    s.down("KeyA", "a", 180, false, 50);
    expect(eventsToCsv(s.events).split("\r\n")).toEqual([
      "time_ms,event,code,key,gap_ms,held_ms",
      "0,down,KeyA,a,,",
      "60.4,up,KeyA,a,,60.4",
      "80,down,KeyA,a,19.6,",
      "",
    ]);
  });

  it("quotes separators and disarms formulas", () => {
    const csv = eventsToCsv([
      { t: 0, type: "down", code: "Comma", key: "," },
      { t: 1, type: "down", code: "Equal", key: "=" },
      { t: 2, type: "down", code: "Quote", key: '"' },
    ]);
    expect(csv).toContain('0,down,Comma,",",,');
    expect(csv).toContain(`1,down,Equal,"'=",,`);
    expect(csv).toContain('2,down,Quote,"""",,');
  });
});

describe("guessTypingLayout", () => {
  const guess = (o: Record<string, string>) => guessTypingLayout(new Map(Object.entries(o)));
  it("recognises the common layouts", () => {
    expect(guess({ KeyQ: "a", KeyA: "q" })).toBe("azerty");
    expect(guess({ KeyY: "z", KeyQ: "q" })).toBe("qwertz");
    expect(guess({ KeyQ: "q", KeyW: "w", KeyY: "y", KeyA: "a" })).toBe("qwerty");
    expect(guess({ KeyS: "o", KeyD: "e" })).toBe("dvorak");
    expect(guess({ KeyE: "f", KeyR: "p" })).toBe("colemak");
    expect(guess({ KeyS: "ы" })).toBe("russian");
    expect(guess({ KeyS: "і" })).toBe("ukrainian");
    expect(guess({ KeyO: "ў", KeyS: "ы" })).toBe("belarusian");
  });
  it("stays silent without enough evidence or with a contradiction", () => {
    expect(guess({})).toBeNull();
    expect(guess({ KeyQ: "q", KeyW: "w" })).toBeNull();
    expect(guess({ KeyQ: "q", KeyW: "w", KeyA: "a", KeyS: "s", KeyZ: "x" })).toBeNull();
  });
});

describe("pressesPerSecond", () => {
  it("is one second over gap plus hold", () => {
    expect(pressesPerSecond(50, 50)).toBe(10);
    expect(pressesPerSecond(30, 70)).toBe(10);
  });
});
