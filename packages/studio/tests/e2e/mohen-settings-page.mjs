/** Routed settings UI acceptance in a disposable Studio. Provider requests are
 * stubbed to avoid reading accounts, validating keys or consuming models. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import puppeteer from "puppeteer-core";
import { resolveChromeExecutable } from "./chrome-executable.mjs";

const base = process.env.STUDIO_URL;
const id = process.env.STUDIO_PROJECT_ID;
const root = process.env.STUDIO_QA_PROJECTS_DIR;
assert.equal(process.env.STUDIO_QA_DISPOSABLE, "1");
assert.ok(base && /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]+$/.test(base));
assert.equal(id, "v22-migration-proof");
assert.equal(
  (await readFile(join(root, id, ".env"), "utf8")).trim(),
  "SYNTHETIC_PRIVATE_MARKER_NOT_A_REAL_SECRET",
);
const out = await mkdtemp(join(tmpdir(), "mohen-settings-page-"));
console.log("Evidence:", out);
const browser = await puppeteer.launch({
  executablePath: resolveChromeExecutable(),
  headless: true,
  args: ["--disable-gpu", "--no-first-run"],
});
const page = await browser.newPage();
page.setDefaultTimeout(30000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.setRequestInterception(true);
page.on("request", (request) => {
  const url = new URL(request.url());
  if (!url.pathname.startsWith("/api/mohen/agent/")) return void request.continue();
  if (request.method() !== "GET")
    return void request.respond({ status: 403, body: "QA: no account mutation/inference" });
  const provider = url.searchParams.get("provider") ?? "codex";
  let body;
  if (url.pathname.endsWith("/providers"))
    body = {
      providers: [
        { id: "codex", label: "Codex", state: "ready", message: "QA 模拟已连接" },
        { id: "workbuddy", label: "WorkBuddy", state: "signed-out", message: "QA 模拟未登录" },
        { id: "sensenova", label: "SenseNova", state: "signed-out", message: "QA 模拟未连接" },
      ],
    };
  else if (url.pathname.endsWith("/status"))
    body = { state: "ready", message: "QA 模拟已连接", provider };
  else if (url.pathname.endsWith("/models")) body = { source: provider, models: [] };
  else body = { runs: [], approvals: [] };
  void request.respond({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
});
const settings = () =>
  page.waitForSelector(".mohen-home-main > .mh-settings-page", { visible: true });
async function noModal() {
  assert.equal(await page.$("dialog.mh-agent-dialog"), null);
  assert.equal(
    await page.$eval('button[aria-label="设置"]', (b) => b.getAttribute("aria-current")),
    "page",
  );
}
async function clickText(selector, label) {
  for (const button of await page.$$(selector)) {
    if (
      await button.evaluate(
        (b, label) => b.textContent.trim().includes(label) && !b.disabled,
        label,
      )
    ) {
      await page.waitForFunction(
        (b) => {
          const r = b.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return hit === b || b.contains(hit);
        },
        { timeout: 15000 },
        button,
      );
      await button.click();
      return;
    }
  }
  throw new Error("Missing control: " + label);
}
async function assertNoOverflow() {
  const metrics = await page.$eval(".mh-settings-page", (e) => ({
    width: e.clientWidth,
    scrollWidth: e.scrollWidth,
  }));
  assert.ok(metrics.width > 0 && metrics.scrollWidth <= metrics.width + 1, JSON.stringify(metrics));
  return metrics;
}
try {
  await page.setViewport({ width: 1920, height: 1032 });
  await page.goto(base + "/#home/projects", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('button[aria-label="设置"]', { visible: true });
  await page.click('button[aria-label="设置"]');
  await settings();
  await noModal();
  assert.ok(page.url().endsWith("#home/settings/agents"));
  await page.waitForSelector('input[aria-label="商汤 API Key"]', { visible: true });
  await page.screenshot({ path: join(out, "settings-expanded-1920.png") });
  await page.click('button[aria-label="收起导航"]');
  await page.waitForSelector('[data-mohen-v121="nav-settings-collapsed"]', { visible: true });
  await page.screenshot({ path: join(out, "settings-collapsed-1920.png") });
  await page.setViewport({ width: 1366, height: 768 });
  await assertNoOverflow();
  await page.screenshot({ path: join(out, "settings-1366.png") });
  await page.type('input[aria-label="搜索设置"]', "批准");
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        ".mh-settings-page nav button[aria-current], .mh-settings-page nav button[data-active]",
      ).length === 1,
  );
  await clickText(".mh-settings-page nav button", "批准与权限");
  await page.waitForFunction(
    () =>
      location.hash === "#home/settings/permissions" &&
      document.querySelector(".mh-settings-page h2")?.textContent === "批准与权限",
  );
  await clickText(".mh-agent-approval-option", "请求批准");
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem("mohen-agent-composer-v1"))?.approval === "confirm",
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await settings();
  await noModal();
  assert.ok(
    await page.$eval(".mh-agent-approval-option[aria-pressed=true]", (b) =>
      b.textContent.includes("请求批准"),
    ),
  );
  await page.screenshot({ path: join(out, "permissions-1366.png") });
  await page.setViewport({ width: 850, height: 700 });
  await assertNoOverflow();
  await page.screenshot({ path: join(out, "permissions-narrow.png") });
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(base + "/#project/" + id, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('button[aria-label="批准模式"]', { visible: true });
  await page.waitForFunction(() => document.querySelector("hyperframes-player")?.painted === true);
  const projectUrl = page.url();
  await page.click('button[aria-label="批准模式"]');
  await page.waitForSelector(".mh-agent-popover", { visible: true });
  await clickText(".mh-agent-popover button", "自定义");
  await settings();
  await noModal();
  const route = new URLSearchParams(page.url().split("?")[1]);
  assert.ok(route.get("from")?.startsWith("#project/" + id));
  assert.ok(page.url().includes("#home/settings/permissions"));
  await page.waitForSelector(".mh-settings-return", { visible: true });
  await page.click(".mh-settings-return");
  await page.waitForFunction(() => document.querySelector("hyperframes-player")?.painted === true);
  assert.ok(page.url().includes("#project/" + id));
  await page.click('button[aria-label="设置"]');
  await settings();
  assert.ok(page.url().includes("#home/settings/agents"));
  assert.ok(await page.$(".mh-settings-return"));
  await page.screenshot({ path: join(out, "settings-from-editor.png") });
  assert.deepEqual(errors, []);
  const result = {
    out,
    settingsPage: true,
    modalAbsent: true,
    search: true,
    approvalPersisted: true,
    narrowNoOverflow: true,
    composerDeepLink: true,
    editorReturn: true,
    projectUrl,
    providerRequestsMocked: true,
    errors,
  };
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
