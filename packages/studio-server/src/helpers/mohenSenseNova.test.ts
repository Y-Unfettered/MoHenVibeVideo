// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  createSenseNovaProvider,
  SENSENOVA_MODEL,
  senseNovaCodexConfig,
} from "./mohenSenseNova.js";
const fixtureKey = "sk-fixture-only-fake-key";
const directory = () =>
  Response.json({
    data: [
      { id: SENSENOVA_MODEL },
      { id: "sensenova-6.9-flash", businesses: ["tokenplan"] },
      { id: "deepseek-flash", businesses: ["tokenplan", "metered"] },
      { id: "sensenova-u1.6-lite" },
      { id: SENSENOVA_MODEL },
    ],
  });
describe("SenseNova connection and per-run relay", () => {
  it("validates only an explicitly entered key against the documented model endpoint", async () => {
    const fake = vi.fn(async () => directory());
    const provider = createSenseNovaProvider(fake as typeof fetch);
    expect(provider.status().state).toBe("signed-out");
    expect(fake).not.toHaveBeenCalled();
    expect((await provider.connect("invalid")).state).toBe("unavailable");
    expect(fake).not.toHaveBeenCalled();
    expect((await provider.connect(fixtureKey)).state).toBe("ready");
    expect(fake).toHaveBeenCalledWith(
      "https://token.sensenova.cn/v1/models",
      expect.objectContaining({
        headers: { Authorization: "Bearer " + fixtureKey },
        redirect: "error",
      }),
    );
    expect(provider.catalog().models.map((m) => m.id)).toEqual([
      SENSENOVA_MODEL,
      "sensenova-6.9-flash",
      "deepseek-flash",
      "sensenova-u1.6-lite",
    ]);
    expect(
      provider
        .catalog()
        .models.filter((m) => m.selectable)
        .map((m) => m.id),
    ).toEqual([SENSENOVA_MODEL, "sensenova-6.9-flash", "deepseek-flash"]);
    expect(provider.resolveModel()).toBe(SENSENOVA_MODEL);
    expect(provider.resolveModel("sensenova-u1.6-lite")).toBeUndefined();
    expect(provider.resolveModel("deepseek-flash")).toBe("deepseek-flash");
    expect(JSON.stringify(provider.status())).not.toContain(fixtureKey);
    expect(JSON.stringify(provider.catalog())).not.toContain(fixtureKey);
    provider.disconnect();
    expect(provider.status().state).toBe("signed-out");
    await expect(provider.relay()).rejects.toThrow();
  });
  it("fails closed on rejected key or absent free candidate model", async () => {
    const provider = createSenseNovaProvider(
      vi.fn(async () =>
        Response.json({ data: [{ id: "sensenova-6.9-flash", businesses: ["metered"] }] }),
      ) as typeof fetch,
    );
    expect((await provider.connect(fixtureKey)).state).toBe("unavailable");
    expect(provider.catalog().models).toMatchObject([
      { id: "sensenova-6.9-flash", selectable: false },
    ]);
    const rejected = createSenseNovaProvider(
      vi.fn(async () => new Response("private body", { status: 401 })) as typeof fetch,
    );
    expect((await rejected.connect(fixtureKey)).state).toBe("unavailable");
    expect(JSON.stringify(rejected.status())).not.toContain("private body");
  });
  it("relays only fixed model, fixed official responses URL and approved token; no cloud key exposed to CLI", async () => {
    const fake = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/models")) return directory();
      expect(init?.headers).toEqual({
        Authorization: "Bearer " + fixtureKey,
        "content-type": "application/json",
      });
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe(SENSENOVA_MODEL);
      expect(body.store).toBe(false);
      expect(body.tools).toEqual([{ type: "function", name: "read_file" }]);
      expect(body.include).toBeUndefined();
      return new Response("event: response.completed\ndata: {}\n\n", {
        headers: { "content-type": "text/event-stream" },
      });
    });
    const provider = createSenseNovaProvider(fake as typeof fetch);
    await provider.connect(fixtureKey);
    const relay = await provider.relay();
    try {
      expect(JSON.stringify(senseNovaCodexConfig(relay.baseUrl))).not.toContain(fixtureKey);
      expect(relay.token).not.toContain(fixtureKey);
      const post = (body: unknown, token = relay.token, origin?: string) =>
        fetch(relay.baseUrl + "/responses", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            Authorization: "Bearer " + token,
            ...(origin ? { Origin: origin } : {}),
          },
          body: JSON.stringify(body),
        });
      expect((await post({ model: SENSENOVA_MODEL }, "bad")).status).toBe(403);
      expect(
        (await post({ model: SENSENOVA_MODEL }, relay.token, "http://evil.example")).status,
      ).toBe(403);
      expect((await post({ model: "paid-model" })).status).toBe(400);
      expect(
        (
          await post({
            model: SENSENOVA_MODEL,
            tools: [{ type: "custom", name: "apply_patch" }],
            tool_choice: { type: "custom", name: "apply_patch" },
          })
        ).status,
      ).toBe(400);
      expect((await post({ model: SENSENOVA_MODEL, previous_response_id: "old" })).status).toBe(
        400,
      );
      expect(fake).toHaveBeenCalledTimes(1);
      const response = await post({
        model: SENSENOVA_MODEL,
        input: "fixture",
        store: true,
        tools: [
          { type: "custom", name: "apply_patch" },
          { type: "web_search" },
          { type: "function", name: "read_file" },
        ],
        include: ["reasoning.encrypted_content"],
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("response.completed");
      expect(fake.mock.calls[1]?.[0]).toBe("https://token.sensenova.cn/v1/responses");
    } finally {
      relay.close();
    }
  });
});

describe("SenseNova restored model selection", () => {
  it("routes the user's explicitly chosen compatible model rather than a hard-coded default", async () => {
    const fake = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/models")) return directory();
      expect(JSON.parse(String(init?.body)).model).toBe("deepseek-flash");
      return new Response(JSON.stringify({ error: { message: "private secret body" } }), {
        status: 429,
      });
    });
    const provider = createSenseNovaProvider(fake as typeof fetch);
    await provider.connect(fixtureKey);
    const relay = await provider.relay("deepseek-flash");
    try {
      const result = await fetch(relay.baseUrl + "/responses", {
        method: "POST",
        headers: { Authorization: "Bearer " + relay.token, "content-type": "application/json" },
        body: JSON.stringify({ model: "deepseek-flash", input: "hi" }),
      });
      expect(result.status).toBe(429);
      expect(relay.diagnostic()).toContain("HTTP 429");
      expect(await result.text()).not.toContain("private secret body");
    } finally {
      relay.close();
    }
  });
});
