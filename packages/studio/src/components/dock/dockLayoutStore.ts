import { create } from "zustand";
import { panelZone, PANEL_IDS, panelsInZone, type PanelId, type PanelZone } from "./panelRegistry";

/** The narrow surface Dock.Root exposes; dockview types never leave the dock folder. */
export interface DockController {
  /** Adds the panel at its default place if it is closed; never moves focus. */
  open: (id: PanelId) => void;
  /** Focuses the panel, reopening it at its default place if it was closed. */
  activate: (id: PanelId) => void;
  setTitle: (id: PanelId, title: string) => void;
  close: (id: PanelId) => void;
  /** Hides or shows the panel's whole tab group without closing it. */
  setGroupVisible: (id: PanelId, visible: boolean) => void;
  reset: () => void;
}

export interface DockSnapshot {
  openPanels: ReadonlySet<PanelId>;
  /** Open panels whose tab is showing and whose group is not hidden. */
  visiblePanels: ReadonlySet<PanelId>;
  activePanel: PanelId | null;
  /** The tab each group shows, so a restored layout still records what every side column last showed. */
  groupActivePanels?: readonly PanelId[];
}

type LastActive = Partial<Record<PanelZone, PanelId>>;

interface DockLayoutState extends DockSnapshot {
  controller: DockController | null;
  panels: readonly PanelId[];
  lastActive: LastActive;
  /** An activation requested before the dock mounted; Dock.Root applies it on ready. */
  pendingActivation: PanelId | null;
  attach: (controller: DockController, panels?: readonly PanelId[]) => void;
  detach: () => void;
  sync: (snapshot: DockSnapshot) => void;
  takePendingActivation: () => PanelId | null;
  activatePanel: (id: PanelId) => void;
  closePanel: (id: PanelId) => void;
  togglePanel: (id: PanelId) => void;
  setZoneVisible: (zone: PanelZone, visible: boolean) => void;
  resetLayout: () => void;
}

export const useDockLayoutStore = create<DockLayoutState>((set, get) => ({
  controller: null,
  panels: PANEL_IDS,
  openPanels: new Set(PANEL_IDS),
  visiblePanels: new Set(PANEL_IDS),
  activePanel: null,
  lastActive: {},
  pendingActivation: null,
  attach: (controller, panels = PANEL_IDS) => set({ controller, panels }),
  detach: () => set({ controller: null, lastActive: {} }),
  sync: (snapshot) =>
    set((state) => {
      const lastActive = { ...state.lastActive };
      for (const id of snapshot.groupActivePanels ?? []) {
        const zone = panelZone(id, state.panels);
        if (zone !== "center") lastActive[zone] = id;
      }
      const { activePanel } = snapshot;
      if (activePanel) lastActive[panelZone(activePanel, state.panels)] = activePanel;
      return { ...snapshot, lastActive };
    }),
  takePendingActivation: () => {
    const { pendingActivation } = get();
    set({ pendingActivation: null });
    return pendingActivation;
  },
  activatePanel: (id) => {
    const { controller, panels } = get();
    if (!controller) {
      set({ pendingActivation: id });
      return;
    }
    if (panels.includes(id)) controller.activate(id);
  },
  closePanel: (id) => get().controller?.close(id),
  togglePanel: (id) => {
    const { openPanels, activatePanel, closePanel } = get();
    if (openPanels.has(id)) closePanel(id);
    else activatePanel(id);
  },
  setZoneVisible: (zone, visible) => {
    const { controller, openPanels, panels } = get();
    for (const id of panelsInZone(zone, panels)) {
      if (openPanels.has(id)) controller?.setGroupVisible(id, visible);
    }
  },
  resetLayout: () => get().controller?.reset(),
}));

/** The panel of `zone` the user is looking at: the last one focused if still showing, else any showing. */
export function visiblePanelInZone(
  zone: PanelZone,
  lastActive: LastActive,
  visiblePanels: ReadonlySet<PanelId>,
): PanelId | null {
  const last = lastActive[zone];
  if (last && visiblePanels.has(last)) return last;
  return panelsInZone(zone).find((id) => visiblePanels.has(id)) ?? null;
}

/** Menus reveal an existing hidden tab before treating it as a close action. */
export function toggleVisiblePanel(id: PanelId) {
  const state = useDockLayoutStore.getState();
  if (!state.panels.includes(id)) return;
  if (state.visiblePanels.has(id)) state.closePanel(id);
  else state.activatePanel(id);
}
