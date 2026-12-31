// @vitest-environment happy-dom

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDockLayoutStore, type DockController } from "../components/dock/dockLayoutStore";
import { PANEL_IDS, type PanelId } from "../components/dock/panelRegistry";
import { ownsDockPlainKeys } from "../components/dock/dockAccessibility";
import { MohenRightRail } from "./MohenRightRail";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function controllerMock(): DockController {
  return {
    open: vi.fn(),
    activate: vi.fn(),
    close: vi.fn(),
    setTitle: vi.fn(),
    setGroupVisible: vi.fn(),
    reset: vi.fn(),
  };
}

function seed({
  visible = [],
  lastRight,
  panels = PANEL_IDS,
}: {
  visible?: PanelId[];
  lastRight?: PanelId;
  panels?: readonly PanelId[];
} = {}) {
  const controller = controllerMock();
  useDockLayoutStore.setState({
    controller,
    panels,
    openPanels: new Set(panels),
    visiblePanels: new Set(visible),
    lastActive: lastRight ? { right: lastRight } : {},
    activePanel: null,
  });
  return controller;
}

let root: Root | null = null;
function renderRail() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<MohenRightRail />));
  return host;
}

function button(host: HTMLElement, label: string) {
  const found = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

async function openMore(host: HTMLElement) {
  await act(async () => {
    button(host, "更多工具").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"][data-mohen-rail-panel]')];
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  useDockLayoutStore.setState({
    controller: null,
    panels: PANEL_IDS,
    openPanels: new Set(PANEL_IDS),
    visiblePanels: new Set(PANEL_IDS),
    lastActive: {},
    activePanel: null,
  });
});

describe("MoHen consolidated right rail", () => {
  it("exposes exactly four primary entry buttons, one collapse and one More", () => {
    seed({ visible: ["assets"], lastRight: "assets" });
    const host = renderRail();
    expect([...host.querySelectorAll("button")].map((el) => el.getAttribute("aria-label"))).toEqual(
      ["收起右栏", "打开素材", "打开字幕", "打开属性", "打开图层", "更多工具"],
    );
    expect(button(host, "打开素材").getAttribute("aria-pressed")).toBe("true");
    expect(button(host, "打开属性").getAttribute("aria-pressed")).toBe("false");
    expect(ownsDockPlainKeys(button(host, "打开属性"))).toBe(true);
    expect(ownsDockPlainKeys(button(host, "更多工具"))).toBe(true);
  });

  it("activates available panels through the real Dock store including closed panels", () => {
    const controller = seed({ visible: ["assets"] });
    useDockLayoutStore.setState({ openPanels: new Set<PanelId>(["assets"]) });
    const host = renderRail();
    act(() => button(host, "打开字幕").click());
    expect(controller.activate).toHaveBeenCalledWith("mohenCaptions");
    act(() =>
      useDockLayoutStore.setState({
        visiblePanels: new Set<PanelId>(["mohenCaptions"]),
        lastActive: { right: "mohenCaptions" },
      }),
    );
    expect(button(host, "打开字幕").getAttribute("aria-pressed")).toBe("true");
    expect(button(host, "打开素材").getAttribute("aria-pressed")).toBe("false");
  });

  it("restores the last visible panel after collapse instead of always opening assets", () => {
    const controller = seed({ visible: ["design"], lastRight: "design" });
    const host = renderRail();
    act(() => button(host, "收起右栏").click());
    expect(controller.setGroupVisible).toHaveBeenCalledWith("design", false);
    act(() =>
      useDockLayoutStore.setState({
        visiblePanels: new Set<PanelId>(),
        lastActive: { right: "variables" },
      }),
    );
    expect(button(host, "展开右栏").getAttribute("aria-expanded")).toBe("false");
    act(() => button(host, "展开右栏").click());
    expect(controller.activate).toHaveBeenLastCalledWith("design");
  });

  it("does not restore a prior project's panel when the controller changes", () => {
    seed({ visible: ["design"], lastRight: "design" });
    const host = renderRail();
    const next = controllerMock();
    act(() =>
      useDockLayoutStore.setState({
        controller: next,
        visiblePanels: new Set<PanelId>(),
        lastActive: { right: "layers" },
      }),
    );
    act(() => button(host, "展开右栏").click());
    expect(next.activate).toHaveBeenCalledWith("layers");
  });

  it("offers correctly named native secondary panels without another Export entry", async () => {
    const controller = seed({ visible: ["motionBlur"], lastRight: "motionBlur" });
    const host = renderRail();
    expect(button(host, "更多工具").classList.contains("active")).toBe(true);
    const rows = await openMore(host);
    expect(rows.map((el) => el.textContent)).toEqual(["变量", "动感模糊", "幻灯片"]);
    expect(rows[1]?.getAttribute("aria-current")).toBe("true");
    expect(ownsDockPlainKeys(rows[0])).toBe(true);
    act(() => rows[2]?.click());
    expect(controller.activate).toHaveBeenCalledWith("slideshow");
    expect(controller.close).not.toHaveBeenCalled();
  });

  it("does not offer unregistered panels in a restricted native host", () => {
    const controller = seed({
      panels: ["assets", "design"],
      visible: ["assets", "design"],
      lastRight: "design",
    });
    const host = renderRail();
    expect([...host.querySelectorAll("button")].map((el) => el.getAttribute("aria-label"))).toEqual(
      ["收起右栏", "打开属性"],
    );
    act(() => button(host, "打开属性").click());
    expect(controller.activate).toHaveBeenCalledWith("design");
    expect(controller.activate).not.toHaveBeenCalledWith("assets");
  });
});
