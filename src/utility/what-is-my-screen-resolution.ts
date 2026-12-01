/**
 * Describes a screen from its size and device pixel ratio: physical resolution, aspect
 * ratio, marketing name and estimated browser zoom.
 */

import {
  APPLE_SCREENS,
  type AppleScreen,
  MARKETED_DIAGONALS,
  type MacPanel,
  PANELS,
  RESOLUTIONS,
} from "./_screen-data.js";

export { APPLE_SCREENS, MAC_PANELS, RESOLUTIONS } from "./_screen-data.js";
export type { AppleScreen, MacPanel, NamedResolution } from "./_screen-data.js";

export interface ScreenInfoInput {
  screenWidth: number;
  screenHeight: number;
  availWidth: number;
  availHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio: number;
  colorDepth: number;
  /**
   * Page zoom in percent when it is part of `devicePixelRatio` (Chrome, Edge), 0 or absent for
   * none. It is divided out of the physical resolution.
   */
  zoomPercent?: number;
}

export interface ScreenInfoResult {
  resolution: string;
  physicalResolution: string;
  physicalWidth: number;
  physicalHeight: number;
  /** false when a fractional scale leaves the physical size a pixel or two uncertain. */
  physicalExact: boolean;
  /** Scale set in the operating system: `devicePixelRatio` without the page zoom. */
  systemScale: number;
  viewport: string;
  available: string;
  aspectRatio: string;
  orientation: string;
  megapixels: number;
  pixelRatio: number;
  /** English label, kept for callers that have no page texts; prefer `pixelDensity`. */
  pixelDensityLabel: string;
  /** Marketing name of the physical resolution ("Full HD (1080p)"), or "". */
  resolutionName: string;
  /** Density class as a code; the page maps it to its own label. */
  pixelDensity: PixelDensity;
  colorDepth: number;
}

export type PixelDensity = "" | "standard" | "hidpi" | "retina" | "super-retina";

const EMPTY: ScreenInfoResult = {
  resolution: "",
  physicalResolution: "",
  physicalWidth: 0,
  physicalHeight: 0,
  physicalExact: false,
  systemScale: 0,
  viewport: "",
  available: "",
  aspectRatio: "",
  orientation: "",
  megapixels: 0,
  pixelRatio: 0,
  pixelDensityLabel: "",
  resolutionName: "",
  pixelDensity: "",
  colorDepth: 0,
};

/** `tolerance` is relative: 1.2 % unless the entry says otherwise (phones sit close together). */
const COMMON_RATIOS: Array<{ label: string; value: number; tolerance?: number }> = [
  { label: "16:9", value: 16 / 9 },
  { label: "16:10", value: 16 / 10 },
  { label: "21:9", value: 21 / 9 },
  // Ultrawides are sold as "21:9" although their panels are 64:27 (2560×1080)
  // and 43:18 (3440×1440); 21/9 itself is 1.6 % away from both.
  { label: "21:9", value: 64 / 27 },
  { label: "21:9", value: 43 / 18 },
  { label: "32:9", value: 32 / 9 },
  { label: "4:3", value: 4 / 3 },
  { label: "3:2", value: 3 / 2 },
  { label: "5:4", value: 5 / 4 },
  { label: "1:1", value: 1 },
  { label: "9:16", value: 9 / 16 },
  { label: "10:16", value: 10 / 16 },
  { label: "3:4", value: 3 / 4 },
  { label: "2:3", value: 2 / 3 },
  { label: "19.5:9", value: 19.5 / 9, tolerance: 0.006 },
  { label: "9:19.5", value: 9 / 19.5, tolerance: 0.006 },
  { label: "20:9", value: 20 / 9, tolerance: 0.006 },
  { label: "9:20", value: 9 / 20, tolerance: 0.006 },
  { label: "9:21", value: 27 / 64 },
  { label: "9:21", value: 18 / 43 },
];

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

export function simplifyAspectRatio(width: number, height: number): string {
  if (width <= 0 || height <= 0) return "";

  const ratio = width / height;
  for (const common of COMMON_RATIOS) {
    if (Math.abs(ratio - common.value) / common.value < (common.tolerance ?? 0.012)) {
      return common.label;
    }
  }

  const divisor = gcd(Math.round(width), Math.round(height));
  const w = Math.round(width) / divisor;
  const h = Math.round(height) / divisor;
  if (w <= 40 && h <= 40) return `${w}:${h}`;

  // Portrait screens keep the portrait form ("1:2.16"), like the orientation.
  return ratio >= 1 ? `${ratio.toFixed(2)}:1` : `1:${(1 / ratio).toFixed(2)}`;
}

function pixelDensityClass(ratio: number): PixelDensity {
  if (ratio <= 0) return "";
  if (ratio < 1.25) return "standard";
  if (ratio < 2) return "hidpi";
  if (ratio < 3) return "retina";
  return "super-retina";
}

function pixelDensityLabel(ratio: number): string {
  if (ratio <= 0) return "";
  if (ratio < 1.25) return "Standard (1×)";
  if (ratio < 2) return "HiDPI (1.25–1.99×)";
  if (ratio < 3) return "Retina / HiDPI (2×)";
  return "Super Retina (3×+)";
}

/**
 * Marketing name of a physical resolution ("Full HD (1080p)"), or "" when the
 * panel is not one of the named sizes (phones, laptops with odd panels).
 * Orientation does not matter: 1080×1920 is still Full HD.
 */
export function resolutionName(width: number, height: number): string {
  const w = Math.round(width);
  const h = Math.round(height);
  if (w <= 0 || h <= 0) return "";
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  return RESOLUTIONS.find((r) => r.w === long && r.h === short)?.name ?? "";
}

/** Zoom levels of Safari on a Mac, as fractions. */
const SAFARI_ZOOM_LEVELS: readonly number[] = [0.5, 0.75, 0.85, 1.15, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** Zoom levels Chrome, Edge and Firefox offer, as fractions. */
const ZOOM_LEVELS: readonly number[] = [
  0.25,
  1 / 3,
  0.5,
  2 / 3,
  0.75,
  0.8,
  0.9,
  1.1,
  1.2,
  1.25,
  1.33,
  1.5,
  1.7,
  1.75,
  2,
  2.4,
  2.5,
  3,
  4,
  5,
];

/** Widest invisible border a desktop window adds to its outer width (Windows 10 and 11). */
const MAX_WINDOW_BORDER = 18;
/** Tallest stack of bars (title, tabs, address bar, bookmarks) above and below the page. */
const MAX_TOOLBARS = 320;

/**
 * Estimates the browser zoom from the window's outer and inner widths. Returns the
 * zoom as a percentage (150) when it is clearly not 100 % and lands on a zoom level
 * browsers actually offer, else 0. A docked DevTools panel or a sidebar shrinks the
 * inner width by an arbitrary amount, so ratios that match no zoom level are ignored.
 * With the heights, a panel that happens to land on a level is ruled out too: zoom
 * shrinks both sides, a side panel only the width. Safari has steps of its own (85, 115 %).
 */
export function estimateZoom(
  outerWidth: number,
  innerWidth: number,
  heights?: { outer: number; inner: number },
  browser: Platform["browser"] = "",
): number {
  if (!(outerWidth > 0) || !(innerWidth > 0)) return 0;
  if (Math.abs(outerWidth / innerWidth - 1) < 0.08) return 0;
  const offset = (z: number): number => Math.abs(outerWidth - innerWidth * z);
  const fits = (z: number): boolean => {
    const border = outerWidth - innerWidth * z;
    // innerWidth is a rounded number of zoomed pixels, so it is up to z px off.
    if (border < -(z + 1) || border > MAX_WINDOW_BORDER + z) return false;
    if (!heights || !(heights.outer > 0) || !(heights.inner > 0)) return true;
    const bars = heights.outer - heights.inner * z;
    return bars >= -(z + 1) && bars <= MAX_TOOLBARS;
  };
  let best = 0;
  for (const z of browser === "webkit" ? SAFARI_ZOOM_LEVELS : ZOOM_LEVELS) {
    if (fits(z) && (best === 0 || offset(z) < offset(best))) best = z;
  }
  return Math.round(best * 100);
}

/** Exact factor of a zoom percentage: 33 and 67 stand for one and two thirds, 0 for "none". */
export function zoomFactor(percent: number): number {
  if (!(percent > 0)) return 1;
  if (percent === 33) return 1 / 3;
  if (percent === 67) return 2 / 3;
  return percent / 100;
}

const formatPair = (w: number, h: number): string =>
  w > 0 && h > 0 ? `${Math.round(w)} × ${Math.round(h)}` : "";

export function analyzeScreen(input: ScreenInfoInput): ScreenInfoResult {
  const { screenWidth, screenHeight } = input;
  if (screenWidth <= 0 || screenHeight <= 0) return { ...EMPTY };

  const ratio = input.devicePixelRatio > 0 ? input.devicePixelRatio : 1;
  const scale = systemScale(ratio, input.zoomPercent);
  const real = realResolution(screenWidth, screenHeight, scale);

  let orientation = "Square";
  if (screenWidth > screenHeight) orientation = "Landscape";
  else if (screenWidth < screenHeight) orientation = "Portrait";

  return {
    resolution: formatPair(screenWidth, screenHeight),
    physicalResolution: formatPair(real.width, real.height),
    physicalWidth: real.width,
    physicalHeight: real.height,
    physicalExact: real.exact,
    systemScale: scale,
    viewport: formatPair(input.viewportWidth, input.viewportHeight),
    available: formatPair(input.availWidth, input.availHeight),
    aspectRatio: simplifyAspectRatio(real.width, real.height),
    orientation,
    megapixels: Math.round((real.width * real.height) / 100_000) / 10,
    pixelRatio: Math.round(ratio * 100) / 100,
    pixelDensityLabel: pixelDensityLabel(ratio),
    resolutionName: resolutionName(real.width, real.height),
    pixelDensity: pixelDensityClass(ratio),
    colorDepth: input.colorDepth > 0 ? input.colorDepth : 0,
  };
}

// ---- Which browser and system -------------------------------------------------------------

export type OsCode =
  | "windows"
  | "macos"
  | "iphone"
  | "ipad"
  | "android"
  | "chromeos"
  | "linux"
  | "";

export interface Platform {
  os: OsCode;
  browser: "chromium" | "firefox" | "webkit" | "";
}

/**
 * System and engine from the user-agent string. iPadOS Safari claims to be a Mac, but a Mac
 * has no touch screen; every browser on an iPhone or iPad is WebKit underneath.
 */
export function detectPlatform(userAgent: string, maxTouchPoints = 0): Platform {
  const ua = userAgent;
  let os: OsCode = "";
  if (/iPhone|iPod/.test(ua)) os = "iphone";
  else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) os = "ipad";
  else if (/Android/.test(ua)) os = "android";
  else if (/CrOS/.test(ua)) os = "chromeos";
  else if (/Windows/.test(ua)) os = "windows";
  else if (/Macintosh|Mac OS X/.test(ua)) os = "macos";
  else if (/Linux|X11/.test(ua)) os = "linux";

  let browser: Platform["browser"] = "";
  if (os === "iphone" || os === "ipad") browser = "webkit";
  else if (/Firefox\//.test(ua)) browser = "firefox";
  else if (/Chrome\/|Chromium\//.test(ua)) browser = "chromium";
  else if (/AppleWebKit\//.test(ua)) browser = "webkit";
  return { os, browser };
}

// ---- Real pixels --------------------------------------------------------------------------

/**
 * Scale of the operating system behind a device pixel ratio. Page zoom multiplies the ratio,
 * so it is divided out; Windows and macOS offer quarter steps, and a result that close to one
 * (1.9999 from a division by 2/3) is snapped to it.
 */
export function systemScale(devicePixelRatio: number, zoomPercent = 0): number {
  if (!(devicePixelRatio > 0)) return 1;
  const raw = devicePixelRatio / zoomFactor(zoomPercent);
  const quarter = Math.round(raw * 4) / 4;
  return quarter >= 1 && Math.abs(raw - quarter) / quarter < 0.006 ? quarter : raw;
}

export interface RealResolution {
  width: number;
  height: number;
  /** false: a fractional scale rounded the reading and no known panel is near, so "about". */
  exact: boolean;
}

/**
 * The resolution in real pixels behind the size a browser reports: size × scale. With a
 * fractional scale the reported size is already rounded (412 × 915 at 2.625 gives
 * 1081.5 × 2401.9), so the nearest known panel within that rounding wins (1080 × 2400).
 * A scale that is no quarter step (1.1) and leads to no known panel is as likely a page zoom
 * nobody noticed, so that product is never called exact.
 */
export function realResolution(
  screenWidth: number,
  screenHeight: number,
  scale: number,
): RealResolution {
  if (!(screenWidth > 0) || !(screenHeight > 0)) return { width: 0, height: 0, exact: false };
  const s = scale > 0 ? scale : 1;
  const w = screenWidth * s;
  const h = screenHeight * s;
  const rounded = { width: Math.round(w), height: Math.round(h) };
  if (Number.isInteger(s)) return { ...rounded, exact: true };

  const long = Math.max(w, h);
  const short = Math.min(w, h);
  let best: readonly [number, number] | null = null;
  let bestOff = Number.POSITIVE_INFINITY;
  for (const panel of [...RESOLUTIONS.map((r) => [r.w, r.h] as const), ...PANELS]) {
    const dl = Math.abs(panel[0] - long);
    const ds = Math.abs(panel[1] - short);
    // The reported side is off by less than one CSS pixel, which is `s` real pixels.
    if (dl <= s && ds <= s && dl + ds < bestOff) {
      best = panel;
      bestOff = dl + ds;
    }
  }
  if (best) {
    const [pl, ps] = best;
    return w >= h ? { width: pl, height: ps, exact: true } : { width: ps, height: pl, exact: true };
  }
  const whole =
    Number.isInteger(s * 4) &&
    Math.abs(w - rounded.width) < 0.01 &&
    Math.abs(h - rounded.height) < 0.01;
  return { ...rounded, exact: whole };
}

/** What a browser reports for a panel at a system scale (1920 × 1080 at 1.25 → 1536 × 864). */
export function cssSize(
  width: number,
  height: number,
  scale: number,
): { width: number; height: number } {
  const s = scale > 0 ? scale : 1;
  return { width: Math.round(width / s), height: Math.round(height / s) };
}

// ---- Is it 4K -----------------------------------------------------------------------------

export interface Tier {
  id: "720p" | "1080p" | "1440p" | "4K";
  w: number;
  h: number;
  /** Both sides are at least as long as the tier's. */
  meets: boolean;
  /** Pixels of the screen as a percentage of the tier's pixels. */
  percent: number;
}

const TIERS = [
  { id: "720p", w: 1280, h: 720 },
  { id: "1080p", w: 1920, h: 1080 },
  { id: "1440p", w: 2560, h: 1440 },
  { id: "4K", w: 3840, h: 2160 },
] as const;

/** The four sizes people ask about and whether the screen reaches each. */
export function tierCheck(width: number, height: number): Tier[] {
  if (!(width > 0) || !(height > 0)) return [];
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  return TIERS.map(({ id, w, h }) => ({
    id,
    w,
    h,
    meets: long >= w && short >= h,
    percent: Math.round(((width * height) / (w * h)) * 100),
  }));
}

// ---- Apple devices ------------------------------------------------------------------------

/** Apple screens with this size in points and scale; orientation does not matter. */
export function matchApple(
  kind: AppleScreen["kind"],
  width: number,
  height: number,
  scale: number,
): AppleScreen[] {
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  return APPLE_SCREENS.filter(
    (d) => d.kind === kind && d.w === short && d.h === long && d.scale === scale,
  );
}

/** Sizes WebKit hands out on an iPhone when its fingerprinting protection is on. */
export const IPHONE_PRIVATE_SIZES: ReadonlyArray<readonly [number, number]> = [
  [320, 568],
  [375, 667],
  [390, 844],
  [414, 896],
];

/**
 * In a private tab Safari on an iPhone does not report the screen: it reports the first of
 * four fixed sizes that is at least as wide, or 414 × 896 (WebKit source, WebPageIOS.mm).
 */
export function iphonePrivateSize(width: number): readonly [number, number] {
  const last = IPHONE_PRIVATE_SIZES[IPHONE_PRIVATE_SIZES.length - 1] as readonly [number, number];
  return IPHONE_PRIVATE_SIZES.find(([w]) => width <= w) ?? last;
}

/** iPhones at this scale whose private tabs report this size. */
function iphonesBehind(width: number, height: number, scale: number): AppleScreen[] {
  return APPLE_SCREENS.filter((d) => {
    if (d.kind !== "iphone" || d.scale !== scale || d.noPrivateSize) return false;
    const [w, h] = iphonePrivateSize(d.w);
    return w === width && h === height;
  });
}

const isOwnSize = (d: AppleScreen, width: number, height: number): boolean =>
  d.w === width && d.h === height;

/** Major iOS version in a user-agent string, 0 when there is none. */
export function iosVersion(userAgent: string): number {
  return Number(/\bOS (\d+)[_.]\d/.exec(userAgent)?.[1] ?? 0);
}

/** First iOS whose Safari hands out the fixed sizes. */
export const IOS_PRIVATE_SIZES_SINCE = 17;

/**
 * The true iPhone screen behind a fixed size: in portrait the page is as wide as the phone, so
 * a layout width that belongs to an iPhone whose private size is the reported one gives it
 * away. null when the reading is not one of the fixed sizes, or when an iPhone of this width
 * really has it (414 × 896 at 3× and a 414-point page is an iPhone XS Max, in any tab).
 * Sizes are portrait.
 */
export function unmaskIphone(
  screenWidth: number,
  screenHeight: number,
  layoutWidth: number,
  scale: number,
): AppleScreen | null {
  const sameWidth = iphonesBehind(screenWidth, screenHeight, scale).filter(
    (d) => d.w === layoutWidth,
  );
  if (sameWidth.some((d) => isOwnSize(d, screenWidth, screenHeight))) return null;
  return sameWidth[0] ?? null;
}

/**
 * true when a portrait iPhone reading may be a fixed size that cannot be traced to a screen:
 * the phone is held in landscape (pass 0 for the layout width) or the page is zoomed.
 */
export function iphoneSizeUncertain(
  screenWidth: number,
  screenHeight: number,
  layoutWidth: number,
  scale: number,
): boolean {
  const fixed = IPHONE_PRIVATE_SIZES.some(([w, h]) => w === screenWidth && h === screenHeight);
  if (!fixed || scale !== 3) return false;
  const behind = iphonesBehind(screenWidth, screenHeight, scale);
  const own = behind.some((d) => isOwnSize(d, screenWidth, screenHeight));
  if (!own) return true;
  if (layoutWidth === screenWidth) return false;
  return behind.some((d) => !isOwnSize(d, screenWidth, screenHeight));
}

/**
 * Safari's private windows on a Mac or iPad, Tor Browser and Firefox with
 * privacy.resistFingerprinting report the window as if it were the whole screen.
 */
export function screenIsHidden(
  platform: Platform,
  screen: { width: number; height: number },
  view: { width: number; height: number },
  fullscreen = false,
): boolean {
  if (fullscreen || platform.os === "iphone" || platform.os === "android") return false;
  if (platform.browser !== "firefox" && platform.browser !== "webkit") return false;
  return (
    screen.width > 0 &&
    Math.abs(screen.width - view.width) <= 1 &&
    Math.abs(screen.height - view.height) <= 1
  );
}

// ---- Inches and pixel density --------------------------------------------------------------

const MM_PER_INCH = 25.4;
/** Bank card, ISO/IEC 7810 ID-1. */
export const CARD_MM = { long: 85.6, short: 53.98 } as const;

export interface PhysicalSize {
  ppi: number;
  widthMm: number;
  heightMm: number;
  /** Distance between two pixel centres, mm. */
  pitchMm: number;
  /** From this distance one pixel covers one arcminute, the limit of 20/20 vision, cm. */
  sharpCm: number;
}

/** Diagonals worth computing, inches: from a smart watch to a stadium screen. */
export const DIAGONAL_INCHES = { min: 1, max: 300 } as const;

export const isScreenDiagonal = (inches: number): boolean =>
  inches >= DIAGONAL_INCHES.min && inches <= DIAGONAL_INCHES.max;

export interface DevicePanel {
  /** Pixels of the panel, in the orientation of the device table. */
  width: number;
  height: number;
  /** Diagonal that goes with the pixels and the published density: 6.06, not the 6.1 on the box. */
  inches: number;
}

/** The panel behind a device. The diagonal on the box is rounded, so it follows from the PPI. */
export function devicePanel(device: AppleScreen | MacPanel): DevicePanel {
  const scale = "scale" in device ? device.scale : 1;
  const own = [device.w * scale, device.h * scale] as const;
  const [width, height] = "panel" in device ? (device.panel ?? own) : own;
  return { width, height, inches: Math.hypot(width, height) / device.ppi };
}

/**
 * The panel a diagonal belongs to among the devices the screen can be, or null. The size on
 * the box counts, and so does anything within a tenth of an inch, which is as close as a ruler
 * or a bank card gets.
 */
export function panelWithDiagonal(
  devices: ReadonlyArray<AppleScreen | MacPanel>,
  inches: number,
): DevicePanel | null {
  const device = devices.find(
    (d) => d.inches === inches || Math.abs(devicePanel(d).inches - inches) < 0.1,
  );
  return device ? devicePanel(device) : null;
}

/** Density and dimensions of a screen of `width` × `height` pixels with a diagonal in inches. */
export function physicalSize(
  width: number,
  height: number,
  diagonalInches: number,
): PhysicalSize | null {
  if (!(width > 0) || !(height > 0) || !(diagonalInches > 0)) return null;
  const ppi = Math.hypot(width, height) / diagonalInches;
  const pitchMm = MM_PER_INCH / ppi;
  return {
    ppi,
    widthMm: width * pitchMm,
    heightMm: height * pitchMm,
    pitchMm,
    sharpCm: pitchMm / Math.tan(Math.PI / 180 / 60) / 10,
  };
}

/**
 * Diagonal in inches from a bank card drawn on the screen at its real size: `cardPixels` is
 * the length of that edge in real pixels, `edgeMm` its true length.
 */
export function diagonalFromCard(
  width: number,
  height: number,
  cardPixels: number,
  edgeMm: number = CARD_MM.long,
): number {
  if (!(width > 0) || !(height > 0) || !(cardPixels > 0) || !(edgeMm > 0)) return 0;
  const ppi = (cardPixels * MM_PER_INCH) / edgeMm;
  return Math.hypot(width, height) / ppi;
}

/** Nearest diagonal screens are sold with, or 0 when none is within 3 %. */
export function marketedDiagonal(inches: number): number {
  if (!(inches > 0)) return 0;
  let best = 0;
  for (const d of MARKETED_DIAGONALS) {
    if (best === 0 || Math.abs(d - inches) < Math.abs(best - inches)) best = d;
  }
  return Math.abs(best - inches) / best <= 0.03 ? best : 0;
}

// ---- Refresh rate --------------------------------------------------------------------------

const REFRESH_RATES = [
  24, 30, 48, 50, 60, 72, 75, 85, 90, 100, 120, 144, 160, 165, 170, 175, 180, 200, 240, 280, 300,
  360, 480, 500, 540,
];

/**
 * Refresh rate in Hz from the intervals between animation frames (ms). Dropped frames show up
 * as long intervals and are left out; the mean of the rest survives timestamps rounded to a
 * millisecond, which a median would not. 0 when there are too few frames to tell.
 */
export function refreshRate(intervals: readonly number[]): number {
  const valid = intervals.filter((d) => d > 0.5 && d < 200).sort((a, b) => a - b);
  if (valid.length < 20) return 0;
  const median = valid[Math.floor(valid.length / 2)] as number;
  const kept = valid.filter((d) => d < median * 1.6);
  const mean = kept.reduce((sum, d) => sum + d, 0) / kept.length;
  const hz = 1000 / mean;
  let best = 0;
  for (const r of REFRESH_RATES) {
    if (best === 0 || Math.abs(r - hz) < Math.abs(best - hz)) best = r;
  }
  return Math.abs(best - hz) / best <= 0.04 ? best : Math.round(hz);
}

// ---- Breakpoints ---------------------------------------------------------------------------

/** Default minimum widths of the two common CSS frameworks, px (Tailwind CSS 4, Bootstrap 5.3). */
export const BREAKPOINTS = {
  tailwind: [
    ["sm", 640],
    ["md", 768],
    ["lg", 1024],
    ["xl", 1280],
    ["2xl", 1536],
  ],
  bootstrap: [
    ["sm", 576],
    ["md", 768],
    ["lg", 992],
    ["xl", 1200],
    ["xxl", 1400],
  ],
} as const;

/** Name of the active breakpoint at a viewport width, "" below the smallest. */
export function breakpointAt(framework: keyof typeof BREAKPOINTS, viewportWidth: number): string {
  let name = "";
  for (const [id, min] of BREAKPOINTS[framework]) if (viewportWidth >= min) name = id;
  return name;
}

// ---- Native resolution ---------------------------------------------------------------------

export interface NativeCheck {
  state: "native" | "below" | "above" | "shape";
  /** Pixels in use as a percentage of the panel's. */
  percent: number;
}

/**
 * Compares the resolution in use with the one in the monitor's specification. "shape" means
 * the proportions differ as well, so the picture is stretched or has black bars.
 */
export function nativeCheck(
  current: { width: number; height: number },
  spec: { width: number; height: number },
): NativeCheck | null {
  const cl = Math.max(current.width, current.height);
  const cs = Math.min(current.width, current.height);
  const sl = Math.max(spec.width, spec.height);
  const ss = Math.min(spec.width, spec.height);
  if (!(cs > 0) || !(ss > 0)) return null;
  const percent = Math.round(((cl * cs) / (sl * ss)) * 100);
  // Fractional scales round the reading by a pixel or two.
  if (Math.abs(cl - sl) <= 4 && Math.abs(cs - ss) <= 4) return { state: "native", percent: 100 };
  if (Math.abs(cl / cs - sl / ss) / (sl / ss) > 0.02) return { state: "shape", percent };
  return { state: cl < sl ? "below" : "above", percent };
}
