// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  linkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createStudioApi } from "../createStudioApi";
import { createProjectTransfer, PROJECT_PACKAGE_LIMIT } from "../helpers/mohenProjectTransfer";
import type { StudioApiAdapter } from "../types";

let dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});
const headers = { "x-mohen-project-transfer": "1", "content-type": "application/octet-stream" };
const workspace = JSON.stringify({
  active: "main",
  chats: [
    {
      id: "main",
      name: "制作",
      pending: [],
      messages: [
        {
          id: "msg",
          text: "修改画面",
          references: [
            {
              id: "position",
              kind: "position",
              anchors: [
                {
                  id: "anchor",
                  label: "标题",
                  sourceFile: "index.html",
                  seconds: 0.5,
                  coordinateSpace: {
                    width: 1920,
                    height: 1080,
                    origin: "composition-top-left",
                    unit: "px",
                  },
                  bounds: { x: 0, y: 0, width: 100, height: 20 },
                  center: { x: 50, y: 10 },
                  styles: { color: "white" },
                },
              ],
            },
          ],
          assets: ["assets/token-counter.png"],
          scope: { composition: "index.html", time: 0.5 },
        },
        { id: "answer", role: "assistant", text: "完成", agentRunId: "historical", references: [] },
      ],
    },
  ],
});
function fixture(busy = false, unsupported = false) {
  const root = mkdtempSync(join(tmpdir(), "mohen-portability-"));
  dirs.push(root);
  const data = join(root, "projects");
  const project = join(data, "演示");
  mkdirSync(project, { recursive: true });
  const put = (name: string, content: string | Buffer) => {
    const file = join(project, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  put("index.html", '<div data-composition-id="demo">Editable</div>');
  put("shots/part.html", "<div>shot</div>");
  put("assets/photo.png", Buffer.from([0, 255, 21]));
  put("assets/token-counter.png", "visual asset");
  put("assets/token-counter.json", "{}");
  put("mohen-workspace.json", workspace);
  put(".hyperframes/studio-motion.json", '{"motions":[]}');
  put(".hyperframes/studio-manual-edits.json", "{}");
  put(".hyperframes/prepared-assets/clip.mp4", "prepared");
  put(".media/custom.wav", "media");
  const list = () =>
    readdirSync(data, { withFileTypes: true })
      .filter(
        (e) =>
          e.isDirectory() &&
          (existsSync(join(data, e.name, "index.html")) ||
            existsSync(join(data, e.name, e.name + ".html"))),
      )
      .map((e) => ({ id: e.name, dir: join(data, e.name) }));
  const adapter: StudioApiAdapter = {
    listProjects: list,
    resolveProject: (id) => list().find((p) => p.id === id) ?? null,
    ...(unsupported ? {} : { projectTransfer: createProjectTransfer(data, () => busy) }),
    bundle: async () => null,
    lint: () => ({ findings: [] }),
    runtimeUrl: "/runtime",
    rendersDir: () => root,
    startRender: () => ({ id: "job", status: "complete", progress: 100, outputPath: "out.mp4" }),
  };
  const api = createStudioApi(adapter, { allowedHosts: ["remote.test"] });
  const exp = (h: Record<string, string> = headers, host = "localhost") =>
    api.request(
      "http://" + host + "/mohen/project-transfer/" + encodeURIComponent("演示") + "/export",
      { method: "POST", headers: h },
    );
  const imp = (bytes: Buffer, h: Record<string, string> = headers) =>
    api.request("http://localhost/mohen/project-transfer/import", {
      method: "POST",
      headers: h,
      body: new Uint8Array(bytes),
    });
  return { data, project, put, exp, imp, list };
}
function archive(files: [string, string][], entry = "index.html") {
  const manifest = Buffer.from(
    JSON.stringify({
      version: 1,
      sourceId: "Demo",
      entry,
      files: files.map(([path, data]) => ({
        path,
        size: Buffer.byteLength(data),
        sha256: createHash("sha256").update(data).digest("hex"),
      })),
    }),
  );
  const prefix = Buffer.alloc(12);
  prefix.write("MOHENPK1");
  prefix.writeUInt32BE(manifest.length, 8);
  return Buffer.concat([prefix, manifest, ...files.map(([, data]) => Buffer.from(data))]);
}
describe("local MoHen project portability", () => {
  it("round trips real editable source, media, project-owned metadata and conversation bytes; does not overwrite or restore account state", async () => {
    const f = fixture();
    f.put(
      "mohen-segments.json",
      '{"version":1,"segments":[{"id":"seg-a","name":"第一段","start":0,"end":1,"source":"range"}],"activeSegmentId":"seg-a"}',
    );
    f.put("mohen-production.json", '{"version":1,"checked":["script"],"notes":"人工核对"}');
    for (const name of [
      ".git/config",
      ".env",
      "credentials.json",
      "api-key.json",
      "auth/user.json",
      "node_modules/dep/index.js",
      ".mohen-agent-runs/run.json",
      ".mohen-workbuddy-profile/auth.json",
      ".hyperframes/history/history.json",
      ".hyperframes/requests/request.json",
      "cache/file.png",
      "package.json",
      "hyperframes.json",
      "scripts/run.ps1",
    ])
      f.put(name, "PRIVATE_MARKER");
    const response = await f.exp();
    expect(response.status).toBe(200);
    expect(Number(response.headers.get("x-mohen-project-excluded-count"))).toBeGreaterThan(0);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.includes("PRIVATE_MARKER")).toBe(false);
    const result = await f.imp(bytes);
    expect(result.status).toBe(201);
    const { id, fileCount } = await result.json();
    expect(id).toMatch(/^演示-import-[a-f0-9]+$/);
    expect(fileCount).toBe(12);
    const imported = join(f.data, id);
    for (const name of [
      "index.html",
      "shots/part.html",
      "assets/photo.png",
      "assets/token-counter.png",
      "assets/token-counter.json",
      "mohen-workspace.json",
      "mohen-production.json",
      "mohen-segments.json",
      ".hyperframes/studio-motion.json",
      ".hyperframes/studio-manual-edits.json",
      ".hyperframes/prepared-assets/clip.mp4",
      ".media/custom.wav",
    ])
      expect(readFileSync(join(imported, name))).toEqual(readFileSync(join(f.project, name)));
    expect(existsSync(join(imported, ".git"))).toBe(false);
    expect(existsSync(join(imported, ".mohen-agent-runs"))).toBe(false);
    expect(f.list()).toHaveLength(2);
    const again = await f.imp(bytes);
    expect(again.status).toBe(201);
    expect((await again.json()).id).not.toBe(id);
    expect(f.list()).toHaveLength(3);
  });
  it.each([
    "../escape.html",
    "/abs.html",
    "C:/outside.html",
    "assets/../outside.html",
    "assets\\evil.html",
    "NUL.txt",
    "file.html:secret",
    "x/.. /bad.html",
    "x/．．/bad.html",
    "x/CON.png",
    ".env.json",
    "node_modules/p.js",
    "credentials.json",
    ".mohen-agent-runs/run.json",
    ".hyperframes/history/data.json",
    "package.json",
    "x/AGENTS.md",
  ])("refuses forbidden archive path %s without publishing project", async (path) => {
    const f = fixture();
    const result = await f.imp(
      archive([
        ["index.html", "ok"],
        [path, "bad"],
      ]),
    );
    expect(result.status).toBe(400);
    expect(f.list()).toHaveLength(1);
    expect(readdirSync(f.data)).toEqual(["演示"]);
  });
  it.each([
    [["index.html", "again"]],
    [
      ["A.html", "one"],
      ["a.html", "two"],
    ],
    [
      ["assets/X.png", "one"],
      ["Assets/Y.png", "two"],
    ],
    [
      ["assets", "file"],
      ["assets/a.png", "one"],
    ],
  ])("rejects duplicate and case/prefix conflicts %j", async (extra) => {
    const f = fixture();
    expect(
      (await f.imp(archive([["index.html", "ok"], ...(extra as [string, string][])]))).status,
    ).toBe(400);
  });
  it("rejects broken hashes, bad workspace, trailing bytes, truncated bytes and oversized declared body", async () => {
    const f = fixture();
    const bytes = archive([["index.html", "ok"]]);
    const bad = Buffer.from(bytes);
    bad[bad.length - 1] = 33;
    for (const packageBytes of [
      bad,
      bytes.subarray(0, -1),
      Buffer.concat([bytes, Buffer.from("x")]),
      Buffer.from("wrong"),
      archive([
        ["index.html", "ok"],
        ["mohen-workspace.json", '{"active":"fake","chats":[]}'],
      ]),
    ])
      expect((await f.imp(packageBytes)).status).toBe(400);
    expect(
      (await f.imp(bytes, { ...headers, "content-length": String(PROJECT_PACKAGE_LIMIT + 1) }))
        .status,
    ).toBe(413);
    expect(f.list()).toHaveLength(1);
  });
  it("refuses an oversized project before reading its assets", async () => {
    const f = fixture();
    f.put("large.mp4", "");
    truncateSync(join(f.project, "large.mp4"), PROJECT_PACKAGE_LIMIT + 1);
    expect((await f.exp()).status).toBe(413);
    expect(f.list()).toHaveLength(1);
  });
  it("refuses outside links and hard links, and busy projects", async () => {
    const f = fixture();
    const external = join(dirname(f.data), "outside.html");
    writeFileSync(external, "private");
    // Windows file symlinks require Developer Mode or elevation. A directory
    // junction exercises the same reparse-point escape guard without either.
    const escape = join(f.project, "escape");
    if (process.platform === "win32") {
      const outsideDir = join(dirname(f.data), "outside-dir");
      mkdirSync(outsideDir);
      writeFileSync(join(outsideDir, "private.html"), "private");
      symlinkSync(outsideDir, escape, "junction");
    } else {
      symlinkSync(external, escape);
    }
    expect((await f.exp()).status).toBe(409);
    rmSync(escape);
    linkSync(external, join(f.project, "hard.html"));
    expect((await f.exp()).status).toBe(409);
    expect((await fixture(true).exp()).status).toBe(409);
  });
  it("denies cross-origin, proxy-forwarded, missing header, non-loopback and disabled adapter", async () => {
    const f = fixture();
    expect((await f.exp({})).status).toBe(403);
    expect((await f.exp({ ...headers, origin: "https://evil.test" })).status).toBe(403);
    expect((await f.exp({ ...headers, "sec-fetch-site": "same-site" })).status).toBe(403);
    expect((await f.exp({ ...headers, "x-forwarded-host": "localhost" })).status).toBe(403);
    expect((await f.exp(headers, "remote.test")).status).toBe(403);
    expect((await fixture(false, true).exp()).status).toBe(501);
  });
});
