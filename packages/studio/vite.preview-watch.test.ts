import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  isTransientProjectWatchPath,
  previewChangeOwner,
  previewChangePath,
} from "./vite.preview-watch";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("Vite preview change ownership", () => {
  it("names the project that owns a path, and none for a path outside every project", () => {
    const root = mkdtempSync(join(tmpdir(), "hf-vite-watch-"));
    dirs.push(root);
    const a = join(root, "external");
    const b = join(root, "external-other");
    for (const path of [a, b]) mkdirSync(path);
    const projects = new Map([
      [a, "symlink-project"],
      [b, "other-project"],
    ]);
    expect(previewChangeOwner(projects, join(a, "index.html"))).toEqual({
      projectDir: a,
      projectId: "symlink-project",
    });
    expect(previewChangeOwner(projects, join(b, "docs", "report.json"))?.projectId).toBe(
      "other-project",
    );
    expect(previewChangeOwner(projects, join(root, "outside.html"))).toBeNull();
  });

  it.each([
    { paths: posix, root: "/work/data/projects/actual-folder" },
    { paths: win32, root: "D:\\MoHenVibeVideo\\data\\projects\\actual-folder" },
  ])(
    "names only exact root chat metadata on $root, even if project id is different",
    ({ paths, root }) => {
      const sidecar = paths.join(root, "mohen-workspace.json");
      const nested = paths.join(root, "assets", "actual-folder", "mohen-workspace.json");
      const html = paths.join(root, "index.html");
      expect(previewChangePath(root, sidecar, paths.relative)).toBe("mohen-workspace.json");
      expect(
        previewChangePath(root, paths.join(root, "mohen-production.json"), paths.relative),
      ).toBe("mohen-production.json");
      expect(previewChangePath(root, paths.join(root, "mohen-segments.json"), paths.relative)).toBe(
        "mohen-segments.json",
      );
      const nestedSegment = paths.join(root, "assets", "mohen-segments.json");
      expect(previewChangePath(root, nestedSegment, paths.relative)).toBe(nestedSegment);
      const nestedProduction = paths.join(root, "assets", "mohen-production.json");
      expect(previewChangePath(root, nestedProduction, paths.relative)).toBe(nestedProduction);
      expect(previewChangePath(root, nested, paths.relative)).toBe(nested);
      expect(previewChangePath(root, html, paths.relative)).toBe(html);
    },
  );

  it("uses the nearest project when watched directories are nested", () => {
    const root = mkdtempSync(join(tmpdir(), "hf-vite-watch-"));
    dirs.push(root);
    const nested = join(root, "nested");
    mkdirSync(nested);
    expect(
      previewChangeOwner(
        new Map([
          [root, "root"],
          [nested, "nested"],
        ]),
        join(nested, "index.html"),
      )?.projectId,
    ).toBe("nested");
  });
});

describe("transient project watcher paths", () => {
  it.each([posix, win32])(
    "ignores process locks without ignoring sources or workspace",
    (paths) => {
      const project = paths.join("data", "projects", "test");
      for (const name of ["video-state-lock", "render-outputs-lock"]) {
        expect(isTransientProjectWatchPath(paths.join(project, ".hyperframes", name))).toBe(true);
        expect(
          isTransientProjectWatchPath(
            paths.join(project, ".hyperframes", name, "owner.pid-123.tmp"),
          ),
        ).toBe(true);
        expect(isTransientProjectWatchPath(paths.join(project, "assets", name, "image.png"))).toBe(
          false,
        );
      }
      for (const file of [
        "index.html",
        "mohen-workspace.json",
        ".hyperframes/video-state.json",
        "assets/photo.png",
      ]) {
        expect(isTransientProjectWatchPath(paths.join(project, file))).toBe(false);
      }
    },
  );
});
