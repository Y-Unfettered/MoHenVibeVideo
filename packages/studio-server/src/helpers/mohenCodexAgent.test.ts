import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  createMohenCodexAgent,
  codexArgs,
  isRegisteredCoreError,
  type MohenCodexAgent,
  type AgentRequest,
} from "./mohenCodexAgent.js";
import type { ProjectHistory } from "../history/projectHistory.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});
async function until<T>(fn: () => T, ok: (v: T) => boolean, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = fn();
    if (ok(result)) return result;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw Error("timed out");
}
function fixture(
  enabled = true,
  registeredCoreHosted = false,
  authorizeDesktopFullAccess?: (
    projectId: string,
    chatId: string,
    token: string,
    scope: string,
  ) => boolean,
) {
  const root = mkdtempSync(join(tmpdir(), "mohen-agent-test-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const projectsDir = join(root, "projects"),
    stateDir = join(root, "state");
  mkdirSync(projectsDir);
  const project = (id: string) => {
    const dir = join(projectsDir, id);
    mkdirSync(dir);
    writeFileSync(join(dir, "index.html"), "before");
    return { id, dir };
  };
  const a = project("甲项目"),
    b = project("B");
  const skillPath = join(root, "SKILL.md");
  writeFileSync(skillPath, "HyperFrames test skill");
  const cli = join(root, "fake-cli.cjs");
  // Real subprocess, not an AI model. Implements a documented subset of JSONL events.
  writeFileSync(
    cli,
    `
const fs=require("node:fs"); const crypto=require("node:crypto");
const args=process.argv.slice(2);
if(args[0]==="--version"){console.log("codex-cli 0.172.0");process.exit(0);}
if(args[0]==="login"){console.log("Logged in using ChatGPT");process.exit(0);}
if(args[0]==="app-server"){
 const rl=require("node:readline").createInterface({input:process.stdin});
 rl.on("line",line=>{
  const req=JSON.parse(line);
  if(req.method==="initialize")console.log(JSON.stringify({id:req.id,result:{}}));
  if(req.method==="model/list")console.log(JSON.stringify({id:req.id,result:{data:[
   {id:"catalog-other-id",model:"test-model",displayName:"Test model",isDefault:true,hidden:false,supportedReasoningEfforts:[{reasoningEffort:"medium"},{reasoningEffort:"high"},{reasoningEffort:"garbage"}],defaultReasoningEffort:"medium"},
   {id:"hidden",model:"hidden",hidden:true},
   {id:"unsafe",model:"--dangerously-bypass-approvals-and-sandbox"}
  ],nextCursor:null}}));
 });
 return;
}
fs.writeFileSync(require("node:path").join(__dirname,"args.json"),JSON.stringify(args));
if(!args.includes("never") || (args.includes("danger-full-access") ? !${!!authorizeDesktopFullAccess} : !args.includes("workspace-write")))process.exit(12);
const resume=args.indexOf("resume");const thread=resume>=0?args[resume+1]:crypto.randomUUID();
let input="";process.stdin.setEncoding("utf8");process.stdin.on("data",s=>input+=s);process.stdin.on("end",()=>{
// Verify both first-turn and resumed subprocesses get the creative-only scope.
if(!input.includes("任务模式：内容创作，而非软件开发")||!input.includes("不要调用 dev-workflow")||!(args.includes("danger-full-access")?input.includes("已由用户在桌面原生窗口授权"):input.includes("本模式不扩大权限"))||!input.includes("普通问答只回答")||!input.includes("HyperFrames test skill"))process.exit(13);
const p=JSON.parse(input.split("\\n\\n").at(-1));const emit=(x)=>console.log(JSON.stringify(x));
emit({type:"thread.started",thread_id:thread});emit({type:"turn.started"});
if(p.instruction==="many-steps"){
for(let i=0;i<115;i++){emit({type:"item.started",item:{id:"step-"+i,type:"command_execution",command:"Get-Content index.html",status:"in_progress"}});emit({type:"item.completed",item:{id:"step-"+i,type:"command_execution",command:"Get-Content index.html",exit_code:0,status:"completed"}});}
fs.writeFileSync("index.html","long task completed");emit({type:"item.completed",item:{type:"agent_message",text:"long task complete"}});emit({type:"turn.completed"});return;
}
if(p.instruction==="trace-test"){
emit({type:"item.completed",item:{id:"s1",type:"agent_message",text:"先检查标题"}});
emit({type:"item.started",item:{id:"c1",type:"command_execution",command:"Get-Content index.html",status:"in_progress"}});
emit({type:"item.updated",item:{id:"c1",type:"command_execution",command:"Get-Content index.html",aggregated_output:"PRIVATE_STDOUT",status:"in_progress"}});
emit({type:"item.completed",item:{id:"c1",type:"command_execution",command:"Get-Content index.html",exit_code:0,status:"completed",aggregated_output:"PRIVATE_STDOUT"}});
emit({type:"item.completed",item:{id:"r1",type:"reasoning",text:"PRIVATE_REASONING"}});
emit({type:"item.started",item:{id:"f1",type:"file_change",status:"in_progress",changes:[{path:"index.html",kind:"update"}]}});
fs.writeFileSync("index.html","trace-test");
emit({type:"item.completed",item:{id:"f1",type:"file_change",status:"completed",changes:[{path:"index.html",kind:"update"}]}});
emit({type:"item.completed",item:{id:"s2",type:"agent_message",text:"已修改标题"}});
setTimeout(()=>emit({type:"turn.completed"}),50);return;
}

emit({type:"item.started",item:{type:"command_execution"}});
if(p.instruction==="hold"){setInterval(()=>{},1000);return;}
if(p.instruction==="sandbox-refusal"){emit({type:"item.completed",item:{type:"command_execution",aggregated_output:"registered Core process has no package identity",exit_code:-1}});setInterval(()=>{},1000);return;}
fs.writeFileSync("index.html",p.instruction);
emit({type:"item.completed",item:{type:"agent_message",text:"reply:"+p.instruction+(resume>=0?" resumed":" new")}});
setTimeout(()=>{emit({type:"turn.completed"});},80);
});
`,
  );
  const make = () =>
    createMohenCodexAgent({
      projectsDir,
      stateDir,
      skillPath,
      enabled,
      registeredCoreHosted,
      authorizeDesktopFullAccess,
      locate: () => ({ command: process.execPath, prefix: [cli] }),
      senseNovaFetch: async (url) =>
        String(url).endsWith("/responses")
          ? Response.json({ output_text: "from SenseNova" })
          : Response.json({ data: [{ id: "sensenova-6.8-flash-lite" }] }),
    });
  const agent = make();
  cleanups.push(() => agent.close());
  let windows = 0,
    closes = 0;
  const history = {
    beginWindow: async () => {
      windows++;
      return {
        close: async () => {
          closes++;
          return null;
        },
      };
    },
  } as unknown as ProjectHistory;
  const req = (chatId: string, instruction: string): AgentRequest => ({
    id: randomUUID(),
    chatId,
    instruction,
    context: { messages: [{ text: "only current chat" }] },
  });
  const done = (agent: MohenCodexAgent, project: typeof a, chat: string) =>
    until(
      () => agent.list(project, chat),
      (runs) => runs.length > 0 && !["running", "stopping"].includes(runs.at(-1)!.state),
    );
  return {
    a,
    b,
    agent,
    make,
    req,
    done,
    history,
    projectsDir,
    args: () => JSON.parse(readFileSync(join(root, "args.json"), "utf8")) as string[],
    get windows() {
      return windows;
    },
    get closes() {
      return closes;
    },
  };
}
describe("MoHen Codex local runner", () => {
  it("uses workspace permissions, explicit resume and stdin", () => {
    expect(codexArgs()).toContain("workspace-write");
    expect(codexArgs("session").slice(-3)).toEqual(["resume", "session", "-"]);
    expect(codexArgs()).not.toContain("danger-full-access");
  });
  it("requires native grant before unrestricted mode and never reuses its session for ordinary mode", async () => {
    const token = randomUUID();
    const f = fixture(
      true,
      false,
      (projectId, chatId, candidate) =>
        projectId === "甲项目" && chatId === "main" && candidate === token,
    );
    expect((await f.agent.status()).executionModes).toContain("full");
    await expect(
      f.agent.start(f.a, { ...f.req("wrong", "not allowed"), fullAccessToken: token }),
    ).rejects.toMatchObject({ status: 403 });
    await f.agent.start(
      f.a,
      { ...f.req("main", "fixture full"), fullAccessToken: token },
      f.history,
    );
    const completed = await f.done(f.agent, f.a, "main");
    expect(completed.at(-1)).toMatchObject({ state: "completed", fullAccess: true });
    expect(f.args()).toContain("danger-full-access");
    expect(JSON.stringify(completed)).not.toContain(token);
    await f.agent.start(f.a, f.req("main", "fixture constrained"), f.history);
    await f.done(f.agent, f.a, "main");
    expect(f.args()).toContain("workspace-write");
    expect(f.args()).not.toContain("resume");
  });
  it("passes only safe model/effort flags on first turn and resume; leaves old callers unchanged", async () => {
    const f = fixture();
    const models = await f.agent.models();
    expect(models).toMatchObject({
      source: "codex",
      models: [
        {
          id: "test-model",
          label: "Test model",
          isDefault: true,
          reasoningEfforts: ["medium", "high"],
          defaultReasoningEffort: "medium",
        },
      ],
    });
    const first = {
      ...f.req("main", "first"),
      model: "test-model",
      reasoningEffort: "medium" as const,
    };
    await f.agent.start(f.a, first, f.history);
    const [original] = await f.done(f.agent, f.a, "main");
    expect(original).toMatchObject({ model: "test-model", reasoningEffort: "medium" });
    expect(f.args()).toContain("-m");
    expect(f.args()).toContain("test-model");
    expect(f.args()).toContain("model_reasoning_effort=medium");
    expect(f.args()).toContain("sandbox_workspace_write.network_access=false");
    expect(f.args()).toContain("sandbox_workspace_write.writable_roots=[]");
    await expect(
      f.agent.start(f.a, { ...first, reasoningEffort: "high" }, f.history),
    ).rejects.toMatchObject({ status: 409 });

    const second = {
      ...f.req("main", "second"),
      model: "test-model",
      reasoningEffort: "high" as const,
    };
    await f.agent.start(f.a, second, f.history);
    const resumed = (await f.done(f.agent, f.a, "main")).at(-1)!;
    expect(resumed).toMatchObject({
      model: "test-model",
      reasoningEffort: "high",
      sessionId: original?.sessionId,
    });
    expect(f.args()).toContain("model_reasoning_effort=high");
    expect(f.args().slice(-3)).toEqual(["resume", original?.sessionId, "-"]);
    expect(f.args()).not.toContain("danger-full-access");

    const req = f.req("other", "ordinary");
    await f.agent.start(f.a, req, f.history);
    const old = (await f.done(f.agent, f.a, "other")).at(-1)!;
    expect(old.model).toBeUndefined();
    expect(old.reasoningEffort).toBeUndefined();
    expect(f.args()).not.toContain("-m");
    expect(f.args().some((a) => a.startsWith("model_reasoning_effort="))).toBe(false);
  });
  it("rejects unsafe options and incompatible advertised efforts without opening history or running Codex", async () => {
    const f = fixture();
    for (const opts of [
      { model: "--danger-full-access" },
      { model: "x y" },
      { model: "https://evil.example" },
      { model: "x\n-c" },
      { model: "x\n" },
      { model: null },
      { reasoningEffort: "high\nworkspace-write" },
      { reasoningEffort: "danger-full-access" },
      { reasoningEffort: null },
    ]) {
      await expect(
        f.agent.start(f.a, { ...f.req("main", "no"), ...opts } as AgentRequest, f.history),
      ).rejects.toMatchObject({ status: 400 });
    }
    await f.agent.models();
    await expect(
      f.agent.start(
        f.a,
        { ...f.req("main", "no"), model: "test-model", reasoningEffort: "none" },
        f.history,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(f.windows).toBe(0);
    expect(f.agent.busy(f.a.dir)).toBe(false);
    expect(readFileSync(join(f.a.dir, "index.html"), "utf8")).toBe("before");
  });
  it("executes in the real project, streams JSONL, captures replies, resumes only its own chat and persists on reload", async () => {
    const f = fixture();
    expect((await f.agent.status()).state).toBe("ready");
    const request = f.req("main", "first");
    const first = await f.agent.start(f.a, request, f.history);
    expect(first.state).toBe("running");
    const [run] = await f.done(f.agent, f.a, "main");
    expect(run?.state).toBe("completed");
    expect(run?.output).toBe("reply:first new");
    expect(readFileSync(join(f.a.dir, "index.html"), "utf8")).toBe("first");
    expect(readFileSync(join(f.b.dir, "index.html"), "utf8")).toBe("before");
    expect(f.agent.list(f.a, "other")).toEqual([]);
    expect(await f.agent.start(f.a, request, f.history)).toMatchObject({
      id: first.id,
      state: "completed",
    });
    const reopened = f.make();
    cleanups.push(() => reopened.close());
    await reopened.start(f.a, f.req("main", "second"), f.history);
    const second = (await f.done(reopened, f.a, "main")).at(-1)!;
    expect(second.output).toBe("reply:second resumed");
    expect(second.sessionId).toBe(run?.sessionId);
    await reopened.start(f.a, f.req("other", "other"), f.history);
    const other = (await f.done(reopened, f.a, "other")).at(-1)!;
    expect(other.output).toBe("reply:other new");
    expect(other.sessionId).not.toBe(run?.sessionId);
    expect(f.windows).toBe(3);
    expect(f.closes).toBe(3);
  });
  it("blocks competing chats and stops only the requested task", async () => {
    const f = fixture();
    const run = await f.agent.start(f.a, f.req("main", "hold"), f.history);
    expect(f.agent.busy(f.a.dir)).toBe(true);
    await expect(f.agent.start(f.a, f.req("other", "dont"), f.history)).rejects.toMatchObject({
      status: 409,
    });
    expect(() => f.agent.stop(f.a, "other", run.id)).toThrow();
    expect(f.agent.stop(f.a, "main", run.id).state).toBe("stopping");
    expect((await f.done(f.agent, f.a, "main")).at(-1)?.state).toBe("cancelled");
    expect(f.agent.busy(f.a.dir)).toBe(false);
  });
  it("fails closed when disabled or directory is not owned", async () => {
    const f = fixture(false);
    expect((await f.agent.status()).state).toBe("disabled");
    await expect(f.agent.start(f.a, f.req("main", "no"), f.history)).rejects.toMatchObject({
      status: 503,
    });
    const enabled = fixture();
    expect(() => enabled.agent.list({ id: enabled.a.id, dir: enabled.b.dir }, "main")).toThrow();
  });
  it("rejects a symlinked project", async ({ skip }) => {
    const enabled = fixture();
    const link = join(enabled.projectsDir, "linked");
    try {
      symlinkSync(enabled.a.dir, link, "dir");
    } catch (error) {
      if (
        process.platform === "win32" &&
        error instanceof Error &&
        "code" in error &&
        error.code === "EPERM"
      )
        skip("Windows cannot create test symlinks");
      throw error;
    }
    await expect(
      enabled.agent.start({ id: "linked", dir: link }, enabled.req("main", "no"), enabled.history),
    ).rejects.toMatchObject({ status: 403 });
    expect(() => enabled.agent.list({ id: enabled.a.id, dir: enabled.b.dir }, "main")).toThrow();
  });
  it("fails closed in registered Windows Core and recognizes the real sandbox refusal", async () => {
    const f = fixture(true, true);
    expect((await f.agent.status()).state).toBe("unavailable");
    await expect(f.agent.start(f.a, f.req("main", "no"), f.history)).rejects.toMatchObject({
      status: 503,
    });
    expect(
      isRegisteredCoreError(
        "Failed to create unified exec process: registered Core process has no package identity",
      ),
    ).toBe(true);
    expect(readFileSync(join(f.a.dir, "index.html"), "utf8")).toBe("before");
  });
  it("stops and records a sandbox rejection instead of fake success", async () => {
    const f = fixture();
    await f.agent.start(f.a, f.req("main", "sandbox-refusal"), f.history);
    const run = (await f.done(f.agent, f.a, "main")).at(-1)!;
    expect(run.state).toBe("failed");
    expect(run.error).toContain("Windows");
    expect(readFileSync(join(f.a.dir, "index.html"), "utf8")).toBe("before");
  });
  it("persists real public JSONL tool chronology across reload without raw output or reasoning", async () => {
    const f = fixture();
    await f.agent.start(f.a, f.req("main", "trace-test"), f.history);
    const run = (await f.done(f.agent, f.a, "main")).at(-1)!;
    expect(run.trace?.map((x) => x.kind)).toEqual([
      "tool",
      "message",
      "command",
      "files",
      "message",
    ]);
    expect(run.output).toBe("先检查标题\n\n已修改标题");
    expect(JSON.stringify(run)).not.toContain("PRIVATE_STDOUT");
    expect(JSON.stringify(run)).not.toContain("PRIVATE_REASONING");
    expect(run.trace?.[0]).toMatchObject({
      label: "载入 HyperFrames 官方 Skill",
      state: "finished",
    });
    expect(run.trace?.[2]).toMatchObject({ state: "finished", exitCode: 0 });
    const reopened = f.make();
    cleanups.push(() => reopened.close());
    expect(reopened.list(f.a, "main").at(-1)?.trace).toEqual(run.trace);
    expect(reopened.list(f.a, "other")).toEqual([]);
  });
  it("never starts a writer without native project history", async () => {
    const f = fixture();
    await expect(f.agent.start(f.a, f.req("main", "no"), null)).rejects.toMatchObject({
      status: 503,
    });
    expect(f.agent.busy(f.a.dir)).toBe(false);
    expect(readFileSync(join(f.a.dir, "index.html"), "utf8")).toBe("before");
  });
});

describe("SenseNova provider without a Codex subprocess", () => {
  it("requires explicit cloud consent, keeps provider sessions isolated and never passes the actual API key", async () => {
    const f = fixture();
    const fakeKey = "sk-fixture-only-fake-key";
    expect((await f.agent.connectSenseNova(fakeKey)).state).toBe("ready");
    const request = { ...f.req("sense-chat", "first"), provider: "sensenova" as const };
    await expect(f.agent.start(f.a, request, f.history)).rejects.toMatchObject({ status: 400 });
    expect(f.agent.list(f.a, "sense-chat")).toEqual([]);
    await f.agent.start(f.a, { ...request, cloudConsent: true }, f.history);
    const runs = await f.done(f.agent, f.a, "sense-chat");
    expect(runs[0]?.state).toBe("completed");
    expect(runs[0]?.provider).toBe("sensenova");
    expect(runs[0]?.output).toBe("from SenseNova");
    expect(JSON.stringify(runs)).not.toContain(fakeKey);
    expect(f.args).toThrow();
    f.agent.disconnectSenseNova();
    await expect(
      f.agent.start(
        f.a,
        { ...f.req("sense-chat", "not sent"), provider: "sensenova", cloudConsent: true },
        f.history,
      ),
    ).rejects.toMatchObject({ status: 503 });
  });
});

it("does not schedule a 10/20 minute task deadline for Codex or SenseNova", async () => {
  const f = fixture();
  const original = globalThis.setTimeout;
  const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    fn: (...args: unknown[]) => unknown,
    delay?: number,
    ...args: unknown[]
  ) => {
    if (delay === 600_000 || delay === 20 * 60_000)
      throw new Error("fixed task deadline scheduled");
    return original(fn, delay, ...args);
  }) as typeof setTimeout);
  try {
    await f.agent.start(f.a, f.req("main", "long task"), f.history);
    expect((await f.done(f.agent, f.a, "main")).at(-1)?.state).toBe("completed");
    await f.agent.connectSenseNova("sk-fixture-only-fake-key");
    const request = {
      ...f.req("sense", "long task"),
      provider: "sensenova" as const,
      model: "sensenova-6.8-flash-lite",
      cloudConsent: true,
    };
    await f.agent.start(f.a, request, f.history);
    expect((await f.done(f.agent, f.a, "sense")).at(-1)?.state).toBe("completed");
  } finally {
    spy.mockRestore();
  }
});

it("accepts more than 100 real subprocess tool events without ending the Codex task", async () => {
  const f = fixture();
  await f.agent.start(f.a, f.req("main", "many-steps"), f.history);
  const run = (await f.done(f.agent, f.a, "main")).at(-1)!;
  expect(run.state).toBe("completed");
  expect(run.trace?.filter((t) => t.kind === "command")).toHaveLength(115);
  expect(readFileSync(join(f.a.dir, "index.html"), "utf8")).toBe("long task completed");
});
