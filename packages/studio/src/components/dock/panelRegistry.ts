import type { Direction } from "dockview-react";

export const PANEL_IDS = [
  "mohenChat",
  "preview",
  "timeline",
  "compositions",
  "assets",
  "code",
  "catalog",
  "design",
  "mohenCaptions",
  "layers",
  "renders",
  "variables",
  "slideshow",
  "motionBlur",
] as const;

export type PanelId = (typeof PANEL_IDS)[number];
export type PanelZone = "left" | "center" | "right";

export interface PanelDefinition {
  title: string;
  zone: PanelZone;
  /** Where Window > <panel> puts it when it has no saved place: next to `near`. */
  reopen: { near: PanelId; direction: Direction };
  /** Content stays mounted while its tab is hidden (the preview iframe must not reload). */
  keepMounted?: true;
}

export const PANEL_DEFINITIONS = {
  mohenChat: { title: "AI 对话", zone: "left", reopen: { near: "preview", direction: "left" } },
  preview: {
    title: "预览",
    zone: "center",
    reopen: { near: "timeline", direction: "above" },
    keepMounted: true,
  },
  timeline: {
    title: "时间线",
    zone: "center",
    reopen: { near: "preview", direction: "below" },
    keepMounted: true,
  },
  compositions: {
    title: "合成",
    zone: "left",
    reopen: { near: "preview", direction: "left" },
  },
  assets: { title: "素材", zone: "right", reopen: { near: "design", direction: "within" } },
  code: { title: "代码", zone: "left", reopen: { near: "compositions", direction: "within" } },
  catalog: {
    title: "组件",
    zone: "left",
    reopen: { near: "compositions", direction: "within" },
  },
  design: { title: "属性", zone: "right", reopen: { near: "preview", direction: "right" } },
  mohenCaptions: {
    title: "字幕",
    zone: "right",
    reopen: { near: "design", direction: "within" },
    keepMounted: true,
  },
  layers: { title: "图层", zone: "right", reopen: { near: "design", direction: "within" } },
  renders: { title: "导出", zone: "right", reopen: { near: "design", direction: "within" } },
  variables: { title: "变量", zone: "right", reopen: { near: "design", direction: "within" } },
  slideshow: { title: "幻灯片", zone: "right", reopen: { near: "design", direction: "within" } },
  motionBlur: {
    title: "动感模糊",
    zone: "right",
    reopen: { near: "design", direction: "within" },
  },
} as const satisfies Record<PanelId, PanelDefinition>;

export function isPanelId(value: unknown): value is PanelId {
  return typeof value === "string" && (PANEL_IDS as readonly string[]).includes(value);
}

const NATIVE_TITLES: Partial<Record<PanelId, string>> = {
  preview: "Preview",
  timeline: "Timeline",
  compositions: "Compositions",
  assets: "Assets",
  code: "Code",
  catalog: "Catalog",
  design: "Design",
  layers: "Layers",
  renders: "Renders",
  variables: "Variables",
  slideshow: "Slideshow",
  motionBlur: "Blur",
};

function nativeHost(available: readonly PanelId[]) {
  return !available.includes("mohenChat") && !available.includes("mohenCaptions");
}

/** Embedded native hosts retain their original panel zones and names. */
export function panelZone(id: PanelId, available: readonly PanelId[] = PANEL_IDS): PanelZone {
  return id === "assets" && nativeHost(available) ? "left" : PANEL_DEFINITIONS[id].zone;
}

export function panelTitle(id: PanelId, available: readonly PanelId[] = PANEL_IDS): string {
  return (nativeHost(available) && NATIVE_TITLES[id]) || PANEL_DEFINITIONS[id].title;
}

export function panelsInZone(
  zone: PanelZone,
  available: readonly PanelId[] = PANEL_IDS,
): PanelId[] {
  return available.filter((id) => panelZone(id, available) === zone);
}

/** MoHen retains these tools, but does not promote them to daily panel menus. */
export function isProfessionalPanel(id: PanelId) {
  return id === "compositions" || id === "code" || id === "catalog";
}
export function isMohenHost(available: readonly PanelId[]) {
  return !nativeHost(available);
}
