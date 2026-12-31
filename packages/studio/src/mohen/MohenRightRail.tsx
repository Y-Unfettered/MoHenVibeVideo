import { useEffect, useRef } from "react";
import {
  Aperture,
  BracketsCurly,
  Check,
  DotsThree,
  Image,
  Presentation,
  SidebarSimple,
  SlidersHorizontal,
  Stack,
  Subtitles,
} from "@phosphor-icons/react";
import { useDockLayoutStore, type DockController } from "../components/dock/dockLayoutStore";
import { panelsInZone, type PanelId } from "../components/dock/panelRegistry";
import { Menu, MenuItem } from "../components/ui";
import "./mohen-right-rail.css";

const primaryItems = [
  ["assets", "素材", Image],
  ["mohenCaptions", "字幕", Subtitles],
  ["design", "属性", SlidersHorizontal],
  ["layers", "图层", Stack],
] as const;
const secondaryItems = [
  ["variables", "变量", BracketsCurly],
  ["motionBlur", "动感模糊", Aperture],
  ["slideshow", "幻灯片", Presentation],
] as const;

// These affordances activate existing Dock panels, including closed ones.
// Export belongs to the header; the Window menu remains the complete native recovery path.
export function MohenRightRail() {
  const panels = useDockLayoutStore((s) => s.panels);
  const controller = useDockLayoutStore((s) => s.controller);
  const lastRight = useDockLayoutStore((s) => s.lastActive.right);
  const active = useDockLayoutStore((s) => {
    const right = panelsInZone("right", s.panels);
    const last = s.lastActive.right;
    return last && right.includes(last) && s.visiblePanels.has(last)
      ? last
      : (right.find((id) => s.visiblePanels.has(id)) ?? null);
  });
  const available = panelsInZone("right", panels);
  // A new Dock controller means a project/layout remount. Do not restore memory
  // belonging to a previous controller into the newly mounted project.
  const lastVisible = useRef<{ controller: DockController | null; id: PanelId } | null>(null);
  useEffect(() => {
    if (active) lastVisible.current = { controller, id: active };
  }, [active, controller]);
  const primary = primaryItems.filter(([id]) => available.includes(id));
  const secondary = secondaryItems.filter(([id]) => available.includes(id));
  const secondaryActive = secondary.some(([id]) => id === active);
  if (available.length === 0) return null;

  const activate = (id: PanelId) => useDockLayoutStore.getState().activatePanel(id);
  function toggleRight() {
    const dock = useDockLayoutStore.getState();
    if (active) {
      lastVisible.current = { controller, id: active };
      dock.setZoneVisible("right", false);
      return;
    }
    // Prefer the panel that was actually showing before collapse, even if closed.
    const remembered =
      lastVisible.current?.controller === controller ? lastVisible.current.id : null;
    const candidates: (PanelId | null | undefined)[] = [
      remembered,
      lastRight,
      "assets",
      ...available,
    ];
    const target = candidates.find((id): id is PanelId => id != null && available.includes(id));
    if (target) dock.activatePanel(target);
  }

  return (
    <aside className="mh-right-rail" data-mohen-rail-version="12.1" aria-label="右侧工具栏">
      <button
        type="button"
        data-mohen-dock-control
        className="mh-right-toggle"
        title={active ? "收起右栏" : "展开右栏"}
        aria-label={active ? "收起右栏" : "展开右栏"}
        aria-expanded={active !== null}
        onClick={toggleRight}
      >
        <SidebarSimple size={18} aria-hidden />
      </button>
      {primary.map(([id, label, Icon]) => (
        <button
          type="button"
          data-mohen-dock-control
          data-mohen-rail-panel={id}
          key={id}
          className={active === id ? "active" : ""}
          title={label}
          aria-label={"打开" + label}
          aria-pressed={active === id}
          onClick={() => activate(id)}
        >
          <Icon size={19} aria-hidden />
          <span>{label}</span>
        </button>
      ))}
      {secondary.length > 0 && (
        <Menu
          side="left"
          align="start"
          className="hf-dock-panel-menu"
          aria-label="更多右侧工具"
          trigger={
            <button
              type="button"
              data-mohen-dock-control
              data-mohen-rail-more
              className={secondaryActive ? "active" : ""}
              title="更多工具"
              aria-label="更多工具"
            >
              <DotsThree size={22} aria-hidden weight="bold" />
              <span>更多</span>
            </button>
          }
        >
          {secondary.map(([id, label, Icon]) => (
            <MenuItem
              key={id}
              aria-current={active === id || undefined}
              data-mohen-rail-panel={id}
              onClick={() => activate(id)}
            >
              <span data-mohen-rail-menu-row>
                <Icon size={16} aria-hidden />
                <span>{label}</span>
                {active === id && <Check size={14} aria-hidden />}
              </span>
            </MenuItem>
          ))}
        </Menu>
      )}
    </aside>
  );
}
