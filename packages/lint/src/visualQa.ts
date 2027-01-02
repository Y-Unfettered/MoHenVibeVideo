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
 * Plan sample times inside [start, end] only. Always includes the exact
 * endpoints (full precision — sub-millisecond ranges must not collapse),
 * steps by `intervalSeconds`, capped at `maxFrames` by widening the step.
 * Invalid input (non-finite or reversed range) yields no samples; callers
 * must treat that as no coverage, never as a pass (see inspectRange).
 * A non-finite/non-positive interval falls back to endpoints-only spacing
 * derived from the cap; a non-finite cap falls back to 120, cap < 2 to 2.
 */
export function planRangeSamples(
  start: number,
  end: number,
  intervalSeconds = 1,
  maxFrames = 120,
): number[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [];
  if (end === start) return [start];
  const cap = Number.isFinite(maxFrames) ? Math.max(2, Math.floor(maxFrames)) : 120;
  const span = end - start;
  const interval =
    Number.isFinite(intervalSeconds) && intervalSeconds > 0 ? intervalSeconds : span;
  const step = Math.max(interval, span / (cap - 1));
  const times: number[] = [start];
  // Interior points by index (no accumulated float drift, no rounding).
  for (let i = 1; times.length < cap - 1; i++) {
    const t = start + i * step;
    if (!(t < end)) break;
    if (t > times[times.length - 1]!) times.push(t);
  }
  times.push(end);
  return [...new Set(times)];
}

function fmtTime(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

export interface FramePixelStats {
  /** False when dimensions are non-finite/non-positive or pixels are short. */
  valid: boolean;
  /** Fraction of fully transparent pixels (alpha 0). */
  transparentRatio: number;
  /** Fraction of fully opaque pixels (alpha 255). */
  opaqueRatio: number;
  /** Fraction of opaque pixels equal to the most common RGB color. */
  dominantColorRatio: number;
  /** Mean per-channel standard deviation of opaque pixels (0 = solid). */
  channelStdDev: number;
  isEmpty: boolean;
  /** Only true when the frame is (near-)fully opaque AND single-color. */
  isSolid: boolean;
  /** Material partial transparency (not empty, not fully opaque). */
  isPartiallyTransparent: boolean;
}

export function analyzeFramePixels(frame: VisualQaFrame): FramePixelStats {
  const { pixels, width, height } = frame;
  const total = width * height;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    !pixels ||
    pixels.length < total * 4
  ) {
    return {
      valid: false,
      transparentRatio: 1,
      opaqueRatio: 0,
      dominantColorRatio: 0,
      channelStdDev: 0,
      isEmpty: false,
      isSolid: false,
      isPartiallyTransparent: false,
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
    if (a < 255) continue; // semi-transparent: neither opaque nor empty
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
  const opaqueRatio = sampled ? opaque / sampled : 0;
  const isEmpty = transparentRatio >= 0.999;
  // A half-transparent frame with one opaque color is NOT a solid frame:
  // solid requires near-full opaque coverage.
  const isSolid =
    !isEmpty && opaqueRatio >= 0.995 && dominantColorRatio >= 0.995 && channelStdDev < 1;
  const isPartiallyTransparent = !isEmpty && opaqueRatio < 0.9;
  return {
    valid: true,
    transparentRatio,
    opaqueRatio,
    dominantColorRatio,
    channelStdDev,
    isEmpty,
    isSolid,
    isPartiallyTransparent,
  };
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
  const base = { time: sample.time, ...(evidencePath ? { evidencePath } : {}) };
  if (
    !Number.isFinite(sample.canvasWidth) ||
    !Number.isFinite(sample.canvasHeight) ||
    sample.canvasWidth <= 0 ||
    sample.canvasHeight <= 0
  ) {
    findings.push({
      ...base,
      rule: "text-sample-invalid",
      severity: "error",
      message: `Text sample at ${base.time}s has invalid canvas dimensions (${sample.canvasWidth}x${sample.canvasHeight}); geometry cannot be verified`,
    });
    return findings;
  }
  for (const box of sample.boxes) {
    if (
      ![box.x, box.y, box.width, box.height].every(Number.isFinite) ||
      box.width < 0 ||
      box.height < 0
    ) {
      findings.push({
        ...base,
        rule: "text-box-invalid",
        severity: "error",
        elementId: box.elementId,
        message: `Text "${box.elementId}" has non-finite or negative geometry at ${base.time}s; it cannot be verified`,
      });
      continue;
    }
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
 * Zero coverage NEVER passes: an invalid range yields `range-invalid`,
 * and a valid range with no in-range frames yields `range-no-coverage`,
 * both severity error.
 */
export function inspectRange(input: InspectRangeInput): VisualQaReport {
  const { start, end } = input;
  const findings: VisualQaFinding[] = [];
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    findings.push({
      rule: "range-invalid",
      severity: "error",
      time: fmtTime(start),
      message: `Invalid inspection range [${start}, ${end}]: bounds must be finite with start <= end; nothing was inspected`,
    });
    return { start: fmtTime(start), end: fmtTime(end), frames: 0, findings };
  }
  const eps = Math.max(1e-9, (end - start) * 1e-9);
  const inRange = (t: number) => Number.isFinite(t) && t >= start - eps && t <= end + eps;
  const frames = (input.frames ?? []).filter((f) => f && inRange(f.time));
  if (frames.length === 0) {
    findings.push({
      rule: "range-no-coverage",
      severity: "error",
      time: start,
      message: `No sampled frames inside selected range [${start}s, ${end}s]; zero coverage cannot pass visual QA`,
    });
  }
  for (const frame of frames) {
    const stats = analyzeFramePixels(frame);
    const evidencePath = safeEvidence(frame.evidencePath);
    const base = {
      time: frame.time,
      ...(evidencePath ? { evidencePath } : {}),
    };
    if (!stats.valid) {
      findings.push({
        ...base,
        rule: "frame-invalid",
        severity: "error",
        message: `Frame at ${base.time}s has invalid dimensions (${frame.width}x${frame.height}) or truncated pixel data; it cannot be verified`,
      });
    } else if (stats.isEmpty) {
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
          : `Solid-color frame at ${base.time}s (${Math.round(stats.dominantColorRatio * 100)}% single color, ${Math.round(stats.opaqueRatio * 100)}% opaque, no content variance)`,
      });
    } else if (stats.isPartiallyTransparent) {
      findings.push({
        ...base,
        rule: "transparent-frame",
        severity: frame.intentionalFade ? "info" : "warning",
        message: `Frame at ${base.time}s is only ${Math.round(stats.opaqueRatio * 100)}% opaque (${Math.round(stats.transparentRatio * 100)}% fully transparent); partial transparency is not a solid frame — verify the intended backdrop/occlusion`,
      });
    }
  }
  for (const sample of input.textSamples ?? []) {
    if (!sample || !inRange(sample.time)) continue;
    findings.push(...inspectTextSample(sample));
  }
  findings.sort((a, b) => a.time - b.time || a.rule.localeCompare(b.rule));
  return { start, end, frames: frames.length, findings };
}
