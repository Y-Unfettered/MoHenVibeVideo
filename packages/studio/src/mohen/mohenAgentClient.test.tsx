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

describe("provider status display", () => {
  it("labels ready-but-unverified WorkBuddy as not sendable, verified as connected", () => {
    expect(providerStatusDisplay("workbuddy", { state: "ready", message: "已认证" })).toEqual({
      label: "已认证 · 暂不可发送",
      shortLabel: "不可发送",
      sendable: false,
    });
    expect(
      providerStatusDisplay("workbuddy", {
        state: "ready",
        message: "已认证",
        executionIsolation: false,
      }).sendable,
    ).toBe(false);
    expect(
      providerStatusDisplay("workbuddy", {
        state: "ready",
        message: "已认证",
        executionIsolation: "verified",
      }),
    ).toEqual({ label: "已连接", shortLabel: "已连接", sendable: true });
    expect(providerStatusDisplay("codex", { state: "ready", message: "已登录" })).toEqual({
      label: "已连接",
      shortLabel: "已连接",
      sendable: true,
    });
    expect(providerStatusDisplay("workbuddy", null)).toEqual({
      label: "检测中",
      shortLabel: "检测中",
      sendable: false,
    });
  });
});

describe("useMohenAgent approval polling guards", () => {
  it("does not resurrect a decided approval from a stale poll, and re-checks binding on decide", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const approvalGets: Array<(value: unknown) => void> = [];
    let decisionPosts = 0;
    const approval = {
      version: 1,
      id: "a1",
      provider: "workbuddy",
      tool: { title: "编辑文件", kind: "edit" },
      path: "index.html",
      outsideProject: false,
      risk: "medium",
      binding: { projectId: "demo", chatId: "main", runId: "r1" },
      singleUse: true,
      createdAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    };
    const json = (value: unknown) =>
      Promise.resolve(new Response(JSON.stringify(value), { status: 200 }));
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string) => {
        const url = String(input);
        if (url.includes("/decision")) {
          decisionPosts++;
          return json({});
        }
        if (url.endsWith("/approvals"))
          return new Promise<Response>((resolve) =>
            approvalGets.push((value) =>
              resolve(new Response(JSON.stringify(value), { status: 200 })),
            ),
          );
        if (url.includes("/projects/"))
          return json({
            runs: [
              {
                id: "r1",
                chatId: "main",
                provider: "workbuddy",
                instruction: "x",
                createdAt: approval.createdAt,
                state: "running",
                output: "",
                activity: "",
                trace: [],
              },
            ],
          });
        if (url.includes("/providers"))
          return json({
            providers: [{ id: "workbuddy", label: "WorkBuddy", state: "ready", message: "已认证" }],
          });
        if (url.includes("/models")) return json({ source: "workbuddy", models: [] });
        return json({ state: "ready", message: "已认证" });
      }),
    );
    function Probe({ chat }: { chat: string }) {
      const agent = useMohenAgent("demo", chat, "workbuddy");
      return (
        <div>
          <output>{agent.approvals.map((a) => a.id).join(",") || "none"}</output>
          <button onClick={() => void agent.refreshApprovals()}>refresh</button>
          <button
            onClick={() =>
              void agent.decideApproval("a1", "allow_once").catch(() => {
                host.dataset.error = "rejected";
              })
            }
          >
            decide
          </button>
        </div>
      );
    }
    const button = (label: string) =>
      [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label);
    try {
      act(() => root.render(<Probe chat="main" />));
      await act(async () => {});
      expect(approvalGets.length).toBeGreaterThanOrEqual(1);
      await act(async () => approvalGets[0]({ approvals: [approval] }));
      expect(host.querySelector("output")?.textContent).toBe("a1");
      // A second poll goes in flight, then the user decides; the refresh
      // after the decision resolves empty, and only then does the stale
      // pre-decision poll land carrying the handled card.
      act(() => button("refresh")?.click());
      const stale = approvalGets[approvalGets.length - 1];
      await act(async () => button("decide")?.click());
      expect(decisionPosts).toBe(1);
      const afterDecision = approvalGets[approvalGets.length - 1];
      await act(async () => afterDecision({ approvals: [] }));
      expect(host.querySelector("output")?.textContent).toBe("none");
      await act(async () => stale({ approvals: [approval] }));
      expect(host.querySelector("output")?.textContent).toBe("none");
      // Switching chat: the old card is not pending here, so decide is
      // rejected locally and no decision request is sent.
      act(() => root.render(<Probe chat="other" />));
      await act(async () => {});
      expect(host.querySelector("output")?.textContent).toBe("none");
      await act(async () => button("decide")?.click());
      expect(host.dataset.error).toBe("rejected");
      expect(decisionPosts).toBe(1);
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});
