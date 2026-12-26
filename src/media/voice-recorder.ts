/**
 * Voice recording helpers: picks a supported MediaRecorder audio type, computes waveform
 * peaks, encodes PCM samples as a WAV file and formats the result.
 */

/** Candidate container/codec strings, best first, for MediaRecorder audio capture. */
export const AUDIO_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
] as const;

export interface RecordingSummary {
  /** Length of the recording in milliseconds */
  durationMs: number;
  /** Human clock label, mm:ss or h:mm:ss */
  durationLabel: string;
  sizeBytes: number;
  /** Human size label, e.g. "1.4 MB" */
  sizeLabel: string;
  /** Short container/codec label, e.g. "WebM (Opus)" */
  format: string;
  /** File extension without the dot, e.g. "webm" */
  extension: string;
  /** Average bitrate over the whole recording, kbit/s */
  bitrateKbps: number;
}

export interface RecordingInput {
  durationMs: number;
  sizeBytes: number;
  mimeType: string;
}

const EMPTY: RecordingSummary = {
  durationMs: 0,
  durationLabel: "0:00",
  sizeBytes: 0,
  sizeLabel: "0 B",
  format: "—",
  extension: "webm",
  bitrateKbps: 0,
};

/** Build the stats block shown under a finished recording. */
export function summarizeRecording(input: RecordingInput): RecordingSummary {
  const durationMs = Number.isFinite(input?.durationMs) ? Math.max(0, input.durationMs) : 0;
  const sizeBytes = Number.isFinite(input?.sizeBytes) ? Math.max(0, input.sizeBytes) : 0;
  if (durationMs === 0 && sizeBytes === 0) return { ...EMPTY };

  const mimeType = input?.mimeType ?? "";
  const seconds = durationMs / 1000;
  const bitrateKbps = seconds > 0 ? Math.round((sizeBytes * 8) / seconds / 1000) : 0;

  return {
    durationMs,
    durationLabel: formatDuration(durationMs),
    sizeBytes,
    sizeLabel: formatBytes(sizeBytes),
    format: describeMimeType(mimeType),
    extension: extensionForMimeType(mimeType),
    bitrateKbps,
  };
}

/**
 * Pick the first container/codec the browser will actually record.
 * Pass MediaRecorder.isTypeSupported; returns "" when nothing matches, which
 * tells MediaRecorder to fall back to its own default.
 */
export function pickAudioMimeType(isSupported?: (type: string) => boolean): string {
  if (typeof isSupported !== "function") return "";
  for (const candidate of AUDIO_MIME_CANDIDATES) {
    try {
      if (isSupported(candidate)) return candidate;
    } catch {
      // A browser that throws on an odd codec string simply loses that candidate.
    }
  }
  return "";
}

/** Format milliseconds as mm:ss, or h:mm:ss once the hour mark is passed. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0:00";
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/** Format a byte count with one decimal place from KB upwards. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** Turn a MediaRecorder mime type into a short human label. */
export function describeMimeType(mimeType: string): string {
  const type = (mimeType || "").toLowerCase();
  if (!type) return "—";
  const codec = type.includes("opus")
    ? "Opus"
    : type.includes("mp4a") || type.includes("aac")
      ? "AAC"
      : type.includes("vorbis")
        ? "Vorbis"
        : "";
  const container = type.includes("webm")
    ? "WebM"
    : type.includes("ogg")
      ? "Ogg"
      : type.includes("mp4") || type.includes("m4a")
        ? "MP4"
        : type.includes("wav")
          ? "WAV"
          : "Audio";
  return codec ? `${container} (${codec})` : container;
}

/** File extension matching a MediaRecorder mime type. */
export function extensionForMimeType(mimeType: string): string {
  const type = (mimeType || "").toLowerCase();
  if (type.includes("ogg")) return "ogg";
  if (type.includes("mp4") || type.includes("m4a")) return "m4a";
  if (type.includes("wav")) return "wav";
  return "webm";
}

/** Timestamped download name, e.g. recording-2026-08-29-14-07-32.webm */
export function recordingFileName(date: Date, extension: string, prefix = "recording"): string {
  const valid = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date(0);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = [
    valid.getFullYear(),
    pad(valid.getMonth() + 1),
    pad(valid.getDate()),
    pad(valid.getHours()),
    pad(valid.getMinutes()),
    pad(valid.getSeconds()),
  ];
  const ext = (extension || "webm").replace(/^\./, "");
  return `${prefix}-${stamp[0]}-${stamp[1]}-${stamp[2]}-${stamp[3]}-${stamp[4]}-${stamp[5]}.${ext}`;
}

/**
 * Reduce a block of samples to per-bucket peak amplitudes (0–1) so a whole
 * recording can be drawn as a fixed-width waveform.
 */
export function computeWaveformPeaks(samples: ArrayLike<number>, buckets: number): number[] {
  const count = Math.max(1, Math.floor(buckets));
  if (!samples || samples.length === 0) return new Array(count).fill(0);

  const peaks = new Array<number>(count).fill(0);
  const perBucket = samples.length / count;
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * perBucket);
    // With fewer samples than buckets a bucket can be empty: it then repeats the
    // sample it falls on instead of dropping to silence.
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * perBucket)));
    let peak = 0;
    for (let j = start; j < end; j++) {
      const value = Math.abs(samples[j]);
      if (Number.isFinite(value) && value > peak) peak = value;
    }
    peaks[i] = Math.min(1, peak);
  }
  return peaks;
}

/**
 * Encode raw float PCM channels as a 16-bit little-endian WAV file.
 * Channels must all be the same length; mono and stereo are both handled.
 */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const valid = (channels ?? []).filter((c) => c && c.length > 0);
  const channelCount = Math.max(1, valid.length);
  const frameCount = valid.length > 0 ? Math.min(...valid.map((c) => c.length)) : 0;
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : 44100;

  const blockAlign = channelCount * 2;
  const dataBytes = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // format 1 = PCM
  view.setUint16(22, channelCount, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const sample = valid[channel]?.[frame] ?? 0;
      const clamped = Math.max(-1, Math.min(1, Number.isFinite(sample) ? sample : 0));
      view.setInt16(offset, Math.round(clamped * 32767), true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

/* ------------------------------------------------------------------ */
/* Recording settings and sizes                                        */
/* ------------------------------------------------------------------ */

/** Target bitrate asked of MediaRecorder for the original file, bit/s. */
export const RECORD_BITRATE = 96_000;

/**
 * AAC bitrates tried for the M4A export, in order. 96 and 128 kbit/s are the lowest
 * rates the Windows (Media Foundation) AAC encoder accepts; 64 kbit/s is refused there.
 */
export const M4A_BITRATES = [96_000, 128_000] as const;

/** Sample rate the take is decoded at before the WAV and M4A exports. */
export const EXPORT_SAMPLE_RATE = 48_000;

/** A take shorter than this is treated as nothing recorded. */
export const MIN_TAKE_MS = 500;

/** Bytes one minute takes at a constant bitrate (bit/s). */
export function bytesPerMinute(bitrate: number): number {
  return Number.isFinite(bitrate) && bitrate > 0 ? Math.round((bitrate / 8) * 60) : 0;
}

/** Bytes one minute of 16-bit PCM WAV takes (data only, the 44-byte header aside). */
export function wavBytesPerMinute(sampleRate: number, channels: number): number {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 0;
  const count = Number.isFinite(channels) && channels > 0 ? Math.floor(channels) : 0;
  return rate * count * 2 * 60;
}

/** Bytes of memory one minute of decoded audio takes (32-bit float samples). */
export function decodedBytesPerMinute(sampleRate: number, channels: number): number {
  return wavBytesPerMinute(sampleRate, channels) * 2;
}

/** Average bitrate in kbit/s of `sizeBytes` over `durationMs`; 0 when nothing is known yet. */
export function liveBitrateKbps(sizeBytes: number, durationMs: number): number {
  if (!Number.isFinite(sizeBytes) || !Number.isFinite(durationMs)) return 0;
  if (sizeBytes <= 0 || durationMs <= 0) return 0;
  return Math.round((sizeBytes * 8) / durationMs);
}

/** True when a stopped take holds nothing worth keeping. */
export function isEmptyTake(durationMs: number, sizeBytes: number): boolean {
  if (!Number.isFinite(durationMs) || durationMs < MIN_TAKE_MS) return true;
  return !Number.isFinite(sizeBytes) || sizeBytes <= 0;
}

/* ------------------------------------------------------------------ */
/* Trim                                                                */
/* ------------------------------------------------------------------ */

export interface TrimFrames {
  /** First frame kept */
  start: number;
  /** One past the last frame kept */
  end: number;
  /** True when the range keeps the whole take */
  whole: boolean;
}

/** Shortest selection the trim keeps, in seconds. */
export const MIN_TRIM_SECONDS = 0.1;

/**
 * Turn a start/end selection in seconds into a frame range of a take that is
 * `totalFrames` long. Out-of-range values are clamped; a reversed or too short
 * selection keeps at least MIN_TRIM_SECONDS.
 */
export function trimFrames(
  totalFrames: number,
  sampleRate: number,
  startSec: number,
  endSec: number,
): TrimFrames {
  const total = Number.isFinite(totalFrames) && totalFrames > 0 ? Math.floor(totalFrames) : 0;
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : EXPORT_SAMPLE_RATE;
  if (total === 0) return { start: 0, end: 0, whole: true };
  const toFrame = (sec: number, fallback: number) =>
    Number.isFinite(sec) ? Math.min(total, Math.max(0, Math.round(sec * rate))) : fallback;
  let start = toFrame(startSec, 0);
  let end = toFrame(endSec, total);
  const minFrames = Math.min(total, Math.max(1, Math.round(MIN_TRIM_SECONDS * rate)));
  if (end - start < minFrames) {
    end = Math.min(total, start + minFrames);
    start = Math.max(0, end - minFrames);
  }
  return { start, end, whole: start === 0 && end === total };
}

/* ------------------------------------------------------------------ */
/* WebM duration                                                       */
/* ------------------------------------------------------------------ */

// MediaRecorder writes WebM as a live stream: the Segment and its Clusters have
// "unknown" sizes and the Info element has no Duration, so players show no total
// length. The functions below read the block timecodes and write the Duration in.

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_SEEK_HEAD = 0x114d9b74;
const ID_SEEK = 0x4dbb;
const ID_SEEK_POSITION = 0x53ac;
const ID_INFO = 0x1549a966;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;
const ID_CLUSTER = 0x1f43b675;
const ID_CLUSTER_TIMECODE = 0xe7;
const ID_SIMPLE_BLOCK = 0xa3;
const ID_BLOCK_GROUP = 0xa0;
const ID_BLOCK = 0xa1;
const ID_BLOCK_DURATION = 0x9b;
const ID_CUES = 0x1c53bb6b;

/** Elements that can only sit directly in the Segment: one of them ends an unknown-size Cluster. */
const SEGMENT_LEVEL = new Set([
  ID_SEEK_HEAD,
  ID_INFO,
  0x1654ae6b, // Tracks
  ID_CLUSTER,
  ID_CUES,
  0x1254c367, // Tags
  0x1043a770, // Chapters
  0x1941a469, // Attachments
]);

interface Vint {
  length: number;
  value: number;
  unknown: boolean;
}

function readVint(bytes: Uint8Array, pos: number, keepMarker: boolean): Vint | null {
  const first = bytes[pos];
  if (first === undefined || first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (!(first & mask)) {
    mask >>= 1;
    length++;
  }
  if (pos + length > bytes.length) return null;
  let value = keepMarker ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < length; i++) {
    const byte = bytes[pos + i] ?? 0;
    value = value * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return { length, value, unknown: allOnes };
}

interface Element {
  id: number;
  /** Offset of the ID */
  start: number;
  /** Offset of the size field */
  sizeAt: number;
  sizeLength: number;
  /** Offset of the data */
  data: number;
  /** -1 for unknown size */
  size: number;
}

function readElement(bytes: Uint8Array, pos: number): Element | null {
  const id = readVint(bytes, pos, true);
  if (!id || id.length > 4) return null;
  const size = readVint(bytes, pos + id.length, false);
  if (!size) return null;
  return {
    id: id.value,
    start: pos,
    sizeAt: pos + id.length,
    sizeLength: size.length,
    data: pos + id.length + size.length,
    size: size.unknown ? -1 : size.value,
  };
}

function readUint(bytes: Uint8Array, start: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + (bytes[start + i] ?? 0);
  return value;
}

function writeUint(bytes: Uint8Array, start: number, length: number, value: number): boolean {
  if (value < 0 || value >= 256 ** length) return false;
  let rest = value;
  for (let i = length - 1; i >= 0; i--) {
    bytes[start + i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  return true;
}

/** Encode a size as an EBML vint of exactly `length` bytes, or null when it does not fit. */
function encodeSize(value: number, length: number): Uint8Array | null {
  if (length < 1 || length > 8 || value < 0 || value >= 2 ** (7 * length) - 1) return null;
  const out = new Uint8Array(length);
  writeUint(out, 0, length, value);
  out[0] = (out[0] ?? 0) | (0x80 >> (length - 1));
  return out;
}

export interface WebmTimeline {
  /** Ticks of TimecodeScale per millisecond is 1e6 / timecodeScale */
  timecodeScale: number;
  /** Absolute time of the last block, ms */
  lastBlockMs: number;
  /** Length of the stream: last block plus one block duration, ms */
  durationMs: number;
  /** Number of audio blocks found */
  blocks: number;
  /** Duration already written in the file, ms, or null */
  writtenDurationMs: number | null;
}

interface WebmLayout {
  segment: Element;
  segmentEnd: number;
  info: Element | null;
  durationEl: Element | null;
  seekHead: Element | null;
  hasCues: boolean;
  timeline: WebmTimeline;
}

function scanWebm(bytes: Uint8Array): WebmLayout | null {
  const header = readElement(bytes, 0);
  if (!header || header.id !== ID_EBML || header.size < 0) return null;
  const segment = readElement(bytes, header.data + header.size);
  if (!segment || segment.id !== ID_SEGMENT) return null;
  const segmentEnd =
    segment.size < 0 ? bytes.length : Math.min(bytes.length, segment.data + segment.size);

  let info: Element | null = null;
  let durationEl: Element | null = null;
  let seekHead: Element | null = null;
  let hasCues = false;
  let timecodeScale = 1_000_000;
  let durationTicks: number | null = null;
  let blocks = 0;
  let lastTick = -1;
  let step = 0;
  let explicitLast = 0;

  const noteBlock = (tick: number, explicitDuration: number) => {
    blocks++;
    if (tick > lastTick) {
      if (lastTick >= 0) step = tick - lastTick;
      lastTick = tick;
      explicitLast = explicitDuration;
    }
  };

  const blockTick = (clusterTick: number, block: Element): number | null => {
    const track = readVint(bytes, block.data, false);
    if (!track) return null;
    const at = block.data + track.length;
    if (at + 2 > bytes.length) return null;
    const relative = ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
    return clusterTick + (relative >= 0x8000 ? relative - 0x10000 : relative);
  };

  let pos = segment.data;
  while (pos < segmentEnd) {
    const el = readElement(bytes, pos);
    if (!el) break;
    if (el.id === ID_INFO && el.size >= 0) {
      info = el;
      let p = el.data;
      while (p < el.data + el.size) {
        const child = readElement(bytes, p);
        if (!child || child.size < 0) break;
        if (child.id === ID_TIMECODE_SCALE) timecodeScale = readUint(bytes, child.data, child.size);
        if (child.id === ID_DURATION) {
          durationEl = child;
          const view = new DataView(bytes.buffer, bytes.byteOffset + child.data, child.size);
          if (child.size === 8) durationTicks = view.getFloat64(0);
          else if (child.size === 4) durationTicks = view.getFloat32(0);
        }
        p = child.data + child.size;
      }
    } else if (el.id === ID_SEEK_HEAD && el.size >= 0) {
      seekHead = el;
    } else if (el.id === ID_CUES) {
      hasCues = true;
    }

    if (el.id === ID_CLUSTER) {
      const end = el.size < 0 ? segmentEnd : Math.min(segmentEnd, el.data + el.size);
      let clusterTick = 0;
      let p = el.data;
      while (p < end) {
        const child = readElement(bytes, p);
        if (!child) {
          p = end;
          break;
        }
        if (el.size < 0 && SEGMENT_LEVEL.has(child.id)) break;
        if (child.size < 0) {
          p = end;
          break;
        }
        if (child.id === ID_CLUSTER_TIMECODE) clusterTick = readUint(bytes, child.data, child.size);
        else if (child.id === ID_SIMPLE_BLOCK) {
          const tick = blockTick(clusterTick, child);
          if (tick !== null) noteBlock(tick, 0);
        } else if (child.id === ID_BLOCK_GROUP) {
          let tick: number | null = null;
          let duration = 0;
          let q = child.data;
          while (q < child.data + child.size) {
            const part = readElement(bytes, q);
            if (!part || part.size < 0) break;
            if (part.id === ID_BLOCK) tick = blockTick(clusterTick, part);
            if (part.id === ID_BLOCK_DURATION) duration = readUint(bytes, part.data, part.size);
            q = part.data + part.size;
          }
          if (tick !== null) noteBlock(tick, duration);
        }
        p = child.data + child.size;
      }
      pos = p;
      continue;
    }
    if (el.size < 0) break;
    pos = el.data + el.size;
  }

  if (timecodeScale <= 0) timecodeScale = 1_000_000;
  const tickMs = timecodeScale / 1_000_000;
  const lastBlockMs = Math.max(0, lastTick) * tickMs;
  const tail = explicitLast > 0 ? explicitLast : step;
  return {
    segment,
    segmentEnd,
    info,
    durationEl,
    seekHead,
    hasCues,
    timeline: {
      timecodeScale,
      lastBlockMs,
      durationMs: blocks > 0 ? (Math.max(0, lastTick) + tail) * tickMs : 0,
      blocks,
      writtenDurationMs:
        durationTicks !== null && Number.isFinite(durationTicks) ? durationTicks * tickMs : null,
    },
  };
}

/** Read the block timeline of a WebM file; null when the bytes are not WebM. */
export function readWebmTimeline(bytes: Uint8Array): WebmTimeline | null {
  return scanWebm(bytes)?.timeline ?? null;
}

export interface WebmDurationFix {
  bytes: Uint8Array;
  durationMs: number;
}

/**
 * Write the Duration into the Info element of a WebM file so players show the total
 * length and can seek. `durationMs` defaults to the length read from the block
 * timecodes. Returns null when the file is not a WebM this function can rewrite
 * safely (no Info, no blocks, Cues that would need moving).
 */
export function setWebmDuration(bytes: Uint8Array, durationMs?: number): WebmDurationFix | null {
  if (!(bytes instanceof Uint8Array)) return null;
  const layout = scanWebm(bytes);
  if (!layout?.info) return null;
  const ms =
    durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0
      ? durationMs
      : layout.timeline.durationMs;
  if (!(ms > 0)) return null;
  const ticks = (ms * 1_000_000) / layout.timeline.timecodeScale;

  // A Duration is already there: overwrite its value in place, nothing moves.
  const existing = layout.durationEl;
  if (existing && (existing.size === 8 || existing.size === 4)) {
    const out = bytes.slice();
    const view = new DataView(out.buffer, out.byteOffset + existing.data, existing.size);
    if (existing.size === 8) view.setFloat64(0, ticks);
    else view.setFloat32(0, ticks);
    return { bytes: out, durationMs: ms };
  }
  if (existing || layout.hasCues) return null;

  const info = layout.info;
  const element = new Uint8Array(11);
  element[0] = 0x44;
  element[1] = 0x89;
  element[2] = 0x88;
  new DataView(element.buffer).setFloat64(3, ticks);
  const newSize = info.size + element.length;
  const sizeField = encodeSize(newSize, info.sizeLength) ?? encodeSize(newSize, 8);
  if (!sizeField) return null;
  const infoEnd = info.data + info.size;
  const delta = sizeField.length - info.sizeLength + element.length;

  const out = new Uint8Array(bytes.length + delta);
  out.set(bytes.subarray(0, info.sizeAt), 0);
  out.set(sizeField, info.sizeAt);
  out.set(bytes.subarray(info.data, infoEnd), info.sizeAt + sizeField.length);
  out.set(element, info.sizeAt + sizeField.length + info.size);
  out.set(bytes.subarray(infoEnd), infoEnd + delta);

  // A Segment of known size grows by the same amount.
  const segment = layout.segment;
  if (segment.size >= 0) {
    const grown = encodeSize(segment.size + delta, segment.sizeLength);
    if (!grown) return null;
    out.set(grown, segment.sizeAt);
  }

  // SeekHead positions are relative to the Segment data: those past Info move by delta.
  const seekHead = layout.seekHead;
  if (seekHead) {
    const shift = (at: number) => (at >= infoEnd ? at + delta : at);
    const infoRelative = info.start - segment.data;
    let p = shift(seekHead.data);
    const end = shift(seekHead.data + seekHead.size);
    while (p < end) {
      const seek = readElement(out, p);
      if (!seek || seek.size < 0) return null;
      if (seek.id === ID_SEEK) {
        let q = seek.data;
        while (q < seek.data + seek.size) {
          const part = readElement(out, q);
          if (!part || part.size < 0) return null;
          if (part.id === ID_SEEK_POSITION) {
            const position = readUint(out, part.data, part.size);
            if (position > infoRelative && !writeUint(out, part.data, part.size, position + delta))
              return null;
          }
          q = part.data + part.size;
        }
      }
      p = seek.data + seek.size;
    }
  }

  return { bytes: out, durationMs: ms };
}

/* ------------------------------------------------------------------ */
/* M4A (AAC in MP4)                                                    */
/* ------------------------------------------------------------------ */

/** Samples per AAC-LC frame. */
export const AAC_FRAME_SAMPLES = 1024;

const AAC_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

/**
 * AudioSpecificConfig for AAC-LC (ISO/IEC 14496-3, subclause 1.6.2.1): 5 bits object type (2),
 * 4 bits sampling frequency index, 4 bits channel configuration, 3 zero bits.
 * Returns null for a sample rate AAC has no index for.
 */
export function aacAudioSpecificConfig(sampleRate: number, channels: number): Uint8Array | null {
  const index = AAC_RATES.indexOf(sampleRate);
  if (index < 0 || !Number.isInteger(channels) || channels < 1 || channels > 7) return null;
  const bits = (2 << 11) | (index << 7) | (channels << 3);
  return new Uint8Array([bits >> 8, bits & 0xff]);
}

export interface M4aInput {
  sampleRate: number;
  channels: number;
  /** Raw AAC frames, AAC_FRAME_SAMPLES samples each */
  frames: Uint8Array[];
  /** AudioSpecificConfig; built for AAC-LC when absent */
  audioSpecificConfig?: Uint8Array;
  /** Target bitrate, bit/s, written into the decoder config */
  bitrate?: number;
}

class Writer {
  private parts: Uint8Array[] = [];
  length = 0;
  bytes(data: ArrayLike<number>): this {
    const chunk = data instanceof Uint8Array ? data : Uint8Array.from(data);
    this.parts.push(chunk);
    this.length += chunk.length;
    return this;
  }
  u8(v: number): this {
    return this.bytes([v & 0xff]);
  }
  u16(v: number): this {
    return this.bytes([(v >>> 8) & 0xff, v & 0xff]);
  }
  u24(v: number): this {
    return this.bytes([(v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
  }
  u32(v: number): this {
    return this.bytes([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
  }
  ascii(text: string): this {
    return this.bytes(Array.from(text, (c) => c.charCodeAt(0)));
  }
  zeros(n: number): this {
    return this.bytes(new Uint8Array(n));
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const part of this.parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }
}

function box(type: string, ...children: Uint8Array[]): Uint8Array {
  const w = new Writer();
  const size = 8 + children.reduce((sum, c) => sum + c.length, 0);
  w.u32(size).ascii(type);
  for (const c of children) w.bytes(c);
  return w.done();
}

function fullBox(type: string, version: number, flags: number, body: Uint8Array): Uint8Array {
  return box(type, new Writer().u8(version).u24(flags).bytes(body).done());
}

/** MPEG-4 descriptor: tag, length (one byte below 128, else four), body. */
function descriptor(tag: number, body: Uint8Array): Uint8Array {
  const w = new Writer().u8(tag);
  const n = body.length;
  if (n < 0x80) w.u8(n);
  else
    w.u8(0x80 | ((n >>> 21) & 0x7f))
      .u8(0x80 | ((n >>> 14) & 0x7f))
      .u8(0x80 | ((n >>> 7) & 0x7f))
      .u8(n & 0x7f);
  return w.bytes(body).done();
}

const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

/**
 * Wrap raw AAC frames in an MP4 audio file (.m4a) with the index at the front:
 * ftyp, moov (one sound track, one chunk) and mdat. Returns null for input it
 * cannot describe (no frames, a sample rate AAC has no index for).
 */
export function muxM4a(input: M4aInput): Uint8Array | null {
  const sampleRate = Math.round(input?.sampleRate ?? 0);
  const channels = Math.round(input?.channels ?? 0);
  const frames = (input?.frames ?? []).filter((f) => f instanceof Uint8Array && f.length > 0);
  const asc = input?.audioSpecificConfig?.length
    ? input.audioSpecificConfig
    : aacAudioSpecificConfig(sampleRate, channels);
  if (!asc || frames.length === 0 || sampleRate <= 0 || sampleRate > 0xffff) return null;
  if (channels < 1 || channels > 8) return null;

  const duration = frames.length * AAC_FRAME_SAMPLES;
  const dataBytes = frames.reduce((sum, f) => sum + f.length, 0);
  if (dataBytes + 8 > 0xffffffff) return null;
  const seconds = duration / sampleRate;
  const avgBitrate = Math.round((dataBytes * 8) / seconds);
  const maxFrame = frames.reduce((m, f) => Math.max(m, f.length), 0);
  const matrix = new Writer();
  for (const v of MATRIX) matrix.u32(v);

  const ftyp = box("ftyp", new Writer().ascii("M4A ").u32(0).ascii("M4A isommp42").done());

  const mvhd = fullBox(
    "mvhd",
    0,
    0,
    new Writer()
      .u32(0)
      .u32(0)
      .u32(sampleRate)
      .u32(duration)
      .u32(0x00010000)
      .u16(0x0100)
      .zeros(10)
      .bytes(matrix.done())
      .zeros(24)
      .u32(2)
      .done(),
  );
  const tkhd = fullBox(
    "tkhd",
    0,
    3,
    new Writer()
      .u32(0)
      .u32(0)
      .u32(1)
      .u32(0)
      .u32(duration)
      .zeros(8)
      .u16(0)
      .u16(1)
      .u16(0x0100)
      .u16(0)
      .bytes(matrix.done())
      .u32(0)
      .u32(0)
      .done(),
  );
  const mdhd = fullBox(
    "mdhd",
    0,
    0,
    // Language "und": three 5-bit letters minus 0x60.
    new Writer()
      .u32(0)
      .u32(0)
      .u32(sampleRate)
      .u32(duration)
      .u16(0x55c4)
      .u16(0)
      .done(),
  );
  const hdlr = fullBox(
    "hdlr",
    0,
    0,
    new Writer().u32(0).ascii("soun").zeros(12).ascii("SoundHandler").u8(0).done(),
  );
  const smhd = fullBox("smhd", 0, 0, new Writer().u16(0).u16(0).done());
  const dinf = box(
    "dinf",
    fullBox(
      "dref",
      0,
      0,
      new Writer()
        .u32(1)
        .bytes(fullBox("url ", 0, 1, new Uint8Array(0)))
        .done(),
    ),
  );

  const decoderConfig = descriptor(
    0x04,
    new Writer()
      .u8(0x40) // MPEG-4 audio
      .u8((0x05 << 2) | 1) // audio stream
      .u24(maxFrame)
      .u32(Math.max(avgBitrate, Math.round(input?.bitrate ?? 0)))
      .u32(avgBitrate)
      .bytes(descriptor(0x05, asc))
      .done(),
  );
  const esDescriptor = descriptor(
    0x03,
    new Writer()
      .u16(0)
      .u8(0)
      .bytes(decoderConfig)
      .bytes(descriptor(0x06, new Uint8Array([0x02])))
      .done(),
  );
  const mp4a = box(
    "mp4a",
    new Writer()
      .zeros(6)
      .u16(1)
      .zeros(8)
      .u16(channels)
      .u16(16)
      .u16(0)
      .u16(0)
      .u32(sampleRate * 0x10000)
      .done(),
    fullBox("esds", 0, 0, esDescriptor),
  );
  const stsd = fullBox("stsd", 0, 0, new Writer().u32(1).bytes(mp4a).done());
  const stts = fullBox(
    "stts",
    0,
    0,
    new Writer().u32(1).u32(frames.length).u32(AAC_FRAME_SAMPLES).done(),
  );
  const stsc = fullBox("stsc", 0, 0, new Writer().u32(1).u32(1).u32(frames.length).u32(1).done());
  const sizes = new Writer().u32(0).u32(frames.length);
  for (const f of frames) sizes.u32(f.length);
  const stsz = fullBox("stsz", 0, 0, sizes.done());

  // The chunk offset depends on the size of moov, which contains it: build moov
  // once with a placeholder, then patch the offset (its size does not change).
  const buildMoov = (offset: number) => {
    const stco = fullBox("stco", 0, 0, new Writer().u32(1).u32(offset).done());
    const stbl = box("stbl", stsd, stts, stsc, stsz, stco);
    const minf = box("minf", smhd, dinf, stbl);
    const mdia = box("mdia", mdhd, hdlr, minf);
    const trak = box("trak", tkhd, mdia);
    return box("moov", mvhd, trak);
  };
  const moovSize = buildMoov(0).length;
  const offset = ftyp.length + moovSize + 8;
  if (offset + dataBytes > 0xffffffff) return null;
  const moov = buildMoov(offset);

  const mdat = new Writer().u32(8 + dataBytes).ascii("mdat");
  for (const f of frames) mdat.bytes(f);
  return new Writer().bytes(ftyp).bytes(moov).bytes(mdat.done()).done();
}

/* ------------------------------------------------------------------ */
/* Microphones                                                         */
/* ------------------------------------------------------------------ */

export interface DeviceLike {
  kind: string;
  deviceId: string;
  label: string;
}

export interface MicrophoneOption {
  id: string;
  label: string;
}

/**
 * The audio inputs of enumerateDevices() as select options. Before permission the
 * browser hides labels (and often ids): such entries are numbered with `fallback`.
 * Duplicate ids are dropped.
 */
export function microphoneOptions(
  devices: DeviceLike[],
  fallback = "Microphone",
): MicrophoneOption[] {
  const seen = new Set<string>();
  const out: MicrophoneOption[] = [];
  for (const device of devices ?? []) {
    if (device?.kind !== "audioinput") continue;
    const id = device.deviceId ?? "";
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    const label = (device.label ?? "").trim();
    out.push({ id, label: label || `${fallback} ${out.length + 1}` });
  }
  return out;
}
