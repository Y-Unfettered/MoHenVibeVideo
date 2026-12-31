// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MohenWorkspaceNavigation } from "./MohenWorkspaceNavigation";
import { readStoredMohenWorkspace } from "./mohenReferences";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const sample = {
  active: "main",
  chats: [
    { id: "main", name: "第一段", pending: [], messages: [], draft: "private" },
    { id: "review", name: "第二段", pending: [], messages: [] },
  ],
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function button(name: string) {
  return host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
}
async function click(name: string) {
  await act(async () => button(name).click());
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const props = () => ({
  section: "home" as const,
  projects: [{ id: "p", title: "工程 P" }],
  collapsed: false,
  onCollapsedChange: vi.fn(),
  query: "",
  onQueryChange: vi.fn(),
  onSectionChange: vi.fn(),
  onCreateProject: vi.fn(),
  onChatIntent: vi.fn(),
});
describe("shared project navigation", () => {
  it("expands/collapses the entire project folder without opening an editor or writing its sidecar", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ content: JSON.stringify(sample) }) });
    vi.stubGlobal("fetch", fetcher);
    const p = props();
    act(() => root.render(<MohenWorkspaceNavigation {...p} />));
    expect(button("展开对话：工程 P")).not.toBeNull();
    await click("展开对话：工程 P");
    expect(button("打开对话：第一段")).not.toBeNull();
    expect(button("打开对话：第二段")).not.toBeNull();
    expect(host.textContent).not.toContain("private");
    expect(p.onChatIntent).not.toHaveBeenCalled();
    expect(readStoredMohenWorkspace("p")).toBeNull();
    await click("打开对话：第二段");
    expect(p.onChatIntent).toHaveBeenCalledWith(p.projects[0], {
      kind: "select",
      chatId: "review",
    });
    await click("收起对话：工程 P");
    expect(button("打开对话：第二段")).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("renders the live current-project selection without re-fetching and no duplicate project or AI toggles", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const p = props();
    const chats = sample.chats.map(({ id, name }) => ({ id, name }));
    const current = { projectId: "p", active: "main", chats };
    act(() =>
      root.render(<MohenWorkspaceNavigation {...p} section="workspace" current={current} />),
    );
    expect(button("打开对话：第一段").getAttribute("aria-current")).toBe("true");
    expect(button("项目列表")).toBeNull();
    expect(button("切换 AI 对话栏")).toBeNull();
    await click("打开对话：第二段");
    expect(p.onChatIntent).toHaveBeenCalledWith(p.projects[0], {
      kind: "select",
      chatId: "review",
    });
    act(() =>
      root.render(
        <MohenWorkspaceNavigation
          {...p}
          section="workspace"
          current={{ ...current, active: "review" }}
        />,
      ),
    );
    expect(button("打开对话：第二段").getAttribute("aria-current")).toBe("true");
    expect(button("打开对话：第一段").getAttribute("aria-current")).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not intercept native asset Ctrl+K in the editor, but expands project search on home", async () => {
    const p = props();
    act(() => root.render(<MohenWorkspaceNavigation {...p} section="workspace" collapsed />));
    const event = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true });
    await act(async () => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
    expect(p.onCollapsedChange).not.toHaveBeenCalled();
    act(() => root.render(<MohenWorkspaceNavigation {...p} collapsed />));
    const home = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true });
    await act(async () => window.dispatchEvent(home));
    expect(home.defaultPrevented).toBe(true);
    expect(p.onCollapsedChange).toHaveBeenCalledWith(false);
  });
  it("opens the project-local naming form without navigating or creating a default conversation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ content: null }) }),
    );
    const p = props();
    act(() => root.render(<MohenWorkspaceNavigation {...p} />));
    await click("新对话：工程 P");
    expect(host.querySelector('input[aria-label="新对话名称"]')).not.toBeNull();
    expect(button("创建对话").disabled).toBe(true);
    expect(p.onChatIntent).not.toHaveBeenCalled();
    const input = host.querySelector<HTMLInputElement>('input[aria-label="新对话名称"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "第三段",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(button("创建对话").disabled).toBe(false);
    await click("创建对话");
    expect(p.onChatIntent).toHaveBeenCalledWith(p.projects[0], { kind: "create", name: "第三段" });
    expect(readStoredMohenWorkspace("p")).toBeNull();
  });
  it("reloads a previously current expanded folder as a remote project after changing projects", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: JSON.stringify({
          ...sample,
          chats: sample.chats.map((chat) => ({ ...chat, name: chat.name + " 已更新" })),
        }),
      }),
    });
    vi.stubGlobal("fetch", fetcher);
    const p = props();
    const projects = [...p.projects, { id: "q", title: "工程 Q" }];
    act(() =>
      root.render(
        <MohenWorkspaceNavigation
          {...p}
          projects={projects}
          section="workspace"
          current={{ projectId: "p", active: "main", chats: [{ id: "main", name: "第一段" }] }}
        />,
      ),
    );
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () =>
      root.render(
        <MohenWorkspaceNavigation
          {...p}
          projects={projects}
          section="workspace"
          current={{ projectId: "q", active: "q-main", chats: [{ id: "q-main", name: "另一期" }] }}
        />,
      ),
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/projects/p/files/mohen-workspace.json?optional=1",
      expect.anything(),
    );
    expect(button("打开对话：第一段 已更新")).not.toBeNull();
    expect(button("打开对话：另一期").getAttribute("aria-current")).toBe("true");
  });
});
