import { describe, expect, it } from "vitest";
import { buildCheckVisualQa, visualQaCounts } from "./checkVisualQa.js";
import type { CheckAnchor, CheckScreenshot } from "./checkTypes.js";

/** Solid-colour frame decoder keyed by the fake base64 payload. */
function decodeSolid(colour: [number, number, number, number]) {
  return () => {
    const data = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i++) data.set(colour, i * 4);
    return { width: 4, height: 4, data };
  };
}

/** Half-transparent, half single-colour frame (not solid, not empty). */
function decodeHalfTransparent() {
  const data = new Uint8Array(4 * 4 * 4);
  for (let i = 8; i < 16; i++) data.set([10, 20, 30, 255], i * 4);
  return { width: 4, height: 4, data };
}

/** Varied-content frame: every pixel a different colour. */
function decodeVaried() {
  const data = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) data.set([i * 16, 255 - i * 16, i * 8, 255], i * 4);
  return { width: 4, height: 4, data };
}

const shot = (time: number, plainBase64?: string): CheckScreenshot => ({
  time,
  pngBase64: "annotated",
  plainBase64,
});

describe("buildCheckVisualQa", () => {
  it("reports the contract shape scoped to --range, ignoring out-of-range frames", () => {
    const report = buildCheckVisualQa({
      range: [1, 5],
      duration: 9,
      screenshots: [shot(0.5, "a"), shot(3, "b"), shot(8, "c")],
      snapshotFiles: ["snapshots/frame-00-at-0.5s.png", "snapshots/frame-01-at-3.0s.png", "x.png"],
      decode: decodeSolid([0, 0, 0, 255]),
    });
    expect(report).toMatchObject({ start: 1, end: 5, frames: 1 });
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      rule: "solid-frame",
      severity: "error",
      time: 3,
      evidencePath: "snapshots/frame-01-at-3.0s.png",
    });
  });

  it("keeps exact global sample times, never the one-decimal filename time", () => {
    // Dot's real-device run: native snapshots.times are exact (3.256, …)
    // while evidence filenames carry one decimal (at-3.3s). Findings must
    // report the exact sampled time; the filename is only evidencePath.
    const times = [3.256, 3.878, 4.5, 5.122, 5.744];
    const report = buildCheckVisualQa({
      range: [3.1, 5.9],
      duration: 9,
      screenshots: times.map((time) => shot(time, "a")),
      snapshotFiles: times.map(
        (time, index) =>
          `snapshots/frame-${String(index).padStart(2, "0")}-at-${time.toFixed(1)}s.png`,
      ),
      decode: decodeSolid([0, 0, 0, 255]),
    });
    expect(report.frames).toBe(5);
    expect(report.findings.map((finding) => finding.time)).toEqual(times);
    expect(report.findings.map((finding) => finding.evidencePath)).toEqual([
      "snapshots/frame-00-at-3.3s.png",
      "snapshots/frame-01-at-3.9s.png",
      "snapshots/frame-02-at-4.5s.png",
      "snapshots/frame-03-at-5.1s.png",
      "snapshots/frame-04-at-5.7s.png",
    ]);
    expect(report.findings.every((finding) => finding.severity === "error")).toBe(true);
  });

  it("never passes with zero coverage: no plain frames in scope is an error", () => {
    const noShots = buildCheckVisualQa({ duration: 9, screenshots: [], decode: decodeVaried });
    expect(noShots).toMatchObject({ start: 0, end: 9, frames: 0 });
    expect(noShots.findings[0]).toMatchObject({ rule: "range-no-coverage", severity: "error" });

    // Annotated-only frames are not measurement input.
    const annotatedOnly = buildCheckVisualQa({
      range: [1, 2],
      duration: 9,
      screenshots: [shot(1.5)],
      decode: decodeVaried,
    });
    expect(annotatedOnly.frames).toBe(0);
    expect(annotatedOnly.findings[0]?.rule).toBe("range-no-coverage");
  });

  it("normalizes Windows evidence paths and never passes a partially missing plain frame", () => {
    const report = buildCheckVisualQa({
      duration: 4,
      screenshots: [shot(1, "a"), shot(2)],
      snapshotFiles: [
        ".hyperframes\\artifacts\\snapshots\\frame-0-at-1s.png",
        ".hyperframes\\artifacts\\snapshots\\frame-1-at-2s.png",
      ],
      decode: decodeVaried,
    });
    expect(report.frames).toBe(2);
    expect(report.findings).toEqual([
      expect.objectContaining({
        rule: "frame-invalid",
        severity: "error",
        time: 2,
        evidencePath: ".hyperframes/artifacts/snapshots/frame-1-at-2s.png",
      }),
    ]);
    const absolute = buildCheckVisualQa({
      duration: 2,
      screenshots: [shot(1, "a")],
      snapshotFiles: ["C:\\private\\x.png"],
      decode: decodeSolid([0, 0, 0, 255]),
    });
    expect(absolute.findings[0]?.evidencePath).toBeUndefined();
  });
  it("keeps warning/info distinct from errors", () => {
    const half = buildCheckVisualQa({
      duration: 4,
      screenshots: [shot(2, "a")],
      decode: decodeHalfTransparent,
    });
    expect(half.findings[0]).toMatchObject({ rule: "transparent-frame", severity: "warning" });
    expect(visualQaCounts(half)).toEqual({ errorCount: 0, warningCount: 1, infoCount: 0 });

    const clean = buildCheckVisualQa({
      duration: 4,
      screenshots: [shot(2, "a")],
      decode: decodeVaried,
    });
    expect(clean.findings).toEqual([]);
    expect(visualQaCounts(clean)).toEqual({ errorCount: 0, warningCount: 0, infoCount: 0 });
  });

  it("an undecodable sampled frame is frame-invalid, not dropped", () => {
    const report = buildCheckVisualQa({
      duration: 4,
      screenshots: [shot(2, "broken")],
      decode: () => {
        throw new Error("bad png");
      },
    });
    expect(report.frames).toBe(1);
    expect(report.findings[0]).toMatchObject({ rule: "frame-invalid", severity: "error" });
  });

  it("reuses contrast candidates/findings as text geometry and colour", () => {
    const candidate: CheckAnchor = {
      selector: "#title",
      dataAttributes: {},
      sourceFile: "index.html",
      bbox: { x: 3, y: 0, width: 4, height: 2 },
      time: 2,
    };
    const report = buildCheckVisualQa({
      duration: 4,
      screenshots: [shot(2, "a")],
      contrastCandidates: [candidate],
      contrastFindings: [
        {
          ...candidate,
          code: "contrast_aa_failure",
          severity: "error",
          message: "low",
          text: "Title",
          fg: "rgb(120,120,120)",
          bg: "rgb(130,130,130)",
          ratio: 1.1,
          requiredRatio: 4.5,
          suggestedColor: "rgb(0,0,0)",
          large: false,
        },
      ],
      decode: decodeVaried,
    });
    const rules = report.findings.map((finding) => [finding.rule, finding.severity]);
    expect(rules).toContainEqual(["text-out-of-bounds", "error"]);
    expect(rules).toContainEqual(["text-contrast", "warning"]);
    expect(report.findings.every((finding) => finding.elementId === "#title")).toBe(true);
  });
});
