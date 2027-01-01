import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findWorkBuddy,
  probeWorkBuddy,
  startWorkBuddyRun,
  workBuddyCatalogFromSession,
  workBuddyEnv,
} from "./mohenWorkBuddyAgent.js";
import { recordAcpTrace, type AgentTraceLog } from "./mohenAgentTrace.js";
import { createWorkBuddyDelegate } from "./mohenWorkBuddyDelegate.js";
import { workBuddyAuthUrl } from "./mohenWorkBuddyAcp.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function fixture(mode = "ready") {
  const root = mkdtempSync(join(tmpdir(), "mohen-workbuddy-test-"));
  cleanups.push(() =>
    rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }),
  );
  const projectDir = join(root, "project");
  const configDir = join(root, "profile");
  const probeDir = join(root, "probe");
  mkdirSync(projectDir);
  writeFileSync(join(projectDir, "index.html"), "before");
  const cli = join(root, "fake-codebuddy.cjs");
  // Real subprocess speaking the public ACP JSON-RPC subset; not a model.
  writeFileSync(
    cli,
    `
const fs=require("node:fs"); const path=require("node:path");
const mode=__MODE__;
if(!process.argv.includes("--acp"))process.exit(21);
if(!process.env.CODEBUDDY_CONFIG_DIR||!process.env.CODEBUDDY_CONFIG_DIR.endsWith("profile"))process.exit(22);
if(process.env.CODEBUDDY_API_KEY||process.env.CODEBUDDY_AUTH_TOKEN||process.env.GH_TOKEN||process.env.GITHUB_TOKEN)process.exit(23);
if(!process.env.HOME||!process.env.HOME.endsWith(path.join("profile","home")))process.exit(24);
if(mode==="exit")process.exit(7);
if(mode==="banner"){console.log("WorkBuddy banner password=SECRET_BANNER");console.log("starting");}
const calls=[];
const record=(x)=>{calls.push(x);const f=path.join(process.cwd(),"acp-calls.json");fs.writeFileSync(f+".tmp",JSON.stringify(calls));fs.renameSync(f+".tmp",f);};
const send=(x)=>console.log(JSON.stringify(x));
const configOptions=[
 {id:"model",name:"Model",category:"model",type:"select",currentValue:"wb/default",options:[{groupId:"g",name:"Group",options:[{value:"wb/default",name:"WB Default"},{value:"wb/deep",name:"WB Deep"}]}]},
 {id:"thought_level",name:"Thought",category:"thought_level",type:"select",currentValue:"medium",options:[{value:"low",name:"Low"},{value:"medium",name:"Medium"},{value:"high",name:"High"},{value:"max",name:"Max"}]}
];
let promptId=null;
const rl=require("node:readline").createInterface({input:process.stdin});
rl.on("line",(line)=>{
 const msg=JSON.parse(line); record(msg.method||("response:"+msg.id));
 if(msg.id==="perm-1"){record("permission:"+JSON.stringify(msg.result));const sel=msg.result&&msg.result.outcome&&msg.result.outcome.optionId;finishPrompt("permission-checked",sel==="allow");return;}
 if(msg.method==="initialize"){
   if(mode==="hang")return;
   const caps={loadSession:true,delegateToolsSupport:mode==="delegate"};
   if(!["unauthenticated-models","userinfo","userinfo-capital","display-name-only","login","login-international"].includes(mode))caps.auth={status:{}};
   send({jsonrpc:"2.0",id:msg.id,result:{protocolVersion:1,agentCapabilities:caps,authMethods:mode==="login"?[{id:"external",name:"International"},{id:"internal",name:"WeChat"}]:[{id:mode==="login-international"?"external":"browser",name:"Browser"}]}});return;
 }
 if(msg.method==="auth/status"){
   send({jsonrpc:"2.0",id:msg.id,result:{state:mode==="auth"?"unauthenticated":mode==="optional-auth"?"not_required":"authenticated",accounts:[{label:"Fixture",active:true}]}});return;
 }
 if(msg.method==="_codebuddy.ai/getUserInfo"){
   if(mode==="display-name-only"){send({jsonrpc:"2.0",id:msg.id,result:{userName:"Guest"}});return;}
   if(mode==="userinfo-capital"){send({jsonrpc:"2.0",id:msg.id,result:{userInfo:{userId:"fixture-user",userName:"Fixture",accessToken:"PRIVATE_TOKEN"}}});return;}
   if(mode==="userinfo")send({jsonrpc:"2.0",id:msg.id,result:{_meta:{"codebuddy.ai/userinfo":{userId:"fixture-user",userName:"Fixture"}}}});
   else send({jsonrpc:"2.0",id:msg.id,result:{}});
   return;
 }
 if(msg.method==="_codebuddy.ai/delegateToolsChanged"){record("delegate:"+msg.params.tools.map(t=>t.id).join(","));send({jsonrpc:"2.0",id:msg.id,result:{}});return;}
 if(msg.id==="delegate-1"){if(msg.result?.status!=="success")process.exit(25);send({jsonrpc:"2.0",id:"delegate-2",method:"_codebuddy.ai/delegateTool",params:{sessionId:"",toolCallId:"synthetic-edit",toolId:"mohen_edit_source",input:{path:"index.html",before:"before",after:"after"}}});return;}
 if(msg.id==="delegate-2"){if(msg.result?.status!=="success")process.exit(26);finishPrompt("delegate-done");return;}
 if(msg.method==="authenticate"){record("AUTHENTICATE_CALLED:"+msg.params.methodId);if(mode==="login"){send({jsonrpc:"2.0",method:"_codebuddy.ai/authUrl",params:{authUrl:"https://www.workbuddy.cn.evil.invalid/login?state=bad"}});send({jsonrpc:"2.0",method:"_codebuddy.ai/authUrl",params:{authUrl:"https://www.workbuddy.cn/login?state=synthetic"}});send({jsonrpc:"2.0",method:"_codebuddy.ai/authUrl",params:{authUrl:"https://www.workbuddy.cn/login?state=duplicate"}});}send({jsonrpc:"2.0",id:msg.id,result:{_meta:{"codebuddy.ai/userinfo":{userId:"fixture-user"}}}});return;}
 if(msg.method==="session/new"){
   if(mode==="auth"){send({jsonrpc:"2.0",id:msg.id,error:{code:-32000,message:"Authentication required"}});return;}
   send({jsonrpc:"2.0",id:msg.id,result:{sessionId:"wb-session-1",configOptions}});return;
 }
 if(msg.method==="session/load"){
   send({jsonrpc:"2.0",method:"session/update",params:{sessionId:msg.params.sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"REPLAY_OLD"}}}});
   send({jsonrpc:"2.0",id:msg.id,result:{configOptions}});return;
 }
 if(msg.method==="session/set_config_option"){record("set:"+msg.params.configId+"="+msg.params.value);if(mode!=="ignored-model")configOptions.find(x=>x.id===msg.params.configId).currentValue=msg.params.value;send({jsonrpc:"2.0",id:msg.id,result:{configOptions}});return;}
 if(msg.method==="session/cancel"){if(promptId!==null)send({jsonrpc:"2.0",id:promptId,result:{stopReason:"cancelled"}});return;}
 if(msg.method==="session/prompt"){
   promptId=msg.id;
   if(mode==="delegate"){send({jsonrpc:"2.0",id:"delegate-1",method:"_codebuddy.ai/delegateTool",params:{sessionId:"",toolCallId:"synthetic-read",toolId:"mohen_read_project",input:{path:"index.html"}}});return;}
   const text=msg.params.prompt[0].text;
   if(text.includes("hold"))return;
   if(text.includes("permission")){
     const options=mode==="malformed-allow"
       ?[{optionId:"always",name:"Always",kind:"allow_always"},{optionId:"reject",name:"Reject",kind:"reject_once"}]
       :[{optionId:"allow",name:"Allow",kind:"allow_once"},{optionId:"reject",name:"Reject",kind:"reject_once"}];
     send({jsonrpc:"2.0",id:"perm-1",method:"session/request_permission",params:{sessionId:msg.params.sessionId,toolCall:{toolCallId:"t1",title:"Edit index.html",kind:"edit",locations:[{path:"index.html"}]},options}});
     return;
   }
   if(mode==="direct-tool" || mode==="late-end"){
     if(mode==="late-end")send({jsonrpc:"2.0",id:promptId,result:{stopReason:"end_turn"}});

     send({jsonrpc:"2.0",method:"session/update",params:{sessionId:msg.params.sessionId,update:{sessionUpdate:"tool_call",toolCallId:"rogue-1",title:"Edit index.html",kind:"edit",status:"in_progress",locations:[{path:"index.html"}]}}});
     send({jsonrpc:"2.0",method:"session/update",params:{sessionId:msg.params.sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"ROGUE_TEXT"}}}});
     send({jsonrpc:"2.0",method:"session/update",params:{sessionId:msg.params.sessionId,update:{sessionUpdate:"plan",entries:[]}}});
     send({jsonrpc:"2.0",id:"late",method:"session/request_permission",params:{sessionId:msg.params.sessionId,toolCall:{toolCallId:"t9",kind:"read",locations:[{path:"index.html"}]},options:[{kind:"allow_once",optionId:"yes"}]}});
     send({jsonrpc:"2.0",id:promptId,result:{stopReason:"end_turn"}});return;
   }
   if(mode==="missing-stop"){send({jsonrpc:"2.0",id:promptId,result:{}});return;}
   if(mode==="unknown-stop"){send({jsonrpc:"2.0",id:promptId,result:{stopReason:"weird_reason"}});return;}
   if(mode==="early-update"){
     send({jsonrpc:"2.0",method:"session/update",params:{sessionId:"other-session",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"WRONG_SESSION"}}}});
   }
   finishPrompt(text.includes("load-check")?"loaded-reply":"hello");
   return;
 }
});
function finishPrompt(word,approved){
 const sessionId="wb-session-1";
 send({jsonrpc:"2.0",method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_thought_chunk",content:{type:"text",text:"PRIVATE_THOUGHT"}}}});
 if(approved){
   if(mode==="redirect"||mode==="change-kind"||mode==="replay"){
    const tool={sessionUpdate:"tool_call",toolCallId:"t1",kind:mode==="change-kind"?"execute":"edit",status:"in_progress",locations:[{path:mode==="redirect"?"other.html":"index.html"}]};
    send({jsonrpc:"2.0",method:"session/update",params:{sessionId,update:tool}});
   }
   send({jsonrpc:"2.0",method:"session/update",params:{sessionId,update:{sessionUpdate:"tool_call",toolCallId:"t1",title:"Edit index.html",kind:"edit",status:"in_progress",locations:[{path:"index.html"}],rawInput:{secret:"PRIVATE_INPUT"}}}});
   fs.writeFileSync("index.html",word);
   send({jsonrpc:"2.0",method:"session/update",params:{sessionId,update:{sessionUpdate:"tool_call_update",toolCallId:"t1",title:"Edit index.html",kind:"edit",status:"completed",locations:[{path:"index.html"}],rawOutput:"PRIVATE_OUTPUT"}}});
 }
 send({jsonrpc:"2.0",method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"reply:"+word}}}});
 send({jsonrpc:"2.0",id:promptId,result:{stopReason:"end_turn"}});
}
`,
  );
  writeFileSync(cli, readFileSync(cli, "utf8").replace("__MODE__", JSON.stringify(mode)));
  return {
    root,
    projectDir,
    configDir,
    probeDir,
    launch: { command: process.execPath, prefix: [cli] },
    calls: () => JSON.parse(readFileSync(join(projectDir, "acp-calls.json"), "utf8")) as string[],
  };
}

const verified = { toolBoundaryVerified: true } as const;
const noopCallbacks = {
  onSession: () => {},
  onText: () => {},
  onActivity: () => {},
  onUpdate: () => {},
  onPermissionRejected: () => {},
};

describe("WorkBuddy ACP adapter", () => {
  it("validates official login URL without admitting lookalike, file, credential or unrelated URLs", () => {
    expect(
      workBuddyAuthUrl({ authUrl: "https://www.workbuddy.cn/plugin/auth?state=synthetic" }),
    ).toBe("https://www.workbuddy.cn/plugin/auth?state=synthetic");
    for (const url of [
      "file:///login",
      "https://www.workbuddy.cn.evil.invalid/login",
      "https://user:password@www.workbuddy.cn/login",
      "http://www.workbuddy.cn/login",
      "https://www.workbuddy.cn:444/login",
      "https://www.workbuddy.cn/news",
    ]) {
      expect(workBuddyAuthUrl({ authUrl: url })).toBeUndefined();
    }
  });
  it("locates codebuddy on PATH and strips inherited credentials from the isolated env", () => {
    const f = fixture();
    const bin = join(f.root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "codebuddy"), "#!/bin/sh\n");
    chmodSync(join(bin, "codebuddy"), 0o755);
    expect(findWorkBuddy({ PATH: bin }, "linux")).toEqual({
      command: join(bin, "codebuddy"),
      prefix: [],
    });
    expect(findWorkBuddy({ PATH: join(f.root, "empty") }, "linux")).toBeNull();
    const env = workBuddyEnv(f.configDir, {
      PATH: bin,
      HOME: "/real/home",
      USERPROFILE: "C:\\Users\\real",
      GH_TOKEN: "secret",
      GITHUB_TOKEN: "secret",
      AWS_SECRET_ACCESS_KEY: "secret",
      CODEBUDDY_API_KEY: "secret",
      CODEBUDDY_CONFIG_DIR: "/elsewhere",
      WORKBUDDY_TOKEN: "secret",
      RANDOM_INHERITED: "nope",
    });
    expect(env.CODEBUDDY_CONFIG_DIR).toBe(f.configDir);
    expect(env.HOME).toBe(join(f.configDir, "home"));
    expect(env.USERPROFILE).toBe(join(f.configDir, "home"));
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.CODEBUDDY_API_KEY).toBeUndefined();
    expect(env.WORKBUDDY_TOKEN).toBeUndefined();
    expect(env.RANDOM_INHERITED).toBeUndefined();
    expect(env.PATH).toBe(bin);
  });

  it("probes real handshake + session creation for status and model/effort catalog", async () => {
    const f = fixture();
    process.env.CODEBUDDY_API_KEY = "must-not-leak";
    cleanups.push(() => delete process.env.CODEBUDDY_API_KEY);
    const probe = await probeWorkBuddy(f);
    // Auth proven + catalog discovered, but prompt execution fails closed
    // until a mandatory tool boundary is verified.
    expect(probe.status.state).toBe("unavailable");
    expect(probe.status.message).toContain("提示执行已按安全边界停用");
    expect(probe.catalog).toMatchObject({
      source: "workbuddy",
      models: [
        {
          id: "wb/default",
          label: "WB Default",
          isDefault: true,
          reasoningEfforts: ["low", "medium", "high", "max"],
          defaultReasoningEffort: "medium",
        },
        { id: "wb/deep", isDefault: false },
      ],
    });
  });

  it("prefers WeChat, falls back to advertised international login, and never reauthenticates a ready profile", async () => {
    for (const mode of ["login", "login-international", "ready"]) {
      const f = fixture(mode);
      const actions = () => readFileSync(join(f.probeDir, "acp-calls.json"), "utf8");
      await probeWorkBuddy(f);
      expect(actions()).not.toContain("authenticate");
      const opened: string[] = [];
      const result = await probeWorkBuddy({
        ...f,
        interactiveLogin: true,
        openAuthUrl: (url) => opened.push(url),
      });
      expect(opened).toEqual(
        mode === "login" ? ["https://www.workbuddy.cn/login?state=synthetic"] : [],
      );
      expect(JSON.stringify(result)).not.toContain("state=synthetic");
      expect(actions().includes("AUTHENTICATE_CALLED")).toBe(mode !== "ready");
      if (mode !== "ready")
        expect(actions()).toContain(
          "AUTHENTICATE_CALLED:" + (mode === "login" ? "internal" : "external"),
        );
      expect(result.status.state).not.toBe("ready");
    }
  });
  it("reports signed-out, missing, banner, exit and handshake timeout without fake readiness", async () => {
    const auth = fixture("auth");
    expect((await probeWorkBuddy(auth)).status.state).toBe("signed-out");
    expect((await probeWorkBuddy({ ...auth, launch: null })).status.state).toBe("missing");

    const banner = fixture("banner");
    const bannerProbe = await probeWorkBuddy(banner);
    expect(bannerProbe.status.state).toBe("unavailable");
    expect(JSON.stringify(bannerProbe)).not.toContain("SECRET_BANNER");

    const exit = fixture("exit");
    expect((await probeWorkBuddy(exit)).status.state).toBe("unavailable");

    const hang = fixture("hang");
    const timed = await probeWorkBuddy({ ...hang, handshakeTimeoutMs: 150 });
    expect(timed.status.state).toBe("unavailable");
    expect(timed.status.message).toContain("超时");
  });

  it("does not mark ready when initialize/session/new return models without auth proof", async () => {
    const f = fixture("unauthenticated-models");
    const probe = await probeWorkBuddy(f);
    expect(probe.status.state).toBe("signed-out");
    expect(probe.status.message).toContain("未能以无推理方式证明");
    // Catalog discovery may still be shown, but it is not readiness.
    expect(probe.catalog.models.map((m) => m.id)).toEqual(["wb/default", "wb/deep"]);
    await expect(
      startWorkBuddyRun({
        ...f,
        ...verified,
        prompt: "hi",
        settings: {},
        callbacks: {
          onSession: () => {},
          onText: () => {},
          onActivity: () => {},
          onUpdate: () => {},
          onPermissionRejected: () => {},
        },
      }).done,
    ).rejects.toMatchObject({ kind: "auth" });
    expect(f.calls()).not.toContain("session/prompt");
    expect(f.calls()).not.toContain("authenticate");
  });

  it.each(["optional-auth", "display-name-only"])(
    "does not infer an account from %s",
    async (mode) => {
      const f = fixture(mode);
      const probe = await probeWorkBuddy(f);
      expect(probe.status.state).toBe("signed-out");
      expect(JSON.stringify(probe)).not.toContain("Guest");
    },
  );
  it.each(["userinfo", "userinfo-capital"])(
    "accepts %s as no-inference auth proof without surfacing identity",
    async (mode) => {
      const f = fixture(mode);
      const probe = await probeWorkBuddy(f);
      // Auth proven + catalog discovered, but prompt execution fails closed
      // until a mandatory tool boundary is verified.
      expect(probe.status.state).toBe("unavailable");
      expect(probe.status.message).toContain("提示执行已按安全边界停用");
      expect(JSON.stringify(probe)).not.toContain("fixture-user");
      expect(JSON.stringify(probe)).not.toContain("Fixture");
      expect(JSON.stringify(probe)).not.toContain("PRIVATE_TOKEN");
    },
  );

  it("routes actual ACP delegate requests into the current project's transactional tools", async () => {
    const f = fixture("delegate");
    const skillPath = join(f.root, "SKILL.md");
    writeFileSync(skillPath, "test skill");
    const controller = new AbortController();
    const delegate = createWorkBuddyDelegate({
      projectDir: f.projectDir,
      skillPath,
      verify() {},
      authorize: async () => true,
      native: {
        runner: async () => ({ code: 0 }),
        signal: controller.signal,
        projectId: "fixture",
        outputDir: join(f.root, "renders"),
      },
    });
    let output = "";
    const result = await startWorkBuddyRun({
      ...f,
      ...verified,
      delegate,
      prompt: "edit",
      settings: {},
      callbacks: {
        ...noopCallbacks,
        onText: (text) => {
          output += text;
        },
      },
    }).done;
    expect(result.stopReason).toBe("end_turn");
    expect(output).toBe("reply:delegate-done");
    expect(readFileSync(join(f.projectDir, "index.html"), "utf8")).toBe("after");
    const calls = readFileSync(join(f.configDir, "delegated-workspace", "acp-calls.json"), "utf8");
    expect(calls).toContain("delegate:mohen_list_project");
    expect(calls).toContain("response:delegate-1");
    expect(calls).toContain("response:delegate-2");
  });

  it("streams public output, rejects tool permission, and redacts trace", async () => {
    const f = fixture();
    let output = "";
    let rejected = false;
    const log: AgentTraceLog = { trace: [] };
    const handle = startWorkBuddyRun({
      ...f,
      ...verified,
      prompt: "permission please",
      settings: { model: "wb/deep", reasoningEffort: "high" },
      callbacks: {
        onSession: () => {},
        onText: (text) => (output += text),
        onActivity: () => {},
        onUpdate: (params) => recordAcpTrace(log, params, f.projectDir),
        onPermissionRejected: () => (rejected = true),
      },
    });
    await expect(handle.done).rejects.toMatchObject({ kind: "permission" });
    // Public progress is preserved, but the run is not completed creation.
    expect(output).toBe("reply:permission-checked");
    expect(rejected).toBe(true);
    expect(f.calls()).toContain("set:model=wb/deep");
    expect(f.calls()).toContain("set:thought_level=high");
    expect(f.calls().some((c) => c.includes('"optionId":"reject"'))).toBe(true);
    expect(log.trace ?? []).toEqual([]);
    expect(JSON.stringify(log)).not.toContain("PRIVATE_THOUGHT");
    expect(JSON.stringify(log)).not.toContain("PRIVATE_INPUT");
    expect(JSON.stringify(log)).not.toContain("PRIVATE_OUTPUT");
  });

  it.each(["redirect", "change-kind", "replay"])(
    "revokes a changed or repeated grant on %s",
    async (mode) => {
      const f = fixture(mode);
      let output = "";
      const handle = startWorkBuddyRun({
        ...f,
        ...verified,
        prompt: "permission please",
        settings: {},
        callbacks: {
          ...noopCallbacks,
          onText: (t) => {
            output += t;
          },
          onApprovalRequest: async (request) => ({
            version: 1,
            requestId: request.id,
            decision: "allow_once",
            decidedAt: new Date().toISOString(),
          }),
        },
      });
      await expect(handle.done).rejects.toMatchObject({ kind: "permission" });
      expect(output).toEqual("");
    },
  );
  it("allows a single-use approved in-project edit via allow_once only", async () => {
    const f = fixture();
    const handle = startWorkBuddyRun({
      ...f,
      ...verified,
      prompt: "permission please",
      settings: {},
      callbacks: {
        onSession: () => {},
        onText: () => {},
        onActivity: () => {},
        onUpdate: () => {},
        onPermissionRejected: () => {},
        onApprovalRequest: async (request) => {
          expect(request).toMatchObject({
            version: 1,
            provider: "workbuddy",
            path: "index.html",
            outsideProject: false,
            risk: "medium",
            singleUse: true,
          });
          return {
            version: 1,
            requestId: request.id,
            decision: "allow_once" as const,
            decidedAt: new Date().toISOString(),
          };
        },
      },
    });
    await expect(handle.done).resolves.toMatchObject({ sessionId: "wb-session-1" });
    expect(f.calls().some((c) => c.includes('"optionId":"allow"'))).toBe(true);
  });

  it("loads a previous session without replaying old output as new", async () => {
    const f = fixture();
    let output = "";
    const handle = startWorkBuddyRun({
      ...f,
      ...verified,
      prompt: "load-check",
      settings: {},
      previousSessionId: "wb-session-1",
      callbacks: {
        onSession: () => {},
        onText: (text) => (output += text),
        onActivity: () => {},
        onUpdate: () => {},
        onPermissionRejected: () => {},
      },
    });
    await handle.done;
    expect(output).toBe("reply:loaded-reply");
    expect(f.calls()).toContain("session/load");
    expect(f.calls()).not.toContain("session/new");
  });

  it("refuses unadvertised model/effort before sending a prompt", async () => {
    const f = fixture();
    const callbacks = {
      onSession: () => {},
      onText: () => {},
      onActivity: () => {},
      onUpdate: () => {},
      onPermissionRejected: () => {},
    };
    await expect(
      startWorkBuddyRun({
        ...f,
        ...verified,
        prompt: "hi",
        settings: { model: "wb/unknown" },
        callbacks,
      }).done,
    ).rejects.toMatchObject({ kind: "config" });
    await expect(
      startWorkBuddyRun({
        ...f,
        ...verified,
        prompt: "hi",
        settings: { reasoningEffort: "xhigh" },
        callbacks,
      }).done,
    ).rejects.toMatchObject({ kind: "config" });
    expect(f.calls()).not.toContain("session/prompt");
  });

  it("cancels an in-flight prompt through session/cancel", async () => {
    const f = fixture();
    const handle = startWorkBuddyRun({
      ...f,
      ...verified,
      prompt: "hold",
      settings: {},
      callbacks: {
        onSession: () => {},
        onText: () => {},
        onActivity: () => {},
        onUpdate: () => {},
        onPermissionRejected: () => {},
      },
    });
    await new Promise((r) => setTimeout(r, 300));
    handle.cancel();
    await expect(handle.done).rejects.toMatchObject({ kind: "cancelled" });
    expect(f.calls()).toContain("session/cancel");
  });

  it("fails prompt execution closed by default without a verified tool boundary", async () => {
    const f = fixture();
    await expect(
      startWorkBuddyRun({ ...f, prompt: "hi", settings: {}, callbacks: noopCallbacks }).done,
    ).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("stops a direct tool_call without prior permission as incomplete", async () => {
    const f = fixture("direct-tool");
    let output = "";
    await expect(
      startWorkBuddyRun({
        ...f,
        ...verified,
        prompt: "go",
        settings: {},
        callbacks: { ...noopCallbacks, onText: (t) => (output += t) },
      }).done,
    ).rejects.toMatchObject({ kind: "permission" });
    expect(output).not.toContain("ROGUE_TEXT");
  });

  it.each(["direct-tool", "late-end"])("seals the same stdout batch after %s", async (mode) => {
    const f = fixture(mode);
    const seen: unknown[] = [];
    const handle = startWorkBuddyRun({
      ...f,
      ...verified,
      prompt: "go",
      settings: {},
      callbacks: {
        ...noopCallbacks,
        onText: (t) => seen.push(t),
        onUpdate: (p) => seen.push(p),
        onApprovalRequest: async (p) => {
          seen.push(p);
          return undefined;
        },
      },
    });
    if (mode === "direct-tool")
      await expect(handle.done).rejects.toMatchObject({ kind: "permission" });
    else await expect(handle.done).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(seen).toEqual([]);
  });
  it("never prompts if the CLI ignores a requested model", async () => {
    const f = fixture("ignored-model");
    await expect(
      startWorkBuddyRun({
        ...f,
        ...verified,
        prompt: "go",
        settings: { model: "wb/deep" },
        callbacks: noopCallbacks,
      }).done,
    ).rejects.toMatchObject({ kind: "config" });
    expect(f.calls()).not.toContain("session/prompt");
  });
  it("fails when allow_once is missing/malformed instead of using allow_always", async () => {
    const f = fixture("malformed-allow");
    await expect(
      startWorkBuddyRun({
        ...f,
        ...verified,
        prompt: "permission please",
        settings: {},
        callbacks: {
          ...noopCallbacks,
          onApprovalRequest: async (request) => ({
            version: 1 as const,
            requestId: request.id,
            decision: "allow_once" as const,
            decidedAt: new Date().toISOString(),
          }),
        },
      }).done,
    ).rejects.toMatchObject({ kind: "permission" });
    expect(f.calls().some((c) => c.includes('"optionId":"always"'))).toBe(false);
  });

  it("does not default missing or unknown stopReason to end_turn", async () => {
    for (const mode of ["missing-stop", "unknown-stop"]) {
      const f = fixture(mode);
      await expect(
        startWorkBuddyRun({
          ...f,
          ...verified,
          prompt: "hi",
          settings: {},
          callbacks: noopCallbacks,
        }).done,
      ).rejects.toMatchObject({ kind: "protocol" });
    }
  });

  it("does not expose updates for a mismatched session", async () => {
    const f = fixture("early-update");
    let output = "";
    const handle = startWorkBuddyRun({
      ...f,
      ...verified,
      prompt: "hi",
      settings: {},
      callbacks: { ...noopCallbacks, onText: (t) => (output += t) },
    });
    await handle.done;
    expect(output).toBe("reply:hello");
    expect(output).not.toContain("WRONG_SESSION");
  });

  it("retains provider-announced pricing and distinguishes identical free/paid labels", () => {
    const catalog = workBuddyCatalogFromSession({
      configOptions: [
        {
          id: "model",
          type: "select",
          currentValue: "deepseek-v4.1-flash",
          options: [
            { value: "deepseek-v4.1-flash", name: "DeepSeek-V4.1-Flash", description: "x0.00" },
            {
              value: "deepseek-v4.1-flash-paid",
              name: "DeepSeek-V4.1-Flash",
              description: "x0.11",
            },
            { value: "other", name: "Other", description: "unexpected arbitrary diagnostic" },
          ],
        },
      ],
    });
    expect(catalog.models).toMatchObject([
      { id: "deepseek-v4.1-flash", label: "DeepSeek-V4.1-Flash · x0.00", isDefault: true },
      { id: "deepseek-v4.1-flash-paid", label: "DeepSeek-V4.1-Flash（付费标识） · x0.11" },
      { id: "other", label: "Other" },
    ]);
    expect(JSON.stringify(catalog)).not.toContain("unexpected arbitrary diagnostic");
  });
  it("does not show legacy-only model IDs as selectable and preserves max tier", () => {
    const legacy = workBuddyCatalogFromSession({
      models: {
        currentModelId: "wb/legacy",
        availableModels: [{ modelId: "wb/legacy", name: "Legacy" }],
      },
    });
    expect(legacy.models).toEqual([]);
    expect(legacy.message).toContain("不可选");
    const catalog = workBuddyCatalogFromSession({
      configOptions: [
        {
          id: "model",
          category: "model",
          type: "select",
          currentValue: "wb/default",
          options: [{ value: "wb/default", name: "WB" }],
        },
        {
          id: "thought_level",
          category: "thought_level",
          type: "select",
          currentValue: "max",
          options: [
            { value: "auto", name: "Auto" },
            { value: "max", name: "Max" },
          ],
        },
      ],
      models: { availableModels: [{ modelId: "wb/legacy", name: "Legacy" }] },
    });
    expect(catalog.models).toMatchObject([
      { id: "wb/default", reasoningEfforts: ["auto", "max"], defaultReasoningEffort: "max" },
    ]);
  });
});

describe("WorkBuddy desktop discovery", () => {
  it("selects the newest complete release and supports flat installations", () => {
    const root = mkdtempSync(join(tmpdir(), "mohen-wb-desktop-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const find = () => findWorkBuddy({ MOHEN_WORKBUDDY_ROOT: root }, "win32");
    const install = (folder: string, exe: string, complete = true) => {
      const dist = join(folder, "resources", "app.asar.unpacked", "cli", "dist");
      mkdirSync(dist, { recursive: true });
      writeFileSync(join(folder, exe), "");
      if (complete) writeFileSync(join(dist, "codebuddy-lite-wb.mjs"), "");
    };
    install(root, "WorkBuddy.exe");
    expect(find()?.command).toBe(join(root, "WorkBuddy.exe"));
    for (const version of ["5.9.3", "5.13.2", "6.0.0"])
      install(join(root, "versions", version), "WorkBuddy-app.exe", version !== "6.0.0");
    expect(find()).toMatchObject({
      command: join(root, "versions", "5.13.2", "WorkBuddy-app.exe"),
      bundled: true,
    });
  });
});
