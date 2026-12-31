import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findWorkBuddy,
  probeWorkBuddy,
  startWorkBuddyRun,
  workBuddyEnv,
} from "./mohenWorkBuddyAgent.js";
import { recordAcpTrace, type AgentTraceLog } from "./mohenAgentTrace.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function fixture(mode = "ready") {
  const root = mkdtempSync(join(tmpdir(), "mohen-workbuddy-test-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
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
const mode=process.env.FAKE_ACP_MODE||"ready";
if(!process.argv.includes("--acp"))process.exit(21);
if(!process.env.CODEBUDDY_CONFIG_DIR||!process.env.CODEBUDDY_CONFIG_DIR.endsWith("profile"))process.exit(22);
if(process.env.CODEBUDDY_API_KEY||process.env.CODEBUDDY_AUTH_TOKEN)process.exit(23);
if(mode==="exit")process.exit(7);
if(mode==="banner"){console.log("WorkBuddy banner password=SECRET_BANNER");console.log("starting");}
const calls=[];
const record=(x)=>{calls.push(x);fs.writeFileSync(path.join(process.cwd(),"acp-calls.json"),JSON.stringify(calls));};
const send=(x)=>console.log(JSON.stringify(x));
const configOptions=[
 {id:"model",name:"Model",category:"model",type:"select",currentValue:"wb/default",options:[{groupId:"g",name:"Group",options:[{value:"wb/default",name:"WB Default"},{value:"wb/deep",name:"WB Deep"}]}]},
 {id:"thought_level",name:"Thought",category:"thought_level",type:"select",currentValue:"medium",options:[{value:"low",name:"Low"},{value:"medium",name:"Medium"},{value:"high",name:"High"},{value:"max",name:"Max"}]}
];
let promptId=null;
const rl=require("node:readline").createInterface({input:process.stdin});
rl.on("line",(line)=>{
 const msg=JSON.parse(line); record(msg.method||("response:"+msg.id));
 if(msg.id==="perm-1"){record("permission:"+JSON.stringify(msg.result));finishPrompt("permission-checked");return;}
 if(msg.method==="initialize"){
   if(mode==="hang")return;
   const caps={loadSession:true};
   if(!["unauthenticated-models","userinfo"].includes(mode))caps.auth={status:{}};
   send({jsonrpc:"2.0",id:msg.id,result:{protocolVersion:1,agentCapabilities:caps,authMethods:[{id:"browser",name:"Browser"}]}});return;
 }
 if(msg.method==="auth/status"){
   send({jsonrpc:"2.0",id:msg.id,result:{state:mode==="auth"?"unauthenticated":"authenticated",accounts:[{label:"Fixture",active:true}]}});return;
 }
 if(msg.method==="_codebuddy.ai/getUserInfo"){
   if(mode==="userinfo")send({jsonrpc:"2.0",id:msg.id,result:{_meta:{"codebuddy.ai/userinfo":{userId:"fixture-user",userName:"Fixture"}}}});
   else send({jsonrpc:"2.0",id:msg.id,result:{}});
   return;
 }
 if(msg.method==="authenticate"){record("AUTHENTICATE_CALLED");send({jsonrpc:"2.0",id:msg.id,result:{}});return;}
 if(msg.method==="session/new"){
   if(mode==="auth"){send({jsonrpc:"2.0",id:msg.id,error:{code:-32000,message:"Authentication required"}});return;}
   send({jsonrpc:"2.0",id:msg.id,result:{sessionId:"wb-session-1",configOptions}});return;
 }
 if(msg.method==="session/load"){
   send({jsonrpc:"2.0",method:"session/update",params:{sessionId:msg.params.sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"REPLAY_OLD"}}}});
   send({jsonrpc:"2.0",id:msg.id,result:{configOptions}});return;
 }
 if(msg.method==="session/set_config_option"){record("set:"+msg.params.configId+"="+msg.params.value);send({jsonrpc:"2.0",id:msg.id,result:{configOptions}});return;}
 if(msg.method==="session/cancel"){if(promptId!==null)send({jsonrpc:"2.0",id:promptId,result:{stopReason:"cancelled"}});return;}
 if(msg.method==="session/prompt"){
   promptId=msg.id;
   const text=msg.params.prompt[0].text;
   if(text.includes("hold"))return;
   if(text.includes("permission")){
     send({jsonrpc:"2.0",id:"perm-1",method:"session/request_permission",params:{sessionId:msg.params.sessionId,toolCall:{toolCallId:"t1",title:"Edit index.html",kind:"edit",locations:[{path:"index.html"}]},options:[{optionId:"allow",name:"Allow",kind:"allow_once"},{optionId:"reject",name:"Reject",kind:"reject_once"}]}});
     return;
   }
   finishPrompt(text.includes("load-check")?"loaded-reply":"hello");
   return;
 }
});
function finishPrompt(word){
 const sessionId="wb-session-1";
 send({jsonrpc:"2.0",method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_thought_chunk",content:{type:"text",text:"PRIVATE_THOUGHT"}}}});
 send({jsonrpc:"2.0",method:"session/update",params:{sessionId,update:{sessionUpdate:"tool_call",toolCallId:"tool-1",title:"Edit index.html",kind:"edit",status:"in_progress",locations:[{path:"index.html"}],rawInput:{secret:"PRIVATE_INPUT"}}}});
 fs.writeFileSync("index.html",word);
 send({jsonrpc:"2.0",method:"session/update",params:{sessionId,update:{sessionUpdate:"tool_call_update",toolCallId:"tool-1",title:"Edit index.html",kind:"edit",status:"completed",locations:[{path:"index.html"}],rawOutput:"PRIVATE_OUTPUT"}}});
 send({jsonrpc:"2.0",method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"reply:"+word}}}});
 send({jsonrpc:"2.0",id:promptId,result:{stopReason:"end_turn"}});
}
`,
  );
  process.env.FAKE_ACP_MODE = mode;
  cleanups.push(() => delete process.env.FAKE_ACP_MODE);
  return {
    root,
    projectDir,
    configDir,
    probeDir,
    launch: { command: process.execPath, prefix: [cli] },
    calls: () =>
      JSON.parse(readFileSync(join(projectDir, "acp-calls.json"), "utf8")) as string[],
  };
}

describe("WorkBuddy ACP adapter", () => {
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
      CODEBUDDY_API_KEY: "secret",
      CODEBUDDY_CONFIG_DIR: "/elsewhere",
      WORKBUDDY_TOKEN: "secret",
    });
    expect(env.CODEBUDDY_CONFIG_DIR).toBe(f.configDir);
    expect(env.CODEBUDDY_API_KEY).toBeUndefined();
    expect(env.WORKBUDDY_TOKEN).toBeUndefined();
  });

  it("probes real handshake + session creation for status and model/effort catalog", async () => {
    const f = fixture();
    process.env.CODEBUDDY_API_KEY = "must-not-leak";
    cleanups.push(() => delete process.env.CODEBUDDY_API_KEY);
    const probe = await probeWorkBuddy(f);
    expect(probe.status.state).toBe("ready");
    expect(probe.catalog).toMatchObject({
      source: "workbuddy",
      models: [
        {
          id: "wb/default",
          label: "WB Default",
          isDefault: true,
          reasoningEfforts: ["low", "medium", "high"],
          defaultReasoningEffort: "medium",
        },
        { id: "wb/deep", isDefault: false },
      ],
    });
  });

  it("reports signed-out, missing, banner, exit and handshake timeout without fake readiness", async () => {
    const auth = fixture("auth");
    expect((await probeWorkBuddy(auth)).status.state).toBe("signed-out");
    expect((await probeWorkBuddy({ ...auth, launch: null })).status.state).toBe("missing");

    const banner = fixture("banner");
    const bannerProbe = await probeWorkBuddy(banner);
    expect(bannerProbe.status.state).toBe("ready");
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

  it("accepts getUserInfo user info as no-inference auth proof without surfacing identity", async () => {
    const f = fixture("userinfo");
    const probe = await probeWorkBuddy(f);
    expect(probe.status.state).toBe("ready");
    expect(JSON.stringify(probe)).not.toContain("fixture-user");
    expect(JSON.stringify(probe)).not.toContain("Fixture");
  });

  it("streams public output, rejects tool permission, and redacts trace", async () => {
    const f = fixture();
    let output = "";
    let rejected = false;
    const log: AgentTraceLog = { trace: [] };
    const handle = startWorkBuddyRun({
      ...f,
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
    expect(log.trace?.map((t) => t.kind)).toEqual(["files"]);
    expect(JSON.stringify(log)).not.toContain("PRIVATE_THOUGHT");
    expect(JSON.stringify(log)).not.toContain("PRIVATE_INPUT");
    expect(JSON.stringify(log)).not.toContain("PRIVATE_OUTPUT");
  });

  it("allows a single-use approved in-project edit via allow_once only", async () => {
    const f = fixture();
    const handle = startWorkBuddyRun({
      ...f,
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
      startWorkBuddyRun({ ...f, prompt: "hi", settings: { model: "wb/unknown" }, callbacks }).done,
    ).rejects.toMatchObject({ kind: "config" });
    await expect(
      startWorkBuddyRun({
        ...f,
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
});
