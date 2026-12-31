import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { createRecordingDownloads } from "./recording-downloads.mjs";
import { STUDIO_URL, STUDIO_ORIGIN } from "./policy.mjs";

test("only owned workbench recording blobs stay pending until Electron download done", () => {
  let incomplete = 0;
  const contents = { isDestroyed: () => false, getURL: () => STUDIO_URL + "#project/test" };
  const win = { isDestroyed: () => false, webContents: contents };
  const observer = createRecordingDownloads({
    getWindow: () => win,
    onIncomplete: () => incomplete++,
  });
  const file = "测试项目-制作过程-2026-12-31T13-40-00-000Z.webm";
  const blob = "blob:" + STUDIO_ORIGIN + "/1850ad29-4d30-4a3d-b10b-e38bd6fe241f";
  const item = (url = blob, name = file) =>
    Object.assign(new EventEmitter(), { getURL: () => url, getFilename: () => name });
  assert.equal(observer.observe(item(), {}), false);
  assert.equal(observer.observe(item("https://example.com/video.webm"), contents), false);
  assert.equal(observer.observe(item("blob:https://example.com/abc"), contents), false);
  assert.equal(observer.observe(item(blob, "normal.webm"), contents), false);
  assert.equal(observer.observe(item(blob, file + ".exe"), contents), false);
  const download = item();
  assert.equal(observer.observe(download, contents), true);
  assert.equal(observer.hasPending(contents), true);
  assert.equal(observer.hasPending({}), false);
  download.emit("done", {}, "completed");
  assert.equal(observer.hasPending(contents), false);
  assert.equal(incomplete, 0);
  const interrupted = item();
  observer.observe(interrupted, contents);
  interrupted.emit("done", {}, "interrupted");
  assert.equal(observer.hasPending(contents), false);
  assert.equal(incomplete, 1);
});
