export type GradientType = "linear" | "radial" | "conic";
export type RadialShape = "circle" | "ellipse";
export type RadialSize = "farthest-corner" | "farthest-side" | "closest-corner" | "closest-side";

export const RADIAL_SIZES: readonly RadialSize[] = [
  "farthest-corner",
  "farthest-side",
  "closest-corner",
  "closest-side",
];

export interface ColorStop {
  /** Any CSS color string — a HEX value like "#3b82f6", or rgb()/rgba()/hsl() */
  color: string;
  /** Stop position along the gradient, 0–100 (%) */
  position: number;
}

export interface GradientOptions {
  type: GradientType;
  /** Linear: direction in degrees, 0–360. Conic: the "from" angle. */
  angle: number;
  /** Shape for radial gradients */
  shape: RadialShape;
  /** Size keyword for radial gradients (default farthest-corner, left out of the code) */
  size?: RadialSize;
  /** Center of a radial or conic gradient, % of the box (default 50 / 50) */
  x?: number;
  y?: number;
  /** repeating-linear-gradient() and friends */
  repeating?: boolean;
  stops: ColorStop[];
}

export interface GradientResult {
  /** The gradient function only, e.g. "linear-gradient(90deg, #fff 0%, #000 100%)" */
  gradient: string;
  /** Ready-to-paste declaration, e.g. "background: linear-gradient(...);" */
  css: string;
  /** False when there are no usable color stops */
  valid: boolean;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Round to one decimal and drop a trailing ".0": 33.333 → "33.3", 50 → "50". */
function num(value: number): string {
  const r = Math.round(value * 10) / 10;
  return String(Object.is(r, -0) ? 0 : r);
}

/**
 * Stops sorted by position. The sort is stable, so two stops at the same
 * position (a hard edge) keep their order. CSS clamps a stop placed before an
 * earlier one to that earlier position, so unsorted output would hide colours.
 */
export function sortStops<T extends { position: number }>(stops: readonly T[]): T[] {
  return [...stops].sort((a, b) => a.position - b.position);
}

/**
 * Build a CSS gradient string from a set of color stops and options.
 * Pure — no DOM, no side effects. Empty or invalid input yields a
 * zero-value result rather than throwing.
 */
export function buildGradient(options: GradientOptions): GradientResult {
  const stops = Array.isArray(options?.stops) ? options.stops : [];
  const usable = stops
    .filter((stop) => stop && typeof stop.color === "string" && stop.color.trim() !== "")
    .map((stop) => ({ color: stop.color.trim(), position: clamp(stop.position, 0, 100) }));

  if (usable.length === 0) {
    return { gradient: "", css: "", valid: false };
  }

  const inner = sortStops(usable)
    .map((stop) => `${stop.color} ${num(stop.position)}%`)
    .join(", ");

  const x = clamp(options.x ?? 50, 0, 100);
  const y = clamp(options.y ?? 50, 0, 100);
  const at =
    Math.round(x * 10) === 500 && Math.round(y * 10) === 500 ? "" : `at ${num(x)}% ${num(y)}%`;
  const angle = num(clamp(options.angle, 0, 360));
  const prefix = options.repeating ? "repeating-" : "";

  let gradient: string;
  if (options.type === "radial") {
    const shape = options.shape === "ellipse" ? "ellipse" : "circle";
    const size =
      options.size && options.size !== "farthest-corner" && RADIAL_SIZES.includes(options.size)
        ? options.size
        : "";
    const head = [shape, size, at].filter(Boolean).join(" ");
    gradient = `${prefix}radial-gradient(${head}, ${inner})`;
  } else if (options.type === "conic") {
    const head = [angle === "0" ? "" : `from ${angle}deg`, at].filter(Boolean).join(" ");
    gradient = `${prefix}conic-gradient(${head ? `${head}, ` : ""}${inner})`;
  } else {
    gradient = `${prefix}linear-gradient(${angle}deg, ${inner})`;
  }

  return { gradient, css: `background: ${gradient};`, valid: true };
}

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------

export interface Rgba {
  /** 0–255 */
  r: number;
  g: number;
  b: number;
  /** 0–1 */
  a: number;
}

function hex2(n: number): string {
  return Math.round(clamp(n, 0, 255))
    .toString(16)
    .padStart(2, "0");
}

/** "#rrggbb" — the alpha channel is left out. */
export function toHex(c: Rgba): string {
  return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
}

/** An opaque colour as "#rrggbb", a translucent one as "rgba(r, g, b, a)". */
export function formatColor(c: Rgba): string {
  const a = Math.round(clamp(c.a, 0, 1) * 100) / 100;
  if (a >= 1) return toHex(c);
  const r = Math.round(clamp(c.r, 0, 255));
  const g = Math.round(clamp(c.g, 0, 255));
  const b = Math.round(clamp(c.b, 0, 255));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** A number or a percentage of `scale` ("50%" of 255 → 127.5). */
function channel(token: string, scale: number): number | null {
  const m = /^(-?\d*\.?\d+(?:e-?\d+)?)(%?)$/i.exec(token);
  if (!m) return null;
  const v = Number(m[1]);
  return m[2] ? (v / 100) * scale : v;
}

function alphaOf(token: string | undefined): number | null {
  if (token === undefined) return 1;
  const v = channel(token, 1);
  return v === null ? null : clamp(v, 0, 1);
}

/** Function arguments in either the comma or the space-and-slash syntax. */
function fnArgs(body: string): string[] {
  const t = body.trim();
  if (t.includes(",")) return t.split(",").map((s) => s.trim());
  const [main, alpha] = t.split("/").map((s) => s.trim());
  const parts = main.split(/\s+/).filter(Boolean);
  return alpha === undefined ? parts : [...parts, alpha];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  const sat = clamp(s, 0, 1);
  const lig = clamp(l, 0, 1);
  if (sat === 0) return [lig * 255, lig * 255, lig * 255];
  const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat;
  const p = 2 * lig - q;
  const f = (t0: number) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(hue + 1 / 3) * 255, f(hue) * 255, f(hue - 1 / 3) * 255];
}

/**
 * Parse a CSS colour: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla()
 * and "transparent". Named colours other than transparent, black and white
 * return null (the page resolves them through the browser).
 */
export function parseColor(input: string): Rgba | null {
  if (typeof input !== "string") return null;
  const s = input.trim().toLowerCase();
  if (s === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (s === "black") return { r: 0, g: 0, b: 0, a: 1 };
  if (s === "white") return { r: 255, g: 255, b: 255, a: 1 };

  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (hex) {
    let h = hex[1];
    if (h.length <= 4) h = [...h].map((ch) => ch + ch).join("");
    const a = h.length === 8 ? Number.parseInt(h.slice(6, 8), 16) / 255 : 1;
    return {
      r: Number.parseInt(h.slice(0, 2), 16),
      g: Number.parseInt(h.slice(2, 4), 16),
      b: Number.parseInt(h.slice(4, 6), 16),
      a: Math.round(a * 100) / 100,
    };
  }

  const fn = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(s);
  if (!fn) return null;
  const args = fnArgs(fn[2]);
  if (args.length !== 3 && args.length !== 4) return null;
  const a = alphaOf(args[3]);
  if (a === null) return null;

  if (fn[1].startsWith("rgb")) {
    const [r, g, b] = args.slice(0, 3).map((t) => channel(t, 255));
    if (r === null || g === null || b === null) return null;
    return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a };
  }

  const hue = /^(-?\d*\.?\d+)(deg)?$/.exec(args[0]);
  const sat = /^(\d*\.?\d+)%$/.exec(args[1]);
  const lig = /^(\d*\.?\d+)%$/.exec(args[2]);
  if (!hue || !sat || !lig) return null;
  const [r, g, b] = hslToRgb(Number(hue[1]), Number(sat[1]) / 100, Number(lig[1]) / 100);
  return { r, g, b, a };
}

/** Same as parseColor, but a bare hex code without "#" ("6366f1") is accepted too. */
export function parseColorInput(input: string): Rgba | null {
  const s = typeof input === "string" ? input.trim() : "";
  if (/^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return parseColor(`#${s}`);
  return parseColor(s);
}

/**
 * What a colour typed into a stop's code field says about its opacity:
 * - "explicit": #rrggbbaa, rgba()/hsla() with an alpha argument, "transparent";
 * - "short-hex": #rgba. While typing it is also the 4-character prefix of a 6- or
 *   8-digit code ("#ff0" + "0"), so the page applies its alpha only once the field
 *   is left, never on each keystroke;
 * - "none": the text names a colour only, the opacity stays as it is.
 */
export type AlphaSource = "explicit" | "short-hex" | "none";

export function colorAlphaSource(input: string): AlphaSource {
  const s = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (s === "transparent") return "explicit";
  if (/^#?[0-9a-f]{8}$/.test(s)) return "explicit";
  if (/^#?[0-9a-f]{4}$/.test(s)) return "short-hex";
  const fn = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(s);
  if (fn && fnArgs(fn[2]).length === 4) return "explicit";
  return "none";
}

/**
 * A repeating gradient repeats over the distance between its first and last stop.
 * When the stops span the whole 0–100% there is nothing to repeat and the picture
 * is the same as without "repeating-".
 */
export function repeatIsVisible(stops: readonly { position: number }[]): boolean {
  if (!stops?.length) return false;
  const ps = stops.map((s) => clamp(s.position, 0, 100));
  return Math.min(...ps) > 0 || Math.max(...ps) < 100;
}

// ---------------------------------------------------------------------------
// Adding a stop
// ---------------------------------------------------------------------------

const NEW_STOP_COLORS = ["#22d3ee", "#facc15", "#34d399", "#f97316", "#a855f7", "#ffffff"];

/**
 * Where "Add stop" puts the next stop: in the middle of the widest gap between
 * neighbouring stops (or between the edge and the first/last stop), in a colour
 * the gradient does not use yet, so the new stop is visible straight away.
 */
export function nextStop(stops: readonly ColorStop[]): ColorStop {
  const positions = sortStops(stops ?? []).map((s) => clamp(s.position, 0, 100));
  const points = [0, ...positions, 100];
  let best = { gap: -1, at: 50 };
  for (let i = 0; i < points.length - 1; i++) {
    const gap = points[i + 1] - points[i];
    if (gap > best.gap) best = { gap, at: (points[i] + points[i + 1]) / 2 };
  }
  const used = new Set((stops ?? []).map((s) => String(s.color).trim().toLowerCase()));
  const color =
    NEW_STOP_COLORS.find((c) => !used.has(c)) ??
    NEW_STOP_COLORS[(stops?.length ?? 0) % NEW_STOP_COLORS.length];
  return { color, position: Math.round(best.at) };
}

// ---------------------------------------------------------------------------
// Reading an existing gradient (paste to edit)
// ---------------------------------------------------------------------------

export type ParseError =
  | "empty"
  | "no-gradient"
  | "unbalanced"
  | "config"
  | "color"
  | "position"
  | "hint"
  | "stops";

export type ParseResult =
  | {
      ok: true;
      options: GradientOptions;
      /** Further gradient layers in the input that were not loaded */
      ignoredLayers: number;
      /**
       * A corner direction ("to top right") turned into a fixed angle: the two
       * match only on a square box, so the page says so.
       */
      cornerKeyword?: string;
    }
  | { ok: false; error: ParseError; detail?: string };

const GRADIENT_RE = /(-webkit-|-moz-)?(repeating-)?(linear|radial|conic)-gradient\(/gi;

/** Split on `sep` characters that are not inside parentheses. */
function splitTop(s: string, sep: RegExp): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && sep.test(ch)) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** An angle in deg/turn/rad/grad (or a bare 0) → degrees. */
function parseAngle(token: string): number | null {
  const m = /^(-?\d*\.?\d+)(deg|turn|rad|grad)?$/i.exec(token);
  if (!m) return null;
  const v = Number(m[1]);
  switch ((m[2] ?? "").toLowerCase()) {
    case "deg":
      return v;
    case "turn":
      return v * 360;
    case "rad":
      return (v * 180) / Math.PI;
    case "grad":
      return v * 0.9;
    default:
      return v === 0 ? 0 : null;
  }
}

function normAngle(deg: number): number {
  const a = ((deg % 360) + 360) % 360;
  return Math.round(a * 10) / 10;
}

const SIDE_ANGLES: Record<string, number> = {
  top: 0,
  right: 90,
  bottom: 180,
  left: 270,
  "top right": 45,
  "right top": 45,
  "bottom right": 135,
  "right bottom": 135,
  "bottom left": 225,
  "left bottom": 225,
  "top left": 315,
  "left top": 315,
};

/** Linear direction: an angle or "to <side>"; legacy -webkit- syntax names the start side. */
function linearAngle(arg: string, legacy: boolean): number | null | undefined {
  const a = arg.toLowerCase().replace(/\s+/g, " ").trim();
  if (a.startsWith("to ")) {
    const deg = SIDE_ANGLES[a.slice(3)];
    return deg === undefined ? null : deg;
  }
  const deg = parseAngle(a);
  if (deg !== null) return normAngle(legacy ? 90 - deg : deg);
  if (legacy && SIDE_ANGLES[a] !== undefined) return normAngle(SIDE_ANGLES[a] + 180);
  return undefined; // not a direction — the first colour stop
}

const POS_KEYWORDS: Record<string, { axis: "x" | "y" | "any"; value: number }> = {
  left: { axis: "x", value: 0 },
  right: { axis: "x", value: 100 },
  top: { axis: "y", value: 0 },
  bottom: { axis: "y", value: 100 },
  center: { axis: "any", value: 50 },
};

/** "center", "left top", "20% 80%", "30%" → { x, y } in %, or null. */
function parsePosition(tokens: string[]): { x: number; y: number } | null {
  if (tokens.length === 0 || tokens.length > 2) return null;
  const read = (t: string) => {
    const kw = POS_KEYWORDS[t];
    if (kw) return kw;
    const m = /^(-?\d*\.?\d+)%$/.exec(t);
    if (m) return { axis: "any" as const, value: Number(m[1]) };
    if (t === "0") return { axis: "any" as const, value: 0 };
    return null;
  };
  const parsed = tokens.map(read);
  if (parsed.some((p) => p === null)) return null;
  const [p1, p2 = { axis: "any" as const, value: 50 }] = parsed as {
    axis: "x" | "y" | "any";
    value: number;
  }[];
  // Keywords may come in either order: "top left" is x = left, y = top.
  if (p1.axis === "y" || p2.axis === "x") return { x: p2.value, y: p1.value };
  return { x: p1.value, y: p2.value };
}

interface Head {
  shape?: RadialShape;
  size?: RadialSize;
  angle?: number;
  x?: number;
  y?: number;
}

/** Radial head: shape / size keywords and "at <position>". undefined = not a head. */
function radialHead(arg: string): Head | null | undefined {
  const tokens = arg.toLowerCase().split(/\s+/).filter(Boolean);
  const atIdx = tokens.indexOf("at");
  const before = atIdx === -1 ? tokens : tokens.slice(0, atIdx);
  const known = (t: string) =>
    t === "circle" || t === "ellipse" || (RADIAL_SIZES as readonly string[]).includes(t);
  if (atIdx === -1 && !before.some(known)) return undefined;
  const head: Head = {};
  for (const t of before) {
    if (t === "circle" || t === "ellipse") head.shape = t;
    else if ((RADIAL_SIZES as readonly string[]).includes(t)) head.size = t as RadialSize;
    else return null; // an explicit length such as 200px — cannot be edited here
  }
  if (atIdx !== -1) {
    const pos = parsePosition(tokens.slice(atIdx + 1));
    if (!pos) return null;
    head.x = pos.x;
    head.y = pos.y;
  }
  return head;
}

/** Conic head: "from <angle>" and/or "at <position>". undefined = not a head. */
function conicHead(arg: string): Head | null | undefined {
  const tokens = arg.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens[0] !== "from" && tokens[0] !== "at") return undefined;
  const head: Head = {};
  let i = 0;
  if (tokens[0] === "from") {
    const deg = parseAngle(tokens[1] ?? "");
    if (deg === null) return null;
    head.angle = normAngle(deg);
    i = 2;
  }
  if (i < tokens.length) {
    if (tokens[i] !== "at") return null;
    const pos = parsePosition(tokens.slice(i + 1));
    if (!pos) return null;
    head.x = pos.x;
    head.y = pos.y;
  }
  return head;
}

/** A stop position: % (or deg/turn for a conic gradient, converted to %). */
function stopPosition(token: string, conic: boolean): number | null {
  const pct = /^(-?\d*\.?\d+)%$/.exec(token);
  if (pct) return Number(pct[1]);
  if (token === "0") return 0;
  if (conic) {
    const deg = parseAngle(token);
    if (deg !== null) return (deg / 360) * 100;
  }
  return null;
}

/**
 * Read a CSS gradient back into editable options: "background: linear-gradient(…);",
 * a bare gradient, the repeating-, conic and legacy -webkit- forms. Stops without a
 * position are spread out the way browsers do it. Anything the editor cannot show
 * faithfully (pixel positions, explicit radial sizes, colour hints) is an error,
 * never a silently different gradient.
 *
 * `resolve` turns a colour token into RGBA; the page passes one that also knows
 * the named CSS colours.
 */
export function parseGradient(
  input: string,
  resolve: (token: string) => Rgba | null = parseColor,
): ParseResult {
  const text = typeof input === "string" ? input.trim() : "";
  if (!text) return { ok: false, error: "empty" };

  GRADIENT_RE.lastIndex = 0;
  const m = GRADIENT_RE.exec(text);
  if (!m) return { ok: false, error: "no-gradient" };
  const legacy = Boolean(m[1]);
  const repeating = Boolean(m[2]);
  const type = m[3].toLowerCase() as GradientType;

  const open = m.index + m[0].length;
  let depth = 1;
  let close = -1;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close === -1) return { ok: false, error: "unbalanced" };

  GRADIENT_RE.lastIndex = close;
  let ignoredLayers = 0;
  while (GRADIENT_RE.exec(text)) ignoredLayers++;

  const args = splitTop(text.slice(open, close), /,/);
  if (args.length === 0) return { ok: false, error: "stops" };

  const options: GradientOptions = {
    type,
    angle: type === "linear" ? 180 : 0,
    shape: "ellipse",
    size: "farthest-corner",
    x: 50,
    y: 50,
    repeating,
    stops: [],
  };

  const first = args[0];
  let cornerKeyword: string | undefined;
  if (type === "linear") {
    const deg = linearAngle(first, legacy);
    if (deg === null) return { ok: false, error: "config", detail: first };
    if (deg !== undefined) {
      options.angle = deg;
      // A corner ("to top right", or the legacy start corner "top left") depends on
      // the box's proportions; a fixed angle matches it only on a square box.
      const dir = first.trim().replace(/\s+/g, " ");
      if (/^to \S+ \S+$/i.test(dir) || (legacy && /^(?!to )[a-z]+ [a-z]+$/i.test(dir)))
        cornerKeyword = dir;
      args.shift();
    } else if (legacy) {
      options.angle = 180;
    }
  } else {
    const head = type === "radial" ? radialHead(first) : conicHead(first);
    if (head === null) return { ok: false, error: "config", detail: first };
    if (head) {
      Object.assign(options, head);
      args.shift();
    }
  }

  // Colour stops; one stop may carry two positions ("red 10% 30%").
  const raw: { color: string; position: number | null }[] = [];
  for (const arg of args) {
    const tokens = splitTop(arg, /\s/);
    const colorIdx = tokens.findIndex((t) => resolve(t) !== null);
    if (colorIdx === -1) {
      const lone = tokens.length === 1 && stopPosition(tokens[0], type === "conic") !== null;
      return { ok: false, error: lone ? "hint" : "color", detail: arg };
    }
    const color = formatColor(resolve(tokens[colorIdx]) as Rgba);
    const posTokens = tokens.filter((_, i) => i !== colorIdx);
    if (posTokens.length > 2) return { ok: false, error: "position", detail: arg };
    const positions = posTokens.map((t) => stopPosition(t, type === "conic"));
    if (positions.some((p) => p === null || p < 0 || p > 100))
      return { ok: false, error: "position", detail: arg };
    if (positions.length === 0) raw.push({ color, position: null });
    for (const p of positions) raw.push({ color, position: p });
  }
  if (raw.length < 2) return { ok: false, error: "stops" };

  // Fix-up as in CSS Images: first → 0, last → 100, a stop before an earlier one
  // is moved up to it, runs without a position are spread evenly.
  if (raw[0].position === null) raw[0].position = 0;
  if (raw[raw.length - 1].position === null) raw[raw.length - 1].position = 100;
  let max = 0;
  for (const s of raw) {
    if (s.position === null) continue;
    if (s.position < max) s.position = max;
    max = s.position;
  }
  for (let i = 1; i < raw.length; i++) {
    if (raw[i].position !== null) continue;
    let j = i;
    while (raw[j].position === null) j++;
    const from = raw[i - 1].position as number;
    const to = raw[j].position as number;
    for (let k = i; k < j; k++) raw[k].position = from + ((to - from) * (k - i + 1)) / (j - i + 1);
    i = j;
  }

  options.stops = raw.map((s) => ({
    color: s.color,
    position: Math.round((s.position as number) * 10) / 10,
  }));
  return { ok: true, options, ignoredLayers, ...(cornerKeyword ? { cornerKeyword } : {}) };
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

/** Starting points for the preset buttons; each one is loaded through parseGradient. */
export const GRADIENT_PRESETS: readonly { id: string; css: string }[] = [
  { id: "indigo-pink", css: "linear-gradient(90deg, #6366f1 0%, #ec4899 100%)" },
  { id: "sunset", css: "linear-gradient(135deg, #f97316 0%, #ec4899 50%, #8b5cf6 100%)" },
  { id: "ocean", css: "linear-gradient(180deg, #22d3ee 0%, #3b82f6 55%, #1e3a8a 100%)" },
  { id: "mint", css: "linear-gradient(120deg, #a7f3d0 0%, #34d399 50%, #0d9488 100%)" },
  { id: "fade", css: "linear-gradient(180deg, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0.7) 100%)" },
  { id: "glow", css: "radial-gradient(circle at 50% 40%, #fde68a 0%, #f59e0b 35%, #7c2d12 100%)" },
  {
    id: "spectrum",
    css: "conic-gradient(#ef4444 0%, #eab308 25%, #22c55e 50%, #3b82f6 75%, #ef4444 100%)",
  },
  {
    id: "stripes",
    css: "repeating-linear-gradient(45deg, #111827 0%, #111827 5%, #facc15 5%, #facc15 10%)",
  },
];
