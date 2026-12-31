import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createMohenCodexAgent, type AgentRequest } from "./mohenCodexAgent.js";
import type { ProjectHistory } from "../history/projectHistory.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "mohen-provider-test-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const projectsDir = join(root, "projects");
  const stateDir = join(root, "state");
  const projectDir = join(projectsDir, "one");
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(join(projectDir, "index.html"), "before");
  const skillPath = join(root, "SKILL.md");
  writeFileSync(skillPath, "skill");
  const codex = join(root, "fake-codex.cjs");
  writeFileSync(
    codex,
    `
const crypto=require("node:crypto"); const args=process.argv.slice(2);
if(args[0]==="login"){console.log("Logged in");process.exit(0);}
let input="";process.stdin.on("data",s=>input+=s);process.stdin.on("end",()=>{
 const p=JSON.parse(input.split("\\n\\n").at(-1));
 console.log(JSON.stringify({type:"thread.started",thread_id:crypto.randomUUID()}));
 if(p.instruction==="hold"){setInterval(()=>{},1000);return;}
 console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"codex:"+p.instruction}}));
 setTimeout(()=>console.log(JSON.stringify({type:"turn.completed"})),30);
});
`,
  );
  const workbuddy = join(root, "fake-workbuddy.cjs");
  writeFileSync(
    workbuddy,
    `
const send=(x)=>console.log(JSON.stringify(x));
const configOptions=[
 {id:"model",category:"model",type:"select",currentValue:"wb/default",options:[{value:"wb/default",name:"WB Default"}]},
 {id:"thought_level",category:"thought_level",type:"select",currentValue:"medium",options:[{value:"medium",name:"Medium"},{value:"high",name:"High"}]}
];
let promptId=null;
require("node:readline").createInterface({input:process.stdin}).on("line",(line)=>{
 const msg=JSON.parse(line);
 if(msg.id==="perm-1"){
   send({jsonrpc:"2.0",method:"session/update",params:{sessionId:"wb-session-1",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"partial-progress"}}}});
   send({jsonrpc:"2.0",id:promptId,result:{stopReason:"end_turn"}});
 }
 else if(msg.method==="initialize")send({jsonrpc:"2.0",id:msg.id,result:{protocolVersion:1,agentCapabilities:{loadSession:true,auth:{status:{}}},authMethods:[{id:"browser",name:"Browser"}]}});
 else if(msg.method==="auth/status")send({jsonrpc:"2.0",id:msg.id,result:{state:"authenticated"}});
 else if(msg.method==="session/new")send({jsonrpc:"2.0",id:msg.id,result:{sessionId:"wb-session-1",configOptions}});
 else if(msg.method==="session/load")send({jsonrpc:"2.0",id:msg.id,result:{configOptions}});
 else if(msg.method==="session/set_config_option")send({jsonrpc:"2.0",id:msg.id,result:{configOptions}});
 else if(msg.method==="session/cancel"){if(promptId!==null)send({jsonrpc:"2.0",id:promptId,result:{stopReason:"cancelled"}});}
 else if(msg.method==="session/prompt"){
   promptId=msg.id;
   const text=msg.params.prompt[0].text;
   if(text.includes("hold"))return;
   if(text.includes("permission-denied")){
     send({jsonrpc:"2.0",id:"perm-1",method:"session/request_permission",params:{sessionId:"wb-session-1",toolCall:{toolCallId:"t1",title:"Edit index.html",kind:"edit",locations:[{path:"index.html"}]},options:[{optionId:"allow",name:"Allow",kind:"allow_once"},{optionId:"reject",name:"Reject",kind:"reject_once"}]}});
     return;
   }
   send({jsonrpc:"2.0",method:"session/update",params:{sessionId:"wb-session-1",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"workbuddy-reply"}}}});
   send({jsonrpc:"2.0",id:msg.id,result:{stopReason:"end_turn"}});
 }
});
`,
  );
  const agent = createMohenCodexAgent({
    projectsDir,
    stateDir,
    skillPath,
    enabled: true,
    registeredCoreHosted: false,
    locate: () => ({ command: process.execPath, prefix: [codex] }),
    locateWorkBuddy: () => ({ command: process.execPath, prefix: [workbuddy] }),
    workBuddyConfigDir: join(root, "wb-profile"),
  });
  cleanups.push(() => agent.close());
  const history = {
    beginWindow: async () => ({ close: async () => null }),
  } as unknown as ProjectHistory;
  const project = { id: "one", dir: projectDir };
  const req = (instruction: string, provider?: "codex" | "workbuddy"): AgentRequest => ({
    id: randomUUID(),
    chatId: "main",
    instruction,
    context: {},
    ...(provider ? { provider } : {}),
  });
  const done = async () => {
    for (let i = 0; i < 100; i++) {
      const runs = agent.list(project, "main");
      const last = runs.at(-1);
      if (last && !["running", "stopping"].includes(last.state)) return runs;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw Error("timed out");
  };
  return { agent, history, project, req, done };
}

describe("provider-aware local agent", () => {
  it("lists all providers and serves provider status/models with Codex as default", async () => {
    const f = fixture();
    expect(await f.agent.providers()).toMatchObject([
      { id: "codex", label: "Codex", state: "ready" },
      { id: "sensenova", state: "signed-out" },
      { id: "workbuddy", label: "WorkBuddy", state: "unavailable" },
    ]);
    expect((await f.agent.status()).message).toContain("Codex");
    expect((await f.agent.status("workbuddy")).message).toContain("WorkBuddy");
    expect(await f.agent.models("workbuddy")).toMatchObject({
      source: "workbuddy",
      models: [{ id: "wb/default", reasoningEfforts: ["medium", "high"] }],
    });
  });

  it("fails WorkBuddy prompt execution closed while Codex still runs", async () => {
    const f = fixture();
    // Discovery works (above), but no verified mandatory tool boundary
    // exists for CLI built-in tools, so sending must be refused before
    // any run is persisted or prompt/inference happens.
    await expect(
      f.agent.start(
        f.project,
        { ...f.req("first", "workbuddy"), model: "wb/default", reasoningEffort: "max" },
        f.history,
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(f.agent.list(f.project, "main")).toEqual([]);
    expect(f.agent.busy(f.project.dir)).toBe(false);
    await f.agent.start(f.project, f.req("third"), f.history);
    const afterCodex = await f.done();
    expect(afterCodex.at(-1)?.provider).toBe("codex");
    expect(afterCodex.at(-1)?.output).toBe("codex:third");
  });

  it("allows only one run per project across providers and stops it", async () => {
    const f = fixture();
    const run = await f.agent.start(f.project, f.req("hold", "codex"), f.history);
    await expect(
      f.agent.start(f.project, f.req("other", "workbuddy"), f.history),
    ).rejects.toMatchObject({ status: 409 });
    expect(f.agent.busy(f.project.dir)).toBe(true);
    f.agent.stop(f.project, "main", run.id);
    const runs = await f.done();
    expect(runs.at(-1)?.state).toBe("cancelled");
    expect(f.agent.busy(f.project.dir)).toBe(false);
  });
});
