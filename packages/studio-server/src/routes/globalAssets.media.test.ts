// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  readdirSync,
  symlinkSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { findFfBinary } from "@hyperframes/parsers/ff-binaries";
import { registerGlobalAssetRoutes } from "./globalAssets";
import { MANAGED_DIRECTORY } from "../helpers/globalAssetStore";

const ffmpeg = findFfBinary("ffmpeg"),
  ffprobe = findFfBinary("ffprobe");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>',
);
type Fixture = { ext: string; type: "image" | "audio" | "video"; mime: string; bytes: Buffer };
let fixtureDir: string, temp: string, home: string, a: string, b: string, api: Hono;
const fixtures: Fixture[] = [];

function setup() {
  temp = mkdtempSync(join(tmpdir(), "global-media-assets-"));
  home = join(temp, "home");
  a = join(temp, "A");
  b = join(temp, "B");
  for (const dir of [home, a, b]) mkdirSync(dir);
  writeFileSync(join(a, "index.html"), "<html>A</html>");
  writeFileSync(join(b, "index.html"), "<html>B</html>");
  api = app();
}
function app() {
  const next = new Hono();
  registerGlobalAssetRoutes(
    next,
    {
      resolveProject: (id) => (id === "A" ? { id, dir: a } : id === "B" ? { id, dir: b } : null),
    },
    { home },
  );
  return next;
}

const request = (path: string, init?: RequestInit) => api.request(`http://localhost${path}`, init);
const send = (method: string, path: string, value: unknown) =>
  request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
const post = (path: string, value: unknown) => send("POST", path, value);
const patch = (id: string, value: unknown) => send("PATCH", `/assets/global/${id}/metadata`, value);
const upload = (files: Array<[string, Buffer]>) => {
  const form = new FormData();
  for (const [name, data] of files)
    form.append("files", new Blob([Uint8Array.from(data)], { type: "text/html" }), name);
  return request("/assets/global/upload", { method: "POST", body: form });
};
const preview = (asset: { previewUrl: string }, range?: string) =>
  request(asset.previewUrl.replace("/api", ""), { headers: range ? { Range: range } : {} });
const list = async () =>
  ((await (await request("/assets/global")).json()) as { assets: any[] }).assets;
const adopted = (id: string) => post("/projects/B/assets/global/adopt", { assetId: id });

describe("V13 durable global asset metadata", () => {
  beforeEach(setup);
  afterEach(() => rmSync(temp, { recursive: true, force: true }));

  it("updates shared favorite and normalized tags without editing project or asset bytes", async () => {
    const uploaded = await upload([["icon.svg", SVG]]);
    expect(uploaded.status).toBe(200);
    const asset = ((await uploaded.json()) as any).assets[0];
    expect(asset).toMatchObject({ favorite: false, tags: [], mimeType: "image/svg+xml" });
    const copied = await adopted(asset.id);
    const { path } = (await copied.json()) as { path: string };
    const contentFile = join(home, MANAGED_DIRECTORY, asset.sha, "content.svg");
    const originalRecord = readFileSync(join(home, MANAGED_DIRECTORY, asset.sha, "asset.json"));
    const updated = await patch(asset.id, {
      favorite: true,
      tags: ["  小帧  ", "小帧", "Video", "video", "9:16"],
    });
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as any).asset).toMatchObject({
      id: asset.id,
      favorite: true,
      tags: ["小帧", "Video", "9:16"],
    });
    expect(readFileSync(contentFile)).toEqual(SVG);
    expect(readFileSync(join(home, MANAGED_DIRECTORY, asset.sha, "asset.json"))).toEqual(
      originalRecord,
    );
    expect(readFileSync(join(b, path))).toEqual(SVG);
    expect(readFileSync(join(a, "index.html"), "utf8")).toBe("<html>A</html>");
    // A newly instantiated API must recover the sidecar instead of needing old UI state.
    api = app();
    expect((await list())[0]).toMatchObject({
      id: asset.id,
      favorite: true,
      tags: ["小帧", "Video", "9:16"],
    });
    const concurrent = await Promise.all([
      patch(asset.id, { favorite: false }),
      patch(asset.id, { tags: ["复用"] }),
    ]);
    expect(concurrent.map((r) => r.status)).toEqual([200, 200]);
    expect((await list())[0]).toMatchObject({ favorite: false, tags: ["复用"] });
    expect((await patch(asset.id, { tags: [] })).status).toBe(200);
    expect((await list())[0]).toMatchObject({ favorite: false, tags: [] });
    for (const bad of [
      {},
      { favorite: "true" },
      { tags: [2] },
      { tags: [" "] },
      { tags: ["x".repeat(41)] },
      { tags: Array.from({ length: 21 }, (_, i) => `tag-${i}`) },
      { tags: ["a\u0000b"] },
      { name: "rename.svg" },
      { favorite: true, sha: "malicious" },
    ])
      expect((await patch(asset.id, bad)).status).toBe(400);
    expect((await patch("nonexistent", { favorite: true })).status).toBe(404);
    expect((await patch("%2e%2e%2fsecret", { favorite: true })).status).toBeGreaterThanOrEqual(400);
  });

  it("keeps legacy preferences separate from the native manifest, including originally unavailable rows", async () => {
    const root = join(home, ".media");
    mkdirSync(root);
    const manifest = join(root, "manifest.jsonl");
    const initial = Buffer.from(
      JSON.stringify({
        id: "legacy-audio",
        type: "bgm",
        reusable: true,
        sha: "abc",
        cached_path: join(root, "lost.mp3"),
      }),
    );
    writeFileSync(manifest, initial);
    expect((await list())[0]).toMatchObject({
      id: "legacy-audio",
      available: false,
      favorite: false,
      tags: [],
    });
    expect((await patch("legacy-audio", { favorite: true, tags: ["旧库"] })).status).toBe(200);
    expect(readFileSync(manifest)).toEqual(initial);
    api = app();
    expect((await list())[0]).toMatchObject({
      id: "legacy-audio",
      available: false,
      favorite: true,
      tags: ["旧库"],
    });
    expect((await adopted("legacy-audio")).status).toBe(404);
  });

  it("refuses corrupt or symlinked metadata state without following external targets", async () => {
    const { assets } = (await (await upload([["icon.svg", SVG]])).json()) as any;
    const id = assets[0].id;
    const dir = join(home, MANAGED_DIRECTORY, "metadata");
    const outside = join(temp, "outside");
    mkdirSync(outside);
    symlinkSync(outside, dir, "dir");
    expect((await patch(id, { favorite: true })).status).toBe(409);
    expect(readdirSync(outside)).toEqual([]);
    rmSync(dir);
    mkdirSync(dir);
    const row = join(dir, sha(Buffer.from(id)) + ".json");
    writeFileSync(row, "tampered");
    expect((await patch(id, { favorite: true })).status).toBe(409);
    expect(readFileSync(row, "utf8")).toBe("tampered");
  });
});

describe.skipIf(!ffmpeg || !ffprobe)(
  "V13 real media routes with FFmpeg-generated silent fixtures",
  () => {
    beforeAll(() => {
      fixtureDir = mkdtempSync(join(tmpdir(), "mohen-media-fixtures-"));
      const video = ["-f", "lavfi", "-i", "color=c=blue:s=64x48:r=12:d=0.75"];
      const audio = ["-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono"];
      const specs: Array<[string, Fixture["type"], string, string[]]> = [
        [
          "jpg",
          "image",
          "image/jpeg",
          [...video, "-frames:v", "1", "-c:v", "mjpeg", "-update", "1"],
        ],
        ["webp", "image", "image/webp", [...video, "-frames:v", "1", "-c:v", "libwebp"]],
        [
          "mp4",
          "video",
          "video/mp4",
          [
            ...video,
            ...audio,
            "-t",
            "0.75",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
          ],
        ],
        [
          "webm",
          "video",
          "video/webm",
          [...video, ...audio, "-t", "0.75", "-c:v", "libvpx-vp9", "-c:a", "libopus"],
        ],
        ["mp3", "audio", "audio/mpeg", [...audio, "-t", "0.75", "-c:a", "libmp3lame"]],
        ["wav", "audio", "audio/wav", [...audio, "-t", "0.75", "-c:a", "pcm_s16le"]],
      ];
      for (const [ext, type, mime, args] of specs) {
        const path = join(fixtureDir, `synthetic.${ext}`);
        execFileSync(
          ffmpeg!,
          ["-v", "error", "-y", "-threads", "1", ...args, "-threads", "1", path],
          { timeout: 15000 },
        );
        fixtures.push({ ext, type, mime, bytes: readFileSync(path) });
      }
    }, 60_000);
    afterAll(() => {
      if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true });
    });
    beforeEach(setup);
    afterEach(() => rmSync(temp, { recursive: true, force: true }));

    it("validates actual JPEG/WebP/MP4/WebM/MP3/WAV and returns trusted MIME, type, optional duration and exact bytes", async () => {
      const files = fixtures.map((f) => [`素材 (1).${f.ext}`, f.bytes] as [string, Buffer]);
      // JPEG alias must share content id rather than making two library entries.
      files.push(["alias.jpeg", fixtures[0]!.bytes]);
      const response = await upload(files);
      expect(response.status, await response.clone().text()).toBe(200);
      const { assets } = (await response.json()) as any;
      expect(assets).toHaveLength(fixtures.length);
      for (const fixture of fixtures) {
        const asset = assets.find((candidate: any) => candidate.sha === sha(fixture.bytes));
        expect(asset, fixture.ext).toMatchObject({
          id: `sha256-${sha(fixture.bytes)}`,
          type: fixture.type,
          mimeType: fixture.mime,
          available: true,
          favorite: false,
          tags: [],
        });
        if (fixture.type !== "image") {
          expect(typeof asset.durationSeconds, fixture.ext).toBe("number");
          expect(asset.durationSeconds, fixture.ext).toBeGreaterThan(0.5);
          expect(asset.durationSeconds).toBeLessThan(1.1);
        }
        const stored = JSON.parse(
          readFileSync(join(home, MANAGED_DIRECTORY, asset.sha, "asset.json"), "utf8"),
        );
        expect(stored.verifiedMedia).toMatchObject({
          version: 1,
          facts: { type: fixture.type, mimeType: fixture.mime },
        });
        const fetched = await preview(asset);
        expect(fetched.status).toBe(200);
        expect(fetched.headers.get("content-type")).toBe(fixture.mime);
        expect(fetched.headers.get("x-content-type-options")).toBe("nosniff");
        expect(Buffer.from(await fetched.arrayBuffer())).toEqual(fixture.bytes);
        const result = await adopted(asset.id);
        expect(result.status, await result.clone().text()).toBe(200);
        const { path, reused } = (await result.json()) as { path: string; reused: boolean };
        expect(reused).toBe(false);
        expect(readFileSync(join(b, path))).toEqual(fixture.bytes);
        expect(((await (await adopted(asset.id)).json()) as any).reused).toBe(true);
        if (fixture.type !== "image") {
          const partial = await preview(asset, "bytes=4-19");
          expect(partial.status).toBe(206);
          expect(partial.headers.get("content-range")).toBe(`bytes 4-19/${fixture.bytes.length}`);
          expect(partial.headers.get("accept-ranges")).toBe("bytes");
          expect(Buffer.from(await partial.arrayBuffer())).toEqual(fixture.bytes.subarray(4, 20));
          const suffix = await preview(asset, "bytes=-10");
          expect(suffix.status).toBe(206);
          expect(Buffer.from(await suffix.arrayBuffer())).toEqual(fixture.bytes.subarray(-10));
          const open = await preview(asset, "bytes=4-");
          expect(open.status).toBe(206);
          expect(open.headers.get("content-length")).toBe(String(fixture.bytes.length - 4));
          expect(Buffer.from(await open.arrayBuffer())).toEqual(fixture.bytes.subarray(4));
          expect((await preview(asset, "bytes=10-4")).status).toBe(416);
          expect((await preview(asset, "bytes=-0")).status).toBe(416);

          const invalid = await preview(asset, `bytes=${fixture.bytes.length}-`);
          expect(invalid.status).toBe(416);
          expect(invalid.headers.get("content-range")).toBe(`bytes */${fixture.bytes.length}`);
          expect((await preview(asset, "bytes=0-1,4-5")).status).toBe(416);
        }
      }
      // Existing managed facts remain sufficient for listing even across API instances.
      api = app();
      expect((await list()).map((asset) => asset.mimeType).sort()).toEqual(
        fixtures.map((f) => f.mime).sort(),
      );
      rmSync(join(home, MANAGED_DIRECTORY), { recursive: true });
      for (const fixture of fixtures)
        expect(readFileSync(join(b, "assets", "global", `素材 (1).${fixture.ext}`))).toEqual(
          fixture.bytes,
        );
    }, 90_000);

    it("rejects truncated known-length WebM but accepts streaming unknown-length WebM", async () => {
      const args = [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=64x48:r=12:d=2",
        "-c:v",
        "libvpx-vp9",
        "-threads",
        "1",
      ];
      const filename = join(fixtureDir, "known-length.webm");
      execFileSync(ffmpeg!, [...args, filename], { timeout: 15000 });
      const known = readFileSync(filename);
      const truncated = known.subarray(0, Math.floor((known.length * 2) / 3));
      expect((await upload([["truncated.webm", truncated]])).status).toBe(415);
      expect(await list()).toEqual([]);
      expect((await upload([["known.webm", known]])).status).toBe(200);

      // Non-seekable muxing writes an 8-byte unknown-length Segment, as do
      // browser MediaRecorder streaming captures. Keep this format ingestible.
      const streaming = execFileSync(ffmpeg!, [...args, "-f", "webm", "pipe:1"], {
        timeout: 15000,
      });
      const response = await upload([["streaming.webm", streaming]]);
      expect(response.status).toBe(200);
      const asset = ((await response.json()) as any).assets[0];
      expect(Buffer.from(await (await preview(asset)).arrayBuffer())).toEqual(streaming);
    });

    it("rejects mismatched, truncated and playlist inputs before any batch promotion", async () => {
      const jpg = fixtures.find((f) => f.ext === "jpg")!,
        mp4 = fixtures.find((f) => f.ext === "mp4")!,
        webp = fixtures.find((f) => f.ext === "webp")!;
      expect(
        (
          await upload([
            ["valid.jpg", jpg.bytes],
            ["wrong.mp3", jpg.bytes],
          ])
        ).status,
      ).toBe(415);
      expect(
        (
          await upload([
            ["fake.webm", Buffer.from("#EXTM3U\nhttps://example.invalid/private.m3u8")],
          ])
        ).status,
      ).toBe(415);
      expect((await upload([["truncated.mp4", mp4.bytes.subarray(0, 24)]])).status).toBe(415);
      expect(
        (await upload([["bad.jpg", Buffer.from([0xff, 0xd8, 0x00, 0x00, 0xff, 0xd9])]])).status,
      ).toBe(415);
      const truncatedWebp = Buffer.from(webp.bytes.subarray(0, 20));
      expect((await upload([["bad.webp", truncatedWebp]])).status).toBe(415);
      expect((await upload([["unsupported.m4a", mp4.bytes]])).status).toBe(415);
      const unsupportedVideo = join(fixtureDir, "unsupported-mpeg4.mp4");
      execFileSync(
        ffmpeg!,
        [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "color=c=blue:s=64x48:r=12:d=0.25",
          "-c:v",
          "mpeg4",
          "-threads",
          "1",
          unsupportedVideo,
        ],
        { timeout: 15000 },
      );
      const wrongCodec = await upload([["not-browser-safe.mp4", readFileSync(unsupportedVideo)]]);
      expect(wrongCodec.status).toBe(415);
      expect(((await wrongCodec.json()) as any).error).toContain("H.264/AAC");

      const externalReference = Buffer.from(mp4.bytes);
      const drefAt = externalReference.indexOf(Buffer.from("dref"));
      const urlAt = externalReference.indexOf(Buffer.from("url "), drefAt + 4);
      expect(drefAt).toBeGreaterThan(0);
      expect(urlAt).toBeGreaterThan(drefAt);
      expect(externalReference.readUInt32BE(urlAt + 4)).toBe(1);
      externalReference.writeUInt32BE(0, urlAt + 4);
      expect((await upload([["external-reference.mp4", externalReference]])).status).toBe(415);

      expect(await list()).toEqual([]);
    });

    it("marks only cold legacy validation budget overflow pending and resumes on next list", async () => {
      const fixture = fixtures.find((f) => f.ext === "wav")!;
      const cache = join(home, ".media");
      mkdirSync(cache);
      const rows = Array.from({ length: 6 }, (_, i) => {
        const bytes = Buffer.from(fixture.bytes);
        // Distinct valid PCM content, not six aliases of a cached SHA.
        bytes.writeInt16LE(1000 + i, bytes.length - 2);
        const source = join(cache, `cold-${i}.wav`);
        writeFileSync(source, bytes);
        return {
          id: `cold-${i}`,
          type: "bgm",
          sha: sha(bytes),
          cached_path: source,
          reusable: true,
        };
      });
      rows.push({ ...rows[0]!, id: "missing", cached_path: join(cache, "missing.wav") });
      const manifest = join(cache, "manifest.jsonl");
      writeFileSync(manifest, rows.map((row) => JSON.stringify(row)).join("\n"));
      const first = await list();
      expect(first.slice(0, 4).every((asset) => asset.available === true)).toBe(true);
      for (const asset of first.slice(4, 6)) {
        expect(asset).toMatchObject({ available: false, verificationPending: true });
        expect(asset.previewUrl).toBeUndefined();
      }
      expect(first[6]).toMatchObject({ available: false });
      expect(first[6].verificationPending).toBeUndefined();
      // By-ID operations verify immediately even at the first-list boundary.
      const copied = await adopted("cold-5");
      expect(copied.status).toBe(200);
      expect(readFileSync(join(b, ((await copied.json()) as any).path))).toEqual(
        readFileSync(rows[5]!.cached_path),
      );
      const next = await list();
      expect(next.slice(0, 6).every((asset) => asset.available && !asset.verificationPending)).toBe(
        true,
      );
      expect(next[6].verificationPending).toBeUndefined();
    }, 45_000);

    it("reuses verified legacy audio without changing the legacy manifest and saves real project media", async () => {
      const fixture = fixtures.find((f) => f.ext === "wav")!;
      const digest = sha(fixture.bytes);
      const dir = join(home, ".media", `mu-v1-${digest.slice(0, 16)}`);
      mkdirSync(dir, { recursive: true });
      const source = join(dir, "legacy.wav");
      writeFileSync(source, fixture.bytes);
      writeFileSync(join(dir, ".hf-complete"), "");
      const manifest = join(home, ".media", "manifest.jsonl");
      const row = Buffer.from(
        JSON.stringify({
          id: "old-wav",
          type: "bgm",
          sha: digest,
          cached_path: source,
          reusable: true,
        }),
      );
      writeFileSync(manifest, row);
      const asset = (await list())[0];
      expect(asset).toMatchObject({
        id: "old-wav",
        type: "audio",
        mimeType: "audio/wav",
        available: true,
        managed: false,
      });
      expect((await patch(asset.id, { favorite: true, tags: ["声音"] })).status).toBe(200);
      expect(readFileSync(manifest)).toEqual(row);
      const result = await adopted(asset.id);
      expect(result.status).toBe(200);
      const { path } = (await result.json()) as { path: string };
      expect(readFileSync(join(b, path))).toEqual(fixture.bytes);
      writeFileSync(join(a, "本地.mp4"), fixtures.find((f) => f.ext === "mp4")!.bytes);
      const saved = await post("/projects/A/assets/global/save", { path: "本地.mp4" });
      expect(saved.status, await saved.clone().text()).toBe(200);
      expect(((await saved.json()) as any).asset).toMatchObject({
        type: "video",
        mimeType: "video/mp4",
      });
    }, 45_000);
  },
);
