/**
 * Real, non-model MoHen round-trip gate. Run only against a DISPOSABLE local
 * Vite server seeded with the six-second QA fixture and two synthetic chats.
 *
 * STUDIO_URL=http://127.0.0.1:5194 STUDIO_PROJECT_ID=v22-migration-proof \
 * STUDIO_QA_DISPOSABLE=1 STUDIO_QA_PROJECTS_DIR=/path/to/test/projects \
 * node packages/studio/tests/e2e/mohen-project-roundtrip.mjs
 *
 * Keeps the isolated imported project and screenshots as evidence, never
 * overwrites an existing project. No user project or model call is required.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import puppeteer from "puppeteer-core";
import { resolveChromeExecutable } from "./chrome-executable.mjs";

const base = new URL(process.env.STUDIO_URL || "http://invalid.invalid");
const id = process.env.STUDIO_PROJECT_ID;
const projects = resolve(process.env.STUDIO_QA_PROJECTS_DIR || ".");
assert.equal(process.env.STUDIO_QA_DISPOSABLE, "1", "Explicit disposable workspace required");
assert.equal(base.protocol, "http:");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "Loopback host only");
assert.ok(base.port, "Explicit isolated server port required");
assert.ok(id && /^v22-migration-proof(?:-[a-z0-9]+)?$/.test(id), "Synthetic fixture ID required");
assert.ok(process.env.STUDIO_QA_PROJECTS_DIR, "Explicit isolated projects directory required");
const files = [
  "index.html",
  "compositions/a.html",
  "compositions/b.html",
  "assets/calibration.wav",
  "vendor/gsap.min.js",
  "mohen-workspace.json",
];
const marker = "SYNTHETIC_PRIVATE_MARKER_NOT_A_REAL_SECRET";
assert.equal(
  (await readFile(join(projects, id, ".env"), "utf8")).trim(),
  marker,
  "Not the synthetic fixture",
);
const workspace = JSON.parse(await readFile(join(projects, id, "mohen-workspace.json"), "utf8"));
assert.equal(workspace.chats.length, 2, "Expected two synthetic fixture conversations");
const expected = workspace.chats.find((chat) => chat.id === workspace.active)?.messages[0]?.text;
assert.ok(expected, "Expected active synthetic message");
const before = new Set(await readdir(projects));
const output = await mkdtemp(join(tmpdir(), "mohen-e2e-roundtrip-"));
console.log("Evidence:", output);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(check, message, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await pause(150);
  }
  throw new Error(message);
}
const executablePath = resolveChromeExecutable();
assert.ok(executablePath, "Real Chrome executable required");
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ["--disable-gpu", "--no-first-run"],
});
const errors = [];
let importedId;
async function openPage(context, route) {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(new URL(route, base).href, { waitUntil: "domcontentloaded", timeout: 120_000 });
  return page;
}
async function clickAria(page, label) {
  assert.ok(!/["\\]/.test(label), "Safe fixture button label required");
  const selector = 'button[aria-label="' + label + '"]';
  await page.waitForSelector(selector, { visible: true, timeout: 45_000 });
  await page.click(selector);
}
async function checkEditor(page, projectId) {
  await page.waitForFunction((p) => location.hash.includes(p), { timeout: 30_000 }, projectId);
  await page.waitForFunction(
    (message) =>
      document.body.innerText.includes(message) &&
      [...document.querySelectorAll("hyperframes-player")].some((player) =>
        player.shadowRoot?.querySelector("iframe"),
      ),
    { timeout: 90_000 },
    expected,
  );
  await page.waitForSelector(".timeline-clip", { timeout: 90_000 });
}
try {
  const context = browser;
  let page = await openPage(context, "#home/projects");
  const client = await page.createCDPSession();
  await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: output });
  const exportPromise = page.waitForResponse((response) =>
    response.url().endsWith("/project-transfer/" + encodeURIComponent(id) + "/export"),
  );
  await clickAria(page, "导出工程：" + id);
  const exported = await exportPromise;
  assert.equal(exported.status(), 200);
  const download = join(output, id + ".mohen-project");
  await eventually(async () => {
    try {
      return (await stat(download)).size > 12;
    } catch {
      return false;
    }
  }, "Actual browser download did not complete");
  const archive = await readFile(download);
  assert.equal(archive.subarray(0, 8).toString(), "MOHENPK1");
  const headerSize = archive.readUInt32BE(8);
  const manifest = JSON.parse(archive.subarray(12, 12 + headerSize).toString("utf8"));
  for (const name of files)
    assert.ok(
      manifest.files.some((file) => file.path === name),
      name,
    );
  assert.ok(!archive.includes(Buffer.from(marker)), "Synthetic credential marker leaked");
  const input = await page.waitForSelector('input[aria-label="选择工程包"]');
  const importPromise = page.waitForResponse((response) =>
    response.url().endsWith("/mohen/project-transfer/import"),
  );
  await input.uploadFile(download);
  assert.equal((await importPromise).status(), 201);
  // A route transition can evict a DevTools response body; reading the
  // body is not required. Verify the actual new directory.
  importedId = await eventually(async () => {
    const candidates = (await readdir(projects)).filter(
      (name) => name.startsWith(id + "-import-") && !before.has(name),
    );
    if (candidates.length > 1) throw new Error("Ambiguous import");
    return candidates[0];
  }, "New imported project not found");
  for (const name of files) {
    const original = await readFile(join(projects, id, name));
    const copy = await readFile(join(projects, importedId, name));
    assert.equal(hash(copy), hash(original), name + " changed during transfer");
  }
  assert.ok(!(await readdir(join(projects, importedId))).includes(".env"));
  await page.close();
  page = await openPage(context, "#home/projects");
  await clickAria(page, "打开项目：" + importedId);
  try {
    await checkEditor(page, importedId);
  } catch (error) {
    await page.screenshot({ path: join(output, "editor-timeout.png") });
    await writeFile(
      join(output, "editor-timeout.json"),
      JSON.stringify(
        {
          url: page.url(),
          expected,
          body: await page.evaluate(() => document.body.innerText),
          frames: page.frames().map((frame) => frame.url()),
          errors,
        },
        null,
        2,
      ),
    );
    throw error;
  }
  await page.screenshot({ path: join(output, "imported-editor.png") });
  const other = await openPage(context, "#project/" + encodeURIComponent(importedId));
  await checkEditor(other, importedId);
  const draft = "V22_SYNTHETIC_CROSS_WINDOW_DRAFT";
  const composer = await page.waitForSelector("textarea");
  await composer.focus();
  await page.keyboard.type(draft);
  const importedWorkspace = join(projects, importedId, "mohen-workspace.json");
  await eventually(async () => {
    const data = JSON.parse(await readFile(importedWorkspace, "utf8"));
    return data.chats.find((chat) => chat.id === data.active)?.draft === draft;
  }, "Draft did not persist");
  await other.waitForFunction(
    (value) =>
      [...document.querySelectorAll("textarea")].some((textarea) => textarea.value === value),
    { timeout: 30_000 },
    draft,
  );
  await other.reload({ waitUntil: "domcontentloaded" });
  await other.waitForFunction(
    (value) =>
      [...document.querySelectorAll("textarea")].some((textarea) => textarea.value === value),
    { timeout: 60_000 },
    draft,
  );
  await other.screenshot({ path: join(output, "cross-window-restored.png") });
  assert.deepEqual(errors, [], "Unexpected browser pageerror");
  const result = {
    importedId,
    archiveBytes: archive.length,
    archiveSha256: hash(archive),
    matchedFiles: files,
    draftPersisted: true,
    liveOtherWindow: true,
    reloadRestored: true,
  };
  await writeFile(join(output, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
