import type { DomEditSelection } from "../components/editor/domEditing";
import type { CompositionDimensions } from "../components/renders/RenderQueue";

export type MohenAnchorRole = "point" | "A" | "B";
export interface MohenAnchor {
  id: string;
  role: MohenAnchorRole;
  objectKey: string;
  label: string;
  sourceFile: string;
  compositionPath: string;
  domId: string | null;
  hfId: string | null;
  selector: string | null;
  selectorIndex: number | null;
  seconds: number;
  coordinateSpace: {
    width: number;
    height: number;
    origin: "composition-top-left";
    unit: "px";
  } | null;
  bounds: { x: number; y: number; width: number; height: number };
  center: { x: number; y: number };
  nativeLayout?: { width: number; height: number };
  styles: Record<string, string>;
}
export interface MohenReference {
  id: string;
  kind: "position" | "motion";
  anchors: MohenAnchor[];
  duration?: number;
  delta?: { x: number; y: number };
}
export interface MohenMessage {
  id: string;
  text: string;
  references: MohenReference[];
  assets?: string[];
}
export interface MohenChat {
  id: string;
  name: string;
  pending: MohenReference[];
  pendingAssets?: string[];
  messages: MohenMessage[];
}
export interface MohenWorkspace {
  active: string;
  chats: MohenChat[];
}

export const MOHEN_EVENT = "mohen:references-changed";
const round = (n: number) => Math.round(n * 1000) / 1000;
const newId = () => globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + Math.random();
const keyFor = (project: string) => "mohen.native.workspace.v1." + encodeURIComponent(project);

function defaultWorkspace(): MohenWorkspace {
  return {
    active: "main",
    chats: [{ id: "main", name: "本期 · 制作与精修", pending: [], messages: [] }],
  };
}

export function readMohenWorkspace(project: string): MohenWorkspace {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyFor(project)) ?? "null");
    if (
      value &&
      typeof value === "object" &&
      "active" in value &&
      typeof value.active === "string" &&
      "chats" in value &&
      Array.isArray(value.chats) &&
      value.chats.every(
        (chat) =>
          chat &&
          typeof chat.id === "string" &&
          typeof chat.name === "string" &&
          Array.isArray(chat.pending) &&
          Array.isArray(chat.messages),
      ) &&
      value.chats.some((chat) => chat.id === value.active)
    ) {
      return { active: value.active, chats: value.chats };
    }
  } catch {
    // Missing local state falls back to a fresh conversation.
  }
  return defaultWorkspace();
}

export function writeMohenWorkspace(project: string, workspace: MohenWorkspace): boolean {
  try {
    localStorage.setItem(keyFor(project), JSON.stringify(workspace));
    window.dispatchEvent(new CustomEvent(MOHEN_EVENT, { detail: { project } }));
    return true;
  } catch {
    return false;
  }
}

export function activeMohenChat(workspace: MohenWorkspace): MohenChat {
  return workspace.chats.find((chat) => chat.id === workspace.active) ?? workspace.chats[0];
}

export function newMohenChat(project: string, name: string): void {
  const workspace = readMohenWorkspace(project);
  const id = newId();
  workspace.chats.push({ id, name: name.trim() || "新对话", pending: [], messages: [] });
  workspace.active = id;
  writeMohenWorkspace(project, workspace);
}

export function captureMohenPosition(
  selection: DomEditSelection,
  seconds: number,
  dimensions: CompositionDimensions | null,
  role: MohenAnchorRole,
): MohenAnchor {
  // Native selection measurements already live in the composition's coordinate space.
  const bounds = selection.boundingBox;
  const x = round(bounds.x),
    y = round(bounds.y),
    width = round(bounds.width),
    height = round(bounds.height);
  return {
    id: newId(),
    role,
    objectKey: [
      selection.sourceFile,
      selection.hfId ?? selection.id ?? selection.selector ?? "",
      selection.selectorIndex ?? 0,
    ].join("|"),
    label: selection.label,
    sourceFile: selection.sourceFile,
    compositionPath: selection.compositionPath,
    domId: selection.id ?? null,
    hfId: selection.hfId ?? null,
    selector: selection.selector ?? null,
    selectorIndex: selection.selectorIndex ?? null,
    seconds: round(seconds),
    coordinateSpace: dimensions
      ? { ...dimensions, origin: "composition-top-left", unit: "px" }
      : null,
    bounds: { x, y, width, height },
    center: { x: round(x + width / 2), y: round(y + height / 2) },
    nativeLayout: selection.layout,
    styles: Object.fromEntries(
      ["left", "top", "width", "height", "opacity", "transform"].map((key) => [
        key,
        selection.computedStyles[key] ?? "",
      ]),
    ),
  };
}

export function addMohenReference(
  project: string,
  anchor: MohenAnchor,
): { ok: boolean; message: string } {
  const workspace = readMohenWorkspace(project),
    chat = activeMohenChat(workspace);
  const aIndex = chat.pending.findLastIndex(
    (ref) =>
      ref.kind === "position" &&
      ref.anchors[0]?.role === "A" &&
      ref.anchors[0]?.objectKey === anchor.objectKey,
  );
  if (anchor.role === "B") {
    const a = aIndex >= 0 ? chat.pending[aIndex]?.anchors[0] : null;
    if (!a) return { ok: false, message: "先引用同一元素的起点 A。" };
    if (anchor.seconds <= a.seconds) return { ok: false, message: "终点 B 必须晚于起点 A。" };
    chat.pending.splice(aIndex, 1, {
      id: newId(),
      kind: "motion",
      anchors: [a, anchor],
      duration: round(anchor.seconds - a.seconds),
      delta: { x: round(anchor.center.x - a.center.x), y: round(anchor.center.y - a.center.y) },
    });
  } else {
    const ref: MohenReference = { id: newId(), kind: "position", anchors: [anchor] };
    if (anchor.role === "A" && aIndex >= 0) chat.pending.splice(aIndex, 1, ref);
    else chat.pending.push(ref);
  }
  return writeMohenWorkspace(project, workspace)
    ? { ok: true, message: anchor.role === "B" ? "已生成 A → B 运动引用" : "已引用当前时间与位置" }
    : { ok: false, message: "浏览器本地存储不可用，未能保存引用。" };
}

export function recordMohenMessage(project: string, text: string): boolean {
  const workspace = readMohenWorkspace(project),
    chat = activeMohenChat(workspace);
  if (!text.trim() && !chat.pending.length && !chat.pendingAssets?.length) return false;
  chat.messages.push({
    id: newId(),
    text: text.trim() || "请参考位置引用。",
    references: chat.pending.slice(),
    assets: chat.pendingAssets?.slice(),
  });
  chat.pending = [];
  chat.pendingAssets = [];
  return writeMohenWorkspace(project, workspace);
}
