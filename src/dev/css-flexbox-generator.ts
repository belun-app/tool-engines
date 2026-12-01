/**
 * CSS flexbox code generation: container and per-item rules, matching HTML, notes about
 * declarations that cannot do anything, starting layouts, and the share-link format.
 * Pure: no DOM, no side effects.
 */

export type FlexDisplay = "flex" | "inline-flex";
export type FlexDirection = "row" | "row-reverse" | "column" | "column-reverse";
export type FlexWrap = "nowrap" | "wrap" | "wrap-reverse";
export type JustifyContent =
  | "flex-start"
  | "flex-end"
  | "center"
  | "space-between"
  | "space-around"
  | "space-evenly";
export type AlignItems = "stretch" | "flex-start" | "flex-end" | "center" | "baseline";
export type AlignContent = "stretch" | JustifyContent;
export type AlignSelf = "auto" | AlignItems;
export type BasisUnit = "auto" | "px" | "%" | "rem";

export interface FlexItem {
  /** Text inside the item; empty means the default label ("div 1"). */
  text: string;
  grow: number;
  shrink: number;
  /** Ignored when the unit is "auto". */
  basis: number;
  basisUnit: BasisUnit;
  alignSelf: AlignSelf;
  order: number;
  /** Auto margin before the item: pushes it and everything after it to the far end. */
  push: boolean;
  /** min-width: 0 (min-height: 0 in a column): the item may shrink below its content. */
  minZero: boolean;
}

export interface FlexLayout {
  display: FlexDisplay;
  direction: FlexDirection;
  wrap: FlexWrap;
  justify: JustifyContent;
  align: AlignItems;
  alignContent: AlignContent;
  rowGap: number;
  columnGap: number;
  /** Container height in px. Always used by the preview, in the CSS only with `includeHeight`. */
  height: number;
  includeHeight: boolean;
  /** Preview only: container width, % of the preview box. */
  width: number;
  /** Preview only: items get different text sizes, so baseline and stretch are visible. */
  mixedSizes: boolean;
  items: FlexItem[];
}

export type FlexLayoutInput = Partial<Omit<FlexLayout, "items">> & { items?: Partial<FlexItem>[] };

export interface FlexRule {
  selector: string;
  declarations: string[];
}

/** A declaration that does nothing as things stand, or an accessibility catch. */
export interface FlexNote {
  code:
    | "align-content-nowrap"
    | "needs-height"
    | "inline-fit"
    | "no-free-space"
    | "baseline-column"
    | "visual-order";
  /** The properties the note is about. */
  props: string[];
}

export interface FlexboxResult {
  /** Container rule followed by the item rules. */
  css: string;
  html: string;
  container: FlexRule;
  itemRules: FlexRule[];
  /** Declarations of every item by index, for a live preview. */
  itemDeclarations: string[][];
  notes: FlexNote[];
}

export const DISPLAYS: readonly FlexDisplay[] = ["flex", "inline-flex"];
export const DIRECTIONS: readonly FlexDirection[] = [
  "row",
  "row-reverse",
  "column",
  "column-reverse",
];
export const WRAPS: readonly FlexWrap[] = ["nowrap", "wrap", "wrap-reverse"];
export const JUSTIFY_VALUES: readonly JustifyContent[] = [
  "flex-start",
  "flex-end",
  "center",
  "space-between",
  "space-around",
  "space-evenly",
];
export const ALIGN_VALUES: readonly AlignItems[] = [
  "stretch",
  "flex-start",
  "flex-end",
  "center",
  "baseline",
];
export const ALIGN_CONTENT_VALUES: readonly AlignContent[] = ["stretch", ...JUSTIFY_VALUES];
export const ALIGN_SELF_VALUES: readonly AlignSelf[] = ["auto", ...ALIGN_VALUES];
export const BASIS_UNITS: readonly BasisUnit[] = ["auto", "px", "%", "rem"];

export const MAX_ITEMS = 12;
export const MAX_TEXT = 60;
/** Upper limits of the basis by unit. */
const BASIS_MAX: Record<BasisUnit, number> = { auto: 0, px: 2000, "%": 100, rem: 100 };

const CONTAINER = ".flex-container";

const DEFAULT_ITEM: FlexItem = {
  text: "",
  grow: 0,
  shrink: 1,
  basis: 0,
  basisUnit: "auto",
  alignSelf: "auto",
  order: 0,
  push: false,
  minZero: false,
};

const DEFAULTS: Omit<FlexLayout, "items"> = {
  display: "flex",
  direction: "row",
  wrap: "nowrap",
  justify: "flex-start",
  align: "stretch",
  alignContent: "stretch",
  rowGap: 12,
  columnGap: 12,
  height: 300,
  includeHeight: false,
  width: 100,
  mixedSizes: true,
};
const DEFAULT_COUNT = 4;

export function defaultItem(): FlexItem {
  return { ...DEFAULT_ITEM };
}

export function defaultLayout(): FlexLayout {
  return { ...DEFAULTS, items: Array.from({ length: DEFAULT_COUNT }, defaultItem) };
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function clamp(value: unknown, min: number, max: number, fallback: number, digits = 0): number {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  const scale = 10 ** digits;
  const rounded = Math.round(Math.min(max, Math.max(min, n)) * scale) / scale;
  return rounded === 0 ? 0 : rounded; // no -0
}

/** One line, cut to MAX_TEXT code points so a surrogate pair is never split. */
function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  return [...value.replace(/\s+/g, " ").trim()].slice(0, MAX_TEXT).join("");
}

export function normalizeItem(input: Partial<FlexItem> | null | undefined): FlexItem {
  const i = input ?? {};
  const basisUnit = pick(i.basisUnit, BASIS_UNITS, "auto");
  return {
    text: cleanText(i.text),
    grow: clamp(i.grow, 0, 100, DEFAULT_ITEM.grow, 2),
    shrink: clamp(i.shrink, 0, 100, DEFAULT_ITEM.shrink, 2),
    basis: clamp(i.basis, 0, BASIS_MAX[basisUnit], 0, 2),
    basisUnit,
    alignSelf: pick(i.alignSelf, ALIGN_SELF_VALUES, "auto"),
    order: clamp(i.order, -99, 99, 0),
    push: i.push === true,
    minZero: i.minZero === true,
  };
}

/** Every value checked and clamped; anything unknown falls back to its default. */
export function normalizeLayout(input: FlexLayoutInput | null | undefined): FlexLayout {
  const i = input ?? {};
  const items =
    Array.isArray(i.items) && i.items.length > 0
      ? i.items.slice(0, MAX_ITEMS)
      : Array.from({ length: DEFAULT_COUNT }, defaultItem);
  return {
    display: pick(i.display, DISPLAYS, DEFAULTS.display),
    direction: pick(i.direction, DIRECTIONS, DEFAULTS.direction),
    wrap: pick(i.wrap, WRAPS, DEFAULTS.wrap),
    justify: pick(i.justify, JUSTIFY_VALUES, DEFAULTS.justify),
    align: pick(i.align, ALIGN_VALUES, DEFAULTS.align),
    alignContent: pick(i.alignContent, ALIGN_CONTENT_VALUES, DEFAULTS.alignContent),
    rowGap: clamp(i.rowGap, 0, 100, DEFAULTS.rowGap),
    columnGap: clamp(i.columnGap, 0, 100, DEFAULTS.columnGap),
    height: clamp(i.height, 100, 600, DEFAULTS.height),
    includeHeight: i.includeHeight === true,
    width: clamp(i.width, 25, 100, DEFAULTS.width),
    mixedSizes: i.mixedSizes !== false,
    items: items.map(normalizeItem),
  };
}

export function isColumn(direction: FlexDirection): boolean {
  return direction === "column" || direction === "column-reverse";
}

/** The physical margin on the main-start side, in left-to-right text. */
const PUSH_MARGIN: Record<FlexDirection, string> = {
  row: "margin-left",
  "row-reverse": "margin-right",
  column: "margin-top",
  "column-reverse": "margin-bottom",
};

function basisCss(item: FlexItem): string {
  return item.basisUnit === "auto" ? "auto" : `${item.basis}${item.basisUnit}`;
}

function itemDeclarations(item: FlexItem, direction: FlexDirection): string[] {
  const out: string[] = [];
  const basis = basisCss(item);
  if (item.grow !== 0 || item.shrink !== 1 || basis !== "auto") {
    out.push(`flex: ${item.grow} ${item.shrink} ${basis};`);
  }
  if (item.minZero) out.push(`${isColumn(direction) ? "min-height" : "min-width"}: 0;`);
  if (item.alignSelf !== "auto") out.push(`align-self: ${item.alignSelf};`);
  if (item.order !== 0) out.push(`order: ${item.order};`);
  if (item.push) out.push(`${PUSH_MARGIN[direction]}: auto;`);
  return out;
}

function gapCss(rowGap: number, columnGap: number): string {
  const px = (n: number) => (n === 0 ? "0" : `${n}px`);
  return rowGap === columnGap ? px(rowGap) : `${px(rowGap)} ${px(columnGap)}`;
}

function containerDeclarations(l: FlexLayout, showDefaults: boolean): string[] {
  const out = [`display: ${l.display};`];
  const add = (prop: string, value: string, initial: string) => {
    if (showDefaults || value !== initial) out.push(`${prop}: ${value};`);
  };
  add("flex-direction", l.direction, "row");
  add("flex-wrap", l.wrap, "nowrap");
  add("justify-content", l.justify, "flex-start");
  add("align-items", l.align, "stretch");
  add("align-content", l.alignContent, "stretch");
  add("gap", gapCss(l.rowGap, l.columnGap), "0");
  if (l.includeHeight) out.push(`height: ${l.height}px;`);
  return out;
}

function ruleCss(rule: FlexRule): string {
  return `${rule.selector} {\n${rule.declarations.map((d) => `  ${d}`).join("\n")}\n}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** What an item shows: its text, or "div N". */
export function itemLabel(item: FlexItem, index: number): string {
  return item.text || `div ${index + 1}`;
}

function notesFor(l: FlexLayout): FlexNote[] {
  const notes: FlexNote[] = [];
  const column = isColumn(l.direction);
  const wraps = l.wrap !== "nowrap";
  const grows = l.items.some((i) => i.grow > 0);
  const pushes = l.items.some((i) => i.push);

  if (l.alignContent !== "stretch" && !wraps) {
    notes.push({ code: "align-content-nowrap", props: ["align-content"] });
  }

  // Without a height the container is exactly as tall as its content, so there is no
  // free vertical space for these to work with.
  if (!l.includeHeight) {
    const props: string[] = [];
    if (column) {
      if (l.justify !== "flex-start") props.push("justify-content");
      if (wraps) props.push("flex-wrap");
      if (grows) props.push("flex-grow");
      if (pushes) props.push("margin: auto");
    } else if (wraps) {
      if (l.alignContent !== "stretch" && l.alignContent !== "flex-start") {
        props.push("align-content");
      }
    } else if (l.items.length === 1 && (l.align === "center" || l.align === "flex-end")) {
      // Several items still align against the tallest one; a single item has nothing to move in.
      props.push("align-items");
    }
    if (props.length > 0) notes.push({ code: "needs-height", props });
  }

  // The same thing sideways: an inline-flex row is exactly as wide as its items.
  if (l.display === "inline-flex" && !column && !wraps) {
    const props: string[] = [];
    if (l.justify !== "flex-start") props.push("justify-content");
    if (grows) props.push("flex-grow");
    if (pushes) props.push("margin: auto");
    if (props.length > 0) notes.push({ code: "inline-fit", props });
  }

  // Free space goes to flex-grow first, then to auto margins; justify-content gets the rest.
  if (l.justify !== "flex-start") {
    const totalGrow = l.items.reduce((sum, i) => sum + i.grow, 0);
    const taken = wraps ? l.items.some((i) => i.grow >= 1) : totalGrow >= 1;
    if (pushes || taken) notes.push({ code: "no-free-space", props: ["justify-content"] });
  }

  if (column) {
    const props: string[] = [];
    if (l.align === "baseline") props.push("align-items");
    if (l.items.some((i) => i.alignSelf === "baseline")) props.push("align-self");
    if (props.length > 0) notes.push({ code: "baseline-column", props });
  }

  const orderProps: string[] = [];
  if (l.direction.endsWith("-reverse")) orderProps.push("flex-direction");
  if (l.items.some((i) => i.order !== 0)) orderProps.push("order");
  if (orderProps.length > 0) notes.push({ code: "visual-order", props: orderProps });

  return notes;
}

export interface FlexboxOptions {
  /** Print the container declarations that only repeat the CSS initial values. */
  showDefaults?: boolean;
}

/** CSS, HTML and notes for a layout. Invalid or missing values fall back to their defaults. */
export function buildFlexbox(
  input: FlexLayoutInput | null | undefined,
  options: FlexboxOptions = {},
): FlexboxResult {
  const layout = normalizeLayout(input);
  const container: FlexRule = {
    selector: CONTAINER,
    declarations: containerDeclarations(layout, options.showDefaults === true),
  };
  const perItem = layout.items.map((item) => itemDeclarations(item, layout.direction));

  // Items with the same declarations share one rule; when all do, no item classes are needed.
  const itemRules: FlexRule[] = [];
  const keys = perItem.map((d) => d.join("\n"));
  const everyItem = keys.length > 1 && keys[0] !== "" && keys.every((k) => k === keys[0]);
  if (everyItem) {
    itemRules.push({ selector: `${CONTAINER} > *`, declarations: perItem[0] ?? [] });
  } else {
    const groups = new Map<string, number[]>();
    keys.forEach((key, index) => {
      if (key) groups.set(key, [...(groups.get(key) ?? []), index]);
    });
    for (const indexes of groups.values()) {
      itemRules.push({
        selector: indexes.map((n) => `.item-${n + 1}`).join(",\n"),
        declarations: perItem[indexes[0] ?? 0] ?? [],
      });
    }
  }

  const html = [
    `<div class="${CONTAINER.slice(1)}">`,
    ...layout.items.map((item, index) => {
      const cls = !everyItem && keys[index] ? ` class="item-${index + 1}"` : "";
      return `  <div${cls}>${escapeHtml(itemLabel(item, index))}</div>`;
    }),
    "</div>",
  ].join("\n");

  return {
    css: [container, ...itemRules].map(ruleCss).join("\n\n"),
    html,
    container,
    itemRules,
    itemDeclarations: perItem,
    notes: notesFor(layout),
  };
}

// --- starting layouts --------------------------------------------------------

export const PRESET_IDS = [
  "center",
  "navbar",
  "columns",
  "sidebar",
  "cards",
  "card",
  "page",
] as const;
export type PresetId = (typeof PRESET_IDS)[number];

const PRESETS: Record<PresetId, FlexLayoutInput> = {
  center: {
    justify: "center",
    align: "center",
    rowGap: 0,
    columnGap: 0,
    includeHeight: true,
    items: [{}],
  },
  navbar: {
    align: "center",
    rowGap: 16,
    columnGap: 16,
    items: [{}, { push: true }, {}, {}],
  },
  columns: {
    rowGap: 16,
    columnGap: 16,
    items: Array.from({ length: 3 }, () => ({ grow: 1, basis: 0, basisUnit: "%" as const })),
  },
  sidebar: {
    rowGap: 24,
    columnGap: 24,
    items: [
      { shrink: 0, basis: 140, basisUnit: "px" },
      { grow: 1, basis: 0, basisUnit: "%", minZero: true },
    ],
  },
  cards: {
    wrap: "wrap",
    rowGap: 16,
    columnGap: 16,
    items: Array.from({ length: 6 }, () => ({ grow: 1, basis: 130, basisUnit: "px" as const })),
  },
  card: {
    direction: "column",
    includeHeight: true,
    items: [{}, {}, { push: true, alignSelf: "flex-start" }],
  },
  page: {
    direction: "column",
    includeHeight: true,
    rowGap: 0,
    columnGap: 0,
    items: [{}, { grow: 1 }, {}],
  },
};

/** A starting layout, with the item texts of the page language. */
export function presetLayout(id: PresetId, texts: readonly string[] = []): FlexLayout {
  const preset = PRESETS[id];
  return normalizeLayout({
    ...preset,
    mixedSizes: false,
    items: preset.items?.map((item, index) => ({ ...item, text: texts[index] ?? "" })),
  });
}

// --- share link --------------------------------------------------------------

const HASH_TAG = "flex";

/** "g1 s0 b200px acenter o-1 p m": the non-default fields of one item. */
function encodeItem(item: FlexItem): string {
  const parts: string[] = [];
  if (item.grow !== 0) parts.push(`g${item.grow}`);
  if (item.shrink !== 1) parts.push(`s${item.shrink}`);
  if (item.basisUnit !== "auto") parts.push(`b${basisCss(item)}`);
  if (item.alignSelf !== "auto") parts.push(`a${item.alignSelf}`);
  if (item.order !== 0) parts.push(`o${item.order}`);
  if (item.push) parts.push("p");
  if (item.minZero) parts.push("m");
  return parts.join(" ");
}

function decodeItem(code: string, text: string): FlexItem {
  const item: Partial<FlexItem> = { text };
  for (const part of code.split(" ")) {
    const value = part.slice(1);
    const number = value === "" ? Number.NaN : Number(value);
    switch (part[0]) {
      case "g":
        item.grow = number;
        break;
      case "s":
        item.shrink = number;
        break;
      case "a":
        item.alignSelf = value as AlignSelf;
        break;
      case "o":
        item.order = number;
        break;
      case "p":
        item.push = true;
        break;
      case "m":
        item.minZero = true;
        break;
      case "b": {
        const m = /^(\d+(?:\.\d+)?)(px|%|rem)$/.exec(value);
        if (m) {
          item.basis = Number(m[1]);
          item.basisUnit = m[2] as BasisUnit;
        }
        break;
      }
    }
  }
  return normalizeItem(item);
}

/** URL hash of a layout ("#flex&dir=column…"); empty for the default layout. */
export function encodeLayout(input: FlexLayoutInput | null | undefined): string {
  const l = normalizeLayout(input);
  const params = new URLSearchParams();
  const add = (key: string, value: string | number, initial: string | number) => {
    if (value !== initial) params.set(key, String(value));
  };
  add("display", l.display, DEFAULTS.display);
  add("dir", l.direction, DEFAULTS.direction);
  add("wrap", l.wrap, DEFAULTS.wrap);
  add("jc", l.justify, DEFAULTS.justify);
  add("ai", l.align, DEFAULTS.align);
  add("ac", l.alignContent, DEFAULTS.alignContent);
  add("rg", l.rowGap, DEFAULTS.rowGap);
  add("cg", l.columnGap, DEFAULTS.columnGap);
  add("h", l.height, DEFAULTS.height);
  add("w", l.width, DEFAULTS.width);
  if (l.includeHeight) params.set("hc", "1");
  if (!l.mixedSizes) params.set("mix", "0");
  add("n", l.items.length, DEFAULT_COUNT);
  l.items.forEach((item, index) => {
    const code = encodeItem(item);
    if (code) params.set(`i${index + 1}`, code);
    if (item.text) params.set(`t${index + 1}`, item.text);
  });
  const query = params.toString();
  return query ? `#${HASH_TAG}&${query}` : "";
}

/** The layout in a URL hash, or null when the hash is not ours. */
export function decodeLayout(hash: string): FlexLayout | null {
  const raw = hash.replace(/^#/, "");
  if (raw !== HASH_TAG && !raw.startsWith(`${HASH_TAG}&`)) return null;
  const params = new URLSearchParams(raw.slice(HASH_TAG.length + 1));
  const num = (key: string) => {
    const value = params.get(key);
    return value === null || value === "" ? undefined : Number(value);
  };
  const count = clamp(num("n"), 1, MAX_ITEMS, DEFAULT_COUNT);
  return normalizeLayout({
    display: params.get("display") as FlexDisplay,
    direction: params.get("dir") as FlexDirection,
    wrap: params.get("wrap") as FlexWrap,
    justify: params.get("jc") as JustifyContent,
    align: params.get("ai") as AlignItems,
    alignContent: params.get("ac") as AlignContent,
    rowGap: num("rg"),
    columnGap: num("cg"),
    height: num("h"),
    width: num("w"),
    includeHeight: params.get("hc") === "1",
    mixedSizes: params.get("mix") !== "0",
    items: Array.from({ length: count }, (_, index) =>
      decodeItem(params.get(`i${index + 1}`) ?? "", params.get(`t${index + 1}`) ?? ""),
    ),
  });
}
