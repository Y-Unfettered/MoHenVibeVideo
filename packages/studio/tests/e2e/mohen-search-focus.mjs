#!/usr/bin/env node
/**
 * Run against an isolated, running Studio app with a test project:
 * STUDIO_URL=http://127.0.0.1:5190 STUDIO_PROJECT_ID=focus-qa \
 *   node packages/studio/tests/e2e/mohen-search-focus.mjs
 *
 * This uses the real home/inspiration/editor controls, not mock HTML.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launchStudioChrome } from "./chrome-executable.mjs";

const base = process.env.STUDIO_URL;
const projectId = process.env.STUDIO_PROJECT_ID;
const screenshots = process.env.STUDIO_FOCUS_SCREENSHOTS;
if (!base || !projectId) {
  throw new Error("STUDIO_URL and STUDIO_PROJECT_ID are required");
}

const { browser } = await launchStudioChrome();
const url = (hash) => new URL(hash, base).href;
const focusColor = "rgb(237, 172, 124)";
const results = [];

try {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.setViewport({ width: 1366, height: 768 });

  async function inspect(field) {
    return field.evaluate((input) => {
      const outer = input.parentElement;
      const frame = getComputedStyle(outer);
      const inner = getComputedStyle(input);
      const { width, height } = outer.getBoundingClientRect();
      return {
        focused: document.activeElement === input,
        outerBorder: frame.borderColor,
        outerBorderWidth: frame.borderTopWidth,
        outerOutline: frame.outlineStyle,
        innerOutline: inner.outlineStyle,
        innerShadow: inner.boxShadow,
        width,
        height,
      };
    });
  }

  async function verify(name, selector, focus) {
    const field = await page.waitForSelector(selector, { visible: true, timeout: 90_000 });
    await field.evaluate((input) => input.blur());
    const before = await inspect(field);
    assert.notEqual(before.outerBorder, focusColor, name + " initially unfocused");
    await focus(field);
    // Dock activation from Ctrl+K may focus the input on the next animation frame.
    await page.waitForFunction(
      (s) => document.activeElement?.matches(s),
      { timeout: 20_000 },
      selector,
    );
    const after = await inspect(field);
    assert.equal(after.focused, true, name + " keyboard/mouse focus");
    assert.equal(after.outerBorder, focusColor, name + " outer border");
    assert.equal(after.outerBorderWidth, before.outerBorderWidth, name + " stable border width");
    assert.equal(after.innerOutline, "none", name + " no duplicate inner outline");
    assert.equal(after.innerShadow, "none", name + " no duplicate inner shadow");
    assert.equal(after.width, before.width, name + " stable width");
    assert.equal(after.height, before.height, name + " stable height");
    if (screenshots) {
      mkdirSync(screenshots, { recursive: true });
      await page.screenshot({ path: join(screenshots, name + ".png") });
    }
    await page.keyboard.press("Tab");
    const blurred = await inspect(field);
    assert.equal(blurred.focused, false, name + " Tab leaves input");
    assert.equal(blurred.outerBorder, before.outerBorder, name + " focus frame clears");
    results.push({ name, before, after, blurred });
  }

  async function ctrlK() {
    await page.keyboard.down("Control");
    await page.keyboard.press("k");
    await page.keyboard.up("Control");
  }

  await page.goto(url("#home"), { waitUntil: "domcontentloaded" });
  await verify("home-project-search", 'input[aria-label="搜索项目"]', ctrlK);
  await page.click('button[aria-label="灵感"]');
  await verify("inspiration-search", 'input[aria-label="搜索灵感"]', (field) => field.click());
  await page.click(".mh-inspiration-launch");
  await page.click('button[aria-label="选择项目"]');
  await verify("inspiration-project-picker", 'input[aria-label="搜项目"]', (field) =>
    field.click(),
  );

  await page.goto(url("#project/" + encodeURIComponent(projectId)), {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  const assets = await page.waitForSelector('button[data-mohen-rail-panel="assets"]', {
    visible: true,
    timeout: 90_000,
  });
  await assets.click();
  await verify("editor-material-search", 'input[aria-label="Search assets"]', ctrlK);
  // The generic native focus style is still intact for an ordinary individual
  // input: the subtitle search has no surrounding compound-input frame.
  await page.click('button[data-mohen-rail-panel="mohenCaptions"]');
  const caption = await page.waitForSelector('input[aria-label="搜索字幕"]', { visible: true });
  await caption.click();
  const individual = await caption.evaluate((input) => ({
    focused: document.activeElement === input,
    outline: getComputedStyle(input).outlineStyle,
  }));
  assert.equal(individual.focused, true);
  assert.notEqual(individual.outline, "none", "standalone input retains native focus");
  assert.deepEqual(pageErrors, [], "no uncaught browser errors");
  console.log(JSON.stringify({ results, individual }, null, 2));
  await context.close();
} finally {
  await browser.close();
}
