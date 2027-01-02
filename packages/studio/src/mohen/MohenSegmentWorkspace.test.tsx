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

type PanelQueue = {
  jobs: unknown[];
  startRender: (options: unknown) => Promise<string | undefined>;
  cancelRender: (jobId: string) => void;
};
type PanelOpts = {
  activeCompPath?: string | null;
  onDrillDownSegment?: (segment: unknown) => void;
  onReturnToMaster?: () => void;
  expand?: boolean;
};

function panelElement(renderQueue: PanelQueue, showToast: () => void, opts: PanelOpts = {}) {
  return (
    <MohenSegmentWorkspacePanel
      projectId="proj-v22"
      activeCompPath={opts.activeCompPath ?? "index.html"}
      showToast={showToast}
      renderQueue={renderQueue}
      onDrillDownSegment={opts.onDrillDownSegment}
      onReturnToMaster={opts.onReturnToMaster}
    />
  );
}

function renderPanel(renderQueue: PanelQueue, opts: PanelOpts = {}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const showToast = vi.fn();
  act(() => {
    root?.render(panelElement(renderQueue, showToast, opts));
  });
  if (opts.expand !== false) {
    // Create/detail start collapsed; expand for the interaction tests.
    const toggle = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("新建/详情"),
    );
    act(() => toggle?.click());
  }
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
  it("starts collapsed to one bar; toggle reveals create/detail rows", () => {
    const queue = { jobs: [], startRender: vi.fn(async () => "job-1"), cancelRender: vi.fn() };
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => {
      root?.render(
        <MohenSegmentWorkspacePanel
          projectId="proj-v22"
          activeCompPath="index.html"
          showToast={vi.fn()}
          renderQueue={queue}
        />,
      );
    });
    expect(host.textContent).toContain("分段工作区");
    expect(host.querySelector<HTMLElement>(".mh-segment-create")?.hidden).toBe(true);
    const activeRow = host.querySelector<HTMLElement>(".mh-segment-active");
    expect(activeRow === null || activeRow.hidden).toBe(true);
    const toggle = buttonByText("新建/详情");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => toggle.click());
    expect(host.querySelector<HTMLElement>(".mh-segment-create")?.hidden).toBe(false);
    expect(buttonByText("收起新建/详情").getAttribute("aria-expanded")).toBe("true");
    act(() => buttonByText("收起新建/详情").click());
    expect(host.querySelector<HTMLElement>(".mh-segment-create")?.hidden).toBe(true);
  });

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
    expect(host?.textContent).toContain("分段已引用到 AI 输入");
    expect(showToast).not.toHaveBeenCalled();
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

  it("deletes a manual segment for good and rejects blank timecodes", () => {
    const queue = { jobs: [], startRender: vi.fn(async () => "job-1"), cancelRender: vi.fn() };
    renderPanel(queue);
    // Blank start/end must not default to 0 and create a segment.
    act(() => buttonByText("按时间码新建").click());
    expect(host?.querySelectorAll(".mh-segment-chip")).toHaveLength(2);
    expect(host?.textContent).toContain("先在时间线上选择");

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
    setInput("新分段起始秒", "2");
    setInput("新分段结束秒", "5");
    act(() => buttonByText("按时间码新建").click());
    expect(host?.textContent).toContain("分段 3");
    act(() => buttonByText("删除分段").click());
    expect(host?.textContent).not.toContain("分段 3");
    expect(host?.querySelectorAll(".mh-segment-chip")).toHaveLength(2);
  });

  it("restores in/out and loopEnabled exactly when segment looping ends", () => {
    usePlayerStore.setState({ inPoint: 1, outPoint: 9, loopEnabled: false });
    const queue = { jobs: [], startRender: vi.fn(async () => "job-1"), cancelRender: vi.fn() };
    renderPanel(queue);
    act(() => buttonByText("高潮").click());
    // Sub-composition range inputs are read-only (follow the timeline clip).
    expect(host?.querySelector<HTMLInputElement>('input[aria-label="分段起始秒"]')?.disabled).toBe(
      true,
    );
    act(() => buttonByText("区间循环播放").click());
    expect(usePlayerStore.getState()).toMatchObject({
      inPoint: 12,
      outPoint: 20,
      loopEnabled: true,
    });
    act(() => buttonByText("取消区间循环").click());
    expect(usePlayerStore.getState()).toMatchObject({
      inPoint: 1,
      outPoint: 9,
      loopEnabled: false,
    });
  });

  it("syncs a job that finished before its id was bound to the segment", async () => {
    const queue = {
      jobs: [
        { id: "job-fast", status: "complete", progress: 100, filename: "f.mp4", createdAt: 1 },
      ],
      startRender: vi.fn(async () => "job-fast"),
      cancelRender: vi.fn(),
    };
    renderPanel(queue);
    act(() => buttonByText("高潮").click());
    await act(async () => buttonByText("导出区间 MP4").click());
    expect(host?.textContent).toContain("已完成");
    expect(host?.textContent).toContain("查看成片");
  });

  it("does not leak an in-flight export callback into the next project", async () => {
    let resolveJob: (id: string) => void = () => {};
    const startRender = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveJob = resolve;
        }),
    );
    const queue = { jobs: [], startRender, cancelRender: vi.fn() };
    const { showToast } = renderPanel(queue);
    act(() => buttonByText("高潮").click());
    act(() => buttonByText("导出区间 MP4").click());
    // Switch projects before startRender resolves.
    act(() => {
      root?.render(
        <MohenSegmentWorkspacePanel
          projectId="proj-other"
          activeCompPath="index.html"
          showToast={showToast}
          renderQueue={queue}
        />,
      );
    });
    await act(async () => resolveJob("job-late"));
    // The new project shows no bound job; the old project's storage got it.
    expect(host?.textContent).not.toContain("查看成片");
    const stored = JSON.parse(
      localStorage.getItem("mohen.segment-workspace.v1.proj-v22") ?? "{}",
    ) as { segments?: Array<{ jobId?: string }> };
    expect(stored.segments?.some((s) => s.jobId === "job-late")).toBe(true);
    const other = localStorage.getItem("mohen.segment-workspace.v1.proj-other");
    expect(other ?? "").not.toContain("job-late");
  });

  it("enters a sub-composition segment through the native drill-down entry", () => {
    usePlayerStore.setState({
      duration: 9,
      currentTime: 0,
      elements: [
        {
          id: "scene-a",
          tag: "div",
          label: "SceneA",
          start: 0,
          duration: 3,
          track: 0,
          compositionSrc: "compositions/a.html",
        },
        {
          id: "scene-b",
          tag: "div",
          label: "SceneB",
          start: 3,
          duration: 3,
          track: 0,
          compositionSrc: "compositions/b.html",
        },
        {
          id: "scene-c",
          tag: "div",
          label: "SceneC",
          start: 6,
          duration: 3,
          track: 0,
          compositionSrc: "compositions/c.html",
        },
      ],
    });
    const onDrillDownSegment = vi.fn();
    renderPanel(
      { jobs: [], startRender: vi.fn(async () => "job-1"), cancelRender: vi.fn() },
      { onDrillDownSegment },
    );
    act(() => buttonByText("SceneB").click());
    act(() => buttonByText("进入子合成编辑").click());
    expect(onDrillDownSegment).toHaveBeenCalledTimes(1);
    expect(onDrillDownSegment.mock.calls[0][0]).toMatchObject({
      name: "SceneB",
      start: 3,
      end: 6,
      compositionSrc: "compositions/b.html",
      clipId: "scene-b",
    });
    // Playhead parked at the segment start so the native stack restores
    // global 3s on return.
    expect(usePlayerStore.getState().requestedSeekTime).toBe(3);
  });

  it("keeps global segment windows read-only inside a sub-composition local timeline", async () => {
    usePlayerStore.setState({
      duration: 9,
      currentTime: 3,
      elements: [
        {
          id: "scene-a",
          tag: "div",
          label: "SceneA",
          start: 0,
          duration: 3,
          track: 0,
          compositionSrc: "compositions/a.html",
        },
        {
          id: "scene-b",
          tag: "div",
          label: "SceneB",
          start: 3,
          duration: 3,
          track: 0,
          compositionSrc: "compositions/b.html",
        },
      ],
    });
    const startRender = vi.fn(async () => "job-9");
    const queue = { jobs: [], startRender, cancelRender: vi.fn() };
    const onReturnToMaster = vi.fn();
    const { showToast } = renderPanel(queue, { onReturnToMaster });
    act(() => buttonByText("SceneB").click());
    expect(host?.textContent).toContain("00:03.0 – 00:06.0");

    // Native drill-down swaps the player to b.html's local 0-3 timeline.
    act(() => {
      usePlayerStore.setState({
        duration: 3,
        currentTime: 1,
        requestedSeekTime: null,
        rangeSelection: { t0: 0, t1: 3 },
        selectedElementIds: new Set(["b-title"]),
        elements: [{ id: "b-title", tag: "div", label: "B 标题", start: 0, duration: 3, track: 0 }],
      });
      root?.render(
        panelElement(queue, showToast, {
          activeCompPath: "compositions/b.html",
          onReturnToMaster,
        }),
      );
    });
    // Entering the sub-composition parks the LOCAL playhead at 0.
    expect(usePlayerStore.getState().requestedSeekTime).toBe(0);
    // Local clock is labelled local; the segment chip keeps global 3-6.
    expect(host?.textContent).toContain("子合成局部 00:01.0 / 00:03.0");
    expect(host?.textContent).not.toContain("全局 00:01.0");
    expect(host?.textContent).toContain("SceneB");
    expect(host?.textContent).toContain("00:03.0–00:06.0");
    // Local 0-3 must not become a new global segment or a global export.
    expect(buttonByText("从选中片段/范围新建").disabled).toBe(true);
    expect(buttonByText("按时间码新建").disabled).toBe(true);
    expect(buttonByText("导出区间 MP4").disabled).toBe(true);
    expect(buttonByText("区间循环播放").disabled).toBe(true);
    expect(buttonByText("定位起点").disabled).toBe(true);
    expect(
      host?.querySelector<HTMLInputElement>('input[aria-label="新分段起始秒"]')?.disabled,
    ).toBe(true);
    act(() => buttonByText("按时间码新建").click());
    await act(async () => buttonByText("导出区间 MP4").click());
    expect(startRender).not.toHaveBeenCalled();
    expect(host?.querySelectorAll(".mh-segment-chip")).toHaveLength(2);
    // Chip click inside the sub-composition must not seek the local
    // timeline to the global start.
    act(() => buttonByText("SceneA").click());
    expect(usePlayerStore.getState().requestedSeekTime).toBe(0);
    act(() => buttonByText("SceneB").click());
    expect(usePlayerStore.getState().requestedSeekTime).toBe(0);

    act(() => buttonByText("返回主合成").click());
    expect(onReturnToMaster).toHaveBeenCalledTimes(1);

    // Back on the master timeline the same segment is global 3-6 again
    // and exports the root composition range.
    act(() => {
      usePlayerStore.setState({
        duration: 9,
        currentTime: 3,
        rangeSelection: null,
        selectedElementIds: new Set<string>(),
        elements: [
          {
            id: "scene-a",
            tag: "div",
            label: "SceneA",
            start: 0,
            duration: 3,
            track: 0,
            compositionSrc: "compositions/a.html",
          },
          {
            id: "scene-b",
            tag: "div",
            label: "SceneB",
            start: 3,
            duration: 3,
            track: 0,
            compositionSrc: "compositions/b.html",
          },
        ],
      });
      root?.render(panelElement(queue, showToast, { onReturnToMaster }));
    });
    expect(host?.textContent).toContain("全局 00:03.0 / 00:09.0");
    expect(host?.textContent).toContain("00:03.0 – 00:06.0");
    expect(buttonByText("导出区间 MP4").disabled).toBe(false);
    await act(async () => buttonByText("导出区间 MP4").click());
    expect(startRender).toHaveBeenCalledWith({
      format: "mp4",
      fps: 30,
      quality: "standard",
      composition: null,
      range: { start: 3, end: 6 },
    });
  });
});
