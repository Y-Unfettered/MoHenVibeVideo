import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { createWorkbenchRecording } from "./workbench-recording.mjs";
import { mayGrantPermission, STUDIO_URL } from "./policy.mjs";

const projectURL = (name) => STUDIO_URL + "#project/" + encodeURIComponent(name);
const tick = () => new Promise((resolve) => setImmediate(resolve));

function fixture(t) {
  let url = projectURL("测试项目");
  let clock = 0;
  let answer;
  let confirmations = 0;
  let captured = 0;
  let abortSignal;
  let captureOverride;
  let resize;
  const frame = { url, detached: false };
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: frame,
    isDestroyed: () => false,
    getURL: () => url,
    capturePage: (...args) => {
      captured++;
      assert.deepEqual(args, [undefined, { stayHidden: true, stayAwake: false }]);
      if (captureOverride) return captureOverride;
      const image = {
        isEmpty: () => false,
        getSize: () => ({ width: 2560, height: 1440 }),
        resize: (options) => {
          resize = options;
          return {
            getSize: () => ({ width: 1280, height: 720 }),
            toJPEG: () => Buffer.from([1, 2, 3]),
          };
        },
      };
      return Promise.resolve(image);
    },
  });
  const window = {
    webContents: contents,
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isFocused: () => true,
    getContentSize: () => [1440, 900],
  };
  const event = { sender: contents, senderFrame: frame };
  const controller = createWorkbenchRecording({
    getWindow: () => window,
    confirm: (_window, signal) => {
      confirmations++;
      abortSignal = signal;
      return new Promise((resolve) => {
        answer = resolve;
      });
    },
    now: () => clock,
  });
  controller.attach(contents);
  t.after(() => controller.shutdown());
  return {
    controller,
    contents,
    window,
    frame,
    event,
    get confirmations() {
      return confirmations;
    },
    get captured() {
      return captured;
    },
    get resize() {
      return resize;
    },
    get abortSignal() {
      return abortSignal;
    },
    accept(value) {
      answer(value);
    },
    nextTime() {
      clock += 100;
    },
    advance(ms) {
      clock += ms;
    },
    override(value) {
      captureOverride = value;
    },
    navigate(next, documentChanged = false) {
      url = next;
      frame.url = next;
      contents.emit("did-start-navigation", {
        url,
        isMainFrame: true,
        isSameDocument: !documentChanged,
      });
    },
  };
}

test("raw system/camera capture remains denied even for trusted Studio main frame", () => {
  for (const permission of ["display-capture", "media", "openExternal"]) {
    assert.equal(mayGrantPermission(permission, STUDIO_URL, true), false);
  }
});

test("only native consent grants the owned WebContents; no arbitrary source or file", async (t) => {
  const f = fixture(t);
  const req = f.controller.start(f.event);
  assert.equal(req.status, "pending");
  await tick();
  assert.equal(f.confirmations, 1);
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "pending");
  assert.equal(f.captured, 0);
  f.accept(true);
  await tick();
  const output = await f.controller.nextFrame(f.event, req.token);
  assert.deepEqual(output, {
    status: "frame",
    width: 1280,
    height: 720,
    bytes: new Uint8Array([1, 2, 3]),
  });
  assert.deepEqual(f.resize, { width: 1280, height: 720, quality: "good" });
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "waiting");
  assert.equal(f.captured, 1);
  assert.equal(f.controller.start(f.event).status, "denied");
  assert.equal(f.controller.stop(f.event, req.token).status, "stopped");
  f.nextTime();
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "denied");
  assert.equal(f.captured, 1);
});

test("foreign contents, hostile subframe, home shell, hidden window and fake token are all denied", async (t) => {
  const f = fixture(t);
  for (const event of [
    { sender: {}, senderFrame: f.frame },
    { sender: f.contents, senderFrame: { url: f.frame.url, detached: false } },
    { sender: f.contents, senderFrame: null },
  ])
    assert.equal(f.controller.start(event).status, "denied");
  f.navigate("https://example.com/#project/test");
  assert.equal(f.controller.start(f.event).status, "denied");
  f.navigate(STUDIO_URL);
  assert.equal(f.controller.start(f.event).status, "denied");
  f.navigate(projectURL("测试项目"));
  f.window.isVisible = () => false;
  assert.equal(f.controller.start(f.event).status, "denied");
  f.window.isVisible = () => true;
  const valid = f.controller.start(f.event);
  await tick();
  f.accept(true);
  await tick();
  assert.equal((await f.controller.nextFrame(f.event, "fake-token")).status, "denied");
  assert.equal(f.controller.stop(f.event, "fake-token").status, "denied");
  assert.equal(
    (await f.controller.nextFrame({ sender: {}, senderFrame: f.frame }, valid.token)).status,
    "denied",
  );
  assert.equal(f.captured, 0);
  assert.equal((await f.controller.nextFrame(f.event, valid.token)).status, "frame");
});

test("cancel, deny, navigation, and destroyed frame invalidate consent and stale replies", async (t) => {
  const f = fixture(t);
  let req = f.controller.start(f.event);
  await tick();
  assert.equal(f.controller.start(f.event).status, "denied");
  assert.equal(f.controller.stop(f.event, req.token).status, "stopped");
  assert.equal(f.abortSignal.aborted, true);
  f.accept(true);
  await tick();
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "denied");
  f.advance(4000);
  req = f.controller.start(f.event);
  await tick();
  f.accept(false);
  await tick();
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "denied");
  assert.equal(f.confirmations, 2);
  f.advance(4000);
  req = f.controller.start(f.event);
  await tick();
  f.navigate(projectURL("另一个项目"));
  assert.equal(f.abortSignal.aborted, true);
  f.accept(true);
  await tick();
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "denied");
  f.advance(4000);
  req = f.controller.start(f.event);
  await tick();
  f.contents.emit("destroyed");
  assert.equal(f.abortSignal.aborted, true);
  f.accept(true);
  await tick();
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "denied");
  assert.equal(f.captured, 0);
});

test("navigation while capture is outstanding never forwards the stale screenshot", async (t) => {
  const f = fixture(t);
  const req = f.controller.start(f.event);
  await tick();
  f.accept(true);
  await tick();
  let resolve;
  f.override(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const pending = f.controller.nextFrame(f.event, req.token);
  assert.equal(f.captured, 1);
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "waiting");
  f.navigate(projectURL("另一个项目"));
  assert.equal(f.controller.start(f.event).status, "denied");
  resolve({
    isEmpty: () => false,
    getSize: () => ({ width: 10, height: 10 }),
    toJPEG: () => Buffer.from([1]),
  });
  assert.equal((await pending).status, "denied");
  assert.equal(f.captured, 1);
});

test("normal close asks the active recorder to finish, keeps the session until stop/save, then releases it", async (t) => {
  const f = fixture(t);
  const req = f.controller.start(f.event);
  await tick();
  f.accept(true);
  await tick();
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "frame");
  assert.equal(f.controller.hasSession(f.contents), true);
  assert.equal(f.controller.requestStopForClose(f.contents), true);
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "denied");
  assert.equal(f.controller.hasSession(f.contents), true);
  f.navigate(STUDIO_URL); // cleanup may arrive after returning home
  assert.equal(f.controller.stop(f.event, "fake-token").status, "denied");
  assert.equal(f.controller.stop(f.event, req.token).status, "stopped");
  assert.equal(f.controller.hasSession(f.contents), false);
});

test("consent and inactive sessions expire without any capture or new prompt", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  let req = f.controller.start(f.event);
  await tick();
  t.mock.timers.tick(30_000);
  assert.equal(f.abortSignal.aborted, true);
  f.accept(true);
  await tick();
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "denied");
  assert.equal(f.captured, 0);
  f.advance(4000);
  req = f.controller.start(f.event);
  await tick();
  f.accept(true);
  await tick();
  t.mock.timers.tick(20_000);
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "denied");
  assert.equal(f.confirmations, 2);
  assert.equal(f.captured, 0);
});

test("cancelled native consent has a four-second cooldown; a completed recording does not", async (t) => {
  const f = fixture(t);
  let req = f.controller.start(f.event);
  await tick();
  f.accept(false);
  await tick();
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "denied");
  for (let i = 0; i < 5; i++) assert.equal(f.controller.start(f.event).status, "denied");
  f.advance(3999);
  assert.equal(f.controller.start(f.event).status, "denied");
  await tick();
  assert.equal(f.confirmations, 1);
  f.advance(1);
  req = f.controller.start(f.event);
  assert.equal(req.status, "pending");
  await tick();
  f.accept(true);
  await tick();
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "frame");
  assert.equal(f.controller.stop(f.event, req.token).status, "stopped");
  assert.equal(f.controller.start(f.event).status, "pending");
});

test("recording download handoff protects the short anchor-to-native-download gap", async (t) => {
  const f = fixture(t);
  assert.equal(f.controller.expectedDownload(undefined), false);
  const req = f.controller.start(f.event);
  await tick();
  f.accept(true);
  await tick();
  assert.equal(f.controller.expectedDownload(f.contents), false);
  assert.equal((await f.controller.nextFrame(f.event, req.token)).status, "frame");
  assert.equal(f.controller.expectedDownload(f.contents), true);
  assert.equal(f.controller.stop(f.event, req.token).status, "stopped");
  assert.equal(f.controller.hasSession(f.contents), false);
  assert.equal(f.controller.downloadHandoffPending(f.contents), true);
  assert.equal(f.controller.expectedDownload({}), false);
  f.advance(3999);
  assert.equal(f.controller.downloadHandoffPending(f.contents), true);
  f.controller.downloadStarted(f.contents);
  assert.equal(f.controller.downloadHandoffPending(f.contents), false);
});
