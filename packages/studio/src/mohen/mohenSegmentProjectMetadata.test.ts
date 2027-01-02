import { describe, expect, it } from "vitest";
import {
  emptySegmentProjectMetadata,
  parseSegmentProjectMetadata,
  serializeSegmentProjectMetadata,
} from "./mohenSegmentProjectMetadata";
const first = { id: "seg-a", name: "第一段", start: 0, end: 1.23, source: "range" as const };
describe("portable segment project metadata", () => {
  it("round trips only segment definitions, not old render jobs or transient state", () => {
    const old = { ...first, status: "complete", progress: 100, jobId: "old-server", error: "old" };
    const raw = serializeSegmentProjectMetadata({ segments: [old], activeSegmentId: first.id });
    expect(JSON.parse(raw)).toEqual({ version: 1, segments: [first], activeSegmentId: first.id });
    expect(parseSegmentProjectMetadata(raw)).toEqual(JSON.parse(raw));
  });
  it("keeps valid nested composition links and precise seconds", () => {
    const segment = {
      ...first,
      source: "sub-composition" as const,
      clipId: "clip",
      compositionSrc: "compositions/a.html",
      start: 0.0001,
      end: 0.0004,
    };
    expect(
      parseSegmentProjectMetadata(
        serializeSegmentProjectMetadata({ segments: [segment], activeSegmentId: null }),
      )?.segments,
    ).toEqual([segment]);
  });
  it("refuses invalid ranges, duplicate IDs, bad composition paths and stale active ID", () => {
    for (const input of [
      { segments: [{ ...first, end: 0 }], activeSegmentId: null },
      { segments: [first, first], activeSegmentId: null },
      { segments: [{ ...first, compositionSrc: "../outside.html" }], activeSegmentId: null },
      { segments: [first], activeSegmentId: "missing" },
    ]) {
      expect(parseSegmentProjectMetadata(JSON.stringify({ ...input, version: 1 }))).toBeNull();
      expect(() => serializeSegmentProjectMetadata(input)).toThrow();
    }
    expect(parseSegmentProjectMetadata("{malformed")).toBeNull();
    expect(parseSegmentProjectMetadata(JSON.stringify(emptySegmentProjectMetadata()))).toEqual(
      emptySegmentProjectMetadata(),
    );
  });
});
