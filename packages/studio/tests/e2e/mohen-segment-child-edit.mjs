/** Native drill-down, local-clock guard, edit and master restore on a disposable project. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { resolveChromeExecutable } from "./chrome-executable.mjs";
const id = process.env.STUDIO_PROJECT_ID;
const root = process.env.STUDIO_QA_PROJECTS_DIR;
const base = process.env.STUDIO_URL;
assert.equal(process.env.STUDIO_QA_DISPOSABLE, "1");
assert.equal(id, "v22-migration-proof");
assert.ok(root && base && /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]+$/.test(base));
const dir = join(root, id);
assert.equal(
  (await readFile(join(dir, ".env"), "utf8")).trim(),
  "SYNTHETIC_PRIVATE_MARKER_NOT_A_REAL_SECRET",
);
const masterBefore = await readFile(join(dir, "index.html"), "utf8");
const aBefore = await readFile(join(dir, "compositions/a.html"), "utf8");
const bBefore = await readFile(join(dir, "compositions/b.html"), "utf8");
assert.ok(bBefore.includes("RANGE TEST B"));
const out = await mkdtemp(join(tmpdir(), "mohen-segment-child-"));
console.log("Evidence", out);
const browser = await puppeteer.launch({
  executablePath: resolveChromeExecutable(),
  headless: true,
  args: ["--disable-gpu", "--no-first-run"],
});
const page = await browser.newPage();
page.setDefaultTimeout(90000);
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
async function wait(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const r = await fn();
      if (r) return r;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw Error("condition timed out");
}
async function clickLike(selector, value) {
  const el = await wait(async () => {
    for (const candidate of await page.$$(selector)) {
      if (
        await candidate.evaluate(
          (e, value) =>
            e.textContent.includes(value) && !e.disabled && e.getBoundingClientRect().width > 0,
          value,
        )
      )
        return candidate;
    }
    return false;
  });
  await el.click();
}
async function shownChild() {
  for (const f of page.frames()) {
    if (f.isDetached() || !f.url().includes("/preview")) continue;
    if (
      await f
        .evaluate(() => !!document.querySelector("#b-title") && !document.querySelector("#a-title"))
        .catch(() => false)
    )
      return f;
  }
  return false;
}
try {
  await page.goto(base + "/#project/" + id, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelector("hyperframes-player")?.painted === true);
  await wait(() => page.$(".mh-segment-chip"));
  await clickLike(".mh-segment-chip", "SceneB");
  await page.waitForFunction(() =>
    document.querySelector(".mh-segment-global")?.textContent.includes("00:03"),
  );
  await clickLike(".mh-segment-actions button", "进入子合成编辑");
  await page.waitForFunction(() =>
    document.querySelector(".mh-segment-global")?.textContent.includes("子合成局部"),
  );
  await wait(shownChild, 90000);
  await page.waitForFunction(() => document.querySelector("hyperframes-player")?.painted === true);
  const boundary = await page.evaluate(() => ({
    clock: document.querySelector(".mh-segment-global")?.textContent,
    disabled: [...document.querySelectorAll(".mh-segment-create button,.mh-segment-actions button")]
      .filter((b) =>
        ["按时间码新建", "导出区间 MP4", "定位起点", "区间循环播放"].some((t) =>
          b.textContent.includes(t),
        ),
      )
      .map((b) => ({ text: b.textContent.trim(), disabled: b.disabled })),
  }));
  assert.ok(boundary.clock.includes("compositions/b.html"));
  assert.ok(boundary.disabled.length >= 4 && boundary.disabled.every((b) => b.disabled));
  await page.screenshot({ path: join(out, "child-local-guard.png") });
  const child = await wait(shownChild);
  const point = await child.evaluate(() => {
    const b = document.querySelector("#b-title").getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, width: innerWidth };
  });
  const iframe = await page.evaluateHandle(() =>
    document.querySelector("hyperframes-player").shadowRoot.querySelector("iframe"),
  );
  const box = await iframe.boundingBox();
  assert.ok(box && point.width > 0);
  const scale = box.width / point.width;
  await page.mouse.click(box.x + point.x * scale, box.y + point.y * scale, { delay: 120 });
  await page.waitForFunction(
    () => new URLSearchParams(location.hash.split("?")[1]).get("selId") === "b-title",
  );
  await page.keyboard.press("Enter");
  await wait(async () => {
    const f = await shownChild();
    return f && (await f.evaluate(() => document.querySelector("#b-title")?.isContentEditable));
  });
  const marker = " QA VERIFIED";
  await page.keyboard.press("End");
  await page.keyboard.type(marker);
  await page.keyboard.press("Enter");
  await wait(
    async () => (await readFile(join(dir, "compositions/b.html"), "utf8")).includes(marker),
    90000,
  );
  assert.equal(await readFile(join(dir, "index.html"), "utf8"), masterBefore);
  assert.equal(await readFile(join(dir, "compositions/a.html"), "utf8"), aBefore);
  await clickLike(".mh-segment-row button", "返回主合成");
  await page.waitForFunction(
    () =>
      document.querySelector(".mh-segment-global")?.textContent.includes("全局") &&
      document.querySelector(".mh-segment-global")?.textContent.includes("00:03"),
  );
  await page.waitForFunction(() => document.querySelector("hyperframes-player")?.painted === true);
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".mh-segment-chip")].some(
      (e) =>
        e.textContent.includes("SceneB") &&
        e.textContent.includes("00:03") &&
        e.textContent.includes("00:06"),
    ),
  );
  await page.screenshot({ path: join(out, "master-global-restored.png") });
  const result = {
    boundary,
    childSaved: true,
    masterUnchanged: true,
    otherChildUnchanged: true,
    restoredClock: await page.$eval(".mh-segment-global", (e) => e.textContent),
    errors,
  };
  assert.deepEqual(errors, []);
  await writeFile(join(out, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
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
