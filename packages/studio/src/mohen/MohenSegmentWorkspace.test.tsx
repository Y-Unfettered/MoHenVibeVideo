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

describe("MohenSegmentWorkspacePanel", () => {
  it("opens two sub-compositions independently and keeps the global timeline intact", () => {
    const queue = { jobs: [], startRender: vi.fn(async () => "job-1"), cancelRender: vi.fn() };
    renderPanel(queue);
    expect(host?.textContent).toContain("全局 00:06.0 / 00:20.0");
    // No selection yet: create-from-selection is disabled with a hint.
    expect(buttonByText("从选中片段/范围新建").disabled).toBe(true);
    expect(host?.textContent).toContain("未选中片段或范围");

    act(() => buttonByText("高潮").click());
    const state = usePlayerStore.getState();
    expect(state.requestedSeekTime).toBe(12);
    expect(state.selectedElementId).toBe("scene-b");
    // Global clock / zoom / duration untouched by opening a segment.
    expect(state.duration).toBe(20);
    expect(state.zoomMode).toBe("manual");
    expect(state.manualZoomPercent).toBe(180);
    expect(host?.textContent).toContain("00:12.0 – 00:20.0");

    // Local operation on segment B (loop) does not leak into segment A.
    act(() => buttonByText("区间循环播放").click());
    expect(usePlayerStore.getState().inPoint).toBe(12);
    expect(usePlayerStore.getState().outPoint).toBe(20);
    act(() => buttonByText("开场").click());
    expect(host?.textContent).toContain("00:00.0 – 00:12.0");
    act(() => buttonByText("关闭工作区").click());
    // Closing restores the pre-segment work area.
    expect(usePlayerStore.getState().inPoint).toBeNull();
    expect(usePlayerStore.getState().outPoint).toBeNull();
  });

  it("exports a range through the shared queue, shows progress, cancels, references AI", async () => {
    const startRender = vi.fn(async () => "job-7");
    const cancelRender = vi.fn();
    const queue: {
      jobs: unknown[];
      startRender: typeof startRender;
      cancelRender: typeof cancelRender;
    } = { jobs: [], startRender, cancelRender };
    const { showToast } = renderPanel(queue);
    act(() => buttonByText("高潮").click());

    await act(async () => buttonByText("导出区间 MP4").click());
    expect(startRender).toHaveBeenCalledWith({
      format: "mp4",
      fps: 30,
      quality: "standard",
      composition: null,
      range: { start: 12, end: 20 },
    });
    expect(host?.textContent).toContain("导出中");

    // Progress arrives via the shared queue's job list.
    queue.jobs = [
      { id: "job-7", status: "rendering", progress: 55, filename: "job-7.mp4", createdAt: 1 },
    ];
    act(() => {
      root?.render(
        <MohenSegmentWorkspacePanel
          projectId="proj-v22"
          activeCompPath="index.html"
          showToast={showToast}
          renderQueue={queue}
        />,
      );
    });
    expect(host?.textContent).toContain("55%");

    act(() => buttonByText("取消导出").click());
    expect(cancelRender).toHaveBeenCalledWith("job-7");
    expect(host?.textContent).toContain("已取消");

    act(() => buttonByText("引用到 AI 输入").click());
    const pending = activeMohenChat(readMohenWorkspace("proj-v22")).pending;
    expect(pending).toHaveLength(1);
    expect(pending[0].anchors[0].label).toContain("高潮");
    expect(pending[0].anchors[0].label).toContain("00:12.0–00:20.0");
  });

  it("rejects a range past the project duration without calling the queue", async () => {
    const startRender = vi.fn(async () => "job-x");
    renderPanel({ jobs: [], startRender, cancelRender: vi.fn() });
    const setInput = (label: string, value: string) => {
      const input = host?.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
      if (!input) throw new Error(`input not found: ${label}`);
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        )?.set;
        setter?.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    setInput("新分段起始秒", "18");
    setInput("新分段结束秒", "25");
    act(() => buttonByText("按时间码新建").click());
    expect(host?.textContent).toContain("超出项目时长");
    expect(startRender).not.toHaveBeenCalled();
  });

  it("persists segments and the active workspace across reopen", () => {
    const queue = { jobs: [], startRender: vi.fn(async () => "job-1"), cancelRender: vi.fn() };
    renderPanel(queue);
    act(() => buttonByText("高潮").click());
    act(() => root?.unmount());
    host?.remove();

    renderPanel(queue);
    // Active segment restored without any click.
    expect(host?.querySelector('input[aria-label="分段名称"]')).toBeTruthy();
    expect(host?.textContent).toContain("00:12.0 – 00:20.0");
  });
});
