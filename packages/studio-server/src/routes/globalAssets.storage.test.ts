// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
  readdirSync,
  symlinkSync,
  linkSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { Hono } from "hono";
import { registerGlobalAssetRoutes } from "./globalAssets";
import { MANAGED_DIRECTORY } from "../helpers/globalAssetStore";
import { createStudioApi } from "../createStudioApi";
import type { StudioApiAdapter } from "../types";

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#edac7c"/></svg>',
);
const SVG_OTHER = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle r="4" cx="8" cy="8"/></svg>',
);
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function crc32(bytes: Buffer) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, bytes: Buffer) {
  const t = Buffer.from(type);
  const out = Buffer.alloc(bytes.length + 12);
  out.writeUInt32BE(bytes.length);
  t.copy(out, 4);
  bytes.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([t, bytes])), out.length - 4);
  return out;
}
function png(value = 128) {
  const h = Buffer.alloc(13);
  h.writeUInt32BE(1);
  h.writeUInt32BE(1, 4);
  h[8] = 8;
  h[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", h),
    chunk("IDAT", deflateSync(Buffer.from([0, value, 10, 20, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let temp: string, home: string, a: string, b: string;
let api: Hono;
const project = (id: string) => (id === "A" ? { id, dir: a } : id === "B" ? { id, dir: b } : null);
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), "mohen-global-assets-"));
  home = join(temp, "home");
  a = join(temp, "A");
  b = join(temp, "B");
  for (const dir of [home, a, b]) mkdirSync(dir);
  mkdirSync(join(a, "素材 空间 (1)"));
  writeFileSync(join(a, "index.html"), "<html>A</html>");
  writeFileSync(join(b, "index.html"), "<html>B</html>");
  api = new Hono();
  registerGlobalAssetRoutes(api, { resolveProject: project }, { home });
});
afterEach(() => rmSync(temp, { recursive: true, force: true }));

const req = (path: string, init?: RequestInit) => api.request(`http://localhost${path}`, init);
const post = (path: string, data: unknown) =>
  req(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
const save = (path: string) => post("/projects/A/assets/global/save", { path });
const adopt = (id: string, target = "B") =>
  post(`/projects/${target}/assets/global/adopt`, { assetId: id });
const upload = (files: Array<[string, Buffer]>) => {
  const form = new FormData();
  for (const [name, bytes] of files) form.append("files", new Blob([Uint8Array.from(bytes)]), name);
  return req("/assets/global/upload", { method: "POST", body: form });
};
const file = (relative: string, root = a) => join(root, ...relative.split("/"));
const list = async () => ((await (await req("/assets/global")).json()) as { assets: any[] }).assets;

describe("global managed asset routes", () => {
  it("creates a stable independent copy and adopts real local bytes without touching compositions", async () => {
    const path = "素材 空间 (1)/小帧 (测试).svg";
    writeFileSync(file(path), SVG);
    const saved = await save(path);
    expect(saved.status).toBe(200);
    const { asset } = (await saved.json()) as { asset: any };
    expect(asset).toMatchObject({
      id: `sha256-${sha(SVG)}`,
      sha: sha(SVG),
      name: "小帧 (测试).svg",
      type: "image",
      managed: true,
      available: true,
    });
    expect(asset.previewUrl).toBe(`/api/assets/global/${asset.id}/preview`);
    expect(JSON.stringify(asset)).not.toContain(temp);
    expect(await list()).toEqual([asset]);
    expect(((await (await save(path)).json()) as any).asset.id).toBe(asset.id);
    const preview = await req(asset.previewUrl.replace("/api", ""));
    expect(preview.status).toBe(200);
    expect(preview.headers.get("content-type")).toBe("image/svg+xml");
    expect(preview.headers.get("content-security-policy")).toContain("sandbox");
    expect(preview.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await preview.arrayBuffer())).toEqual(SVG);
    rmSync(file(path)); // Original source disappears: managed copy persists.
    const adopted = await adopt(asset.id);
    expect(adopted.status).toBe(200);
    const dest = (await adopted.json()) as { path: string; reused: boolean };
    expect(dest).toEqual({ path: "assets/global/小帧 (测试).svg", reused: false });
    expect(readFileSync(file(dest.path, b))).toEqual(SVG);
    expect(statSync(file(dest.path, b)).nlink).toBe(1);
    expect(await (await adopt(asset.id)).json()).toEqual({ path: dest.path, reused: true });
    rmSync(join(home, MANAGED_DIRECTORY), { recursive: true });
    expect(readFileSync(file(dest.path, b))).toEqual(SVG); // Offline project B.
    expect(readFileSync(join(b, "index.html"), "utf8")).toBe("<html>B</html>");
    expect(await list()).toEqual([]);
    expect((await adopt(asset.id)).status).toBe(404);
  });

  it.each(["小帧-角色.svg", "AI 对话窗口.svg", "代码面板.svg", "动效路线.svg", "暖白标题.svg"])(
    "preserves exact tracked V10 SVG source bytes across save, preview and adopt: %s",
    async (name) => {
      const fixture = readFileSync(
        new URL(
          `../../../../mohen-demos/mohen-v10-visual-reference/assets/${name}`,
          import.meta.url,
        ),
      );
      writeFileSync(file(name), fixture);
      const saved = await save(name);
      expect(saved.status, await saved.clone().text()).toBe(200);
      const { asset } = (await saved.json()) as any;
      expect(asset.sha).toBe(sha(fixture));
      expect(asset.name).toBe(name);
      const preview = await req(asset.previewUrl.replace("/api", ""));
      expect(preview.status).toBe(200);
      expect(Buffer.from(await preview.arrayBuffer())).toEqual(fixture);
      rmSync(file(name));
      const adopted = await adopt(asset.id);
      expect(adopted.status).toBe(200);
      const { path } = (await adopted.json()) as { path: string };
      expect(readFileSync(file(path, b))).toEqual(fixture);
    },
  );

  it("uploads genuine PNG/SVG to the home only and deduplicates concurrent uploads by bytes", async () => {
    const bytes = png();
    const [x, y] = await Promise.all([
      upload([
        ["画面 (1).png", bytes],
        ["图标.svg", SVG],
      ]),
      upload([["different.png", bytes]]),
    ]);
    expect(x.status).toBe(200);
    expect(y.status).toBe(200);
    const first = (await x.json()) as any;
    const second = (await y.json()) as any;
    expect(first.assets[0].id).toBe(second.assets[0].id);
    expect((await list()).length).toBe(2);
    expect(
      readdirSync(join(home, MANAGED_DIRECTORY)).filter((name) => !name.startsWith(".")),
    ).toHaveLength(2);
    expect(readdirSync(a).sort()).toEqual(["index.html", "素材 空间 (1)"].sort());
    expect(readdirSync(b)).toEqual(["index.html"]);
    const preview = await req(first.assets[0].previewUrl.replace("/api", ""));
    expect(preview.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await preview.arrayBuffer())).toEqual(bytes);
  });

  it("reuses a byte-identical ordinary project asset without creating another file", async () => {
    const existing = "素材 (原有)/本期.png";
    mkdirSync(join(b, "素材 (原有)"));
    writeFileSync(file(existing, b), png());
    const asset = ((await (await upload([["same-content.png", png()]])).json()) as any).assets[0];
    expect(await (await adopt(asset.id)).json()).toEqual({ path: existing, reused: true });
    expect(existsSync(join(b, "assets"))).toBe(false);
    expect(readFileSync(file(existing, b))).toEqual(png());
  });

  it("never overwrites collisions and coalesces concurrent adoption of the same bytes", async () => {
    const [one, two] = (
      (await (
        await upload([
          ["same.png", png(1)],
          ["same.png", png(2)],
        ])
      ).json()) as any
    ).assets;
    const initial = await adopt(one.id);
    expect(await initial.json()).toEqual({ path: "assets/global/same.png", reused: false });
    const results = await Promise.all([adopt(two.id), adopt(two.id), adopt(two.id)]);
    expect(results.map((res) => res.status)).toEqual([200, 200, 200]);
    const paths = await Promise.all(
      results.map((res) => res.json() as Promise<{ path: string; reused: boolean }>),
    );
    expect(new Set(paths.map((p) => p.path))).toEqual(new Set(["assets/global/same (2).png"]));
    expect(paths.filter((p) => !p.reused)).toHaveLength(1);
    expect(readFileSync(file("assets/global/same.png", b))).toEqual(png(1));
    expect(readFileSync(file("assets/global/same (2).png", b))).toEqual(png(2));
  });

  it("rejects invalid PNG/SVG and validates the entire multipart batch before promotion", async () => {
    const badPng = Buffer.from(png());
    badPng[badPng.length - 1] ^= 1;
    const unsafe = [
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><g shape-rendering="url(https://evil.example/x)"/></svg>',
      ),
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><g shape-rendering="crispEdges"><script>alert(1)</script></g></svg>',
      ),
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><g shape-rendering="crispEdges" onclick="alert(1)"/></svg>',
      ),

      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/p.png"/></svg>',
      ),
      Buffer.from(
        '<!DOCTYPE svg SYSTEM "https://evil.example/x"><svg xmlns="http://www.w3.org/2000/svg"/>',
      ),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>'),
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><style>@import "https://evil.example/x";</style></svg>',
      ),
    ];
    expect(
      (
        await upload([
          ["valid.svg", SVG],
          ["broken.png", badPng],
        ])
      ).status,
    ).toBe(415);
    for (const bytes of unsafe) expect((await upload([["unsafe.svg", bytes]])).status).toBe(415);
    expect((await upload([["not.png", SVG]])).status).toBe(415);
    expect((await upload([["thing.jpg", png()]])).status).toBe(415);
    expect((await upload([["CON.png", png()]])).status).toBe(415);
    expect(await list()).toEqual([]);
    expect(existsSync(join(home, MANAGED_DIRECTORY))).toBe(false);
  });

  it("rejects traversal, malformed IDs, missing project dirs, symlink/hardlink sources and missing files", async () => {
    const outside = join(temp, "outside.svg");
    writeFileSync(outside, SVG);
    symlinkSync(outside, file("escape.svg"));
    symlinkSync(join(a, "素材 空间 (1)"), file("alias"), "dir");
    writeFileSync(file("素材 空间 (1)/inner.svg"), SVG);
    linkSync(outside, file("hard.svg"));
    for (const path of [
      "../outside.svg",
      outside,
      "escape.svg",
      "alias/inner.svg",
      "hard.svg",
      "missing.svg",
      "assets/../../outside.svg",
      "a\\..\\outside.svg",
      ".media/hidden.svg",
    ]) {
      const result = await save(path);
      expect(result.status, path).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(await result.json())).not.toContain(temp);
    }
    const uploaded = ((await (await upload([["safe.svg", SVG]])).json()) as any).assets[0];
    for (const id of ["../outside.svg", "", "/etc/passwd", "sha256-zz", "x%2Fy"])
      expect((await adopt(id)).status).toBeGreaterThanOrEqual(400);
    expect((await adopt(uploaded.id, "missing")).status).toBe(404);
    rmSync(b, { recursive: true });
    expect((await adopt(uploaded.id)).status).toBe(404);
    expect(existsSync(b)).toBe(false);
  });

  it("refuses symlinked asset folders, preserves existing symlink names, and rejects tampered managed bytes", async () => {
    const outside = join(temp, "outside");
    mkdirSync(outside);
    const safe = ((await (await upload([["name.svg", SVG]])).json()) as any).assets[0];
    symlinkSync(outside, join(b, "assets"), "dir");
    expect((await adopt(safe.id)).status).toBe(409);
    expect(readdirSync(outside)).toEqual([]);
    rmSync(join(b, "assets"));
    mkdirSync(join(b, "assets", "global"), { recursive: true });
    const target = join(outside, "target.svg");
    symlinkSync(target, join(b, "assets", "global", "name.svg"));
    expect(await (await adopt(safe.id)).json()).toEqual({
      path: "assets/global/name (2).svg",
      reused: false,
    });
    expect(existsSync(target)).toBe(false);
    writeFileSync(join(home, MANAGED_DIRECTORY, safe.sha, "content.svg"), SVG_OTHER);
    expect((await list())[0]).toMatchObject({ id: safe.id, available: false });
    expect((await req(safe.previewUrl.replace("/api", ""))).status).toBe(404);
    expect((await adopt(safe.id)).status).toBe(404);
    expect((await upload([["name.svg", SVG]])).status).toBe(409);
  });

  it("never follows a symlinked managed storage directory", async () => {
    const outside = join(temp, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(home, ".mohen-studio"), "dir");
    expect((await upload([["safe.svg", SVG]])).status).toBe(503);
    expect(readdirSync(outside)).toEqual([]);
  });
});

describe("legacy cache visibility and integration", () => {
  it("preserves reusable metadata, exposes only verified safe cache PNG/SVG, leaves unavailable read-only", async () => {
    const root = join(home, ".media");
    const dir = join(root, `mu-v1-${sha(SVG).slice(0, 16)}`);
    mkdirSync(dir, { recursive: true });
    const cached = join(dir, "old.svg");
    writeFileSync(cached, SVG);
    writeFileSync(join(dir, ".hf-complete"), "");
    const outside = join(temp, "outside.svg");
    writeFileSync(outside, SVG);
    writeFileSync(
      join(root, "manifest.jsonl"),
      [
        JSON.stringify({
          id: "old",
          type: "image",
          entity: "小帧",
          description: "legacy SVG",
          sha: sha(SVG),
          cached_path: cached,
          reusable: true,
        }),
        JSON.stringify({
          id: "audio",
          type: "bgm",
          sha: "abc",
          cached_path: join(root, "audio.mp3"),
          reusable: true,
        }),
        JSON.stringify({
          id: "outside",
          type: "image",
          sha: sha(SVG),
          cached_path: outside,
          reusable: true,
        }),
        JSON.stringify({ id: "hidden", reusable: false }),
        "{ bad",
      ].join("\n"),
    );
    const assets = await list();
    expect(assets.map((asset) => asset.id)).toEqual(["old", "audio", "outside"]);
    expect(assets[0]).toMatchObject({
      entity: "小帧",
      description: "legacy SVG",
      name: "old.svg",
      available: true,
      source: "legacy",
      managed: false,
    });
    expect(assets.slice(1).every((asset) => asset.available === false && !asset.previewUrl)).toBe(
      true,
    );
    expect(JSON.stringify(assets)).not.toContain(temp);
    expect(await (await adopt("old")).json()).toEqual({
      path: "assets/global/old.svg",
      reused: false,
    });
    expect((await adopt("audio")).status).toBe(404);
    expect((await adopt("outside")).status).toBe(404);
    rmSync(cached);
    expect(readFileSync(file("assets/global/old.svg", b))).toEqual(SVG);
    expect((await list())[0].available).toBe(false);
  });

  it("is wired into createStudioApi and uses native same-origin write guard and refresh invalidation", async () => {
    const old = process.env.MOHEN_GLOBAL_ASSETS_HOME;
    process.env.MOHEN_GLOBAL_ASSETS_HOME = home;
    const invalidations: string[] = [];
    try {
      const full = createStudioApi({
        resolveProject: project,
        listProjects: () => [project("A"), project("B")],
        invalidateProjectSignature: (dir: string) => invalidations.push(dir),
        runtimeUrl: "/runtime.js",
      } as unknown as StudioApiAdapter);
      writeFileSync(file("good.svg"), SVG);
      const send = (path: string, data: any, origin = "http://localhost") =>
        full.request(`http://localhost${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: origin },
          body: JSON.stringify(data),
        });
      expect(
        (await send("/projects/A/assets/global/save", { path: "good.svg" }, "https://evil.example"))
          .status,
      ).toBe(403);
      expect(await list()).toEqual([]);
      const result = await send("/projects/A/assets/global/save", { path: "good.svg" });
      expect(result.status).toBe(200);
      const asset = ((await result.json()) as any).asset;
      expect((await send("/projects/B/assets/global/adopt", { assetId: asset.id })).status).toBe(
        200,
      );
      expect(invalidations).toContain(b);
      const files = await full.request("http://localhost/projects/B");
      expect(files.status).toBe(200);
      expect(JSON.stringify(await files.json())).toContain("assets/global/good.svg");
      const refused = await full.request("http://localhost/assets/global", {
        headers: { "Sec-Fetch-Site": "cross-site" },
      });
      expect(refused.status).toBe(403);
      const foreignPatch = await full.request(
        `http://localhost/assets/global/${asset.id}/metadata`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
          body: JSON.stringify({ favorite: true }),
        },
      );
      expect(foreignPatch.status).toBe(403);
      const foreignPreview = await full.request(
        `http://localhost/assets/global/${asset.id}/preview`,
        {
          headers: { "Sec-Fetch-Site": "cross-site" },
        },
      );
      expect(foreignPreview.status).toBe(403);
      const ownPatch = await full.request(`http://localhost/assets/global/${asset.id}/metadata`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: "http://localhost" },
        body: JSON.stringify({ favorite: true, tags: ["素材"] }),
      });
      expect(ownPatch.status).toBe(200);
      expect(((await ownPatch.json()) as any).asset).toMatchObject({
        favorite: true,
        tags: ["素材"],
      });
    } finally {
      if (old === undefined) delete process.env.MOHEN_GLOBAL_ASSETS_HOME;
      else process.env.MOHEN_GLOBAL_ASSETS_HOME = old;
    }
  });
});
