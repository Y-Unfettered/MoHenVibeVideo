#!/usr/bin/env node
/**
 * Run with a real, disposable Studio workspace project:
 * STUDIO_URL=http://127.0.0.1:5190 STUDIO_PROJECT_ID=topbar-qa \
 *   node packages/studio/tests/e2e/mohen-topbar.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launchStudioChrome } from "./chrome-executable.mjs";

const base = process.env.STUDIO_URL;
const projectId = process.env.STUDIO_PROJECT_ID;
const screenshots = process.env.STUDIO_TOPBAR_SCREENSHOTS;
if (!base || !projectId) throw new Error("STUDIO_URL and STUDIO_PROJECT_ID are required");
const { browser } = await launchStudioChrome();
const url = (hash) => new URL(hash, base).href;
const results = [];

async function shot(page, name) {
  if (!screenshots) return;
  mkdirSync(screenshots, { recursive: true });
  await page.screenshot({ path: join(screenshots, name + ".png") });
}

try {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewport({ width: 1920, height: 1080 });
  await page.goto(url("#project/" + encodeURIComponent(projectId)), {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.waitForSelector("[data-mohen-v14-titlebar]", { visible: true, timeout: 90_000 });
  await page.waitForSelector(".timeline-clip", { timeout: 120_000 });
  await page.waitForFunction(
    () => {
      const meta = document.querySelector(".mh-preview-meta")?.textContent ?? "";
      return meta.includes("1920") || meta.includes("1080");
    },
    { timeout: 120_000 },
  );
  const previewIdentity = await page.evaluateHandle(() =>
    document.querySelector(".mh-preview-meta"),
  );

  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1050, 760],
  ]) {
    await page.setViewport({ width, height });
    const geometry = await page.evaluate(() => {
      const toRect = (el) => {
        const { x, y, width, height, right, bottom } = el.getBoundingClientRect();
        return { x, y, width, height, right, bottom };
      };
      const top = document.querySelector("[data-mohen-v14-titlebar]");
      const toolbar = document.querySelector(".mh-stage-toolbar");
      const nav = toolbar.querySelector(".mh-stage-bar");
      const actions = toolbar.querySelector(".mh-header-actions");
      const buttons = [...nav.querySelectorAll(".mh-step")];
      return {
        title: toRect(top),
        toolbar: toRect(toolbar),
        nav: toRect(nav),
        navScrollWidth: nav.scrollWidth,
        actions: toRect(actions),
        buttons: buttons.map(toRect),
        captions: buttons.map((b) => getComputedStyle(b.querySelector(".mh-step-caption")).display),
        actionCount: toolbar.querySelectorAll('[data-testid="header-export"]').length,
        titleText: top.textContent,
        duplicate: Boolean(document.querySelector(".mh-stage-state, .mh-engine-status")),
        overlay: document.documentElement.dataset.mohenTitlebarOverlay,
      };
    });
    assert.equal(geometry.duplicate, false, "no duplicate version/stage");
    assert.equal(geometry.overlay, undefined, "ordinary web fallback");
    assert.equal(geometry.actionCount, 1, "one real export control");
    assert.equal(geometry.buttons.length, 5);
    assert.equal(geometry.title.bottom, geometry.toolbar.y, "two adjacent rows");
    assert.ok(geometry.nav.right <= geometry.actions.x, "workflow and controls don't overlap");
    assert.ok(geometry.actions.right <= width, "controls remain on screen");
    assert.ok(geometry.navScrollWidth <= geometry.nav.width + 1, "all workflow stages fit");
    assert.ok(
      geometry.buttons.every((b) => b.x >= geometry.nav.x && b.right <= geometry.nav.right + 1),
      "five full visible stage buttons",
    );
    results.push({ viewport: width, ...geometry });
    await shot(page, "workbench-topbar-" + width);
    // Real mounted settings and render panel, not a second visual-only toolbar.
    await page.click('[aria-label="工作台设置"]');
    await page.waitForSelector("[data-mohen-v121-header-settings]", { visible: true });
    await page.keyboard.press("Escape");
    await page.click('[data-testid="header-export"]');
    await page.waitForSelector('[data-mohen-panel="renders"]', { visible: true });
    await page.waitForSelector('[data-testid="renders-export"]', { visible: true });
    await page.click('[data-mohen-rail-panel="assets"]');
    await page.waitForSelector('input[aria-label="Search assets"]', { visible: true });
  }
  await page.click('.mh-step[aria-label="分段精修"]');
  await page.waitForSelector('.mh-step[aria-label="分段精修"][aria-current="step"]');
  const auto = await page.waitForSelector(
    ".mh-stage-toolbar .mohen-record-controls input[type=checkbox]",
  );
  const before = await auto.evaluate((el) => el.checked);
  await auto.click();
  assert.equal(await auto.evaluate((el) => el.checked), !before, "auto-record toggle updates");
  await auto.click();
  assert.equal(await auto.evaluate((el) => el.checked), before);
  assert.ok(
    await page.evaluate(
      (meta) => meta === document.querySelector(".mh-preview-meta"),
      previewIdentity,
    ),
    "preview remains mounted",
  );
  assert.deepEqual(errors, []);

  // A synthetic geometry event in real Chromium exercises the actual renderer
  // entry and safe padding calculation, distinct from a real Electron native bar.
  const overlayPage = await context.newPage();
  await overlayPage.setViewport({ width: 1050, height: 760 });
  await overlayPage.evaluateOnNewDocument(() => {
    const overlay = Object.assign(new EventTarget(), {
      visible: true,
      getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - 138, 40),
    });
    Object.defineProperty(navigator, "windowControlsOverlay", {
      configurable: true,
      value: overlay,
    });
  });
  const overlayResults = [];
  for (const hash of [
    "#home",
    "#home/inspiration",
    "#home/projects",
    "#home/chat",
    "#project/" + encodeURIComponent(projectId),
  ]) {
    await overlayPage.goto(url(hash), { waitUntil: "domcontentloaded" });
    const selector = hash.startsWith("#project/") ? "[data-mohen-v14-titlebar]" : ".mohen-home-top";
    const row = await overlayPage.waitForSelector(selector, { visible: true, timeout: 90_000 });
    const safe = await row.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        visible: document.documentElement.dataset.mohenTitlebarOverlay,
        height: el.getBoundingClientRect().height,
        rightPadding: parseFloat(style.paddingRight),
        drag: style.getPropertyValue("app-region") || style.getPropertyValue("-webkit-app-region"),
      };
    });
    assert.equal(safe.visible, "true");
    assert.ok(safe.height >= 40);
    assert.equal(safe.rightPadding, 152, "native right controls reserved");
    overlayResults.push({ hash, ...safe });
  }
  await shot(overlayPage, "workbench-overlay-1050-simulated");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ results, overlayResults }, null, 2));
  await context.close();
} finally {
  await browser.close();
}
