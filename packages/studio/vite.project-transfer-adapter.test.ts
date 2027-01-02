// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ViteDevServer } from "vite";
import { createStudioApi } from "@hyperframes/studio-server";
import { createProjectSignatureCache, createViteAdapter } from "./vite.adapter";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(host: string) {
  const root = mkdtempSync(join(tmpdir(), "mohen-real-transfer-adapter-"));
  roots.push(root);
  const data = join(root, "projects");
  mkdirSync(join(data, "original"), { recursive: true });
  // Named composition support demonstrates import creates an index entry while preserving original.
  writeFileSync(join(data, "original", "original.html"), "<div>editable</div>");
  const server = {
    config: { server: { host } },
    httpServer: new EventEmitter(),
  } as unknown as ViteDevServer;
  const adapter = createViteAdapter(
    data,
    server,
    createProjectSignatureCache({ compute: () => "test" }),
    { historyRoot: join(root, "history") },
  );
  return {
    data,
    adapter,
    app: createStudioApi(adapter),
    close: () => server.httpServer?.emit("close"),
  };
}
const headers = { "x-mohen-project-transfer": "1", "content-type": "application/octet-stream" };
describe("real Studio Vite adapter package transfer", () => {
  it("exports and imports through registered Studio API and resolves new project/navigation", async () => {
    const f = fixture("127.0.0.1");
    try {
      const exp = await f.app.request("http://localhost/mohen/project-transfer/original/export", {
        method: "POST",
        headers,
      });
      expect(exp.status).toBe(200);
      const body = await exp.arrayBuffer();
      const imp = await f.app.request("http://localhost/mohen/project-transfer/import", {
        method: "POST",
        headers,
        body,
      });
      expect(imp.status).toBe(201);
      const { id } = await imp.json();
      expect(readFileSync(join(f.data, id, "index.html"), "utf8")).toBe("<div>editable</div>");
      expect(readFileSync(join(f.data, id, "original.html"), "utf8")).toBe("<div>editable</div>");
      expect(f.adapter.listProjects().map((p) => p.id)).toContain(id);
      expect(f.adapter.resolveProject(id)?.dir).toBe(join(f.data, id));
      const navigation = await f.app.request("http://localhost/mohen/navigation");
      expect((await navigation.json()).projects.map((p: { id: string }) => p.id)).toContain(id);
    } finally {
      f.close();
    }
  });
  it("carries archived Agent traces into the new project identity without reopening provider sessions", async () => {
    const f = fixture("127.0.0.1");
    try {
      const original = await f.adapter.resolveProject("original");
      expect(original).toBeTruthy();
      const run = {
        id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        chatId: "main",
        provider: "workbuddy",
        model: "deepseek-v4.1-flash",
        instruction: "make a test animation",
        output: "done",
        state: "completed",
        activity: "finished",
        createdAt: "2027-01-01T00:00:00Z",
        finishedAt: "2027-01-01T00:01:00Z",
        trace: [
          { id: "check", kind: "tool", state: "finished", label: "lint", startedAt: 1, endedAt: 2 },
        ],
      };
      f.adapter.mohenAgent!.importProjectHistory!(
        original!,
        Buffer.from(JSON.stringify({ version: 1, runs: [run] })),
      );
      const exp = await f.app.request("http://localhost/mohen/project-transfer/original/export", {
        method: "POST",
        headers,
      });
      expect(exp.status).toBe(200);
      expect(exp.headers.get("x-mohen-project-history-count")).toBe("1");
      const body = await exp.arrayBuffer();
      const imp = await f.app.request("http://localhost/mohen/project-transfer/import", {
        method: "POST",
        headers,
        body,
      });
      expect(imp.status).toBe(201);
      const { id, historyCount } = await imp.json();
      expect(id).not.toBe("original");
      expect(historyCount).toBe(1);
      const imported = await f.adapter.resolveProject(id);
      const runs = f.adapter.mohenAgent!.list(imported!, "main");
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        id: run.id,
        state: "completed",
        trace: run.trace,
        output: run.output,
        artifactNames: [],
      });
      expect(runs[0]!.sessionId).toBeUndefined();
      expect(runs[0]!.activity).toContain("未重新验证");
      expect(f.adapter.mohenAgent!.list(original!, "main")).toHaveLength(1);
      expect(() =>
        f.adapter.mohenAgent!.importProjectHistory!(
          imported!,
          Buffer.from(JSON.stringify({ version: 1, runs: [run] })),
        ),
      ).toThrow();
    } finally {
      f.close();
    }
  });
  it("does not enable transfer on non-loopback binding", async () => {
    const f = fixture("0.0.0.0");
    try {
      expect(
        (
          await f.app.request("http://localhost/mohen/project-transfer/original/export", {
            method: "POST",
            headers,
          })
        ).status,
      ).toBe(501);
    } finally {
      f.close();
    }
  });
});
