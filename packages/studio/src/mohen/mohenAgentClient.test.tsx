// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentRunProvider,
  approvableApproval,
  parseAgentApprovals,
  parseAgentProviders,
  providerSendGate,
  providerStatusDisplay,
  resolveProviderCatalog,
  resolveProviderStatus,
  resolveSendEffort,
  useMohenAgent,
  validAgentModelId,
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
  it.each(["allow_once", "reject", "cancelled"] as const)(
    "does not revive an approval after %s when old polls finish",
    async (decision) => {
      const card = {
        version: 1,
        id: "card",
        provider: "workbuddy",
        tool: { title: "修改工程", kind: "edit" },
        path: "index.html",
        outsideProject: false,
        risk: "medium",
        binding: { projectId: "demo", chatId: "main", runId: "r1" },
        singleUse: true,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      };
      let release = () => {};
      let polls = 0;
      const posts: string[] = [];
      const answer = () => new Response(JSON.stringify({ approvals: [card] }));
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init?: RequestInit) => {
          if (input.endsWith("/approvals")) {
            if (++polls === 2)
              return new Promise<Response>((resolve) => {
                release = () => resolve(answer());
              });
            return answer();
          }
          if (init?.method === "POST") {
            posts.push(input + " " + String(init.body));
            return new Response("{}");
          }
          return new Response(
            JSON.stringify({ runs: [{ id: "r1", provider: "workbuddy", state: "running" }] }),
          );
        }),
      );
      let refresh = async () => {};
      let decide = async () => {};
      function ApprovalProbe() {
        const a = useMohenAgent("demo", "main", "workbuddy");
        refresh = a.refreshApprovals;
        decide = () => a.decideApproval("card", decision);
        return <output>{a.approvals.length}</output>;
      }
      await act(async () => root.render(<ApprovalProbe />));
      expect(host.textContent).toBe("1");
      const old = refresh();
      await act(async () => {
        await Promise.all([decide(), decide()]);
      });
      expect(posts).toHaveLength(1);
      expect(posts[0]).toContain("/r1/approvals/card/decision");
      expect(posts[0]).toContain(decision);
      expect(host.textContent).toBe("0");
      await act(async () => {
        release();
        await old;
        await refresh();
      });
      expect(host.textContent).toBe("0");
    },
  );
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

describe("V15-002 review fixes", () => {
  it("blocks WorkBuddy sending until isolation is explicitly verified", () => {
    expect(providerSendGate("workbuddy", { state: "ready", message: "已认证" }).allowed).toBe(
      false,
    );
    expect(providerSendGate("workbuddy", { state: "unavailable", message: "仅发现" }).allowed).toBe(
      false,
    );
    expect(
      providerSendGate("workbuddy", {
        state: "ready",
        message: "已认证",
        executionIsolation: "verified",
      }).allowed,
    ).toBe(true);
    expect(providerSendGate("codex", { state: "ready", message: "已登录" }).allowed).toBe(true);
    expect(providerSendGate("codex", null).allowed).toBe(false);
  });
  it("reports authenticated but gate-blocked WorkBuddy separately from a usable provider", () => {
    const status = { state: "ready" as const, message: "已认证" };
    expect(providerStatusDisplay("workbuddy", status)).toEqual({
      label: "已认证 · 暂不可发送",
      shortLabel: "不可发送",
      sendable: false,
    });
    expect(
      providerStatusDisplay("workbuddy", { ...status, executionIsolation: "verified" }),
    ).toEqual({
      label: "已连接",
      shortLabel: "已连接",
      sendable: true,
    });
    expect(providerStatusDisplay("codex", status).sendable).toBe(true);
    expect(providerStatusDisplay("sensenova", status).sendable).toBe(true);
  });
  it("keeps slash-namespaced model ids and rejects unsafe ones like the backend", () => {
    expect(validAgentModelId("wb/default-1")).toBe(true);
    expect(validAgentModelId("https://evil.example/model")).toBe(false);
    expect(validAgentModelId("../model")).toBe(false);
    expect(validAgentModelId("wb/")).toBe(false);
    expect(validAgentModelId("--unsafe")).toBe(false);
  });
  it("sends only catalog-listed effort tiers, including max", () => {
    const catalog = {
      source: "workbuddy" as const,
      models: [
        { id: "wb/default", label: "WB", isDefault: true, reasoningEfforts: ["low", "max"] },
      ],
    };
    expect(resolveSendEffort("workbuddy", catalog, "wb/default", "max")).toBe("max");
    expect(resolveSendEffort("workbuddy", catalog, "wb/default", "xhigh")).toBeUndefined();
    expect(resolveSendEffort("workbuddy", null, "", "max")).toBeUndefined();
    expect(resolveSendEffort("codex", null, "", "high")).toBe("high");
    expect(resolveSendEffort("codex", null, "", "max")).toBeUndefined();
  });
  it("keeps only well-formed approvals bound to this project/chat/run", () => {
    const binding = { projectId: "p1", chatId: "c1", runId: "r1" };
    const base = {
      version: 1,
      id: "a1",
      provider: "workbuddy",
      tool: { title: "编辑文件", kind: "edit" },
      path: "index.html",
      outsideProject: false,
      risk: "medium",
      binding,
      singleUse: true,
      createdAt: "2026-12-31T14:00:00.000Z",
      expiresAt: "2026-12-31T14:01:00.000Z",
    };
    const parsed = parseAgentApprovals(
      [
        base,
        { ...base, id: "a2", binding: { ...binding, runId: "other" } },
        { ...base, id: "a3", path: "../outside.txt" },
        { ...base, id: "a4", singleUse: false },
        "junk",
      ],
      binding,
    );
    expect(parsed.map((a) => a.id)).toEqual(["a1"]);
    const now = Date.parse("2026-12-31T14:00:30.000Z");
    expect(approvableApproval(parsed[0], now)).toBe(true);
    expect(approvableApproval({ ...parsed[0], risk: "high" }, now)).toBe(false);
    expect(approvableApproval({ ...parsed[0], deniedReason: "shell_or_network" }, now)).toBe(false);
    expect(approvableApproval(parsed[0], Date.parse("2026-12-31T14:02:00.000Z"))).toBe(false);
  });
});
