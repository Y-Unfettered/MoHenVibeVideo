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
  function fixture(options: { recycleFailure?: boolean; revealFailure?: boolean } = {}) {
    const first = fixtureProject("p", "项目甲", 1);
    const second = fixtureProject("q", "项目乙", 2);
    const state = {
      projects: [first, second],
      trashedProjects: [] as (typeof first)[],
      recycleMode: "system" as "system" | "unsupported" | undefined,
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
          if (action.type === "trash" && options.recycleFailure)
            return new Response(JSON.stringify({ error: "系统回收站操作未确认成功" }), {
              status: 503,
            });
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
              if (action.trashed) state.projects = state.projects.filter((p) => p.id !== action.id);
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
      if (input.endsWith("/reveal"))
        return options.revealFailure
          ? new Response(JSON.stringify({ error: "资源管理器窗口未确认显示" }), { status: 503 })
          : new Response(JSON.stringify({ ok: true, foreground: false }));
      return new Response(JSON.stringify({ content: JSON.stringify(sample), version: "v1" }));
    });
    vi.stubGlobal("fetch", fetcher);
    const initial = props();
    const onNewChat = vi.fn();
    const onOpenProjects = vi.fn();
    function mount(projects = state.projects.map((p) => ({ ...p })), collapsed = false) {
      root.render(
        <MohenWorkspaceNavigation
          {...initial}
          projects={projects}
          collapsed={collapsed}
          onNewChat={onNewChat}
          onOpenProjects={onOpenProjects}
          onProjectsChange={(next) => mount(next as typeof state.projects, collapsed)}
        />,
      );
    }
    return { mount, actions, calls, state, initial, onNewChat, onOpenProjects };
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
    expect(f.onOpenProjects).toHaveBeenCalledOnce();
    expect(f.initial.onCollapsedChange).not.toHaveBeenCalled();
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
  it("opens only a delayed project hover flyout, transfers pointer, and opens an actual chat without expanding the rail", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await act(async () => f.mount(undefined, true));
      const trigger = button("项目列表");
      const flyout = () => document.querySelector<HTMLElement>(".mh-project-flyout-root");
      const move = async (
        target: Element,
        type: "mouseover" | "mouseout",
        relatedTarget: Element | null = null,
      ) =>
        act(async () =>
          target.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget })),
        );
      const advance = async (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
      await move(trigger, "mouseover");
      await advance(150);
      expect(flyout()).toBeNull();
      await move(trigger, "mouseout");
      await advance(400);
      expect(flyout()).toBeNull();
      await move(trigger, "mouseover");
      await advance(280);
      expect(flyout()).not.toBeNull();
      expect(flyout()!.style.top).toBe("58px");
      expect(flyout()!.style.bottom).toBe("8px");
      expect(f.initial.onSectionChange).not.toHaveBeenCalled();
      expect(f.onOpenProjects).not.toHaveBeenCalled();
      expect(f.initial.onCollapsedChange).not.toHaveBeenCalled();
      expect(f.calls.filter((path) => path.includes("/files/"))).toEqual([
        "/api/projects/q/files/mohen-workspace.json?optional=1",
      ]);
      expect(flyout()?.textContent).toContain("第一段");
      const panel = flyout()!;
      await move(trigger, "mouseout", panel);
      await advance(100);
      await move(panel, "mouseover", trigger);
      await advance(500);
      expect(flyout()).not.toBeNull();
      await act(async () =>
        panel.querySelector<HTMLButtonElement>('button[aria-label="打开对话：第一段"]')!.click(),
      );
      expect(f.initial.onChatIntent).toHaveBeenCalledWith(expect.objectContaining({ id: "q" }), {
        kind: "select",
        chatId: "main",
      });
      expect(flyout()).toBeNull();
      expect(f.initial.onCollapsedChange).not.toHaveBeenCalled();
      expect(f.initial.onSectionChange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("closes the flyout after leaving both surfaces and supports keyboard open/Escape", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await act(async () => f.mount(undefined, true));
      const trigger = button("项目列表");
      const panel = () => document.querySelector<HTMLElement>(".mh-project-flyout-root");
      await act(async () => trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
      await act(async () => vi.advanceTimersByTimeAsync(280));
      const preview = panel()!;
      await act(async () =>
        trigger.dispatchEvent(
          new MouseEvent("mouseout", { bubbles: true, relatedTarget: preview }),
        ),
      );
      await act(async () =>
        preview.dispatchEvent(
          new MouseEvent("mouseover", { bubbles: true, relatedTarget: trigger }),
        ),
      );
      await act(async () => preview.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
      await act(async () => vi.advanceTimersByTimeAsync(150));
      expect(panel()).not.toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(130));
      expect(panel()).toBeNull();
      await act(async () => {
        trigger.focus();
        trigger.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
        );
      });
      expect(panel()?.contains(document.activeElement)).toBe(true);
      await act(async () =>
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        ),
      );
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(f.initial.onSectionChange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps a hover-panel project menu usable and refreshes page sibling mutations", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await act(async () => f.mount(undefined, true));
      const trigger = button("项目列表");
      await act(async () => trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
      await act(async () => vi.advanceTimersByTimeAsync(280));
      const panel = document.querySelector<HTMLElement>(".mh-project-flyout-root")!;
      const row = panel.querySelector('[data-mohen-v121="project-row"]')!;
      await act(async () =>
        trigger.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: panel })),
      );
      await act(async () =>
        panel.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: trigger })),
      );
      await act(async () =>
        row.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            clientX: 130,
            clientY: 140,
            cancelable: true,
          }),
        ),
      );
      const menu = document.querySelector<HTMLElement>(".mh-project-menu")!;
      await act(async () =>
        panel.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: menu })),
      );
      await act(async () => vi.advanceTimersByTimeAsync(600));
      expect(document.querySelector(".mh-project-flyout-root")).not.toBeNull();
      expect(document.querySelector(".mh-project-menu")).not.toBeNull();
      const changed = vi.fn();
      window.addEventListener("mohen:project-navigation-changed", changed);
      try {
        await chooseMenu("置顶");
        expect(f.actions.at(-1)).toEqual({ type: "pin", id: "q", pinned: true });
        expect(changed).toHaveBeenCalledTimes(1);
        const before = f.calls.filter((path) => path === "/api/mohen/navigation").length;
        await act(async () =>
          window.dispatchEvent(
            new CustomEvent("mohen:project-navigation-changed", {
              detail: { source: "projects-page" },
            }),
          ),
        );
        expect(f.calls.filter((path) => path === "/api/mohen/navigation")).toHaveLength(before + 1);
      } finally {
        window.removeEventListener("mohen:project-navigation-changed", changed);
      }
      await act(async () => vi.advanceTimersByTimeAsync(300));
      expect(document.querySelector(".mh-project-flyout-root")).toBeNull();
      expect(f.initial.onCollapsedChange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("uses real mutations for rename, pin, group and native recycle", async () => {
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
    expect(document.querySelector(".mh-project-operation-notice")?.textContent).toContain("任务栏");
    await contextProject("项目新名");
    await chooseMenu("移到电脑回收站");
    expect(document.querySelector(".mh-project-dialog")?.textContent).toContain("系统回收站");
    expect(f.state.projects).toHaveLength(2);
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('.mh-project-dialog button[type="submit"]')!
        .click(),
    );
    expect(f.actions.at(-1)).toEqual({ type: "trash", id: "p", trashed: true });
    expect(button("展开对话：项目新名")).toBeNull();
    expect(button("回收站")).toBeNull();
    expect(document.querySelector('[data-mohen-v121="nav-trash"]')).toBeNull();
    expect(f.state.trashedProjects).toHaveLength(0);
  });
  it("keeps the project and shows real native-operation failures", async () => {
    const f = fixture({ recycleFailure: true, revealFailure: true });
    await act(async () => f.mount());
    await contextProject("项目甲");
    await chooseMenu("在资源管理器中显示");
    expect(document.querySelector(".mh-project-operation-notice")?.textContent).toContain(
      "窗口未确认显示",
    );
    await contextProject("项目甲");
    await chooseMenu("移到电脑回收站");
    await act(async () =>
      document.querySelector<HTMLButtonElement>(".mh-project-dialog button[type=submit]")!.click(),
    );
    expect(document.querySelector(".mh-project-dialog")?.textContent).toContain("操作未确认成功");
    expect(button("展开对话：项目甲")).not.toBeNull();
    expect(f.state.projects).toHaveLength(2);
  });
  it("never calls a legacy soft-trash backend when native recycle capability is absent", async () => {
    const f = fixture();
    f.state.recycleMode = undefined;
    await act(async () => f.mount());
    await contextProject("项目甲");
    await chooseMenu("移到电脑回收站");
    expect(document.querySelector(".mh-project-dialog")).toBeNull();
    expect(document.querySelector(".mh-project-operation-notice")?.textContent).toContain(
      "不支持系统回收站",
    );
    expect(f.actions).toHaveLength(0);
    expect(f.state.projects).toHaveLength(2);
  });
  it("refuses to recycle a currently open project", async () => {
    const f = fixture();
    await act(async () =>
      root.render(
        <MohenWorkspaceNavigation
          {...f.initial}
          section="workspace"
          projects={f.state.projects}
          onProjectsChange={vi.fn()}
          current={{ projectId: "p", active: null, chats: [] }}
        />,
      ),
    );
    const row = button("收起对话：项目甲").closest('[data-mohen-v121="project-row"]')!;
    await act(async () =>
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
    );
    await chooseMenu("移到电脑回收站");
    expect(document.querySelector(".mh-project-dialog")).toBeNull();
    expect(document.querySelector(".mh-project-operation-notice")?.textContent).toContain(
      "当前工程正在打开",
    );
    expect(f.actions).toHaveLength(0);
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
