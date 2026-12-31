// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MohenWorkspace } from "./MohenHome";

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
              ],
            }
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

  it("keeps the inspiration and real favorites section functional", async () => {
    await act(async () => root.render(<MohenWorkspace />));
    await openSection("灵感");
    expect(window.location.hash).toBe("#home/inspiration");
    expect(host.querySelector(".mohen-home-project-section")?.parentElement).toBe(
      host.querySelector(".mh-home-fav-assets")?.parentElement,
    );
    expect(host.querySelector(".mh-home-fav-card")?.textContent).toContain("real.png");
    expect(host.querySelector(".mh-home-fav-card")?.textContent).toContain("景别");
    expect(host.querySelector(".mh-home-tools")).toBeNull();
  });
});
