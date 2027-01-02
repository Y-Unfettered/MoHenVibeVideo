/** Actual Windows Chromium segment test. Run against the disposable six-second V22 migration proof fixture only. No real model calls. */
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { resolveChromeExecutable } from "./chrome-executable.mjs";
const id = process.env.STUDIO_PROJECT_ID;
const base = process.env.STUDIO_URL;
assert.equal(process.env.STUDIO_QA_DISPOSABLE, "1", "Use only an isolated synthetic workspace");
assert.ok(
  id && /^v22-migration-proof(?:-import-[a-f0-9]+)?$/.test(id),
  "Synthetic fixture ID only",
);
assert.ok(
  base && /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]+$/.test(base),
  "Explicit local test server only",
);
const out = await mkdtemp(join(tmpdir(), "mohen-segment-render-"));
console.log("Evidence:", out);
const browser = await puppeteer.launch({
  executablePath: resolveChromeExecutable(),
  headless: true,
  args: ["--disable-gpu", "--no-first-run"],
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(base + "/#project/" + id, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForSelector(".mh-segment-bar", { timeout: 90000 });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll(".mh-segment-chip")].some((el) =>
        el.textContent.includes("SceneB"),
      ),
    { timeout: 90000 },
  );
  const chips = await page.$$(".mh-segment-chip");
  let second;
  for (const chip of chips) {
    if ((await chip.evaluate((el) => el.textContent)).includes("SceneB")) second = chip;
  }
  assert.ok(second, "Scene B segment available");
  await second.click();
  await page.waitForSelector(".mh-segment-active", { timeout: 30000 });
  await page.screenshot({ path: join(out, "segment-selected.png") });
  const button = async (label) => {
    let found;
    for (const b of await page.$$(".mh-segment-actions button")) {
      if ((await b.evaluate((el) => el.textContent.trim())) === label) found = b;
    }
    assert.ok(found, "button " + label);
    return found;
  };
  const capture = page.waitForResponse(
    (resp) =>
      resp.url().endsWith("/projects/" + id + "/render") && resp.request().method() === "POST",
    { timeout: 45000 },
  );
  await (await button("\u5bfc\u51fa\u533a\u95f4 MP4")).click();
  const resp = await capture;
  const request = JSON.parse(resp.request().postData());
  console.log("Render request", JSON.stringify(request), "status", resp.status());
  assert.equal(request.start, 3);
  assert.equal(request.end, 6);
  assert.equal(request.composition, undefined);
  assert.equal(resp.status(), 200);
  const result = await resp.json();
  assert.ok(result.jobId);
  console.log("job", result.jobId);
  await page.waitForFunction(
    () =>
      document
        .querySelector(".mh-segment-active .mh-segment-status")
        ?.getAttribute("data-status") === "complete" ||
      document
        .querySelector(".mh-segment-active .mh-segment-status")
        ?.getAttribute("data-status") === "failed",
    { timeout: 180000 },
  );
  const status = await page.$eval(".mh-segment-active .mh-segment-status", (el) =>
    el.getAttribute("data-status"),
  );
  await page.screenshot({ path: join(out, "segment-terminal.png") });
  const body = await page.evaluate(() => document.body.innerText);
  console.log("Terminal", status, body.slice(-850));
  assert.equal(status, "complete");
  const view = await fetch(base + "/api/render/" + encodeURIComponent(result.jobId) + "/view");
  assert.equal(view.status, 200);
  const bytes = Buffer.from(await view.arrayBuffer());
  await writeFile(join(out, "segment.mp4"), bytes);
  assert.ok(bytes.length > 1000);
  await writeFile(
    join(out, "result.json"),
    JSON.stringify({ request, jobId: result.jobId, status, bytes: bytes.length, errors }, null, 2),
  );
  assert.deepEqual(errors, []);
  console.log("PASS", bytes.length);
} catch (e) {
  await page.screenshot({ path: join(out, "error.png") }).catch(() => {});
  await writeFile(
    join(out, "error.json"),
    JSON.stringify(
      {
        error: String(e),
        url: page.url(),
        body: await page.evaluate(() => document.body.innerText).catch(() => ""),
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
