/** Create deterministic, entirely synthetic fixtures for V22 Windows acceptance.
 * Use a disposable projects directory and a new V22-native-visual-qa-proof directory.
 * Never overwrite existing projects. Audio is low-level nonmusical calibration noise.
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, isAbsolute, join, resolve } from "node:path";

assert.equal(process.env.STUDIO_QA_DISPOSABLE, "1", "Explicit isolated QA workspace required");
const projects = process.env.STUDIO_QA_PROJECTS_DIR;
const proof = process.env.MOHEN_QA_PROOF_ROOT;
assert.ok(projects && isAbsolute(projects));
assert.ok((await stat(projects)).isDirectory());
if (proof) {
  assert.ok(isAbsolute(proof));
  assert.equal(basename(resolve(proof)), "V22-native-visual-qa-proof");
}
const require = createRequire(import.meta.url);
const gsap = await readFile(require.resolve("gsap/dist/gsap.min.js"));
const index = `<!doctype html><html><head><meta charset="utf-8"><script src="vendor/gsap.min.js"></script><style>body{margin:0;background:#151719}#stage{position:relative;width:640px;height:360px;overflow:hidden}.clip{position:absolute;inset:0}</style></head><body><div id="stage" data-composition-id="main" data-start="0" data-duration="6" data-width="640" data-height="360"><div id="mount-a" class="clip" data-composition-id="sceneA" data-composition-src="compositions/a.html" data-start="0" data-duration="3" data-track-index="0" data-width="640" data-height="360"></div><div id="mount-b" class="clip" data-composition-id="sceneB" data-composition-src="compositions/b.html" data-start="3" data-duration="3" data-track-index="0" data-width="640" data-height="360"></div><audio id="calibration-audio" src="assets/calibration.wav" data-start="0" data-duration="6" data-track-index="1" data-volume="1"></audio></div><script>window.__timelines=window.__timelines||{};window.__timelines.main=gsap.timeline({paused:true});</script></body></html>`;
function scene(letter, color, radius, displacement) {
  const small = letter.toLowerCase();
  return `<template><div id="local-${small}-root" data-composition-id="scene${letter}" data-start="0" data-duration="3" data-width="640" data-height="360" style="position:relative;width:640px;height:360px;background:${color};color:white;overflow:hidden"><div id="${small}-mark" class="clip" data-start="0" data-duration="3" data-track-index="0" style="position:absolute;width:130px;height:130px;background:#fff;top:105px;left:255px;border-radius:${radius}"></div><div id="${small}-title" class="clip" data-start="0" data-duration="3" data-track-index="1" style="position:absolute;top:22px;left:24px;font:700 32px Arial">RANGE TEST ${letter}</div></div><script>window.__timelines=window.__timelines||{};window.__timelines.scene${letter}=gsap.timeline({paused:true}).to('#${small}-mark',{x:${displacement},duration:2.5,ease:'none'},0);</script></template>`;
}
const blankB =
  '<template><div id="local-b-root" data-composition-id="sceneB" data-start="0" data-duration="3" data-width="640" data-height="360" style="position:relative;width:640px;height:360px;background:#204a9f;overflow:hidden"></div><script>window.__timelines=window.__timelines||{};window.__timelines.sceneB=gsap.timeline({paused:true}).to({},{duration:3},0);</script></template>';
function calibrationWav() {
  const sampleRate = 48000,
    channels = 2,
    samples = sampleRate * 6,
    dataSize = samples * channels * 2;
  const bytes = Buffer.alloc(44 + dataSize);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * channels * 2, 28);
  bytes.writeUInt16LE(channels * 2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(dataSize, 40);
  let state = 123456789;
  for (let i = 0; i < samples; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const noise = (state >>> 20) - 2048;
    bytes.writeInt16LE(noise, 44 + i * 4);
    bytes.writeInt16LE(noise, 46 + i * 4);
  }
  return bytes;
}
const wav = calibrationWav();
async function create(dir, broken = false, workspace = false) {
  await mkdir(dir); // No recursive flag: refuse an existing directory.
  for (const key of ["assets", "compositions", "vendor"]) await mkdir(join(dir, key));
  await writeFile(join(dir, "index.html"), index + "\n");
  await writeFile(join(dir, "compositions", "a.html"), scene("A", "#9f2b20", "12px", 40) + "\n");
  await writeFile(
    join(dir, "compositions", "b.html"),
    (broken ? blankB : scene("B", "#204a9f", "50%", -40)) + "\n",
  );
  await writeFile(join(dir, "vendor", "gsap.min.js"), gsap);
  await writeFile(join(dir, "assets", "calibration.wav"), wav);
  if (workspace) {
    await writeFile(join(dir, ".env"), "SYNTHETIC_PRIVATE_MARKER_NOT_A_REAL_SECRET\n");
    await writeFile(
      join(dir, "mohen-workspace.json"),
      JSON.stringify(
        {
          active: "review",
          chats: [
            {
              id: "main",
              name: "原始制作",
              messages: [
                { id: "synthetic-msg-1", text: "合成测试记录：红色、蓝色", references: [] },
              ],
              pending: [],
            },
            {
              id: "review",
              name: "分段验收",
              messages: [{ id: "synthetic-msg-2", text: "测试第二段与声音", references: [] }],
              pending: [],
            },
          ],
        },
        null,
        2,
      ) + "\n",
    );
  }
}
await create(join(projects, "v22-migration-proof"), false, true);
if (proof) {
  await mkdir(proof);
  await create(join(proof, "broken"), true);
  await create(join(proof, "fixed"));
}
console.log("Created synthetic six-second project and requested visual QA fixtures.");
