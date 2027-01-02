import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";
import type { NativeProjectRunner } from "./mohenNativeProjectCommands.js";

// Start the actual Node runtime for the native CLI integration, not the
// Vitest module loader (which cannot resolve the runtime's file: URL import).
// No mock of HyperFrames, browser, or render is used here.
function createTestNativeRunner(repo: string): NativeProjectRunner {
  const moduleUrl = pathToFileURL(
    join(repo, "packages/studio-server/src/helpers/mohenNativeProjectCommands.ts"),
  ).href;
  const script = `import {createNativeProjectRunner} from ${JSON.stringify(moduleUrl)}; const request=JSON.parse(process.argv[1]);const run=createNativeProjectRunner(process.cwd(),()=>process.env.MOHEN_QA_CHROME);const result=await run({...request,signal:new AbortController().signal});console.log(JSON.stringify(result));`;
  return async ({ signal, ...request }) =>
    new Promise((resolveResult, reject) => {
      execFile(
        process.execPath,
        ["--import", "tsx", "--input-type=module", "-e", script, JSON.stringify(request)],
        { cwd: repo, signal, encoding: "utf8", maxBuffer: 16_000_000 },
        (error, stdout) => {
          if (error) {
            reject(error);
            return;
          }
          try {
            resolveResult(JSON.parse(stdout));
          } catch (error) {
            reject(error);
          }
        },
      );
    });
}
import { createWorkBuddyDelegate } from "./mohenWorkBuddyDelegate.js";
import {
  confirmWorkBuddyOption,
  parseWorkBuddyInstruction,
  startWorkBuddyStructuredRun,
} from "./mohenWorkBuddyStructured.js";
import { WorkBuddyFailure, supportsWorkBuddyStructuredMode } from "./mohenWorkBuddyRuntime.js";

const cleanups: Array<() => void> = [];
afterEach(() =>
  cleanups
    .splice(0)
    .reverse()
    .forEach((f) => f()),
);
function fixture(
  rogue = false,
  sequence?: unknown[],
  codes: number[] = [],
  realRunner?: NativeProjectRunner,
  imagePrompt = false,
) {
  const root = mkdtempSync(join(tmpdir(), "mohen-workbuddy-structured-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const projectDir = join(root, "project"),
    configDir = join(root, "profile"),
    skillPath = join(root, "SKILL.md"),
    file = join(projectDir, "index.html"),
    cli = join(root, "fake.cjs");
  mkdirSync(projectDir);
  writeFileSync(file, "<h1>before</h1>");
  writeFileSync(skillPath, "test skill");
  if (realRunner) {
    const repo = resolve(import.meta.dirname, "../../../..");
    mkdirSync(join(projectDir, "vendor"));
    copyFileSync(
      createRequire(join(repo, "packages/studio/package.json")).resolve("gsap/dist/gsap.min.js"),
      join(projectDir, "vendor/gsap.min.js"),
    );
    writeFileSync(
      skillPath,
      "test skill\n" + readFileSync(join(repo, "skills/hyperframes/SKILL.md"), "utf8"),
    );
  }
  writeFileSync(
    cli,
    `
const rl=require("node:readline").createInterface({input:process.stdin});
const send=x=>console.log(JSON.stringify(x));const fs=require("node:fs"),statePath=${JSON.stringify(cli + ".state")};
const state=fs.existsSync(statePath)?JSON.parse(fs.readFileSync(statePath,"utf8")):{n:0,sessions:0};let {n,sessions}=state;let sid="";
const persist=()=>fs.writeFileSync(statePath,JSON.stringify({n,sessions}));
const reply=(m,result)=>send({jsonrpc:"2.0",id:m.id,result});
rl.on("line",line=>{const m=JSON.parse(line);
if(m.method==="initialize")reply(m,{protocolVersion:1,agentCapabilities:{auth:{status:{}},promptCapabilities:{image:${imagePrompt}}}});
if(m.method==="auth/status")reply(m,{state:"authenticated"});
if(m.method==="session/new"){if(m.params.cwd.includes("project"))process.exit(8);sid="structured-session-"+(++sessions);persist();reply(m,{sessionId:sid,configOptions:[]});}
if(m.method==="session/set_config_option"){
if(m.params.configId!=="model"||m.params.value!=="hy4.1-flash")process.exit(10);
reply(m,{configOptions:[{id:"model",currentValue:"hy4.1-flash",options:[{value:"hy4.1-flash"}]}]});
}
if(m.method==="session/prompt"){
n++;persist();
if(m.params.sessionId!==sid)process.exit(13);
if(n===1&&!m.params.prompt[0].text.includes("test skill"))process.exit(14);
const images=m.params.prompt.filter(c=>c.type==="image");
if(!${imagePrompt}&&images.length)process.exit(15);
if(${imagePrompt}&&n===4&&(images.length<3||images.some(c=>c.mimeType!=="image/png"||!Buffer.from(c.data,"base64").subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))))process.exit(16);
if(${rogue}){send({jsonrpc:"2.0",method:"session/update",params:{sessionId:sid,update:{sessionUpdate:"tool_call",status:"in_progress",title:"Bash"}}});return;}
const scripted=${JSON.stringify(sequence ?? null)};
const response=scripted?(scripted[n-1]??{final:"已完成"}):n===1?{actions:[{tool:"read_project",args:{path:"index.html"}}]}:n===2?{actions:[{tool:"edit_source",args:{path:"index.html",before:"before",after:"after"}}]}:{final:"已完成"};
if(!scripted&&n===2&&!m.params.prompt[0].text.includes("before"))process.exit(9);


if(response&&response.fixtureRequireSessions&&sessions!==response.fixtureRequireSessions)process.exit(19);
if(response&&response.fixtureRequirePrompt&&!response.fixtureRequirePrompt.every(x=>m.params.prompt[0].text.includes(x)))process.exit(18);
if(response&&response.fixtureStopReason){reply(m,{stopReason:response.fixtureStopReason});return;}
if(response?.fixtureOverflow==="line") {console.log("x".repeat(2000001));return;}
if(response?.fixtureOverflow==="process") {const pad="x".repeat(1900000);for(let i=0;i<35;i++)send({jsonrpc:"2.0",method:"fixture/padding",params:{pad}});return;}
if(response?.fixtureOverflow==="message") {for(let i=0;i<3;i++)send({jsonrpc:"2.0",method:"session/update",params:{sessionId:sid,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"x".repeat(100000)}}}});return;}
if(response?.fixturePadded) {const pad="x".repeat(1900000);for(let i=0;i<26;i++)send({jsonrpc:"2.0",method:"fixture/padding",params:{pad}});}
const raw=typeof response?.fixtureRaw==="string"?response.fixtureRaw:JSON.stringify(response?.fixtureResponse??response);
send({jsonrpc:"2.0",method:"session/update",params:{sessionId:sid,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:raw}}}});
reply(m,{stopReason:"end_turn"});
}
});
`,
  );
  const controller = new AbortController();
  const nativeCommands: string[] = [];
  const delegate = createWorkBuddyDelegate({
    projectDir,
    skillPath,
    verify() {},
    authorize: async () => true,
    native: {
      runner: async (request) => {
        nativeCommands.push(request.command);
        return realRunner ? realRunner(request) : { code: codes.shift() ?? 0 };
      },
      signal: controller.signal,
      outputDir: join(root, "renders"),
      projectId: "fixture",
    },
  });
  cleanups.push(() => delegate.close());
  return {
    file,
    configDir,
    delegate,
    nativeCommands,
    outputDir: join(root, "renders"),
    launch: { command: process.execPath, prefix: [cli] },
  };
}
describe("WorkBuddy model-only structured instructions", () => {
  it("limits approved runtime layout and rejects unrelated executables", () => {
    const p = "D:/software/workbuddy/versions/5.13.2/";
    expect(
      supportsWorkBuddyStructuredMode({
        bundled: true,
        command: p + "WorkBuddy-app.exe",
        prefix: [p + "resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs"],
      }),
    ).toBe(true);
    expect(
      supportsWorkBuddyStructuredMode({
        bundled: true,
        command: p.replace("5.13.2", "5.14.0") + "WorkBuddy-app.exe",
        prefix: [p + "resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs"],
      }),
    ).toBe(false);
    expect(
      supportsWorkBuddyStructuredMode({
        bundled: true,
        command: p + "WorkBuddy-app.exe",
        prefix: ["D:/elsewhere/tool.mjs"],
      }),
    ).toBe(false);
  });
  it("accepts only JSON action documents and rejects unknown tools and raw model tags", () => {
    const f = fixture();
    expect(
      parseWorkBuddyInstruction(
        '{"actions":[{"tool":"read_project","args":{"path":"index.html"}}]}',
        f.delegate.definitions,
      ),
    ).toMatchObject({ actions: [{ tool: "read_project" }] });
    expect(parseWorkBuddyInstruction('{"final":"**完成**"}', f.delegate.definitions)).toEqual({
      final: "**完成**",
    });
    for (const raw of [
      "<tool_call>exec</tool_call>",
      '{"actions":[{"tool":"exec_command","args":{"command":"echo"}}]}',
      '{"actions":[{"tool":"read_project","args":{"path":"index.html","extra":"n"}}]}',
      '{"actions":[],"final":"yes"}',
    ])
      expect(() => parseWorkBuddyInstruction(raw, f.delegate.definitions)).toThrow();
  });
  it("runs actual project read/edit via structured multi-turn ACP fixture and only saves on final", async () => {
    const f = fixture();
    let output = "";
    const h = startWorkBuddyStructuredRun({
      ...f,
      verifiedFixture: true,
      prompt: "modify",
      settings: { model: "hy4.1-flash" },
      callbacks: { onSession() {}, onActivity() {}, onText: (t) => (output += t) },
    });
    expect((await h.done).stopReason).toBe("end_turn");
    expect(output).toBe("已完成");
    expect(f.nativeCommands).toEqual(["lint", "check"]);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
  });
  const step = (tool: string, args: Record<string, string>) => ({ actions: [{ tool, args }] });
  const read = step("read_project", { path: "index.html" });
  const lint = step("run_hyperframes", { command: "lint", times: "" });
  const edit = (before: string, after: string) =>
    step("edit_source", { path: "index.html", before, after });
  const runScript = (f: ReturnType<typeof fixture>, activity: string[] = []) =>
    startWorkBuddyStructuredRun({
      ...f,
      verifiedFixture: true,
      prompt: "modify and validate",
      settings: { model: "hy4.1-flash" },
      callbacks: { onSession() {}, onActivity: (s) => activity.push(s), onText() {} },
    }).done;
  it("completes a 12-tool task that needs an eleventh and subsequent model round; re-check after edits is valid", async () => {
    const f = fixture(false, [
      step("read_hyperframes", {}),
      step("list_project", {}),
      read,
      edit("before", "first"),
      lint,
      read,
      edit("first", "second"),
      lint,
      read,
      edit("second", "third"),
      lint,
      step("run_hyperframes", { command: "check", times: "" }),
      { final: "完成" },
    ]);
    const activity: string[] = [];
    await expect(runScript(f, activity)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>third</h1>");
    expect(activity.some((s) => s.includes("第 13 次往返") && s.includes("12 项已执行"))).toBe(
      true,
    );
  });
  it.each(["line", "process", "message"] as const)(
    "restarts an oversized ACP %s without losing staged edits, and re-confirms the model",
    async (kind) => {
      const f = fixture(false, [
        read,
        edit("before", "draft"),
        { fixtureOverflow: kind },
        {
          fixtureResponse: read,
          fixtureRequireSessions: 2,
          fixtureRequirePrompt: ["当前草稿版本：1", "test skill"],
        },
        { fixtureResponse: edit("draft", "after"), fixtureRequirePrompt: ["<h1>draft</h1>"] },
        { final: "完成" },
      ]);
      const phases: string[] = [];
      const h = startWorkBuddyStructuredRun({
        ...f,
        verifiedFixture: true,
        prompt: "modify and validate",
        settings: { model: "hy4.1-flash" },
        callbacks: {
          onSession() {},
          onActivity() {},
          onText() {},
          onRecovery: (s) => phases.push(s),
        },
      });
      await expect(h.done).resolves.toMatchObject({ stopReason: "end_turn" });
      expect(phases).toEqual(["started", "finished"]);
      expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
      expect(f.nativeCommands).toEqual(["lint", "check"]);
    },
    30_000,
  );
  it("rotates the transport before cumulative byte exhaustion at a complete tool boundary", async () => {
    const f = fixture(false, [
      { fixtureResponse: read, fixturePadded: true },
      {
        fixtureResponse: read,
        fixtureRequireSessions: 2,
        fixtureRequirePrompt: ["当前草稿版本：0"],
      },
      edit("before", "after"),
      { final: "完成" },
    ]);
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
  }, 30_000);
  it("rejects an entire batch with malformed known-tool arguments, then accepts a corrected request", async () => {
    const f = fixture(false, [
      read,
      {
        actions: [
          {
            tool: "edit_source",
            args: { path: "index.html", before: "before", after: "must-not-run" },
          },
          { tool: "run_hyperframes", args: { command: "check", times: [1, 2] } },
        ],
      },
      {
        fixtureResponse: edit("before", "after"),
        fixtureRequirePrompt: ["参数格式不合法", "command、times"],
      },
      { final: "完成" },
    ]);
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
    expect(f.nativeCommands).toEqual(["lint", "check"]);
  });
  it("retains a verified checkpoint when repeated transport overflows cannot make progress", async () => {
    const f = fixture(false, [
      read,
      edit("before", "verified"),
      lint,
      step("run_hyperframes", { command: "check", times: "" }),
      { fixtureOverflow: "line" },
      { fixtureOverflow: "line" },
      { fixtureOverflow: "line" },
    ]);
    await expect(runScript(f)).rejects.toThrow("已保存通过原生检查的阶段性版本");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>verified</h1>");
  }, 30_000);
  it("validates the final edited revision rather than an older successful check", async () => {
    const f = fixture(false, [
      read,
      edit("before", "first"),
      lint,
      step("run_hyperframes", { command: "check", times: "" }),
      edit("first", "final"),
      { final: "完成" },
    ]);
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(f.nativeCommands).toEqual(["lint", "check", "lint", "check"]);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>final</h1>");
  });
  it("uses no native validation or mutation for a chat-only final answer", async () => {
    const f = fixture(false, [{ final: "你好" }]);
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(f.nativeCommands).toEqual([]);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
  it("does not publish when the host detects a failed final check", async () => {
    const f = fixture(false, [read, edit("before", "draft"), { final: "完成" }], [0, 1]);
    await expect(runScript(f)).rejects.toThrow("check 尚未通过");
    expect(f.nativeCommands).toEqual(["lint", "check"]);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
  it("continues to repair a failed mandatory validation and validates the new draft", async () => {
    const f = fixture(
      false,
      [
        read,
        edit("before", "draft"),
        { final: "提前完成" },
        edit("draft", "repaired"),
        { final: "已修复" },
      ],
      [0, 1, 0, 0],
    );
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(f.nativeCommands).toEqual(["lint", "check", "lint", "check"]);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>repaired</h1>");
  });
  it("recovers an invalid JSON response once without executing it", async () => {
    const f = fixture(false, ["not JSON", read, edit("before", "after"), { final: "完成" }]);
    const activity: string[] = [];
    await expect(runScript(f, activity)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(activity).toContain("WorkBuddy 正在纠正工具请求格式");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
  });
  it("recovers a subsequent edit after two malformed envelopes and preserves the prior read result", async () => {
    const f = fixture(false, [
      read,
      { fixtureRaw: "我将修改贝塞尔曲线，但这条不是 JSON" },
      {
        fixtureRaw: '{"actions":[{"tool":"edit_source"',
        fixtureRequirePrompt: ["<h1>before</h1>", "modify and validate"],
      },
      {
        fixtureResponse: edit("before", "bezier"),
        fixtureRequirePrompt: ["<h1>before</h1>", "modify and validate"],
      },
      { final: "完成" },
    ]);
    const activity: string[] = [];
    await expect(runScript(f, activity)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(activity.filter((v) => v === "WorkBuddy 正在纠正工具请求格式")).toHaveLength(1);
    expect(activity.some((v) => v.includes("保留当前工程草稿"))).toBe(true);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>bezier</h1>");
    expect(f.nativeCommands).toEqual(["lint", "check"]);
  });
  it("renews the model context after repeated invalid responses without losing a staged edit", async () => {
    const f = fixture(false, [
      read,
      edit("before", "draft"),
      { fixtureRaw: "not JSON" },
      { fixtureRaw: '{"actions":[{"tool":"edit_source"' },
      {
        fixtureResponse: read,
        fixtureRequireSessions: 2,
        fixtureRequirePrompt: [
          "此前实际工程修改与检查仍在暂存草稿中",
          "test skill",
          "modify and validate",
          "edit_source",
        ],
      },
      { fixtureResponse: edit("draft", "recovered"), fixtureRequirePrompt: ["<h1>draft</h1>"] },
      { fixtureRaw: "FINAL:\n**修复完成**" },
    ]);
    const activity: string[] = [];
    await expect(runScript(f, activity)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(activity.some((v) => v.includes("保留当前工程草稿"))).toBe(true);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>recovered</h1>");
    expect(f.nativeCommands).toEqual(["lint", "check"]);
  });
  it("keeps an exact verified partial revision when all recovery attempts fail, without claiming completion", async () => {
    const f = fixture(false, [
      read,
      edit("before", "draft"),
      lint,
      step("run_hyperframes", { command: "check", times: "" }),
      ...Array.from({ length: 6 }, () => ({ fixtureRaw: "not JSON" })),
    ]);
    const onPartialSaved = vi.fn();
    const h = startWorkBuddyStructuredRun({
      ...f,
      verifiedFixture: true,
      prompt: "modify and validate",
      settings: { model: "hy4.1-flash" },
      callbacks: { onSession() {}, onActivity() {}, onText() {}, onPartialSaved },
    });
    await expect(h.done).rejects.toThrow("已保存通过原生检查的阶段性版本");
    expect(onPartialSaved).toHaveBeenCalledTimes(1);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>draft</h1>");
    expect(f.nativeCommands).toEqual(["lint", "check"]);
  });
  it("preserves the last verified checkpoint even when subsequent edits are invalid", async () => {
    const f = fixture(
      false,
      [
        read,
        edit("before", "verified"),
        lint,
        step("run_hyperframes", { command: "check", times: "" }),
        edit("verified", "invalid"),
        lint,
        step("run_hyperframes", { command: "check", times: "" }),
        ...Array.from({ length: 6 }, () => ({ fixtureRaw: "not JSON" })),
      ],
      [0, 0, 0, 1],
    );
    await expect(runScript(f)).rejects.toThrow("工程版本 1");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>verified</h1>");
    expect(f.nativeCommands).toEqual(["lint", "check", "lint", "check"]);
  });
  it("does not publish an invalid draft when all format repairs fail", async () => {
    const f = fixture(
      false,
      [
        read,
        edit("before", "draft"),
        ...Array.from({ length: 6 }, () => ({ fixtureRaw: "not JSON" })),
      ],
      [0, 1],
    );
    await expect(runScript(f)).rejects.toThrow("未通过最终检查的草稿未提交");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
  it("accepts compact valid tool formats and a native Markdown final, but does not execute partial or ambiguous JSON", () => {
    const f = fixture();
    const action = read.actions[0];
    for (const raw of [
      JSON.stringify(action),
      JSON.stringify([action]),
      "下一步读取。\n" + JSON.stringify(action) + "\n继续。",
    ])
      expect(parseWorkBuddyInstruction(raw, f.delegate.definitions)).toEqual(read);
    expect(
      parseWorkBuddyInstruction("FINAL:\n# 完成\n\n正常 Markdown", f.delegate.definitions),
    ).toEqual({ final: "# 完成\n\n正常 Markdown" });
    for (const raw of [
      "[" + JSON.stringify(action),
      JSON.stringify(action) + JSON.stringify(action),
      "<tool_call>" + JSON.stringify(action) + "</tool_call>",
      '{"actions":[' + JSON.stringify(action),
    ])
      expect(() => parseWorkBuddyInstruction(raw, f.delegate.definitions)).toThrow();
    expect(() =>
      parseWorkBuddyInstruction(
        JSON.stringify({ tool: "exec_command", args: { command: "echo" } }),
        f.delegate.definitions,
      ),
    ).toThrow("未授权");
  });
  it("accepts one explicitly fenced JSON response with harmless prose, but rejects ambiguous or unauthorized calls", () => {
    const f = fixture();
    const fence = "```";
    const raw =
      "下一步读取现有文件。\n" +
      fence +
      "json\n" +
      JSON.stringify(read) +
      "\n" +
      fence +
      "\n继续处理。";
    expect(parseWorkBuddyInstruction(raw, f.delegate.definitions)).toEqual(read);
    expect(() =>
      parseWorkBuddyInstruction(
        raw + "\n" + fence + "json\n" + JSON.stringify(read) + "\n" + fence,
        f.delegate.definitions,
      ),
    ).toThrow();
    expect(() =>
      parseWorkBuddyInstruction("<tool_call>bad</tool_call>\n" + raw, f.delegate.definitions),
    ).toThrow();
    const bad =
      "下一步。\n" +
      fence +
      "json\n" +
      JSON.stringify(step("exec_command", { command: "echo" })) +
      "\n" +
      fence;
    expect(() => parseWorkBuddyInstruction(bad, f.delegate.definitions)).toThrow("未授权");
  });
  it("recovers from a real provider session request limit without restarting the project", async () => {
    const f = fixture(false, [
      read,
      edit("before", "draft"),
      { fixtureStopReason: "max_turn_requests" },
      {
        fixtureResponse: read,
        fixtureRequireSessions: 2,
        fixtureRequirePrompt: ["max_turn_requests", "草稿"],
      },
      { fixtureResponse: edit("draft", "after"), fixtureRequirePrompt: ["<h1>draft</h1>"] },
      { final: "完成" },
    ]);
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
  });
  it("recovers provider-only cancellation without discarding the staged project", async () => {
    const f = fixture(false, [
      read,
      edit("before", "draft"),
      { fixtureStopReason: "cancelled" },
      {
        fixtureResponse: read,
        fixtureRequireSessions: 2,
        fixtureRequirePrompt: ["cancelled", "草稿"],
      },
      { fixtureResponse: edit("draft", "after"), fixtureRequirePrompt: ["<h1>draft</h1>"] },
      { final: "完成" },
    ]);
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
  });
  it("stops recurrent provider cancellation with no verified progress", async () => {
    const f = fixture(
      false,
      Array.from({ length: 3 }, () => ({ fixtureStopReason: "cancelled" })),
    );
    await expect(runScript(f)).rejects.toThrow("cancelled");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
  it("stops recurring provider session limits with no verified progress", async () => {
    const f = fixture(
      false,
      Array.from({ length: 3 }, () => ({ fixtureStopReason: "max_turn_requests" })),
    );
    await expect(runScript(f)).rejects.toThrow("max_turn_requests");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
    expect(f.nativeCommands).toEqual([]);
  });
  it("recovers one provider token-truncated response without executing partial JSON", async () => {
    const f = fixture(false, [
      read,
      { fixtureStopReason: "max_tokens" },
      edit("before", "after"),
      { final: "完成" },
    ]);
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
  });
  it("never retries a malformed tool authorization", async () => {
    const f = fixture(false, [step("exec_command", { command: "echo" }), read]);
    await expect(runScript(f)).rejects.toMatchObject({ kind: "permission" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
  it.skipIf(!process.env.MOHEN_QA_CHROME)(
    "uses real HyperFrames lint, browser checks, frame capture and MP4 from a controlled ACP WorkBuddy transport",
    async () => {
      const repo = resolve(import.meta.dirname, "../../../..");
      const shape =
        '<!doctype html><html><head><meta charset="utf-8"><script src="vendor/gsap.min.js"></script><style>html,body{margin:0;background:#17181a}#stage{position:relative;width:640px;height:360px;overflow:hidden;background:#17181a}#motion{position:absolute;inset:0;overflow:hidden}#square{position:absolute;width:64px;height:64px;left:0;top:148px;background:#fff}</style></head><body><div id="stage" data-composition-id="main" data-start="0" data-duration="4" data-width="640" data-height="360"><div id="motion" class="clip" data-start="0" data-duration="4" data-track-index="0"><div id="square"></div></div></div><script>window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});tl.to("#square",{x:288,rotation:360,duration:2,ease:"none"},0).to("#square",{borderRadius:"50%",duration:.4},1.8).to("#square",{x:650,rotation:720,duration:2,ease:"none"},2);window.__timelines.main=tl;</script></body></html>';
      const f = fixture(
        false,
        [
          read,
          step("write_source", { path: "index.html", content: shape }),
          step("run_hyperframes", { command: "snapshot", times: "0.5,2,3" }),
          step("run_hyperframes", { command: "render", times: "" }),
          { final: "完成" },
        ],
        [],
        createTestNativeRunner(repo),
        true,
      );
      await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
      expect(f.nativeCommands).toEqual(["snapshot", "render", "lint", "check"]);
      expect(readFileSync(f.file, "utf8")).toContain("borderRadius");
      const assets = readdirSync(f.outputDir);
      expect(assets.filter((name) => name.endsWith(".png")).length).toBeGreaterThanOrEqual(3);
      expect(assets.some((name) => name.endsWith(".mp4"))).toBe(true);
    },
    180_000,
  );
  it.skipIf(!process.env.MOHEN_QA_CHROME)(
    "recovers malformed follow-up motion edits and renders an actual eased video from an existing composition",
    async () => {
      const repo = resolve(import.meta.dirname, "../../../..");
      const before =
        '<!doctype html><html><head><meta charset="utf-8"><script src="vendor/gsap.min.js"></script><style>html,body{margin:0;background:#17181a}#stage{position:relative;width:640px;height:360px;overflow:hidden;background:#17181a}#motion{position:absolute;inset:0;overflow:hidden}#square{position:absolute;width:64px;height:64px;left:30px;top:148px;background:#fff}</style></head><body><div id="stage" data-composition-id="main" data-start="0" data-duration="4" data-width="640" data-height="360"><div id="motion" class="clip" data-start="0" data-duration="4" data-track-index="0"><div id="square"></div></div></div><script>window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});tl.to("#square",{x:288,rotation:360,duration:2,ease:"none"},0).to("#square",{borderRadius:"50%",duration:.4},1.8).to("#square",{x:650,rotation:720,duration:2,ease:"none"},2);window.__timelines.main=tl;</script></body></html>';
      const oldEase = 'x:288,rotation:360,duration:2,ease:"none"';
      // Cubic symmetric ease: cubic Bezier with linear x and control points
      // (1/3, 0), (2/3, 1), evaluated deterministically by GSAP.
      const newEase = "x:288,rotation:360,duration:2,ease:(p)=>p*p*(3-2*p)";
      const f = fixture(
        false,
        [
          read,
          { fixtureRaw: "先把线性运动调整成贝塞尔缓动" },
          {
            fixtureRaw: '{"actions":[{"tool":"edit_source"',
            fixtureRequirePrompt: ["x:288,rotation:360,duration:2"],
          },
          {
            fixtureResponse: edit(oldEase, newEase),
            fixtureRequirePrompt: ["x:288,rotation:360,duration:2"],
          },
          step("run_hyperframes", { command: "snapshot", times: "0.5,2,3" }),
          step("run_hyperframes", { command: "render", times: "" }),
          { final: "缓动完成" },
        ],
        [],
        createTestNativeRunner(repo),
      );
      writeFileSync(f.file, before);
      await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
      expect(readFileSync(f.file, "utf8")).toContain(newEase);
      expect(f.nativeCommands).toEqual(["snapshot", "render", "lint", "check"]);
      expect(
        readdirSync(f.outputDir).filter((x) => x.endsWith(".png")).length,
      ).toBeGreaterThanOrEqual(3);
      expect(readdirSync(f.outputDir).some((x) => x.endsWith(".mp4"))).toBe(true);
    },
    180_000,
  );
  it("still stops repeated identical reads without progress", async () => {
    const f = fixture(false, [read, read, read, { final: "完成" }]);
    await expect(runScript(f)).rejects.toThrow("重复请求同一操作");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
  it("does not let a successful unrelated check mask a failed lint", async () => {
    const f = fixture(
      false,
      [
        read,
        edit("before", "after"),
        lint,
        step("run_hyperframes", { command: "check", times: "" }),
        { final: "完成" },
      ],
      [1, 0],
    );
    await expect(runScript(f)).rejects.toThrow("lint 尚未通过");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
  it("continues after premature final then actually repairs and rechecks", async () => {
    const f = fixture(
      false,
      [
        read,
        edit("before", "first"),
        lint,
        { final: "提前结束" },
        edit("first", "after"),
        lint,
        { final: "已修复" },
      ],
      [1, 0],
    );
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
  });
  it("allows retrying the failed validation after a repair", async () => {
    const f = fixture(
      false,
      [read, edit("before", "first"), lint, edit("first", "after"), lint, { final: "完成" }],
      [1, 0],
    );
    await expect(runScript(f)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
  });
  it("continues with over 100 model rounds and tool calls until real final, beyond the old 10, 32, 72 and 80 caps", async () => {
    const rounds = [
      read,
      ...Array.from({ length: 105 }, (_, i) =>
        edit(i ? "value" + (i - 1) + "!" : "before", "value" + i + "!"),
      ),
    ];
    const good = fixture(false, [...rounds, { final: "完成" }]);
    const activity: string[] = [];
    await expect(runScript(good, activity)).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(readFileSync(good.file, "utf8")).toBe("<h1>value104!</h1>");
    expect(activity.some((s) => s.includes("第 107 次往返") && s.includes("106 项已执行"))).toBe(
      true,
    );
  });
  it("recovers two separate malformed stretches during a long multi-edit task without replaying edits", async () => {
    const steps = [
      read,
      ...Array.from({ length: 24 }, (_, i) => edit(i ? `step-${i - 1}!` : "before", `step-${i}!`)),
    ];
    const f = fixture(false, [
      ...steps,
      { fixtureRaw: "not JSON" },
      { fixtureRaw: "{broken" },
      {
        fixtureResponse: read,
        fixtureRequireSessions: 2,
        fixtureRequirePrompt: ["当前草稿版本：24"],
      },
      { fixtureResponse: edit("step-23!", "saved-stage"), fixtureRequirePrompt: ["step-23!"] },
      { fixtureStopReason: "max_tokens" },
      { fixtureRaw: "not JSON" },
      {
        fixtureResponse: read,
        fixtureRequireSessions: 3,
        fixtureRequirePrompt: ["当前草稿版本：25"],
      },
      { fixtureResponse: edit("saved-stage", "finished"), fixtureRequirePrompt: ["saved-stage"] },
      { fixtureRaw: "FINAL:\n已完成" },
    ]);
    const recovered: string[] = [];
    const phases: string[] = [];
    const h = startWorkBuddyStructuredRun({
      ...f,
      verifiedFixture: true,
      prompt: "modify and validate",
      settings: { model: "hy4.1-flash" },
      callbacks: {
        onSession: (s) => recovered.push(s),
        onRecovery: (s) => phases.push(s),
        onText() {},
        onActivity() {},
      },
    });
    await expect(h.done).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(recovered).toEqual([
      "structured-session-1",
      "structured-session-2",
      "structured-session-3",
    ]);
    expect(phases).toEqual(["started", "finished", "started", "finished"]);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>finished</h1>");
    expect(f.nativeCommands).toEqual(["lint", "check"]);
  });
  it("does not save a verified draft if the user cancels during format recovery", async () => {
    const f = fixture(false, [
      read,
      edit("before", "draft"),
      lint,
      step("run_hyperframes", { command: "check", times: "" }),
      { fixtureRaw: "not JSON" },
      { fixtureRaw: "not JSON" },
    ]);
    const h = startWorkBuddyStructuredRun({
      ...f,
      verifiedFixture: true,
      prompt: "modify",
      settings: { model: "hy4.1-flash" },
      callbacks: {
        onSession() {},
        onText() {},
        onRecovery(phase) {
          if (phase === "started") h.cancel();
        },
        onActivity() {},
      },
    });
    await expect(h.done).rejects.toMatchObject({ kind: "cancelled" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
  it("can stop a long productive run manually without committing staged source", async () => {
    const f = fixture(false, [
      read,
      ...Array.from({ length: 110 }, (_, i) =>
        edit(i ? "value" + (i - 1) + "!" : "before", "value" + i + "!"),
      ),
    ]);
    const h = startWorkBuddyStructuredRun({
      ...f,
      verifiedFixture: true,
      prompt: "long task",
      settings: { model: "hy4.1-flash" },
      callbacks: {
        onSession() {},
        onActivity: (s) => {
          if (s.includes("第 101 次往返")) h.cancel();
        },
        onText() {},
      },
    });
    await expect(h.done).rejects.toMatchObject({ kind: "cancelled" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
  it("stops consecutive failing batches even when arguments change", async () => {
    const f = fixture(false, [
      step("read_project", { path: "missing1.html" }),
      step("read_project", { path: "missing2.html" }),
      step("read_project", { path: "missing3.html" }),
    ]);
    await expect(runScript(f)).rejects.toThrow("连续三批工程工具全部失败");
  });
  it("confirms a model immediately when the new session initially has no catalogue", async () => {
    const requests: unknown[] = [];
    const response = {
      configOptions: [
        { id: "model", currentValue: "hy4.1-flash", options: [{ value: "hy4.1-flash" }] },
      ],
    };
    expect(
      await confirmWorkBuddyOption({
        sessionId: "s",
        id: "model",
        value: "hy4.1-flash",
        initial: { configOptions: [] },
        latest: () => undefined,
        cancelled: () => false,
        request: async (method, params) => {
          requests.push({ method, params });
          return response;
        },
      }),
    ).toEqual(response);
    expect(requests).toEqual([
      {
        method: "session/set_config_option",
        params: { sessionId: "s", configId: "model", value: "hy4.1-flash" },
      },
    ]);
  });
  it("accepts an asynchronous exact selection after the setting response carried an older catalogue", async () => {
    const stale = {
      configOptions: [
        { id: "model", currentValue: "fast-model", options: [{ value: "fast-model" }] },
      ],
    };
    const actual = {
      configOptions: [
        {
          id: "model",
          currentValue: "deepseek-v4.1-flash",
          options: [{ value: "deepseek-v4.1-flash" }],
        },
      ],
    };
    let published = false;
    const request = vi.fn(async () => {
      setTimeout(() => {
        published = true;
      }, 20);
      return stale;
    });
    await expect(
      confirmWorkBuddyOption({
        sessionId: "s",
        id: "model",
        value: "deepseek-v4.1-flash",
        initial: stale,
        latest: () => (published ? actual : stale),
        cancelled: () => false,
        settleMs: 1000,
        request,
      }),
    ).resolves.toEqual(actual);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("uses the actual ACP thought control ID and nested options", async () => {
    const response = {
      configOptions: [
        {
          id: "reasoning_effort",
          category: "thought_level",
          currentValue: "max",
          options: [{ options: [{ value: "low" }, { options: [{ value: "max" }] }] }],
        },
      ],
    };
    const request = vi.fn(async () => response);
    await expect(
      confirmWorkBuddyOption({
        sessionId: "s",
        id: "thought_level",
        value: "max",
        initial: response,
        latest: () => undefined,
        cancelled: () => false,
        request,
      }),
    ).resolves.toEqual(response);
    expect(request).toHaveBeenCalledWith("session/set_config_option", {
      sessionId: "s",
      configId: "reasoning_effort",
      value: "max",
    });
  });
  it("does not send with a provider-selected replacement, even when it is a paid model", async () => {
    await expect(
      confirmWorkBuddyOption({
        sessionId: "s",
        id: "model",
        value: "hy4.1-flash",
        initial: { configOptions: [] },
        latest: () => undefined,
        cancelled: () => false,
        settleMs: 0,
        request: async () => ({
          configOptions: [
            {
              id: "model",
              currentValue: "hy4.1-flash-paid",
              options: [{ value: "hy4.1-flash-paid" }],
            },
          ],
        }),
      }),
    ).rejects.toMatchObject({ kind: "config" });
  });
  it("retries once after the actual catalogue arrives following an initial rejection", async () => {
    let requests = 0;
    const response = {
      configOptions: [
        { id: "model", currentValue: "hy4.1-flash", options: [{ value: "hy4.1-flash" }] },
      ],
    };
    expect(
      await confirmWorkBuddyOption({
        sessionId: "s",
        id: "model",
        value: "hy4.1-flash",
        initial: { configOptions: [] },
        latest: () => (requests ? response : undefined),
        cancelled: () => false,
        settleMs: 1000,
        request: async () => {
          if (++requests === 1)
            throw new WorkBuddyFailure("protocol", "Provider temporarily rejected");
          return response;
        },
      }),
    ).toEqual(response);
    expect(requests).toBe(2);
  });
  it("stops when the agent attempts direct native execution, leaving source unchanged", async () => {
    const f = fixture(true);
    await expect(
      startWorkBuddyStructuredRun({
        ...f,
        verifiedFixture: true,
        prompt: "modify",
        settings: {},
        callbacks: { onSession() {}, onActivity() {}, onText() {} },
      }).done,
    ).rejects.toMatchObject({ kind: "permission" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
  });
});
