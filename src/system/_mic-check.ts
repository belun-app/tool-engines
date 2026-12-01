/**
 * The 10-second microphone check: a quiet part, then a spoken part. Measures the noise floor,
 * the speech level, clipping, mains hum and the point where the sound is cut off (Bluetooth call
 * mode), and turns them into a verdict. Pure maths on sample windows; capture is in the mount.
 */

/** Below this a frame is never counted as speech, dBFS. */
const SPEECH_GATE_DB = -55;
/** Speech has to stand this far above the noise floor, dB. */
const SPEECH_OVER_NOISE_DB = 6;
/** A peak at or above this share of full scale counts as clipped. */
export const CLIP_PEAK = 0.985;

/** Limits behind the verdict; the page prints the same numbers. */
export const MIC_LIMITS = {
  /** Speech below this is too quiet, dBFS (the meter's "quiet" border). */
  tooQuiet: -45,
  /** Speech below this is quiet, dBFS (the meter's "good" border). */
  quiet: -33,
  /** Speech above this is loud, dBFS (the meter's "loud" border). */
  loud: -9,
  /** Speech has to be at least this far above the noise, dB. */
  snr: 20,
  /** Share of spoken frames with a clipped peak. */
  clippedShare: 0.01,
  /** Share of frames that has to contain speech. */
  speechShare: 0.05,
  /** A cut-off at or under this many Hz is telephone bandwidth. */
  narrowHz: 4300,
  /** A cut-off at or under this many Hz is Bluetooth call mode / wideband. */
  wideHz: 8300,
  /** Total mains hum worth a warning, dBFS. */
  humDb: -75,
} as const;

export interface Band<Id extends string> {
  id: Id;
  /** Inclusive lower bound; −Infinity for the first band */
  min: number;
}

export type NoiseBand = "silent" | "low" | "audible" | "loud";
/** Noise floor of the room and the mic, dBFS. */
export const NOISE_BANDS: readonly Band<NoiseBand>[] = [
  { id: "silent", min: Number.NEGATIVE_INFINITY },
  { id: "low", min: -60 },
  { id: "audible", min: -50 },
  { id: "loud", min: -40 },
];

export type SnrBand = "drowned" | "noisy" | "usable" | "clean";
/** Speech level minus noise floor, dB. */
export const SNR_BANDS: readonly Band<SnrBand>[] = [
  { id: "drowned", min: Number.NEGATIVE_INFINITY },
  { id: "noisy", min: 10 },
  { id: "usable", min: MIC_LIMITS.snr },
  { id: "clean", min: 30 },
];

function pickBand<Id extends string>(bands: readonly Band<Id>[], value: number): Id {
  let id = bands[0].id;
  for (const band of bands) if (value >= band.min) id = band.id;
  return id;
}

export const classifyNoise = (db: number): NoiseBand => pickBand(NOISE_BANDS, db);
export const classifySnr = (db: number): SnrBand => pickBand(SNR_BANDS, db);

/** One short window of the check. */
export interface MicFrame {
  /** RMS level, dBFS, clamped to [-100, 0] */
  db: number;
  /** Highest absolute sample, 0–1 */
  peak: number;
  clipped: boolean;
  /** Every sample is exactly zero: a muted input, not a quiet room */
  zero: boolean;
}

const toDb = (power: number): number =>
  power > 0 ? Math.max(-100, Math.min(0, 10 * Math.log10(power))) : -100;

/** Reduce one sample window to the numbers the check needs. Non-finite samples count as 0. */
export function micFrame(samples: ArrayLike<number>): MicFrame {
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) continue;
    sum += v * v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  return {
    db: samples.length > 0 ? toDb(sum / samples.length) : -100,
    peak: Math.min(1, peak),
    clipped: peak >= CLIP_PEAK,
    zero: peak === 0,
  };
}

/** Value below which `share` of the list lies (nearest rank). */
function percentile(values: number[], share: number): number {
  if (values.length === 0) return -100;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

function powerMeanDb(dbs: number[]): number {
  if (dbs.length === 0) return -100;
  return toDb(dbs.reduce((sum, db) => sum + 10 ** (db / 10), 0) / dbs.length);
}

/**
 * Mean square of one frequency in a window, as a fraction of full scale (Goertzel, Hann window).
 * A sine of amplitude A at exactly `freq` gives A²/2.
 */
export function tonePower(samples: ArrayLike<number>, freq: number, sampleRate: number): number {
  const n = samples.length;
  if (n < 2 || freq <= 0 || freq >= sampleRate / 2) return 0;
  const w = (2 * Math.PI * freq) / sampleRate;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  let windowSum = 0;
  for (let i = 0; i < n; i++) {
    const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    windowSum += hann;
    const x = Number.isFinite(samples[i]) ? samples[i] * hann : 0;
    const s0 = x + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const magnitude2 = Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
  const amplitude = (2 * Math.sqrt(magnitude2)) / windowSum;
  return (amplitude * amplitude) / 2;
}

export interface HumResult {
  /** Mains frequency */
  hz: 50 | 60;
  /** Level of the hum, all harmonics together, dBFS */
  db: number;
}

const HUM_HARMONICS = 4;
/** A harmonic has to stand this far above the frequencies next to it, dB. */
const HUM_OVER_NEIGHBOURS_DB = 12;

/**
 * Mains hum in a quiet recording: at least two of the first four harmonics of 50 or 60 Hz stand
 * out from their neighbours, and together reach MIC_LIMITS.humDb. Needs windows of about 0.5 s.
 */
export function findHum(windows: ArrayLike<number>[], sampleRate: number): HumResult | null {
  const usable = windows.filter((w) => w.length / sampleRate >= 0.5);
  if (usable.length === 0) return null;
  const mean = (freq: number) =>
    usable.reduce((sum, w) => sum + tonePower(w, freq, sampleRate), 0) / usable.length;

  let best: HumResult | null = null;
  for (const hz of [50, 60] as const) {
    let total = 0;
    let standing = 0;
    for (let k = 1; k <= HUM_HARMONICS; k++) {
      const f = hz * k;
      const tone = mean(f);
      const around = (mean(f - 6) + mean(f - 5) + mean(f + 5) + mean(f + 6)) / 4;
      if (tone > 0 && 10 * Math.log10(tone / Math.max(around, 1e-14)) >= HUM_OVER_NEIGHBOURS_DB) {
        standing++;
        total += tone;
      }
    }
    const db = toDb(total);
    if (standing >= 2 && db >= MIC_LIMITS.humDb && (!best || db > best.db)) best = { hz, db };
  }
  return best ? { hz: best.hz, db: Math.round(best.db * 10) / 10 } : null;
}

/** In-place radix-2 FFT; length must be a power of two. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = i; k < i + len / 2; k++) {
        const m = k + len / 2;
        const tr = re[m] * cr - im[m] * ci;
        const ti = re[m] * ci + im[m] * cr;
        re[m] = re[k] - tr;
        im[m] = im[k] - ti;
        re[k] += tr;
        im[k] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

const SEGMENT = 4096;
/** Width of one band of the spectrum, Hz. */
const BAND_HZ = 250;

/** Average level of each 250 Hz band, dB relative to the loudest one (Welch, Hann window). */
export function bandSpectrum(windows: ArrayLike<number>[], sampleRate: number): number[] {
  const bands = new Float64Array(Math.ceil(sampleRate / 2 / BAND_HZ));
  let any = false;
  for (const samples of windows) {
    for (let start = 0; start + SEGMENT <= samples.length; start += SEGMENT / 2) {
      const re = new Float64Array(SEGMENT);
      const im = new Float64Array(SEGMENT);
      for (let i = 0; i < SEGMENT; i++) {
        const v = samples[start + i];
        const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SEGMENT);
        re[i] = Number.isFinite(v) ? v * hann : 0;
      }
      fft(re, im);
      for (let bin = 1; bin < SEGMENT / 2; bin++) {
        const band = Math.floor((bin * sampleRate) / SEGMENT / BAND_HZ);
        if (band < bands.length) bands[band] += re[bin] * re[bin] + im[bin] * im[bin];
      }
      any = true;
    }
  }
  const top = Math.max(0, ...bands);
  if (!any || top <= 0) return [];
  return Array.from(bands, (p) => (p > 0 ? Math.max(-200, 10 * Math.log10(p / top)) : -200));
}

/** A band this far under the loudest one is treated as empty, dB. */
const EMPTY_BAND_DB = -70;
/** A whistle or a tone ends abruptly too; no call codec cuts lower than this, Hz. */
const MIN_CUTOFF_HZ = 3000;
/** A cut-off is a wall, not the natural fall of a voice: this drop over two bands, dB. */
const WALL_DB = 20;

/**
 * The frequency where the sound is cut off, or null when it reaches the top of the sampled range
 * or just fades out. Speech with "s" sounds is needed; a room's own noise counts as sound too.
 */
export function findCutoff(windows: ArrayLike<number>[], sampleRate: number): number | null {
  const bands = bandSpectrum(windows, sampleRate);
  let top = -1;
  for (let i = 0; i < bands.length; i++) if (bands[i] > EMPTY_BAND_DB) top = i;
  if (top < 0) return null;
  const edge = (top + 1) * BAND_HZ;
  // The last bands of a 44.1/48 kHz input belong to the converter's own filter.
  if (edge < MIN_CUTOFF_HZ || edge >= sampleRate / 2 - 1000) return null;
  const above = bands[top + 2] ?? -200;
  // The edge band itself may hold only a part of the slope: compare with the one under it.
  const below = Math.max(bands[top], bands[top - 1] ?? -200);
  return below - above >= WALL_DB ? edge : null;
}

export type Bandwidth = "narrow" | "wide" | "full";

/** What a cut-off (or a device sample rate, whose top is half of it) means for a voice. */
export function classifyBandwidth(topHz: number): Bandwidth {
  if (topHz <= MIC_LIMITS.narrowHz) return "narrow";
  if (topHz <= MIC_LIMITS.wideHz) return "wide";
  return "full";
}

export type ChannelState = "silent" | "identical" | "left" | "right" | "stereo";

/** A channel this far under the other one is dead, dB. */
const DEAD_CHANNEL_DB = 30;

/** Two channels of one moment: both alive, copies of each other, or one dead. */
export function compareChannels(left: ArrayLike<number>, right: ArrayLike<number>): ChannelState {
  const l = micFrame(left);
  const r = micFrame(right);
  if (Math.max(l.db, r.db) < SPEECH_GATE_DB) return "silent";
  if (l.db - r.db >= DEAD_CHANNEL_DB) return "left";
  if (r.db - l.db >= DEAD_CHANNEL_DB) return "right";
  let difference = 0;
  for (let i = 0; i < Math.min(left.length, right.length); i++)
    difference = Math.max(difference, Math.abs(left[i] - right[i]));
  return difference < 1e-4 ? "identical" : "stereo";
}

export type MicIssue =
  | "muted"
  | "noSpeech"
  | "clipping"
  | "tooQuiet"
  | "quiet"
  | "loud"
  | "noisy"
  | "hum"
  | "narrow"
  | "wide"
  | "leftOnly"
  | "rightOnly"
  | "gate"
  | "talked";

export interface MicCheckInput {
  /** Frames of the quiet part */
  quiet: MicFrame[];
  /** Frames of the spoken part */
  speech: MicFrame[];
  /** Longer sample windows of both parts, for hum and the cut-off */
  quietPcm?: ArrayLike<number>[];
  speechPcm?: ArrayLike<number>[];
  /** Sample rate of the windows */
  sampleRate: number;
  /** Sample rate the device itself reports, when the browser tells */
  deviceRate?: number;
  /** Channel state seen most often while speaking */
  channels?: ChannelState;
}

export interface MicCheckResult {
  status: "ok" | "warn" | "fail";
  issues: MicIssue[];
  /** Noise floor, dBFS; null when a gate or a mute leaves nothing to measure */
  noiseDb: number | null;
  /** Speech level, dBFS; null when nothing was said */
  speechDb: number | null;
  /** Highest peak, dBFS */
  peakDb: number;
  /** Speech minus noise, dB */
  snr: number | null;
  /** Spoken frames with a clipped peak, share 0–1 */
  clippedShare: number;
  hum: HumResult | null;
  /** Where the sound is cut off, Hz; null for none */
  cutoffHz: number | null;
}

const FAILS: ReadonlySet<MicIssue> = new Set(["muted", "noSpeech"]);
const NOTES: ReadonlySet<MicIssue> = new Set(["gate", "talked"]);

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Verdict of the whole check. Issues come most important first. */
export function checkMicrophone(input: MicCheckInput): MicCheckResult {
  const { quiet, speech, sampleRate } = input;
  const all = [...quiet, ...speech];
  const peak = all.reduce((max, f) => Math.max(max, f.peak), 0);
  const peakDb = round1(toDb(peak * peak));

  const base: MicCheckResult = {
    status: "fail",
    issues: [],
    noiseDb: null,
    speechDb: null,
    peakDb,
    snr: null,
    clippedShare: 0,
    hum: null,
    cutoffHz: null,
  };
  if (all.length === 0 || all.every((f) => f.zero)) return { ...base, issues: ["muted"] };

  const quietDbs = quiet.map((f) => f.db);
  // A gate or noise suppression that outputs exact zeros leaves no noise to measure.
  const gated = quiet.length > 0 && percentile(quietDbs, 0.3) <= -100;
  const noise = gated || quiet.length === 0 ? null : percentile(quietDbs, 0.3);
  const gate = Math.max(SPEECH_GATE_DB, (noise ?? -100) + SPEECH_OVER_NOISE_DB);
  const spoken = speech.filter((f) => f.db > gate);
  const issues: MicIssue[] = [];

  const hum = input.quietPcm ? findHum(input.quietPcm, sampleRate) : null;
  const heard = spoken.length > 0 && spoken.length >= speech.length * MIC_LIMITS.speechShare;
  const speechDb = heard ? powerMeanDb(spoken.map((f) => f.db)) : null;
  const snr = speechDb !== null && noise !== null ? speechDb - noise : null;
  const clippedShare =
    spoken.length > 0 ? spoken.filter((f) => f.clipped).length / spoken.length : 0;

  let cutoffHz: number | null = null;
  if (!heard || speechDb === null) issues.push("noSpeech");
  else {
    if (clippedShare > MIC_LIMITS.clippedShare) issues.push("clipping");
    if (speechDb < MIC_LIMITS.tooQuiet) issues.push("tooQuiet");
    else if (speechDb < MIC_LIMITS.quiet) issues.push("quiet");
    else if (speechDb > MIC_LIMITS.loud && clippedShare <= MIC_LIMITS.clippedShare)
      issues.push("loud");
    if (snr !== null && snr < MIC_LIMITS.snr) issues.push("noisy");

    cutoffHz = input.speechPcm ? findCutoff(input.speechPcm, sampleRate) : null;
    const deviceTop =
      input.deviceRate && input.deviceRate > 0 ? input.deviceRate / 2 : Number.POSITIVE_INFINITY;
    const bandwidth = classifyBandwidth(Math.min(cutoffHz ?? Number.POSITIVE_INFINITY, deviceTop));
    if (bandwidth !== "full") {
      issues.push(bandwidth);
      cutoffHz = Math.min(cutoffHz ?? Number.POSITIVE_INFINITY, deviceTop);
    }
    if (input.channels === "left") issues.push("leftOnly");
    if (input.channels === "right") issues.push("rightOnly");
  }
  if (hum) issues.push("hum");
  if (gated) issues.push("gate");
  if (percentile(quietDbs, 0.9) - percentile(quietDbs, 0.3) > 15 && percentile(quietDbs, 0.9) > -45)
    issues.push("talked");

  const status = issues.some((i) => FAILS.has(i))
    ? "fail"
    : issues.some((i) => !NOTES.has(i))
      ? "warn"
      : "ok";
  return {
    status,
    issues,
    noiseDb: noise === null ? null : round1(noise),
    speechDb: speechDb === null ? null : round1(speechDb),
    peakDb,
    snr: snr === null ? null : round1(snr),
    clippedShare: Math.round(clippedShare * 1000) / 1000,
    hum,
    cutoffHz,
  };
}

/** A tone this much louder than the same frequency before it, dB, is the speaker in the mic. */
export const LEAK_RISE_DB = 10;
const LEAK_FLOOR_DB = -80;

export interface ToneLeak {
  heard: boolean;
  /** How far the tone rose above what was there before, dB */
  rise: number;
}

/** Does the microphone hear a test tone played by the speakers? */
export function toneLeak(
  before: ArrayLike<number>,
  during: ArrayLike<number>,
  freq: number,
  sampleRate: number,
): ToneLeak {
  const was = Math.max(tonePower(before, freq, sampleRate), 1e-10);
  const now = Math.max(tonePower(during, freq, sampleRate), 1e-10);
  const rise = round1(10 * Math.log10(now / was));
  return { heard: rise >= LEAK_RISE_DB && 10 * Math.log10(now) >= LEAK_FLOOR_DB, rise };
}

/** RMS above this for FEEDBACK_MS without a break is a howl, not a voice, dBFS. */
export const FEEDBACK_DB = -6;
export const FEEDBACK_MS = 500;

/** Microphone-to-speaker feedback while listening to yourself; `dbs` is newest last. */
export function isFeedback(dbs: readonly number[], blockMs: number): boolean {
  const need = Math.max(2, Math.ceil(FEEDBACK_MS / blockMs));
  return dbs.length >= need && dbs.slice(-need).every((db) => db >= FEEDBACK_DB);
}

/** Level change of the voice when the mic moves from one distance to another, dB (free field). */
export function distanceGainDb(from: number, to: number): number {
  if (!(from > 0) || !(to > 0)) return 0;
  return round1(20 * Math.log10(from / to));
}

/** Level of a sample as a share of full scale: −20 dBFS is 10 %. */
export function dbToShare(db: number): number {
  return 10 ** (db / 20);
}
