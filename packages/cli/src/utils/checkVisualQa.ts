/**
 * V22-LONG-B `--visual-qa` wiring for native `check`.
 *
 * Reuses the check pass's own real, unannotated sampled frames
 * (`plainBase64` — never the annotation-overlay overview) plus its existing
 * layout/contrast data (contrast candidates' text boxes, contrast findings'
 * colours), and reports the lint package's deterministic visual-QA contract:
 * `visualQa: { start, end, frames, findings }` in global seconds.
 *
 * Frame times are the native sampled global times (`snapshots.times`,
 * e.g. 3.256s) exactly as sampled — never the one-decimal time embedded in
 * snapshot filenames, which is only an evidence path.
 *
 * Scope is the report scope: `--range` when given, else the whole timeline.
 * Zero sampled frames inside the scope is an error (`range-no-coverage`
 * from `inspectRange`), never a pass. No subjective aesthetic judgment and
 * no vision model: only empty/solid/transparent frames, text geometry, and
 * WCAG contrast facts, each with severity and (when `--snapshots` saved the
 * frame) a safe relative evidence path.
 */
import {
  inspectRange,
  isSafeEvidencePath,
  type VisualQaFrame,
  type VisualQaReport,
  type VisualQaTextBox,
  type VisualQaTextSample,
} from "@hyperframes/lint";
import { parseColorRGBA } from "../commands/contrast-bg.js";
import { framePixels } from "./framePixels.js";
import type { CheckAnchor, CheckContrastFinding, CheckScreenshot } from "./checkTypes.js";

export interface CheckVisualQaInput {
  /** `--range` in global seconds; undefined = whole timeline. */
  range?: [number, number];
  /** Composition duration in seconds (whole-timeline scope end). */
  duration: number;
  /** Sampled frames from the check pass; only `plainBase64` is inspected. */
  screenshots: readonly CheckScreenshot[];
  /** Saved snapshot paths aligned by index with `screenshots` (`--snapshots`). */
  snapshotFiles?: readonly string[];
  /** Existing layout/contrast text boxes from the check pass. */
  contrastCandidates?: readonly CheckAnchor[];
  /** Existing contrast findings, for text foreground/background colours. */
  contrastFindings?: readonly CheckContrastFinding[];
  /** Pixel decoder, injectable for tests. Defaults to the native PNG decoder. */
  decode?: (pngBase64: string) => { width: number; height: number; data: Uint8Array };
}

export function buildCheckVisualQa(input: CheckVisualQaInput): VisualQaReport {
  const start = input.range?.[0] ?? 0;
  const end = input.range?.[1] ?? input.duration;
  const decode = input.decode ?? framePixels;
  const frames: VisualQaFrame[] = [];
  const canvasByTime = new Map<number, { width: number; height: number }>();
  const hasPlainSample = input.screenshots.some(
    (shot) => shot.plainBase64 && shot.time >= start && shot.time <= end,
  );
  input.screenshots.forEach((shot, index) => {
    // Native snapshot paths use Windows separators on Windows. Normalize only
    // safe relative evidence paths, never turn an absolute path into evidence.
    const candidate = input.snapshotFiles?.[index]?.replaceAll("\\", "/");
    const evidencePath =
      candidate && isSafeEvidencePath(candidate) && !candidate.includes(":")
        ? candidate
        : undefined;
    // An annotated frame is not a measurement. If coverage exists but one
    // requested plain frame was lost, record the unverified point as invalid.
    if (!shot.plainBase64) {
      if (hasPlainSample)
        frames.push({
          time: shot.time,
          width: 0,
          height: 0,
          pixels: new Uint8Array(0),
          ...(evidencePath ? { evidencePath } : {}),
        });
      return;
    }
    try {
      const { width, height, data } = decode(shot.plainBase64);
      canvasByTime.set(shot.time, { width, height });
      frames.push({
        time: shot.time,
        width,
        height,
        pixels: data,
        ...(evidencePath ? { evidencePath } : {}),
      });
    } catch {
      // Undecodable sampled frame: report it invalid, never drop it silently.
      frames.push({
        time: shot.time,
        width: 0,
        height: 0,
        pixels: new Uint8Array(0),
        ...(evidencePath ? { evidencePath } : {}),
      });
    }
  });
  return inspectRange({
    start,
    end,
    frames,
    textSamples: textSamples(input, canvasByTime),
  });
}

/** Group the check pass's text boxes by sample time, coloured where the
 * contrast pass measured them. Canvas size comes from the sampled frame at
 * that time; without one the geometry cannot be verified and the sample is
 * left to the frame-coverage error. */
function textSamples(
  input: CheckVisualQaInput,
  canvasByTime: Map<number, { width: number; height: number }>,
): VisualQaTextSample[] {
  type Colour = {
    color?: [number, number, number];
    background?: [number, number, number];
    largeText: boolean;
  };
  const colours = new Map<string, Colour>();
  for (const finding of input.contrastFindings ?? []) {
    const fg = parseColorRGBA(finding.fg);
    const bg = parseColorRGBA(finding.bg);
    colours.set(`${finding.time}\0${finding.selector}`, {
      ...(fg ? { color: [fg[0], fg[1], fg[2]] as [number, number, number] } : {}),
      ...(bg ? { background: [bg[0], bg[1], bg[2]] as [number, number, number] } : {}),
      largeText: finding.large,
    });
  }
  const byTime = new Map<number, VisualQaTextBox[]>();
  for (const candidate of input.contrastCandidates ?? []) {
    const box: VisualQaTextBox = {
      elementId: candidate.selector,
      x: candidate.bbox.x,
      y: candidate.bbox.y,
      width: candidate.bbox.width,
      height: candidate.bbox.height,
      ...colours.get(`${candidate.time}\0${candidate.selector}`),
    };
    const boxes = byTime.get(candidate.time);
    if (boxes) boxes.push(box);
    else byTime.set(candidate.time, [box]);
  }
  const samples: VisualQaTextSample[] = [];
  for (const [time, boxes] of byTime) {
    const canvas = canvasByTime.get(time);
    if (!canvas) continue;
    samples.push({ time, canvasWidth: canvas.width, canvasHeight: canvas.height, boxes });
  }
  return samples;
}

/** Severity tallies for gating: errors fail the check, warnings fail only
 * under `--strict`, info never gates (same rule as the other sections). */
export function visualQaCounts(report: VisualQaReport): {
  errorCount: number;
  warningCount: number;
  infoCount: number;
} {
  return {
    errorCount: report.findings.filter((finding) => finding.severity === "error").length,
    warningCount: report.findings.filter((finding) => finding.severity === "warning").length,
    infoCount: report.findings.filter((finding) => finding.severity === "info").length,
  };
}
