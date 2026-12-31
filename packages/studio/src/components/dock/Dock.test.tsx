// @vitest-environment happy-dom

import React, { act, type ComponentProps } from "react";
import type { DockviewApi } from "dockview-react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dockLayout from "./dockLayout";
import { Dock } from "./Dock";
import { ownsDockPlainKeys } from "./dockAccessibility";
import { shouldIgnorePlaybackShortcutTarget } from "../../player/lib/playbackShortcuts";
import { parseDockLayout } from "./dockLayoutSchema";
import { useDockLayoutStore } from "./dockLayoutStore";
import { PANEL_IDS, isProfessionalPanel } from "./panelRegistry";
import { CompactHeaderContent } from "./compactHeader";
import { readStudioUiPreferences } from "../../utils/studioUiPreferences";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let dockApi: DockviewApi | null = null;
vi.mock("dockview-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("dockview-react")>();
  return {
    ...actual,
    DockviewReact: (props: ComponentProps<typeof actual.DockviewReact>) =>
      React.createElement(actual.DockviewReact, {
        ...props,
        onReady: (event) => {
          dockApi = event.api;
          props.onReady(event);
        },
      }),
  };
});

const liveObservers = new Set<{ callback: () => void; target?: Element }>();
class ResizeObserverStub {
  private readonly entry: { callback: () => void; target?: Element };
  constructor(callback: () => void) {
    this.entry = { callback };
  }
  observe(target: Element) {
    this.entry.target = target;
    liveObservers.add(this.entry);
  }
  unobserve() {}
  disconnect() {
    liveObservers.delete(this.entry);
  }
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;

vi.mock("./dockLayout", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./dockLayout")>();
  return {
    ...actual,
    applySideMinimums: vi.fn(actual.applySideMinimums),
    addRegisteredPanel: vi.fn(actual.addRegisteredPanel),
  };
});
const applySideMinimums = vi.mocked(dockLayout.applySideMinimums);
const addRegisteredPanel = vi.mocked(dockLayout.addRegisteredPanel);

let root: Root | null = null;

function mount(
  projectId: string | null,
  titles: Partial<Record<(typeof PANEL_IDS)[number], string>> = {},
  options: Omit<ComponentProps<typeof Dock.Root>, "projectId" | "children"> = {},
) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(
      <Dock.Root projectId={projectId} {...options}>
        <Dock.WindowMenu />
        {(options.panels ?? PANEL_IDS).map((id) => (
          <Dock.Panel key={id} id={id} title={titles[id]}>
            <div data-testid={`content-${id}`}>{id}</div>
            {(id === "preview" || id === "timeline") && (
              <CompactHeaderContent id={id}>
                <button data-testid={`toolbar-${id}`}>{id} tool</button>
              </CompactHeaderContent>
            )}
          </Dock.Panel>
        ))}
      </Dock.Root>,
    );
  });
  return host;
}

/** The persisted views of the group holding `id`, after the debounced write lands. */
function persistedGroupOf(id: string): string | undefined {
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  const grid = JSON.stringify(readStudioUiPreferences(undefined, "p1").dockLayout?.grid);
  const groups = [...grid.matchAll(/"views":\[([^\]]*)\]/g)].map((m) => m[1]);
  return groups.find((views) => views.includes(`"${id}"`));
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

// The default Edit layout tabs [compositions|assets|code|catalog] into one
// group and [design|layers|renders|variables] into another; dockview shows
// only the active tab's content per group. `slideshow` is never part of the
// default build — StudioRightPanels opens it itself when the file is one.
const DEFAULT_OPEN = PANEL_IDS.filter((id) => id !== "slideshow" && !isProfessionalPanel(id));
const DEFAULT_VISIBLE = ["preview", "timeline", "mohenChat", "assets"];

describe("Dock on React 19", () => {
  it("mounts every default panel, with active tabs and intentionally retained captions", () => {
    const host = mount("p1");
    for (const id of DEFAULT_VISIBLE) {
      expect(host.querySelector(`[data-testid="content-${id}"]`)).not.toBeNull();
    }
    for (const id of DEFAULT_OPEN.filter(
      (id) => !DEFAULT_VISIBLE.includes(id) && id !== "mohenCaptions",
    )) {
      expect(host.querySelector(`[data-testid="content-${id}"]`)).toBeNull();
    }
    expect(host.querySelector('[data-testid="content-slideshow"]')).toBeNull();
    expect(host.querySelector('[data-testid="content-mohenCaptions"]')).not.toBeNull();
    expect(useDockLayoutStore.getState().visiblePanels).toEqual(new Set(DEFAULT_VISIBLE));
    expect(useDockLayoutStore.getState().openPanels).toEqual(new Set(DEFAULT_OPEN));
  });

  it("portals each singleton's real toolbar into its own native group header, including inactive groups", async () => {
    const host = mount("p1");
    for (const id of ["preview", "timeline"]) {
      expect(host.querySelectorAll(`[data-testid="toolbar-${id}"]`)).toHaveLength(1);
      const toolbar = host.querySelector(`[data-testid="toolbar-${id}"]`)!;
      expect(toolbar.closest(`[data-compact-header-slot="${id}"]`)).not.toBeNull();
      expect(toolbar.closest(".dv-tabs-and-actions-container")).not.toBeNull();
    }
    await act(async () => {
      const preview = dockApi!.getPanel("preview")!;
      const timeline = dockApi!.getPanel("timeline")!;
      timeline.api.moveTo({ group: preview.group, position: "center" });
      preview.api.setActive();
    });
    expect(host.querySelector('[data-compact-header-slot="preview"]')).toBeNull();
    expect(
      host
        .querySelector('[data-testid="toolbar-preview"]')
        ?.closest('[data-mohen-panel="preview"]'),
    ).not.toBeNull();
  });

  it("hides professional tools from default tabs and menus but can reveal them explicitly", async () => {
    const host = mount("p1");
    expect(host.querySelector('[data-tab-panel-id="code"]')).toBeNull();
    const menu = [...host.querySelectorAll("button")].find((b) => b.textContent === "Window");
    await act(async () => menu?.click());
    const checkedItems = () => [...document.querySelectorAll('[role="menuitemcheckbox"]')];
    expect(checkedItems().map((el) => el.textContent)).not.toContain("代码");
    const reveal = [...document.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes("显示专业工具"),
    ) as HTMLElement;
    await act(async () => reveal.click());
    const code = checkedItems().find((el) => el.textContent === "代码") as HTMLElement;
    expect(code?.getAttribute("aria-checked")).toBe("false");
    await act(async () => code.click());
    expect(useDockLayoutStore.getState().visiblePanels.has("code")).toBe(true);
    expect(host.querySelector('[data-testid="content-code"]')).not.toBeNull();
  });

  it("migrates only the old default professional pane group and remembers user reopening", async () => {
    mount("p1");
    for (const id of ["compositions", "code", "catalog"] as const)
      await act(async () => useDockLayoutStore.getState().activatePanel(id));
    await act(async () => useDockLayoutStore.getState().activatePanel("mohenChat"));
    act(() => vi.advanceTimersByTime(1000));
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    // Simulate a layout saved by V12.1, before the compact-default migration.
    const key = "hf-studio-ui-preferences:p1";
    const old = JSON.parse(localStorage.getItem(key)!);
    delete old.compactPanelDefaults;
    localStorage.setItem(key, JSON.stringify(old));
    mount("p1");
    for (const id of ["compositions", "code", "catalog"] as const)
      expect(useDockLayoutStore.getState().openPanels.has(id)).toBe(false);
    expect(readStudioUiPreferences(undefined, "p1").compactPanelDefaults).toBe(true);
    await act(async () => useDockLayoutStore.getState().activatePanel("code"));
    act(() => vi.advanceTimersByTime(1000));
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    mount("p1");
    expect(useDockLayoutStore.getState().visiblePanels.has("code")).toBe(true);
  });

  it("persists a layout change per project and reads it back through the schema", () => {
    mount("p1");
    act(() => useDockLayoutStore.getState().closePanel("renders"));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    const stored = readStudioUiPreferences(undefined, "p1").dockLayout;
    const expected = DEFAULT_OPEN.filter((id) => id !== "renders");
    expect(Object.keys(stored?.panels ?? {}).sort()).toEqual([...expected].sort());
    expect(readStudioUiPreferences(undefined, "p2").dockLayout).toBeUndefined();
  });

  it("closes a panel and reopens it from the store, becoming its group's visible tab", async () => {
    const host = mount("p1");
    act(() => useDockLayoutStore.getState().closePanel("renders"));
    expect(useDockLayoutStore.getState().openPanels.has("renders")).toBe(false);
    expect(host.querySelector('[data-testid="content-renders"]')).toBeNull();
    // dockview's own panel-active event dispatch resolves on a microtask, one
    // tick after the synchronous store call returns; `act(async ...)` is what
    // actually waits for it instead of asserting against pre-flush DOM.
    await act(async () => {
      useDockLayoutStore.getState().togglePanel("renders");
      await Promise.resolve();
    });
    expect(useDockLayoutStore.getState().openPanels.has("renders")).toBe(true);
    expect(host.querySelector('[data-testid="content-renders"]')).not.toBeNull();
  });

  it("keeps a panel's custom title when it is closed and reopened", async () => {
    const host = mount("p1", { renders: "Renders (2)" });
    expect(host.textContent).toContain("Renders (2)");
    act(() => useDockLayoutStore.getState().closePanel("renders"));
    await act(async () => {
      useDockLayoutStore.getState().togglePanel("renders");
      await Promise.resolve();
    });
    expect(host.textContent).toContain("Renders (2)");
  });

  it("reopens a closed panel as a tab of its zone's group, not a new group", () => {
    mount("p1");
    act(() => useDockLayoutStore.getState().activatePanel("compositions"));
    act(() => useDockLayoutStore.getState().closePanel("compositions"));
    act(() => useDockLayoutStore.getState().togglePanel("compositions"));
    expect(persistedGroupOf("compositions")).toContain('"mohenChat"');
  });

  it("reopens a side panel next to the preview when its whole column was closed", () => {
    mount("p1");
    const { closePanel, togglePanel } = useDockLayoutStore.getState();
    for (const id of ["mohenChat", "compositions", "code", "catalog"] as const)
      act(() => closePanel(id));
    act(() => togglePanel("compositions"));
    expect(useDockLayoutStore.getState().openPanels.has("compositions")).toBe(true);
    expect(useDockLayoutStore.getState().visiblePanels.has("compositions")).toBe(true);
  });

  it("reopens a panel in its usual side even when the entire side is closed", () => {
    mount("p1");
    const { closePanel, togglePanel } = useDockLayoutStore.getState();
    for (const id of [
      "design",
      "mohenCaptions",
      "assets",
      "layers",
      "renders",
      "variables",
      "motionBlur",
    ] as const)
      act(() => closePanel(id));
    addRegisteredPanel.mockClear();
    act(() => togglePanel("assets"));
    expect(addRegisteredPanel).toHaveBeenCalledWith(expect.anything(), "assets", {
      referencePanel: "preview",
      direction: "right",
    });
  });

  it("reopens the timeline as its own group, never as a tab of the preview", () => {
    mount("p1");
    act(() => useDockLayoutStore.getState().closePanel("timeline"));
    act(() => useDockLayoutStore.getState().togglePanel("timeline"));
    expect(persistedGroupOf("timeline")).not.toContain('"preview"');
  });

  it("restores the stored layout on the next mount instead of rebuilding the default", () => {
    mount("p1");
    act(() => useDockLayoutStore.getState().closePanel("renders"));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";

    mount("p1");
    expect(useDockLayoutStore.getState().openPanels.has("renders")).toBe(false);
  });

  it("preserves a chosen inspector tab across restored layouts instead of forcing the library", async () => {
    mount("p1");
    await act(async () => useDockLayoutStore.getState().activatePanel("design"));
    act(() => vi.advanceTimersByTime(1000));
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    mount("p1");
    expect(useDockLayoutStore.getState().visiblePanels.has("design")).toBe(true);
    expect(useDockLayoutStore.getState().visiblePanels.has("assets")).toBe(false);
  });

  it("falls back to the default layout when the stored one names an unknown panel", () => {
    localStorage.setItem(
      "hf-studio-ui-preferences:p1",
      JSON.stringify({ dockLayout: { grid: {}, panels: { nope: {} } } }),
    );
    const host = mount("p1");
    expect(host.querySelector('[data-testid="content-preview"]')).not.toBeNull();
  });
});

describe("Dock recovery and compatibility", () => {
  it("activates Design and reveals its hidden group through the real controller", async () => {
    const host = mount("p1");
    const store = useDockLayoutStore.getState();
    await act(async () => store.setZoneVisible("right", false));
    expect(useDockLayoutStore.getState().visiblePanels.has("design")).toBe(false);
    expect(useDockLayoutStore.getState().openPanels.has("design")).toBe(true);
    await act(async () => store.activatePanel("design"));
    expect(useDockLayoutStore.getState().visiblePanels.has("design")).toBe(true);
    expect(host.querySelector('[data-testid="content-design"]')).not.toBeNull();
    expect(useDockLayoutStore.getState().visiblePanels.has("assets")).toBe(false);
    expect(useDockLayoutStore.getState().visiblePanels.has("preview")).toBe(true);
  });

  it("reveals a hidden tab rather than closing it when selected in Window", async () => {
    const host = mount("p1");
    await act(async () => useDockLayoutStore.getState().activatePanel("design"));
    await act(async () => useDockLayoutStore.getState().setZoneVisible("right", false));
    expect(useDockLayoutStore.getState().openPanels.has("assets")).toBe(true);
    expect(useDockLayoutStore.getState().visiblePanels.has("assets")).toBe(false);
    const menu = [...host.querySelectorAll("button")].find((b) => b.textContent === "Window");
    await act(async () => menu?.click());
    const item = [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((el) =>
      el.textContent?.includes("素材"),
    ) as HTMLElement;
    expect(item.getAttribute("aria-checked")).toBe("false");
    await act(async () => item.click());
    expect(useDockLayoutStore.getState().visiblePanels.has("assets")).toBe(true);
    expect(host.querySelector('[data-testid="content-assets"]')).not.toBeNull();
  });
  it("keeps keyboard editing and playback away from focused dock chrome", () => {
    const host = mount("p1");
    for (const control of host.querySelectorAll(
      '.dv-sash, [role="tab"], [data-mohen-dock-control]',
    )) {
      expect(ownsDockPlainKeys(control)).toBe(true);
      expect(shouldIgnorePlaybackShortcutTarget(control)).toBe(true);
    }
    expect(ownsDockPlainKeys(host.querySelector('[data-testid="content-preview"]'))).toBe(false);
  });
  it("exits maximized mode when activating a different group", async () => {
    mount("p1");
    await act(async () => {
      dockApi!.getPanel("preview")!.group.api.maximize();
      useDockLayoutStore.getState().activatePanel("assets");
    });
    expect(dockApi!.hasMaximizedGroup()).toBe(false);
    expect(useDockLayoutStore.getState().visiblePanels.has("assets")).toBe(true);
  });
  it("activates a closed panel in a hidden group", async () => {
    mount("p1");
    await act(async () => {
      useDockLayoutStore.getState().closePanel("assets");
      useDockLayoutStore.getState().setZoneVisible("right", false);
      useDockLayoutStore.getState().activatePanel("assets");
    });
    expect(useDockLayoutStore.getState().visiblePanels.has("assets")).toBe(true);
  });
  it("does not collapse the preview when a side tab has been docked into it", async () => {
    mount("p1");
    const preview = dockApi!.getPanel("preview")!;
    const assets = dockApi!.getPanel("assets")!;
    await act(async () => {
      assets.api.moveTo({ group: preview.group });
      assets.api.setActive();
      useDockLayoutStore.getState().setZoneVisible("right", false);
    });
    expect(preview.group.api.isVisible).toBe(true);
    expect(preview.group.activePanel?.id).toBe("preview");
  });
  it("preserves a just-changed layout on immediate unmount", () => {
    mount("p1");
    act(() => useDockLayoutStore.getState().closePanel("renders"));
    act(() => root?.unmount());
    root = null;
    const stored = readStudioUiPreferences(undefined, "p1").dockLayout;
    expect(stored?.panels.renders).toBeUndefined();
    expect(stored?.panels.preview).toBeDefined();
  });
  it("does not add unavailable panels to a restricted host", async () => {
    mount("p1", {}, { panels: ["assets", "renders"] });
    await act(async () => useDockLayoutStore.getState().activatePanel("mohenChat"));
    expect(useDockLayoutStore.getState().openPanels).toEqual(new Set(["assets", "renders"]));
  });
});

describe("Dock wiring", () => {
  it("re-applies the side minimums when a panel is dragged to another group", () => {
    mount(null);
    applySideMinimums.mockClear();
    const preview = dockApi?.getPanel("preview");
    const design = dockApi?.getPanel("design");
    if (!preview || !design) throw new Error("default layout is missing panels");
    act(() => design.api.moveTo({ group: preview.group }));
    expect(applySideMinimums).toHaveBeenCalled();
  });

  it("makes the sashes keyboard-focusable separators", () => {
    const host = mount(null);
    const sashes = host.querySelectorAll<HTMLElement>('.dv-sash[role="separator"]');
    expect(sashes.length).toBeGreaterThan(0);
    for (const sash of sashes) expect(sash.tabIndex).toBe(0);
  });

  it("re-fits the side columns to the window width when it resizes", () => {
    mount(null);
    const innerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { value: 560, configurable: true });
    try {
      applySideMinimums.mockClear();
      const dockObservers = [...liveObservers].filter(({ target }) =>
        target?.classList.contains("hf-dock"),
      );
      act(() => dockObservers.forEach(({ callback }) => callback()));
      expect(applySideMinimums).toHaveBeenCalledWith(expect.anything(), 560);
    } finally {
      Object.defineProperty(window, "innerWidth", { value: innerWidth, configurable: true });
    }
  });
});

// A host app mounts a subset of Studio's panels under its own storage key and width.
describe("a host's dock", () => {
  const panels = ["preview", "timeline", "assets", "renders"] as const;
  const hostDock = { panels, storageKey: "host-dock" };

  it("builds only its panels, a side column each, and its Window menu lists only them", () => {
    const host = mount("p1", {}, hostDock);
    expect(useDockLayoutStore.getState().openPanels).toEqual(new Set(panels));
    expect(useDockLayoutStore.getState().visiblePanels).toEqual(new Set(panels));
    expect(dockApi?.getPanel("assets")?.group.id).not.toBe(dockApi?.getPanel("renders")?.group.id);
    const menu = [...host.querySelectorAll("button")].find((b) => b.textContent === "Window");
    act(() => menu?.click());
    const items = [...document.querySelectorAll('[role="menuitemcheckbox"]')];
    expect(items.map((i) => i.textContent?.replace("✓", "").trim())).toEqual([
      "Preview",
      "Timeline",
      "Assets",
      "Renders",
    ]);
    expect(items.every((i) => i.getAttribute("aria-checked") === "true")).toBe(true);
  });

  it("keeps its layout alone under its own key, never in Studio's preferences", () => {
    mount("p1", {}, hostDock);
    act(() => useDockLayoutStore.getState().closePanel("renders"));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    const stored = readStudioUiPreferences(undefined, "p1", "host-dock").dockLayout;
    expect(Object.keys(stored?.panels ?? {}).sort()).toEqual(["assets", "preview", "timeline"]);
    expect(readStudioUiPreferences(undefined, "p1").dockLayout).toBeUndefined();
  });

  it("falls back to its default when a stored layout names a panel it lacks", () => {
    mount("p1");
    act(() => {
      vi.advanceTimersByTime(400);
    });
    const studio = readStudioUiPreferences(undefined, "p1").dockLayout;
    act(() => root?.unmount());
    root = null;
    localStorage.setItem("host-dock:p1", JSON.stringify({ dockLayout: studio }));
    mount("p1", {}, hostDock);
    expect(useDockLayoutStore.getState().openPanels).toEqual(new Set(panels));
  });

  it("reopens a panel beside the preview when the panel it reopens near is not in the dock", () => {
    mount("p1", {}, hostDock);
    act(() => useDockLayoutStore.getState().closePanel("assets"));
    act(() => useDockLayoutStore.getState().togglePanel("assets"));
    expect(useDockLayoutStore.getState().visiblePanels.has("assets")).toBe(true);
  });

  it("sizes its sides against its own width, not the window's", () => {
    mount(null, {}, { ...hostDock, dockWidth: () => 700 });
    applySideMinimums.mockClear();
    const dockObservers = [...liveObservers].filter(({ target }) =>
      target?.classList.contains("hf-dock"),
    );
    act(() => dockObservers.forEach(({ callback }) => callback()));
    expect(applySideMinimums).toHaveBeenCalledWith(expect.anything(), 700);
  });
});

describe("parseDockLayout", () => {
  it("rejects shapes that are not a dock layout", () => {
    expect(parseDockLayout(null)).toBeNull();
    expect(parseDockLayout({ grid: {}, panels: {} })).toBeNull();
    expect(
      parseDockLayout({
        grid: {
          width: 1,
          height: 1,
          orientation: "HORIZONTAL",
          root: { type: "leaf", data: { views: ["ghost"] } },
        },
        panels: { ghost: { id: "ghost", contentComponent: "panel" } },
      }),
    ).toBeNull();
  });

  const placed = (views: string[], panelIds: string[]) => ({
    grid: {
      width: 1,
      height: 1,
      orientation: "HORIZONTAL",
      root: { type: "leaf", data: { views } },
    },
    panels: Object.fromEntries(panelIds.map((id) => [id, { id, contentComponent: "panel" }])),
  });

  it("rejects a view that has no panel entry and a panel that no view places", () => {
    expect(parseDockLayout(placed(["preview", "design"], ["preview"]))).toBeNull();
    expect(parseDockLayout(placed(["preview"], ["preview", "design"]))).toBeNull();
    expect(parseDockLayout(placed(["preview", "design"], ["preview", "design"]))).not.toBeNull();
  });
});
