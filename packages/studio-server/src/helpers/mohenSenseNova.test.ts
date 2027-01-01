// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createSenseNovaProvider, SENSENOVA_MODEL, type SenseTask } from "./mohenSenseNova.js";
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
describe("SenseNova direct Responses connection", () => {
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
    await expect(provider.run(task())).rejects.toThrow();
  });
  it("records real read start, finish and length without storing source content in the trace", async () => {
    const f = task();
    const events: Array<[string, string | undefined, string | undefined]> = [];
    const p = providerFor([
      call("list_project"),
      call("read_hyperframes"),
      call("read_project", { path: "index.html" }),
      done(),
    ]);
    await p.connect(fixtureKey);
    expect(
      await p.run({
        ...f,
        activity(label, phase, summary) {
          events.push([label, phase, summary]);
        },
      }),
    ).toBe("已完成");
    const tools = events.filter((e) => e[1]);
    expect(tools.map((e) => e[1])).toEqual([
      "started",
      "finished",
      "started",
      "finished",
      "started",
      "finished",
      "started",
      "finished",
    ]);
    expect(tools[0]?.[0]).toBe("载入 HyperFrames 官方 Skill");
    expect(tools.at(-1)?.[2]).toContain(
      `返回 ${readFileSync(join(f.projectDir, "index.html"), "utf8").length} 个字符`,
    );
    expect(JSON.stringify(events)).not.toContain("hiddenCode");
    expect(JSON.stringify(events)).not.toContain(fixtureKey);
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
  it("uses only the selected model, publishes a verified HTML text change and never sends a local shell", async () => {
    const f = task();
    const requests: string[] = [];
    const p = providerFor(
      [
        call("list_project"),
        call("read_hyperframes"),
        call("read_project", { path: "index.html" }),
        edit(),
        done(),
      ],
      requests,
    );
    await p.connect(fixtureKey);
    await expect(p.run({ ...f, model: "paid" })).rejects.toThrow("未验证");
    expect(await p.run({ ...f, model: "deepseek-flash" })).toEqual("已完成");
    expect(readFileSync(join(f.projectDir, "index.html"), "utf8")).toContain("新标题");
    expect(requests).toHaveLength(5);
    expect(requests[0]).toContain("data-composition-id");
    expect(requests[0]).toContain("HyperFrames 官方 Skill");
    const last = JSON.parse(requests[4]!);
    expect(last).toMatchObject({ model: "deepseek-flash", store: false, stream: false });
    expect(last.tools.map((t: { name: string }) => t.name)).toEqual([
      "list_project",
      "read_project",
      "read_hyperframes",
      "replace_text",
    ]);
    expect(requests[4]).toContain("旧标题");
    expect(requests[4]).toContain("data-composition-id");
    expect(requests[4]).not.toContain(fixtureKey);
    expect(requests[4]).not.toContain(f.projectDir);
  });
  it.each([
    "../index.html",
    "C:/other/file.js",
    "//host/path/index.html",
    "index.html:secret",
    ".git/config",
    "node_modules/foo.js",
    ".env",
    "mohen-workspace.json",
    "secrets.js",
  ])("rejects unauthorized file %s", async (path) => {
    const f = task();
    const p = providerFor([call("read_project", { path }), done()]);
    await p.connect(fixtureKey);
    await expect(p.run(f)).rejects.toThrow();
  });
  it("never reads a multiply linked file", async ({ skip }) => {
    const f = task();
    try {
      linkSync(join(f.projectDir, "index.html"), join(f.projectDir, "link.html"));
    } catch (error) {
      if (
        process.platform === "win32" &&
        error instanceof Error &&
        "code" in error &&
        error.code === "EPERM"
      )
        return skip();
      throw error;
    }
    const p = providerFor([call("read_project", { path: "link.html" }), done()]);
    await p.connect(fixtureKey);
    await expect(p.run(f)).rejects.toThrow("清单");
  });
  it.each(["exec_command", "view_image", "web_search", "delete", "apply_patch", "fetch"])(
    "rejects unavailable %s immediately",
    async (name) => {
      const requests: string[] = [];
      const p = providerFor([call(name), done()], requests);
      await p.connect(fixtureKey);
      await expect(p.run(task())).rejects.toThrow("不支持");
      expect(requests).toHaveLength(1);
    },
  );
  it("stops duplicate calls instead of looping", async () => {
    const requests: string[] = [];
    const p = providerFor(
      [call("list_project"), call("list_project"), call("list_project"), done()],
      requests,
    );
    await p.connect(fixtureKey);
    await expect(p.run(task())).rejects.toThrow("重复");
    expect(requests).toHaveLength(3);
  });
  it("does not retry 429, honors Retry-After and hides private response bodies", async () => {
    const requests: string[] = [];
    const p = providerFor(
      [new Response("private", { status: 429, headers: { "Retry-After": "120" } }), done()],
      requests,
    );
    await p.connect(fixtureKey);
    await expect(p.run(task())).rejects.toThrow(/^商汤 HTTP 429.*120 秒后再试。$/);
    await expect(p.run(task())).rejects.toThrow("冷却");
    expect(requests).toHaveLength(1);
  });
  it.each(["no read", "script", "markup", "stale", "stop", "incomplete", "disconnect"])(
    "leaves source intact on %s",
    async (mode) => {
      const f = task();
      const file = join(f.projectDir, "index.html");
      const before = readFileSync(file, "utf8");
      const controller = new AbortController();
      const p = providerFor([
        ...(mode === "no read" ? [] : [call("read_project", { path: "index.html" })]),
        mode === "script"
          ? edit("hiddenCode")
          : mode === "markup"
            ? edit("旧标题", "<script>")
            : edit(),
        mode === "incomplete"
          ? Response.json({ status: "incomplete", output_text: "done" })
          : done(),
      ]);
      await p.connect(fixtureKey);
      await expect(
        p.run({
          ...f,
          signal: controller.signal,
          activity(label) {
            if (label !== "暂存文案修改") return;
            if (mode === "stale") writeFileSync(file, "edited elsewhere");
            if (mode === "stop") controller.abort();
            if (mode === "disconnect") p.disconnect();
          },
        }),
      ).rejects.toThrow();
      expect(readFileSync(file, "utf8")).toBe(mode === "stale" ? "edited elsewhere" : before);
    },
  );
});

import { afterEach } from "vitest";
import { linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function task(): SenseTask {
  const projectDir = mkdtempSync(join(tmpdir(), "mohen-response-"));
  roots.push(projectDir);
  const skillPath = join(projectDir, "fixture.md");
  writeFileSync(skillPath, "data-composition-id");
  writeFileSync(
    join(projectDir, "index.html"),
    "<html><head><title>旧标题</title></head><body><h1>旧标题</h1><script>hiddenCode</script></body></html>",
  );
  writeFileSync(join(projectDir, "secrets.js"), "api_key = 'fixture'");
  return {
    model: SENSENOVA_MODEL,
    prompt: "修改标题",
    projectDir,
    skillPath,
    verify() {},
    activity() {},
    signal: new AbortController().signal,
  };
}
function call(name: string, args: Record<string, string> = {}) {
  return Response.json({
    output: [
      {
        type: "function_call",
        status: "completed",
        call_id: randomUUID(),
        name,
        arguments: JSON.stringify(args),
      },
    ],
  });
}
const edit = (before = "旧标题", after = "新标题") =>
  call("replace_text", { path: "index.html", before, after });
const done = () =>
  Response.json({
    output: [{ type: "message", content: [{ type: "output_text", text: "已完成" }] }],
  });
function providerFor(responses: Response[], requests: string[] = []) {
  return createSenseNovaProvider(async (url, init) => {
    if (String(url).endsWith("/models")) return directory();
    expect(String(url)).toBe("https://token.sensenova.cn/v1/responses");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer " + fixtureKey);
    requests.push(String(init?.body));
    const response = responses.shift();
    if (!response) throw Error("unexpected request");
    return response;
  });
}

describe("SenseNova provider-announced reasoning", () => {
  it("forwards the announced effort unchanged on Responses and rejects unreported choices before inference", async () => {
    const f = task(),
      sent: Record<string, unknown>[] = [];
    const provider = createSenseNovaProvider(async (url, init) => {
      if (String(url).endsWith("/models"))
        return Response.json({
          data: [
            {
              id: SENSENOVA_MODEL,
              supported_reasoning_efforts: ["low", "max"],
              default_reasoning_effort: "low",
            },
          ],
        });
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ output_text: "完成", reasoning: { effort: "max" } });
    });
    await provider.connect(fixtureKey);
    expect(provider.catalog().models[0]).toMatchObject({
      reasoningEfforts: ["low", "max"],
      defaultReasoningEffort: "low",
    });
    await expect(provider.run({ ...f, reasoningEffort: "high" })).rejects.toThrow("未报告");
    expect(sent).toHaveLength(0);
    await expect(provider.run({ ...f, reasoningEffort: "max" })).resolves.toBe("完成");
    expect(sent[0]?.reasoning).toEqual({ effort: "max" });
  });
});
describe("SenseNova failed verification recovery", () => {
  it("does not finish on a premature final; feeds back failures, repairs and rechecks", async () => {
    const f = task(),
      requests: string[] = [];
    rmSync(join(f.projectDir, "secrets.js")); // This fixture exercises native staging, not secret exclusion.
    const sequence = [
      call("read_project", { path: "index.html" }),
      edit("旧标题", "第一次草稿"),
      call("run_hyperframes", { command: "check", times: "1" }),
      call("run_hyperframes", { command: "snapshot", times: "1" }),
      done(),
      edit("第一次草稿", "修复结果"),
      call("run_hyperframes", { command: "check", times: "1" }),
      call("run_hyperframes", { command: "snapshot", times: "1" }),
      done(),
    ];
    const p = providerFor(sequence, requests);
    await p.connect(fixtureKey);
    let n = 0;
    expect(
      await p.run({
        ...f,
        native: {
          runner: async ({ command, output }) => {
            if (++n <= 2) return { code: 1, report: { error: { message: "fixture failure" } } };
            if (command === "snapshot") {
              const name = "fixture.png";
              writeFileSync(
                join(output, name),
                Buffer.from(
                  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM3sAAAAASUVORK5CYII=",
                  "base64",
                ),
              );
              return { code: 0, report: { frames: [{ path: name, time: 1 }] } };
            }
            return { code: 0, report: { ok: true } };
          },
          signal: f.signal,
          outputDir: join(f.projectDir, "renders"),
          projectId: "fixture",
        },
      }),
    ).toContain("已完成");
    expect(n).toBe(4);
    expect(requests[5]).toContain("最终验证未通过");
    expect(readFileSync(join(f.projectDir, "index.html"), "utf8")).toContain("修复结果");
  });
});

describe("SenseNova encrypted credential lifecycle", () => {
  function fixtureVault() {
    let stored: string | undefined;
    return {
      load: vi.fn(() => stored),
      save: vi.fn((value: string) => {
        stored = value;
        return true;
      }),
      clear: vi.fn(() => {
        stored = undefined;
        return true;
      }),
    };
  }
  it("restores and revalidates once after normal close; explicit disconnect clears", async () => {
    const vault = fixtureVault();
    const fake = vi.fn(async () => directory()) as typeof fetch;
    const first = createSenseNovaProvider(fake, vault);
    await first.connect(fixtureKey);
    expect(vault.save).toHaveBeenCalledOnce();
    first.close();
    expect(vault.clear).not.toHaveBeenCalled();
    const next = createSenseNovaProvider(fake, vault);
    await Promise.all([next.restore(), next.restore(), next.restore()]);
    expect(fake).toHaveBeenCalledTimes(2);
    expect(vault.save).toHaveBeenCalledOnce();
    expect(next.status().state).toBe("ready");
    expect(JSON.stringify(next.catalog())).not.toContain(fixtureKey);
    expect(next.disconnect().state).toBe("signed-out");
    expect(vault.load()).toBeUndefined();
    expect((await next.restore()).state).toBe("signed-out");
  });
  it("keeps the saved key on transient restore failure and allows refresh", async () => {
    const vault = fixtureVault();
    vault.save(fixtureKey);
    const fake = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockResolvedValueOnce(directory());
    const provider = createSenseNovaProvider(fake as typeof fetch, vault);
    expect((await provider.restore()).state).toBe("unavailable");
    expect(vault.load()).toBe(fixtureKey);
    expect((await provider.refresh()).state).toBe("ready");
  });
  it("does not persist a late successful validation after disconnect", async () => {
    const vault = fixtureVault();
    let finish!: (r: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const provider = createSenseNovaProvider(() => pending, vault);
    const connecting = provider.connect(fixtureKey);
    provider.disconnect();
    finish(directory());
    expect((await connecting).state).toBe("signed-out");
    expect(vault.save).not.toHaveBeenCalled();
  });
  it("uses only process memory when encryption fails", async () => {
    const vault = fixtureVault();
    vault.save.mockReturnValue(false);
    const provider = createSenseNovaProvider(async () => directory(), vault);
    expect((await provider.connect(fixtureKey)).message).toContain("仅在本次进程");
    expect((await provider.refresh()).message).toContain("仅在本次进程");
    expect(vault.clear).toHaveBeenCalledOnce();
  });
});

describe("SenseNova long-running task policy", () => {
  it("runs over 100 model requests and tools, then saves actual source", async () => {
    const f = task();
    const sequence = [
      call("read_project", { path: "index.html" }),
      ...Array.from({ length: 105 }, (_, i) =>
        edit(i ? "value" + (i - 1) + "!" : "旧标题", "value" + i + "!"),
      ),
      done(),
    ];
    const requests: string[] = [];
    const p = providerFor(sequence, requests);
    await p.connect(fixtureKey);
    await expect(p.run(f)).resolves.toBe("已完成");
    expect(requests).toHaveLength(107);
    expect(readFileSync(join(f.projectDir, "index.html"), "utf8")).toContain("value104!");
  });
  it("rolls older complete exchanges out of a large context while preserving task, skill and matched calls", async () => {
    const f = task(),
      responses: Response[] = [],
      requests: string[] = [];
    for (let i = 0; i < 18; i++) {
      const path = "scene" + i + ".html";
      writeFileSync(join(f.projectDir, path), "<div>" + String(i).padEnd(180_000, "a") + "</div>");
      responses.push(call("read_project", { path }));
    }
    responses.push(call("read_project", { path: "index.html" }), edit(), done());
    const p = providerFor(responses, requests);
    await p.connect(fixtureKey);
    await expect(p.run(f)).resolves.toBe("已完成");
    expect(requests).toHaveLength(21);
    expect(requests.some((r) => r.includes("批工具对话已移出模型上下文"))).toBe(true);
    for (const raw of requests) {
      expect(Buffer.byteLength(raw)).toBeLessThan(2_000_000);
      const body = JSON.parse(raw);
      expect(body.input.some((i: any) => i.role === "user" && i.content === f.prompt)).toBe(true);
      expect(
        body.input.some(
          (i: any) => i.role === "system" && i.content.includes("data-composition-id"),
        ),
      ).toBe(true);
      const callIds = body.input
        .filter((i: any) => i.type === "function_call")
        .map((i: any) => i.call_id);
      const outputIds = body.input
        .filter((i: any) => i.type === "function_call_output")
        .map((i: any) => i.call_id);
      expect(callIds).toEqual(outputIds);
    }
    expect(readFileSync(join(f.projectDir, "index.html"), "utf8")).toContain("新标题");
  });
  it("keeps 429 protection even after many successful requests", async () => {
    const f = task(),
      responses: Response[] = [];
    for (let i = 0; i < 36; i++) {
      const path = "s" + i + ".html";
      writeFileSync(join(f.projectDir, path), "<div>scene</div>");
      responses.push(call("read_project", { path }));
    }
    responses.push(new Response("", { status: 429, headers: { "retry-after": "60" } }), done());
    const requests: string[] = [];
    const p = providerFor(responses, requests);
    await p.connect(fixtureKey);
    await expect(p.run(f)).rejects.toThrow("HTTP 429");
    expect(requests).toHaveLength(37);
  });
});
