import { describe, expect, it } from "vitest";
import {
  AAC_FRAME_SAMPLES,
  aacAudioSpecificConfig,
  bytesPerMinute,
  computeWaveformPeaks,
  decodedBytesPerMinute,
  describeMimeType,
  encodeWav,
  extensionForMimeType,
  formatBytes,
  formatDuration,
  isEmptyTake,
  liveBitrateKbps,
  microphoneOptions,
  muxM4a,
  pickAudioMimeType,
  readWebmTimeline,
  recordingFileName,
  setWebmDuration,
  summarizeRecording,
  trimFrames,
  wavBytesPerMinute,
} from "./voice-recorder.js";

// getUserMedia / MediaRecorder / AudioContext are mount-only; the stats, naming,
// waveform reduction and WAV encoding are pure and tested here.

describe("summarizeRecording", () => {
  it("builds the stats block (hand-computed bitrate)", () => {
    // 1 MiB over 65 s: 1 048 576 · 8 / 65 / 1000 = 129.05 kbit/s
    expect(
      summarizeRecording({
        durationMs: 65000,
        sizeBytes: 1048576,
        mimeType: "audio/webm;codecs=opus",
      }),
    ).toEqual({
      durationMs: 65000,
      durationLabel: "1:05",
      sizeBytes: 1048576,
      sizeLabel: "1.0 MB",
      format: "WebM (Opus)",
      extension: "webm",
      bitrateKbps: 129,
    });
  });

  it("returns the empty summary for zero, negative or NaN input", () => {
    const empty = summarizeRecording({ durationMs: 0, sizeBytes: 0, mimeType: "audio/ogg" });
    expect(empty).toMatchObject({ durationLabel: "0:00", sizeLabel: "0 B", format: "—" });
    expect(
      summarizeRecording({ durationMs: -5, sizeBytes: Number.NaN, mimeType: "" }).bitrateKbps,
    ).toBe(0);
  });

  it("does not divide by zero when only the size is known", () => {
    expect(
      summarizeRecording({ durationMs: 0, sizeBytes: 500, mimeType: "audio/mp4" }),
    ).toMatchObject({ bitrateKbps: 0, extension: "m4a", sizeLabel: "500 B" });
  });
});

describe("pickAudioMimeType", () => {
  it("returns the first supported candidate", () => {
    expect(pickAudioMimeType((t) => t.startsWith("audio/mp4"))).toBe("audio/mp4;codecs=mp4a.40.2");
    expect(pickAudioMimeType(() => true)).toBe("audio/webm;codecs=opus");
  });

  it("skips candidates that throw and returns '' when nothing matches", () => {
    let calls = 0;
    const flaky = (t: string) => {
      calls++;
      if (t === "audio/webm;codecs=opus") throw new Error("odd codec");
      return t === "audio/webm";
    };
    expect(pickAudioMimeType(flaky)).toBe("audio/webm");
    expect(calls).toBe(2);
    expect(pickAudioMimeType(() => false)).toBe("");
    expect(pickAudioMimeType(undefined)).toBe("");
  });
});

describe("formatDuration / formatBytes", () => {
  it("formats m:ss and h:mm:ss, flooring partial seconds", () => {
    expect(formatDuration(999)).toBe("0:00");
    expect(formatDuration(59999)).toBe("0:59");
    expect(formatDuration(600000)).toBe("10:00");
    // 3725 s = 1 h 2 min 5 s
    expect(formatDuration(3725000)).toBe("1:02:05");
    expect(formatDuration(Number.NaN)).toBe("0:00");
    expect(formatDuration(-1)).toBe("0:00");
  });

  it("formats bytes up to GB", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5 GB");
    expect(formatBytes(5 * 1024 ** 4)).toBe("5120.0 GB");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 B");
  });
});

describe("describeMimeType / extensionForMimeType", () => {
  it.each([
    ["audio/webm;codecs=opus", "WebM (Opus)", "webm"],
    ["audio/ogg;codecs=opus", "Ogg (Opus)", "ogg"],
    ["audio/ogg;codecs=vorbis", "Ogg (Vorbis)", "ogg"],
    ["audio/mp4;codecs=mp4a.40.2", "MP4 (AAC)", "m4a"],
    ["audio/x-m4a", "MP4", "m4a"],
    ["audio/wav", "WAV", "wav"],
    ["AUDIO/WEBM", "WebM", "webm"],
    ["audio/unknown", "Audio", "webm"],
    ["", "—", "webm"],
  ])("%s -> %s / .%s", (mime, label, ext) => {
    expect(describeMimeType(mime)).toBe(label);
    expect(extensionForMimeType(mime)).toBe(ext);
  });
});

describe("recordingFileName", () => {
  it("stamps the local date and time", () => {
    // Constructed in local time, so the stamp is the same in every time zone.
    const d = new Date(2026, 7, 29, 14, 7, 32);
    expect(recordingFileName(d, ".webm")).toBe("recording-2026-08-29-14-07-32.webm");
    expect(recordingFileName(d, "", "voice")).toBe("voice-2026-08-29-14-07-32.webm");
  });

  it("falls back to the epoch for an invalid date", () => {
    expect(recordingFileName(new Date("nope"), "ogg")).toMatch(
      /^recording-19(69|70)-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.ogg$/,
    );
  });
});

describe("computeWaveformPeaks", () => {
  it("stretches fewer samples than buckets without silent gaps", () => {
    expect(computeWaveformPeaks([0.5, 1], 4)).toEqual([0.5, 0.5, 1, 1]);
    expect(computeWaveformPeaks([0.3, 0.6, 0.9], 7).every((v) => v > 0)).toBe(true);
  });

  it("takes the absolute peak per bucket, capped at 1, ignoring NaN", () => {
    // buckets of two: |0.1|,|-0.5| -> 0.5; 0.2, 0.9 -> 0.9; |-1.5|, NaN -> 1
    expect(computeWaveformPeaks([0.1, -0.5, 0.2, 0.9, -1.5, Number.NaN], 3)).toEqual([0.5, 0.9, 1]);
  });

  it("returns zeros for no samples and at least one bucket", () => {
    expect(computeWaveformPeaks([], 4)).toEqual([0, 0, 0, 0]);
    expect(computeWaveformPeaks([0.3], 0)).toEqual([0.3]);
  });

  it("works on a Float32Array", () => {
    const samples = new Float32Array([0.25, -0.75, 0.5, 0]);
    expect(computeWaveformPeaks(samples, 2)).toEqual([0.75, 0.5]);
  });
});

describe("encodeWav", () => {
  const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ascii = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

  it("writes a canonical 16-bit PCM header and samples (mono)", () => {
    const wav = encodeWav([new Float32Array([0, 1, -1, 0.5])], 8000);
    const v = view(wav);
    expect(wav.length).toBe(44 + 8);
    expect(ascii(wav, 0)).toBe("RIFF");
    expect(v.getUint32(4, true)).toBe(36 + 8);
    expect(ascii(wav, 8)).toBe("WAVE");
    expect(ascii(wav, 12)).toBe("fmt ");
    expect(v.getUint32(16, true)).toBe(16);
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // channels
    expect(v.getUint32(24, true)).toBe(8000);
    expect(v.getUint32(28, true)).toBe(16000); // byte rate = 8000 · 2
    expect(v.getUint16(32, true)).toBe(2); // block align
    expect(v.getUint16(34, true)).toBe(16);
    expect(ascii(wav, 36)).toBe("data");
    expect(v.getUint32(40, true)).toBe(8);
    // 0, 1·32767, -1·32767, round(0.5·32767 = 16383.5) = 16384
    expect([0, 1, 2, 3].map((i) => v.getInt16(44 + i * 2, true))).toEqual([
      0, 32767, -32767, 16384,
    ]);
  });

  it("interleaves stereo and truncates to the shorter channel", () => {
    const wav = encodeWav(
      [new Float32Array([0.5, 0.5, 0.5]), new Float32Array([-0.5, -0.5])],
      44100,
    );
    const v = view(wav);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(28, true)).toBe(44100 * 4);
    expect(v.getUint32(40, true)).toBe(2 * 4);
    expect(v.getInt16(44, true)).toBe(16384);
    // Math.round(-16383.5) rounds towards +∞
    expect(v.getInt16(46, true)).toBe(-16383);
  });

  it("clamps out-of-range and NaN samples and defaults a bad sample rate", () => {
    const wav = encodeWav([new Float32Array([2, -3, Number.NaN])], Number.NaN);
    const v = view(wav);
    expect(v.getUint32(24, true)).toBe(44100);
    expect([0, 1, 2].map((i) => v.getInt16(44 + i * 2, true))).toEqual([32767, -32767, 0]);
  });

  it("produces a valid empty file for no channels", () => {
    const wav = encodeWav([], 48000);
    expect(wav.length).toBe(44);
    expect(view(wav).getUint32(40, true)).toBe(0);
    expect(view(wav).getUint16(22, true)).toBe(1);
  });
});

/* ---------- WebM duration ---------- */

/** EBML element: ID bytes, a 1- or 8-byte size (or "unknown"), body. */
function el(id: number[], body: Uint8Array | number[], size: "auto" | "unknown" | 8 = "auto") {
  const data = body instanceof Uint8Array ? body : Uint8Array.from(body);
  let sizeBytes: number[];
  if (size === "unknown") sizeBytes = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  else if (size === 8 || data.length >= 127) {
    sizeBytes = [0x01, 0, 0, 0, 0, 0, 0, 0];
    let n = data.length;
    for (let i = 7; i >= 1; i--) {
      sizeBytes[i] = n % 256;
      n = Math.floor(n / 256);
    }
  } else sizeBytes = [0x80 | data.length];
  return concat(Uint8Array.from(id), Uint8Array.from(sizeBytes), data);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** SimpleBlock on track 1 at a cluster-relative timecode, 3 payload bytes. */
const simpleBlock = (relative: number) =>
  el([0xa3], [0x81, (relative >> 8) & 0xff, relative & 0xff, 0x80, 1, 2, 3]);

/** Live WebM as MediaRecorder writes it: unknown Segment and Cluster sizes, no Duration. */
function liveWebm(opts: { seekHead?: boolean; knownSegment?: boolean; duration?: number } = {}) {
  const header = el(
    [0x1a, 0x45, 0xdf, 0xa3],
    el(
      [0x42, 0x82],
      Array.from("webm", (c) => c.charCodeAt(0)),
    ),
  );
  const infoChildren = [el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]), el([0x4d, 0x80], [0x41])];
  if (opts.duration !== undefined) {
    const d = new Uint8Array(8);
    new DataView(d.buffer).setFloat64(0, opts.duration);
    infoChildren.push(el([0x44, 0x89], d));
  }
  const info = el([0x15, 0x49, 0xa9, 0x66], concat(...infoChildren));
  const tracks = el([0x16, 0x54, 0xae, 0x6b], el([0xae], el([0xd7], [1])));
  // Cluster 1 at 0 ms: blocks every 20 ms up to 980 ms; cluster 2 at 1000 ms: 0..480 ms.
  const blocks1 = Array.from({ length: 50 }, (_, i) => simpleBlock(i * 20));
  const blocks2 = Array.from({ length: 25 }, (_, i) => simpleBlock(i * 20));
  const cluster1 = el([0x1f, 0x43, 0xb6, 0x75], concat(el([0xe7], [0]), ...blocks1), "unknown");
  const cluster2 = el(
    [0x1f, 0x43, 0xb6, 0x75],
    concat(el([0xe7], [0x03, 0xe8]), ...blocks2),
    "unknown",
  );
  const afterSeekHead = concat(info, tracks, cluster1, cluster2);
  let seekHead: Uint8Array = new Uint8Array(0);
  if (opts.seekHead) {
    // Seek entry for Tracks; its position is relative to the Segment data.
    const make = (position: number) =>
      el(
        [0x11, 0x4d, 0x9b, 0x74],
        el(
          [0x4d, 0xbb],
          concat(el([0x53, 0xab], [0x16, 0x54, 0xae, 0x6b]), el([0x53, 0xac], [0, position])),
        ),
      );
    const length = make(0).length;
    seekHead = make(length + info.length);
  }
  const body = concat(seekHead, afterSeekHead);
  return concat(header, el([0x18, 0x53, 0x80, 0x67], body, opts.knownSegment ? 8 : "unknown"));
}

describe("readWebmTimeline / setWebmDuration", () => {
  it("reads the last block time across unknown-size clusters", () => {
    // Last block at 1000 + 480 = 1480 ms, blocks 20 ms apart → 1500 ms long.
    const timeline = readWebmTimeline(liveWebm());
    expect(timeline).toMatchObject({
      timecodeScale: 1_000_000,
      lastBlockMs: 1480,
      durationMs: 1500,
      blocks: 75,
      writtenDurationMs: null,
    });
  });

  it("inserts a Duration that a second read finds, keeping every block", () => {
    const fixed = setWebmDuration(liveWebm());
    expect(fixed?.durationMs).toBe(1500);
    const again = readWebmTimeline(fixed?.bytes ?? new Uint8Array());
    expect(again).toMatchObject({ writtenDurationMs: 1500, blocks: 75, lastBlockMs: 1480 });
    // Exactly one 11-byte element was added.
    expect(fixed?.bytes.length).toBe(liveWebm().length + 11);
  });

  it("takes an explicit duration over the block estimate", () => {
    const fixed = setWebmDuration(liveWebm(), 1520);
    expect(readWebmTimeline(fixed?.bytes ?? new Uint8Array())?.writtenDurationMs).toBe(1520);
  });

  it("overwrites an existing Duration in place", () => {
    const source = liveWebm({ duration: 1 });
    const fixed = setWebmDuration(source);
    expect(fixed?.bytes.length).toBe(source.length);
    expect(readWebmTimeline(fixed?.bytes ?? new Uint8Array())?.writtenDurationMs).toBe(1500);
  });

  it("grows a known Segment size and moves SeekHead positions past Info", () => {
    const source = liveWebm({ seekHead: true, knownSegment: true });
    const fixed = setWebmDuration(source);
    expect(fixed).not.toBeNull();
    const out = fixed?.bytes ?? new Uint8Array();
    // Segment ID at 4 + header body; its 8-byte size follows.
    const segAt = out.indexOf(0x18);
    const segSize = Number(new DataView(out.buffer).getBigUint64(segAt + 4) & 0x00ffffffffffffffn);
    expect(segAt + 4 + 8 + segSize).toBe(out.length);
    // The SeekPosition now points at the Tracks ID.
    const posAt = out.findIndex((b, i) => b === 0x53 && out[i + 1] === 0xac);
    const position = ((out[posAt + 3] ?? 0) << 8) | (out[posAt + 4] ?? 0);
    const tracksAt = segAt + 4 + 8 + position;
    expect(Array.from(out.subarray(tracksAt, tracksAt + 4))).toEqual([0x16, 0x54, 0xae, 0x6b]);
  });

  it("refuses bytes that are not WebM or hold no blocks", () => {
    expect(setWebmDuration(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(readWebmTimeline(new Uint8Array(0))).toBeNull();
    const header = el([0x1a, 0x45, 0xdf, 0xa3], []);
    const info = el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]));
    expect(
      setWebmDuration(concat(header, el([0x18, 0x53, 0x80, 0x67], info, "unknown"))),
    ).toBeNull();
  });
});

/* ---------- M4A ---------- */

interface Box {
  type: string;
  start: number;
  size: number;
}

function boxes(bytes: Uint8Array, start: number, end: number): Box[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const out: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    const size = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    out.push({ type, start: at, size });
    if (size < 8) break;
    at += size;
  }
  return out;
}

function find(bytes: Uint8Array, path: string[]): Box {
  let list = boxes(bytes, 0, bytes.length);
  let found: Box | undefined;
  for (const [i, type] of path.entries()) {
    found = list.find((b) => b.type === type);
    if (!found) throw new Error(`no ${path.slice(0, i + 1).join("/")}`);
    // stsd has an entry count before its children; mp4a has a 28-byte sample entry.
    const skip = type === "stsd" ? 16 : type === "mp4a" ? 36 : 8;
    list = boxes(bytes, found.start + skip, found.start + found.size);
  }
  return found as Box;
}

describe("aacAudioSpecificConfig", () => {
  it("encodes AAC-LC object type, rate index and channels", () => {
    // 00010 0011 0001 000 → 0x11 0x88 (48 kHz mono); 00010 0100 0010 000 → 0x12 0x10.
    expect(Array.from(aacAudioSpecificConfig(48000, 1) ?? [])).toEqual([0x11, 0x88]);
    expect(Array.from(aacAudioSpecificConfig(44100, 2) ?? [])).toEqual([0x12, 0x10]);
    expect(aacAudioSpecificConfig(47000, 1)).toBeNull();
    expect(aacAudioSpecificConfig(48000, 0)).toBeNull();
  });
});

describe("muxM4a", () => {
  const frames = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array([6, 7, 8, 9])];
  const file =
    muxM4a({ sampleRate: 48000, channels: 1, frames, bitrate: 96000 }) ?? new Uint8Array();
  const view = new DataView(file.buffer);

  it("lays out ftyp, moov, mdat with sizes that add up", () => {
    const top = boxes(file, 0, file.length);
    expect(top.map((b) => b.type)).toEqual(["ftyp", "moov", "mdat"]);
    expect(top.reduce((n, b) => n + b.size, 0)).toBe(file.length);
    expect(String.fromCharCode(...file.subarray(8, 12))).toBe("M4A ");
  });

  it("indexes every frame: stsz sizes, one chunk at the mdat payload", () => {
    const stsz = find(file, ["moov", "trak", "mdia", "minf", "stbl", "stsz"]);
    expect(view.getUint32(stsz.start + 16)).toBe(3);
    expect([20, 24, 28].map((o) => view.getUint32(stsz.start + o))).toEqual([3, 2, 4]);
    const stco = find(file, ["moov", "trak", "mdia", "minf", "stbl", "stco"]);
    const offset = view.getUint32(stco.start + 16);
    const mdat = find(file, ["mdat"]);
    expect(offset).toBe(mdat.start + 8);
    expect(Array.from(file.subarray(offset, offset + 9))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("states the duration in samples: 3 frames × 1024 at 48 kHz", () => {
    const mdhd = find(file, ["moov", "trak", "mdia", "mdhd"]);
    expect(view.getUint32(mdhd.start + 20)).toBe(48000);
    expect(view.getUint32(mdhd.start + 24)).toBe(3 * AAC_FRAME_SAMPLES);
    const mvhd = find(file, ["moov", "mvhd"]);
    expect(view.getUint32(mvhd.start + 24)).toBe(3 * AAC_FRAME_SAMPLES);
  });

  it("describes AAC in the sample entry and esds", () => {
    const mp4a = find(file, ["moov", "trak", "mdia", "minf", "stbl", "stsd", "mp4a"]);
    expect(view.getUint16(mp4a.start + 24)).toBe(1); // channels
    expect(view.getUint32(mp4a.start + 32)).toBe(48000 * 65536);
    const esds = find(file, ["moov", "trak", "mdia", "minf", "stbl", "stsd", "mp4a", "esds"]);
    const body = Array.from(file.subarray(esds.start + 12, esds.start + esds.size));
    expect(body[0]).toBe(0x03); // ES descriptor
    const asc = body.indexOf(0x05);
    expect(body.slice(asc, asc + 4)).toEqual([0x05, 2, 0x11, 0x88]);
    expect(body.slice(-3)).toEqual([0x06, 1, 0x02]);
  });

  it("uses the encoder's own AudioSpecificConfig when given", () => {
    const own = muxM4a({
      sampleRate: 44100,
      channels: 2,
      frames,
      audioSpecificConfig: new Uint8Array([0x12, 0x10, 0x56, 0xe5]),
    });
    expect(own).not.toBeNull();
    const bytes = Array.from(own ?? []);
    const at = bytes.findIndex((b, i) => b === 0x05 && bytes[i + 1] === 4 && bytes[i + 2] === 0x12);
    expect(bytes.slice(at + 2, at + 6)).toEqual([0x12, 0x10, 0x56, 0xe5]);
  });

  it("refuses no frames or an unsupported rate", () => {
    expect(muxM4a({ sampleRate: 48000, channels: 1, frames: [] })).toBeNull();
    expect(muxM4a({ sampleRate: 47000, channels: 1, frames })).toBeNull();
  });
});

/* ---------- sizes, trim, takes, devices ---------- */

describe("sizes per minute", () => {
  it("computes compressed, WAV and decoded sizes", () => {
    expect(bytesPerMinute(96000)).toBe(720_000);
    expect(wavBytesPerMinute(48000, 1)).toBe(5_760_000);
    expect(wavBytesPerMinute(48000, 2)).toBe(11_520_000);
    expect(decodedBytesPerMinute(48000, 1)).toBe(11_520_000);
    expect(bytesPerMinute(Number.NaN)).toBe(0);
  });

  it("gives the live bitrate in kbit/s", () => {
    // 60 000 bytes over 5 s = 480 000 bit / 5 s = 96 kbit/s
    expect(liveBitrateKbps(60_000, 5000)).toBe(96);
    expect(liveBitrateKbps(60_000, 0)).toBe(0);
    expect(liveBitrateKbps(0, 5000)).toBe(0);
  });
});

describe("isEmptyTake", () => {
  it("treats takes under half a second or with no bytes as empty", () => {
    expect(isEmptyTake(120, 2500)).toBe(true);
    expect(isEmptyTake(499, 9000)).toBe(true);
    expect(isEmptyTake(800, 0)).toBe(true);
    expect(isEmptyTake(Number.NaN, 9000)).toBe(true);
    expect(isEmptyTake(500, 6000)).toBe(false);
  });
});

describe("trimFrames", () => {
  it("converts seconds to frames and flags the whole take", () => {
    expect(trimFrames(480_000, 48000, 0, 10)).toEqual({ start: 0, end: 480_000, whole: true });
    expect(trimFrames(480_000, 48000, 1.5, 4)).toEqual({
      start: 72_000,
      end: 192_000,
      whole: false,
    });
  });

  it("clamps out-of-range and NaN values", () => {
    expect(trimFrames(480_000, 48000, -3, 99)).toEqual({ start: 0, end: 480_000, whole: true });
    expect(trimFrames(480_000, 48000, Number.NaN, Number.NaN).whole).toBe(true);
  });

  it("keeps at least 0.1 s when the selection is reversed or empty", () => {
    expect(trimFrames(480_000, 48000, 5, 2)).toEqual({
      start: 240_000,
      end: 244_800,
      whole: false,
    });
    expect(trimFrames(480_000, 48000, 10, 10)).toEqual({
      start: 475_200,
      end: 480_000,
      whole: false,
    });
    expect(trimFrames(0, 48000, 0, 1)).toEqual({ start: 0, end: 0, whole: true });
  });
});

describe("microphoneOptions", () => {
  it("keeps audio inputs, numbers unlabeled ones and drops duplicate ids", () => {
    const list = microphoneOptions(
      [
        { kind: "audioinput", deviceId: "default", label: "Default - Headset" },
        { kind: "videoinput", deviceId: "cam", label: "Camera" },
        { kind: "audioinput", deviceId: "a1", label: "" },
        { kind: "audioinput", deviceId: "a1", label: "dup" },
        { kind: "audiooutput", deviceId: "spk", label: "Speakers" },
      ],
      "Mic",
    );
    expect(list).toEqual([
      { id: "default", label: "Default - Headset" },
      { id: "a1", label: "Mic 2" },
    ]);
  });
});
