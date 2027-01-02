/**
 * Adapter from native HyperFrames snapshot/check output to visual QA frames.
 *
 * Native snapshot writes stills named `frame-<index>-at-<seconds>s.png`
 * (check --snapshots uses the same scheme under `snapshots/`); `--keep`
 * writes `at-<seconds>s.png`. This module only parses that naming contract
 * and pairs each still with its global time — pixel decoding is injected by
 * the caller (browser canvas, ffmpeg rawvideo, sharp, ...), so the lint
 * package stays dependency-free.
 */
import type { VisualQaFrame } from "./visualQa.js";

export interface SnapshotStill {
  /** File name or safe relative path as produced by snapshot/check. */
  path: string;
  /** Global time in seconds parsed from the file name. */
  time: number;
}

const STILL_RE = /(?:^|\/)(?:frame-\d+-|ref-(?:\d+-)?)?at-(\d+(?:\.\d+)?)s\.png$/i;

/** Parse one snapshot still path; null when it is not a timed still. */
export function parseSnapshotStill(path: string): SnapshotStill | null {
  if (typeof path !== "string" || path.includes("\\") || path.includes("\0")) return null;
  const m = STILL_RE.exec(path);
  if (!m) return null;
  const time = Number(m[1]);
  if (!Number.isFinite(time) || time < 0) return null;
  return { path, time };
}

/** Parse a directory listing, keeping only timed stills, sorted by time. */
export function parseSnapshotStills(paths: readonly string[]): SnapshotStill[] {
  const stills: SnapshotStill[] = [];
  const seen = new Set<string>();
  for (const p of paths ?? []) {
    const still = parseSnapshotStill(p);
    if (!still || seen.has(still.path)) continue;
    seen.add(still.path);
    stills.push(still);
  }
  return stills.sort((a, b) => a.time - b.time || a.path.localeCompare(b.path));
}

export interface DecodedStill {
  width: number;
  height: number;
  pixels: Uint8ClampedArray | Uint8Array;
}

/**
 * Build visual QA frames for the selected range from snapshot stills.
 * Stills outside [start, end] are never decoded or reported. A still the
 * decoder cannot read becomes an invalid frame (inspectRange reports
 * `frame-invalid`) instead of being silently dropped — dropping it could
 * turn zero coverage into a false pass.
 */
export async function framesFromSnapshotStills(
  stills: readonly SnapshotStill[],
  range: { start: number; end: number },
  decode: (still: SnapshotStill) => Promise<DecodedStill | null>,
): Promise<VisualQaFrame[]> {
  const frames: VisualQaFrame[] = [];
  for (const still of stills ?? []) {
    if (!Number.isFinite(still.time) || still.time < range.start || still.time > range.end) {
      continue;
    }
    let decoded: DecodedStill | null = null;
    try {
      decoded = await decode(still);
    } catch {
      decoded = null;
    }
    if (decoded) {
      frames.push({
        time: still.time,
        width: decoded.width,
        height: decoded.height,
        pixels: decoded.pixels,
        evidencePath: still.path,
      });
    } else {
      frames.push({
        time: still.time,
        width: 0,
        height: 0,
        pixels: new Uint8Array(0),
        evidencePath: still.path,
      });
    }
  }
  return frames.sort((a, b) => a.time - b.time);
}
