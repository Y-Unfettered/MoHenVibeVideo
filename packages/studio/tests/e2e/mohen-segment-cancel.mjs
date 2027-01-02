/** Actual Windows Chromium segment test. Run against the disposable six-second V22 migration proof fixture only. No real model calls. */
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { resolveChromeExecutable } from "./chrome-executable.mjs";
const id = process.env.STUDIO_PROJECT_ID,
  base = process.env.STUDIO_URL;
assert.equal(process.env.STUDIO_QA_DISPOSABLE, "1", "Use only an isolated synthetic workspace");
assert.ok(
  id && /^v22-migration-proof(?:-import-[a-f0-9]+)?$/.test(id),
  "Synthetic fixture ID only",
);
assert.ok(
  base && /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]+$/.test(base),
  "Explicit local test server only",
);
const out = await mkdtemp(join(tmpdir(), "mohen-segment-cancel-"));
console.log("Evidence", out);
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
  await page.goto(base + "/#project/" + id, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll(".mh-segment-chip")].some((e) =>
        e.textContent.includes("SceneA"),
      ),
    { timeout: 90000 },
  );
  for (const chip of await page.$$(".mh-segment-chip"))
    if ((await chip.evaluate((e) => e.textContent)).includes("SceneA")) {
      await chip.click();
      break;
    }
  await page.waitForSelector(".mh-segment-actions");
  async function click(label) {
    for (const b of await page.$$(".mh-segment-actions button")) {
      if ((await b.evaluate((el) => el.textContent.trim())) === label) {
        await page.waitForFunction(
          (el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return hit === el || el.contains(hit);
          },
          { timeout: 15000 },
          b,
        );
        await b.click();
        return;
      }
    }
    throw Error("button not found " + label);
  }
  await click("\u5f15\u7528\u5230 AI \u8f93\u5165");
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll(".mohen-pending")].some((e) =>
        e.textContent.includes("SceneA"),
      ),
    { timeout: 30000 },
  );
  await page.screenshot({ path: join(out, "segment-ai-reference.png") });
  const started = page.waitForResponse(
    (r) => r.url().endsWith("/projects/" + id + "/render") && r.request().method() === "POST",
  );
  await click("\u5bfc\u51fa\u533a\u95f4 MP4");
  const r = await started;
  assert.equal(r.status(), 200);
  const { jobId } = await r.json();
  const body = JSON.parse(r.request().postData());
  assert.equal(body.start, 0);
  assert.equal(body.end, 3);
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".mh-segment-actions button")].some(
      (b) => b.textContent.trim() === "\u53d6\u6d88\u5bfc\u51fa",
    ),
  );
  const cancelled = page.waitForResponse(
    (r) => r.url().endsWith("/render/" + jobId + "/cancel") && r.request().method() === "POST",
  );
  await click("\u53d6\u6d88\u5bfc\u51fa");
  const cancel = await cancelled;
  assert.ok(cancel.ok());
  const progress = await fetch(base + "/api/render/" + jobId + "/progress", {
    signal: AbortSignal.timeout(30000),
  });
  const reader = progress.body.getReader();
  let s = "";
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      s += new TextDecoder().decode(item.value);
      if (
        s.includes('"status":"cancelled"') ||
        s.includes('"status":"complete"') ||
        s.includes('"status":"failed"')
      )
        break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  console.log("server SSE", s.slice(-500));
  assert.match(s, /"status":"cancelled"/);
  const view = await fetch(base + "/api/render/" + jobId + "/view");
  assert.notEqual(view.status, 200);
  await page.screenshot({ path: join(out, "segment-cancelled.png") });
  const result = {
    jobId,
    body,
    cancelStatus: cancel.status(),
    viewStatus: view.status,
    serverCancelled: true,
    aiReferenceVisible: true,
    errors,
  };
  await writeFile(join(out, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  assert.deepEqual(errors, []);
} catch (e) {
  await page.screenshot({ path: join(out, "error.png") }).catch(() => {});
  await writeFile(
    join(out, "error.json"),
    JSON.stringify(
      {
        error: String(e),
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
