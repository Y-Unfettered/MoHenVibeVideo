import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
} from "dockview-react";
import { readStudioUiPreferences, writeStudioUiPreferences } from "../../utils/studioUiPreferences";
import { installDockAccessibility } from "./dockAccessibility";
import { CompactHeaderContext, type CompactPanel } from "./compactHeader";
import { DockStripActions } from "./DockStripActions";
import { DockTab } from "./DockTab";
import { installTabFill } from "./dockTabFill";
import {
  addRegisteredPanel,
  applySideMinimums,
  buildEditLayout,
  registerDockPanels,
} from "./dockLayout";
import { DOCK_PANEL_COMPONENT, parseDockLayout } from "./dockLayoutSchema";
import {
  useDockLayoutStore,
  toggleVisiblePanel,
  type DockController,
  type DockSnapshot,
} from "./dockLayoutStore";
import {
  PANEL_DEFINITIONS,
  PANEL_IDS,
  isMohenHost,
  isProfessionalPanel,
  isPanelId,
  panelsInZone,
  panelZone,
  panelTitle,
  type PanelDefinition,
  type PanelId,
} from "./panelRegistry";
import "./dock.css";
import { Menu, MenuCheckboxItem, MenuItem, MenuSeparator } from "../ui";

const PERSIST_DEBOUNCE_MS = 250;

type Slots = Partial<Record<PanelId, HTMLElement>>;

interface SlotsContextValue {
  slots: Slots;
  registerSlot: (id: PanelId, element: HTMLElement | null) => void;
}

const SlotsContext = createContext<SlotsContextValue | null>(null);

function useSlots(): SlotsContextValue {
  const value = useContext(SlotsContext);
  if (!value) throw new Error("Dock.Panel must be rendered inside Dock.Root");
  return value;
}

/** The element dockview mounts for a panel; Dock.Panel portals the real content into it. */
function PanelSlot({ api }: IDockviewPanelProps) {
  const { registerSlot } = useSlots();
  const id = api.id;
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      if (isPanelId(id)) registerSlot(id, element);
    },
    [id, registerSlot],
  );
  return (
    <div
      ref={ref}
      data-mohen-zone={isPanelId(id) ? PANEL_DEFINITIONS[id].zone : undefined}
      data-mohen-panel={id}
      className="h-full w-full min-h-0 min-w-0 overflow-hidden"
    />
  );
}

const COMPONENTS = { [DOCK_PANEL_COMPONENT]: PanelSlot };

function snapshot(api: DockviewApi): DockSnapshot {
  const openPanels = new Set<PanelId>();
  const visiblePanels = new Set<PanelId>();
  for (const panel of api.panels) {
    if (!isPanelId(panel.id)) continue;
    openPanels.add(panel.id);
    if (panel.api.isVisible && panel.group.api.isVisible) visiblePanels.add(panel.id);
  }
  const groupActivePanels = api.groups.flatMap((group) => {
    const id = group.activePanel?.id;
    return isPanelId(id) ? [id] : [];
  });
  const active = api.activePanel?.id;
  return {
    openPanels,
    visiblePanels,
    activePanel: isPanelId(active) ? active : null,
    groupActivePanels,
  };
}

interface DockOptions {
  panels: readonly PanelId[];
  storageKey?: string | undefined;
  dockWidth: () => number;
}

function createController(
  api: DockviewApi,
  options: DockOptions,
  changed: () => void,
): DockController {
  const open = (id: PanelId) => {
    if (!options.panels.includes(id) || api.getPanel(id)) return;
    const zone = panelZone(id, options.panels);
    const reopen = PANEL_DEFINITIONS[id].reopen;
    // Side columns are tab groups; preview and timeline are separate groups in the centre.
    const sibling =
      zone === "center"
        ? undefined
        : panelsInZone(zone, options.panels).find((other) => {
            const panel = api.getPanel(other);
            return (
              other !== id &&
              panel &&
              panel.group.panels.every(
                (p) => isPanelId(p.id) && panelZone(p.id, options.panels) === zone,
              )
            );
          });
    if (sibling) {
      addRegisteredPanel(api, id, { referencePanel: sibling, direction: "within" });
      return;
    }
    if (zone !== "center") {
      const anchor = api.getPanel("preview");
      addRegisteredPanel(
        api,
        id,
        anchor ? { referencePanel: "preview", direction: zone } : { direction: zone },
      );
    } else {
      addRegisteredPanel(
        api,
        id,
        api.getPanel(reopen.near)
          ? { referencePanel: reopen.near, direction: reopen.direction }
          : { direction: id === "preview" ? "above" : "below" },
      );
    }
  };
  return {
    open: (id) => {
      open(id);
      changed();
    },
    activate: (id) => {
      if (!options.panels.includes(id)) return;
      const existing = api.getPanel(id);
      if (api.hasMaximizedGroup() && !existing?.group.api.isMaximized()) api.exitMaximizedGroup();
      open(id);
      const panel = api.getPanel(id);
      panel?.group.api.setVisible(true);
      panel?.api.setActive();
      changed();
    },
    close: (id) => {
      const panel = api.getPanel(id);
      if (panel) {
        api.removePanel(panel);
        changed();
      }
    },
    setTitle: (id, title) => api.getPanel(id)?.api.setTitle(title),
    setGroupVisible: (id, visible) => {
      const group = api.getPanel(id)?.group;
      if (!group) return;
      if (!visible) {
        const zone = panelZone(id, options.panels);
        const other = group.panels.find(
          (p) => isPanelId(p.id) && panelZone(p.id, options.panels) !== zone,
        );
        if (other) {
          if (
            group.activePanel &&
            isPanelId(group.activePanel.id) &&
            panelZone(group.activePanel.id, options.panels) === zone
          )
            other.api.setActive();
          changed();
          return;
        }
      }
      group.api.setVisible(visible);
      changed();
    },
    reset: () => {
      buildEditLayout(api, options.dockWidth(), options.panels);
      changed();
    },
  };
}

function restoreOrBuild(api: DockviewApi, projectId: string | null, options: DockOptions) {
  const { dockLayout, compactPanelDefaults } = readStudioUiPreferences(
    undefined,
    projectId,
    options.storageKey,
  );
  const stored = parseDockLayout(dockLayout, options.panels);
  if (stored) {
    try {
      api.fromJSON(stored);
      if (isMohenHost(options.panels) && !compactPanelDefaults) {
        const chat = api.getPanel("mohenChat");
        const group = chat?.group;
        if (
          group &&
          group.activePanel?.id === "mohenChat" &&
          group.panels.length === 4 &&
          group.panels.every(
            (p) => p.id === "mohenChat" || (isPanelId(p.id) && isProfessionalPanel(p.id)),
          )
        ) {
          for (const panel of [...group.panels]) {
            if (panel.id !== "mohenChat") api.removePanel(panel);
          }
        }
        writeStudioUiPreferences(
          { dockLayout: api.toJSON(), compactPanelDefaults: true },
          undefined,
          projectId,
          options.storageKey,
        );
      }
      return;
    } catch {
      /* a layout the schema accepted but dockview cannot load: start over */
    }
  }
  buildEditLayout(api, options.dockWidth(), options.panels);
  if (isMohenHost(options.panels))
    writeStudioUiPreferences(
      { compactPanelDefaults: true },
      undefined,
      projectId,
      options.storageKey,
    );
}

const windowWidth = () => window.innerWidth;

function Root({
  projectId,
  panels = PANEL_IDS,
  storageKey,
  dockWidth = windowWidth,
  children,
}: {
  projectId: string | null;
  panels?: readonly PanelId[];
  storageKey?: string;
  dockWidth?: () => number;
  children: ReactNode;
}) {
  const [slots, setSlots] = useState<Slots>({});
  const [headerSlots, setHeaderSlots] = useState<Partial<Record<CompactPanel, HTMLElement>>>({});
  const registerHeader = useCallback((id: CompactPanel, element: HTMLElement | null) => {
    setHeaderSlots((prev) => {
      if (prev[id] === (element ?? undefined)) return prev;
      const next = { ...prev };
      if (element) next[id] = element;
      else delete next[id];
      return next;
    });
  }, []);
  const registerSlot = useCallback((id: PanelId, element: HTMLElement | null) => {
    setSlots((prev) => {
      if (prev[id] === (element ?? undefined)) return prev;
      const next = { ...prev };
      if (element) next[id] = element;
      else delete next[id];
      return next;
    });
  }, []);

  const disposeRef = useRef<() => void>(() => {});
  useEffect(() => () => disposeRef.current(), []);

  const onReady = useCallback(
    ({ api }: DockviewReadyEvent) => {
      disposeRef.current();
      const options = { panels, storageKey, dockWidth };
      registerDockPanels(api, panels);
      restoreOrBuild(api, projectId, options);
      applySideMinimums(api, dockWidth());
      const root = api.groups[0]?.element.closest<HTMLElement>(".hf-dock");
      const disposeAccessibility = root ? installDockAccessibility(api, root) : () => {};
      const disposeTabFill = root ? installTabFill(api, root) : () => {};
      // Sides size against dockWidth, the window by default; the dock's own box lags a resize.
      const resizeObserver = new ResizeObserver(() => applySideMinimums(api, dockWidth()));
      if (root) resizeObserver.observe(root);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let pendingLayout: ReturnType<DockviewApi["toJSON"]> | undefined;
      const flush = () => {
        if (pendingLayout)
          writeStudioUiPreferences({ dockLayout: pendingLayout }, undefined, projectId, storageKey);
        pendingLayout = undefined;
      };
      const persist = () => {
        pendingLayout = api.toJSON();
        clearTimeout(timer);
        timer = setTimeout(flush, PERSIST_DEBOUNCE_MS);
      };
      // dockview does not fire onDidLayoutChange for add/remove/activate,
      // so every event class is wired to the same sync+persist pair.
      const onDockChange = () => {
        useDockLayoutStore.getState().sync(snapshot(api));
        persist();
      };
      const store = useDockLayoutStore.getState();
      const controller = createController(api, options, onDockChange);
      store.attach(controller, panels);
      store.sync(snapshot(api));
      const subscriptions = [
        api.onDidAddPanel(() => {
          applySideMinimums(api, dockWidth());
          onDockChange();
        }),
        api.onDidMovePanel(() => {
          applySideMinimums(api, dockWidth());
          onDockChange();
        }),
        api.onDidRemovePanel(onDockChange),
        api.onDidActivePanelChange(onDockChange),
        api.onDidLayoutChange(onDockChange),
        api.onDidMaximizedGroupChange(onDockChange),
      ];
      const pending = store.takePendingActivation();
      if (pending) controller.activate(pending);
      disposeRef.current = () => {
        clearTimeout(timer);
        flush();
        for (const subscription of subscriptions) subscription.dispose();
        disposeAccessibility();
        disposeTabFill();
        resizeObserver.disconnect();
        useDockLayoutStore.getState().detach();
      };
    },
    [projectId, panels, storageKey, dockWidth],
  );

  return (
    <SlotsContext.Provider value={{ slots, registerSlot }}>
      <CompactHeaderContext.Provider
        value={{ enabled: isMohenHost(panels), slots: headerSlots, register: registerHeader }}
      >
        <DockviewReact
          key={projectId ?? ""}
          className="hf-dock flex-1 min-h-0"
          components={COMPONENTS}
          defaultTabComponent={DockTab}
          rightHeaderActionsComponent={DockStripActions}
          defaultRenderer="always"
          disableFloatingGroups
          disableTabsOverflowList
          onReady={onReady}
        />
        {children}
      </CompactHeaderContext.Provider>
    </SlotsContext.Provider>
  );
}

function Panel({ id, title, children }: { id: PanelId; title?: string; children: ReactNode }) {
  const element = useSlots().slots[id];
  const visible = useDockLayoutStore((state) => state.visiblePanels.has(id));
  const controller = useDockLayoutStore((state) => state.controller);
  const open = useDockLayoutStore((state) => state.openPanels.has(id));
  const panels = useDockLayoutStore((state) => state.panels);
  const label = title ?? panelTitle(id, panels);
  useEffect(() => {
    if (open) controller?.setTitle(id, label);
  }, [controller, id, label, open]);
  const definition: PanelDefinition = PANEL_DEFINITIONS[id];
  const shown = visible || definition.keepMounted;
  return element && shown ? createPortal(children, element) : null;
}

function WindowMenu({
  label = "Window",
  resetLabel = "Reset layout",
}: { label?: string; resetLabel?: string } = {}) {
  const visiblePanels = useDockLayoutStore((state) => state.visiblePanels);
  const panels = useDockLayoutStore((state) => state.panels);
  const resetLayout = useDockLayoutStore((state) => state.resetLayout);
  const [professional, setProfessional] = useState(false);
  const mohen = isMohenHost(panels);
  return (
    <Menu
      align="end"
      aria-label={label}
      onOpenChange={(open) => {
        if (!open) setProfessional(false);
      }}
      className="hf-dock-panel-menu"
      trigger={
        <button
          type="button"
          data-mohen-dock-control
          className="h-7 px-2.5 rounded-md text-[11px] font-medium text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800 transition-colors"
        >
          {label}
        </button>
      }
    >
      {panels
        .filter((id) => !mohen || !isProfessionalPanel(id) || professional)
        .map((id) => (
          <MenuCheckboxItem
            key={id}
            checked={visiblePanels.has(id)}
            onCheckedChange={() => toggleVisiblePanel(id)}
          >
            {panelTitle(id, panels)}
          </MenuCheckboxItem>
        ))}
      {mohen && (
        <MenuItem closeOnClick={false} onClick={() => setProfessional((value) => !value)}>
          {professional ? "收起专业工具" : "显示专业工具…"}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem onClick={resetLayout}>{resetLabel}</MenuItem>
    </Menu>
  );
}

export const Dock = { Root, Panel, WindowMenu };
