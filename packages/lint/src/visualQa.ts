/**
 * V22-LONG-B visual QA / range inspection (independent helper).
 *
 * Deterministic, dependency-free checks over sampled frames and text boxes
 * supplied by the caller (e.g. native HyperFrames snapshot/check output).
 * This helper does NOT judge subjective aesthetics and does NOT use a vision
 * model: it only reports measurable facts (empty/solid frames, text geometry,
 * WCAG contrast) with timecodes and evidence paths for human review.
 *
 * Contract (CONTRACT V22-LONG, #8): report is
 * `{ start, end, frames, findings }` in global seconds; each finding is
 * `{ rule, severity, message, time, elementId?, evidencePath? }` with a safe
 * relative evidence path. Inspection only covers the selected range.
 */

export type VisualQaSeverity = "error" | "warning" | "info";

export interface VisualQaFinding {
  rule: string;
  severity: VisualQaSeverity;
  message: string;
  /** Global time in seconds. */
  time: number;
  elementId?: string;
  /** Safe relative path to a real screenshot/evidence file. */
  evidencePath?: string;
}

export interface VisualQaReport {
  start: number;
  end: number;
  /** Number of sampled frames inspected inside [start, end]. */
  frames: number;
  findings: VisualQaFinding[];
}

export interface VisualQaFrame {
  /** Global time in seconds. */
  time: number;
  width: number;
  height: number;
  /** RGBA pixels, length width*height*4. */
  pixels: Uint8ClampedArray | Uint8Array;
  evidencePath?: string;
  /**
   * Caller-declared intentional fade (e.g. fade to black at a scene edge).
   * Solid frames during a declared fade are reported as info, not error.
   */
  intentionalFade?: boolean;
}

export interface VisualQaTextBox {
  elementId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Foreground/background as [r,g,b] 0-255, when known. */
  color?: [number, number, number];
  background?: [number, number, number];
  /** Large text (>=24px, or >=18.66px bold) uses the 3:1 WCAG threshold. */
  largeText?: boolean;
}

export interface VisualQaTextSample {
  time: number;
  canvasWidth: number;
  canvasHeight: number;
  boxes: VisualQaTextBox[];
  evidencePath?: string;
}

export const VISUAL_QA_CAPABILITIES = {
  detectable: [
    "empty frames (fully transparent or single-color with no content variance)",
    "solid-color frames outside a declared intentional fade",
    "text boxes extending beyond the canvas",
    "overlapping text boxes",
    "text/background contrast below WCAG AA thresholds",
  ],
  notJudged: [
    "subjective aesthetics, composition quality, or brand fit",
    "whether a solid frame is artistically intended (unless caller declares a fade)",
    "semantic correctness of text or imagery (no vision model is used)",
  ],
} as const;

/** Safe relative evidence path: no absolute, drive, backslash, or traversal. */
export function isSafeEvidencePath(path: string): boolean {
  if (!path || path.length > 512) return false;
  if (path.startsWith("/") || path.startsWith("\\") || /^[a-zA-Z]:/.test(path)) return false;
  if (path.includes("\\") || path.includes("\0")) return false;
  return path.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

function safeEvidence(path: string | undefined): string | undefined {
  return path !== undefined && isSafeEvidencePath(path) ? path : undefined;
}

/**
 * Plan sample times inside [start, end] only. Always includes both ends
 * (when start < end), steps by `intervalSeconds`, capped at `maxFrames`
 * by widening the step. Times are global seconds, rounded to milliseconds.
 */
export function planRangeSamples(
  start: number,
  end: number,
  intervalSeconds = 1,
  maxFrames = 120,
): number[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [];
  if (end === start) return [round3(start)];
  const interval = intervalSeconds > 0 ? intervalSeconds : 1;
  const cap = Math.max(2, Math.floor(maxFrames));
  const span = end - start;
  const step = Math.max(interval, span / (cap - 1));
  const times: number[] = [];
  for (let t = start; t < end - 1e-9 && times.length < cap - 1; t += step) {
    times.push(round3(t));
  }
  times.push(round3(end));
  return times;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export interface FramePixelStats {
  /** Fraction of fully transparent pixels (alpha 0). */
  transparentRatio: number;
  /** Fraction of pixels equal to the most common RGB color (opaque only). */
  dominantColorRatio: number;
  /** Mean per-channel standard deviation of opaque pixels (0 = solid). */
  channelStdDev: number;
  isEmpty: boolean;
  isSolid: boolean;
}

export function analyzeFramePixels(frame: VisualQaFrame): FramePixelStats {
  const { pixels, width, height } = frame;
  const total = width * height;
  if (total <= 0 || pixels.length < total * 4) {
    return {
      transparentRatio: 1,
      dominantColorRatio: 0,
      channelStdDev: 0,
      isEmpty: true,
      isSolid: false,
    };
  }
  // Sample at most ~50k pixels for speed; deterministic stride.
  const stride = Math.max(1, Math.floor(total / 50000));
  let sampled = 0;
  let transparent = 0;
  let opaque = 0;
  const counts = new Map<number, number>();
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumR2 = 0;
  let sumG2 = 0;
  let sumB2 = 0;
  for (let i = 0; i < total; i += stride) {
    const o = i * 4;
    sampled++;
    const a = pixels[o + 3] ?? 0;
    if (a === 0) {
      transparent++;
      continue;
    }
    opaque++;
    const r = pixels[o] ?? 0;
    const g = pixels[o + 1] ?? 0;
    const b = pixels[o + 2] ?? 0;
    const key = (r << 16) | (g << 8) | b;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    sumR += r;
    sumG += g;
    sumB += b;
    sumR2 += r * r;
    sumG2 += g * g;
    sumB2 += b * b;
  }
  const transparentRatio = sampled ? transparent / sampled : 1;
  let dominant = 0;
  for (const c of counts.values()) dominant = Math.max(dominant, c);
  const dominantColorRatio = opaque ? dominant / opaque : 0;
  let channelStdDev = 0;
  if (opaque > 0) {
    const varOf = (sum: number, sum2: number) =>
      Math.max(0, sum2 / opaque - (sum / opaque) * (sum / opaque));
    channelStdDev =
      (Math.sqrt(varOf(sumR, sumR2)) + Math.sqrt(varOf(sumG, sumG2)) + Math.sqrt(varOf(sumB, sumB2))) /
      3;
  }
  const isEmpty = transparentRatio >= 0.999;
  const isSolid = !isEmpty && dominantColorRatio >= 0.995 && channelStdDev < 1;
  return { transparentRatio, dominantColorRatio, channelStdDev, isEmpty, isSolid };
}

/** WCAG 2.x contrast ratio between two sRGB colors (1..21). */
export function contrastRatio(
  fg: [number, number, number],
  bg: [number, number, number],
): number {
  const lum = ([r, g, b]: [number, number, number]) => {
    const lin = (c: number) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const l1 = lum(fg);
  const l2 = lum(bg);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

export function inspectTextSample(sample: VisualQaTextSample): VisualQaFinding[] {
  const findings: VisualQaFinding[] = [];
  const evidencePath = safeEvidence(sample.evidencePath);
  const base = { time: round3(sample.time), ...(evidencePath ? { evidencePath } : {}) };
  for (const box of sample.boxes) {
    const overflow: string[] = [];
    if (box.x < 0) overflow.push(`left ${Math.round(-box.x)}px`);
    if (box.y < 0) overflow.push(`top ${Math.round(-box.y)}px`);
    if (box.x + box.width > sample.canvasWidth)
      overflow.push(`right ${Math.round(box.x + box.width - sample.canvasWidth)}px`);
    if (box.y + box.height > sample.canvasHeight)
      overflow.push(`bottom ${Math.round(box.y + box.height - sample.canvasHeight)}px`);
    if (overflow.length > 0) {
      findings.push({
        ...base,
        rule: "text-out-of-bounds",
        severity: "error",
        elementId: box.elementId,
        message: `Text "${box.elementId}" extends beyond canvas (${overflow.join(", ")}) at ${base.time}s`,
      });
    }
    if (box.color && box.background) {
      const ratio = contrastRatio(box.color, box.background);
      const threshold = box.largeText ? 3 : 4.5;
      if (ratio < threshold) {
        findings.push({
          ...base,
          rule: "text-contrast",
          severity: "warning",
          elementId: box.elementId,
          message: `Text "${box.elementId}" contrast ${ratio.toFixed(2)}:1 is below WCAG AA ${threshold}:1 at ${base.time}s`,
        });
      }
    }
  }
  for (let i = 0; i < sample.boxes.length; i++) {
    for (let j = i + 1; j < sample.boxes.length; j++) {
      const a = sample.boxes[i];
      const b = sample.boxes[j];
      if (!a || !b) continue;
      const overlapW = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapH = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (overlapW <= 0 || overlapH <= 0) continue;
      const overlapArea = overlapW * overlapH;
      const smaller = Math.min(a.width * a.height, b.width * b.height);
      if (smaller > 0 && overlapArea / smaller >= 0.1) {
        findings.push({
          ...base,
          rule: "text-overlap",
          severity: "warning",
          elementId: a.elementId,
          message: `Text "${a.elementId}" overlaps "${b.elementId}" by ${Math.round((overlapArea / smaller) * 100)}% of the smaller box at ${base.time}s`,
        });
      }
    }
  }
  return findings;
}

export interface InspectRangeInput {
  start: number;
  end: number;
  frames: VisualQaFrame[];
  textSamples?: VisualQaTextSample[];
}

/**
 * Inspect only frames/text samples whose global time lies in [start, end].
 * Out-of-range inputs are ignored (never reported), per the range contract.
 */
export function inspectRange(input: InspectRangeInput): VisualQaReport {
  const { start, end } = input;
  const findings: VisualQaFinding[] = [];
  const inRange = (t: number) => t >= start - 1e-9 && t <= end + 1e-9;
  const frames = input.frames.filter((f) => inRange(f.time));
  for (const frame of frames) {
    const stats = analyzeFramePixels(frame);
    const evidencePath = safeEvidence(frame.evidencePath);
    const base = {
      time: round3(frame.time),
      ...(evidencePath ? { evidencePath } : {}),
    };
    if (stats.isEmpty) {
      findings.push({
        ...base,
        rule: "empty-frame",
        severity: frame.intentionalFade ? "info" : "error",
        message: frame.intentionalFade
          ? `Empty frame at ${base.time}s during declared intentional fade`
          : `Empty (fully transparent) frame at ${base.time}s`,
      });
    } else if (stats.isSolid) {
      findings.push({
        ...base,
        rule: "solid-frame",
        severity: frame.intentionalFade ? "info" : "error",
        message: frame.intentionalFade
          ? `Solid-color frame at ${base.time}s during declared intentional fade`
          : `Solid-color frame at ${base.time}s (${Math.round(stats.dominantColorRatio * 100)}% single color, no content variance)`,
      });
    }
  }
  for (const sample of input.textSamples ?? []) {
    if (!inRange(sample.time)) continue;
    findings.push(...inspectTextSample(sample));
  }
  findings.sort((a, b) => a.time - b.time || a.rule.localeCompare(b.rule));
  return { start: round3(start), end: round3(end), frames: frames.length, findings };
}
