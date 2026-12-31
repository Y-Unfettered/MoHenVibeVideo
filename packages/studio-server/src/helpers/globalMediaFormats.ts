import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { findFfBinary } from "@hyperframes/parsers/ff-binaries";
import { mediaInputArgs } from "./mediaExtensions.js";

const FORMATS = {
  png: { type: "image", mimeType: "image/png" },
  svg: { type: "image", mimeType: "image/svg+xml" },
  jpg: { type: "image", mimeType: "image/jpeg" },
  webp: { type: "image", mimeType: "image/webp" },
  mp4: { type: "video", mimeType: "video/mp4" },
  webm: { type: "video", mimeType: "video/webm" },
  mp3: { type: "audio", mimeType: "audio/mpeg" },
  wav: { type: "audio", mimeType: "audio/wav" },
} as const;
export type GlobalAssetFormat = keyof typeof FORMATS;
export interface GlobalMediaFacts {
  type: "image" | "video" | "audio";
  mimeType: string;
  durationSeconds?: number;
}

export function globalAssetFormat(name: string): GlobalAssetFormat | null {
  const ext = extname(name).toLowerCase().slice(1);
  const canonical = ext === "jpeg" ? "jpg" : ext;
  return Object.prototype.hasOwnProperty.call(FORMATS, canonical)
    ? (canonical as GlobalAssetFormat)
    : null;
}

export const formatFacts = (format: GlobalAssetFormat): GlobalMediaFacts => FORMATS[format];
export const needsMediaProbe = (format: GlobalAssetFormat) => format !== "png" && format !== "svg";

function validWebp(bytes: Buffer): boolean {
  if (
    bytes.length < 20 ||
    bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.toString("ascii", 8, 12) !== "WEBP" ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  )
    return false;
  let image = false;
  for (let at = 12; at < bytes.length; ) {
    if (at + 8 > bytes.length) return false;
    const kind = bytes.toString("ascii", at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    const next = at + 8 + size + (size & 1);
    if (next > bytes.length || kind === "ANIM" || kind === "ANMF") return false;
    if (kind === "VP8X" && (size !== 10 || (bytes.readUInt8(at + 8) & 2) !== 0)) return false;
    if (kind === "VP8 " || kind === "VP8L") {
      if (image) return false;
      image = true;
    }
    at = next;
  }
  return image;
}

// EBML IDs retain their length marker; sizes remove it. Header fields are
// bounded; top-level Segment sizes additionally need full 8-byte precision.
function ebmlInteger(
  bytes: Buffer,
  at: number,
  id: boolean,
): { value: number; next: number } | null {
  if (at >= bytes.length) return null;
  const first = bytes.readUInt8(at);
  let mask = 128,
    length = 1;
  while (mask && !(first & mask)) {
    mask >>= 1;
    length++;
  }
  if (!mask || length > (id ? 4 : 6) || at + length > bytes.length) return null;
  let value = id ? first : first & (mask - 1);
  for (let i = 1; i < length; i++) value = value * 256 + bytes.readUInt8(at + i);
  return { value, next: at + length };
}
function ebmlSize(
  bytes: Buffer,
  at: number,
): { value: bigint; unknown: boolean; next: number } | null {
  if (at >= bytes.length) return null;
  const first = bytes.readUInt8(at);
  let mask = 128,
    length = 1;
  while (mask && !(first & mask)) {
    mask >>= 1;
    length++;
  }
  if (!mask || length > 8 || at + length > bytes.length) return null;
  let value = BigInt(first & (mask - 1));
  for (let i = 1; i < length; i++) value = value * 256n + BigInt(bytes.readUInt8(at + i));
  return { value, unknown: value === (1n << BigInt(7 * length)) - 1n, next: at + length };
}
function validWebm(bytes: Buffer): boolean {
  if (bytes.length < 12 || bytes.readUInt32BE(0) !== 0x1a45dfa3) return false;
  const header = ebmlInteger(bytes, 4, false);
  if (!header || header.value > 4096 || header.next + header.value > bytes.length) return false;
  const end = header.next + header.value;
  let webm = false;
  for (let at = header.next; at < end; ) {
    const id = ebmlInteger(bytes, at, true);
    if (!id) return false;
    const size = ebmlInteger(bytes, id.next, false);
    if (!size || size.next + size.value > end) return false;
    if (id.value === 0x4282) {
      if (webm || bytes.toString("ascii", size.next, size.next + size.value) !== "webm")
        return false;
      webm = true;
    }
    at = size.next + size.value;
  }
  if (!webm) return false;
  // A seekable WebM declares the Segment byte length. FFmpeg can otherwise
  // accept a truncated file after decoding only its first frame. Streaming
  // WebM (including MediaRecorder) legitimately uses the all-ones sentinel.
  let segment = false;
  for (let at = end; at < bytes.length; ) {
    const id = ebmlInteger(bytes, at, true);
    if (!id) return false;
    const size = ebmlSize(bytes, id.next);
    if (!size) return false;
    if (id.value === 0x18538067) {
      if (segment || size.next === bytes.length || size.value === 0n) return false;
      segment = true;
      if (size.unknown) return true;
    } else if (size.unknown || (id.value !== 0xec && id.value !== 0xbf)) return false;
    if (size.value > BigInt(bytes.length - size.next)) return false;
    at = size.next + Number(size.value);
  }
  return segment;
}

interface Mp4Atom {
  kind: string;
  payload: number;
  end: number;
}
function mp4Atom(bytes: Buffer, at: number, limit: number): Mp4Atom | null {
  if (at + 8 > limit) return null;
  const kind = bytes.toString("ascii", at + 4, at + 8);
  let size = bytes.readUInt32BE(at),
    header = 8;
  if (size === 1) {
    if (at + 16 > limit) return null;
    const large = bytes.readBigUInt64BE(at + 8);
    if (large > BigInt(limit - at)) return null;
    size = Number(large);
    header = 16;
  } else if (size === 0) size = limit - at;
  if (size < header || at + size > limit) return null;
  return { kind, payload: at + header, end: at + size };
}

function localDataReferences(bytes: Buffer, atom: Mp4Atom): boolean {
  if (atom.payload + 8 > atom.end || bytes.readUInt32BE(atom.payload) !== 0) return false;
  const count = bytes.readUInt32BE(atom.payload + 4);
  if (!count || count > 1024) return false;
  let at = atom.payload + 8;
  for (let i = 0; i < count; i++) {
    const entry = mp4Atom(bytes, at, atom.end);
    // Only ISO BMFF's in-file URL reference (version=0, self-contained flag=1)
    // is supported. Never permit external URLs, paths, aliases or URN data.
    if (
      !entry ||
      entry.kind !== "url " ||
      entry.payload + 4 !== entry.end ||
      bytes.readUInt32BE(entry.payload) !== 1
    )
      return false;
    at = entry.end;
  }
  return at === atom.end;
}

const MP4_REFERENCE_CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "dinf"]);
function localTrackReferences(bytes: Buffer, start: number, end: number, depth = 0): boolean {
  if (depth > 8) return false;
  for (let at = start; at < end; ) {
    const atom = mp4Atom(bytes, at, end);
    if (!atom) return false;
    if (atom.kind === "dref" && !localDataReferences(bytes, atom)) return false;
    if (
      MP4_REFERENCE_CONTAINERS.has(atom.kind) &&
      !localTrackReferences(bytes, atom.payload, atom.end, depth + 1)
    )
      return false;
    at = atom.end;
  }
  return true;
}

function validMp4(bytes: Buffer): boolean {
  let ftyp = false,
    movie = false,
    media = false;
  for (let at = 0; at < bytes.length; ) {
    const atom = mp4Atom(bytes, at, bytes.length);
    if (!atom) return false;
    const { kind, payload, end } = atom;
    if (!ftyp && !["ftyp", "free", "skip", "wide"].includes(kind)) return false;
    if (kind === "ftyp") {
      if (ftyp || end - payload < 8 || (end - payload - 8) % 4) return false;
      const brand = bytes.toString("ascii", payload, payload + 4);
      if (brand === "qt  " || brand === "M4A ") return false;
      ftyp = true;
    }
    if (kind === "moov") {
      if (movie || !localTrackReferences(bytes, payload, end)) return false;
      movie = true;
    }
    if (kind === "mdat" && end > payload) media = true;
    at = end;
  }
  return ftyp && movie && media;
}

/** Cheap, deterministic signature/container check, also performed on cached
 * verified bytes before serving them with a media MIME type. */
export function mediaContainerMatches(format: GlobalAssetFormat, bytes: Buffer): boolean {
  switch (format) {
    case "jpg":
      return (
        bytes.length >= 4 &&
        bytes.readUInt16BE(0) === 0xffd8 &&
        bytes.readUInt16BE(bytes.length - 2) === 0xffd9
      );
    case "webp":
      return validWebp(bytes);
    case "mp4":
      return validMp4(bytes);
    case "webm":
      return validWebm(bytes);
    case "mp3":
      return (
        bytes.length >= 4 &&
        (bytes.toString("ascii", 0, 3) === "ID3" ||
          (bytes.readUInt8(0) === 255 && (bytes.readUInt8(1) & 0xe0) === 0xe0))
      );
    case "wav":
      return (
        bytes.length >= 12 &&
        bytes.toString("ascii", 0, 4) === "RIFF" &&
        bytes.toString("ascii", 8, 12) === "WAVE" &&
        bytes.readUInt32LE(4) + 8 === bytes.length
      );
    default:
      return false;
  }
}

const DEMUXER: Partial<Record<GlobalAssetFormat, string>> = {
  jpg: "jpeg_pipe",
  webp: "webp_pipe",
  mp4: "mov",
  webm: "matroska",
  mp3: "mp3",
  wav: "wav",
};
interface StreamFacts {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  channels?: number;
  sample_rate?: string;
  disposition?: { attached_pic?: number };
}
interface ProbeResult {
  format?: { format_name?: string; duration?: string };
  streams?: StreamFacts[];
}

export class MediaProbeUnavailable extends Error {}

/** Bounded process with controlled stdin and output. No shell, no user
 * filename argument, and decoder/probe timeout always kills the child. */
async function runBinary(binary: string, args: string[], input?: Buffer): Promise<string | null> {
  return new Promise((resolvePromise) => {
    const child = spawn(binary, args, {
      windowsHide: true,
      stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
    });
    const output: Buffer[] = [];
    let size = 0,
      done = false,
      stderrError = false;
    const finish = (result: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolvePromise(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(null);
    }, 12_000);
    child.stdout?.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 256 * 1024) {
        child.kill("SIGKILL");
        finish(null);
      } else output.push(chunk);
    });
    // Both callers use -v error: an error-level diagnostic is not a valid
    // partial decode even if the subprocess exits zero. Drain without retaining it.
    child.stderr?.on("data", (chunk: Buffer) => {
      if (chunk.length) stderrError = true;
    });
    child.on("error", () => finish(null));
    child.on("close", (code) =>
      finish(code === 0 && !stderrError ? Buffer.concat(output).toString("utf8") : null),
    );
    child.stdin?.on("error", () => {
      /* Decoder may close stdin after its first sample. */
    });
    // Buffer input can remain backpressured during a metadata-only read.
    if (input) child.stdin?.end(input);
  });
}

function withinDimensions(stream: StreamFacts): boolean {
  const { width, height } = stream;
  return (
    !!width &&
    !!height &&
    width > 0 &&
    height > 0 &&
    width <= 16384 &&
    height <= 16384 &&
    width * height <= 64 * 1024 * 1024
  );
}
const indexOf = (stream: StreamFacts) =>
  Number.isSafeInteger(stream.index) && stream.index! >= 0 ? stream.index! : null;

function selectStreams(format: GlobalAssetFormat, probe: ProbeResult): StreamFacts[] | null {
  const all = probe.streams;
  if (!Array.isArray(all) || all.length > 16 || !probe.format?.format_name) return null;
  const formats = probe.format.format_name.split(",");
  if (!formats.includes(DEMUXER[format]!) && !(format === "mp4" && formats.includes("mov")))
    return null;
  const video = all.filter((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = all.filter((s) => s.codec_type === "audio");
  const selected = formatFacts(format).type === "audio" ? audio : [...video, ...audio];
  if (selected.some((s) => indexOf(s) === null)) return null;
  if (
    audio.some(
      (s) =>
        !s.channels ||
        s.channels > 8 ||
        !Number.isFinite(Number(s.sample_rate)) ||
        Number(s.sample_rate) <= 0 ||
        Number(s.sample_rate) > 192000,
    )
  )
    return null;
  if (format === "jpg" || format === "webp") {
    return video.length === 1 &&
      audio.length === 0 &&
      all.length === 1 &&
      video[0]!.codec_name === (format === "jpg" ? "mjpeg" : "webp") &&
      withinDimensions(video[0]!)
      ? video
      : null;
  }
  if (format === "mp3" || format === "wav") {
    if (video.length || audio.length !== 1) return null;
    const codec = audio[0]!.codec_name ?? "";
    return (format === "mp3" ? codec === "mp3" : codec === "pcm_s16le") ? audio : null;
  }
  const videoCodecs = format === "mp4" ? ["h264"] : ["vp8", "vp9"];
  const audioCodecs = format === "mp4" ? ["aac"] : ["opus", "vorbis"];
  return video.length === 1 &&
    withinDimensions(video[0]!) &&
    videoCodecs.includes(video[0]!.codec_name ?? "") &&
    audio.every((s) => audioCodecs.includes(s.codec_name ?? ""))
    ? selected
    : null;
}

async function probeMedia(
  format: GlobalAssetFormat,
  bytes: Buffer,
): Promise<GlobalMediaFacts | null> {
  if (!mediaContainerMatches(format, bytes)) return null;
  const ffprobe = findFfBinary("ffprobe"),
    ffmpeg = findFfBinary("ffmpeg");
  if (!ffprobe || !ffmpeg)
    throw new MediaProbeUnavailable("FFmpeg and FFprobe are required for this format");
  const demuxer = DEMUXER[format];
  if (!demuxer) return null;
  // Decode all non-MP4 formats via pipe-only protocol. MP4 needs seeking
  // for ordinary non-faststart files; reference movies/drefs and absolute
  // paths are explicitly disabled. A forced WAV/MP3 demuxer cannot reference
  // another input and needs a seekable file for actual duration; probe the
  // exact bytes in our private temp file, then decode audio via pipe-only.
  let temp: string | undefined;
  try {
    let input = "pipe:0";
    let inputFlags = ["-protocol_whitelist", "pipe", "-format_whitelist", demuxer, "-f", demuxer];
    let stdin: Buffer | undefined = bytes;
    let probeInput = input;
    let probeFlags = inputFlags;
    let probeStdin: Buffer | undefined = stdin;
    if (format === "mp4" || format === "wav" || format === "mp3") {
      temp = await mkdtemp(join(tmpdir(), "mohen-media-check-"));
      const file = join(temp, `input.${format}`);
      await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
      probeInput = file;
      probeFlags = [...mediaInputArgs(file), "-format_whitelist", demuxer, "-f", demuxer];
      probeStdin = undefined;
      if (format === "mp4") {
        probeFlags.push("-enable_drefs", "0", "-use_absolute_path", "0");
        input = probeInput;
        inputFlags = probeFlags;
        stdin = undefined;
      }
    }
    const stdout = await runBinary(
      ffprobe,
      [
        "-v",
        "error",
        "-max_alloc",
        "134217728",
        ...probeFlags,
        "-i",
        probeInput,
        "-show_entries",
        "format=format_name,duration:stream=index,codec_type,codec_name,width,height,duration,channels,sample_rate:stream_disposition=attached_pic",
        "-of",
        "json",
      ],
      probeStdin,
    );
    if (!stdout) return null;
    let probe: ProbeResult;
    try {
      probe = JSON.parse(stdout);
    } catch {
      return null;
    }
    const selected = selectStreams(format, probe);
    if (!selected) return null;
    // A reported stream is insufficient: actually decode one image/video
    // frame or a short audio sample. No output artifact, no partial playback.
    for (const stream of selected) {
      const result = await runBinary(
        ffmpeg,
        [
          "-v",
          "error",
          "-xerror",
          "-err_detect",
          "explode",
          "-nostdin",
          "-threads",
          "1",
          "-max_alloc",
          "134217728",
          ...inputFlags,
          "-i",
          input,
          "-map",
          `0:${stream.index}`,
          ...(stream.codec_type === "video" ? ["-frames:v", "1", "-an"] : ["-t", "0.25", "-vn"]),
          "-sn",
          "-dn",
          "-threads",
          "1",
          "-progress",
          "pipe:1",
          "-nostats",
          "-f",
          "null",
          "-",
        ],
        stdin,
      );
      if (
        !result ||
        (stream.codec_type === "video"
          ? !/^frame=[1-9]\d*$/m.test(result)
          : !/^out_time_us=[1-9]\d*$/m.test(result))
      )
        return null;
    }
    const duration = [probe.format?.duration, ...selected.map((s) => s.duration)]
      .map(Number)
      .find((n) => Number.isFinite(n) && n > 0);
    return {
      ...formatFacts(format),
      ...(formatFacts(format).type !== "image" && duration ? { durationSeconds: duration } : {}),
    };
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
  }
}

// Cache successful *and failed* immutable content probes for this process.
// Managed files also persist facts with the digest; listing never runs a
// media decoder for managed entries. Legacy listing uses a bounded cold budget.
const MAX_PROBE_CACHE = 256;
const cached = new Map<string, Promise<GlobalMediaFacts | null>>();
let active = 0;
const waiting: Array<() => void> = [];
async function limitedProbe(format: GlobalAssetFormat, bytes: Buffer) {
  if (active < 2) active++;
  else await new Promise<void>((resolvePromise) => waiting.push(resolvePromise));
  try {
    return await probeMedia(format, bytes);
  } finally {
    const next = waiting.shift();
    if (next)
      next(); // transfer this slot before any later caller can take it
    else active--;
  }
}
const keyFor = (format: GlobalAssetFormat, sha: string) => `${format}:${sha}`;
export function hasCachedMediaProbe(format: GlobalAssetFormat, sha: string): boolean {
  return cached.has(keyFor(format, sha));
}
export function verifiedMediaFacts(
  format: GlobalAssetFormat,
  sha: string,
  bytes: Buffer,
): Promise<GlobalMediaFacts | null> {
  const key = keyFor(format, sha);
  const found = cached.get(key);
  if (found) return found;
  if (cached.size >= MAX_PROBE_CACHE) cached.delete(cached.keys().next().value!);
  const result = limitedProbe(format, bytes).catch((error) => {
    cached.delete(key);
    throw error;
  });
  cached.set(key, result);
  return result;
}
