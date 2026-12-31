// @vitest-environment happy-dom

/**
 * The header on the shared primitives: Capture and Inspector grouped, Export separate,
 * hotkey filters unchanged (KTD13). Contexts are mocked, not provided.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buttonSizes, buttonVariants } from "./ui";
import { isTypingTarget } from "@hyperframes/core/typing-target";
import { shouldIgnorePlaybackShortcutTarget } from "../player/lib/playbackShortcuts";
import { useDockLayoutStore } from "./dock/dockLayoutStore";
import { PANEL_IDS, type PanelId } from "./dock/panelRegistry";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const editHistory = {
  canUndo: false,
  canRedo: false,
  undoLabel: undefined as string | undefined,
  redoLabel: undefined as string | undefined,
};
const renderQueue = { isRendering: false, ffmpegMissing: false };
const layout = { rightCollapsed: false, setRightCollapsed: vi.fn(), setRightPanelTab: vi.fn() };
const waitForPendingDomEditSaves = vi.fn().mockResolvedValue(undefined);

vi.mock("../contexts/StudioContext", () => ({
  useStudioShellContext: () => ({
    projectId: "demo",
    editHistory,
    handleUndo: vi.fn(),
    handleRedo: vi.fn(),
    renderQueue,
    waitForPendingDomEditSaves,
  }),
}));

vi.mock("../contexts/PanelLayoutContext", () => ({
  usePanelLayoutContext: () => layout,
}));

vi.mock("../utils/studioTelemetry", () => ({ trackStudioEvent: vi.fn() }));
// Probes the preview server on mount; covered in OpenInDesktopButton.dom.test.tsx.
vi.mock("./OpenInDesktopButton", () => ({ OpenInDesktopButton: () => null }));

const { StudioHeader } = await import("./StudioHeader");
const { ShowThemeToggle } = await import("./ThemeToggle");
const { MohenProjectTitleContext } = await import("../mohen/MohenWorkspaceNavigation");

let mounted: { root: Root; host: HTMLElement } | null = null;

beforeEach(() => {
  editHistory.canUndo = false;
  editHistory.canRedo = false;
  editHistory.undoLabel = undefined;
  editHistory.redoLabel = undefined;
  renderQueue.isRendering = false;
  renderQueue.ffmpegMissing = false;
  vi.clearAllMocks();
});

afterEach(() => {
  delete document.documentElement.dataset.theme;
  useDockLayoutStore.getState().detach();
  useDockLayoutStore
    .getState()
    .sync({ openPanels: new Set(PANEL_IDS), visiblePanels: new Set(PANEL_IDS), activePanel: null });
  if (!mounted) return;
  const { root, host } = mounted;
  mounted = null;
  act(() => root.unmount());
  host.remove();
});

function mount(
  props: {
    inspectorButtonActive?: boolean;
    themeToggle?: boolean;
    projectTitle?: string;
    mohenHost?: boolean;
    capturing?: boolean;
    onExport?: () => void;
    handleCaptureFrameClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
    refreshCaptureFrameTime?: () => void;
  } = {},
): HTMLElement {
  const host = document.createElement("div");
  if (props.mohenHost) host.className = "mohen-edit-shell";
  document.body.append(host);
  const root = createRoot(host);
  mounted = { root, host };
  const headerContent = (
    <StudioHeader
      captureFrameHref="blob:frame"
      captureFrameFilename="frame.png"
      handleCaptureFrameClick={props.handleCaptureFrameClick ?? vi.fn()}
      refreshCaptureFrameTime={props.refreshCaptureFrameTime ?? vi.fn()}
      capturing={props.capturing}
      onExport={props.onExport}
      inspectorButtonActive={props.inspectorButtonActive ?? false}
      inspectorPanelActive={false}
    />
  );
  const header = props.projectTitle ? (
    <MohenProjectTitleContext.Provider value={props.projectTitle}>
      {headerContent}
    </MohenProjectTitleContext.Provider>
  ) : (
    headerContent
  );
  act(() =>
    root.render(
      props.themeToggle ? (
        <ShowThemeToggle.Provider value>{header}</ShowThemeToggle.Provider>
      ) : (
        header
      ),
    ),
  );
  return host;
}

function query(host: HTMLElement, selector: string): HTMLElement {
  const el = host.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`not rendered: ${selector}`);
  return el;
}

/** Every class the recipe asks for, on the element the header rendered. */
function expectRecipe(el: HTMLElement, ...recipes: string[]): void {
  const applied = new Set(el.className.split(/\s+/));
  for (const recipe of recipes) {
    for (const token of recipe.split(/\s+/)) {
      expect(applied, `${token} missing from: ${el.className}`).toContain(token);
    }
  }
}

it("renders Export as the shared primary Button at the medium size", () => {
  const host = mount();

  expectRecipe(
    query(host, '[data-testid="header-export"]'),
    buttonVariants.primary,
    buttonSizes.md,
  );
});

it("no longer renders Undo or Redo in the header", () => {
  const host = mount();

  expect(host.querySelector('[aria-label="Undo"]')).toBeNull();
  expect(host.querySelector('[aria-label="Redo"]')).toBeNull();
});

it("groups Capture and Inspector in one bordered segment, Export outside it", () => {
  const host = mount();
  const group = query(host, '[aria-label="Capture current frame"]').closest(".divide-x");

  expect(group?.contains(query(host, '[aria-label="Inspector"]'))).toBe(true);
  expect(group?.contains(query(host, '[data-testid="header-export"]'))).toBe(false);
  expect(group).not.toBeNull();
});

it("drops the Capture label below 1000px but keeps its accessible name", () => {
  const host = mount();
  const capture = query(host, '[aria-label="Capture current frame"]');

  expect(query(capture, "span").className).toContain("max-[1000px]:hidden");
});

/** The bare token, not a `hover:`/`data-[…]:`-prefixed variant of it. */
function hasToken(className: string, token: string): boolean {
  return className.split(/\s+/).includes(token);
}

it("shows Inspector pressed and filled only when on", () => {
  const host = mount({ inspectorButtonActive: true });
  const on = query(host, '[aria-label="Inspector"]');
  expect(on.getAttribute("aria-pressed")).toBe("true");
  expect(hasToken(on.className, "text-accent-ink")).toBe(true);
  expect(hasToken(on.className, "bg-on")).toBe(true);
  act(() => mounted?.root.unmount());
  mounted?.host.remove();
  mounted = null;

  const off = query(mount(), '[aria-label="Inspector"]');
  expect(off.getAttribute("aria-pressed")).toBe("false");
  expect(hasToken(off.className, "text-accent-ink")).toBe(false);
  expect(hasToken(off.className, "bg-on")).toBe(false);
});

it("keeps Capture a real download link rather than a button", () => {
  // `download` is what saves the frame. A Button here would render a <button>
  // and the control would quietly stop downloading anything.
  const host = mount();
  const capture = query(host, '[aria-label="Capture current frame"]');

  expect(capture.tagName).toBe("A");
  expect(capture.getAttribute("download")).toBe("frame.png");
  // h-full replaces the md height: the group's own h-ctl sets the shared control height.
  expectRecipe(capture, "px-3", "text-step-12");
});

it("classifies the new header controls for the hotkey filters as the old ones were (KTD13)", () => {
  // Every one of these was a <button> or an <a href> before the sweep: never a
  // typing target, always claimed by the playback filter. A primitive that
  // rendered a different element would leak or swallow hotkeys in silence.
  const host = mount();
  const controls = [
    query(host, '[data-testid="header-export"]'),
    query(host, '[aria-label="Inspector"]'),
    query(host, '[aria-label="Capture current frame"]'),
  ];

  for (const el of controls) {
    expect(isTypingTarget(el), el.getAttribute("aria-label") ?? el.tagName).toBe(false);
    expect(shouldIgnorePlaybackShortcutTarget(el), el.tagName).toBe(true);
  }
});

it("shows no theme toggle and leaves the host's data-theme alone when embedded", () => {
  document.documentElement.dataset.theme = "host";
  const host = mount();
  expect(host.querySelector('[aria-label^="Switch to"]')).toBeNull();
  expect(document.documentElement.dataset.theme).toBe("host");
});

it("shows the theme toggle in Studio's own app", () => {
  expect(mount({ themeToggle: true }).querySelector('[aria-label^="Switch to"]')).not.toBeNull();
});

it("renders the MoHen Studio project button with a slash divider and workbench label", () => {
  const host = mount();
  const logo = query(host, 'button[aria-label="MoHen Studio"]');
  expect(logo.querySelector("svg")).not.toBeNull();
  expect(logo.querySelector("strong")?.textContent).toBe("demo");
  expect(logo.querySelector("span")?.textContent).toBe("/");
  expect(logo.querySelector("small")?.textContent).toBe("工作台");
  expect(logo.textContent).toBe("demo/工作台");
});

function byButtonText(root: ParentNode, text: string) {
  const button = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!button) throw new Error("button not rendered: " + text);
  return button;
}
function attachDock(visible: PanelId[] = [...PANEL_IDS]) {
  const controller = {
    open: vi.fn(),
    activate: vi.fn(),
    setTitle: vi.fn(),
    close: vi.fn(),
    setGroupVisible: vi.fn(),
    reset: vi.fn(),
  };
  useDockLayoutStore.getState().attach(controller);
  useDockLayoutStore.getState().sync({
    openPanels: new Set(PANEL_IDS),
    visiblePanels: new Set(visible),
    activePanel: "preview",
  });
  return controller;
}
async function openSettings(host: HTMLElement) {
  await act(async () => query(host, 'button[aria-label="工作台设置"]').click());
  return query(document.body, "[data-mohen-v121-header-settings]");
}
it("shows a single MoHen settings trigger instead of stand-alone duplicated native panel controls", () => {
  const host = mount({ mohenHost: true, themeToggle: true });
  expect(host.querySelector("[data-mohen-v121-header]")).not.toBeNull();
  expect(host.querySelector('button[aria-label="工作台设置"]')).not.toBeNull();
  expect(
    host.querySelector(
      '[aria-label="收起左栏"], [aria-label="展开左栏"], [aria-label="Inspector"]',
    ),
  ).toBeNull();
  expect(host.querySelector("[data-mohen-dock-control]")).toBeNull();
  expect(host.querySelector('[aria-label="Capture current frame"]')).toBeNull();
  expect(host.querySelector('[aria-label^="Switch to"]')).toBeNull();
  expect(host.querySelector(".mohen-record-controls input[type=checkbox]")).not.toBeNull();
  expect(host.querySelector(".mohen-record-controls")?.textContent).toContain("录屏");
  expect(host.querySelector('[data-testid="header-export"]')).not.toBeNull();
});
it("keeps only the project title in the first row and moves the real actions beside all five stages", () => {
  localStorage.removeItem("mohen.stage.v1.demo");
  const host = mount({ mohenHost: true, projectTitle: "本期真实项目" });
  const titlebar = query(host, "[data-mohen-v14-titlebar]");
  expect(titlebar.textContent).toBe("本期真实项目/工作台");
  expect(titlebar.querySelector(".mh-header-actions")).toBeNull();
  expect(host.querySelector(".mh-engine-status, .mh-stage-state")).toBeNull();
  const toolbar = query(host, ".mh-stage-toolbar");
  expect(toolbar.querySelectorAll(".mh-step")).toHaveLength(5);
  expect(toolbar.querySelector(".mohen-record-controls")).not.toBeNull();
  expect(toolbar.querySelector('[aria-label="工作台设置"]')).not.toBeNull();
  expect(toolbar.querySelector('[data-testid="header-export"]')).not.toBeNull();
  expect(host.querySelectorAll('[data-testid="header-export"]')).toHaveLength(1);
  const stage = query(toolbar, '[aria-label="分段精修"]');
  act(() => stage.click());
  expect(stage.getAttribute("aria-current")).toBe("step");
  expect(localStorage.getItem("mohen.stage.v1.demo")).toBe("3");
  localStorage.removeItem("mohen.stage.v1.demo");
});
it("does not move the controls or inject a stage bar into native embedded Studio", () => {
  const host = mount();
  expect(host.querySelector("[data-mohen-v14-titlebar], .mh-stage-toolbar")).toBeNull();
  expect(
    query(host, ".mh-studio-header").contains(query(host, '[data-testid="header-export"]')),
  ).toBe(true);
});
it("shows 11 daily panels, reveals all 14 professional and daily panels, and resets layout", async () => {
  const controller = attachDock(PANEL_IDS.filter((id) => id !== "mohenChat" && id !== "design"));
  const host = mount({ mohenHost: true });
  const settings = await openSettings(host);
  await act(async () => byButtonText(settings, "窗口布局").click());
  const daily = [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];
  expect(daily).toHaveLength(11);
  const titles = (items: HTMLElement[]) =>
    items.map((item) => item.querySelector("span.truncate")?.textContent?.trim());
  for (const name of ["合成", "代码", "组件"]) expect(titles(daily)).not.toContain(name);
  const showProfessional = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent?.includes("显示专业工具"),
  );
  expect(showProfessional).toBeDefined();
  await act(async () => showProfessional!.click());
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];
  expect(items).toHaveLength(14);
  for (const name of ["合成", "代码", "组件"]) expect(titles(items)).toContain(name);
  for (const title of titles(daily)) expect(titles(items)).toContain(title);
  const chat = items.find((item) => item.textContent?.includes("AI 对话"))!;
  const design = items.find((item) => item.textContent?.includes("属性"))!;
  expect(chat.getAttribute("aria-checked")).toBe("false");
  expect(design.getAttribute("aria-checked")).toBe("false");
  await act(async () => chat.click());
  expect(controller.activate).toHaveBeenCalledWith("mohenChat");
  // Reopen the real Window menu if its normal activation closed that layer.
  if (!document.querySelector('[role="menuitemcheckbox"]')) {
    const panel =
      document.querySelector<HTMLElement>("[data-mohen-v121-header-settings]") ??
      (await openSettings(host));
    await act(async () => byButtonText(panel, "窗口布局").click());
  }
  const reset = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
    item.textContent?.includes("恢复默认布局"),
  )!;
  expect(reset).not.toBeNull();
  await act(async () => reset.click());
  expect(controller.reset).toHaveBeenCalledTimes(1);
});
it("reports the host's dark workbench theme without offering a partial native theme toggle", async () => {
  const host = mount({ mohenHost: true });
  const settings = await openSettings(host);
  expect(settings.textContent).toContain("工作台统一深色主题");
  expect(settings.querySelector('[aria-label^="Switch to"]')).toBeNull();
});
it("preserves the actual PNG link, refresh and handler inside settings", async () => {
  const capture = vi.fn((event: React.MouseEvent<HTMLAnchorElement>) => event.preventDefault());
  const refresh = vi.fn();
  const host = mount({
    mohenHost: true,
    handleCaptureFrameClick: capture,
    refreshCaptureFrameTime: refresh,
    themeToggle: true,
  });
  const settings = await openSettings(host);
  const anchor = query(settings, '[aria-label="Capture current frame"]');
  expect(anchor.tagName).toBe("A");
  expect(anchor.getAttribute("download")).toBe("frame.png");
  expect(anchor.getAttribute("href")).toBe("blob:frame");
  expect(settings.querySelector('[aria-label^="Switch to"]')).not.toBeNull();
  await act(async () => {
    anchor.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    anchor.click();
  });
  expect(refresh).toHaveBeenCalled();
  expect(capture).toHaveBeenCalledTimes(1);
  expect(settings.querySelector("[data-mohen-v121-history-status]")?.textContent).toContain(
    "尚未接入",
  );
});
it.each([
  { rendering: false, missing: false, label: "导出视频" },
  { rendering: true, missing: false, label: "渲染中…" },
  { rendering: false, missing: true, label: "导出 · FFmpeg 缺失" },
])(
  "MoHen export remains a real panel entry (rendering=$rendering missing=$missing)",
  ({ rendering, missing, label }) => {
    renderQueue.isRendering = rendering;
    renderQueue.ffmpegMissing = missing;
    const onExport = vi.fn();
    const host = mount({ mohenHost: true, onExport });
    const button = query(host, '[data-testid="header-export"]') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.textContent).toContain(label);
    act(() => button.click());
    expect(layout.setRightPanelTab).toHaveBeenCalledWith("renders");
    expect(layout.setRightCollapsed).not.toHaveBeenCalled();
    expect(onExport).not.toHaveBeenCalled();
  },
);
it("keeps the native embedded export-start semantics and prevents duplicate in-progress rendering", () => {
  const onExport = vi.fn();
  const host = mount({ onExport });
  act(() => query(host, '[data-testid="header-export"]').click());
  expect(onExport).toHaveBeenCalledTimes(1);
  expect(layout.setRightPanelTab).toHaveBeenCalledWith("renders");
  expect(layout.setRightCollapsed).toHaveBeenCalledWith(false);
  act(() => mounted?.root.unmount());
  mounted?.host.remove();
  mounted = null;
  renderQueue.isRendering = true;
  const busy = query(mount({ onExport }), '[data-testid="header-export"]') as HTMLButtonElement;
  expect(busy.disabled).toBe(true);
  act(() => busy.click());
  expect(onExport).toHaveBeenCalledTimes(1);
});
it("retains the MoHen native asset Ctrl+K shortcut even while secondary controls are tucked away", async () => {
  const controller = attachDock();
  const host = mount({ mohenHost: true });
  const search = document.createElement("input");
  search.setAttribute("aria-label", "Search assets");
  host.appendChild(search);
  const event = new KeyboardEvent("keydown", { ctrlKey: true, key: "k", cancelable: true });
  await act(async () => {
    window.dispatchEvent(event);
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(event.defaultPrevented).toBe(true);
  expect(controller.activate).toHaveBeenCalledWith("assets");
  expect(document.activeElement).toBe(search);
});

it("shows the actual shared project title from the MoHen workspace", () => {
  const host = mount({ mohenHost: true, projectTitle: "第一个创作项目" });
  expect(query(host, 'button[aria-label="MoHen Studio"] strong').textContent).toBe(
    "第一个创作项目",
  );
});
