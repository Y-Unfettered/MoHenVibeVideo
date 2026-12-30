import { useCallback, useSyncExternalStore } from "react";
import { CornersIn, CornersOut, DotsThree, X } from "@phosphor-icons/react";
import type { IDockviewHeaderActionsProps } from "dockview-react";
import { IconButton, Menu, MenuCheckboxItem, MenuItem, MenuSeparator } from "../ui";
import { useDockLayoutStore, toggleVisiblePanel } from "./dockLayoutStore";
import { isPanelId, panelTitle, panelZone } from "./panelRegistry";

/** Panel menu, maximise and close group, drawn on the active group's strip only. */
export function DockStripActions({
  api,
  containerApi,
  panels,
  isGroupActive,
}: IDockviewHeaderActionsProps) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const subscription = containerApi.onDidMaximizedGroupChange(onChange);
      return () => subscription.dispose();
    },
    [containerApi],
  );
  const maximized = useSyncExternalStore(subscribe, () => api.isMaximized());
  const visiblePanels = useDockLayoutStore((state) => state.visiblePanels);
  const available = useDockLayoutStore((state) => state.panels);
  const resetLayout = useDockLayoutStore((state) => state.resetLayout);
  if (!isGroupActive) return null;

  const zones = new Set(
    panels.flatMap((p) => (isPanelId(p.id) ? [panelZone(p.id, available)] : [])),
  );
  const menuPanels = available.filter((id) => zones.has(panelZone(id, available)));
  return (
    <div className="hf-dock-strip-actions">
      <Menu
        align="end"
        aria-label="Panel menu"
        className="hf-dock-panel-menu"
        trigger={<IconButton size="sm" aria-label="Panel menu" icon={<DotsThree size={16} />} />}
      >
        {menuPanels.map((id) => (
          <MenuCheckboxItem
            key={id}
            checked={visiblePanels.has(id)}
            onCheckedChange={() => toggleVisiblePanel(id)}
          >
            {panelTitle(id, available)}
          </MenuCheckboxItem>
        ))}
        <MenuSeparator />
        <MenuItem onClick={resetLayout}>Reset layout</MenuItem>
      </Menu>
      <IconButton
        size="sm"
        aria-label={maximized ? "Restore panel" : "Maximize panel"}
        icon={maximized ? <CornersIn size={16} /> : <CornersOut size={16} />}
        onClick={() => (maximized ? api.exitMaximized() : api.maximize())}
      />
      <IconButton
        size="sm"
        aria-label="Close group"
        icon={<X size={16} />}
        onClick={() => api.close()}
      />
    </div>
  );
}
