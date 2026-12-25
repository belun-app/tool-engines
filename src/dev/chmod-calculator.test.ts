import { describe, expect, it } from "vitest";
import {
  applySymbolicMode,
  calculateChmod,
  describeChmod,
  formatMode,
  modeToPermissions,
  parseLs,
  parseNumeric,
  parseSymbolic,
  permissionsToMode,
  shellQuote,
  umaskModes,
} from "./chmod-calculator.js";

describe("calculateChmod — numeric input", () => {
  it("describes 755", () => {
    const r = calculateChmod("755");
    expect(r).toMatchObject({
      kind: "numeric",
      numeric: "755",
      numericFull: "0755",
      symbolic: "rwxr-xr-x",
      ls: "-rwxr-xr-x",
      command: "chmod 755 file",
      symbolicCommand: "chmod u=rwx,g=rx,o=rx file",
      isValid: true,
      error: "",
    });
    expect(r.explanation).toEqual([
      "Owner (user): read, write and execute.",
      "Group: read and execute.",
      "Others: read and execute.",
    ]);
  });

  it("handles common modes (644, 600, 777, 000) and a leading zero", () => {
    expect(calculateChmod("644").symbolic).toBe("rw-r--r--");
    expect(calculateChmod("600").explanation[2]).toBe("Others: no access.");
    expect(calculateChmod("777").symbolic).toBe("rwxrwxrwx");
    expect(calculateChmod("000").symbolic).toBe("---------");
    expect(calculateChmod("0644").numeric).toBe("644");
    expect(calculateChmod("400").explanation[0]).toBe("Owner (user): read.");
  });

  it("reads one and two digits as chmod does: 7 = 007, 77 = 077", () => {
    expect(calculateChmod("7")).toMatchObject({
      isValid: true,
      numeric: "007",
      symbolic: "------rwx",
    });
    expect(calculateChmod("77").symbolic).toBe("---rwxrwx");
    expect(calculateChmod("75").numeric).toBe("075");
    expect(calculateChmod("00755").numeric).toBe("755");
    expect(calculateChmod("0").numeric).toBe("000");
  });

  it("renders special bits with s/S/t/T", () => {
    expect(calculateChmod("4755").symbolic).toBe("rwsr-xr-x");
    expect(calculateChmod("4755").numeric).toBe("4755");
    expect(calculateChmod("4755").symbolicCommand).toBe("chmod u=rwxs,g=rx,o=rx file");
    expect(calculateChmod("2745").symbolic).toBe("rwxr-Sr-x");
    expect(calculateChmod("1777").symbolic).toBe("rwxrwxrwt");
    expect(calculateChmod("1776").symbolic).toBe("rwxrwxrwT");
    const all = calculateChmod("7777");
    expect(all.symbolic).toBe("rwsrwsrwt");
    expect(all.explanation).toHaveLength(6);
    expect(calculateChmod("000").symbolicCommand).toBe("chmod u=,g=,o= file");
  });
});

describe("calculateChmod — ls -l input", () => {
  it("parses 9- and 10-character forms", () => {
    expect(calculateChmod("rwxr-xr-x").numeric).toBe("755");
    expect(calculateChmod("rwxr-xr-x").kind).toBe("ls");
    expect(calculateChmod("-rwsr-xr-t").numeric).toBe("5755");
    expect(calculateChmod("rwSr--r--").numeric).toBe("4644");
  });

  it("keeps the directory type in the ls card and the command", () => {
    const r = calculateChmod("drwxr-x---");
    expect(r).toMatchObject({ numeric: "750", fileType: "d", ls: "drwxr-x---" });
    expect(r.command).toBe("chmod 750 dir");
    expect(r.explanation[0]).toBe(
      "Owner (user): list the names inside; create, rename and delete files; enter with cd and open files by name.",
    );
    expect(calculateChmod("lrwxrwxrwx").ls).toBe("lrwxrwxrwx");
    expect(calculateChmod("lrwxrwxrwx").note).toMatch(/symbolic link/);
  });

  it("accepts the ACL and SELinux markers", () => {
    expect(calculateChmod("drwxr-xr-x+")).toMatchObject({ numeric: "755", fileType: "d" });
    expect(calculateChmod("drwxr-xr-x+").note).toMatch(/ACL/);
    expect(calculateChmod("-rw-r--r--.").note).toMatch(/SELinux/);
  });

  it("reads a whole ls -l line and uses the file name", () => {
    const r = calculateChmod("-rw-r--r--  1 anna staff  1290 Dec 24 10:05 notes.txt");
    expect(r).toMatchObject({ numeric: "644", command: "chmod 644 notes.txt" });
    expect(calculateChmod("drwxr-xr-x 2 root root 4096 2026-12-24 10:05 my docs").command).toBe(
      "chmod 755 'my docs'",
    );
    expect(
      calculateChmod("-rwxr-xr-x 1 a b 10 2026-12-24 10:05:00.000000000 +0300 run.sh").command,
    ).toBe("chmod 755 run.sh");
    expect(calculateChmod("lrwxrwxrwx 1 a b 7 Dec 1 2025 lib -> lib64").name).toBe("lib");
  });

  it("round-trips every numeric mode through the symbolic form", () => {
    for (let mode = 0; mode < 0o10000; mode += 0o111) {
      const oct = mode.toString(8).padStart(4, "0");
      const sym = calculateChmod(oct).symbolic;
      expect(calculateChmod(sym).numericFull, `${oct} -> ${sym}`).toBe(oct);
    }
  });
});

describe("calculateChmod — symbolic chmod expressions", () => {
  it("applies relative clauses to the base mode", () => {
    const r = calculateChmod("u+x", "en", { base: 0o644 });
    expect(r).toMatchObject({ kind: "expression", isValid: true, numeric: "744" });
    expect(r.note).toBe("u+x applied to 644 gives 744.");
    expect(calculateChmod("go-w", "en", { base: 0o777 }).numeric).toBe("755");
    expect(calculateChmod("a+r", "en", { base: 0o600 }).numeric).toBe("644");
  });

  it("sets absolute clauses whatever the base", () => {
    expect(calculateChmod("u=rwx,g=rx,o=rx", "en", { base: 0o000 }).numeric).toBe("755");
    expect(calculateChmod("u=rwx,go=", "en", { base: 0o777 }).numeric).toBe("700");
    expect(calculateChmod("a=r", "en", { base: 0o4755 }).numeric).toBe("444");
  });

  it("follows GNU rules for s, t, X, copies and the umask", () => {
    expect(applySymbolicMode("u+s", 0o755)).toBe(0o4755);
    expect(applySymbolicMode("+t", 0o777)).toBe(0o1777);
    expect(applySymbolicMode("g=u", 0o750)).toBe(0o770);
    expect(applySymbolicMode("o=g", 0o750)).toBe(0o755);
    // X: execute only for directories or files that already have some x
    expect(applySymbolicMode("a+X", 0o644)).toBe(0o644);
    expect(applySymbolicMode("a+X", 0o744)).toBe(0o755);
    expect(applySymbolicMode("a+X", 0o644, { dir: true })).toBe(0o755);
    // no who letter: the umask bits are left alone (chmod +w with umask 022)
    expect(applySymbolicMode("+w", 0o444)).toBe(0o644);
    expect(applySymbolicMode("+w", 0o444, { umask: 0 })).toBe(0o666);
    expect(applySymbolicMode("+x", 0o644)).toBe(0o755);
    // = on a directory keeps setgid unless the clause names it
    expect(applySymbolicMode("u=rwx,g=rx,o=rx", 0o2775, { dir: true })).toBe(0o2755);
    expect(applySymbolicMode("u=rwx,g=rx,o=rx", 0o2775)).toBe(0o755);
    expect(applySymbolicMode("g-s", 0o2775, { dir: true })).toBe(0o775);
  });

  it("keeps a directory's setgid on a 3- or 4-digit numeric mode, as GNU chmod does", () => {
    const r = calculateChmod("755", "en", { base: 0o2775, dir: true });
    expect(r.numeric).toBe("2755");
    expect(r.note).toMatch(/so 755 gives 2755\. Write 00755 to clear them/);
    expect(calculateChmod("0755", "en", { base: 0o2775, dir: true }).numeric).toBe("2755");
    expect(calculateChmod("00755", "en", { base: 0o2775, dir: true }).numeric).toBe("755");
    expect(calculateChmod("755", "en", { base: 0o2775 }).numeric).toBe("755");
    expect(calculateChmod("1755", "en", { base: 0o4775, dir: true }).numeric).toBe("5755");
  });

  it("explains a umask-limited clause", () => {
    const r = calculateChmod("+w", "en", { base: 0o444 });
    expect(r.numeric).toBe("644");
    expect(r.note).toMatch(/\+w names no u, g, o or a.*022.*Write a\+w/);
    expect(calculateChmod("+x", "en", { base: 0o644 }).note).not.toMatch(/umask/);
  });

  it("round-trips the symbolic command for every mode", () => {
    for (let mode = 0; mode < 0o10000; mode += 0o13) {
      const r = calculateChmod(formatMode(mode));
      const clauses = r.symbolicCommand.split(" ")[1];
      expect(applySymbolicMode(clauses, 0o7777 - mode), r.symbolicCommand).toBe(mode);
    }
  });
});

describe("calculateChmod — errors", () => {
  it("rejects bad input with a sentence and no stale result", () => {
    for (const bad of [
      "888",
      "75555",
      "rwxr-xr-",
      "rwxr-xr-q",
      "abc",
      "-7-5-5",
      "0o755",
      "RWXR-XR-X",
      "u+q",
      "u",
      "ux",
    ]) {
      const r = calculateChmod(bad);
      expect(r.isValid, bad).toBe(false);
      expect(r.symbolic, bad).toBe("");
      expect(r.command, bad).toBe("");
      expect(r.explanation, bad).toEqual([]);
      expect(r.error.length, bad).toBeGreaterThan(10);
    }
  });

  it("says what is wrong", () => {
    expect(calculateChmod("999").error).toMatch(/not octal digits/);
    expect(calculateChmod("75555").error).toMatch(/too large/);
    expect(calculateChmod("0o755").error).toMatch(/Drop the 0o prefix/);
    expect(calculateChmod("RWXR-XR-X").error).toMatch(/lower-case/);
    expect(calculateChmod("rwxr-xr-").error).toMatch(/has 8 characters/);
    expect(calculateChmod("-rwxr-xr-").error).toMatch(/one character short/);
    expect(calculateChmod("rwxr-xr-q").error).toMatch(
      /Character 9 is “q”; there only x, t, T or -/,
    );
    expect(calculateChmod("xrwr-xr-x").error).toMatch(/Character 1/);
    expect(calculateChmod("u+q").error).toMatch(/“q” in u\+q is not a chmod letter/);
    expect(calculateChmod("u").error).toMatch(/has no \+, - or =/);
    expect(calculateChmod("drwxr-xr-x 2 root").error).toMatch(/ls -l line/);
    expect(calculateChmod("hello").error).toMatch(/^Enter 1–4 octal digits/);
  });

  it("treats empty input as no input, not as 000", () => {
    const r = calculateChmod("  ");
    expect(r).toMatchObject({ kind: "empty", isValid: false, error: "", command: "" });
  });

  it("answers in Russian with Russian plurals", () => {
    expect(calculateChmod("999", "ru").error).toMatch(/не восьмеричные цифры/);
    expect(calculateChmod("rwxr-xr-", "ru").error).toMatch(/8 символов/);
    expect(calculateChmod("rwxr-x", "ru").error).toMatch(/6 символов/);
    expect(calculateChmod("rwxrwxrwxrw", "ru").error).toMatch(/11 символов/);
    expect(calculateChmod("u+q", "ru").error).toMatch(/«q» в u\+q — не буква chmod/);
  });
});

describe("explanation and warnings", () => {
  it("explains in Russian", () => {
    const r = calculateChmod("4750", "ru");
    expect(r.explanation[0]).toBe("Владелец: чтение, запись и выполнение.");
    expect(r.explanation[2]).toBe("Остальные: нет доступа.");
    expect(r.explanation[3]).toMatch(/^Setuid: программа/);
    expect(calculateChmod("u+x", "ru", { base: 0o644 }).note).toBe("u+x к правам 644 даёт 744.");
  });

  it("explains special bits by file type", () => {
    expect(calculateChmod("4644").explanation[3]).toMatch(/no effect/);
    expect(calculateChmod("2775", "en", { dir: true }).explanation[3]).toMatch(
      /new files inside get the directory's group/,
    );
    expect(calculateChmod("1777", "en", { dir: true }).explanation[3]).toMatch(
      /only a file's owner/,
    );
    expect(calculateChmod("1644").explanation[3]).toMatch(/Linux ignores it/);
    expect(calculateChmod("620", "en", { dir: true }).explanation[0]).toMatch(
      /write, which does nothing without execute/,
    );
  });

  it("warns about world-writable files and shared folders without sticky", () => {
    expect(calculateChmod("777").warnings).toEqual([
      "Any user on the system can change this file.",
    ]);
    expect(calculateChmod("777", "en", { dir: true }).warnings[0]).toMatch(/sticky bit \(1777/);
    expect(calculateChmod("1777", "en", { dir: true }).warnings).toEqual([]);
    expect(calculateChmod("755").warnings).toEqual([]);
  });
});

describe("helpers", () => {
  it("parseNumeric / parseSymbolic return null on junk and agree on valid input", () => {
    expect(parseNumeric("9")).toBeNull();
    expect(parseNumeric("17777")).toBeNull();
    expect(parseSymbolic("rwx")).toBeNull();
    expect(parseNumeric("640")).toEqual(parseSymbolic("rw-r-----"));
    const perms = parseNumeric("640");
    expect(perms && describeChmod(perms).symbolic).toBe("rw-r-----");
    expect(parseLs("drwxr-xr-x")?.type).toBe("d");
  });

  it("converts modes both ways and computes umask results", () => {
    for (const m of [0, 0o644, 0o4755, 0o7777]) {
      expect(permissionsToMode(modeToPermissions(m))).toBe(m);
    }
    expect(umaskModes(0o022)).toEqual({ file: 0o644, dir: 0o755 });
    expect(umaskModes(0o077)).toEqual({ file: 0o600, dir: 0o700 });
    expect(formatMode(0o1777)).toBe("1777");
  });

  it("quotes file names for the shell", () => {
    expect(shellQuote("run.sh")).toBe("run.sh");
    expect(shellQuote("отчёт.txt")).toBe("отчёт.txt");
    expect(shellQuote("-x")).toBe("./-x");
    expect(shellQuote("it's here")).toBe("'it'\\''s here'");
  });
});
