// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { TimelineElement } from "../player/store/timelineElement";
import {
  createSegment,
  currentSelectionRange,
  loadSegmentWorkspace,
  mergeSegments,
  saveSegmentWorkspace,
  segmentReferenceAnchor,
  segmentRenderBody,
  subCompositionSegments,
  validateSegmentRange,
} from "./mohenSegmentWorkspaceModel";

const el = (patch: Partial<TimelineElement>): TimelineElement => ({
  id: "el",
  tag: "div",
  start: 0,
  duration: 5,
  track: 0,
  ...patch,
});

// One master timeline, two native sub-compositions plus a plain clip.
const elements = [
  el({ id: "scene-b", label: "第二幕", start: 12, duration: 8, compositionSrc: "scenes/b.html" }),
  el({ id: "title", label: "标题", start: 1, duration: 3 }),
  el({ id: "scene-a", start: 0, duration: 12, compositionSrc: "scenes/opening.html" }),
];

describe("segment workspace model", () => {
  beforeEach(() => localStorage.clear());

  it("surfaces two independent sub-compositions in timeline order", () => {
    const segments = subCompositionSegments(elements);
    expect(segments.map((s) => [s.name, s.start, s.end])).toEqual([
      ["opening", 0, 12],
      ["第二幕", 12, 20],
    ]);
    // Independent identity/status per segment.
    expect(segments[0].id).not.toBe(segments[1].id);
    segments[0].status = "complete";
    expect(segments[1].status).toBe("idle");
  });

  it("validates boundaries and the no-selection case", () => {
    expect(validateSegmentRange(null, null, 20).ok).toBe(false);
    expect(validateSegmentRange(5, 5, 20).ok).toBe(false);
    expect(validateSegmentRange(-1, 5, 20).ok).toBe(false);
    expect(validateSegmentRange(15, 21, 20)).toMatchObject({ ok: false });
    expect(validateSegmentRange(15, 20, 20)).toEqual({ ok: true, start: 15, end: 20 });
    expect(validateSegmentRange(0, 20, 20).ok).toBe(true);
  });

  it("derives the range from ruler range, then selected clips, then in/out", () => {
    const base = {
      elements,
      selectedElementIds: new Set<string>(),
      rangeSelection: null,
      inPoint: null,
      outPoint: null,
    };
    expect(currentSelectionRange(base)).toBeNull();
    expect(
      currentSelectionRange({ ...base, selectedElementIds: new Set(["scene-a", "title"]) }),
    ).toMatchObject({ start: 0, end: 12 });
    expect(
      currentSelectionRange({
        ...base,
        selectedElementIds: new Set(["scene-a"]),
        rangeSelection: { t0: 3, t1: 7 },
      }),
    ).toMatchObject({ start: 3, end: 7 });
    expect(currentSelectionRange({ ...base, inPoint: 2, outPoint: 9 })).toMatchObject({
      start: 2,
      end: 9,
    });
  });

  it("keeps saved name/status while following a moved sub-composition clip", () => {
    const live = subCompositionSegments(elements);
    const saved = [
      { ...live[1], name: "高潮段", status: "complete" as const, jobId: "job-9", progress: 100 },
      createSegment({ name: "手动段", start: 2, end: 4, source: "range", existingCount: 2 }),
    ];
    const moved = elements.map((e) => (e.id === "scene-b" ? { ...e, start: 14 } : e));
    const merged = mergeSegments(subCompositionSegments(moved), saved);
    const climax = merged.find((s) => s.name === "高潮段");
    expect(climax).toMatchObject({ start: 14, end: 22, status: "complete", jobId: "job-9" });
    expect(merged.some((s) => s.name === "手动段")).toBe(true);
    expect(merged.find((s) => s.clipId === "scene-a")?.status).toBe("idle");
  });

  it("builds the exact range-render contract body", () => {
    expect(segmentRenderBody({ start: 12, end: 20 })).toEqual({
      start: 12,
      end: 20,
      format: "mp4",
      fps: 30,
      quality: "standard",
    });
  });

  it("references a segment to AI input with its explicit range", () => {
    const [segment] = subCompositionSegments(elements);
    const anchor = segmentReferenceAnchor({ ...segment, name: "开场" }, "index.html");
    expect(anchor.label).toContain("开场");
    expect(anchor.label).toContain("00:00.0–00:12.0");
    expect(anchor.seconds).toBe(0);
    expect(anchor.sourceFile).toBe("scenes/opening.html");
  });

  it("persists across reopen; interrupted renders surface as failed", () => {
    const done = {
      ...createSegment({ name: "成片段", start: 0, end: 5, source: "range", existingCount: 0 }),
      status: "complete" as const,
      progress: 100,
      jobId: "job-1",
    };
    const interrupted = {
      ...createSegment({ name: "中断段", start: 5, end: 9, source: "range", existingCount: 1 }),
      status: "rendering" as const,
      progress: 40,
      jobId: "job-2",
    };
    saveSegmentWorkspace("proj", { segments: [done, interrupted], activeSegmentId: done.id });
    const reopened = loadSegmentWorkspace("proj");
    expect(reopened.activeSegmentId).toBe(done.id);
    expect(reopened.segments.find((s) => s.name === "成片段")).toMatchObject({
      status: "complete",
      jobId: "job-1",
    });
    expect(reopened.segments.find((s) => s.name === "中断段")?.status).toBe("failed");
    // Another project does not see them.
    expect(loadSegmentWorkspace("other").segments).toEqual([]);
  });
});
