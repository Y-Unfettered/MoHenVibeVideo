// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasContextMenu } from "./CanvasContextMenu";
import { makeSelection } from "../../hooks/domSelectionTestHarness";
import {
  readStoredMohenWorkspace,
  writeMohenWorkspace,
  type MohenWorkspace,
} from "../../mohen/mohenReferences";

const mocks = vi.hoisted(() => ({
  player: {
    isPlaying: false,
    currentTime: 3.2,
    timelineProjectId: "p" as string | null,
    timelineSessionEpoch: 1,
  },
  iframeRef: { current: null as HTMLIFrameElement | null },
  showToast: vi.fn(),
  waitForPendingDomEditSaves: vi.fn(),
  findSelectionElement: vi.fn(),
  buildDomSelectionFromTarget: vi.fn(),
  applyDomSelection: vi.fn(),
  activatePanel: vi.fn(),
}));
vi.mock("../../contexts/StudioContext", () => ({
  useStudioShellContextOptional: () => ({
    projectId: "p",
    activeCompPath: "index.html",
    compositionDimensions: { width: 1920, height: 1080 },
    showToast: mocks.showToast,
    waitForPendingDomEditSaves: mocks.waitForPendingDomEditSaves,
    previewIframeRef: mocks.iframeRef,
  }),
}));
vi.mock("../../contexts/DomEditContext", () => ({
  useDomEditActionsContextOptional: () => ({
    buildDomSelectionFromTarget: mocks.buildDomSelectionFromTarget,
    applyDomSelection: mocks.applyDomSelection,
  }),
}));
vi.mock("./previewSelection", () => ({ findSelectionElement: mocks.findSelectionElement }));
vi.mock("../../player", () => ({
  usePlayerStore: { getState: () => mocks.player },
}));
vi.mock("../dock/dockLayoutStore", () => ({
  useDockLayoutStore: { getState: () => ({ activatePanel: mocks.activatePanel }) },
}));
const sample: MohenWorkspace = {
  active: "main",
  chats: [
    { id: "main", name: "本期", draft: "first draft", pending: [], messages: [] },
    { id: "review", name: "第二段", draft: "second draft", pending: [], messages: [] },
  ],
};
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const onClose = vi.fn();
function deferred() {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise<unknown>((callback) => {
    resolve = callback;
  });
  return { promise, resolve };
}
function renderMenu() {
  const target = document.createElement("div");
  target.id = "qa-canvas-target";
  document.body.appendChild(target);
  const selection = makeSelection("Target", target);
  mocks.findSelectionElement.mockResolvedValue(target);
  mocks.buildDomSelectionFromTarget.mockResolvedValue(selection);
  act(() =>
    root.render(<CanvasContextMenu x={10} y={10} selection={selection} onClose={onClose} />),
  );
}
function capture() {
  const button = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.textContent?.trim() === "引用当前时间与位置",
  )!;
  button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  mocks.player = {
    isPlaying: false,
    currentTime: 3.2,
    timelineProjectId: "p",
    timelineSessionEpoch: 1,
  };
  mocks.iframeRef.current = document.createElement("iframe");
  mocks.waitForPendingDomEditSaves.mockResolvedValue(undefined);
  writeMohenWorkspace("p", sample, "disk");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});
describe("canvas context menu capture scopes", () => {
  it("still references the live selected element to the current chat and opens the native chat panel", async () => {
    renderMenu();
    await act(async () => capture());
    expect(mocks.applyDomSelection).toHaveBeenCalledTimes(1);
    expect(mocks.activatePanel).toHaveBeenCalledWith("mohenChat");
    const workspace = readStoredMohenWorkspace("p")!;
    expect(workspace.chats[0].pending).toHaveLength(1);
    expect(workspace.chats[0].pending[0].anchors[0]).toMatchObject({
      label: "Target",
      seconds: 3.2,
    });
    expect(workspace.chats[1]).toEqual(sample.chats[1]);
  });
  it("does not leak the captured position to another chat when a native edit save is pending", async () => {
    const save = deferred();
    mocks.waitForPendingDomEditSaves.mockReturnValue(save.promise);
    renderMenu();
    act(() => capture());
    act(() => {
      writeMohenWorkspace("p", { ...sample, active: "review" });
    });
    await act(async () => save.resolve());
    expect(mocks.findSelectionElement).not.toHaveBeenCalled();
    expect(mocks.applyDomSelection).not.toHaveBeenCalled();
    expect(mocks.activatePanel).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith("工程或对话已切换，请重新引用。", "info");
    expect(readStoredMohenWorkspace("p")).toEqual({ ...sample, active: "review" });
  });
  it("rejects a stale player session after the live DOM probe, even if chat id stayed the same", async () => {
    renderMenu();
    const probe = deferred();
    mocks.buildDomSelectionFromTarget.mockReturnValue(probe.promise);
    await act(async () => capture());
    expect(mocks.buildDomSelectionFromTarget).toHaveBeenCalledTimes(1);
    mocks.player = { ...mocks.player, timelineProjectId: "q", timelineSessionEpoch: 2 };
    await act(async () =>
      probe.resolve(makeSelection("New Target", document.createElement("div"))),
    );
    expect(mocks.applyDomSelection).not.toHaveBeenCalled();
    expect(mocks.activatePanel).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith("工程或对话已切换，请重新引用。", "info");
    expect(readStoredMohenWorkspace("p")).toEqual(sample);
  });
});
