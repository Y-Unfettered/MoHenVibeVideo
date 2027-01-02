/** Run only against the disposable V22 QA fixture and isolated local server. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { resolveChromeExecutable } from "./chrome-executable.mjs";
const id = process.env.STUDIO_PROJECT_ID,
  root = process.env.STUDIO_QA_PROJECTS_DIR,
  base = process.env.STUDIO_URL,
  name = "V22 PORTABLE SEGMENT " + Date.now();
assert.equal(process.env.STUDIO_QA_DISPOSABLE, "1");
assert.equal(id, "v22-migration-proof");
assert.ok(root);
assert.ok(base && /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]+$/.test(base));
assert.equal(
  (await readFile(join(root, id, ".env"), "utf8")).trim(),
  "SYNTHETIC_PRIVATE_MARKER_NOT_A_REAL_SECRET",
);
const before = new Set(await readdir(root));
const out = await mkdtemp(join(tmpdir(), "mohen-segment-portability-"));
console.log("Evidence", out);
const hash = (b) => createHash("sha256").update(b).digest("hex");
const browser = await puppeteer.launch({
  executablePath: resolveChromeExecutable(),
  headless: true,
  args: ["--disable-gpu", "--no-first-run"],
});
let page;
const errors = [];
async function open(route) {
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.setViewport({ width: 1440, height: 900 });
  await p.goto(base + "/" + route, { waitUntil: "domcontentloaded", timeout: 120000 });
  return p;
}
async function eventually(f, timeout = 30000) {
  let last;
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      last = await f();
      if (last) return last;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw Error("condition timed out " + String(last));
}
async function clickLike(sel, fragment) {
  for (const el of await page.$$(sel)) {
    if ((await el.evaluate((e) => e.textContent)).includes(fragment)) {
      await page.waitForFunction(
        (el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return hit === el || el.contains(hit);
        },
        { timeout: 15000 },
        el,
      );
      await el.click();
      return;
    }
  }
  throw Error("missing " + fragment);
}
try {
  page = await open("#project/" + id);
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll(".mh-segment-chip")].some((el) =>
        el.textContent.includes("SceneB"),
      ),
    { timeout: 90000 },
  );
  await page.waitForFunction(() => document.querySelector(".mh-segment-create")?.hidden === true);
  await page.screenshot({ path: join(out, "collapsed-native-timeline.png") });
  await clickLike(".mh-segment-chip", "SceneB");
  await page.waitForFunction(() => document.querySelector(".mh-segment-create")?.hidden === false, {
    timeout: 30000,
  });
  const input = await page.waitForSelector('input[aria-label="\u65b0\u5206\u6bb5\u540d\u79f0"]', {
    visible: true,
  });
  await input.click();
  await input.type(name);
  await clickLike(
    ".mh-segment-create button",
    "\u4ece\u9009\u4e2d\u7247\u6bb5/\u8303\u56f4\u65b0\u5efa",
  );
  const sidecar = join(root, id, "mohen-segments.json");
  const raw = await eventually(async () => {
    const b = await readFile(sidecar, "utf8");
    return b.includes(name) ? b : false;
  });
  const data = JSON.parse(raw);
  const segment = data.segments.find((s) => s.name === name);
  assert.equal(segment.start, 3);
  assert.equal(segment.end, 6);
  assert.equal(data.activeSegmentId, segment.id);
  assert.ok(!raw.includes("jobId") && !raw.includes("progress"));
  await page.screenshot({ path: join(out, "original-segment.png") });
  await page.close();
  page = await open("#home/projects");
  const client = await page.createCDPSession();
  await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: out });
  const exportWait = page.waitForResponse((r) =>
    r.url().endsWith("/project-transfer/" + encodeURIComponent(id) + "/export"),
  );
  const exportSel = 'button[aria-label="\u5bfc\u51fa\u5de5\u7a0b\uff1a' + id + '"]';
  await page.waitForSelector(exportSel, { visible: true, timeout: 45000 });
  await page.click(exportSel);
  assert.equal((await exportWait).status(), 200);
  const archive = join(out, id + ".mohen-project");
  await eventually(async () => (await stat(archive)).size > 12);
  const bytes = await readFile(archive);
  const hdr = JSON.parse(bytes.subarray(12, 12 + bytes.readUInt32BE(8)).toString());
  assert.ok(hdr.files.some((f) => f.path === "mohen-segments.json"));
  const inputFile = await page.waitForSelector(
    'input[aria-label="\u9009\u62e9\u5de5\u7a0b\u5305"]',
  );
  const imported = page.waitForResponse((r) => r.url().endsWith("/mohen/project-transfer/import"));
  await inputFile.uploadFile(archive);
  assert.equal((await imported).status(), 201);
  const newId = await eventually(async () => {
    const a = (await readdir(root)).filter((n) => n.startsWith(id + "-import-") && !before.has(n));
    return a.length === 1 ? a[0] : false;
  });
  const newRaw = await readFile(join(root, newId, "mohen-segments.json"), "utf8");
  assert.equal(hash(newRaw), hash(raw));
  await page.close();
  page = await open("#project/" + newId);
  await page.waitForFunction(
    (name) =>
      [...document.querySelectorAll(".mh-segment-chip")].some((el) =>
        el.textContent.includes(name),
      ),
    { timeout: 90000 },
    name,
  );
  await page.waitForFunction(
    (name) =>
      [...document.querySelectorAll(".mh-segment-chip.active")].some((el) =>
        el.textContent.includes(name),
      ),
    { timeout: 30000 },
    name,
  );
  await page.waitForSelector(".timeline-clip", { timeout: 90000 });
  await eventually(async () => {
    const f = page.frames().find((frame) => frame.url().includes("/preview?"));
    return f && (await f.evaluate(() => document.body.innerText.includes("RANGE TEST A")));
  }, 90000);
  await page.screenshot({ path: join(out, "imported-segment-restored.png") });
  assert.deepEqual(errors, []);
  const result = {
    newId,
    archiveBytes: bytes.length,
    sidecarSha256: hash(raw),
    selectedSegment: segment,
    activeRestored: true,
    errors,
  };
  await writeFile(join(out, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  await page?.screenshot({ path: join(out, "error.png") }).catch(() => {});
  await writeFile(
    join(out, "error.json"),
    JSON.stringify(
      {
        error: String(e),
        body: await page?.evaluate(() => document.body.innerText).catch(() => ""),
        errors,
      },
      null,
      2,
    ),
  );
  throw e;
} finally {
  await browser.close();
}
