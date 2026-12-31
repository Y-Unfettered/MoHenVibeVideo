import { studioApiFetch } from "../utils/studioApiFetch";
import {
  parseMohenWorkspace,
  readMohenWorkspaceMeta,
  readStoredMohenWorkspace,
  readMohenWorkspace,
  writeMohenWorkspace,
  type MohenWorkspace,
} from "./mohenReferences";

export type HomeChatIntent =
  | { kind: "select"; chatId: string }
  | { kind: "create"; name?: string; draft?: string; pendingAssets?: string[] };
export type MohenProject = { id: string; title?: string };
export function projectDisplayName(id: string, title?: string) {
  return id === "mohen-v10-visual-reference"
    ? "工作流该瘦身了 · V10"
    : id === "mohen-demo"
      ? "原生编辑验证"
      : (title ?? id);
}
export type HomeChatSummary = { id: string; name: string };
export type HomeChatList = {
  source: "project" | "local" | "empty";
  chats: HomeChatSummary[];
};
const INTENT_KEY = "mohen.home-chat-intent.v1";
const INTENT_TTL = 15 * 60 * 1000;

export function summaries(workspace: MohenWorkspace): HomeChatSummary[] {
  return workspace.chats.map(({ id, name }) => ({ id, name }));
}

/** An expanded project reads its existing sidecar without modifying it or retaining messages. */
export async function loadHomeChats(projectId: string): Promise<HomeChatList> {
  const local = readStoredMohenWorkspace(projectId);
  if (local && readMohenWorkspaceMeta(projectId).dirty) {
    return { source: "local", chats: summaries(local) };
  }
  try {
    const res = await studioApiFetch(
      `/api/projects/${encodeURIComponent(projectId)}/files/mohen-workspace.json?optional=1`,
    );
    if (!res.ok) throw new Error("无法读取项目对话");
    const { content, version } = (await res.json()) as { content?: unknown; version?: unknown };
    if (typeof content !== "string" || !content.trim()) {
      if (typeof version === "string") throw new Error("项目对话文件无效");
      return local ? { source: "local", chats: summaries(local) } : { source: "empty", chats: [] };
    }
    const workspace = parseMohenWorkspace(content);
    if (!workspace) throw new Error("项目对话文件无效");
    return { source: "project", chats: summaries(workspace) };
  } catch (error) {
    if (local) return { source: "local", chats: summaries(local) };
    throw error;
  }
}

/** Store only a navigation request, never project contents or a pre-load workspace write. */
export function setHomeChatIntent(projectId: string, intent?: HomeChatIntent): boolean {
  try {
    sessionStorage.removeItem(INTENT_KEY);
    if (intent)
      sessionStorage.setItem(INTENT_KEY, JSON.stringify({ projectId, intent, at: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

export function takeHomeChatIntent(projectId: string): HomeChatIntent | null {
  try {
    const raw = sessionStorage.getItem(INTENT_KEY);
    sessionStorage.removeItem(INTENT_KEY);
    if (!raw) return null;
    const item = JSON.parse(raw) as { projectId?: unknown; at?: unknown; intent?: unknown };
    if (
      item.projectId !== projectId ||
      typeof item.at !== "number" ||
      !Number.isFinite(item.at) ||
      Date.now() - item.at > INTENT_TTL ||
      item.at > Date.now() ||
      !item.intent ||
      typeof item.intent !== "object"
    ) {
      return null;
    }
    const intent = item.intent as {
      kind?: unknown;
      chatId?: unknown;
      name?: unknown;
      draft?: unknown;
      pendingAssets?: unknown;
    };
    if (intent.kind === "create") {
      if (intent.draft !== undefined && typeof intent.draft !== "string") return null;
      if (
        intent.pendingAssets !== undefined &&
        (!Array.isArray(intent.pendingAssets) ||
          !intent.pendingAssets.every((path) => typeof path === "string" && path.length > 0))
      )
        return null;
      return {
        kind: "create",
        ...(typeof intent.name === "string" && intent.name.trim()
          ? { name: intent.name.trim() }
          : {}),
        ...(typeof intent.draft === "string" ? { draft: intent.draft } : {}),
        ...(Array.isArray(intent.pendingAssets)
          ? { pendingAssets: [...new Set<string>(intent.pendingAssets)] }
          : {}),
      };
    }
    if (intent.kind === "select" && typeof intent.chatId === "string") {
      return { kind: "select", chatId: intent.chatId };
    }
  } catch {
    // An unavailable session store must not change project state.
  }
  return null;
}

/** Only a chat that exists in the freshly loaded workspace can be selected. */
export function selectLoadedHomeChat(
  workspace: MohenWorkspace,
  chatId: string,
): MohenWorkspace | null {
  return workspace.chats.some((chat) => chat.id === chatId)
    ? { ...workspace, active: chatId }
    : null;
}

/** Called only after the editor's project sidecar has been resolved. The current
 * workspace is re-read at execution time so ongoing drafts/references are not
 * overwritten by a stale list snapshot. No routing or player operations here. */
export function applyLoadedHomeChatIntent(
  projectId: string,
  intent: HomeChatIntent,
): "selected" | "created" | "missing" | "error" {
  const stored = readStoredMohenWorkspace(projectId);
  const current = stored ?? readMohenWorkspace(projectId);
  if (intent.kind === "select") {
    const selected = selectLoadedHomeChat(current, intent.chatId);
    if (!selected) return "missing";
    return selected.active === current.active || writeMohenWorkspace(projectId, selected)
      ? "selected"
      : "error";
  }
  const id = globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + Math.random();
  const chat = {
    id,
    name: intent.name?.trim() || "新对话",
    pending: [],
    messages: [],
    ...(intent.draft !== undefined ? { draft: intent.draft } : {}),
    ...(intent.pendingAssets?.length ? { pendingAssets: [...new Set(intent.pendingAssets)] } : {}),
  };
  // A project with no saved conversation has no history to duplicate. Create
  // the explicitly named conversation rather than manufacturing a second one.
  const next = { active: id, chats: [...(stored?.chats ?? []), chat] };
  return writeMohenWorkspace(projectId, next) ? "created" : "error";
}

export function renameLoadedHomeChat(projectId: string, chatId: string, name: string): boolean {
  const current = readMohenWorkspace(projectId);
  if (!name.trim() || !current.chats.some((chat) => chat.id === chatId)) return false;
  return writeMohenWorkspace(projectId, {
    ...current,
    chats: current.chats.map((chat) =>
      chat.id === chatId ? { ...chat, name: name.trim() } : chat,
    ),
  });
}

/** Validate the target again after async capture/probe work completes. */
export function matchesMohenChatTarget(
  projectId: string,
  chatId: string,
  currentProjectId: string | null | undefined,
): boolean {
  return projectId === currentProjectId && readMohenWorkspace(projectId).active === chatId;
}
