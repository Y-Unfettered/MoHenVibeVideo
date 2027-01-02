// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { createProjectTools, readHyperFramesSkill } from "./mohenProjectTools.js";
import {
  createNativeProjectRunner,
  nativeCommandArgs,
  nativeVisualQaResult,
  type NativeProjectRunner,
} from "./mohenNativeProjectCommands.js";
import { createMohenCodexAgent } from "./mohenCodexAgent.js";
import type { ProjectHistory } from "../history/projectHistory.js";
import { randomUUID } from "node:crypto";
import { createSenseNovaProvider, SENSENOVA_MODEL } from "./mohenSenseNova.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const html = `<!doctype html><html><head><meta charset="utf-8"><script src="vendor/gsap.min.js"></script><style>*{box-sizing:border-box}html,body{margin:0;background:#fcf3e1}#stage{position:relative;width:640px;height:360px;overflow:hidden;background:#fcf3e1;color:#282924;font-family:Arial,sans-serif}.clip{position:absolute}</style></head><body><div id="stage" data-composition-id="main" data-start="0" data-duration="4" data-width="640" data-height="360"><div id="title" class="clip" data-start="0" data-duration="4" data-track-index="0" style="left:38px;top:42px;font-weight:700;font-size:38px">旧标题</div><div id="count" class="clip" data-start="0" data-duration="4" data-track-index="1" style="left:38px;top:155px;font-size:70px;color:#CC7848">$0</div></div><script>window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});tl.from('#title',{opacity:0,y:20,duration:.5},0);tl.from('#count',{scale:.8,opacity:0,duration:.8},.5);window.__timelines.main=tl;</script></body></html>`;
const rootRepo = resolve(import.meta.dirname, "../../../..");
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "mohen-project-tools-test-"));
  roots.push(root);
  const dir = join(root, "project"),
    outputDir = join(root, "renders"),
    skillPath = join(root, "SKILL.md");
  mkdirSync(dir);
  mkdirSync(join(dir, "vendor"));
  copyFileSync(
    createRequire(join(rootRepo, "packages/studio/package.json")).resolve("gsap/dist/gsap.min.js"),
    join(dir, "vendor/gsap.min.js"),
  );
  writeFileSync(join(dir, "index.html"), html);
  writeFileSync(skillPath, "HyperFrames project guide");
  return { root, dir, outputDir, skillPath };
}
const runner: NativeProjectRunner = async ({ command, dir, output }) => {
  expect(readFileSync(join(dir, "index.html"), "utf8")).toContain("AI video cost");
  expect(existsSync(join(dir, "vendor/gsap.min.js"))).toBe(true);
  if (command === "render")
    writeFileSync(output, Buffer.from([0, 0, 0, 12, 102, 116, 121, 112, 105, 115, 111, 109]));
  return { code: 0, report: { ok: true, findings: [] } };
};
function tools(f: ReturnType<typeof fixture>, r = runner) {
  const signal = new AbortController().signal;
  return createProjectTools(f.dir, f.skillPath, () => signal.throwIfAborted(), {
    runner: r,
    signal,
    outputDir: f.outputDir,
    projectId: "Demo",
  });
}
describe("Native SenseNova project workflow", () => {
  it("stages actual animation source and nested new composition, calls fixed native runner then publishes", async () => {
    const f = fixture(),
      t = tools(f);
    try {
      expect(t.call("list_project", {})).toEqual(["index.html"]);
      t.call("read_project", { path: "index.html" });
      t.call("edit_source", { path: "index.html", before: "旧标题", after: "AI video cost" });
      t.call("write_source", { path: "compositions/scene.html", content: "<div>Scene</div>" });
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).toContain("旧标题");
      expect(existsSync(join(f.dir, "compositions"))).toBe(false);
      const res = await t.call("run_hyperframes", { command: "render", times: "" });
      expect(res).toMatchObject({
        exitCode: 0,
        actualNativeExecution: true,
        pendingPublication: true,
      });
      expect(existsSync(f.outputDir)).toBe(false);
      const files = t.commit();
      expect(files).toHaveLength(1);
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).toContain("AI video cost");
      expect(readFileSync(join(f.dir, "compositions/scene.html"), "utf8")).toBe("<div>Scene</div>");
      expect(readdirSync(f.outputDir)).toEqual(files);
    } finally {
      t.close();
    }
  });
  it("keeps planning documents out of native render inputs without invalidating rendered artifacts", async () => {
    const f = fixture();
    writeFileSync(join(f.dir, "large-notes.md"), "a".repeat(300000));
    const t = tools(f, async (req) => {
      expect(existsSync(join(req.dir, "large-notes.md"))).toBe(false);
      expect(existsSync(join(req.dir, "docs/plan.md"))).toBe(false);
      return runner(req);
    });
    try {
      t.call("read_project", { path: "index.html" });
      t.call("edit_source", { path: "index.html", before: "旧标题", after: "AI video cost" });
      await t.call("run_hyperframes", { command: "render", times: "" });
      t.call("write_source", { path: "docs/plan.md", content: "# 分镜计划" });
      const artifacts = t.commit();
      expect(artifacts).toHaveLength(1);
      expect(readFileSync(join(f.dir, "docs/plan.md"), "utf8")).toBe("# 分镜计划");
    } finally {
      t.close();
    }
  });
  it("commits only the immutable host-verified checkpoint and its artifacts, not later edits", async () => {
    const f = fixture(),
      t = tools(f, runner);
    try {
      t.call("read_project", { path: "index.html" });
      t.call("edit_source", { path: "index.html", before: "旧标题", after: "AI video cost" });
      await t.call("run_hyperframes", { command: "lint", times: "" });
      await t.call("run_hyperframes", { command: "check", times: "" });
      await t.call("run_hyperframes", { command: "render", times: "" });
      expect(t.rememberVerifiedRevision()).toBe(true);
      t.call("edit_source", {
        path: "index.html",
        before: "AI video cost",
        after: "BAD LATER DRAFT",
      });
      t.call("write_source", { path: "docs/later.md", content: "not part of verified stage" });
      const files = t.commitVerifiedRevision();
      expect(files).toHaveLength(1);
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).toContain("AI video cost");
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).not.toContain("BAD LATER DRAFT");
      expect(existsSync(join(f.dir, "docs/later.md"))).toBe(false);
      expect(readdirSync(f.outputDir)).toEqual(files);
    } finally {
      t.close();
    }
  });
  it("cannot overwrite divergent user changes when saving a recovery checkpoint", async () => {
    const f = fixture(),
      t = tools(f, runner);
    try {
      t.call("read_project", { path: "index.html" });
      t.call("edit_source", { path: "index.html", before: "旧标题", after: "AI video cost" });
      await t.call("run_hyperframes", { command: "lint", times: "" });
      await t.call("run_hyperframes", { command: "check", times: "" });
      expect(t.rememberVerifiedRevision()).toBe(true);
      writeFileSync(join(f.dir, "index.html"), html.replace("旧标题", "用户刚改的标题"));
      expect(() => t.commitVerifiedRevision()).toThrow();
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).toContain("用户刚改的标题");
    } finally {
      t.close();
    }
  });
  it("can read a long project source by explicit ranges without widening the file boundary", () => {
    const f = fixture(),
      t = tools(f);
    try {
      const content = "a".repeat(24000) + "b".repeat(12000);
      writeFileSync(join(f.dir, "long.css"), content);
      expect(
        t.call("read_project_range", { path: "long.css", offset: "0", length: "24000" }),
      ).toMatchObject({
        content: content.slice(0, 24000),
        offset: 0,
        total: 36000,
        nextOffset: 24000,
      });
      expect(
        t.call("read_project_range", { path: "long.css", offset: "24000", length: "24000" }),
      ).toMatchObject({ content: content.slice(24000), nextOffset: null });
      expect(() =>
        t.call("read_project_range", { path: "../index.html", offset: "0", length: "10" }),
      ).toThrow();
      expect(() =>
        t.call("read_project_range", { path: "long.css", offset: "0", length: "24001" }),
      ).toThrow();
    } finally {
      t.close();
    }
  });
  it("rejects empty snapshots and skipped browser checks instead of claiming successful visuals", async () => {
    const t = tools(fixture(), async ({ command }) => ({
      code: 0,
      report: command === "check" ? { browserSkipped: true } : { frames: [] },
    }));
    try {
      await expect(t.call("run_hyperframes", { command: "snapshot", times: "1" })).rejects.toThrow(
        "未生成有效截图",
      );
      await expect(t.call("run_hyperframes", { command: "check", times: "" })).rejects.toThrow(
        "跳过了浏览器检查",
      );
    } finally {
      t.close();
    }
  });
  it.each([
    "../index.html",
    "C:/private.js",
    ".git/config",
    "vendor/gsap.min.js",
    "package.json",
    "scripts/vite.config.js",
    "scripts/CON.js",
  ])("rejects unauthorized new path %s", (path) => {
    const t = tools(fixture());
    try {
      expect(() => t.call("write_source", { path, content: "abc" })).toThrow();
    } finally {
      t.close();
    }
  });
  it("does not let native output or source survive an external edit", async () => {
    const f = fixture(),
      t = tools(f);
    try {
      t.call("read_project", { path: "index.html" });
      t.call("edit_source", { path: "index.html", before: "旧标题", after: "AI video cost" });
      await t.call("run_hyperframes", { command: "render", times: "" });
      writeFileSync(join(f.dir, "index.html"), "external edit");
      expect(() => t.commit()).toThrow();
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).toBe("external edit");
      expect(existsSync(f.outputDir)).toBe(false);
    } finally {
      t.close();
    }
  });
  it("rejects arbitrary commands and times with injected arguments", async () => {
    const t = tools(fixture());
    try {
      await expect(
        t.call("run_hyperframes", { command: "powershell", times: "" }),
      ).rejects.toThrow();
      await expect(
        t.call("run_hyperframes", { command: "check", times: "1; echo foo" }),
      ).rejects.toThrow();
    } finally {
      t.close();
    }
  });
  it("passes only an explicit ascending two-time range to native rendering", async () => {
    const f = fixture();
    const t = tools(f, async (req) => {
      expect(req.times).toEqual([1, 2.5]);
      expect(nativeCommandArgs(req)).toContain("--start");
      expect(nativeCommandArgs(req)).toContain("--end");
      return runner(req);
    });
    try {
      t.call("read_project", { path: "index.html" });
      t.call("edit_source", { path: "index.html", before: "旧标题", after: "AI video cost" });
      for (const times of ["1", "2,1", "1,1", "1,2,3", "1;echo,2"]) {
        await expect(t.call("run_hyperframes", { command: "render", times })).rejects.toThrow();
      }
      const res = await t.call("run_hyperframes", { command: "render", times: "1,2.5" });
      expect(res).toMatchObject({ exitCode: 0, renderRange: { start: 1, end: 2.5 } });
      expect(t.commit()).toHaveLength(1);
    } finally {
      t.close();
    }
  });
  it("checks only the selected absolute-time interval without pretending it is full-project runtime validation", async () => {
    const f = fixture();
    const t = tools(f, async (req) => {
      expect(req.command).toBe("check_range");
      expect(nativeCommandArgs(req)).toEqual([
        "check",
        req.dir,
        "--json",
        "--snapshots",
        "--visual-qa",
        "--no-browser-gpu",
        "--range",
        "1,2.5",
      ]);
      return { code: 0, report: { scope: { range: [1, 2.5] }, findings: [] } };
    });
    try {
      for (const times of ["", "1", "2,1", "1,1", "1,2,3", "1;echo,2"]) {
        await expect(
          t.call("run_hyperframes", { command: "check_range", times }),
        ).rejects.toThrow();
      }
      const result = await t.call("run_hyperframes", { command: "check_range", times: "1,2.5" });
      expect(result).toMatchObject({
        command: "check_range",
        exitCode: 0,
        checkRange: { start: 1, end: 2.5 },
        fullProjectRuntimeCheck: false,
      });
    } finally {
      t.close();
    }
  });
  it("allows static SVG artwork and fragment gradients but rejects decoded external and active SVG content", () => {
    const f = fixture(),
      t = tools(f);
    try {
      const good =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g"><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/></svg>';
      t.call("write_source", { path: "assets/card.svg", content: good });
      for (const bad of [
        "<svg><script>alert(1)</script></svg>",
        '<svg><rect onload="alert(1)"/></svg>',
        '<svg><image href="//example.invalid/a.png"/></svg>',
        '<svg><rect style="fill:u&#114;l(&#47;&#47;example.invalid/a.svg)"/></svg>',
        '<svg xml:base="&#47;outside"><use href="#g"/></svg>',
        "<svg><foreignObject><div>html</div></foreignObject></svg>",
        '<svg><animate attributeName="opacity"/></svg>',
      ])
        expect(() =>
          t.call("write_source", { path: "assets/rejected.svg", content: bad }),
        ).toThrow();
      t.commit();
      expect(readFileSync(join(f.dir, "assets/card.svg"), "utf8")).toBe(good);
      expect(existsSync(join(f.dir, "assets/rejected.svg"))).toBe(false);
    } finally {
      t.close();
    }
  });
  it("cannot accept missing, zero-coverage, malformed or wrong-scope visual QA, even on exit 0", () => {
    const request = { command: "check_range" as const, times: [1, 2.5] };
    const visual = { start: 1, end: 2.5, frames: 3, findings: [] };
    for (const report of [
      {},
      { visualQa: { ...visual, frames: 0 } },
      { visualQa: { ...visual, start: 0 } },
      { visualQa: { ...visual, findings: [null] } },
    ]) {
      expect(nativeVisualQaResult(request, { code: 0, report })).toMatchObject({
        code: 1,
        report: { ok: false, error: { code: "visual_qa_incomplete" } },
      });
    }
    expect(
      nativeVisualQaResult(request, {
        code: 0,
        report: {
          visualQa: {
            ...visual,
            findings: [{ rule: "solid-frame", severity: "error", message: "black", time: 2 }],
          },
        },
      }),
    ).toMatchObject({ code: 1 });
    expect(
      nativeVisualQaResult(request, {
        code: 0,
        report: {
          visualQa: {
            ...visual,
            findings: [{ rule: "text-contrast", severity: "warning", message: "review", time: 2 }],
          },
        },
      }),
    ).toMatchObject({ code: 0 });
    const original = { code: 1, report: { error: "native error" } };
    expect(nativeVisualQaResult(request, original)).toEqual(original);
    expect(
      nativeVisualQaResult({ command: "snapshot", times: [] }, { code: 0, report: {} }),
    ).toMatchObject({ code: 0 });
  });
  it("returns structured visual QA findings with safe published PNG evidence, never arbitrary paths", async () => {
    const f = fixture();
    const p = ".hyperframes/artifacts/snapshots/frame-0-at-1s.png";
    const t = tools(f, async (req) => {
      mkdirSync(join(req.dir, ".hyperframes/artifacts/snapshots"), { recursive: true });
      writeFileSync(join(req.dir, p), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]));
      return {
        code: 1,
        report: {
          visualQa: {
            start: 1,
            end: 2,
            frames: 2,
            findings: [
              {
                rule: "solid-frame",
                severity: "error",
                message: "bad frame",
                time: 1,
                elementId: "title",
                evidencePath: p,
              },
              {
                rule: "text-overlap",
                severity: "warning",
                message: "overlap",
                time: 1.5,
                evidencePath: "../outside.png",
              },
            ],
          },
        },
      };
    });
    try {
      const result = (await t.call("run_hyperframes", {
        command: "check_range",
        times: "1,2",
      })) as {
        exitCode: number;
        images: string[];
        report: { visualQa: { findings: { evidencePath?: string }[] } };
      };
      expect(result.exitCode).toBe(1);
      expect(result.images).toHaveLength(1);
      expect(result.report.visualQa).toMatchObject({
        start: 1,
        end: 2,
        frames: 2,
        errors: 1,
        warnings: 1,
        findings: [
          {
            rule: "solid-frame",
            elementId: "title",
            severity: "error",
            time: 1,
            evidencePath: result.images[0],
          },
          { rule: "text-overlap", severity: "warning", time: 1.5 },
        ],
      });
      expect(result.report.visualQa.findings[1]?.evidencePath).toBeUndefined();
      expect(JSON.stringify(result)).not.toContain("../outside.png");
    } finally {
      t.close();
    }
  });
  it("native command arguments are fixed, no shell expansion", () => {
    const args = nativeCommandArgs({
      command: "render",
      dir: "project with spaces",
      output: "agent.mp4",
      times: [],
      signal: new AbortController().signal,
    });
    expect(args).toContain("--refuse-outside-files");
    expect(args).toContain("project with spaces");
    expect(args).toContain("agent.mp4");
    expect(args).not.toContain("exec_command");
    const check = nativeCommandArgs({
      command: "check",
      dir: "project",
      output: "",
      times: [],
      signal: new AbortController().signal,
    });
    expect(check).not.toContain("--budget");
  });
  it("does not publish stale artifacts generated before a later source edit", async () => {
    const f = fixture(),
      t = tools(f);
    try {
      t.call("read_project", { path: "index.html" });
      t.call("edit_source", { path: "index.html", before: "旧标题", after: "AI video cost" });
      await t.call("run_hyperframes", { command: "render", times: "" });
      t.call("edit_source", { path: "index.html", before: "AI video cost", after: "Latest title" });
      expect(t.commit()).toEqual([]);
      expect(existsSync(f.outputDir)).toBe(false);
    } finally {
      t.close();
    }
  });
  it("direct provider works in Windows registered-core mode with no Codex CLI and precise project approval", async () => {
    const f = fixture();
    let turn = 0;
    const fake = async (url: RequestInfo | URL) => {
      if (String(url).endsWith("/models"))
        return Response.json({ data: [{ id: SENSENOVA_MODEL }] });
      turn++;
      if (turn === 1)
        return Response.json({
          output: [
            {
              type: "function_call",
              call_id: "read",
              name: "read_project",
              arguments: JSON.stringify({ path: "index.html" }),
            },
          ],
        });
      if (turn === 2)
        return Response.json({
          output: [
            {
              type: "function_call",
              call_id: "edit",
              name: "edit_source",
              arguments: JSON.stringify({
                path: "index.html",
                before: "旧标题",
                after: "AI video cost",
              }),
            },
          ],
        });
      return Response.json({ output_text: "done" });
    };
    const agent = createMohenCodexAgent({
      projectsDir: f.root,
      stateDir: join(f.root, "state"),
      skillPath: f.skillPath,
      enabled: true,
      registeredCoreHosted: true,
      locate: () => null,
      locateWorkBuddy: () => null,
      nativeRepoRoot: rootRepo,
      nativeOutputDir: f.outputDir,
      senseNovaFetch: fake as typeof fetch,
    });
    const project = { id: "project", dir: f.dir };
    try {
      const id = randomUUID();
      await agent.connectSenseNova("sk-fixture-only-fake-key");
      const history = {
        beginWindow: async () => ({ close: async () => null }),
      } as unknown as ProjectHistory;
      await agent.start(
        project,
        {
          provider: "sensenova",
          model: SENSENOVA_MODEL,
          cloudConsent: true,
          chatId: "main",
          id,
          instruction: "修改标题",
          context: {},
        },
        history,
      );
      await expect.poll(() => agent.listApprovals(project, "main", id).length).toBe(1);
      const approval = agent.listApprovals(project, "main", id)[0]!;
      expect(approval.provider).toBe("sensenova");
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).toContain("旧标题");
      expect(() =>
        agent.decideApproval(project, "other", id, approval.id, { decision: "allow_once" }),
      ).toThrow();
      expect(
        agent.decideApproval(project, "main", id, approval.id, { decision: "allow_once" }).outcome,
      ).toMatchObject({ allowed: true });
      await expect.poll(() => agent.list(project, "main").at(-1)?.state).toBe("completed");
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).toContain("AI video cost");
      expect(agent.listApprovals(project, "main", id)).toEqual([]);
    } finally {
      agent.close();
    }
  });
  const chrome = process.env.MOHEN_QA_CHROME;
  it.skipIf(!chrome)(
    "controlled Responses drives real native lint, check, snapshot, render and final original project write",
    async () => {
      const f = fixture();
      const signal = new AbortController().signal;
      const calls = [
        ["list_project", {}],
        ["read_project", { path: "index.html" }],
        ["edit_source", { path: "index.html", before: "旧标题", after: "AI video cost" }],
        ["run_hyperframes", { command: "lint", times: "" }],
        ["run_hyperframes", { command: "check", times: "1,2,3" }],
        ["run_hyperframes", { command: "snapshot", times: "1,2,3" }],
        ["run_hyperframes", { command: "render", times: "" }],
      ] as const;
      let i = 0;
      const results: any[] = [];
      const provider = createSenseNovaProvider(async (url, opts) => {
        if (String(url).endsWith("/models"))
          return Response.json({ data: [{ id: SENSENOVA_MODEL, businesses: ["tokenplan"] }] });
        const body = JSON.parse(String(opts?.body));
        expect(body.tools.some((tool: { name: string }) => tool.name === "run_hyperframes")).toBe(
          true,
        );
        const reply = body.input.at(-1);
        if (reply?.type === "function_call_output") results.push(JSON.parse(reply.output));
        if (i === calls.length)
          return Response.json({ status: "completed", output_text: "fixture completed" });
        const [name, args] = calls[i]!;
        return Response.json({
          status: "completed",
          output: [
            { type: "function_call", call_id: `qa-${i++}`, name, arguments: JSON.stringify(args) },
          ],
        });
      });
      await provider.connect("sk-fixture-only-fake-key");
      const answer = await provider.run({
        model: SENSENOVA_MODEL,
        prompt: "制作测试片并检查导出",
        projectDir: f.dir,
        skillPath: f.skillPath,
        signal,
        verify() {},
        activity() {},
        native: {
          runner: createNativeProjectRunner(rootRepo, () => chrome!),
          signal,
          outputDir: f.outputDir,
          projectId: "Demo",
        },
      });
      const commandResults = results.filter((r) => r?.actualNativeExecution);
      expect(commandResults.map((r) => [r.command, r.exitCode])).toEqual([
        ["lint", 0],
        ["check", 0],
        ["snapshot", 0],
        ["render", 0],
      ]);
      expect(commandResults[1]?.report.browserSkipped).toBe(false);
      expect(commandResults[2]?.images.length).toBeGreaterThanOrEqual(3);
      expect(commandResults[3]?.video).toBeTruthy();
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).toContain("AI video cost");
      expect(answer).toContain(".mp4");
      expect(readdirSync(f.outputDir).some((n) => n.endsWith(".mp4"))).toBe(true);
    },
    180000,
  );
  it.skipIf(!chrome)(
    "controlled shape animation repairs a failed check request before real check, snapshots and MP4",
    async () => {
      const f = fixture();
      const signal = new AbortController().signal;
      const shape = `<!DOCTYPE html><html><head><meta charset="utf-8"><script src="vendor/gsap.min.js"></script><style>html,body{margin:0;background:#17181a}#stage{position:relative;width:640px;height:360px;overflow:hidden;background:#17181a}#motion{position:absolute;inset:0;overflow:hidden}#square{position:absolute;width:64px;height:64px;left:0;top:148px;background:#fff}</style></head><body><div id="stage" data-composition-id="main" data-start="0" data-duration="4" data-width="640" data-height="360"><div id="motion" class="clip" data-start="0" data-duration="4" data-track-index="0"><div id="square"></div></div></div><script>window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});tl.to("#square",{x:288,rotation:360,duration:2,ease:"none"},0).to("#square",{borderRadius:"50%",duration:.4},1.8).to("#square",{x:650,rotation:720,duration:2,ease:"none"},2);window.__timelines.main=tl;</script></body></html>`;
      const calls: Array<[string, Record<string, string>] | null> = [
        ["read_project", { path: "index.html" }],
        ["write_source", { path: "index.html", content: shape }],
        ["run_hyperframes", { command: "lint", times: "" }],
        ["run_hyperframes", { command: "check", times: "bad-time" }],
        null,
        ["run_hyperframes", { command: "check", times: "0.5,2,3" }],
        ["run_hyperframes", { command: "snapshot", times: "0.5,2,3" }],
        ["run_hyperframes", { command: "render", times: "" }],
      ];
      const results: any[] = [];
      let i = 0,
        recoverySeen = false;
      const provider = createSenseNovaProvider(async (url, opts) => {
        if (String(url).endsWith("/models"))
          return Response.json({ data: [{ id: SENSENOVA_MODEL }] });
        const body = JSON.parse(String(opts?.body));
        const reply = body.input.at(-1);
        if (reply?.type === "function_call_output") results.push(JSON.parse(reply.output));
        if (JSON.stringify(reply).includes("最终验证未通过")) recoverySeen = true;
        const call = calls[i++];
        if (!call) return Response.json({ output_text: "fixture final" });
        const [name, args] = call;
        return Response.json({
          status: "completed",
          output: [
            { type: "function_call", call_id: "shape-" + i, name, arguments: JSON.stringify(args) },
          ],
        });
      });
      await provider.connect("sk-fixture-only-fake-key");
      await provider.run({
        model: SENSENOVA_MODEL,
        prompt: "白色方块向右滚动，中央变圆后滚出画面",
        projectDir: f.dir,
        skillPath: f.skillPath,
        signal,
        verify() {},
        activity() {},
        native: {
          runner: createNativeProjectRunner(rootRepo, () => chrome!),
          signal,
          outputDir: f.outputDir,
          projectId: "shape",
        },
      });
      expect(recoverySeen).toBe(true);
      expect(results.some((r) => r.command === "check" && r.exitCode === -1)).toBe(true);
      expect(
        results.filter((r) => r.actualNativeExecution).map((r) => [r.command, r.exitCode]),
      ).toEqual([
        ["lint", 0],
        ["check", 0],
        ["snapshot", 0],
        ["render", 0],
      ]);
      expect(results.find((r) => r.command === "snapshot")?.images.length).toBeGreaterThanOrEqual(
        3,
      );
      expect(readFileSync(join(f.dir, "index.html"), "utf8")).toContain("borderRadius");
      expect(readdirSync(f.outputDir).some((n) => n.endsWith(".mp4"))).toBe(true);
    },
    180000,
  );
});

it("loads the complete official skill and nested video-type references without opening other paths", () => {
  const f = fixture();
  const official = join(rootRepo, "skills", "hyperframes", "SKILL.md");
  const t = createProjectTools(f.dir, official, () => {}, {
    runner,
    signal: new AbortController().signal,
    outputDir: f.outputDir,
    projectId: "Demo",
  });
  try {
    expect(readHyperFramesSkill(official)).toBe(readFileSync(official, "utf8"));
    expect(t.call("read_hyperframes", {})).toBe(readFileSync(official, "utf8"));
    expect(t.call("read_skill_reference", { path: "references/types/explainer.md" })).toBe(
      readFileSync(join(rootRepo, "skills/hyperframes/references/types/explainer.md"), "utf8"),
    );
    expect(() =>
      t.call("read_skill_reference", { path: "references/../../package.json" }),
    ).toThrow();
  } finally {
    t.close();
  }
});
it("supports many shot files for all native providers, not just WorkBuddy", () => {
  const f = fixture(),
    t = tools(f);
  try {
    for (let i = 0; i < 26; i++)
      t.call("write_source", {
        path: "compositions/shot-" + i + ".html",
        content: "<div>shot " + i + "</div>",
      });
    t.commit();
    expect(readFileSync(join(f.dir, "compositions/shot-25.html"), "utf8")).toBe(
      "<div>shot 25</div>",
    );
  } finally {
    t.close();
  }
});
