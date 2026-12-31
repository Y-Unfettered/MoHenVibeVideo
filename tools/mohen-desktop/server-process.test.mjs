import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startOwnedServer } from "./server-process.mjs";
import { STUDIO_ORIGIN } from "./policy.mjs";

async function fixture(t, source, agentEnabled = false) {
  const dir = await mkdtemp(join(tmpdir(), "mohen-desktop-test-"));
  const script = join(dir, "child.cjs");
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(script, source);
  const owner = startOwnedServer({
    bun: process.execPath,
    script,
    cwd: dir,
    agentEnabled,
    startupTimeout: 800,
    closeTimeout: 800,
    // Same real Node IPC channel as the Bun child; no Electron or Vite needed.
    spawnProcess: (command, args, options) => spawn(command, args.slice(1), options),
  });
  t.after(() => owner.stop());
  return { owner, dir };
}

test("private IPC readiness, opt-in Agent environment, graceful owned child shutdown", async (t) => {
  const { owner, dir } = await fixture(
    t,
    `
    const fs=require("node:fs");
    process.on("disconnect",()=>{fs.writeFileSync("stopped","ok"); process.exit(0)});
    fs.writeFileSync("agent",process.env.MOHEN_ENABLE_CODEX);
    process.send({type:"ready",origin:"http://127.0.0.1:5190"});
    process.send({type:"ready",origin:${JSON.stringify(STUDIO_ORIGIN)}});
  `,
    true,
  );
  assert.equal(await owner.ready, STUDIO_ORIGIN);
  assert.equal(await readFile(join(dir, "agent"), "utf8"), "1");
  await owner.stop();
  assert.equal(await readFile(join(dir, "stopped"), "utf8"), "ok");
  assert.equal((await owner.exited).code, 0);
});
test("Agent is off by default, occupied port is explicit and never reused", async (t) => {
  const { owner, dir } = await fixture(
    t,
    `
    const fs=require("node:fs");
    fs.writeFileSync("agent",process.env.MOHEN_ENABLE_CODEX);
    process.on("disconnect",()=>process.exit(1));
    process.send({type:"startup-error",message:"port-in-use"});
  `,
  );
  await assert.rejects(owner.ready, /5191 已被占用/);
  assert.equal(await readFile(join(dir, "agent"), "utf8"), "0");
  await owner.stop();
});
test("a different loopback origin is not a readiness handshake", async (t) => {
  const { owner } = await fixture(
    t,
    `
    process.on("disconnect",()=>process.exit(0));
    process.send({type:"ready",origin:"http://127.0.0.1:7777"});
  `,
  );
  await assert.rejects(owner.ready, /启动超时/);
  await owner.stop();
});
