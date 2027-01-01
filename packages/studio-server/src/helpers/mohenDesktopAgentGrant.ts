/** Full-system access is a separate, short-lived native desktop authorization.
 * No HTTP request can create this grant; the Electron-owned IPC channel does.
 * The operating-system sandbox is not changed by cloud/project approval. */
type Grant = {
  token: string;
  projectId: string;
  chatId: string;
  expiresAt: number;
  scope?: string;
};
const tokenPattern = /^[a-f0-9-]{36}$/i;
export function createDesktopAgentGrantRegistry(now = Date.now) {
  let grant: Grant | undefined;
  function receive(message: unknown): boolean {
    if (!message || typeof message !== "object") return false;
    const m = message as Record<string, unknown>;
    if (m.type === "mohen-agent-access-revoke") {
      grant = undefined;
      return true;
    }
    if (
      m.type !== "mohen-agent-access-grant" ||
      typeof m.token !== "string" ||
      !tokenPattern.test(m.token) ||
      typeof m.projectId !== "string" ||
      !m.projectId ||
      m.projectId.length > 255 ||
      typeof m.chatId !== "string" ||
      !/^[a-zA-Z0-9._-]{1,128}$/.test(m.chatId)
    )
      return false;
    grant = {
      token: m.token,
      projectId: m.projectId,
      chatId: m.chatId,
      expiresAt: now() + 30 * 60_000,
    };
    return true;
  }
  function permits(projectId: string, chatId: string, token: string, scope: string) {
    if (
      !grant ||
      grant.expiresAt <= now() ||
      grant.token !== token ||
      grant.projectId !== projectId ||
      grant.chatId !== chatId ||
      (grant.scope !== undefined && grant.scope !== scope)
    )
      return false;
    grant.scope = scope;
    grant.expiresAt = now() + 30 * 60_000;
    return true;
  }
  return {
    receive,
    permits,
    clear() {
      grant = undefined;
    },
  };
}
