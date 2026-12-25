/**
 * chmod calculator engine. Reads three kinds of input and describes the resulting mode:
 *
 * - an octal mode as chmod takes it: 1 to 4 significant digits, "7" is 007, "00755" is 755;
 * - a permission string from `ls -l`: nine characters (rwxr-xr-x), optionally led by the
 *   file type (drwxr-xr-x) and followed by the ACL / SELinux marker (+ or .); a whole
 *   `ls -l` line is accepted too and its file name is used in the command;
 * - a symbolic chmod expression (u+x, go-w, a=rX, u=rwx,g=rx,o=, g=u) applied to a base
 *   mode, with the GNU coreutils rules: no who letter means "all, except the umask bits",
 *   X adds execute only to directories and to files that already have some execute bit,
 *   `=` keeps a directory's setuid and setgid bits unless the clause names them.
 *
 * Invalid input gives `isValid: false` and an `error` sentence that says what is wrong.
 */

export type ChmodLang = "en" | "ru";

export interface PermissionTriad {
  read: boolean;
  write: boolean;
  execute: boolean;
}

export interface Permissions {
  owner: PermissionTriad;
  group: PermissionTriad;
  others: PermissionTriad;
  setuid: boolean;
  setgid: boolean;
  sticky: boolean;
}

/** What the input was read as. */
export type ChmodInputKind = "empty" | "numeric" | "ls" | "expression" | "invalid";

export interface ChmodResult {
  kind: ChmodInputKind;
  /** The mode as a number, 0 to 0o7777 (0 when invalid). */
  mode: number;
  /** Shortest numeric form, e.g. "755" or "4755" when special bits are set */
  numeric: string;
  /** Always four octal digits, e.g. "0755" */
  numericFull: string;
  /** Nine-character symbolic form, e.g. "rwxr-xr-x" */
  symbolic: string;
  /** File type character used in the ls line: "-" file, "d" directory, "l" link, … */
  fileType: string;
  /** ls -l style string with the file type, e.g. "-rwxr-xr-x" or "drwxr-xr-x" */
  ls: string;
  /** chmod command with the octal mode, e.g. "chmod 755 file" */
  command: string;
  /** The same mode written as symbolic clauses, e.g. "chmod u=rwx,g=rx,o=rx file" */
  symbolicCommand: string;
  /** Plain-language lines, one per audience plus any special bits */
  explanation: string[];
  /** Risky settings worth a second look (world-writable, …) */
  warnings: string[];
  /** One neutral line about how the input was read (expression on a base, umask, ACL). */
  note: string;
  /** Why the input was rejected; empty when valid. */
  error: string;
  /** File name taken from a pasted `ls -l` line, if there was one. */
  name: string;
  permissions: Permissions;
  isValid: boolean;
}

export interface ChmodOptions {
  /** Mode a symbolic expression is applied to (u+x adds to this). Default 0o644. */
  base?: number;
  /** Treat the target as a directory: changes X, the explanation and the command. */
  dir?: boolean;
  /** umask used by clauses without u, g, o or a. Default 0o022. */
  umask?: number;
  /** File name for the commands when the input is not an ls -l line that names one. */
  name?: string;
}

const MODE_BITS = 0o7777;
const S_ISUID = 0o4000;
const S_ISGID = 0o2000;
const S_ISVTX = 0o1000;

const EMPTY_TRIAD: PermissionTriad = { read: false, write: false, execute: false };

function emptyPermissions(): Permissions {
  return {
    owner: { ...EMPTY_TRIAD },
    group: { ...EMPTY_TRIAD },
    others: { ...EMPTY_TRIAD },
    setuid: false,
    setgid: false,
    sticky: false,
  };
}

function triadFromDigit(digit: number): PermissionTriad {
  return {
    read: (digit & 4) !== 0,
    write: (digit & 2) !== 0,
    execute: (digit & 1) !== 0,
  };
}

function triadToDigit(triad: PermissionTriad): number {
  return (triad.read ? 4 : 0) + (triad.write ? 2 : 0) + (triad.execute ? 1 : 0);
}

/** Mode number (0 to 0o7777) from a permission set. */
export function permissionsToMode(perms: Permissions): number {
  const special = (perms.setuid ? 4 : 0) + (perms.setgid ? 2 : 0) + (perms.sticky ? 1 : 0);
  return (
    (special << 9) |
    (triadToDigit(perms.owner) << 6) |
    (triadToDigit(perms.group) << 3) |
    triadToDigit(perms.others)
  );
}

/** Permission set from a mode number; bits above 0o7777 are ignored. */
export function modeToPermissions(mode: number): Permissions {
  return {
    owner: triadFromDigit((mode >> 6) & 7),
    group: triadFromDigit((mode >> 3) & 7),
    others: triadFromDigit(mode & 7),
    setuid: (mode & S_ISUID) !== 0,
    setgid: (mode & S_ISGID) !== 0,
    sticky: (mode & S_ISVTX) !== 0,
  };
}

/**
 * Parse an octal mode the way chmod does: "755", "0644", "4755", "7" (= 007), "00755".
 * Returns null on anything else or on a value above 7777.
 */
export function parseNumeric(input: string): Permissions | null {
  const trimmed = input.trim();
  if (!/^[0-7]+$/.test(trimmed)) return null;
  const significant = trimmed.replace(/^0+(?=.)/, "");
  if (significant.length > 4) return null;
  return modeToPermissions(Number.parseInt(significant, 8));
}

const LS_TYPES = "-dlcbps";
const LS_RE = /^([-dlcbps])?([r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-])([.+@])?$/;

interface LsParse {
  perms: Permissions;
  type: string;
  marker: string;
  name: string;
}

function permsFromLsBody(body: string): Permissions {
  const perms = emptyPermissions();
  const triad = (s: string): PermissionTriad => ({
    read: s[0] === "r",
    write: s[1] === "w",
    execute: s[2] === "x" || s[2] === "s" || s[2] === "t",
  });
  perms.owner = triad(body.slice(0, 3));
  perms.group = triad(body.slice(3, 6));
  perms.others = triad(body.slice(6, 9));
  perms.setuid = body[2] === "s" || body[2] === "S";
  perms.setgid = body[5] === "s" || body[5] === "S";
  perms.sticky = body[8] === "t" || body[8] === "T";
  return perms;
}

function parseLsToken(token: string): { perms: Permissions; type: string; marker: string } | null {
  const m = LS_RE.exec(token);
  if (!m) return null;
  // Nine characters with a trailing marker but no type ("rwxr-xr-x+") is not ls output.
  if (!m[1] && m[3]) return null;
  return { perms: permsFromLsBody(m[2]), type: m[1] ?? "", marker: m[3] ?? "" };
}

/**
 * Parse an `ls -l` permission string ("rwxr-xr-x", "-rwsr-xr-t", "drwxr-xr-x+") or a whole
 * `ls -l` line. Returns null when the first word is not a permission string.
 */
export function parseLs(input: string): LsParse | null {
  const trimmed = input.trim();
  const words = trimmed.split(/\s+/);
  const head = parseLsToken(words[0] ?? "");
  if (!head) return null;
  let name = "";
  if (words.length > 1) {
    // perms links owner group size month day time|year name…
    // The date takes three words (Dec 24 10:00), two in long-iso (2026-12-24 10:00) and
    // three in full-iso (2026-12-24 10:00:00.000000000 +0300).
    let before = 8;
    if (/^\d{4}-\d\d-\d\d$/.test(words[5] ?? ""))
      before = /^[+-]\d{4}$/.test(words[7] ?? "") ? 8 : 7;
    if (!head.type || words.length <= before) return null;
    const rest = trimmed.replace(new RegExp(`^(\\S+\\s+){${before}}`), "");
    name = head.type === "l" ? rest.replace(/\s+->\s+.*$/, "") : rest;
  }
  return { ...head, name };
}

/** Parse a permission string such as "rwxr-xr-x" or "-rwsr-xr-t". Null on invalid input. */
export function parseSymbolic(input: string): Permissions | null {
  const parsed = parseLs(input);
  return parsed && !parsed.name ? parsed.perms : null;
}

// ---------------------------------------------------------------------------
// Symbolic expressions (GNU coreutils mode_compile / mode_adjust)

type ChangeFlag = "ordinary" | "copy" | "xIfAnyX";

interface ModeChange {
  op: "+" | "-" | "=";
  flag: ChangeFlag;
  affected: number;
  value: number;
  mentioned: number;
  clause: string;
}

type ExprError =
  | { code: "letter"; char: string; clause: string }
  | { code: "noOp"; clause: string }
  | { code: "empty" };

function compileExpression(expr: string): ModeChange[] | ExprError {
  const changes: ModeChange[] = [];
  if (!expr) return { code: "empty" };
  for (const clause of expr.split(",")) {
    let i = 0;
    let affected = 0;
    while (i < clause.length && "ugoa".includes(clause[i])) {
      const c = clause[i];
      affected |= c === "u" ? 0o4700 : c === "g" ? 0o2070 : c === "o" ? 0o1007 : MODE_BITS;
      i++;
    }
    if (i >= clause.length || !"+-=".includes(clause[i])) {
      if (i < clause.length && !/[rwxXst]/.test(clause[i])) {
        return { code: "letter", char: clause[i], clause };
      }
      return { code: "noOp", clause };
    }
    while (i < clause.length && "+-=".includes(clause[i])) {
      const op = clause[i] as "+" | "-" | "=";
      i++;
      let value = 0;
      let flag: ChangeFlag = "ordinary";
      const c = clause[i];
      if (c === "u" || c === "g" || c === "o") {
        value = c === "u" ? 0o700 : c === "g" ? 0o070 : 0o007;
        flag = "copy";
        i++;
      } else {
        for (; i < clause.length; i++) {
          const p = clause[i];
          if (p === "r") value |= 0o444;
          else if (p === "w") value |= 0o222;
          else if (p === "x") value |= 0o111;
          else if (p === "X") flag = "xIfAnyX";
          else if (p === "s") value |= S_ISUID | S_ISGID;
          else if (p === "t") value |= S_ISVTX;
          else break;
        }
      }
      changes.push({
        op,
        flag,
        affected,
        value,
        mentioned: affected ? affected & value : value,
        clause,
      });
    }
    if (i < clause.length) return { code: "letter", char: clause[i], clause };
  }
  return changes;
}

interface ApplyResult {
  mode: number;
  /** Clauses without a who letter whose effect the umask reduced. */
  umaskClauses: string[];
}

function applyChanges(
  changes: ModeChange[],
  oldMode: number,
  dir: boolean,
  umask: number,
): ApplyResult {
  let mode = oldMode & MODE_BITS;
  const umaskClauses: string[] = [];
  for (const ch of changes) {
    const omit = (dir ? S_ISUID | S_ISGID : 0) & ~ch.mentioned;
    let value = ch.value;
    if (ch.flag === "copy") {
      value &= mode;
      value |=
        (value & 0o444 ? 0o444 : 0) | (value & 0o222 ? 0o222 : 0) | (value & 0o111 ? 0o111 : 0);
    } else if (ch.flag === "xIfAnyX") {
      if (mode & 0o111 || dir) value |= 0o111;
    }
    const unmasked = value & ~omit;
    value &= (ch.affected ? ch.affected : ~umask) & ~omit;
    if (!ch.affected && unmasked !== value && !umaskClauses.includes(ch.clause)) {
      umaskClauses.push(ch.clause);
    }
    if (ch.op === "=") {
      const preserved = (ch.affected ? ~ch.affected : 0) | omit;
      mode = (mode & preserved) | value;
    } else if (ch.op === "+") {
      mode |= value;
    } else {
      mode &= ~value;
    }
  }
  return { mode: mode & MODE_BITS, umaskClauses };
}

/**
 * Apply a symbolic chmod expression ("u+x", "go-w", "a=rX,u+w") to a mode. Returns the new
 * mode, or null when the expression is not valid chmod syntax.
 */
export function applySymbolicMode(
  expr: string,
  oldMode: number,
  opts: { dir?: boolean; umask?: number } = {},
): number | null {
  const compiled = compileExpression(expr.trim());
  if (!Array.isArray(compiled)) return null;
  return applyChanges(compiled, oldMode, opts.dir ?? false, opts.umask ?? 0o022).mode;
}

/** Modes a new file (666 minus umask) and a new directory (777 minus umask) get. */
export function umaskModes(umask: number): { file: number; dir: number } {
  return { file: 0o666 & ~umask, dir: 0o777 & ~umask };
}

/** Mode number as octal text: 3 digits, or 4 when a special bit is set. */
export function formatMode(mode: number): string {
  const full = (mode & MODE_BITS).toString(8).padStart(4, "0");
  return full[0] === "0" ? full.slice(1) : full;
}

// ---------------------------------------------------------------------------
// Text

function symbolicTriad(
  triad: PermissionTriad,
  special: boolean,
  specialChar: string,
  specialUpper: string,
): string {
  const r = triad.read ? "r" : "-";
  const w = triad.write ? "w" : "-";
  let x: string;
  if (special) {
    x = triad.execute ? specialChar : specialUpper;
  } else {
    x = triad.execute ? "x" : "-";
  }
  return `${r}${w}${x}`;
}

function clauseLetters(triad: PermissionTriad, special: string): string {
  return `${triad.read ? "r" : ""}${triad.write ? "w" : ""}${triad.execute ? "x" : ""}${special}`;
}

interface Labels {
  owner: string;
  group: string;
  others: string;
  read: string;
  write: string;
  execute: string;
  none: string;
  and: string;
  dirRead: string;
  dirWrite: string;
  dirWriteNoX: string;
  dirExecute: string;
  setuid: string;
  setuidNoX: string;
  setgid: string;
  setgidNoX: string;
  sticky: string;
  setuidDir: string;
  setgidDir: string;
  stickyDir: string;
  worldWritable: string;
  worldWritableDir: string;
  fileWord: string;
  dirWord: string;
  baseNote: (expr: string, from: string, to: string) => string;
  umaskNote: (clauses: string[], umask: string) => string;
  dirKeep: (typed: string, result: string, clear: string) => string;
  aclNote: string;
  selinuxNote: string;
  linkNote: string;
  errors: {
    generic: string;
    prefix: (v: string) => string;
    notOctal: string;
    tooLarge: (v: string) => string;
    upper: string;
    length: (v: string, n: number) => string;
    short: (v: string) => string;
    position: (n: number, ch: string, expected: string) => string;
    type: (ch: string) => string;
    letter: (ch: string, clause: string) => string;
    noOp: (clause: string) => string;
    lsLine: string;
  };
}

const LABELS: Record<ChmodLang, Labels> = {
  en: {
    owner: "Owner (user)",
    group: "Group",
    others: "Others",
    read: "read",
    write: "write",
    execute: "execute",
    none: "no access",
    and: "and",
    dirRead: "list the names inside",
    dirWrite: "create, rename and delete files",
    dirWriteNoX: "write, which does nothing without execute",
    dirExecute: "enter with cd and open files by name",
    setuid: "Setuid: the program runs with the owner's user ID (Linux ignores it on scripts).",
    setuidNoX: "Setuid is set but the owner has no execute (S), so it has no effect.",
    setgid: "Setgid: the program runs with the file's group ID.",
    setgidNoX: "Setgid is set but the group has no execute (S), so it has no effect on running.",
    sticky: "Sticky bit on a file: Linux ignores it.",
    setuidDir: "Setuid on a directory: Linux ignores it.",
    setgidDir:
      "Setgid: new files inside get the directory's group, new subdirectories inherit setgid.",
    stickyDir:
      "Sticky: only a file's owner, the directory's owner or root can delete or rename files inside.",
    worldWritable: "Any user on the system can change this file.",
    worldWritableDir:
      "Any user can delete or rename other users' files here. Add the sticky bit (1777, as on /tmp) if the folder is shared.",
    fileWord: "file",
    dirWord: "dir",
    baseNote: (expr, from, to) => `${expr} applied to ${from} gives ${to}.`,
    umaskNote: (clauses, umask) =>
      `${clauses.join(",")} names no u, g, o or a, so chmod leaves the umask bits (${umask} assumed) alone.${clauses.length === 1 ? ` Write a${clauses[0]} to change everyone.` : ""}`,
    dirKeep: (typed, result, clear) =>
      `GNU chmod keeps a directory's setuid and setgid bits when the mode has up to four digits, so ${typed} gives ${result}. Write ${clear} to clear them.`,
    aclNote: "The + means the file also has an ACL: getfacl shows rights beyond these nine bits.",
    selinuxNote: "The dot is the SELinux context marker; it does not change the mode.",
    linkNote:
      "A symbolic link always shows rwxrwxrwx. chmod on a link changes the file it points to.",
    errors: {
      generic:
        "Enter 1–4 octal digits (755, 4755), nine characters like rwxr-xr-x, or a chmod expression like u+x.",
      prefix: (v) => `Drop the ${v} prefix: chmod reads digits as octal already, write 755.`,
      notOctal: "8 and 9 are not octal digits: each digit is 0–7, read 4 + write 2 + execute 1.",
      tooLarge: (v) => `${v} is too large: a mode has at most four octal digits, up to 7777.`,
      upper: "Use lower-case r, w and x. Capital S and T only mark a special bit without execute.",
      length: (v, n) =>
        `${v} has ${n} characters. A permission string has nine (rwxr-xr-x), or ten with the file type (drwxr-xr-x).`,
      short: (v) =>
        `${v} is one character short: with the file type a permission string has ten (-rwxr-xr-x).`,
      position: (n, ch, expected) => `Character ${n} is “${ch}”; there only ${expected} fits.`,
      type: (ch) => `“${ch}” is not a file type. ls -l starts with -, d, l, c, b, p or s.`,
      letter: (ch, clause) =>
        `“${ch}” in ${clause} is not a chmod letter. Use u, g, o, a, then +, - or =, then r, w, x, X, s, t.`,
      noOp: (clause) => `${clause} has no +, - or =. Write it as u+x, go-w or a=r.`,
      lsLine:
        "This looks like an ls -l line but is not complete: paste the whole line or just drwxr-xr-x.",
    },
  },
  ru: {
    owner: "Владелец",
    group: "Группа",
    others: "Остальные",
    read: "чтение",
    write: "запись",
    execute: "выполнение",
    none: "нет доступа",
    and: "и",
    dirRead: "видеть имена файлов",
    dirWrite: "создавать, переименовывать и удалять файлы",
    dirWriteNoX: "запись, которая без x не работает",
    dirExecute: "входить через cd и открывать файлы по имени",
    setuid:
      "Setuid: программа запускается от имени владельца (на скриптах Linux его не учитывает).",
    setuidNoX: "Setuid стоит, но у владельца нет x (S), поэтому бит ни на что не влияет.",
    setgid: "Setgid: программа запускается с группой файла.",
    setgidNoX: "Setgid стоит, но у группы нет x (S), поэтому на запуск бит не влияет.",
    sticky: "Sticky-бит на файле Linux не учитывает.",
    setuidDir: "Setuid на каталоге Linux не учитывает.",
    setgidDir:
      "Setgid: новые файлы получают группу каталога, новые подкаталоги тоже получают setgid.",
    stickyDir:
      "Sticky: удалять и переименовывать файлы может только их владелец, владелец каталога или root.",
    worldWritable: "Изменить этот файл может любой пользователь системы.",
    worldWritableDir:
      "Любой пользователь может удалять и переименовывать чужие файлы. Для общей папки добавьте sticky-бит (1777, как у /tmp).",
    fileWord: "file",
    dirWord: "dir",
    baseNote: (expr, from, to) => `${expr} к правам ${from} даёт ${to}.`,
    umaskNote: (clauses, umask) =>
      `В ${clauses.join(",")} нет u, g, o или a, поэтому chmod не трогает биты umask (считаем ${umask}).${clauses.length === 1 ? ` Чтобы изменить права всем, напишите a${clauses[0]}.` : ""}`,
    dirKeep: (typed, result, clear) =>
      `GNU chmod не снимает с каталога setuid и setgid, если в режиме до четырёх цифр, поэтому ${typed} даёт ${result}. Чтобы снять их, пишите ${clear}.`,
    aclNote: "Плюс значит, что у файла есть ACL: getfacl покажет права сверх этих девяти битов.",
    selinuxNote: "Точка — метка контекста SELinux, на права она не влияет.",
    linkNote:
      "У символьной ссылки всегда rwxrwxrwx. chmod на ссылке меняет права файла, на который она указывает.",
    errors: {
      generic:
        "Введите от 1 до 4 восьмеричных цифр (755, 4755), девять символов вроде rwxr-xr-x или выражение chmod вроде u+x.",
      prefix: (v) =>
        `Уберите приставку ${v}: chmod и так читает цифры как восьмеричные, пишите 755.`,
      notOctal:
        "8 и 9 — не восьмеричные цифры: каждая цифра от 0 до 7, чтение 4 + запись 2 + выполнение 1.",
      tooLarge: (v) =>
        `${v} — слишком много: в режиме не больше четырёх восьмеричных цифр, до 7777.`,
      upper:
        "Пишите r, w и x строчными. Заглавные S и T означают только специальный бит без права x.",
      length: (v, n) =>
        `В ${v} ${n} ${plural(n, "символ", "символа", "символов")}. В строке прав их девять (rwxr-xr-x), с типом файла — десять (drwxr-xr-x).`,
      short: (v) =>
        `В ${v} не хватает одного символа: с типом файла в строке прав их десять (-rwxr-xr-x).`,
      position: (n, ch, expected) =>
        `${n}-й символ — «${ch}», а на этом месте может быть ${expected}.`,
      type: (ch) => `«${ch}» — не тип файла. Строка ls -l начинается с -, d, l, c, b, p или s.`,
      letter: (ch, clause) =>
        `«${ch}» в ${clause} — не буква chmod. Сначала u, g, o, a, затем +, - или =, затем r, w, x, X, s, t.`,
      noOp: (clause) => `В ${clause} нет +, - или =. Пишите u+x, go-w или a=r.`,
      lsLine: "Похоже на строку ls -l, но неполную: вставьте строку целиком или только drwxr-xr-x.",
    },
  },
};

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function joinList(parts: string[], and: string): string {
  if (parts.length <= 1) return parts.join("");
  if (parts.length === 2) return `${parts[0]} ${and} ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")} ${and} ${parts[parts.length - 1]}`;
}

function describeTriad(triad: PermissionTriad, labels: Labels, dir: boolean): string {
  const parts: string[] = [];
  if (dir) {
    if (triad.read) parts.push(labels.dirRead);
    if (triad.write) parts.push(triad.execute ? labels.dirWrite : labels.dirWriteNoX);
    if (triad.execute) parts.push(labels.dirExecute);
    return parts.length ? parts.join("; ") : labels.none;
  }
  if (triad.read) parts.push(labels.read);
  if (triad.write) parts.push(labels.write);
  if (triad.execute) parts.push(labels.execute);
  if (parts.length === 0) return labels.none;
  return joinList(parts, labels.and);
}

/** Quote a file name for a POSIX shell when it needs it. */
export function shellQuote(name: string): string {
  const plain = /^[\p{L}\p{N}._/@%+=:,-]+$/u.test(name);
  if (plain) return name.startsWith("-") ? `./${name}` : name;
  return `'${name.replace(/'/g, "'\\''")}'`;
}

interface DescribeOptions {
  dir?: boolean;
  fileType?: string;
  name?: string;
}

/** Build the full result (numeric, symbolic, ls, commands, explanation) from a permission set. */
export function describeChmod(
  perms: Permissions,
  lang: ChmodLang = "en",
  opts: DescribeOptions = {},
): ChmodResult {
  const labels = LABELS[lang];
  const fileType = opts.fileType || (opts.dir ? "d" : "-");
  const dir = fileType === "d";
  const mode = permissionsToMode(perms);
  const numericFull = mode.toString(8).padStart(4, "0");
  const numeric = formatMode(mode);

  const symbolic =
    symbolicTriad(perms.owner, perms.setuid, "s", "S") +
    symbolicTriad(perms.group, perms.setgid, "s", "S") +
    symbolicTriad(perms.others, perms.sticky, "t", "T");

  const target = opts.name ? shellQuote(opts.name) : dir ? labels.dirWord : labels.fileWord;
  const clauses = [
    `u=${clauseLetters(perms.owner, perms.setuid ? "s" : "")}`,
    `g=${clauseLetters(perms.group, perms.setgid ? "s" : "")}`,
    `o=${clauseLetters(perms.others, perms.sticky ? "t" : "")}`,
  ].join(",");

  const explanation = [
    `${labels.owner}: ${describeTriad(perms.owner, labels, dir)}.`,
    `${labels.group}: ${describeTriad(perms.group, labels, dir)}.`,
    `${labels.others}: ${describeTriad(perms.others, labels, dir)}.`,
  ];
  if (dir) {
    if (perms.setuid) explanation.push(labels.setuidDir);
    if (perms.setgid) explanation.push(labels.setgidDir);
    if (perms.sticky) explanation.push(labels.stickyDir);
  } else {
    if (perms.setuid) explanation.push(perms.owner.execute ? labels.setuid : labels.setuidNoX);
    if (perms.setgid) explanation.push(perms.group.execute ? labels.setgid : labels.setgidNoX);
    if (perms.sticky) explanation.push(labels.sticky);
  }

  const warnings: string[] = [];
  if (perms.others.write) {
    if (!dir) warnings.push(labels.worldWritable);
    else if (!perms.sticky && perms.others.execute) warnings.push(labels.worldWritableDir);
  }

  return {
    kind: "numeric",
    mode,
    numeric,
    numericFull,
    symbolic,
    fileType,
    ls: `${fileType}${symbolic}`,
    command: `chmod ${numeric} ${target}`,
    symbolicCommand: `chmod ${clauses} ${target}`,
    explanation,
    warnings,
    note: "",
    error: "",
    name: opts.name ?? "",
    permissions: perms,
    isValid: true,
  };
}

function invalidResult(error: string, kind: ChmodInputKind = "invalid"): ChmodResult {
  return {
    kind,
    mode: 0,
    numeric: "",
    numericFull: "",
    symbolic: "",
    fileType: "",
    ls: "",
    command: "",
    symbolicCommand: "",
    explanation: [],
    warnings: [],
    note: "",
    error,
    name: "",
    permissions: emptyPermissions(),
    isValid: false,
  };
}

const EXPECTED: Record<ChmodLang, string[]> = {
  en: [
    "r or -",
    "w or -",
    "x, s, S or -",
    "r or -",
    "w or -",
    "x, s, S or -",
    "r or -",
    "w or -",
    "x, t, T or -",
  ],
  ru: [
    "r или -",
    "w или -",
    "x, s, S или -",
    "r или -",
    "w или -",
    "x, s, S или -",
    "r или -",
    "w или -",
    "x, t, T или -",
  ],
};

/** Say what is wrong with input that none of the parsers accepted. */
function diagnose(input: string, lang: ChmodLang): string {
  const e = LABELS[lang].errors;
  const prefix = /^(0o|0x|0b|\\0|o)(?=[0-9])/i.exec(input);
  if (prefix) return e.prefix(prefix[1]);
  if (/^\d+$/.test(input)) return /[89]/.test(input) ? e.notOctal : e.tooLarge(input);
  const first = input.split(/\s+/)[0];
  if (/\s/.test(input) && parseLsToken(first)) return e.lsLine;
  if (/^[-dlcbps]?[rwxst-]{2,}[.+@]?$/i.test(first) && /[RWX]/.test(first)) return e.upper;
  const lsChars = /^[-rwxsStTdlcbp]+[.+@]?$/.test(first) && /[rwx]/.test(first);
  const mostlyLs = /^\S{9,11}$/.test(first) && (first.match(/[-rwx]/g)?.length ?? 0) >= 6;
  if ((lsChars || mostlyLs) && !/^[ugoa]*[+=]/.test(first)) {
    const body = first.replace(/[.+@]$/, "");
    if (body.length !== 9 && body.length !== 10) return e.length(first, body.length);
    let s = body;
    if (s.length === 10) {
      if (!LS_TYPES.includes(s[0])) return e.type(s[0]);
      s = s.slice(1);
    }
    const allowed = ["r-", "w-", "xsS-", "r-", "w-", "xsS-", "r-", "w-", "xtT-"];
    for (let i = 0; i < 9; i++) {
      if (!allowed[i].includes(s[i])) {
        // "-rwxr-xr-": a type character and eight permission characters.
        if (body.length === 9 && s[0] !== "r" && LS_TYPES.includes(s[0])) return e.short(first);
        return e.position(i + 1 + (body.length - 9), s[i], EXPECTED[lang][i]);
      }
    }
    return e.generic;
  }
  if (/[+=,-]/.test(input) || /^[ugoa]+$/.test(input)) {
    const compiled = compileExpression(input);
    if (!Array.isArray(compiled)) {
      if (compiled.code === "letter") return e.letter(compiled.char, compiled.clause || input);
      if (compiled.code === "noOp") return e.noOp(compiled.clause || input);
    }
  }
  return e.generic;
}

/**
 * Read an octal mode, an ls -l permission string or line, or a symbolic chmod expression
 * (applied to `opts.base`) and describe the result.
 */
export function calculateChmod(
  input: string,
  lang: ChmodLang = "en",
  opts: ChmodOptions = {},
): ChmodResult {
  const labels = LABELS[lang];
  const trimmed = input.trim();
  const dir = opts.dir ?? false;
  if (!trimmed) return invalidResult("", "empty");

  const numeric = parseNumeric(trimmed);
  const name = opts.name ?? "";
  if (numeric) {
    // GNU chmod keeps a directory's setuid/setgid bits unless the mode has 5+ digits (00755).
    const mode = permissionsToMode(numeric);
    const kept =
      dir && opts.base !== undefined && trimmed.length <= 4 ? opts.base & 0o6000 & ~mode : 0;
    const perms = kept ? modeToPermissions(mode | kept) : numeric;
    const result = describeChmod(perms, lang, { dir, name });
    const note = kept
      ? labels.dirKeep(trimmed, result.numeric, `0${trimmed.padStart(4, "0")}`)
      : "";
    return { ...result, kind: "numeric", note };
  }

  const ls = parseLs(trimmed);
  if (ls) {
    const result = describeChmod(ls.perms, lang, {
      fileType: ls.type || (dir ? "d" : "-"),
      name: ls.name,
    });
    const notes: string[] = [];
    if (ls.marker === "+") notes.push(labels.aclNote);
    if (ls.marker === ".") notes.push(labels.selinuxNote);
    if (ls.type === "l") notes.push(labels.linkNote);
    return { ...result, kind: "ls", note: notes.join(" ") };
  }

  const expr = trimmed.replace(/\s+/g, "");
  // "-rwxr-xr-" is valid chmod syntax (-rwxr, -xr, -) but almost surely a mistyped ls string.
  const lsLike = /^[-rwxsStT]{7,}$/.test(expr);
  if (!lsLike && (/^[ugoa]*[+=-]/.test(expr) || /,/.test(expr))) {
    const compiled = compileExpression(expr);
    if (Array.isArray(compiled)) {
      const base = (opts.base ?? 0o644) & MODE_BITS;
      const umask = opts.umask ?? 0o022;
      const applied = applyChanges(compiled, base, dir, umask);
      const result = describeChmod(modeToPermissions(applied.mode), lang, { dir, name });
      const notes = [labels.baseNote(expr, formatMode(base), result.numeric)];
      if (applied.umaskClauses.length) {
        notes.push(labels.umaskNote(applied.umaskClauses, formatMode(umask)));
      }
      return { ...result, kind: "expression", note: notes.join(" ") };
    }
  }

  return invalidResult(diagnose(trimmed, lang));
}
