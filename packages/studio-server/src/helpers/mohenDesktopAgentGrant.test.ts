import { describe, expect, it } from "vitest";
import { createDesktopAgentGrantRegistry } from "./mohenDesktopAgentGrant.js";
import { codexArgs } from "./mohenCodexAgent.js";
const token = "7a1bdbab-b21a-4ec4-aef0-e0afd37814be";
describe("native desktop access grants", () => {
  it("matches the exact project, chat, token and directory identity; revocation and expiration fail closed", () => {
    let time = 0;
    const registry = createDesktopAgentGrantRegistry(() => time);
    expect(registry.permits("one", "main", token, "scope1")).toBe(false);
    expect(
      registry.receive({
        type: "mohen-agent-access-grant",
        token,
        projectId: "one",
        chatId: "main",
      }),
    ).toBe(true);
    expect(registry.permits("two", "main", token, "scope1")).toBe(false);
    expect(registry.permits("one", "other", token, "scope1")).toBe(false);
    expect(registry.permits("one", "main", "bad", "scope1")).toBe(false);
    expect(registry.permits("one", "main", token, "scope1")).toBe(true);
    expect(registry.permits("one", "main", token, "scope2")).toBe(false);
    time = 31 * 60_000;
    expect(registry.permits("one", "main", token, "scope1")).toBe(false);
    registry.receive({ type: "mohen-agent-access-grant", token, projectId: "one", chatId: "main" });
    registry.receive({ type: "mohen-agent-access-revoke" });
    expect(registry.permits("one", "main", token, "scope1")).toBe(false);
  });
  it("keeps the ordinary sandbox default and constructs the explicit full-access CLI arguments without running them", () => {
    expect(codexArgs()).toContain("workspace-write");
    expect(codexArgs()).not.toContain("danger-full-access");
    const args = codexArgs(undefined, "/tmp/example", {}, true);
    expect(args).toContain("danger-full-access");
    expect(args).not.toContain("sandbox_workspace_write.network_access=false");
  });
});
