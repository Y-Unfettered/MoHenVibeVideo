// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MohenWorkspace } from "./MohenHome";
import { takeHomeChatIntent } from "./mohenHomeChatNavigation";

vi.mock("../App", () => ({ StudioApp: () => null }));
vi.mock("./MohenRecordingControls", () => ({ MohenRecordingControls: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = "#home";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async (path, init) => ({
      ok: true,
      json: async () =>
        path === "/api/assets/global"
          ? {
              assets: [
                { id: "asset", type: "image", name: "real.png", favorite: true, tags: ["景别"] },
                { id: "sound", type: "audio", name: "voice.mp3", favorite: false, tags: ["配音"] },
              ],
            }
          : path === "/api/projects" && init?.method === "POST"
            ? { id: "created", title: "从灵感新建" }
            : path === "/api/projects/real/assets/global/adopt" ||
                path === "/api/projects/created/assets/global/adopt"
              ? { path: "assets/global/real.png", reused: false }
              : { projects: [{ id: "real", title: "真实项目" }] },
    })),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function openSection(label: string) {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  expect(button).not.toBeNull();
  await act(async () => button.click());
}

describe("MoHen home excludes placeholder tools", () => {
  it("retains real project entries and navigation, but renders no fake tool cards", async () => {
    await act(async () => root.render(<MohenWorkspace />));
    expect(host.textContent).toContain("真实项目");
    expect(host.querySelectorAll(".mh-tool-quick button, .mohen-tools-grid article")).toHaveLength(
      0,
    );
    expect(host.textContent).not.toContain("待接入");
    const link = Array.from(host.querySelectorAll<HTMLButtonElement>(".mh-home-tools button")).find(
      (b) => b.textContent?.includes("查看自定义"),
    )!;
    expect(link).not.toBeNull();
    await act(async () => link.click());
    expect(window.location.hash).toBe("#home/tools");
    expect(host.querySelectorAll(".mh-tool-quick button, .mohen-tools-grid article")).toHaveLength(
      0,
    );
    expect(host.textContent).toContain("后续计划接入 ACE 音乐、IndexTTS、AE MCP Pro");
    expect(host.textContent).not.toContain("待接入");
    await openSection("首页");
    expect(host.textContent).toContain("真实项目");
  });

  it("browses real inspiration in one gallery and filters it by favorites, media and tags", async () => {
    localStorage.setItem("mohen.inspiration-projects.v1", JSON.stringify(["real"]));
    await act(async () => root.render(<MohenWorkspace />));
    await openSection("灵感");
    expect(window.location.hash).toBe("#home/inspiration");
    expect(host.querySelector(".mh-inspiration-heading h1")?.textContent).toBe("找灵感");
    expect(host.querySelectorAll(".mh-inspiration-card")).toHaveLength(3);
    expect(host.querySelector(".mh-inspiration-card[data-kind='project']")?.textContent).toContain(
      "真实项目",
    );
    expect(host.querySelector(".mh-inspiration-card[data-kind='image']")?.textContent).toContain(
      "景别",
    );
    const category = (label: string) =>
      [...host.querySelectorAll<HTMLButtonElement>(".mh-inspiration-categories button")].find(
        (b) => b.textContent?.trim() === label,
      )!;
    await act(async () => category("我的收藏").click());
    expect(host.querySelectorAll(".mh-inspiration-card")).toHaveLength(2);
    await act(async () => category("音频").click());
    expect(host.querySelectorAll(".mh-inspiration-card")).toHaveLength(1);
    expect(host.querySelector(".mh-inspiration-card")?.textContent).toContain("voice.mp3");
    await act(async () => category("景别").click());
    expect(host.querySelectorAll(".mh-inspiration-card")).toHaveLength(1);
    expect(host.querySelector(".mh-inspiration-card")?.textContent).toContain("real.png");
    expect(host.querySelector(".mh-home-tools")).toBeNull();
  });

  it("hands real inspiration into a new conversation in the chosen existing project", async () => {
    await act(async () => root.render(<MohenWorkspace />));
    await openSection("灵感");
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="引用 real.png"]')!.click(),
    );
    expect(host.querySelector(".mh-inspiration-composer")).not.toBeNull();
    expect(host.querySelector(".mh-inspiration-chips")?.textContent).toContain("real.png");
    await openSection("选择项目");
    await openSection("选择项目 真实项目");
    await act(async () =>
      host
        .querySelector<HTMLFormElement>(".mh-inspiration-composer")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(window.location.hash).toContain("real");
    const intent = takeHomeChatIntent("real");
    expect(intent).toMatchObject({
      kind: "create",
      name: "灵感与创作",
      pendingAssets: ["assets/global/real.png"],
    });
    expect(intent?.kind === "create" && intent.draft).toContain("本期文件：assets/global/real.png");
  });
  it("removes a project without removing the inspiration and can save an independent browser draft", async () => {
    await act(async () => root.render(<MohenWorkspace />));
    await openSection("灵感");
    await openSection("引用 real.png");
    await openSection("选择项目");
    await openSection("选择项目 真实项目");
    expect(host.querySelector(".mh-inspiration-project-toggle")?.textContent).toContain("真实项目");
    await openSection("不在项目中工作");
    expect(host.querySelector(".mh-inspiration-project-toggle")?.textContent).toContain("选择项目");
    expect(host.querySelector(".mh-inspiration-chips")?.textContent).toContain("real.png");
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(".mh-inspiration-compose-bottom button[type=submit]")!
        .click(),
    );
    expect(window.location.hash).toBe("#home/inspiration");
    expect(host.querySelector(".mh-inspiration-compose-bottom")?.textContent).toContain("已保存");
    expect(JSON.parse(localStorage.getItem("mohen.inspiration.idea.v1")!).references).toEqual([
      { id: "asset", kind: "asset", key: "asset:asset", label: "real.png" },
    ]);
    await openSection("首页");
    await openSection("灵感");
    await act(async () => host.querySelector<HTMLButtonElement>(".mh-inspiration-launch")!.click());
    expect(host.querySelector(".mh-inspiration-chips")?.textContent).toContain("real.png");
  });
  it("uses the shared project creation dialog and cancellation preserves the composer", async () => {
    await act(async () => root.render(<MohenWorkspace />));
    await openSection("灵感");
    await openSection("引用 real.png");
    await openSection("选择项目");
    const newProject = () =>
      [...host.querySelectorAll<HTMLButtonElement>(".mh-inspiration-project-actions button")].find(
        (b) => b.textContent?.trim() === "新建项目",
      )!;
    await act(async () => newProject().click());
    expect(host.querySelector(".mohen-home-dialog[role='dialog']")).not.toBeNull();
    expect(host.querySelector(".mohen-home-dialog")?.textContent).toContain("选择画布比例");
    await openSection("取消新建");
    expect(host.querySelector(".mohen-home-dialog")).toBeNull();
    expect(host.querySelector(".mh-inspiration-chips")?.textContent).toContain("real.png");
    await openSection("选择项目");
    await act(async () => newProject().click());
    const input = host.querySelector<HTMLInputElement>('input[aria-label="项目名称"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "从灵感新建",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(
      host.querySelector<HTMLButtonElement>(".mohen-home-dialog button[type='submit']")?.disabled,
    ).toBe(false);
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".mohen-home-dialog button[type='submit']")!.click(),
    );
    expect(host.querySelector(".mohen-home-dialog")).toBeNull();
    expect(host.querySelector(".mh-inspiration-project-toggle")?.textContent).toContain(
      "从灵感新建",
    );
    expect(window.location.hash).toBe("#home/inspiration");
    expect(host.querySelector(".mh-inspiration-chips")?.textContent).toContain("real.png");
  });
  it("opens a new conversation from the main entry without creating a project", async () => {
    await act(async () => root.render(<MohenWorkspace />));
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".mh-hero-actions button")!.click(),
    );
    expect(window.location.hash).toBe("#home/chat");
    expect(host.querySelector(".mh-new-chat-page .mh-inspiration-composer")).not.toBeNull();
    expect(host.querySelector(".mh-new-chat-welcome")?.textContent).toContain("这期要做什么");
    expect(host.querySelector(".mh-inspiration-project-toggle")?.textContent).toContain("选择项目");
    expect(host.querySelector(".mohen-home-dialog")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });
  it("opens project-specific new chat and can browse inspiration without losing selection", async () => {
    window.location.hash = "#home/chat?project=real";
    await act(async () => root.render(<MohenWorkspace />));
    expect(host.querySelector(".mh-inspiration-project-toggle")?.textContent).toContain("真实项目");
    const browse = [...host.querySelectorAll<HTMLButtonElement>(".mh-new-chat-action")].find((b) =>
      b.textContent?.includes("从灵感中引用"),
    )!;
    await act(async () => browse.click());
    expect(window.location.hash).toBe("#home/inspiration");
    expect(host.querySelector(".mh-inspiration-project-toggle")?.textContent).toContain("真实项目");
    await openSection("引用 real.png");
    expect(host.querySelector(".mh-inspiration-chips")?.textContent).toContain("real.png");
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(".mh-inspiration-compose-bottom button[type=submit]")!
        .click(),
    );
    const intent = takeHomeChatIntent("real");
    expect(intent).toMatchObject({ kind: "create", pendingAssets: ["assets/global/real.png"] });
  });
});
