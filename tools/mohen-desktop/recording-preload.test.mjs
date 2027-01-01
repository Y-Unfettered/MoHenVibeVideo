import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { RECORDING_CHANNELS } from "./workbench-recording.mjs";

test("sandboxed preload exposes only three fixed recording operations", async () => {
  let bridge, agentAccess;
  const calls = [];
  runInNewContext(readFileSync(new URL("./recording-preload.cjs", import.meta.url), "utf8"), {
    require(name) {
      assert.equal(name, "electron");
      return {
        contextBridge: {
          exposeInMainWorld(key, api) {
            if (key === "mohenWorkbenchRecording") bridge = api;
            else if (key === "mohenDesktopAgentAccess") agentAccess = api;
            else assert.fail("Unexpected bridge: " + key);
          },
        },
        ipcRenderer: {
          invoke(...args) {
            calls.push(args);
            return Promise.resolve({ status: "pending" });
          },
        },
      };
    },
  });
  assert.deepEqual(Object.keys(agentAccess), ["authorizeFull", "revokeFull"]);
  assert.equal(Object.isFrozen(agentAccess), true);
  assert.deepEqual(Object.keys(bridge), ["start", "nextFrame", "stop"]);
  assert.equal(Object.isFrozen(bridge), true);
  const token = "7a1bdbab-b21a-4ec4-aef0-e0afd37814be";
  await bridge.start({ sourceId: "screen:0:0", path: "C:/other" });
  await bridge.nextFrame(token, "screen:0:0");
  await bridge.stop(token, "C:/other");
  await bridge.nextFrame({ source: "screen:0:0" });
  await bridge.stop("not-a-token");
  assert.deepEqual(calls, [
    [RECORDING_CHANNELS.start],
    [RECORDING_CHANNELS.nextFrame, token],
    [RECORDING_CHANNELS.stop, token],
  ]);
});
