/**
 * Reference data of the screen-resolution tool: named resolutions, panel sizes a rounded
 * reading may belong to, and Apple screens by their size in points.
 */

export interface NamedResolution {
  w: number;
  h: number;
  /** Marketing name, the same in English and Russian ("Full HD (1080p)"). */
  name: string;
}

/** Common panel resolutions, landscape, sorted by width then height. */
export const RESOLUTIONS: readonly NamedResolution[] = [
  { w: 800, h: 600, name: "SVGA" },
  { w: 1024, h: 768, name: "XGA" },
  { w: 1280, h: 720, name: "HD (720p)" },
  { w: 1280, h: 800, name: "WXGA" },
  { w: 1280, h: 1024, name: "SXGA" },
  { w: 1366, h: 768, name: "HD (WXGA)" },
  { w: 1440, h: 900, name: "WXGA+" },
  { w: 1600, h: 900, name: "HD+ (900p)" },
  { w: 1600, h: 1200, name: "UXGA" },
  { w: 1680, h: 1050, name: "WSXGA+" },
  { w: 1920, h: 1080, name: "Full HD (1080p)" },
  { w: 1920, h: 1200, name: "WUXGA" },
  { w: 2560, h: 1080, name: "Ultrawide Full HD (21:9)" },
  { w: 2560, h: 1440, name: "QHD / 2K (1440p)" },
  { w: 2560, h: 1600, name: "WQXGA" },
  { w: 3440, h: 1440, name: "Ultrawide QHD (21:9)" },
  { w: 3840, h: 1080, name: "Dual Full HD (32:9)" },
  { w: 3840, h: 1600, name: "Ultrawide QHD+ (21:9)" },
  { w: 3840, h: 2160, name: "4K UHD (2160p)" },
  { w: 3840, h: 2400, name: "WQUXGA (4K, 16:10)" },
  { w: 4096, h: 2160, name: "DCI 4K" },
  { w: 5120, h: 1440, name: "Dual QHD (32:9)" },
  { w: 5120, h: 2160, name: "5K2K (21:9)" },
  { w: 5120, h: 2880, name: "5K" },
  { w: 6016, h: 3384, name: "6K" },
  { w: 7680, h: 2160, name: "Dual 4K (32:9)" },
  { w: 7680, h: 4320, name: "8K UHD" },
];

/**
 * Panel sizes without a marketing name, "long × short". A fractional pixel ratio (1.75 on a
 * laptop, 2.625 on an Android phone) makes the browser round the size it reports, so the
 * product is a few pixels off; the nearest of these within that rounding is the real panel.
 */
export const PANELS: ReadonlyArray<readonly [number, number]> = [
  // Laptops and tablets
  [1920, 1280],
  [2160, 1440],
  [2240, 1400],
  [2256, 1504],
  [2400, 1600],
  [2496, 1664],
  [2520, 1680],
  [2560, 1664],
  [2736, 1824],
  [2880, 1620],
  [2880, 1800],
  [2880, 1864],
  [2880, 1920],
  [3000, 2000],
  [3024, 1964],
  [3072, 1920],
  [3200, 1800],
  [3200, 2000],
  [3456, 2160],
  [3456, 2234],
  [4480, 2520],
  // Android phones
  [1280, 720],
  [1520, 720],
  [1560, 720],
  [1600, 720],
  [2160, 1080],
  [2220, 1080],
  [2280, 1080],
  [2340, 1080],
  [2400, 1080],
  [2408, 1080],
  [2412, 1080],
  [2424, 1080],
  [2520, 1080],
  [2670, 1200],
  [2712, 1220],
  [2800, 1260],
  [2856, 1280],
  [2992, 1344],
  [2960, 1440],
  [3040, 1440],
  [3088, 1440],
  [3120, 1440],
  [3200, 1440],
];

export interface AppleScreen {
  kind: "iphone" | "ipad";
  /** Size in points, portrait: what the browser reports. */
  w: number;
  h: number;
  scale: number;
  models: string;
  inches: number;
  ppi: number;
  /** Panel pixels when they differ from points × scale. */
  panel?: readonly [number, number];
  /** Stops before iOS 17, so its private tabs report the true size. */
  noPrivateSize?: boolean;
}

const iphone = (
  w: number,
  h: number,
  scale: number,
  models: string,
  inches: number,
  ppi: number,
  panel?: readonly [number, number],
): AppleScreen => ({ kind: "iphone", w, h, scale, models, inches, ppi, panel });

const ipad = (w: number, h: number, models: string, inches: number, ppi = 264): AppleScreen => ({
  kind: "ipad",
  w,
  h,
  scale: 2,
  models,
  inches,
  ppi,
});

/**
 * Apple screens by size in points. Sources: ios-resolution.com (updated 18 September 2026),
 * checked against useyourloaf.com for the 2024-2025 models and the apple.com tech specs of
 * iPhone 17, 18 Pro and Duo.
 */
export const APPLE_SCREENS: readonly AppleScreen[] = [
  iphone(375, 667, 2, "iPhone 8, SE (2nd, 3rd gen)", 4.7, 326),
  { ...iphone(414, 736, 3, "iPhone 8 Plus", 5.5, 401, [1080, 1920]), noPrivateSize: true },
  iphone(375, 812, 3, "iPhone X, XS, 11 Pro", 5.85, 458),
  iphone(375, 812, 3, "iPhone 12 mini, 13 mini", 5.42, 476, [1080, 2340]),
  iphone(414, 896, 2, "iPhone XR, 11", 6.1, 326),
  iphone(414, 896, 3, "iPhone XS Max, 11 Pro Max", 6.46, 458),
  iphone(390, 844, 3, "iPhone 12, 12 Pro, 13, 13 Pro, 14, 16e, 17e", 6.1, 460),
  iphone(428, 926, 3, "iPhone 12 Pro Max, 13 Pro Max, 14 Plus", 6.7, 458),
  iphone(393, 852, 3, "iPhone 14 Pro, 15, 15 Pro, 16", 6.1, 460),
  iphone(430, 932, 3, "iPhone 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus", 6.7, 460),
  iphone(402, 874, 3, "iPhone 16 Pro, 17, 17 Pro, 18 Pro", 6.3, 460),
  iphone(420, 912, 3, "iPhone Air", 6.5, 460),
  iphone(440, 956, 3, "iPhone 16 Pro Max, 17 Pro Max, 18 Pro Max", 6.9, 460),
  iphone(466, 678, 3, "iPhone Duo (outer screen)", 5.4, 460),
  iphone(626, 890, 3, "iPhone Duo (inner screen)", 7.6, 430),
  ipad(744, 1133, "iPad mini (6th, 7th gen)", 8.3, 326),
  ipad(768, 1024, "iPad mini (5th gen)", 7.9, 326),
  ipad(768, 1024, "iPad (6th gen)", 9.7),
  ipad(810, 1080, "iPad (7th, 8th, 9th gen)", 10.2),
  ipad(820, 1180, "iPad (10th, 11th gen), iPad Air 10.9 and 11 inch", 10.9),
  ipad(834, 1112, "iPad Air (3rd gen)", 10.5),
  ipad(834, 1194, "iPad Pro 11 inch (2018 to 2022)", 11),
  ipad(834, 1210, "iPad Pro 11 inch (M4 and later)", 11),
  ipad(1024, 1366, "iPad Pro 12.9 inch, iPad Air 13 inch", 12.9),
  ipad(1032, 1376, "iPad Pro 13 inch (M4 and later)", 13),
];

export interface MacPanel {
  w: number;
  h: number;
  models: string;
  inches: number;
  ppi: number;
}

/** Built-in Mac panels, from Apple's tech-specs pages. */
export const MAC_PANELS: readonly MacPanel[] = [
  { w: 2560, h: 1664, models: "MacBook Air 13 (M2 and later)", inches: 13.6, ppi: 224 },
  { w: 2880, h: 1864, models: "MacBook Air 15", inches: 15.3, ppi: 224 },
  { w: 3024, h: 1964, models: "MacBook Pro 14", inches: 14.2, ppi: 254 },
  { w: 3456, h: 2234, models: "MacBook Pro 16", inches: 16.2, ppi: 254 },
  { w: 4480, h: 2520, models: "iMac 24", inches: 23.5, ppi: 218 },
];

/** Diagonals screens are sold with, inches. */
export const MARKETED_DIAGONALS: readonly number[] = [
  4.7, 5.4, 5.5, 5.8, 6.1, 6.3, 6.5, 6.7, 6.9, 7.6, 8.3, 10.2, 10.9, 11, 11.6, 12.4, 13, 13.3, 13.6,
  14, 14.2, 15.3, 15.6, 16, 17.3, 18.5, 19.5, 21.5, 23, 23.8, 24.5, 27, 28, 29, 31.5, 34, 38, 40,
  43, 45, 49, 55, 57, 65, 75,
];
