import type { Direction, DockviewApi } from "dockview-react";
import { DOCK_PANEL_COMPONENT } from "./dockLayoutSchema";
import { PANEL_IDS, isPanelId, panelTitle, panelZone, type PanelId } from "./panelRegistry";

const MIN_PREVIEW_W = 360;
const MIN_PREVIEW_H = 200;
const MIN_TIMELINE_H = 100;
const MIN_SIDE_W = 200;
const MIN_SIDE_W_FLOOR = 120;
const DEFAULT_TIMELINE_H = 286;
const DEFAULT_LEFT = ["mohenChat", "compositions", "code", "catalog"] as const;
const DEFAULT_RIGHT = [
  "design",
  "mohenCaptions",
  "assets",
  "layers",
  "renders",
  "variables",
  "motionBlur",
] as const;

/** Preferred side widths; when they overflow the preview's floor the right yields first, then the left. */
export function defaultSideWidths(viewportWidth: number) {
  const floor = sideMinimumWidth(viewportWidth);
  const left = Math.max(floor, Math.min(320, Math.round(viewportWidth * 0.235)));
  const right = Math.max(Math.min(280, floor), Math.min(310, Math.round(viewportWidth * 0.242)));
  const excess = left + right - Math.max(0, viewportWidth - MIN_PREVIEW_W);
  if (excess <= 0) return { left, right };
  const shrunkRight = Math.max(floor, right - excess);
  return { left: Math.max(floor, left - (excess - (right - shrunkRight))), right: shrunkRight };
}

/** The measured V10 prototype's MoHen drawer dimensions, not native host defaults.
 * Row width excludes the collapsed navigation but includes the 42px tool rail.
 * Only a fresh layout or explicit Reset layout consumes these preferences.
 */
export function defaultMohenLayout(rowWidth: number) {
  const available = Math.max(0, rowWidth - 42);
  const floor = sideMinimumWidth(available);
  const wide = rowWidth >= 1543;
  const compact = rowWidth <= 1193;
  const left = Math.max(floor, wide ? 370 : compact ? 270 : 320);
  // The right dock group excludes the separately rendered right tool rail.
  const right = Math.max(floor, wide ? 298 : compact ? 236 : 268);
  const excess = Math.max(0, left + right - Math.max(0, available - MIN_PREVIEW_W));
  const shrunkRight = Math.max(floor, right - excess);
  return {
    left: Math.max(floor, left - (excess - (right - shrunkRight))),
    right: shrunkRight,
    timelineHeight: wide ? 295 : 270,
  };
}

/**
 * Side groups keep MIN_SIDE_W while both fit beside the preview's floor, then shrink down to
 * MIN_SIDE_W_FLOOR; below that the dock overflows and clips rather than squeezing the preview.
 */
export function sideMinimumWidth(dockWidth: number): number {
  const fair = Math.floor((dockWidth - MIN_PREVIEW_W) / 2);
  return Math.min(MIN_SIDE_W, Math.max(MIN_SIDE_W_FLOOR, fair));
}

function holdsPreview(group: DockviewApi["groups"][number]) {
  return group.panels.some((panel) => panel.id === "preview");
}

/** The zone of a group whose every tab is a side panel, else null. */
function sideZone(
  group: DockviewApi["groups"][number],
  panels: readonly PanelId[],
): "left" | "right" | null {
  const zones = group.panels.map((panel) =>
    isPanelId(panel.id) ? panelZone(panel.id, panels) : "center",
  );
  const first = zones[0];
  const allSide = zones.every((zone) => zone === first && zone !== "center");
  return allSide && first && first !== "center" ? first : null;
}

/** Idempotent; rewrites every group's minimum, since dockview keeps a constraint once set. */
const availablePanels = new WeakMap<DockviewApi, readonly PanelId[]>();
export function registerDockPanels(api: DockviewApi, panels: readonly PanelId[]) {
  availablePanels.set(api, panels);
}

export function applySideMinimums(api: DockviewApi, dockWidth = window.innerWidth) {
  const minimumWidth = sideMinimumWidth(dockWidth);
  const cap = defaultSideWidths(dockWidth);
  for (const group of api.groups) {
    if (holdsPreview(group)) {
      group.api.setConstraints({ minimumWidth: MIN_PREVIEW_W });
      continue;
    }
    group.api.setConstraints({ minimumWidth });
  }
  // The left column spans the entire dock height. Resize the outer branch
  // first, then the inner right branch, otherwise resizing left can expand right again.
  if (minimumWidth < MIN_SIDE_W) {
    for (const zone of ["left", "right"] as const)
      for (const group of api.groups) {
        const limit = zone === "right" ? cap.right : cap.left;
        if (sideZone(group, availablePanels.get(api) ?? PANEL_IDS) === zone && group.width > limit)
          group.api.setSize({ width: limit });
      }
  }
}

function minimumSize(id: PanelId) {
  if (id === "preview") return { minimumWidth: MIN_PREVIEW_W, minimumHeight: MIN_PREVIEW_H };
  if (id === "timeline") return { minimumHeight: MIN_TIMELINE_H };
  return { minimumWidth: MIN_SIDE_W };
}

export function addRegisteredPanel(
  api: DockviewApi,
  id: PanelId,
  position?:
    | { referencePanel: PanelId; direction: Direction }
    | { direction: "left" | "right" | "above" | "below" },
) {
  return api.addPanel({
    id,
    component: DOCK_PANEL_COMPONENT,
    title: panelTitle(id, availablePanels.get(api)),
    renderer: "always",
    ...minimumSize(id),
    ...(position ? { position } : {}),
  });
}

function addSideColumn(
  api: DockviewApi,
  ids: readonly PanelId[],
  panels: readonly PanelId[],
  direction: "left" | "right",
) {
  const [first, ...rest] = ids.filter((id) => panels.includes(id));
  if (!first) return undefined;
  addRegisteredPanel(
    api,
    first,
    direction === "right" && api.getPanel("preview")
      ? { referencePanel: "preview", direction }
      : { direction },
  );
  for (const id of rest)
    addRegisteredPanel(api, id, { referencePanel: first, direction: "within" });
  api.getPanel(first)?.api.setActive();
  return first;
}

/** The default Edit layout: [library | preview | inspector] over a full-width timeline. */
export function buildEditLayout(
  api: DockviewApi,
  viewportWidth: number,
  panels: readonly PanelId[] = PANEL_IDS,
) {
  registerDockPanels(api, panels);
  api.clear();
  const mohen = panels.includes("mohenChat") || panels.includes("mohenCaptions");
  const mohenDefaults = mohen ? defaultMohenLayout(viewportWidth) : null;
  const widths = mohenDefaults ?? defaultSideWidths(viewportWidth);
  if (panels.includes("preview")) addRegisteredPanel(api, "preview");
  if (panels.includes("timeline"))
    addRegisteredPanel(
      api,
      "timeline",
      api.getPanel("preview") ? { referencePanel: "preview", direction: "below" } : undefined,
    );
  const nativeAssets = panelZone("assets", panels) === "left";
  const right = addSideColumn(
    api,
    DEFAULT_RIGHT.filter((id) => !nativeAssets || id !== "assets"),
    panels,
    "right",
  );
  // V10 starts with the library rather than an empty inspector. Existing
  // selection-driven Design activation and restored layouts are unaffected.
  if (mohen && !nativeAssets) api.getPanel("assets")?.api.setActive();
  const left = addSideColumn(
    api,
    nativeAssets ? ["compositions", "assets", "code", "catalog"] : DEFAULT_LEFT,
    panels,
    "left",
  );
  applySideMinimums(api, viewportWidth);
  if (left) api.getPanel(left)?.group.api.setSize({ width: widths.left });
  if (right) api.getPanel(right)?.group.api.setSize({ width: widths.right });
  api.getPanel("timeline")?.group.api.setSize({
    height: mohenDefaults?.timelineHeight ?? DEFAULT_TIMELINE_H,
  });
}
