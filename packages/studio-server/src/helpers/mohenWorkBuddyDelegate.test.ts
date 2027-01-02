import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkBuddyDelegate } from "./mohenWorkBuddyDelegate.js";

const cleanup: Array<() => void> = [];
afterEach(() =>
  cleanup
    .splice(0)
    .reverse()
    .forEach((fn) => fn()),
);
function fixture(allow = true, code = 0) {
  const root = mkdtempSync(join(tmpdir(), "mohen-wb-delegate-"));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "index.html");
  const skillPath = join(root, "SKILL.md");
  writeFileSync(file, "<h1>before</h1>");
  writeFileSync(skillPath, "HyperFrames fixture");
  const signal = new AbortController();
  const documents: string[] = [];
  const activity: Array<{ label: string; state: string; summary?: string }> = [];
  const bridge = createWorkBuddyDelegate({
    projectDir: root,
    skillPath,
    verify() {},
    native: {
      runner: async () => ({ code }),
      signal: signal.signal,
      outputDir: join(root, "renders"),
      projectId: "fixture",
      onCommittedDocuments: (paths) => documents.push(...paths),
    },
    authorize: async () => allow,
    activity: (label, state, summary) => activity.push({ label, state, summary }),
  });
  cleanup.push(() => bridge.close());
  bridge.bind("test-session");
  const call = (tool: string, input: Record<string, unknown>, id = tool) =>
    bridge.call({ sessionId: "", toolId: "mohen_" + tool, toolCallId: id, input });
  return { root, file, bridge, signal, call, activity, documents };
}

describe("WorkBuddy delegated HyperFrames project tools", () => {
  it("registers concrete tools and stages a real edit only until successful completion", async () => {
    const f = fixture();
    expect(f.bridge.definitions.map((d) => d.id)).toContain("mohen_run_hyperframes");
    expect(await f.call("list_project", {})).toMatchObject({
      status: "success",
      output: '["SKILL.md","index.html"]',
    });
    expect(await f.call("read_project", { path: "index.html" })).toMatchObject({
      status: "success",
      output: "<h1>before</h1>",
    });
    expect(
      await f.call("edit_source", { path: "index.html", before: "before", after: "after" }),
    ).toMatchObject({ status: "success" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
    f.bridge.commit();
    expect(readFileSync(f.file, "utf8")).toBe("<h1>after</h1>");
    expect(await f.call("list_project", {}, "late")).toMatchObject({ status: "error" });
  });

  it("commits actual Markdown documents and records their project-relative paths", async () => {
    const f = fixture();
    expect(
      await f.call("write_source", { path: "docs/story.md", content: "# 分镜\n\n标题入场" }),
    ).toMatchObject({ status: "success" });
    expect(f.documents).toEqual([]);
    f.bridge.commit();
    expect(readFileSync(join(f.root, "docs/story.md"), "utf8")).toBe("# 分镜\n\n标题入场");
    expect(f.documents).toEqual(["docs/story.md"]);
  });
  it("stages and commits more than twelve shot files in one long project", async () => {
    const f = fixture();
    for (let i = 0; i < 24; i++) {
      const result = await f.call(
        "write_source",
        { path: "shot-" + i + ".html", content: "<div>shot " + i + "</div>" },
        "shot-" + i,
      );
      expect(result.status).toBe("success");
    }
    f.bridge.commit();
    expect(readFileSync(join(f.root, "shot-23.html"), "utf8")).toBe("<div>shot 23</div>");
  });
  it("reads and repairs project static SVG with the normal source transaction, while rejecting active SVG", async () => {
    const f = fixture();
    const original =
      '<svg xmlns="http://www.w3.org/2000/svg"><text data-layout-ignore>Title</text></svg>';
    writeFileSync(join(f.root, "scene.svg"), original);
    expect(
      await f.call("read_project_range", { path: "scene.svg", offset: "0", length: "500" }),
    ).toMatchObject({ status: "success" });
    expect(
      await f.call("edit_source", {
        path: "scene.svg",
        before: "data-layout-ignore>",
        after: 'data-layout-ignore="true">',
      }),
    ).toMatchObject({ status: "success" });
    expect(
      await f.call("write_source", {
        path: "unsafe.svg",
        content: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      }),
    ).toMatchObject({ status: "error" });
    expect(f.activity.at(-1)).toMatchObject({
      state: "failed",
      summary: expect.stringContaining("静态 SVG"),
    });
    expect(readFileSync(join(f.root, "scene.svg"), "utf8")).toBe(original);
    f.bridge.commit();
    expect(readFileSync(join(f.root, "scene.svg"), "utf8")).toContain('data-layout-ignore="true"');
  });

  it("reports a readable diagnostic for a listed but unsupported binary asset", async () => {
    const f = fixture();
    writeFileSync(join(f.root, "scene.png"), "mock");
    const result = await f.call("read_project", { path: "scene.png" });
    expect(result).toMatchObject({
      status: "error",
      error: { message: expect.stringContaining("素材而非") },
    });
    expect(f.activity.at(-1)).toMatchObject({
      state: "failed",
      summary: expect.stringContaining("素材而非"),
    });
  });

  it("reports actual native validation failure in the visible trace", async () => {
    const f = fixture(true, 1);
    const result = await f.call("run_hyperframes", { command: "lint", times: "" });
    expect(result).toMatchObject({ status: "success" });
    expect(f.activity.at(-1)).toMatchObject({
      state: "failed",
      summary: "HyperFrames lint · 退出码 1",
    });
  });

  it("refuses foreign session, arbitrary command and duplicate calls", async () => {
    const f = fixture();
    expect(
      await f.bridge.call({
        sessionId: "other",
        toolId: "mohen_read_project",
        toolCallId: "1",
        input: { path: "index.html" },
      }),
    ).toMatchObject({ status: "error" });
    expect(() => f.bridge.commit()).toThrow();
    const g = fixture();
    expect(await g.call("exec_command", { command: "echo forbidden" })).toMatchObject({
      status: "error",
    });
    expect(() => g.bridge.commit()).toThrow();
    const h = fixture();
    await h.call("list_project", {});
    expect(await h.call("list_project", {})).toMatchObject({ status: "error" });
    expect(() => h.bridge.commit()).toThrow();
  });

  it("keeps staged edits and replay protection after a host-authorized rollover", async () => {
    const f = fixture();
    await f.call("read_project", { path: "index.html" }, "old-read");
    await f.call(
      "edit_source",
      { path: "index.html", before: "before", after: "draft" },
      "old-edit",
    );
    f.bridge.rebind("test-session", "next-session");
    expect(
      await f.bridge.call({
        sessionId: "next-session",
        toolId: "mohen_read_project",
        toolCallId: "next-read",
        input: { path: "index.html" },
      }),
    ).toMatchObject({ status: "success", output: "<h1>draft</h1>" });
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
    expect(
      await f.bridge.call({
        sessionId: "test-session",
        toolId: "mohen_read_project",
        toolCallId: "late",
        input: { path: "index.html" },
      }),
    ).toMatchObject({ status: "error" });
    expect(() => f.bridge.commit()).toThrow();
    const g = fixture();
    await g.call("read_project", { path: "index.html" }, "read-id");
    g.bridge.rebind("test-session", "next-session");
    expect(
      await g.bridge.call({
        sessionId: "next-session",
        toolId: "mohen_read_project",
        toolCallId: "read-id",
        input: { path: "index.html" },
      }),
    ).toMatchObject({ status: "error" });
    expect(() => g.bridge.commit()).toThrow();
  });
  it("refuses traversal and denies unapproved or stopped edits", async () => {
    const f = fixture(false);
    expect(await f.call("read_project", { path: "../secret.html" })).toMatchObject({
      status: "error",
    });
    expect(await f.call("read_project", { path: "index.html" }, "read")).toMatchObject({
      status: "success",
    });
    expect(
      await f.call("edit_source", { path: "index.html", before: "before", after: "after" }),
    ).toMatchObject({ status: "error" });
    expect(() => f.bridge.commit()).toThrow();
    expect(readFileSync(f.file, "utf8")).toBe("<h1>before</h1>");
    const g = fixture();
    await g.call("read_project", { path: "index.html" });
    await g.call("edit_source", { path: "index.html", before: "before", after: "after" });
    g.signal.abort();
    expect(() => g.bridge.commit()).toThrow();
    expect(readFileSync(g.file, "utf8")).toBe("<h1>before</h1>");
  });
});
