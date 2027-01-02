import { createContext } from "react";
import { isValidProjectId, parseProjectHashRoute } from "../utils/projectRouting";

export type MohenSettingsSection = "agents" | "permissions";
export type MohenSettingsRoute = {
  section: MohenSettingsSection;
  returnHash?: string;
  project?: string;
  chat?: string;
};

export const MohenSettingsNavigationContext = createContext<
  ((section: MohenSettingsSection) => void) | null
>(null);

const prefix = "#home/settings";

export function parseSettingsHash(hash: string): MohenSettingsRoute | null {
  const [path, query] = hash.split("?", 2);
  if (path !== prefix && path !== prefix + "/agents" && path !== prefix + "/permissions")
    return null;
  const section = path.endsWith("/permissions") ? "permissions" : "agents";
  const params = new URLSearchParams(query);
  const from = params.get("from");
  const project = from ? parseProjectHashRoute(from)?.projectId : undefined;
  const chat = params.get("chat");
  // Only a validated internal project route is a return destination. Never
  // accept an external URL, and never treat an orphan chat as a project.
  return project && from
    ? {
        section,
        returnHash: from,
        project,
        chat: chat && isValidProjectId(chat) ? chat : undefined,
      }
    : { section };
}

export function buildSettingsHash(
  section: MohenSettingsSection,
  context?: { returnHash?: string; chat?: string | null },
): string {
  const params = new URLSearchParams();
  if (context?.returnHash && parseProjectHashRoute(context.returnHash)) {
    params.set("from", context.returnHash);
    if (context.chat && isValidProjectId(context.chat)) params.set("chat", context.chat);
  }
  const query = params.toString();
  return prefix + "/" + section + (query ? "?" + query : "");
}
