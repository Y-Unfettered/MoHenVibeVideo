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

describe("project management navigation", () => {
  const fixtureProject = (id: string, title: string, order: number) => ({
    id,
    title,
    updatedAt: order,
    pinned: false,
    groupId: null as string | null,
    order,
  });
  function fixture() {
    const first = fixtureProject("p", "项目甲", 1);
    const second = fixtureProject("q", "项目乙", 2);
    const state = {
      projects: [first, second],
      trashedProjects: [] as (typeof first)[],
      groups: [] as { id: string; name: string }[],
      sort: "recent",
      chatPins: {} as Record<string, string[]>,
    };
    const actions: any[] = [];
    const calls: string[] = [];
    const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
      calls.push(input);
      if (input === "/api/mohen/navigation") {
        if (init?.method === "PATCH") {
          const action = JSON.parse(String(init.body));
          actions.push(action);
          const project = [...state.projects, ...state.trashedProjects].find(
            (p) => p.id === action.id,
          );
          switch (action.type) {
            case "rename":
              project!.title = action.title;
              break;
            case "pin":
              project!.pinned = action.pinned;
              break;
            case "group":
              project!.groupId = action.groupId;
              break;
            case "trash":
              if (action.trashed) {
                state.projects = state.projects.filter((p) => p.id !== action.id);
                state.trashedProjects.push(project!);
              } else {
                state.trashedProjects = state.trashedProjects.filter((p) => p.id !== action.id);
                state.projects.push(project!);
              }
              break;
            case "createGroup":
              state.groups.push({ id: "group1", name: action.name });
              break;
            case "sort":
              state.sort = action.sort;
              break;
            case "reorder":
              action.ids.forEach((id: string, index: number) => {
                state.projects.find((p) => p.id === id)!.order = index;
              });
              break;
            case "pinChat":
              state.chatPins[action.id] = action.pinned ? [action.chatId] : [];
              break;
          }
        }
        return new Response(JSON.stringify(state));
      }
      if (input.endsWith("/reveal")) return new Response(JSON.stringify({ ok: true }));
      return new Response(JSON.stringify({ content: JSON.stringify(sample), version: "v1" }));
    });
    vi.stubGlobal("fetch", fetcher);
    const initial = props();
    const onNewChat = vi.fn();
    function mount(projects = state.projects.map((p) => ({ ...p })), collapsed = false) {
      root.render(
        <MohenWorkspaceNavigation
          {...initial}
          projects={projects}
          collapsed={collapsed}
          onNewChat={onNewChat}
          onProjectsChange={(next) => mount(next as typeof state.projects)}
        />,
      );
    }
    return { mount, actions, calls, state, initial, onNewChat };
  }
  async function chooseMenu(label: string) {
    const item = [...document.querySelectorAll<HTMLButtonElement>(".mh-project-menu button")].find(
      (b) => b.textContent?.trim() === label,
    )!;
    expect(item).toBeTruthy();
    await act(async () => item.click());
  }
  async function contextProject(label: string) {
    const row = button("展开对话：" + label).closest('[data-mohen-v121="project-row"]')!;
    await act(async () =>
      row.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          clientX: 100,
          clientY: 120,
          cancelable: true,
        }),
      ),
    );
    expect(document.querySelector(".mh-project-menu")).not.toBeNull();
  }
  async function fillDialog(value: string) {
    const input = document.querySelector<HTMLInputElement>(".mh-project-dialog input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('.mh-project-dialog button[type="submit"]')!
        .click(),
    );
  }
  it("restores the collapsed folder entry, project section visibility and primary new-chat composer", async () => {
    const f = fixture();
    await act(async () => f.mount(undefined, true));
    await click("项目列表");
    expect(f.initial.onCollapsedChange).toHaveBeenCalledWith(false);
    await click("新建对话");
    expect(f.onNewChat).toHaveBeenCalledWith();
    expect(f.initial.onCreateProject).not.toHaveBeenCalled();
    await act(async () => f.mount());
    await click("收起项目列表");
    expect(button("展开对话：项目甲")).toBeNull();
    await click("展开项目列表");
    await click("新对话：项目甲");
    expect(f.onNewChat).toHaveBeenCalledWith(expect.objectContaining({ id: "p" }));
    expect(f.initial.onChatIntent).not.toHaveBeenCalled();
  });
  it("uses real mutations for rename, pin, group and recoverable trash", async () => {
    const f = fixture();
    await act(async () => f.mount());
    await contextProject("项目甲");
    await chooseMenu("重命名");
    await fillDialog("项目新名");
    expect(f.actions.at(-1)).toEqual({ type: "rename", id: "p", title: "项目新名" });
    await contextProject("项目新名");
    await chooseMenu("置顶");
    expect(f.actions.at(-1)).toEqual({ type: "pin", id: "p", pinned: true });
    await click("新建项目或分组");
    await chooseMenu("新建分组");
    await fillDialog("我的分组");
    expect(f.actions.at(-1)).toEqual({ type: "createGroup", name: "我的分组" });
    await contextProject("项目新名");
    await chooseMenu("移到分组");
    await chooseMenu("我的分组");
    expect(f.actions.at(-1)).toEqual({ type: "group", id: "p", groupId: "group1" });
    expect(
      button("展开对话：项目新名").closest('[data-mohen-v121="group-projects"]'),
    ).not.toBeNull();
    await contextProject("项目新名");
    await chooseMenu("在资源管理器中显示");
    expect(f.calls).toContain("/api/projects/p/reveal");
    await contextProject("项目新名");
    await chooseMenu("移到回收站");
    expect(f.state.projects).toHaveLength(2);
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('.mh-project-dialog button[type="submit"]')!
        .click(),
    );
    expect(f.actions.at(-1)).toEqual({ type: "trash", id: "p", trashed: true });
    expect(button("展开对话：项目新名")).toBeNull();
    await click("回收站");
    await click("恢复项目：项目新名");
    expect(f.actions.at(-1)).toEqual({ type: "trash", id: "p", trashed: false });
    expect(button("展开对话：项目新名")).not.toBeNull();
  });
  it("switches ordering modes, supports real manual reordering and pins project-local chats", async () => {
    const f = fixture();
    await act(async () => f.mount());
    expect(
      [...host.querySelectorAll('[data-mohen-v121="project-folder"]')].map((b) => b.textContent),
    ).toEqual(["项目乙", "项目甲"]);
    await click("项目排序");
    await chooseMenu("手动排序");
    expect(f.actions.at(-1)).toEqual({ type: "sort", sort: "manual" });
    expect(
      [...host.querySelectorAll('[data-mohen-v121="project-folder"]')].map((b) => b.textContent),
    ).toEqual(["项目甲", "项目乙"]);
    await contextProject("项目甲");
    await chooseMenu("下移");
    expect(f.actions.at(-1)).toEqual({ type: "reorder", ids: ["q", "p"] });
    expect(
      [...host.querySelectorAll('[data-mohen-v121="project-folder"]')].map((b) => b.textContent),
    ).toEqual(["项目乙", "项目甲"]);
    await click("展开对话：项目甲");
    await click("置顶对话：第二段");
    expect(f.actions.at(-1)).toEqual({ type: "pinChat", id: "p", chatId: "review", pinned: true });
    const chats = [...host.querySelectorAll('[data-mohen-v121="chat-open"]')].map(
      (b) => b.textContent,
    );
    expect(chats).toEqual(["第二段", "第一段"]);
  });
});
