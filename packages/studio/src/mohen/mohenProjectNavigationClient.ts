import { studioApiFetch } from "../utils/studioApiFetch";
import { studioWriteHeaders } from "../utils/studioFileVersion";
import {
  parseMohenWorkspace,
  readMohenWorkspaceMeta,
  readStoredMohenWorkspace,
  serializeMohenWorkspace,
  writeMohenWorkspace,
  markMohenWorkspaceSynced,
} from "./mohenReferences";
import { MOHEN_WORKSPACE_FILE } from "./mohenWorkspaceFile";
import type { MohenProject, HomeChatList } from "./mohenHomeChatNavigation";
import { summaries } from "./mohenHomeChatNavigation";

export type ManagedProject = MohenProject & {
  pinned: boolean;
  groupId: string | null;
  order: number;
  updatedAt: number;
};
export type ProjectGroup = { id: string; name: string };
export type NavigationSnapshot = {
  projects: ManagedProject[];
  trashedProjects: ManagedProject[];
  /** Absent on older servers which only supported app-level soft trash. */
  recycleMode?: "system" | "unsupported";
  groups: ProjectGroup[];
  sort: "recent" | "manual";
  chatPins: Record<string, string[]>;
};
export type NavigationMutation =
  | { type: "rename"; id: string; title: string }
  | { type: "pin"; id: string; pinned: boolean }
  | { type: "group"; id: string; groupId: string | null }
  | { type: "trash"; id: string; trashed: boolean }
  | { type: "createGroup"; name: string }
  | { type: "sort"; sort: NavigationSnapshot["sort"] }
  | { type: "reorder"; ids: string[] }
  | { type: "pinChat"; id: string; chatId: string; pinned: boolean };

async function checkResponse(response: Response, fallback: string) {
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : fallback);
  return result;
}
function snapshotOf(value: unknown): NavigationSnapshot {
  if (!value || typeof value !== "object") throw new Error("项目管理响应无效。");
  const snapshot = value as NavigationSnapshot;
  if (
    !Array.isArray(snapshot.projects) ||
    !Array.isArray(snapshot.trashedProjects) ||
    !Array.isArray(snapshot.groups) ||
    (snapshot.recycleMode !== undefined &&
      !["system", "unsupported"].includes(snapshot.recycleMode)) ||
    !["recent", "manual"].includes(snapshot.sort) ||
    !snapshot.chatPins ||
    typeof snapshot.chatPins !== "object"
  )
    throw new Error("项目管理响应无效。");
  return snapshot;
}
export async function readProjectNavigation(): Promise<NavigationSnapshot> {
  return snapshotOf(
    await checkResponse(await studioApiFetch("/api/mohen/navigation"), "无法读取项目管理信息。"),
  );
}
export async function mutateProjectNavigation(
  operation: NavigationMutation,
): Promise<NavigationSnapshot> {
  return snapshotOf(
    await checkResponse(
      await studioApiFetch("/api/mohen/navigation", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(operation),
      }),
      "项目操作失败。",
    ),
  );
}
export async function revealProject(id: string): Promise<{ foreground?: boolean }> {
  const result = await checkResponse(
    await studioApiFetch(`/api/projects/${encodeURIComponent(id)}/reveal`, { method: "POST" }),
    "无法打开项目文件夹。",
  );
  return { foreground: typeof result?.foreground === "boolean" ? result.foreground : undefined };
}

/** Remote rename writes the real sidecar only against the observed version.
 * Never replace an unsaved workspace or a legacy unversioned differing cache. */
export async function renameRemoteChat(
  projectId: string,
  chatId: string,
  name: string,
  isRemote: () => boolean,
): Promise<HomeChatList> {
  const title = name.trim();
  if (!title) throw new Error("请输入对话名称。");
  const assertRemoteClean = () => {
    if (!isRemote() || readMohenWorkspaceMeta(projectId).dirty) {
      throw new Error("项目有未保存的对话，请先打开该项目并保存。");
    }
  };
  assertRemoteClean();
  const url = `/api/projects/${encodeURIComponent(projectId)}/files/${MOHEN_WORKSPACE_FILE}`;
  const response = await studioApiFetch(url + "?optional=1");
  const result = await checkResponse(response, "无法读取项目对话。");
  const version =
    typeof result?.version === "string" ? result.version : response.headers?.get("etag");
  const workspace =
    typeof result?.content === "string" ? parseMohenWorkspace(result.content) : null;
  if (!workspace || !version || !workspace.chats.some((chat) => chat.id === chatId)) {
    throw new Error("对话不存在或无法安全编辑，请重新打开项目。");
  }
  assertRemoteClean();
  const local = readStoredMohenWorkspace(projectId);
  const meta = readMohenWorkspaceMeta(projectId);
  if (
    local &&
    !meta.baseVersion &&
    serializeMohenWorkspace(local) !== serializeMohenWorkspace(workspace)
  ) {
    throw new Error("本地对话尚未同步，请打开项目后解决冲突。");
  }
  const next = {
    ...workspace,
    chats: workspace.chats.map((chat) => (chat.id === chatId ? { ...chat, name: title } : chat)),
  };
  const content = serializeMohenWorkspace(next);
  const saved = await studioApiFetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": "text/plain",
      "If-Match": version,
      ...studioWriteHeaders({ affectsComposition: false }),
    },
    body: content,
  });
  if (saved.status === 409) throw new Error("项目对话已被更新，请重新读取后再重命名。");
  const receipt = await checkResponse(saved, "对话名称保存失败。");
  const savedVersion =
    typeof receipt?.version === "string" ? receipt.version : saved.headers?.get("etag");
  // A newer local draft could have appeared while the request was in flight.
  // Only a still-remote, unchanged cache is safe to refresh.
  const latest = readStoredMohenWorkspace(projectId);
  if (
    savedVersion &&
    isRemote() &&
    !readMohenWorkspaceMeta(projectId).dirty &&
    JSON.stringify(latest) === JSON.stringify(local)
  ) {
    if (writeMohenWorkspace(projectId, next, "disk"))
      markMohenWorkspaceSynced(projectId, content, savedVersion);
  }
  return { source: "project", chats: summaries(next) };
}
