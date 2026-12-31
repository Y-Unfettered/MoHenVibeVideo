import assert from "node:assert/strict";
import { test } from "node:test";
import {
  STUDIO_ORIGIN,
  STUDIO_URL,
  mayNavigate,
  mayGrantPermission,
  windowOptions,
} from "./policy.mjs";

test("native title bar overlay retains OS window controls and uses a sandboxed renderer", () => {
  const options = windowOptions("win32");
  assert.equal(options.titleBarStyle, "hidden");
  assert.equal(options.backgroundColor, "#111316");
  assert.deepEqual(options.titleBarOverlay, {
    height: 40,
    color: "#1b2024",
    symbolColor: "#d5d9dc",
  });
  for (const key of ["resizable", "minimizable", "maximizable", "closable"])
    assert.equal(options[key], true);
  assert.deepEqual(options.webPreferences, {
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    navigateOnDragDrop: false,
  });
  assert.equal(windowOptions("darwin").titleBarOverlay, true);
});
test("only owned Studio root can navigate; same-origin project and blank frames remain usable", () => {
  assert.equal(mayNavigate(STUDIO_URL + "#project=test", true), true);
  assert.equal(mayNavigate(STUDIO_ORIGIN + "/api/projects/test/preview", true), false);
  assert.equal(mayNavigate(STUDIO_ORIGIN + "/api/projects/test/preview", false), true);
  assert.equal(mayNavigate("about:blank", false), true);
  assert.equal(mayNavigate("about:srcdoc", false), true);
  assert.equal(mayNavigate("blob:" + STUDIO_ORIGIN + "/test", false), true);
  for (const url of [
    "https://example.com",
    "http://localhost:5191/",
    "http://127.0.0.1:5190/",
    "http://127.0.0.1:5191@evil.example/",
    "file:///tmp/a",
    "javascript:alert(1)",
    "https://127.0.0.1:5191/",
    "data:text/html,a",
    "about:blank",
  ]) {
    assert.equal(mayNavigate(url, true), false, url);
    if (url !== "about:blank") assert.equal(mayNavigate(url, false), false, url);
  }
});
test("only sanitized clipboard writes and fullscreen on the trusted top-level Studio are granted", () => {
  for (const permission of [
    "display-capture",
    "media",
    "clipboard-read",
    "fileSystem",
    "openExternal",
    "serial",
    "usb",
  ]) {
    assert.equal(mayGrantPermission(permission, STUDIO_URL, true), false);
  }
  assert.equal(mayGrantPermission("clipboard-sanitized-write", STUDIO_URL, true), true);
  assert.equal(mayGrantPermission("fullscreen", STUDIO_URL, true), true);
  assert.equal(mayGrantPermission("clipboard-sanitized-write", STUDIO_URL, false), false);
  assert.equal(
    mayGrantPermission("fullscreen", STUDIO_ORIGIN + "/api/projects/test/preview", true),
    false,
  );
  assert.equal(mayGrantPermission("clipboard-sanitized-write", "https://example.com", true), false);
});
