// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MohenAllProjects } from "./MohenAllProjects";
import {
  readProjectNavigation,
  mutateProjectNavigation,
  type NavigationSnapshot,
} from "./mohenProjectNavigationClient";

vi.mock("./mohenProjectNavigationClient", () => ({
  readProjectNavigation: vi.fn(),
  mutateProjectNavigation: vi.fn(),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const snapshot: NavigationSnapshot = {
  projects: [
    { id: "p", title: "工程甲", pinned: false, groupId: null, updatedAt: 1, order: 2 },
    { id: "q", title: "工程乙", pinned: false, groupId: "g", updatedAt: 2, order: 1 },
  ],
  trashedProjects: [
    { id: "trash", title: "回收工程", pinned: false, groupId: null, updatedAt: 0, order: 3 },
  ],
  groups: [{ id: "g", name: "动画分组" }],
  sort: "recent",
  chatPins: {},
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const open = vi.fn(() => true);
const create = vi.fn();
const favorite = vi.fn();
const onChange = vi.fn();
function page(query = "") {
  return (
    <MohenAllProjects
      projects={snapshot.projects}
      favorites={[]}
      query={query}
      onOpenProject={open}
      onCreateProject={create}
      onFavoriteProject={favorite}
      onProjectsChange={onChange}
    />
  );
}
async function click(label: string) {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  expect(button).not.toBeNull();
  await act(async () => button.click());
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readProjectNavigation).mockResolvedValue(snapshot);
  vi.mocked(mutateProjectNavigation).mockResolvedValue({ ...snapshot, sort: "manual" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("all projects page", () => {
  it("shows real group and project counts, drills down and opens the selected project", async () => {
    await act(async () => root.render(page()));
    expect(host.textContent).toContain("1 个分组 · 2 个项目");
    expect(host.querySelectorAll(".mh-all-projects-card")).toHaveLength(2);
    expect(host.textContent).not.toContain("回收工程");
    await click("打开分组：动画分组");
    expect(host.textContent).toContain("工程乙");
    expect(host.textContent).not.toContain("工程甲");
    await click("打开项目：工程乙");
    expect(open).toHaveBeenCalledWith(snapshot.projects[1]);
    await click("返回所有项目");
    expect(host.textContent).toContain("工程甲");
  });
  it("shares actual sort state, searches through groups and reuses the project creation callback", async () => {
    await act(async () => root.render(page("乙")));
    expect(host.querySelectorAll(".mh-all-projects-card")).toHaveLength(1);
    expect(host.textContent).toContain("工程乙");
    await click("所有项目排序");
    const manual = [...host.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) =>
      b.textContent?.includes("手动排序"),
    )!;
    await act(async () => manual.click());
    expect(mutateProjectNavigation).toHaveBeenCalledWith({ type: "sort", sort: "manual" });
    expect(onChange).toHaveBeenCalledWith(snapshot.projects);
    await click("所有项目新建");
    const newProject = [...host.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) =>
      b.textContent?.includes("新建项目"),
    )!;
    await act(async () => newProject.click());
    expect(create).toHaveBeenCalledTimes(1);
  });
});
