import { afterEach, describe, expect, it } from "vitest";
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
function fixture(rogue = false) {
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
if(${rogue}){send({jsonrpc:"2.0",method:"session/update",params:{sessionId:sid,update:{sessionUpdate:"tool_call",status:"in_progress",title:"Bash"}}});return;}
const response=n===1?{actions:[{tool:"read_project",args:{path:"index.html"}}]}:n===2?{actions:[{tool:"edit_source",args:{path:"index.html",before:"before",after:"after"}}]}:{final:"已完成"};
if(n===2&&!m.params.prompt[0].text.includes("before"))process.exit(9);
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
      runner: async () => ({ code: 0 }),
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
