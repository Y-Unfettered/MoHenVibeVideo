#!/usr/bin/env bun
/**
 * V22-LONG-B range visual QA over real sampled frames (ffmpeg-backed).
 *
 * Usage:
 *   bun packages/lint/scripts/visual-qa-range.ts \
 *     --video render.mp4 --start 2 --end 5 [--interval 0.5] --out qa-out
 *   bun packages/lint/scripts/visual-qa-range.ts \
 *     --snapshots snapshots-dir --start 2 --end 5 --out qa-out
 *
 * --video: plans samples with planRangeSamples, extracts a real PNG still
 * per sample time with ffmpeg (evidence), decodes it to raw RGBA, and runs
 * inspectRange. --snapshots: consumes native `hyperframes snapshot` /
 * `check --snapshots` stills (frame-<i>-at-<t>s.png) in the range.
 * Writes <out>/report.json ({start,end,frames,findings}) and evidence PNGs.
 * Exit 1 when any error-severity finding exists (incl. zero coverage).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { inspectRange, planRangeSamples, type VisualQaFrame } from "../src/visualQa.js";
import {
  framesFromSnapshotStills,
  parseSnapshotStills,
  type SnapshotStill,
} from "../src/visualQaSnapshot.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function fail(msg: string): never {
  console.error(`visual-qa-range: ${msg}`);
  process.exit(2);
}

function run(cmd: string, args: string[]): Buffer {
  const r = spawnSync(cmd, args, { maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) {
    fail(`${cmd} ${args.join(" ")} failed: ${r.stderr?.toString().slice(-500) ?? r.status}`);
  }
  return r.stdout as Buffer;
}

/** PNG IHDR dimensions without a decoder dependency. */
function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf.toString("ascii", 1, 4) !== "PNG") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function decodePng(path: string): { width: number; height: number; pixels: Uint8Array } | null {
  const probe = run("ffprobe", [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height", "-of", "csv=p=0", path,
  ]).toString().trim();
  const [w, h] = probe.split(",").map(Number);
  if (!w || !h) return null;
  const raw = run("ffmpeg", [
    "-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgba", "-",
  ]);
  if (raw.length < w * h * 4) return null;
  return { width: w, height: h, pixels: new Uint8Array(raw.subarray(0, w * h * 4)) };
}

const start = Number(arg("start"));
const end = Number(arg("end"));
const interval = Number(arg("interval") ?? "0.5");
const outDir = resolve(arg("out") ?? fail("--out is required"));
const video = arg("video");
const snapshotsDir = arg("snapshots");
if (!video === !snapshotsDir) fail("pass exactly one of --video / --snapshots");
mkdirSync(outDir, { recursive: true });

let frames: VisualQaFrame[] = [];
if (video) {
  if (!existsSync(video)) fail(`video not found: ${video}`);
  const times = planRangeSamples(start, end, interval);
  for (const [i, t] of times.entries()) {
    const name = `frame-${String(i).padStart(2, "0")}-at-${t}s.png`;
    const png = join(outDir, name);
    // Exact-frame seek; -frames:v 1 keeps the still at the sample time.
    run("ffmpeg", [
      "-v", "error", "-ss", String(t), "-i", video,
      "-frames:v", "1", "-y", png,
    ]);
    const decoded = existsSync(png) ? decodePng(png) : null;
    frames.push(
      decoded
        ? { time: t, ...decoded, evidencePath: name }
        : { time: t, width: 0, height: 0, pixels: new Uint8Array(0), evidencePath: name },
    );
  }
} else {
  const dir = resolve(snapshotsDir!);
  if (!existsSync(dir)) fail(`snapshots dir not found: ${dir}`);
  const stills = parseSnapshotStills(readdirSync(dir));
  frames = await framesFromSnapshotStills(stills, { start, end }, async (still: SnapshotStill) => {
    const src = join(dir, basename(still.path));
    copyFileSync(src, join(outDir, basename(still.path)));
    return decodePng(src);
  });
  // Evidence paths in the report are relative to the out dir.
  frames = frames.map((f) => ({ ...f, evidencePath: f.evidencePath ? basename(f.evidencePath) : undefined }));
}

const report = inspectRange({ start, end, frames });
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
const errors = report.findings.filter((f) => f.severity === "error");
console.log(
  `visual-qa range [${report.start}s, ${report.end}s]: ${report.frames} frames, ` +
    `${report.findings.length} findings (${errors.length} errors) -> ${join(outDir, "report.json")}`,
);
for (const f of report.findings) console.log(`  [${f.severity}] ${f.rule} @${f.time}s ${f.message}`);
process.exit(errors.length > 0 ? 1 : 0);
