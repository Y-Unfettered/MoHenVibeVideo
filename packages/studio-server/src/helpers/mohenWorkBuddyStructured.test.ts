import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
function fixture(rogue = false, sequence?: unknown[], codes: number[] = []) {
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
  writeFileSync(
    cli,
    `
const rl=require("node:readline").createInterface({input:process.stdin});
const send=x=>console.log(JSON.stringify(x));let n=0;const sid="structured-session";
const reply=(m,result)=>send({jsonrpc:"2.0",id:m.id,result});
rl.on("line",line=>{const m=JSON.parse(line);
if(m.method==="initialize")reply(m,{protocolVersion:1,agentCapabilities:{auth:{status:{}}}});
if(m.method==="auth/status")reply(m,{state:"authenticated"});
if(m.method==="session/new"){if(m.params.cwd.includes("project"))process.exit(8);reply(m,{sessionId:sid,configOptions:[]});}
if(m.method==="session/set_config_option"){
if(m.params.configId!=="model"||m.params.value!=="hy4.1-flash")process.exit(10);
reply(m,{configOptions:[{id:"model",currentValue:"hy4.1-flash",options:[{value:"hy4.1-flash"}]}]});
}
if(m.method==="session/prompt"){
n++;
if(n===1&&!m.params.prompt[0].text.includes("test skill"))process.exit(14);
if(${rogue}){send({jsonrpc:"2.0",method:"session/update",params:{sessionId:sid,update:{sessionUpdate:"tool_call",status:"in_progress",title:"Bash"}}});return;}
const scripted=${JSON.stringify(sequence ?? null)};
const response=scripted?(scripted[n-1]??{final:"已完成"}):n===1?{actions:[{tool:"read_project",args:{path:"index.html"}}]}:n===2?{actions:[{tool:"edit_source",args:{path:"index.html",before:"before",after:"after"}}]}:{final:"已完成"};
if(!scripted&&n===2&&!m.params.prompt[0].text.includes("before"))process.exit(9);


send({jsonrpc:"2.0",method:"session/update",params:{sessionId:sid,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:JSON.stringify(response)}}}});
reply(m,{stopReason:"end_turn"});
}
});
`,
  );
  const controller = new AbortController();
  const delegate = createWorkBuddyDelegate({
    projectDir,
    skillPath,
    verify() {},
    authorize: async () => true,
    native: {
      runner: async () => ({ code: codes.shift() ?? 0 }),
      signal: controller.signal,
      outputDir: join(root, "renders"),
      projectId: "fixture",
    },
  });
  cleanups.push(() => delegate.close());
  return { file, configDir, delegate, launch: { command: process.execPath, prefix: [cli] } };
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
