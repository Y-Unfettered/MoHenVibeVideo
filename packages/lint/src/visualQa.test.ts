import { describe, it, expect } from "vitest";
import {
  analyzeFramePixels,
  contrastRatio,
  inspectRange,
  isSafeEvidencePath,
  planRangeSamples,
  type VisualQaFrame,
} from "./visualQa.js";

function frame(
  time: number,
  fill: (x: number, y: number) => [number, number, number, number],
  extra: Partial<VisualQaFrame> = {},
): VisualQaFrame {
  const width = 64;
  const height = 36;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = fill(x, y);
      const o = (y * width + x) * 4;
      pixels[o] = r;
      pixels[o + 1] = g;
      pixels[o + 2] = b;
      pixels[o + 3] = a;
    }
  }
  return { time, width, height, pixels, ...extra };
}

const content = (t: number, extra: Partial<VisualQaFrame> = {}) =>
  frame(t, (x, y) => [(x * 4) % 256, (y * 7) % 256, 128, 255], extra);
const solidBlack = (t: number, extra: Partial<VisualQaFrame> = {}) =>
  frame(t, () => [0, 0, 0, 255], extra);
const transparent = (t: number) => frame(t, () => [0, 0, 0, 0]);

describe("planRangeSamples", () => {
  it("only samples inside the selected range and includes both ends", () => {
    const times = planRangeSamples(10, 14, 1);
    expect(times).toEqual([10, 11, 12, 13, 14]);
    expect(Math.min(...times)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...times)).toBeLessThanOrEqual(14);
  });
  it("caps frame count by widening the step", () => {
    const times = planRangeSamples(0, 600, 1, 61);
    expect(times.length).toBeLessThanOrEqual(61);
    expect(times[0]).toBe(0);
    expect(times[times.length - 1]).toBe(600);
  });
  it("handles degenerate ranges", () => {
    expect(planRangeSamples(5, 5)).toEqual([5]);
    expect(planRangeSamples(5, 4)).toEqual([]);
  });
});

describe("analyzeFramePixels", () => {
  it("detects empty, solid, and content frames", () => {
    expect(analyzeFramePixels(transparent(0)).isEmpty).toBe(true);
    expect(analyzeFramePixels(solidBlack(0)).isSolid).toBe(true);
    const c = analyzeFramePixels(content(0));
    expect(c.isEmpty).toBe(false);
    expect(c.isSolid).toBe(false);
  });
});

describe("inspectRange", () => {
  it("reports injected empty/solid frames only inside the range", () => {
    const report = inspectRange({
      start: 10,
      end: 14,
      frames: [
        solidBlack(9), // out of range: must be ignored
        content(10),
        solidBlack(11, { evidencePath: "qa/frame-11.png" }),
        transparent(12),
        content(14),
        solidBlack(15), // out of range
      ],
    });
    expect(report).toMatchObject({ start: 10, end: 14, frames: 4 });
    expect(report.findings.map((f) => [f.rule, f.time, f.severity])).toEqual([
      ["solid-frame", 11, "error"],
      ["empty-frame", 12, "error"],
    ]);
    expect(report.findings[0]?.evidencePath).toBe("qa/frame-11.png");
  });

  it("downgrades solid frames during a declared intentional fade to info", () => {
    const report = inspectRange({
      start: 0,
      end: 2,
      frames: [content(0), solidBlack(1, { intentionalFade: true }), content(2)],
    });
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ rule: "solid-frame", severity: "info" });
  });

  it("passes a clean range with no findings", () => {
    const report = inspectRange({ start: 0, end: 2, frames: [content(0), content(1), content(2)] });
    expect(report.findings).toEqual([]);
    expect(report.frames).toBe(3);
  });

  it("drops unsafe evidence paths", () => {
    const report = inspectRange({
      start: 0,
      end: 1,
      frames: [solidBlack(0, { evidencePath: "../secret.png" })],
    });
    expect(report.findings[0]?.evidencePath).toBeUndefined();
    expect(isSafeEvidencePath("qa/frame-1.png")).toBe(true);
    expect(isSafeEvidencePath("/abs.png")).toBe(false);
    expect(isSafeEvidencePath("C:\\x.png")).toBe(false);
  });

  it("reports text out-of-bounds, overlap, and low contrast with element ids", () => {
    const report = inspectRange({
      start: 0,
      end: 5,
      frames: [content(1)],
      textSamples: [
        {
          time: 1,
          canvasWidth: 640,
          canvasHeight: 360,
          evidencePath: "qa/text-1.png",
          boxes: [
            { elementId: "title", x: 600, y: 10, width: 120, height: 40 },
            { elementId: "sub", x: 10, y: 300, width: 200, height: 30, color: [120, 120, 120], background: [128, 128, 128] },
            { elementId: "cap-a", x: 10, y: 100, width: 200, height: 30 },
            { elementId: "cap-b", x: 20, y: 105, width: 200, height: 30 },
          ],
        },
        {
          time: 99, // out of range
          canvasWidth: 640,
          canvasHeight: 360,
          boxes: [{ elementId: "ghost", x: -50, y: 0, width: 10, height: 10 }],
        },
      ],
    });
    const rules = report.findings.map((f) => f.rule);
    expect(rules).toContain("text-out-of-bounds");
    expect(rules).toContain("text-contrast");
    expect(rules).toContain("text-overlap");
    expect(report.findings.every((f) => f.elementId !== "ghost")).toBe(true);
    expect(report.findings.find((f) => f.rule === "text-out-of-bounds")?.elementId).toBe("title");
  });
});

describe("contrastRatio", () => {
  it("matches WCAG extremes", () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 0);
    expect(contrastRatio([128, 128, 128], [128, 128, 128])).toBeCloseTo(1, 5);
  });
});
