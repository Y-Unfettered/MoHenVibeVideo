// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MohenCollaborationPanel } from "./MohenCollaborationPanel";
import {
  readStoredMohenWorkspace,
  writeMohenWorkspace,
  type MohenWorkspace,
} from "./mohenReferences";

const mocks = vi.hoisted(() => ({
  projectIdRef: { current: "p" },
  showToast: vi.fn(),
  waitForPendingDomEditSaves: vi.fn(),
  findSelectionElement: vi.fn(),
  buildDomSelectionFromTarget: vi.fn(),
  applyDomSelection: vi.fn(),
  selection: { label: "Element", sourceFile: "index.html" },
}));
vi.mock("../contexts/StudioContext", () => ({
  useStudioShellContext: () => ({
    projectId: "p",
    activeCompPath: "index.html",
    compositionDimensions: { width: 1920, height: 1080 },
    showToast: mocks.showToast,
    waitForPendingDomEditSaves: mocks.waitForPendingDomEditSaves,
    previewIframeRef: { current: null },
  }),
}));
vi.mock("../contexts/FileManagerContext", () => ({
  useFileManagerContextOptional: () => ({}),
  useFileManagerContext: () => ({
    projectIdRef: mocks.projectIdRef,
    uploadProjectFiles: vi.fn(),
  }),
}));
vi.mock("../contexts/DomEditContext", () => ({
  useDomEditSelectionContext: () => ({
    domEditSelection: mocks.selection,
    domEditSelectionRef: { current: mocks.selection },
  }),
  useDomEditActionsContext: () => ({
    buildDomSelectionFromTarget: mocks.buildDomSelectionFromTarget,
    applyDomSelection: mocks.applyDomSelection,
  }),
}));
vi.mock("../components/editor/previewSelection", () => ({
  findSelectionElement: mocks.findSelectionElement,
}));
vi.mock("../player", () => ({
  usePlayerStore: Object.assign(
    (select: (state: { isPlaying: boolean }) => unknown) => select({ isPlaying: false }),
    { getState: () => ({ currentTime: 3.2, isPlaying: false }) },
  ),
}));
vi.mock("./mohenWorkspacePersistence", () => ({
  useMohenWorkspaceStatus: () => "saved",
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
function captureButton() {
  return [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === "引用位置",
  )!;
}
function deferred() {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise<unknown>((callback) => {
    resolve = callback;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  mocks.projectIdRef.current = "p";
  writeMohenWorkspace("p", sample, "disk");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
describe("capture is scoped to the originally active conversation", () => {
  it("does not write into the newly selected conversation when an edit save is pending", async () => {
    const save = deferred();
    mocks.waitForPendingDomEditSaves.mockReturnValue(save.promise);
    act(() => root.render(<MohenCollaborationPanel />));
    act(() => captureButton().click());
    act(() => {
      writeMohenWorkspace("p", { ...sample, active: "review" });
    });
    await act(async () => save.resolve());
    expect(mocks.findSelectionElement).not.toHaveBeenCalled();
    expect(mocks.applyDomSelection).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith("对话已切换，请重新引用。", "info");
    expect(readStoredMohenWorkspace("p")).toEqual({ ...sample, active: "review" });
  });
  it("stops stale canvas probes after navigating to another project", async () => {
    const probe = deferred();
    mocks.waitForPendingDomEditSaves.mockResolvedValue(undefined);
    mocks.findSelectionElement.mockReturnValue(probe.promise);
    mocks.buildDomSelectionFromTarget.mockResolvedValue(mocks.selection);
    act(() => root.render(<MohenCollaborationPanel />));
    await act(async () => captureButton().click());
    expect(mocks.findSelectionElement).toHaveBeenCalledTimes(1);
    mocks.projectIdRef.current = "other";
    await act(async () => probe.resolve({}));
    expect(mocks.applyDomSelection).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith("对话已切换，请重新引用。", "info");
    expect(readStoredMohenWorkspace("p")).toEqual(sample);
    expect(readStoredMohenWorkspace("other")).toBeNull();
  });
});
