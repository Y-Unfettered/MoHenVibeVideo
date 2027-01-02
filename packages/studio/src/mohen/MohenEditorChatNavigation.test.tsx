// @vitest-environment happy-dom
import React, { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MohenEditorFrame } from "./MohenEditorFrame";
import {
  readStoredMohenWorkspace,
  writeMohenWorkspace,
  type MohenWorkspace,
} from "./mohenReferences";
import { setHomeChatIntent } from "./mohenHomeChatNavigation";

const mocks = vi.hoisted(() => ({
  projectId: "p",
  status: "saved",
  showToast: vi.fn(),
  waitForPendingDomEditSaves: vi.fn().mockResolvedValue(undefined),
  activatePanel: vi.fn(),
  chatVisible: false,
  stopScreenRecording: vi.fn(),
  startAutoRecordingOnOpen: vi.fn(),
}));
vi.mock("../contexts/StudioContext", () => ({
  useStudioShellContext: () => ({
    projectId: mocks.projectId,
    showToast: mocks.showToast,
    waitForPendingDomEditSaves: mocks.waitForPendingDomEditSaves,
  }),
}));
vi.mock("./mohenWorkspacePersistence", () => ({
  useMohenWorkspaceStatus: () => mocks.status,
}));
vi.mock("./mohenRecording", () => ({
  stopScreenRecording: mocks.stopScreenRecording,
  startAutoRecordingOnOpen: mocks.startAutoRecordingOnOpen,
}));
vi.mock("../components/dock/dockLayoutStore", () => ({
  useDockLayoutStore: {
    getState: () => ({
      activatePanel: mocks.activatePanel,
      controller: {},
      visiblePanels: new Set(mocks.chatVisible ? ["mohenChat"] : []),
    }),
  },
  visiblePanelInZone: () => null,
}));
vi.mock("../utils/studioApiFetch", () => ({
  studioApiFetch: async (url: string) => ({
    ok: true,
    json: async () =>
      url === "/api/projects"
        ? {
            projects: [
              { id: "p", title: "工程 P" },
              { id: "q", title: "工程 Q" },
            ],
          }
        : { content: JSON.stringify(sample) },
  }),
}));

const sample: MohenWorkspace = {
  active: "main",
  chats: [
    {
      id: "main",
      name: "本期",
      draft: "first draft",
      pending: [],
      pendingAssets: ["a.svg"],
      messages: [{ id: "m1", text: "private message", references: [] }],
    },
    { id: "review", name: "第二段", draft: "second draft", pending: [], messages: [] },
  ],
};
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const mounted = vi.fn(),
  unmounted = vi.fn();
function FakeEditor() {
  useEffect(() => {
    mounted();
    return () => {
      unmounted();
    };
  }, []);
  return <div data-testid="native-engine" />;
}
function button(name: string) {
  return host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
}
async function click(name: string) {
  await act(async () => button(name).click());
  await tick();
}
async function tick() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}
function render() {
  act(() =>
    root.render(
      <MohenEditorFrame>
        <FakeEditor />
      </MohenEditorFrame>,
    ),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem("mohen.global-navigation.collapsed.v1", "true");
  sessionStorage.clear();
  mocks.status = "saved";
  mocks.chatVisible = false;
  mocks.projectId = "p";
  window.location.hash = "#project/p?v=1&t=3.2";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  writeMohenWorkspace("p", sample, "disk");
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
describe("editor project/chat routing", () => {
  it("shows the V10 project tree by default and restores a deliberate collapse without changing editing state", async () => {
    localStorage.removeItem("mohen.global-navigation.collapsed.v1");
    render();
    await tick();
    expect(button("收起导航")).not.toBeNull();
    expect(button("打开对话：第二段")).not.toBeNull();
    const engine = host.querySelector('[data-testid="native-engine"]');
    await click("收起导航");
    expect(button("展开导航")).not.toBeNull();
    expect(localStorage.getItem("mohen.global-navigation.collapsed.v1")).toBe("true");
    expect(host.querySelector('[data-testid="native-engine"]')).toBe(engine);
    expect(readStoredMohenWorkspace("p")).toEqual(sample);
    act(() => root.unmount());
    root = createRoot(host);
    render();
    expect(button("展开导航")).not.toBeNull();
    await click("展开导航");
    expect(localStorage.getItem("mohen.global-navigation.collapsed.v1")).toBe("false");
  });

  it("switches the current project chat without remounting the engine, seeking, recording or changing the route", async () => {
    render();
    await tick();
    const engine = host.querySelector('[data-testid="native-engine"]');
    await click("展开导航");
    expect(button("打开对话：第二段")).not.toBeNull();
    await click("打开对话：第二段");
    expect(readStoredMohenWorkspace("p")).toEqual({ ...sample, active: "review" });
    expect(host.querySelector('[data-testid="native-engine"]')).toBe(engine);
    expect(window.location.hash).toBe("#project/p?v=1&t=3.2");
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
    expect(mocks.waitForPendingDomEditSaves).not.toHaveBeenCalled();
    expect(mocks.startAutoRecordingOnOpen).not.toHaveBeenCalled();
    expect(mocks.stopScreenRecording).not.toHaveBeenCalled();
    // Frame-level activation works even when no collaboration panel is mounted.
    expect(mocks.activatePanel).toHaveBeenLastCalledWith("mohenChat");
    expect(button("打开对话：第二段").getAttribute("aria-current")).toBe("true");
  });
  it("keeps the already-visible chat dock and native selection untouched on repeated switches", async () => {
    mocks.chatVisible = true;
    window.location.hash = "#project/p?v=1&t=3.2&tab=design&selId=title";
    render();
    await tick();
    await click("展开导航");
    const engine = host.querySelector('[data-testid="native-engine"]');
    for (const name of ["第二段", "本期", "第二段"]) {
      await click("打开对话：" + name);
      expect(button("打开对话：" + name).getAttribute("aria-current")).toBe("true");
      expect(host.querySelector('[data-testid="native-engine"]')).toBe(engine);
      expect(window.location.hash).toBe("#project/p?v=1&t=3.2&tab=design&selId=title");
    }
    expect(readStoredMohenWorkspace("p")).toEqual({ ...sample, active: "review" });
    expect(mocks.activatePanel).not.toHaveBeenCalled();
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
  });

  it("waits pending edits and records a different project's explicit chat intent without touching either workspace", async () => {
    render();
    await tick();
    await click("展开导航");
    await click("展开对话：工程 Q");
    // There are two identically named conversations; choose the other project's folder.
    const target = [
      ...host.querySelectorAll<HTMLButtonElement>('button[aria-label="打开对话：第二段"]'),
    ].at(-1)!;
    await act(async () => target.click());
    await tick();
    expect(mocks.waitForPendingDomEditSaves).toHaveBeenCalledTimes(1);
    expect(mocks.stopScreenRecording).toHaveBeenCalledTimes(1);
    expect(mocks.startAutoRecordingOnOpen).toHaveBeenCalledWith("q");
    expect(window.location.hash).toBe("#project/q");
    expect(readStoredMohenWorkspace("q")).toBeNull();
    expect(readStoredMohenWorkspace("p")).toEqual(sample);
    // Target sidecar is still loading; do not consume on the hidden panel or
    // initialize a provisional workspace before disk arrives.
    mocks.projectId = "q";
    mocks.status = "loading";
    render();
    await tick();
    expect(readStoredMohenWorkspace("q")).toBeNull();
    act(() => {
      writeMohenWorkspace("q", sample, "disk");
    });
    mocks.status = "saved";
    render();
    await tick();
    expect(readStoredMohenWorkspace("q")).toEqual({ ...sample, active: "review" });
    expect(readStoredMohenWorkspace("p")).toEqual(sample);
    expect(mocks.activatePanel).toHaveBeenLastCalledWith("mohenChat");
  });
  it("does not overwrite a conflicting project workspace on an incoming intent", async () => {
    setHomeChatIntent("p", { kind: "create", name: "new" });
    mocks.status = "conflict";
    render();
    await tick();
    expect(readStoredMohenWorkspace("p")).toEqual(sample);
    expect(mocks.showToast).toHaveBeenCalledWith(expect.stringContaining("保存冲突"), "error");
    expect(mocks.activatePanel).not.toHaveBeenCalled();
  });
  it("a newer same-project click supersedes and consumes an older incoming intent", async () => {
    // A save gates the frame's initial route-intent consumption.
    mocks.status = "saving";
    setHomeChatIntent("p", { kind: "select", chatId: "main" });
    render();
    await click("展开导航");
    await click("打开对话：第二段");
    expect(readStoredMohenWorkspace("p")).toEqual(sample);
    mocks.status = "saved";
    render();
    await tick();
    await tick();
    expect(readStoredMohenWorkspace("p")).toEqual({ ...sample, active: "review" });
  });
  it("drops a queued same-project request instead of applying it upon later re-entry", async () => {
    mocks.status = "saving";
    render();
    await click("展开导航");
    await click("打开对话：第二段");
    expect(readStoredMohenWorkspace("p")).toEqual(sample);
    window.location.hash = "#project/q";
    mocks.projectId = "q";
    mocks.status = "saved";
    render();
    await tick();
    window.location.hash = "#project/p?v=1&t=3.2";
    mocks.projectId = "p";
    render();
    await tick();
    await tick();
    expect(readStoredMohenWorkspace("p")).toEqual(sample);
  });
});

describe("settings navigation from the editor", () => {
  it("waits for edit saves before leaving and retains the current project route and chat", async () => {
    render();
    await tick();
    let finish!: () => void;
    mocks.waitForPendingDomEditSaves.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const previous = window.location.hash;
    await click("设置");
    expect(window.location.hash).toBe(previous);
    await act(async () => finish());
    const params = new URLSearchParams(window.location.hash.split("?")[1]);
    expect(window.location.hash).toContain("#home/settings/agents?");
    expect(params.get("from")).toBe(previous);
    expect(params.get("chat")).toBe("main");
    expect(mocks.stopScreenRecording).toHaveBeenCalledTimes(1);
  });
  it("does not abandon unsaved edits when the save guard rejects", async () => {
    render();
    await tick();
    const previous = window.location.hash;
    mocks.waitForPendingDomEditSaves.mockRejectedValueOnce(new Error("save conflict"));
    await click("设置");
    expect(window.location.hash).toBe(previous);
    expect(mocks.stopScreenRecording).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith("当前工程尚未完成保存，暂未切换项目。", "error");
  });
});
