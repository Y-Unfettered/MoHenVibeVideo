// @vitest-environment node
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { registerMohenCodexAgentRoutes } from "./mohenCodexAgent.js";
import { AgentFailure } from "../helpers/mohenCodexAgent.js";
import type { StudioApiAdapter } from "../types.js";
const headers = { "x-mohen-agent": "local-studio", "sec-fetch-site": "same-origin" };
describe("local agent endpoints", () => {
  it("serves only project-scoped local artifacts with the expected content type and no cache", async () => {
    const api = new Hono();
    const artifact = { kind: "image", name: "frame.png" };
    const data = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const listArtifacts = vi.fn(() => [artifact]);
    const readArtifact = vi.fn((_project, name) =>
      name === "frame.png" ? { artifact, data } : null,
    );
    registerMohenCodexAgentRoutes(api, {
      resolveProject: (id: string) => (id === "test" ? { id, dir: "/tmp" } : null),
      mohenAgent: { listArtifacts, readArtifact },
    } as unknown as StudioApiAdapter);
    const base = "http://localhost/mohen/agent/projects/test/artifacts";
    expect((await api.request(base + "/frame.png")).status).toBe(403);
    expect(readArtifact).not.toHaveBeenCalled();
    expect(await (await api.request(base, { headers })).json()).toEqual({ artifacts: [artifact] });
    const res = await api.request(base + "/frame.png", { headers });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(data);
    expect((await api.request(base + "/missing.png", { headers })).status).toBe(404);
    expect((await api.request(base.replace("/test/", "/other/"), { headers })).status).toBe(404);
  });
  it("rejects remote, forwarded, cross-site, and missing custom header before invoking the adapter", async () => {
    const status = vi.fn(async () => ({ state: "ready", message: "ready" }));
    const api = new Hono();
    registerMohenCodexAgentRoutes(api, { mohenAgent: { status } } as unknown as StudioApiAdapter);
    for (const [url, h] of [
      ["http://evil.example/mohen/agent/status", headers],
      ["http://localhost/mohen/agent/status", { ...headers, "x-forwarded-host": "evil.example" }],
      ["http://localhost/mohen/agent/status", { ...headers, "sec-fetch-site": "cross-site" }],
      ["http://localhost/mohen/agent/status", {}],
    ] as const)
      expect((await api.request(url, { headers: h })).status, JSON.stringify({ url, h })).toBe(403);
    expect(status).not.toHaveBeenCalled();
    expect((await api.request("http://localhost/mohen/agent/status", { headers })).status).toBe(
      200,
    );
  });
  it("guards model discovery and forwards only validated model settings through start", async () => {
    const api = new Hono();
    const models = vi.fn(async () => ({ source: "codex", models: [] }));
    const start = vi.fn(async () => ({ id: "id" }));
    registerMohenCodexAgentRoutes(api, {
      resolveProject: () => ({ id: "one", dir: "/tmp" }),
      mohenAgent: { models, start },
    } as unknown as StudioApiAdapter);
    const endpoint = "http://localhost/mohen/agent/models";
    expect((await api.request(endpoint)).status).toBe(403);
    expect(models).not.toHaveBeenCalled();
    expect(await (await api.request(endpoint, { headers })).json()).toEqual({
      source: "codex",
      models: [],
    });
    const url = "http://localhost/mohen/agent/projects/one/chats/main";
    const post = (config: Record<string, unknown>) =>
      api.request(url, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ id: "id", instruction: "hi", context: {}, ...config }),
      });
    for (const opts of [
      { model: "--full-auto" },
      { model: ["test"] },
      { model: "" },
      { reasoningEffort: "garbage" },
      { reasoningEffort: null },
    ]) {
      expect((await post(opts)).status).toBe(400);
    }
    expect(start).not.toHaveBeenCalled();
    expect((await post({ model: "gpt-test", reasoningEffort: "medium" })).status).toBe(200);
    expect(start).toHaveBeenCalledWith(
      expect.anything(),
      {
        id: "id",
        instruction: "hi",
        chatId: "main",
        context: {},
        model: "gpt-test",
        reasoningEffort: "medium",
      },
      undefined,
    );
    expect((await post({})).status).toBe(200);
    expect(start).toHaveBeenLastCalledWith(
      expect.anything(),
      { id: "id", instruction: "hi", chatId: "main", context: {} },
      undefined,
    );
  });
  it("rejects wrong project and invalid payload without starting a run", async () => {
    const api = new Hono();
    const start = vi.fn();
    registerMohenCodexAgentRoutes(api, {
      resolveProject: () => ({ id: "other", dir: "/tmp" }),
      mohenAgent: { start },
    } as unknown as StudioApiAdapter);
    const url = "http://localhost/mohen/agent/projects/one/chats/main";
    expect(
      (
        await api.request(url, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ id: "id", instruction: "hi", context: {} }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await api.request(url, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(400);
    expect(start).not.toHaveBeenCalled();
  });

  it("serves provider-aware status/models/providers and validates provider on run", async () => {
    const api = new Hono();
    const status = vi.fn(async (provider?: string) => ({
      state: "ready",
      message: provider ?? "codex",
    }));
    const models = vi.fn(async (provider?: string) => ({
      source: provider ?? "codex",
      models: [],
    }));
    const providers = vi.fn(async () => [
      { id: "codex", label: "Codex", state: "ready", message: "ok" },
      { id: "workbuddy", label: "WorkBuddy", state: "signed-out", message: "login" },
    ]);
    const start = vi.fn(async () => ({ id: "id" }));
    registerMohenCodexAgentRoutes(api, {
      resolveProject: () => ({ id: "one", dir: "/tmp" }),
      mohenAgent: { status, models, providers, start },
    } as unknown as StudioApiAdapter);
    expect(
      await (await api.request("http://localhost/mohen/agent/providers", { headers })).json(),
    ).toMatchObject({ providers: [{ id: "codex" }, { id: "workbuddy" }] });
    expect(
      await (
        await api.request("http://localhost/mohen/agent/status?provider=workbuddy", { headers })
      ).json(),
    ).toEqual({ state: "ready", message: "workbuddy" });
    expect(
      await (
        await api.request("http://localhost/mohen/agent/models?provider=workbuddy", { headers })
      ).json(),
    ).toEqual({ source: "workbuddy", models: [] });
    expect(
      (await api.request("http://localhost/mohen/agent/status?provider=evil", { headers })).status,
    ).toBe(400);
    const url = "http://localhost/mohen/agent/projects/one/chats/main";
    const post = (config: Record<string, unknown>) =>
      api.request(url, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ id: "id", instruction: "hi", context: {}, ...config }),
      });
    expect((await post({ provider: "evil" })).status).toBe(400);
    expect(start).not.toHaveBeenCalled();
    expect((await post({ provider: "workbuddy", model: "wb/default" })).status).toBe(200);
    expect(start).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ provider: "workbuddy", model: "wb/default" }),
      undefined,
    );
  });

  it("serves run-bound approval list/decision with the same local-only guard", async () => {
    const runId = "123e4567-e89b-12d3-a456-426614174000";
    const approval = {
      version: 1,
      id: "approval-1",
      provider: "workbuddy",
      tool: { title: "Edit", kind: "edit" },
      path: "index.html",
      outsideProject: false,
      risk: "medium",
      binding: { projectId: "one", chatId: "main", runId },
      singleUse: true,
      createdAt: "2026-12-31T00:00:00.000Z",
      expiresAt: "2026-12-31T00:01:00.000Z",
    };
    const listApprovals = vi.fn(() => [approval]);
    const decideApproval = vi.fn(
      (_project: unknown, _chat: string, run: string, id: string, body: { decision?: string }) => {
        if (run !== runId || id !== "approval-1")
          throw new AgentFailure(404, "审批请求不存在或已失效。");
        if (body.decision !== "allow_once" && body.decision !== "reject")
          throw new AgentFailure(400, "审批决定无效。");
        return {
          approval,
          decision: {
            version: 1,
            requestId: id,
            decision: body.decision,
            decidedAt: approval.createdAt,
          },
          outcome: { allowed: body.decision === "allow_once", reason: "approved_once" },
        };
      },
    );
    const api = new Hono();
    registerMohenCodexAgentRoutes(api, {
      resolveProject: () => ({ id: "one", dir: "/tmp" }),
      mohenAgent: { listApprovals, decideApproval },
    } as unknown as StudioApiAdapter);
    const base = `http://localhost/mohen/agent/projects/one/chats/main/${runId}/approvals`;
    expect((await api.request(base)).status).toBe(403);
    expect(listApprovals).not.toHaveBeenCalled();
    expect(await (await api.request(base, { headers })).json()).toEqual({ approvals: [approval] });
    expect(listApprovals).toHaveBeenCalledWith(expect.anything(), "main", runId);
    const decide = (url: string, body: unknown, h = headers) =>
      api.request(url, {
        method: "POST",
        headers: { ...h, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect(
      (await decide(`${base}/approval-1/decision`, { decision: "allow_once" }, {})).status,
    ).toBe(403);
    expect(decideApproval).not.toHaveBeenCalled();
    const ok = await decide(`${base}/approval-1/decision`, { decision: "allow_once" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ outcome: { allowed: true } });
    expect(decideApproval).toHaveBeenCalledWith(expect.anything(), "main", runId, "approval-1", {
      decision: "allow_once",
    });
    expect((await decide(`${base}/approval-1/decision`, { decision: "allow_always" })).status).toBe(
      400,
    );
    const wrongRun = `http://localhost/mohen/agent/projects/one/chats/main/123e4567-e89b-12d3-a456-426614174001/approvals/approval-1/decision`;
    expect((await decide(wrongRun, { decision: "allow_once" })).status).toBe(404);
  });
});
