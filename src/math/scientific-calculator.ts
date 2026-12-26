/**
 * Evaluates calculator expressions with its own parser (no eval): arithmetic, percent,
 * powers, factorials, combinations, constants, trigonometry in degrees or radians, angles in
 * degrees, minutes and seconds, logarithms and roots.
 */

export type AngleMode = "deg" | "rad";

export type CalculatorErrorCode =
  | "empty"
  | "syntax"
  | "unknown-function"
  | "division-by-zero"
  | "domain"
  | "undefined"
  | "factorial"
  | "combinations"
  | "angle-format"
  | "overflow"
  | "number-format"
  | "ambiguous-comma"
  | "arguments";

export interface CalculatorResult {
  /** Numeric value, or null when the expression is empty or invalid */
  value: number | null;
  /** Value rendered as a plain, copy-pasteable string ("" when there is no value) */
  formatted: string;
  /** Machine-readable failure reason, or null on success */
  errorCode: CalculatorErrorCode | null;
  /** English failure message, or null on success */
  error: string | null;
}

export interface EvaluateOptions {
  /**
   * Russian convention: a comma between digits is the decimal separator (12 345,67) and
   * function arguments are separated by ";" or by a comma followed by a space. Without it a
   * comma groups thousands (1,000) and separates log arguments (log(100, 10)). The result is
   * then formatted with a decimal comma too (0,5).
   */
  decimalComma?: boolean;
  /** Value of `ans`, the previous result. 0 when not given, as on a handheld calculator. */
  ans?: number;
}

const ERROR_MESSAGES: Record<CalculatorErrorCode, string> = {
  empty: "Enter an expression",
  syntax: "Invalid expression",
  "unknown-function": "Unknown function or constant",
  "division-by-zero": "Division by zero",
  domain: "Result is not a real number",
  undefined: "Undefined at this value",
  factorial: "Factorial needs a whole number 0 or above",
  combinations: "nCr and nPr need whole numbers 0 or above",
  "angle-format": "Write an angle as 30°15′20″: minutes and seconds below 60",
  overflow: "Result is too large to display",
  "number-format":
    "Check the number: group digits in threes (1,000 or 1 000), decimals after a point",
  "ambiguous-comma":
    "Ambiguous comma: write log(100, 10) with a space, or the number without commas",
  arguments: "Wrong number of arguments: log takes one or two, root, nCr and nPr take two",
};

class CalcError extends Error {
  code: CalculatorErrorCode;

  constructor(code: CalculatorErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.code = code;
  }
}

type Token =
  | { type: "num"; value: number }
  | { type: "name"; value: string }
  | { type: "op"; value: string }
  | { type: "sep" }
  | { type: "lparen" }
  | { type: "rparen" };

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  phi: (1 + Math.sqrt(5)) / 2,
};

/** Names used in Russian and European textbooks: tg 30°, arctg 1, sh x. */
const ALIASES: Record<string, string> = {
  tg: "tan",
  ctg: "cot",
  cosec: "csc",
  arcsin: "asin",
  arccos: "acos",
  arctg: "atan",
  arctan: "atan",
  sh: "sinh",
  ch: "cosh",
  th: "tanh",
};

const ANGLE_INPUT_FUNCTIONS = new Set(["sin", "cos", "tan", "sec", "csc", "cot"]);
const ANGLE_OUTPUT_FUNCTIONS = new Set(["asin", "acos", "atan"]);
/** Logarithms: 0 is undefined (-∞), a negative number is not real. */
const LOG_FUNCTIONS = new Set(["ln", "log", "lg", "log2"]);
/** Functions that accept a second argument: log(x, base), root(x, n), ncr(n, r), npr(n, r). */
const TWO_ARGUMENT_FUNCTIONS = new Set(["log", "root", "nthroot", "ncr", "npr"]);
/** Functions that need both arguments. */
const BINARY_FUNCTIONS: Record<string, (a: number, b: number) => number> = {
  root: nthRoot,
  nthroot: nthRoot,
  ncr: combinations,
  npr: permutations,
};
/** Angle marks: degrees, minutes, seconds, in the order they are written. */
const ANGLE_MARKS = ["°", "′", "″"];

/** Round half away from zero, as Excel ROUND and school maths do: round(-2.5) = -3. */
function roundHalfAway(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x));
}

const FUNCTIONS: Record<string, (x: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sec: (x) => 1 / Math.cos(x),
  csc: (x) => 1 / Math.sin(x),
  cot: (x) => 1 / Math.tan(x),
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  ln: Math.log,
  log: Math.log10,
  // lg is always base 10, so it takes no second argument
  lg: Math.log10,
  log2: Math.log2,
  exp: Math.exp,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  sign: Math.sign,
  round: roundHalfAway,
  floor: Math.floor,
  ceil: Math.ceil,
};

/** Spaces that may group digits: plain, non-breaking, narrow non-breaking, thin. */
const GROUP_SPACE = /[ \u00A0\u202F\u2009]/;
const DIGIT = /[0-9]/;

/** Normalise the pretty symbols a calculator keypad produces into parser-friendly ASCII. */
function normalise(input: string): string {
  return (
    input
      .replace(/×/g, "*")
      .replace(/·/g, "*")
      .replace(/÷/g, "/")
      .replace(/[−–—]/g, "-")
      .replace(/π/g, "pi")
      // the space ends the name, so "√16" reads as sqrt 16 rather than an unknown "sqrt16"
      .replace(/√/g, "sqrt ")
  );
}

function tokenize(input: string, decimalComma: boolean): Token[] {
  const tokens: Token[] = [];
  // For each open bracket: does it hold the arguments of a two-argument function?
  const brackets: boolean[] = [];
  const inTwoArgumentCall = () => brackets[brackets.length - 1] === true;
  let i = 0;

  /** Read a number starting at `i`, with digit groups, a decimal part and an exponent. */
  function readNumber(): number {
    let j = i;
    let integer = "";
    while (j < input.length && DIGIT.test(input[j])) integer += input[j++];
    const leadingGroup = integer.length;
    let groupSeparator: "comma" | "space" | null = null;

    // Digit groups: 1 000 000, 1,000,000 (comma only when it is not the decimal mark)
    for (;;) {
      const char = input[j];
      const isSpace = char !== undefined && GROUP_SPACE.test(char);
      const isComma = char === "," && !decimalComma;
      if (!(isSpace || isComma) || !DIGIT.test(input[j + 1] ?? "")) break;

      const digits = /^\d+/.exec(input.slice(j + 1))?.[0] ?? "";
      const kind = isSpace ? "space" : "comma";
      const validGroup =
        integer.length > 0 &&
        leadingGroup <= 3 &&
        digits.length === 3 &&
        (groupSeparator === null || groupSeparator === kind);

      if (isComma && inTwoArgumentCall()) {
        // log(100,100): log of 100100 or log base 100? Refuse to guess.
        if (validGroup) throw new CalcError("ambiguous-comma");
        break; // log(100,10), log(1000,2): the comma separates the arguments
      }
      if (!validGroup) throw new CalcError("number-format");
      groupSeparator = kind;
      integer += digits;
      j += 1 + digits.length;
    }

    // Decimal part: always after a point, after a comma in the Russian convention
    let fraction = "";
    const mark = input[j];
    // With decimalComma a comma between two digits is always the decimal mark, inside log()
    // too: log(0,5) is the log of 0.5, and the base goes after ";" or ", " (log(2,5; 2)).
    const isDecimalComma = decimalComma && mark === "," && DIGIT.test(input[j + 1] ?? "");
    if (mark === "." || isDecimalComma) {
      j++;
      while (j < input.length && DIGIT.test(input[j])) fraction += input[j++];
      if (!fraction) throw new CalcError("syntax");
      // a space-grouped fraction (3,141 59) is not supported: say so instead of multiplying
      if (GROUP_SPACE.test(input[j] ?? "") && DIGIT.test(input[j + 1] ?? "")) {
        throw new CalcError("number-format");
      }
    }
    if (!integer && !fraction) throw new CalcError("syntax");

    // "1.2.3" and "1,2,3" are typos, not 1.2 × .3
    if (input[j] === ".") throw new CalcError("syntax");
    if (decimalComma && input[j] === "," && DIGIT.test(input[j + 1] ?? "")) {
      throw new CalcError("number-format");
    }

    let exponent = "";
    const exp = /^[eE][+-]?\d+/.exec(input.slice(j));
    if (exp) {
      exponent = exp[0];
      j += exp[0].length;
    }

    i = j;
    return Number.parseFloat(`${integer || "0"}.${fraction || "0"}${exponent}`);
  }

  while (i < input.length) {
    const char = input[i];

    if (/\s/.test(char)) {
      i++;
      continue;
    }

    if (DIGIT.test(char) || char === ".") {
      tokens.push({ type: "num", value: readNumber() });
      // "2 3" or "1.5 2" — never silently multiply two numbers separated by a space
      let k = i;
      while (k < input.length && /\s/.test(input[k])) k++;
      if (k > i && DIGIT.test(input[k] ?? "")) throw new CalcError("number-format");
      continue;
    }

    if (/[a-zA-Z]/.test(char)) {
      const match = /^[a-zA-Z][a-zA-Z0-9]*/.exec(input.slice(i));
      if (!match) throw new CalcError("syntax");
      const lower = match[0].toLowerCase();
      const name = ALIASES[lower] ?? lower;
      tokens.push(name === "mod" ? { type: "op", value: "mod" } : { type: "name", value: name });
      i += match[0].length;
      continue;
    }

    if (char === "(") {
      const previous = tokens[tokens.length - 1];
      brackets.push(previous?.type === "name" && TWO_ARGUMENT_FUNCTIONS.has(previous.value));
      tokens.push({ type: "lparen" });
      i++;
      continue;
    }

    if (char === ")") {
      brackets.pop();
      tokens.push({ type: "rparen" });
      i++;
      continue;
    }

    if (char === ";" || char === ",") {
      tokens.push({ type: "sep" });
      i++;
      continue;
    }

    if (char === "%") {
      // "10 % 3" is a remainder, as in Google; "50%", "200 + 10%" and "20%(50+50)" (percent
      // of the bracket) are percent
      let k = i + 1;
      while (k < input.length && /\s/.test(input[k])) k++;
      const operandFollows = /[0-9.a-zA-Z]/.test(input[k] ?? "");
      tokens.push({ type: "op", value: operandFollows ? "mod" : "pct" });
      i++;
      continue;
    }

    if (char === "°" || char === "º") {
      tokens.push({ type: "op", value: "°" });
      i++;
      continue;
    }
    if (char === "′" || char === "'") {
      tokens.push({ type: "op", value: "′" });
      i++;
      continue;
    }
    if (char === "″" || char === '"') {
      tokens.push({ type: "op", value: "″" });
      i++;
      continue;
    }

    if ("+-*/^!".includes(char)) {
      tokens.push({ type: "op", value: char });
      i++;
      continue;
    }

    throw new CalcError("syntax");
  }

  return tokens;
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) throw new CalcError("factorial");
  if (n > 170) throw new CalcError("overflow");
  let result = 1;
  for (let k = 2; k <= n; k++) result *= k;
  return result;
}

/** Remainder with the sign of the divisor (floored), as in maths texts and Google: -7 mod 3 = 2. */
function floorMod(a: number, b: number): number {
  const r = a % b;
  return r !== 0 && r < 0 !== b < 0 ? r + b : r;
}

/** Real n-th root: root(-8, 3) = -2; an even root of a negative number is not real. */
function nthRoot(x: number, n: number): number {
  if (n === 0) throw new CalcError("undefined");
  if (x >= 0) {
    const r = x ** (1 / n);
    // root(1000, 3) is 10, not 9.999999999999998
    const rounded = Math.round(r);
    return rounded ** n === x ? rounded : r;
  }
  // Only an odd whole n has a real root of a negative number
  if (!Number.isInteger(n) || n % 2 === 0) throw new CalcError("domain");
  return -nthRoot(-x, n);
}

/** Check n and r of nCr / nPr: whole numbers, not negative. */
function checkCombinatorics(n: number, r: number): void {
  if (!Number.isInteger(n) || !Number.isInteger(r) || n < 0 || r < 0) {
    throw new CalcError("combinations");
  }
}

/**
 * Ordered selections: npr(5, 2) = 5·4 = 20. Choosing more items than there are gives 0.
 * The product overflows within a few hundred factors, so the loop stays short.
 */
function permutations(n: number, r: number): number {
  checkCombinatorics(n, r);
  if (r > n) return 0;
  let result = 1;
  for (let k = 0; k < r; k++) {
    result *= n - k;
    if (!Number.isFinite(result)) throw new CalcError("overflow");
  }
  return result;
}

/**
 * Unordered selections: ncr(5, 2) = 10. Multiplies and divides in turn, so after each step
 * the value is itself a binomial coefficient, C(n - k + i, i), and the loop never builds n!.
 */
function combinations(n: number, r: number): number {
  checkCombinatorics(n, r);
  if (r > n) return 0;
  const k = Math.min(r, n - r);
  let result = 1;
  for (let i = 1; i <= k; i++) {
    result = (result * (n - k + i)) / i;
    if (!Number.isFinite(result)) throw new CalcError("overflow");
  }
  // a product taken before its division can pass 2^53 and pick up a rounding error
  return result < 2 ** 53 ? Math.round(result) : result;
}

/**
 * Exact trig values at whole multiples of a right angle (0°, 90°, 180°, π/2, π, …), where the
 * floating-point result would otherwise show noise (cos 90° = 6e-17) or a huge number for
 * an undefined value (tan 90° = 1.6e16). Undefined results are NaN. Returns null for every
 * other angle.
 */
function exactTrig(name: string, argument: number, angleMode: AngleMode): number | null {
  if (!Number.isFinite(argument)) return null;
  const quarter = angleMode === "deg" ? argument / 90 : argument / (Math.PI / 2);
  const q = Math.round(quarter);
  // Degrees snap within 1e-12 (asin(1) = 90.00000000000001). Radians snap only within a few
  // float steps of a multiple of pi/2, so a typed 3.14159265359 keeps its real sine, -2.07e-13.
  const tolerance = angleMode === "deg" ? 1e-12 : 1e-14;
  // Past 2^20 quarter turns every float looks like a whole multiple; leave those to Math.
  if (Math.abs(q) > 2 ** 20 || Math.abs(quarter - q) > tolerance * Math.abs(q)) return null;
  const m = ((q % 4) + 4) % 4;
  const s = [0, 1, 0, -1][m];
  const c = [1, 0, -1, 0][m];
  switch (name) {
    case "sin":
      return s;
    case "cos":
      return c;
    case "tan":
      return c === 0 ? Number.NaN : s / c;
    case "sec":
      return c === 0 ? Number.NaN : 1 / c;
    case "csc":
      return s === 0 ? Number.NaN : 1 / s;
    case "cot":
      return s === 0 ? Number.NaN : c / s;
    default:
      return null;
  }
}

class Parser {
  private tokens: Token[];
  private pos = 0;
  private angleMode: AngleMode;
  private ans: number;
  /** Set by parsePostfix: the factor just parsed ended with a percent sign. */
  private endedWithPercent = false;
  /** Set by parseTerm: the term just parsed was a single percent factor (10%). */
  private termIsPercent = false;

  constructor(tokens: Token[], angleMode: AngleMode, ans: number) {
    this.tokens = tokens;
    this.angleMode = angleMode;
    this.ans = ans;
  }

  parse(): number {
    const value = this.parseExpression();
    if (this.pos < this.tokens.length) throw new CalcError("syntax");
    return value;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isOp(value: string): boolean {
    const token = this.peek();
    return token?.type === "op" && token.value === value;
  }

  /** A closing bracket, or the end of input: open brackets close themselves there. */
  private closeBracket(): void {
    const closing = this.peek();
    if (closing?.type === "rparen") {
      this.pos++;
      return;
    }
    if (closing) throw new CalcError("syntax");
  }

  private parseExpression(): number {
    let left = this.parseTerm();

    while (this.isOp("+") || this.isOp("-")) {
      const op = (this.tokens[this.pos] as { type: "op"; value: string }).value;
      this.pos++;
      const right = this.parseTerm();
      // Calculator percent: 200 + 10% = 220, 200 − 10% = 180
      const delta = this.termIsPercent ? left * right : right;
      left = op === "+" ? left + delta : left - delta;
    }

    return left;
  }

  private parseTerm(): number {
    let left = this.parseUnary();
    let single = true;

    for (;;) {
      if (this.isOp("*") || this.isOp("/") || this.isOp("mod")) {
        const op = (this.tokens[this.pos] as { type: "op"; value: string }).value;
        this.pos++;
        const right = this.parseUnary();
        single = false;
        if ((op === "/" || op === "mod") && right === 0) throw new CalcError("division-by-zero");
        if (op === "*") left *= right;
        else if (op === "/") left /= right;
        else left = floorMod(left, right);
        continue;
      }

      // Implicit multiplication: 2pi, 3(4+5), 2sin(1)
      const next = this.peek();
      if (next && (next.type === "num" || next.type === "name" || next.type === "lparen")) {
        left *= this.parseUnary();
        single = false;
        continue;
      }

      this.termIsPercent = single && this.endedWithPercent;
      return left;
    }
  }

  private parseUnary(): number {
    if (this.isOp("-")) {
      this.pos++;
      return -this.parseUnary();
    }
    if (this.isOp("+")) {
      this.pos++;
      return this.parseUnary();
    }
    return this.parsePower();
  }

  private parsePower(): number {
    const base = this.parsePostfix();
    if (this.isOp("^")) {
      this.pos++;
      // Right-associative, and the exponent may itself be signed: 2^-3, 2^2^3
      const exponent = this.parseUnary();
      this.endedWithPercent = false;
      if (base === 0 && exponent < 0) throw new CalcError("division-by-zero");
      return base ** exponent;
    }
    return base;
  }

  private parsePostfix(): number {
    let value = this.parsePrimary();
    let percent = false;
    for (;;) {
      if (this.isOp("!") || this.isOp("pct")) {
        percent = this.isOp("pct");
        this.pos++;
        value = percent ? value / 100 : factorial(value);
        continue;
      }
      const mark = this.angleMark();
      if (mark < 0) break;
      value = this.parseAngle(value, mark);
      percent = false;
    }
    this.endedWithPercent = percent;
    return value;
  }

  /** Index of the angle mark at the current token (0 °, 1 ′, 2 ″), or -1. */
  private angleMark(at = this.pos): number {
    const token = this.tokens[at];
    return token?.type === "op" ? ANGLE_MARKS.indexOf(token.value) : -1;
  }

  /**
   * An angle written with marks: 30°, 30°15′, 30°15′20″, 15′, 45″. The following parts are
   * read only when they carry a smaller mark, and each must be below 60. The value comes back
   * in the current angle unit, so sin(30°) is 0.5 in radian mode too.
   */
  private parseAngle(first: number, firstMark: number): number {
    this.pos++;
    let degrees = first / 60 ** firstMark;
    let mark = firstMark;
    let part = first;
    for (;;) {
      const next = this.peek();
      if (next?.type !== "num") break;
      const nextMark = this.angleMark(this.pos + 1);
      // 30°15 (no minute mark) or 30′15° would silently multiply: say how to write it
      if (nextMark <= mark) throw new CalcError("angle-format");
      if (!Number.isInteger(part) || next.value >= 60) throw new CalcError("angle-format");
      degrees += next.value / 60 ** nextMark;
      part = next.value;
      mark = nextMark;
      this.pos += 2;
    }
    return this.angleMode === "deg" ? degrees : (degrees * Math.PI) / 180;
  }

  /**
   * Function arguments. When the call is parenthesised the group is the whole
   * argument, so `sin(30)^2` squares the sine instead of the angle. Bare
   * arguments (`sqrt 16`, `ln e`) fall back to unary precedence.
   */
  private parseArguments(): number[] {
    const next = this.peek();
    if (!next || next.type !== "lparen") return [this.parseUnary()];

    this.pos++;
    const values = [this.parseExpression()];
    while (this.peek()?.type === "sep") {
      this.pos++;
      values.push(this.parseExpression());
    }
    this.closeBracket();
    return values;
  }

  private callFunction(name: string, args: number[]): number {
    const binary = BINARY_FUNCTIONS[name];
    if (binary) {
      if (args.length !== 2) throw new CalcError("arguments");
      return binary(args[0], args[1]);
    }
    if (args.length > (TWO_ARGUMENT_FUNCTIONS.has(name) ? 2 : 1)) {
      throw new CalcError("arguments");
    }
    const [argument, base] = args;

    if (LOG_FUNCTIONS.has(name)) {
      if (argument === 0) throw new CalcError("undefined");
      if (argument < 0) throw new CalcError("domain");
    }

    if (base !== undefined) {
      if (base <= 0) throw new CalcError("domain");
      if (base === 1) throw new CalcError("undefined");
      if (base === 10) return Math.log10(argument);
      if (base === 2) return Math.log2(argument);
      return Math.log(argument) / Math.log(base);
    }

    const fn = FUNCTIONS[name];
    if (ANGLE_INPUT_FUNCTIONS.has(name)) {
      // Reduce degrees exactly (fmod is exact) before converting, so sin(1e15) and
      // sin(3600030) are as accurate as sin(280) and sin(30).
      const angle = this.angleMode === "deg" ? argument % 360 : argument;
      const exact = exactTrig(name, angle, this.angleMode);
      if (exact !== null) {
        if (Number.isNaN(exact)) throw new CalcError("undefined");
        return exact;
      }
      return fn(this.angleMode === "deg" ? (angle * Math.PI) / 180 : angle);
    }

    const output = fn(argument);
    return ANGLE_OUTPUT_FUNCTIONS.has(name) && this.angleMode === "deg"
      ? (output * 180) / Math.PI
      : output;
  }

  private parsePrimary(): number {
    const token = this.peek();
    if (!token) throw new CalcError("syntax");

    if (token.type === "num") {
      this.pos++;
      return token.value;
    }

    if (token.type === "lparen") {
      this.pos++;
      const value = this.parseExpression();
      if (this.peek()?.type === "sep") throw new CalcError("arguments");
      this.closeBracket();
      return value;
    }

    if (token.type === "name") {
      this.pos++;
      const name = token.value;

      if (name === "ans") return this.ans;
      if (name in CONSTANTS) return CONSTANTS[name];
      if (!FUNCTIONS[name] && !BINARY_FUNCTIONS[name]) throw new CalcError("unknown-function");

      return this.callFunction(name, this.parseArguments());
    }

    throw new CalcError("syntax");
  }
}

/** Significant digits shown, in plain and in exponent form. */
export const DISPLAY_DIGITS = 12;

/**
 * Render a number the way a calculator display would: no trailing float noise,
 * whole numbers below 2^53 in full, exponent form only when the plain form would be
 * unreadable. Always at most 12 significant digits otherwise. With `decimalComma` the
 * decimal mark is a comma (0,5), which the parser reads back in the same mode.
 */
export function formatNumber(value: number, decimalComma = false): string {
  const text = formatPlain(value);
  return decimalComma ? text.replace(".", ",") : text;
}

function formatPlain(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (value === 0) return "0";
  if (Number.isSafeInteger(value)) return String(value);

  const magnitude = Math.abs(value);
  if (magnitude >= 1e12 || magnitude < 1e-9) {
    return value
      .toExponential(DISPLAY_DIGITS - 1)
      .replace(/\.?0+e/, "e")
      .replace("e+", "e");
  }

  // 12 significant digits keeps 0.1 + 0.2 at 0.3 without hiding real precision.
  return String(Number.parseFloat(value.toPrecision(DISPLAY_DIGITS)));
}

/**
 * Render degrees as degrees, minutes and seconds: 36.8698976458 → 36°52′11.63″. Seconds keep
 * two decimals; 59.999″ carries into the next minute. Angles of 10^12° and more stay decimal.
 */
export function formatDms(value: number, decimalComma = false): string {
  if (!Number.isFinite(value)) return "";
  const magnitude = Math.abs(value);
  if (magnitude >= 1e12) return `${formatNumber(value, decimalComma)}°`;
  // Work in hundredths of a second, so rounding carries through minutes and degrees
  const total = Math.round(magnitude * 360000);
  const degrees = Math.floor(total / 360000);
  const minutes = Math.floor((total % 360000) / 6000);
  const hundredths = total % 6000;
  const seconds = String(Number.parseFloat((hundredths / 100).toFixed(2)));
  const sign = value < 0 && total > 0 ? "-" : "";
  const text = `${sign}${degrees}°${minutes}′${seconds}″`;
  return decimalComma ? text.replace(".", ",") : text;
}

/** Append the closing brackets an expression is missing: "sin(30" → "sin(30)". */
export function closeBrackets(expression: string): string {
  let depth = 0;
  for (const char of expression) {
    if (char === "(") depth++;
    else if (char === ")" && depth > 0) depth--;
  }
  return expression + ")".repeat(depth);
}

/**
 * Evaluate a scientific calculator expression.
 *
 * Supports + - * / ^ ! % and mod with correct precedence, parentheses (closed
 * automatically at the end), implicit multiplication (2pi), digit grouping (1 000,
 * 1,000), trigonometric, hyperbolic, logarithmic and rounding functions, log(x, base),
 * root(x, n), ncr(n, r), npr(n, r), angles in degrees, minutes and seconds (30°15′20″),
 * `ans` and the constants pi, e, tau and phi. Angles are read and returned in degrees
 * or radians depending on the angle mode.
 */
export function evaluateExpression(
  expression: string,
  angleMode: AngleMode = "deg",
  options: EvaluateOptions = {},
): CalculatorResult {
  const trimmed = expression.trim();
  if (!trimmed) {
    return { value: null, formatted: "", errorCode: "empty", error: ERROR_MESSAGES.empty };
  }

  try {
    const tokens = tokenize(normalise(trimmed), options.decimalComma === true);
    if (tokens.length === 0) throw new CalcError("empty");

    const ans = Number.isFinite(options.ans) ? (options.ans as number) : 0;
    const value = new Parser(tokens, angleMode, ans).parse();

    if (Number.isNaN(value)) throw new CalcError("domain");
    if (!Number.isFinite(value)) throw new CalcError("overflow");

    return {
      value,
      formatted: formatNumber(value, options.decimalComma === true),
      errorCode: null,
      error: null,
    };
  } catch (err) {
    const code = err instanceof CalcError ? err.code : "syntax";
    return { value: null, formatted: "", errorCode: code, error: ERROR_MESSAGES[code] };
  }
}
