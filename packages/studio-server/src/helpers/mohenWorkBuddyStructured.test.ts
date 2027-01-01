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
import {
  createNativeProjectRunner,
  type NativeProjectRunner,
} from "./mohenNativeProjectCommands.js";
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
const send=x=>console.log(JSON.stringify(x));let n=0;const sid="structured-session";
const reply=(m,result)=>send({jsonrpc:"2.0",id:m.id,result});
rl.on("line",line=>{const m=JSON.parse(line);
if(m.method==="initialize")reply(m,{protocolVersion:1,agentCapabilities:{auth:{status:{}},promptCapabilities:{image:${imagePrompt}}}});
if(m.method==="auth/status")reply(m,{state:"authenticated"});
if(m.method==="session/new"){if(m.params.cwd.includes("project"))process.exit(8);reply(m,{sessionId:sid,configOptions:[]});}
if(m.method==="session/set_config_option"){
if(m.params.configId!=="model"||m.params.value!=="hy4.1-flash")process.exit(10);
reply(m,{configOptions:[{id:"model",currentValue:"hy4.1-flash",options:[{value:"hy4.1-flash"}]}]});
}
if(m.method==="session/prompt"){
n++;
if(n===1&&!m.params.prompt[0].text.includes("test skill"))process.exit(14);
const images=m.params.prompt.filter(c=>c.type==="image");
if(!${imagePrompt}&&images.length)process.exit(15);
if(${imagePrompt}&&n===4&&(images.length<3||images.some(c=>c.mimeType!=="image/png"||!Buffer.from(c.data,"base64").subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))))process.exit(16);
if(${rogue}){send({jsonrpc:"2.0",method:"session/update",params:{sessionId:sid,update:{sessionUpdate:"tool_call",status:"in_progress",title:"Bash"}}});return;}
const scripted=${JSON.stringify(sequence ?? null)};
const response=scripted?(scripted[n-1]??{final:"已完成"}):n===1?{actions:[{tool:"read_project",args:{path:"index.html"}}]}:n===2?{actions:[{tool:"edit_source",args:{path:"index.html",before:"before",after:"after"}}]}:{final:"已完成"};
if(!scripted&&n===2&&!m.params.prompt[0].text.includes("before"))process.exit(9);


if(response&&response.fixtureRequirePrompt&&!response.fixtureRequirePrompt.every(x=>m.params.prompt[0].text.includes(x)))process.exit(18);
if(response&&response.fixtureStopReason){reply(m,{stopReason:response.fixtureStopReason});return;}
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
    expect(activity.filter((v) => v === "WorkBuddy 正在纠正工具请求格式")).toHaveLength(2);
    expect(readFileSync(f.file, "utf8")).toBe("<h1>bezier</h1>");
    expect(f.nativeCommands).toEqual(["lint", "check"]);
  });
  it("fails closed without publishing an edited draft when all format repairs fail", async () => {
    const f = fixture(false, [
      read,
      edit("before", "draft"),
      ...Array.from({ length: 4 }, () => ({ fixtureRaw: "not JSON" })),
    ]);
    await expect(runScript(f)).rejects.toThrow("连续返回无效的 JSON");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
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
  it("reports a real provider request limit without confusing it with a MoHen round limit", async () => {
    const f = fixture(false, [
      read,
      edit("before", "draft"),
      { fixtureStopReason: "max_turn_requests" },
    ]);
    await expect(runScript(f)).rejects.toThrow("max_turn_requests");
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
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
        createNativeProjectRunner(repo, () => process.env.MOHEN_QA_CHROME),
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
        createNativeProjectRunner(repo, () => process.env.MOHEN_QA_CHROME),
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
