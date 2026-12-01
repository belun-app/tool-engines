/**
 * Describes a camera stream from its settings: resolution name, aspect ratio, megapixels,
 * and the frame rate measured from frame timestamps.
 */

export interface VideoStreamInput {
  width: number;
  height: number;
  /** Frame rate reported by the camera driver, if any */
  reportedFrameRate?: number;
}

export interface WebcamInfoResult {
  /** e.g. "1280 × 720" */
  resolution: string;
  /** e.g. "HD 720p" */
  resolutionLabel: string;
  /** e.g. "16:9" */
  aspectRatio: string;
  megapixels: number;
  /** Reported frame rate, rounded to one decimal; 0 when unknown */
  frameRate: number;
}

const EMPTY: WebcamInfoResult = {
  resolution: "",
  resolutionLabel: "",
  aspectRatio: "",
  megapixels: 0,
  frameRate: 0,
};

const COMMON_RATIOS: Array<{ label: string; value: number }> = [
  { label: "16:9", value: 16 / 9 },
  { label: "4:3", value: 4 / 3 },
  { label: "16:10", value: 16 / 10 },
  { label: "21:9", value: 21 / 9 },
  { label: "1:1", value: 1 },
  { label: "9:16", value: 9 / 16 },
  { label: "3:4", value: 3 / 4 },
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

function aspectRatioLabel(width: number, height: number): string {
  const ratio = width / height;
  for (const common of COMMON_RATIOS) {
    if (Math.abs(ratio - common.value) / common.value < 0.015) return common.label;
  }
  const divisor = gcd(Math.round(width), Math.round(height));
  const w = Math.round(width) / divisor;
  const h = Math.round(height) / divisor;
  if (w <= 40 && h <= 40) return `${w}:${h}`;
  return `${(ratio >= 1 ? ratio : 1 / ratio).toFixed(2)}:1`;
}

/** Common names by the number of lines; 1600 × 1200 is not "Full HD", so others stay plain. */
const LINE_NAMES: Record<number, string> = {
  480: "SD 480p",
  720: "HD 720p",
  1080: "Full HD 1080p",
  1440: "QHD 1440p",
  2160: "4K UHD",
};

function resolutionLabel(width: number, height: number): string {
  const lines = Math.round(Math.min(width, height));
  return LINE_NAMES[lines] ?? `${lines}p`;
}

/** One decimal, or two below 0.1 MP so a 160 × 120 stream is not reported as 0. */
function megapixels(width: number, height: number): number {
  const mp = (width * height) / 1_000_000;
  return mp < 0.1 ? Math.round(mp * 100) / 100 : Math.round(mp * 10) / 10;
}

/** Analyze the properties of an active camera stream (from MediaTrackSettings). */
export function analyzeVideoStream(input: VideoStreamInput): WebcamInfoResult {
  if (!input || input.width <= 0 || input.height <= 0) return { ...EMPTY };

  const { width, height } = input;
  const reported = input.reportedFrameRate;

  return {
    resolution: `${Math.round(width)} × ${Math.round(height)}`,
    resolutionLabel: resolutionLabel(width, height),
    aspectRatio: aspectRatioLabel(width, height),
    megapixels: megapixels(width, height),
    frameRate: reported && reported > 0 ? Math.round(reported * 10) / 10 : 0,
  };
}

/**
 * Measure the actual frame rate from a series of frame timestamps in milliseconds
 * (e.g. collected via requestVideoFrameCallback). Returns 0 for fewer than 2 frames.
 */
export function measureFrameRate(timestamps: ArrayLike<number>): number {
  if (!timestamps || timestamps.length < 2) return 0;

  const first = timestamps[0];
  const last = timestamps[timestamps.length - 1];
  const elapsedMs = last - first;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;

  const fps = ((timestamps.length - 1) * 1000) / elapsedMs;
  return Math.round(fps * 10) / 10;
}

// ---------------------------------------------------------------------------
// Frame rate

/** A frame-rate band, best first. `min` is inclusive. */
export interface FpsBand {
  id: "full" | "slightlyLow" | "low" | "choppy";
  min: number;
}

/** Every rate above zero falls into exactly one band; 24 fps is cinema rate, 25 is PAL. */
export const FPS_BANDS: readonly FpsBand[] = [
  { id: "full", min: 24 },
  { id: "slightlyLow", min: 20 },
  { id: "low", min: 15 },
  { id: "choppy", min: 0 },
];

/** Band of a measured frame rate; null when no frames were measured. */
export function classifyFps(fps: number): FpsBand["id"] | null {
  if (!Number.isFinite(fps) || fps <= 0) return null;
  return FPS_BANDS.find((band) => fps >= band.min)?.id ?? "choppy";
}

// ---------------------------------------------------------------------------
// Picture: light, black / covered / frozen frames, focus

export interface FrameStats {
  /** Mean luma, 0–100 % */
  brightness: number;
  /** Standard deviation of luma on the same scale: near 0 means one flat colour */
  spread: number;
  /** Share of pixels that are blown out, 0–1 */
  blown: number;
  /** Mean luma of the middle of the frame (half the width, half the height), 0–100 % */
  center: number;
  /** Mean luma of everything around the middle, 0–100 % */
  border: number;
  /** Brightest pixel, 0–100 % */
  peak: number;
}

/** Luma of one RGBA pixel, 0–255 (Rec. 601 weights, as in JPEG and webcam YUV). */
function luma(rgba: ArrayLike<number>, offset: number): number {
  return 0.299 * rgba[offset] + 0.587 * rgba[offset + 1] + 0.114 * rgba[offset + 2];
}

/** Statistics of one RGBA frame (a small thumbnail is enough); null when there is no frame. */
export function analyzeFrame(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
): FrameStats | null {
  const count = width * height;
  if (!(width > 0) || !(height > 0) || rgba.length < count * 4) return null;

  let sum = 0;
  let squares = 0;
  let blown = 0;
  let peak = 0;
  let centerSum = 0;
  let centerCount = 0;
  for (let y = 0; y < height; y++) {
    const rowInside = y >= height / 4 && y < (height * 3) / 4;
    for (let x = 0; x < width; x++) {
      const v = luma(rgba, (y * width + x) * 4);
      sum += v;
      squares += v * v;
      if (v >= 250) blown++;
      if (v > peak) peak = v;
      if (rowInside && x >= width / 4 && x < (width * 3) / 4) {
        centerSum += v;
        centerCount++;
      }
    }
  }
  const mean = sum / count;
  const borderCount = count - centerCount;
  const percent = (v: number) => (v / 255) * 100;
  return {
    brightness: percent(mean),
    spread: percent(Math.sqrt(Math.max(0, squares / count - mean * mean))),
    blown: blown / count,
    center: percent(centerCount ? centerSum / centerCount : mean),
    border: percent(borderCount ? (sum - centerSum) / borderCount : mean),
    peak: percent(peak),
  };
}

/** A brightness band, darkest first. `min` is inclusive, in percent. */
export interface LightBand {
  id: "none" | "dark" | "dim" | "good" | "bright";
  min: number;
}

export const LIGHT_BANDS: readonly LightBand[] = [
  { id: "none", min: 0 },
  { id: "dark", min: 4 },
  { id: "dim", min: 22 },
  { id: "good", min: 32 },
  { id: "bright", min: 78 },
];

export function classifyLight(brightness: number): LightBand["id"] {
  let id: LightBand["id"] = "none";
  for (const band of LIGHT_BANDS) if (brightness >= band.min) id = band.id;
  return id;
}

/**
 * Mean absolute difference of two RGBA frames of the same size, 0–255. A live sensor always
 * has noise, so exactly 0 several times in a row means a still picture.
 */
export function frameDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const length = Math.min(a.length, b.length);
  if (length < 4) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i + 3 < length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    count += 3;
  }
  return sum / count;
}

/**
 * Sharpness of an RGBA crop: variance of the 4-neighbour Laplacian of luma. It depends on the
 * scene, so it only means something next to other readings of the same scene (a focus meter).
 */
export function measureSharpness(rgba: ArrayLike<number>, width: number, height: number): number {
  if (width < 3 || height < 3 || rgba.length < width * height * 4) return 0;
  let sum = 0;
  let squares = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      const v =
        4 * luma(rgba, i) -
        luma(rgba, i - 4) -
        luma(rgba, i + 4) -
        luma(rgba, i - width * 4) -
        luma(rgba, i + width * 4);
      sum += v;
      squares += v * v;
      count++;
    }
  }
  const mean = sum / count;
  return Math.max(0, squares / count - mean * mean);
}

// ---------------------------------------------------------------------------
// Verdict

export type WebcamIssue =
  | "noFrames"
  | "black"
  | "flat"
  | "frozen"
  | "slowDark"
  | "slowMode"
  | "slow"
  | "dark"
  | "bright"
  | "backlit"
  | "lowRes";

export interface WebcamCheckInput {
  /** Recent frame statistics, newest last */
  frames: FrameStats[];
  /** Differences between consecutive frames, newest last */
  changes: number[];
  /** Frame rate measured in the browser; 0 when no frames came */
  fps: number;
  /** Frame rate the driver reports; 0 when unknown */
  reportedFps: number;
  width: number;
  height: number;
}

export interface WebcamCheck {
  /** "fail": there is no usable picture; "warn": it works, but something can be improved */
  state: "ok" | "warn" | "fail";
  issues: WebcamIssue[];
}

/** Limits behind the verdict, all printed on the page. Light values are percent of white. */
export const CHECK_LIMITS = {
  /** A frame with no pixel above this is black, not just dark. */
  blackPeak: 16,
  /** Standard deviation below this is a single colour. */
  flatSpread: 1.5,
  /** This many identical frames in a row is a still picture. */
  frozenFrames: 6,
  /** Share of blown-out pixels. */
  blownShare: 0.25,
  /** Background brighter than the middle of the frame by this much … */
  backlitGap: 20,
  /** … while the middle itself is darker than this. */
  backlitCenter: 40,
  /** Measured rate below this share of the reported one is a drop. */
  fpsDrop: 0.8,
  /** Fewer lines than this is a low resolution. */
  minLines: 480,
} as const;

const lightFrom = (id: LightBand["id"]): number =>
  LIGHT_BANDS.find((band) => band.id === id)?.min ?? 0;

function average(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** What a few seconds of video say about the camera, most serious finding first. */
export function checkWebcam(input: WebcamCheckInput): WebcamCheck {
  const { frames, changes, fps, reportedFps, width, height } = input;
  if (frames.length === 0 || fps <= 0) return { state: "fail", issues: ["noFrames"] };

  const mean = (pick: (f: FrameStats) => number) => average(frames.map(pick));
  const brightness = mean((f) => f.brightness);

  if (brightness < lightFrom("dark") && mean((f) => f.peak) < CHECK_LIMITS.blackPeak)
    return { state: "fail", issues: ["black"] };
  if (mean((f) => f.spread) < CHECK_LIMITS.flatSpread) return { state: "fail", issues: ["flat"] };
  const latest = changes.slice(-CHECK_LIMITS.frozenFrames);
  if (latest.length === CHECK_LIMITS.frozenFrames && latest.every((c) => c === 0))
    return { state: "fail", issues: ["frozen"] };

  const issues: WebcamIssue[] = [];
  const band = classifyFps(fps);
  if (band === "low" || band === "choppy") {
    // The driver itself promises this little: the mode is slow, not the room or the computer.
    if (reportedFps > 0 && fps >= reportedFps * CHECK_LIMITS.fpsDrop) issues.push("slowMode");
    else issues.push(brightness < lightFrom("good") ? "slowDark" : "slow");
  }
  const center = mean((f) => f.center);
  const backlit =
    mean((f) => f.border) - center >= CHECK_LIMITS.backlitGap &&
    center < CHECK_LIMITS.backlitCenter;
  if (backlit) issues.push("backlit");
  else if (brightness < lightFrom("dim")) {
    // "Slow because it is dark" already says so.
    if (!issues.includes("slowDark")) issues.push("dark");
  } else if (brightness >= lightFrom("bright") || mean((f) => f.blown) > CHECK_LIMITS.blownShare)
    issues.push("bright");
  const lines = Math.min(width, height);
  if (lines > 0 && lines < CHECK_LIMITS.minLines) issues.push("lowRes");

  return { state: issues.length ? "warn" : "ok", issues };
}

// ---------------------------------------------------------------------------
// Resolutions

/** Standard capture sizes, smallest first: the scan tries each one. */
export const SCAN_SIZES: readonly { width: number; height: number }[] = [
  { width: 320, height: 240 },
  { width: 640, height: 360 },
  { width: 640, height: 480 },
  { width: 800, height: 600 },
  { width: 960, height: 540 },
  { width: 1280, height: 720 },
  { width: 1280, height: 960 },
  { width: 1600, height: 1200 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
];

/**
 * Payload of one USB 2.0 high-bandwidth isochronous endpoint: 3 packets of 1024 bytes in each
 * of the 8000 microframes of a second (USB 2.0 specification, 5.6.3 and 5.9).
 */
export const USB2_ISO_BITS = 3 * 1024 * 8000 * 8;

/** Bits per second of uncompressed YUY2 video (16 bits per pixel). */
export function rawVideoBits(width: number, height: number, fps: number): number {
  return width * height * 16 * fps;
}

/** Frames per second of uncompressed YUY2 that fit into USB 2.0, rounded down to 0.1. */
export function usb2MaxFps(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 0;
  return Math.floor((USB2_ISO_BITS / rawVideoBits(width, height, 1)) * 10) / 10;
}

// ---------------------------------------------------------------------------
// Noise

/** Side of the blocks the noise meter compares. */
const NOISE_BLOCK = 16;

/**
 * Temporal noise of a still part of the picture, percent of white: the standard deviation of
 * the luma difference of two frames inside a block, divided by the root of 2 (both frames are
 * noisy). The calmest fifth of the blocks decides, so a moving head does not count as noise,
 * and neither does a change of exposure (the mean of a block). Null when nothing can be measured.
 */
export function measureNoise(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  width: number,
  height: number,
): number | null {
  if (a.length < width * height * 4 || b.length < width * height * 4) return null;
  const blocks: number[] = [];
  for (let top = 0; top + NOISE_BLOCK <= height; top += NOISE_BLOCK) {
    for (let left = 0; left + NOISE_BLOCK <= width; left += NOISE_BLOCK) {
      let sum = 0;
      let squares = 0;
      let level = 0;
      for (let y = top; y < top + NOISE_BLOCK; y++) {
        for (let x = left; x < left + NOISE_BLOCK; x++) {
          const i = (y * width + x) * 4;
          const v = luma(a, i);
          const d = v - luma(b, i);
          sum += d;
          squares += d * d;
          level += v;
        }
      }
      const n = NOISE_BLOCK * NOISE_BLOCK;
      // Clipped blocks have no noise left to see.
      if (level / n < 5 || level / n > 250) continue;
      const mean = sum / n;
      blocks.push(Math.sqrt(Math.max(0, squares / n - mean * mean) / 2));
    }
  }
  if (blocks.length === 0) return null;
  blocks.sort((x, y) => x - y);
  return (blocks[Math.floor((blocks.length - 1) / 5)] / 255) * 100;
}

/** A noise band, cleanest first. `min` is inclusive, percent of white. */
export interface NoiseBand {
  id: "low" | "visible" | "strong";
  min: number;
}

export const NOISE_BANDS: readonly NoiseBand[] = [
  { id: "low", min: 0 },
  { id: "visible", min: 1 },
  { id: "strong", min: 2.5 },
];

export function classifyNoise(noise: number): NoiseBand["id"] {
  let id: NoiseBand["id"] = "low";
  for (const band of NOISE_BANDS) if (noise >= band.min) id = band.id;
  return id;
}

// ---------------------------------------------------------------------------
// Resolution scan

export interface ScanResult {
  width: number;
  height: number;
  ok: boolean;
  /** Frames per second counted in the browser; 0 when not measured */
  measured: number;
  /** Frames per second the driver reports for the mode; 0 when unknown */
  reported: number;
}

/**
 * The largest size that came in at the "full" frame rate, or null: the one to pick in a call
 * app. A bigger size with fewer frames is for still pictures.
 */
export function largestSmoothSize(results: readonly ScanResult[]): ScanResult | null {
  let best: ScanResult | null = null;
  for (const r of results) {
    if (!r.ok || classifyFps(r.measured) !== "full") continue;
    if (!best || r.width * r.height > best.width * best.height) best = r;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Call preview

/** What a call app may leave of the picture: lines (short side) and bit rate. */
export interface CallProfile {
  id: "240" | "360" | "720" | "1080";
  lines: number;
  kbps: number;
}

/**
 * Bit rates from the vendors' help (checked November 2026): Teams' minimum for video is
 * 150 kbit/s at up to 240p; Zoom lists 600 kbit/s, 1.2 and 3.8 Mbit/s (up) for one-to-one
 * video, 720p and 1080p; 360p is Google Meet's standard definition.
 */
export const CALL_PROFILES: readonly CallProfile[] = [
  { id: "240", lines: 240, kbps: 150 },
  { id: "360", lines: 360, kbps: 600 },
  { id: "720", lines: 720, kbps: 1200 },
  { id: "1080", lines: 1080, kbps: 3800 },
];

/** WebRTC `scaleResolutionDownBy` for a profile; a camera below it is never scaled up. */
export function callScale(width: number, height: number, lines: number): number {
  const short = Math.min(width, height);
  if (!(short > 0) || !(lines > 0)) return 1;
  return Math.max(1, short / lines);
}

/**
 * The answer SDP with Chromium's start and minimum bit rate for every video codec. Without it a
 * local connection begins at 300 kbit/s and takes its time to reach the profile. Other browsers
 * ignore the parameters.
 */
export function withCallBitrate(sdp: string, kbps: number): string {
  const extra = `x-google-start-bitrate=${kbps};x-google-min-bitrate=${kbps}`;
  const lines = sdp.split("\r\n");
  const hasFormat = new Set(lines.map((l) => /^a=fmtp:(\d+) /.exec(l)?.[1]).filter(Boolean));
  const codecs = new Set<string>();
  for (const line of lines) {
    const m = /^a=rtpmap:(\d+) (?:VP8|VP9|H264|H265|AV1)\/90000/i.exec(line);
    if (m) codecs.add(m[1]);
  }
  return lines
    .flatMap((line) => {
      const format = /^a=fmtp:(\d+) /.exec(line)?.[1];
      if (format && codecs.has(format)) return [`${line};${extra}`];
      const codec = /^a=rtpmap:(\d+) /.exec(line)?.[1];
      if (codec && codecs.has(codec) && !hasFormat.has(codec))
        return [line, `a=fmtp:${codec} ${extra}`];
      return [line];
    })
    .join("\r\n");
}

/** How many times a call squeezes uncompressed YUY2 video of this size and rate. */
export function callCompression(width: number, height: number, fps: number, kbps: number): number {
  if (!(kbps > 0)) return 0;
  return Math.round(rawVideoBits(width, height, fps) / (kbps * 1000));
}

// ---------------------------------------------------------------------------
// Camera controls (Image Capture constraints of a live track)

const RANGE_IDS = [
  "brightness",
  "contrast",
  "saturation",
  "sharpness",
  "exposureCompensation",
  "exposureTime",
  "colorTemperature",
  "focusDistance",
  "zoom",
] as const;
const MODE_IDS = ["exposureMode", "whiteBalanceMode", "focusMode"] as const;

export type CameraRangeId = (typeof RANGE_IDS)[number];
export type CameraModeId = (typeof MODE_IDS)[number];

/** A value that only holds while its automatic mode is off. */
const MODE_OF: Partial<Record<CameraRangeId, CameraModeId>> = {
  exposureTime: "exposureMode",
  colorTemperature: "whiteBalanceMode",
  focusDistance: "focusMode",
};

export type CameraControl =
  | { kind: "auto"; id: CameraModeId; on: boolean }
  | { kind: "torch"; id: "torch"; on: boolean }
  | {
      kind: "range";
      id: CameraRangeId;
      min: number;
      max: number;
      step: number;
      value: number;
      /** The automatic mode that has to be off for this value */
      mode: CameraModeId | null;
    };

type Bag = Record<string, unknown>;

function rangeOf(value: unknown): { min: number; max: number; step: number } | null {
  if (!value || typeof value !== "object") return null;
  const { min, max, step } = value as Bag;
  if (typeof min !== "number" || typeof max !== "number" || !(max > min)) return null;
  return { min, max, step: typeof step === "number" && step > 0 ? step : (max - min) / 100 };
}

/**
 * What can be adjusted on this camera, from MediaStreamTrack.getCapabilities() and
 * getSettings(). A mode is a switch only when the camera offers both automatic and manual; a
 * value bound to a mode is offered only when manual exists.
 */
export function cameraControls(capabilities: Bag, settings: Bag): CameraControl[] {
  const modes = (id: CameraModeId): string[] => {
    const value = capabilities[id];
    return Array.isArray(value) ? value.map(String) : [];
  };
  const controls: CameraControl[] = [];
  for (const id of MODE_IDS) {
    if (modes(id).includes("continuous") && modes(id).includes("manual"))
      controls.push({ kind: "auto", id, on: settings[id] !== "manual" });
  }
  for (const id of RANGE_IDS) {
    const range = rangeOf(capabilities[id]);
    if (!range) continue;
    const mode = MODE_OF[id] ?? null;
    if (mode && !modes(mode).includes("manual")) continue;
    const current = settings[id];
    const value =
      typeof current === "number"
        ? Math.min(range.max, Math.max(range.min, current))
        : (range.min + range.max) / 2;
    controls.push({ kind: "range", id, ...range, value, mode });
  }
  const torch = capabilities.torch;
  if (torch === true || (Array.isArray(torch) && torch.includes(true)))
    controls.push({ kind: "torch", id: "torch", on: settings.torch === true });
  return controls;
}

/** The constraint set that applies one control; a bound value switches its automatic mode off. */
export function controlConstraint(control: CameraControl, value: number | boolean): Bag {
  if (control.kind === "auto") return { [control.id]: value ? "continuous" : "manual" };
  if (control.kind === "torch") return { torch: Boolean(value) };
  return control.mode
    ? { [control.mode]: "manual", [control.id]: Number(value) }
    : { [control.id]: Number(value) };
}

/** The constraint set that puts every control back to these (earlier) settings. */
export function restoreConstraint(controls: readonly CameraControl[], settings: Bag): Bag {
  const set: Bag = {};
  for (const control of controls) {
    const value = settings[control.id];
    if (value === undefined) continue;
    // A value under a mode that was automatic would switch that mode off again.
    if (control.kind === "range" && control.mode && settings[control.mode] !== "manual") continue;
    // Some drivers report a value outside their own range and then refuse it.
    set[control.id] =
      control.kind === "range" && typeof value === "number"
        ? Math.min(control.max, Math.max(control.min, value))
        : value;
  }
  return set;
}

// ---------------------------------------------------------------------------
// Errors and the browser the visitor is in

export type CameraErrorCode =
  | "blocked"
  | "dismissed"
  | "blockedSystem"
  | "notFound"
  | "busy"
  | "failed";

/**
 * Meaning of a getUserMedia rejection. Chromium puts the layer into the message:
 * "Permission denied by system" (the OS refused the browser), "Permission dismissed" (the
 * prompt was closed), "Permission denied" (the site is blocked).
 */
export function classifyCameraError(name: string, message = ""): CameraErrorCode {
  if (name === "NotAllowedError") {
    if (/by system/i.test(message)) return "blockedSystem";
    if (/dismissed/i.test(message)) return "dismissed";
    return "blocked";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "notFound";
  if (name === "NotReadableError") return "busy";
  return "failed";
}

/**
 * A rejection that names no cause (AbortError, NotSupportedError) may hide a missing device. The
 * device list settles it: no input listed means nothing is connected. `inputs` is null when the
 * browser cannot list devices.
 */
export function refineMediaError(code: CameraErrorCode, inputs: number | null): CameraErrorCode {
  return code === "failed" && inputs === 0 ? "notFound" : code;
}

export type BrowserFamily = "ios" | "android" | "yandex" | "firefox" | "chromium" | "safari";

/** Which set of permission steps applies; iPadOS calls itself a Mac but has a touch screen. */
export function browserFamily(userAgent: string, maxTouchPoints = 0): BrowserFamily {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return "ios";
  if (/Android/.test(userAgent)) return "android";
  if (/YaBrowser\//.test(userAgent)) return "yandex";
  if (/Firefox\//.test(userAgent)) return "firefox";
  if (/Chrome\/|Chromium\//.test(userAgent)) return "chromium";
  return "safari";
}
