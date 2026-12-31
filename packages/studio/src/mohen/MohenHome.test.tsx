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
    vi.fn().mockImplementation(async (path) => ({
      ok: true,
      json: async () =>
        path === "/api/assets/global"
          ? {
              assets: [
                { id: "asset", type: "image", name: "real.png", favorite: true, tags: ["景别"] },
                { id: "sound", type: "audio", name: "voice.mp3", favorite: false, tags: ["配音"] },
              ],
            }
          : path === "/api/projects/real/assets/global/adopt"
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
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="目标项目"]')!;
    await act(async () => {
      select.value = "real";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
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
});
