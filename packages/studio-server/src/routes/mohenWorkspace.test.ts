// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { registerFileRoutes } from "./files";
import type { StudioApiAdapter } from "../types";

it("persists the real project MoHen workspace and rejects stale concurrent writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mohen-workspace-test-"));
  try {
    const api = new Hono();
    registerFileRoutes(api, {
      resolveProject: async (id: string) => ({ id, dir }),
    } as unknown as StudioApiAdapter);
    const url = "http://localhost/projects/demo/files/mohen-workspace.json";
    const empty = await api.request(url + "?optional=1");
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ content: "", missing: true });
    const first = JSON.stringify({
      active: "main",
      chats: [{ id: "main", name: "第一段", draft: "草稿", pending: [], messages: [] }],
    });
    const created = await api.request(url, {
      method: "PUT",
      headers: { "If-None-Match": "*", "Content-Type": "text/plain" },
      body: first,
    });
    expect(created.status).toBe(200);
    const { version } = await created.json();
    expect(readFileSync(join(dir, "mohen-workspace.json"), "utf8")).toBe(first);
    const opened = await api.request(url + "?optional=1");
    expect(await opened.json()).toMatchObject({ content: first, version });
    const second = first.replace("草稿", "更新草稿");
    const updated = await api.request(url, {
      method: "PUT",
      headers: { "If-Match": version, "Content-Type": "text/plain" },
      body: second,
    });
    expect(updated.status).toBe(200);
    const stale = await api.request(url, {
      method: "PUT",
      headers: { "If-Match": version, "Content-Type": "text/plain" },
      body: first,
    });
    expect(stale.status).toBe(409);
    expect(readFileSync(join(dir, "mohen-workspace.json"), "utf8")).toBe(second);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
