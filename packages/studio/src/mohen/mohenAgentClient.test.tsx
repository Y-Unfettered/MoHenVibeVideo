// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentRunProvider,
  parseAgentProviders,
  resolveProviderCatalog,
  resolveProviderStatus,
  useMohenAgent,
  type AgentProviderId,
} from "./mohenAgentClient";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("provider status/catalog guards", () => {
  it("does not trust an old server that reports Codex ready for WorkBuddy", () => {
    const ready = { state: "ready" as const, message: "Codex 已登录" };
    expect(resolveProviderStatus("workbuddy", ready, null).state).toBe("unavailable");
    expect(
      resolveProviderStatus("workbuddy", ready, [
        { id: "codex", label: "Codex", state: "ready", message: "已登录" },
      ]).state,
    ).toBe("unavailable");
    expect(
      resolveProviderStatus("workbuddy", ready, [
        { id: "workbuddy", label: "WorkBuddy", state: "signed-out", message: "请先登录" },
      ]),
    ).toEqual({ state: "signed-out", message: "请先登录" });
    expect(resolveProviderStatus("codex", ready, null)).toBe(ready);
  });
  it("rejects a catalog from another provider", () => {
    const catalog = {
      source: "codex" as const,
      models: [{ id: "a", label: "A", isDefault: true, reasoningEfforts: [] }],
    };
    expect(resolveProviderCatalog("workbuddy", catalog)).toMatchObject({
      source: "unavailable",
      models: [],
    });
    expect(resolveProviderCatalog("codex", catalog)).toBe(catalog);
  });
  it("deduplicates provider entries by id", () => {
    const entry = { id: "workbuddy", label: "WorkBuddy", state: "ready", message: "已连接" };
    expect(parseAgentProviders([entry, entry])).toHaveLength(1);
    expect(parseAgentProviders("nope")).toBeNull();
  });
  it("falls back to Codex for legacy runs without a provider", () => {
    expect(agentRunProvider({})).toBe("codex");
    expect(agentRunProvider({ provider: "workbuddy" })).toBe("workbuddy");
  });
});

describe("useMohenAgent provider switching", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const pending = new Map<string, (value: unknown) => void>();
  function Probe({ provider }: { provider: AgentProviderId }) {
    const agent = useMohenAgent("demo", "main", provider);
    return (
      <output>
        {agent.status ? `${agent.status.state}:${agent.status.message}` : "detecting"}
      </output>
    );
  }
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    pending.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string) => {
        const url = String(input);
        if (url.includes("/projects/"))
          return Promise.resolve(new Response(JSON.stringify({ runs: [] }), { status: 200 }));
        return new Promise<Response>((resolve) => {
          const queue = pending.get(url);
          const respond = (value: unknown) =>
            resolve(new Response(JSON.stringify(value), { status: 200 }));
          pending.set(url, queue ? (v) => (queue(v), respond(v)) : respond);
        });
      }),
    );
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  it("ignores a late Codex status after switching to WorkBuddy", async () => {
    act(() => root.render(<Probe provider="codex" />));
    act(() => root.render(<Probe provider="workbuddy" />));
    await act(async () => {
      pending.get("/api/mohen/agent/status?provider=workbuddy")?.({
        state: "ready",
        message: "旧服务误报",
      });
      pending.get("/api/mohen/agent/providers")?.({
        providers: [
          { id: "codex", label: "Codex", state: "ready", message: "已登录" },
          { id: "workbuddy", label: "WorkBuddy", state: "signed-out", message: "请先登录" },
        ],
      });
    });
    expect(host.textContent).toBe("signed-out:请先登录");
    await act(async () => {
      pending.get("/api/mohen/agent/status?provider=codex")?.({
        state: "ready",
        message: "Codex 已登录",
      });
    });
    expect(host.textContent).toBe("signed-out:请先登录");
  });
});
