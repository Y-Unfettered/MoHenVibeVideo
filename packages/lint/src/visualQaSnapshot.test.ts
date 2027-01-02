import { describe, it, expect } from "vitest";
import { inspectRange } from "./visualQa.js";
import {
  framesFromSnapshotStills,
  parseSnapshotStill,
  parseSnapshotStills,
} from "./visualQaSnapshot.js";

describe("parseSnapshotStills", () => {
  it("parses native snapshot/check still names with global times", () => {
    expect(parseSnapshotStill("frame-00-at-0.5s.png")).toEqual({
      path: "frame-00-at-0.5s.png",
      time: 0.5,
    });
    expect(parseSnapshotStill("snapshots/frame-12-at-12.25s.png")?.time).toBe(12.25);
    expect(parseSnapshotStill("at-3s.png")?.time).toBe(3);
  });
  it("rejects non-stills and unsafe names", () => {
    expect(parseSnapshotStill("contact-sheet.jpg")).toBeNull();
    expect(parseSnapshotStill("frame-00.png")).toBeNull();
    expect(parseSnapshotStill("..\\frame-00-at-1s.png")).toBeNull();
  });
  it("sorts and dedupes a listing", () => {
    const stills = parseSnapshotStills([
      "frame-01-at-2s.png",
      "frame-00-at-1s.png",
      "frame-01-at-2s.png",
      "report.json",
    ]);
    expect(stills.map((s) => s.time)).toEqual([1, 2]);
  });
});

describe("framesFromSnapshotStills", () => {
  const stills = parseSnapshotStills([
    "frame-00-at-0s.png",
    "frame-01-at-1s.png",
    "frame-02-at-2s.png",
    "frame-03-at-9s.png",
  ]);
  const solid = {
    width: 4,
    height: 4,
    pixels: new Uint8ClampedArray(4 * 4 * 4).map((_, i) => (i % 4 === 3 ? 255 : 0)),
  };

  it("only decodes stills inside the selected range", async () => {
    const decoded: number[] = [];
    const frames = await framesFromSnapshotStills(stills, { start: 1, end: 2 }, async (s) => {
      decoded.push(s.time);
      return solid;
    });
    expect(decoded).toEqual([1, 2]);
    expect(frames.map((f) => f.evidencePath)).toEqual([
      "frame-01-at-1s.png",
      "frame-02-at-2s.png",
    ]);
    const report = inspectRange({ start: 1, end: 2, frames });
    expect(report.findings.map((f) => f.rule)).toEqual(["solid-frame", "solid-frame"]);
  });

  it("undecodable stills become frame-invalid, never silently dropped", async () => {
    const frames = await framesFromSnapshotStills(stills, { start: 0, end: 0 }, async () => null);
    expect(frames).toHaveLength(1);
    const report = inspectRange({ start: 0, end: 0, frames });
    expect(report.findings.map((f) => f.rule)).toEqual(["frame-invalid"]);
  });

  it("no stills in range yields range-no-coverage", async () => {
    const frames = await framesFromSnapshotStills(stills, { start: 3, end: 4 }, async () => solid);
    const report = inspectRange({ start: 3, end: 4, frames });
    expect(report.findings.map((f) => f.rule)).toEqual(["range-no-coverage"]);
  });
});
