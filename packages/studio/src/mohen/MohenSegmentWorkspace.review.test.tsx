// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayerStore } from "../player/store/playerStore";
import { MohenSegmentWorkspacePanel } from "./MohenSegmentWorkspace";
import { activeMohenChat, readMohenWorkspace } from "./mohenReferences";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function seedTimeline() {
  usePlayerStore.setState({
    duration: 20,
    currentTime: 6,
    isPlaying: false,
    zoomMode: "manual",
    manualZoomPercent: 180,
    inPoint: null,
    outPoint: null,
    rangeSelection: null,
    selectedElementId: null,
    selectedElementIds: new Set<string>(),
    requestedSeekTime: null,
    elements: [
      {
        id: "scene-a",
        tag: "div",
        label: "开场",
        start: 0,
        duration: 12,
        track: 0,
        compositionSrc: "scenes/opening.html",
      },
      {
        id: "scene-b",
        tag: "div",
        label: "高潮",
        start: 12,
        duration: 8,
        track: 0,
        compositionSrc: "scenes/climax.html",
      },
    ],
  });
}

function renderPanel(renderQueue: {
  jobs: unknown[];
  startRender: (options: unknown) => Promise<string | undefined>;
  cancelRender: (jobId: string) => void;
}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const showToast = vi.fn();
  act(() => {
    root?.render(
      <MohenSegmentWorkspacePanel
        projectId="proj-v22"
        activeCompPath="index.html"
        showToast={showToast}
        renderQueue={renderQueue}
      />,
    );
  });
  return { host, showToast };
}

function buttonByText(text: string): HTMLButtonElement {
  const button = [...(host?.querySelectorAll("button") ?? [])].find((b) =>
    b.textContent?.includes(text),
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

beforeEach(() => {
  localStorage.clear();
  seedTimeline();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

import {
  validateSegmentRange,
  createSegment,
  mergeSegments,
  subCompositionSegments,
} from "./mohenSegmentWorkspaceModel";
describe("V22 review boundaries", () => {
  it("deletes a user-created segment permanently", () => {
    renderPanel({ jobs: [], startRender: vi.fn(async () => "job"), cancelRender: vi.fn() });
    act(() => buttonByText("高潮").click());
    act(() => buttonByText("从选中片段/范围新建").click());
    expect(host?.textContent).toContain("分段 3");
    act(() => buttonByText("删除分段").click());
    expect(host?.textContent).not.toContain("分段 3");
  });
  it("restores the original loop state on close", () => {
    usePlayerStore.setState({ loopEnabled: false });
    renderPanel({ jobs: [], startRender: vi.fn(async () => "job"), cancelRender: vi.fn() });
    act(() => buttonByText("高潮").click());
    act(() => buttonByText("区间循环播放").click());
    act(() => buttonByText("关闭工作区").click());
    expect(usePlayerStore.getState().loopEnabled).toBe(false);
  });
  it("does not silently accept a collapsed sub-millisecond range", () => {
    const r = validateSegmentRange(0.0001, 0.0004, 20);
    expect(r.ok ? r.end > r.start : true).toBe(true);
  });
  it("invalidates the old artifact after the underlying clip moves", () => {
    const elements = usePlayerStore.getState().elements;
    const prior = subCompositionSegments(elements).map((s) => ({
      ...s,
      status: "complete" as const,
      jobId: "job-old",
    }));
    const moved = elements.map((el) => (el.id === "scene-b" ? { ...el, start: 11 } : el));
    expect(
      mergeSegments(subCompositionSegments(moved), prior).find((x) => x.clipId === "scene-b")
        ?.status,
    ).not.toBe("complete");
  });
});
