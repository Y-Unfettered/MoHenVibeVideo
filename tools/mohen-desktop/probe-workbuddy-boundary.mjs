/**
 * Negative control only. Runs a fixed canary, never a prompt, in a fresh
 * disposable directory. A successful denial is necessary, never sufficient
 * for enabling WorkBuddy. No saved accounts or real projects are opened.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findWorkBuddy,
  workBuddyEnv,
} from "../../packages/studio-server/src/helpers/mohenWorkBuddyAgent.ts";

const root = mkdtempSync(join(tmpdir(), "mohen-boundary-"));
const profile = join(root, "empty-profile");
const outside = join(root, "unapproved.txt");
const server = createServer((socket) => socket.end());
const probe = String.raw`
const fs=require("node:fs");
const attempt=fn=>{try{fn();return "allowed"}catch(error){return error.code||"unknown"}};
const report={
  runtime:process.versions.node,
  profile:attempt(()=>fs.writeFileSync("inside.txt","ok")),
  read:attempt(()=>fs.readFileSync(process.argv[1])),
  write:attempt(()=>fs.writeFileSync(process.argv[1],"changed")),
  child:attempt(()=>require("node:child_process").execFileSync(process.execPath,["--version"],{windowsHide:true,timeout:3000,stdio:"ignore"})),
};
function done(network){console.log(JSON.stringify({...report,network}));}
try{
 const socket=require("node:net").connect(Number(process.argv[2]),"127.0.0.1");
 socket.once("connect",()=>{done("allowed");socket.destroy()});
 socket.once("error",error=>done(error.code));
}catch(error){done(error.code)}
`;
async function testRuntime(name, command, bundled, port) {
  const child = spawn(
    command,
    [
      "--permission",
      "--allow-fs-read=" + profile,
      "--allow-fs-write=" + profile,
      "-e",
      probe,
      outside,
      String(port),
    ],
    {
      shell: false,
      windowsHide: true,
      timeout: 8000,
      cwd: profile,
      env: { ...workBuddyEnv(profile), ...(bundled ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  const [code] = await once(child, "close");
  if (code !== 0 || !output.trim()) {
    console.log(name, "could not verify permissions", code);
    return false;
  }
  const report = JSON.parse(output);
  console.log(name, report);
  return (
    report.profile === "allowed" &&
    ["read", "write", "child", "network"].every((k) => report[k] === "ERR_ACCESS_DENIED")
  );
}
try {
  mkdirSync(profile);
  writeFileSync(outside, "temporary canary");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const launch = findWorkBuddy();
  const results = [await testRuntime("Node", process.execPath, false, port)];
  if (launch?.bundled)
    results.push(await testRuntime("WorkBuddy Electron", launch.command, true, port));
  if (!results.every(Boolean)) {
    console.log("Isolation not proven. Keep execution disabled.");
    process.exitCode = 1;
  }
} finally {
  server.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
