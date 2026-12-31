import { isValidProjectId } from "../utils/projectRouting";

/** A blank conversation is a home surface, not a provisional project. */
export function buildNewChatHash(projectId?: string): string {
  if (!projectId || !isValidProjectId(projectId)) return "#home/chat";
  return "#home/chat?" + new URLSearchParams({ project: projectId }).toString();
}

export function isNewChatHash(hash: string): boolean {
  return hash === "#home/chat" || hash.startsWith("#home/chat?");
}

export function newChatTarget(hash: string): string {
  if (!isNewChatHash(hash)) return "";
  const value = new URLSearchParams(hash.split("?", 2)[1] ?? "").get("project") ?? "";
  return isValidProjectId(value) ? value : "";
}
