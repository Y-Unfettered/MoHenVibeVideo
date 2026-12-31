// Rebuild only the small synthetic media fixtures omitted from the upstream import.
// Usage: node packages/studio/tests/generateMohenTestMedia.mjs
// No user projects or media are read, and an existing fixture is never overwritten.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const graded = "packages/studio/tests/e2e/fixtures/graded-video-transitions/assets";

function create(relative, args) {
  const path = resolve(root, relative);
  if (existsSync(path)) {
    if (statSync(path).size === 0) throw new Error(`Existing empty fixture: ${relative}`);
    console.log(`present ${relative}`);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp${extname(path)}`;
  try {
    const result = spawnSync(
      "ffmpeg",
      ["-hide_banner", "-loglevel", "error", "-n", ...args, temp],
      { stdio: "inherit" },
    );
    if (result.error || result.status !== 0)
      throw new Error(`FFmpeg fixture generation failed: ${relative}`, { cause: result.error });
    renameSync(temp, path);
    console.log(`generated ${relative} (${statSync(path).size} bytes)`);
  } finally {
    if (existsSync(temp)) rmSync(temp);
  }
}

// A single sinusoid, not music, supplies the playback/gesture tests' audio clock.
create("packages/player/tests/perf/fixtures/sealed-audio/tone.m4a", [
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=12",
  "-c:a",
  "aac",
  "-b:a",
  "128k",
]);

// Flat synthetic colours are the graded-transition and video-pixel checks' inputs.
for (const [colour, duration] of [
  ["red", 4],
  ["blue", 4],
  ["green", 2],
]) {
  create(`${graded}/${colour}.mp4`, [
    "-f",
    "lavfi",
    "-i",
    `color=c=${colour}:s=320x180:r=30:d=${duration}`,
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
  ]);
}

// Only the 600-second duration matters to runtimeClipLength; use 32x32 at 1 fps.
create("packages/studio/tests/fixtures/clip-600s.webm", [
  "-f",
  "lavfi",
  "-i",
  "color=c=black:s=32x32:r=1:d=600",
  "-c:v",
  "libvpx-vp9",
  "-threads",
  "1",
  "-deadline",
  "realtime",
  "-cpu-used",
  "8",
  "-pix_fmt",
  "yuv420p",
]);
