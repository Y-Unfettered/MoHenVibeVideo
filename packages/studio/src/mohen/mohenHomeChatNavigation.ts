import { studioApiFetch } from "../utils/studioApiFetch";
import {
  parseMohenWorkspace,
  readMohenWorkspaceMeta,
  readStoredMohenWorkspace,
  type MohenWorkspace,
} from "./mohenReferences";

export type HomeChatIntent = { kind: "select"; chatId: string } | { kind: "create" };
export type HomeChatSummary = { id: string; name: string };
export type HomeChatList = {
  source: "project" | "local" | "empty";
  chats: HomeChatSummary[];
};
const INTENT_KEY = "mohen.home-chat-intent.v1";
const INTENT_TTL = 15 * 60 * 1000;

function summaries(workspace: MohenWorkspace): HomeChatSummary[] {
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
      return local
        ? { source: "local", chats: summaries(local) }
        : { source: "empty", chats: [] };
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
    if (intent) sessionStorage.setItem(INTENT_KEY, JSON.stringify({ projectId, intent, at: Date.now() }));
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
    const intent = item.intent as { kind?: unknown; chatId?: unknown };
    if (intent.kind === "create") return { kind: "create" };
    if (intent.kind === "select" && typeof intent.chatId === "string") {
      return { kind: "select", chatId: intent.chatId };
    }
  } catch {
    // An unavailable session store must not change project state.
  }
  return null;
}

/** Only a chat that exists in the freshly loaded workspace can be selected. */
export function selectLoadedHomeChat(workspace: MohenWorkspace, chatId: string): MohenWorkspace | null {
  return workspace.chats.some((chat) => chat.id === chatId)
    ? { ...workspace, active: chatId }
    : null;
}
