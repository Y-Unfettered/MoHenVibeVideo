// @vitest-environment node
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { registerMohenCodexAgentRoutes } from "./mohenCodexAgent.js";
import type { StudioApiAdapter } from "../types.js";
const headers = { "x-mohen-agent": "local-studio", "sec-fetch-site": "same-origin" };
describe("local agent endpoints", () => {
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
});
