// @vitest-environment node
// Preserve Origin/Host/Sec-Fetch-Site headers for security boundary tests.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createStudioApi } from "../createStudioApi";
import {
  createProjectNavigationStore,
  revealListedProject,
} from "../helpers/mohenProjectNavigation";
import type { ProjectNavigationSnapshot, StudioApiAdapter } from "../types";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const old = new Date("2025-01-01T00:00:00Z");
const recent = new Date("2026-01-01T00:00:00Z");
const newest = new Date("2026-07-01T00:00:00Z");

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "mohen-nav-"));
  dirs.push(root);
  const data = join(root, "projects");
  mkdirSync(data);
  const file = join(data, ".mohen-project-navigation.json");
  const list = () =>
    readdirSync(data, { withFileTypes: true })
      .filter((e) => e.isDirectory() || e.isSymbolicLink())
      .map((e) => ({ id: e.name, title: e.name, dir: join(data, e.name) }));
  const history = vi.fn(async () => null);
  const launch = vi.fn(async (_dir: string) => {});
  const cacheInvalidation = vi.fn();
  const makeAdapter = (): StudioApiAdapter => ({
    listProjects: list,
    projectNavigation: createProjectNavigationStore(data, list),
    revealProject: (id) => revealListedProject(data, list(), id, launch),
    resolveProject: (id) => list().find((p) => p.id === id) ?? null,
    bundle: async () => null,
    lint: () => ({ findings: [] }),
    runtimeUrl: "/runtime",
    rendersDir: () => root,
    startRender: () => ({ id: "job", status: "complete", progress: 100, outputPath: "out.mp4" }),
    history,
    invalidateProjectSignature: cacheInvalidation,
  });
  let app = createStudioApi(makeAdapter(), { allowedHosts: ["remote.test"] });
  const restart = () => {
    app = createStudioApi(makeAdapter(), { allowedHosts: ["remote.test"] });
  };
  const get = (url: string) => app.request("http://localhost" + url);
  const patch = (body: unknown, headers: HeadersInit = {}) =>
    app.request("http://localhost/mohen/navigation", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...Object.fromEntries(new Headers(headers)) },
      body: JSON.stringify(body),
    });
  const change = async (body: unknown): Promise<ProjectNavigationSnapshot> => {
    const res = await patch(body);
    expect(res.status).toBe(200);
    return await res.json();
  };
  const snapshot = async (): Promise<ProjectNavigationSnapshot> => {
    const res = await get("/mohen/navigation");
    expect(res.status).toBe(200);
    return await res.json();
  };
  const reveal = (id: string, headers: HeadersInit = {}) =>
    app.request("http://localhost/projects/" + encodeURIComponent(id) + "/reveal", {
      method: "POST",
      headers,
    });
  const project = (id: string, mtime = old) => {
    const dir = join(data, id);
    mkdirSync(dir);
    const authored = join(dir, "index.html");
    writeFileSync(authored, "project contents: " + id);
    utimesSync(authored, newest, mtime);
    return dir;
  };
  return {
    root,
    data,
    file,
    list,
    history,
    cacheInvalidation,
    launch,
    get,
    patch,
    change,
    snapshot,
    restart,
    reveal,
    project,
  };
}

describe("MoHen navigation durable local project management", () => {
  it("has no seeded metadata or mock projects in an empty folder", async () => {
    const f = fixture();
    expect(await f.snapshot()).toEqual({
      projects: [],
      trashedProjects: [],
      groups: [],
      sort: "recent",
      chatPins: {},
    });
    expect(existsSync(f.file)).toBe(false);
    const next = await f.change({ type: "createGroup", name: "我的工作" });
    expect(next.groups).toEqual([{ id: expect.any(String), name: "我的工作" }]);
    f.restart();
    expect(await f.snapshot()).toEqual(next);
  });

  it("persists aliases, grouping, pins, manual order and reversible trash without moving or rewriting a project", async () => {
    const f = fixture();
    const alpha = f.project("alpha", old);
    f.project("beta", recent);
    mkdirSync(join(f.data, "navigation"));
    const original = readFileSync(join(alpha, "index.html"), "utf8");
    expect((await f.snapshot()).projects.map((p) => p.id)).toEqual(["beta", "alpha", "navigation"]);
    const group = (await f.change({ type: "createGroup", name: "短视频" })).groups[0]!;
    const renamed = await f.change({ type: "rename", id: "alpha", title: "中文项目" });
    expect(renamed.projects.find((p) => p.id === "alpha")).toMatchObject({
      title: "中文项目",
      dir: alpha,
    });
    await f.change({ type: "group", id: "alpha", groupId: group.id });
    await f.change({ type: "pin", id: "alpha", pinned: true });
    await f.change({ type: "pinChat", id: "alpha", chatId: "c1", pinned: true });
    await f.change({ type: "pinChat", id: "alpha", chatId: "c1", pinned: true });
    await f.change({ type: "sort", sort: "manual" });
    await f.change({ type: "reorder", ids: ["navigation", "beta", "alpha"] });
    const removed = await f.change({ type: "trash", id: "alpha", trashed: true });
    expect(removed.projects.map((p) => p.id)).toEqual(["navigation", "beta"]);
    expect(removed.trashedProjects).toEqual([
      expect.objectContaining({ id: "alpha", title: "中文项目", pinned: true, groupId: group.id }),
    ]);
    expect(removed.chatPins).toEqual({ alpha: ["c1"] });
    expect(
      (await (await f.get("/projects")).json()).projects.map((p: { id: string }) => p.id),
    ).toEqual(["navigation", "beta"]);
    expect(readFileSync(join(alpha, "index.html"), "utf8")).toBe(original);
    expect(existsSync(join(f.data, "中文项目"))).toBe(false);
    f.restart();
    expect(await f.snapshot()).toEqual(removed);
    const restored = await f.change({ type: "trash", id: "alpha", trashed: false });
    expect(restored.projects.map((p) => p.id)).toEqual(["alpha", "navigation", "beta"]);
    expect(restored.projects[0]).toMatchObject({
      id: "alpha",
      title: "中文项目",
      dir: alpha,
      groupId: group.id,
    });
    expect(restored.trashedProjects).toEqual([]);
    const list = await (await f.get("/projects")).json();
    expect(list.projects[0]).toMatchObject({ id: "alpha", title: "中文项目" });
    expect((await (await f.get("/projects/navigation")).json()).id).toBe("navigation");
    expect(readFileSync(join(alpha, "index.html"), "utf8")).toBe(original);
    expect(f.history).not.toHaveBeenCalled();
    expect(f.cacheInvalidation).not.toHaveBeenCalled();
  });

  it("uses authored modification time, not access time or cache/render timestamps", async () => {
    const f = fixture();
    const a = f.project("a", old);
    const b = f.project("b", recent);
    for (const cache of [".thumbnails", "renders", ".waveform-cache", "node_modules"]) {
      const path = join(a, cache);
      mkdirSync(path);
      writeFileSync(join(path, "generated.txt"), "generated");
      utimesSync(join(path, "generated.txt"), newest, newest);
    }
    const first = await f.snapshot();
    expect(first.projects.map((p) => p.id)).toEqual(["b", "a"]);
    expect(first.projects[1]?.updatedAt).toBe(old.getTime());
    mkdirSync(join(a, "compositions"));
    writeFileSync(join(a, "compositions", "scene.html"), "authored");
    utimesSync(join(a, "compositions", "scene.html"), old, newest);
    expect((await f.snapshot()).projects[0]).toMatchObject({
      id: "a",
      updatedAt: newest.getTime(),
    });
    utimesSync(join(b, "index.html"), newest, recent);
    expect((await f.snapshot()).projects.map((p) => p.id)).toEqual(["a", "b"]);
  });

  it("reorders only the submitted subset and serializes concurrent mutations", async () => {
    const f = fixture();
    for (const id of ["a", "b", "c", "d"]) f.project(id);
    await f.change({ type: "sort", sort: "manual" });
    expect(
      (await f.change({ type: "reorder", ids: ["d", "b"] })).projects.map((p) => p.id),
    ).toEqual(["a", "d", "c", "b"]);
    const [pin, rename] = await Promise.all([
      f.patch({ type: "pin", id: "a", pinned: true }),
      f.patch({ type: "rename", id: "a", title: "A pinned" }),
    ]);
    expect(pin.status).toBe(200);
    expect(rename.status).toBe(200);
    expect((await f.snapshot()).projects[0]).toMatchObject({
      id: "a",
      title: "A pinned",
      pinned: true,
    });
  });

  it("does not hide a new folder replacing the trashed project's old path", async () => {
    const f = fixture();
    const before = f.project("replace");
    await f.change({ type: "trash", id: "replace", trashed: true });
    renameSync(before, join(f.root, "old-project"));
    f.project("replace", newest);
    f.restart();
    expect((await f.snapshot()).projects.map((p) => p.id)).toEqual(["replace"]);
    expect((await f.snapshot()).trashedProjects).toHaveLength(0);
  });

  it("rejects invalid IDs, actions, duplicate groups, invalid order and cross-origin writes", async () => {
    const f = fixture();
    f.project("a");
    f.project("b");
    await f.change({ type: "createGroup", name: "Group" });
    for (const body of [
      { type: "rename", id: "a", title: "" },
      { type: "rename", id: "a", title: "x\n" },
      { type: "pin", id: "a", pinned: "true" },
      { type: "group", id: "a", groupId: "missing" },
      { type: "reorder", ids: ["a", "a"] },
      { type: "reorder", ids: ["a", "missing"] },
      { type: "sort", sort: "invalid" },
      { type: "delete", id: "a" },
    ])
      expect((await f.patch(body)).status).toBe(400);
    expect((await f.patch({ type: "trash", id: "../x", trashed: true })).status).toBe(404);
    expect((await f.patch({ type: "rename", id: "a", title: "b" })).status).toBe(409);
    expect((await f.patch({ type: "createGroup", name: "group" })).status).toBe(409);
    expect(
      (
        await f.patch(
          { type: "trash", id: "a", trashed: true },
          {
            Origin: "https://elsewhere.test",
            "Sec-Fetch-Site": "cross-site",
          },
        )
      ).status,
    ).toBe(403);
    expect((await f.snapshot()).projects).toHaveLength(2);
  });

  it("leaves invalid navigation metadata untouched and keeps the canonical project folder usable", async () => {
    const f = fixture();
    f.project("a");
    writeFileSync(f.file, "{broken-json");
    const res = await f.get("/mohen/navigation");
    expect(res.status).toBe(503);
    expect((await f.patch({ type: "pin", id: "a", pinned: true })).status).toBe(503);
    expect(readFileSync(f.file, "utf8")).toBe("{broken-json");
    expect(await (await f.get("/projects")).json()).toMatchObject({
      projects: [{ id: "a" }],
      navigationError: expect.any(String),
    });
  });

  it.skipIf(process.platform === "win32")(
    "refuses a symlink manifest without modifying or reading its target",
    async () => {
      const f = fixture();
      f.project("a");
      const external = join(f.root, "outside.json");
      const original = '{"version":1,"projects":[],"groups":[],"sort":"recent"}';
      writeFileSync(external, original);
      symlinkSync(external, f.file);
      expect((await f.get("/mohen/navigation")).status).toBe(503);
      expect((await f.patch({ type: "trash", id: "a", trashed: true })).status).toBe(503);
      expect(readFileSync(external, "utf8")).toBe(original);
    },
  );
});

describe("Reveal project folder", () => {
  it("passes only the actual listed directory to the local opener and not through project edit history", async () => {
    const f = fixture();
    const dir = f.project("中文 项目 #1");
    expect((await f.reveal("中文 项目 #1")).status).toBe(200);
    expect(f.launch).toHaveBeenCalledExactlyOnceWith(resolve(dir));
    expect(f.history).not.toHaveBeenCalled();
    expect(f.cacheInvalidation).not.toHaveBeenCalled();
    expect((await f.reveal("../outside")).status).toBe(404);
    expect((await f.reveal("missing")).status).toBe(404);
    expect((await f.reveal("中文 项目 #1", { Host: "remote.test" })).status).toBe(403);
    expect((await f.reveal("中文 项目 #1", { "X-Forwarded-Host": "remote.test" })).status).toBe(
      403,
    );
    expect(
      (
        await f.reveal("中文 项目 #1", {
          Origin: "https://other.test",
          "Sec-Fetch-Site": "cross-site",
        })
      ).status,
    ).toBe(403);
    expect(f.launch).toHaveBeenCalledTimes(1);
    f.launch.mockRejectedValueOnce(new Error("not installed"));
    expect((await f.reveal("中文 项目 #1")).status).toBe(501);
  });

  it.skipIf(process.platform === "win32")(
    "refuses resource-manager launches for an outside-root symbolic link",
    async () => {
      const f = fixture();
      const external = join(f.root, "external");
      mkdirSync(external);
      symlinkSync(external, join(f.data, "link"));
      expect((await f.reveal("link")).status).toBe(403);
      expect(f.launch).not.toHaveBeenCalled();
    },
  );
});
