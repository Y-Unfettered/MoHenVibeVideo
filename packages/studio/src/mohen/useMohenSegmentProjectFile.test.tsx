// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMohenSegmentProjectFile } from "./useMohenSegmentProjectFile";
import { studioFileContentVersion, studioFileRevision } from "../utils/studioFileVersion";
import { serializeSegmentProjectMetadata } from "./mohenSegmentProjectMetadata";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const files = new Map<string, string>();
const calls: { project: string; expected: string | null; missing: string | null }[] = [];
const response = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let api: ReturnType<typeof useMohenSegmentProjectFile>;
const draft = (name: string) => ({
  segments: [{ id: "first", name, start: 0, end: 2, source: "range" as const }],
  activeSegmentId: "first",
});
function Panel({ projectId }: { projectId: string }) {
  api = useMohenSegmentProjectFile(projectId);
  return null;
}
async function mount(projectId: string) {
  await act(async () => root.render(<Panel projectId={projectId} />));
  return api;
}
beforeEach(() => {
  files.clear();
  calls.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const project = input.match(/\/projects\/([^/]+)\/files\/mohen-segments.json/)?.[1];
      if (!project) throw new Error("Unexpected path " + input);
      const current = files.get(project);
      const version = current === undefined ? null : await studioFileContentVersion(current);
      if (init?.method !== "PUT") return response({ content: current ?? "", version });
      const headers = new Headers(init.headers);
      const expected = headers.get("If-Match");
      const missing = headers.get("If-None-Match");
      calls.push({ project, expected, missing });
      if (
        (current === undefined && missing !== "*") ||
        (current !== undefined && expected !== version)
      )
        return response({ currentVersion: version, currentContent: current ?? null }, 409);
      const body = String(init.body);
      files.set(project, body);
      return response({ version: await studioFileContentVersion(body) });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
describe("portable segment metadata ETag writer", () => {
  it("creates then serializes concurrent updates without invalidating native composition", async () => {
    const rev = studioFileRevision();
    const a = await mount("A");
    expect(await a.read()).toBeNull();
    await Promise.all([a.write(draft("一")), a.write(draft("二"))]);
    expect(calls).toEqual([
      { project: "A", expected: null, missing: "*" },
      {
        project: "A",
        expected: await studioFileContentVersion(serializeSegmentProjectMetadata(draft("一"))),
        missing: null,
      },
    ]);
    expect(await a.read()).toMatchObject(draft("二"));
    expect(studioFileRevision()).toBe(rev);
  });
  it("never overwrites concurrent remote updates and blocks later queued writes until explicit read", async () => {
    files.set("A", serializeSegmentProjectMetadata(draft("原始")));
    const a = await mount("A");
    await a.read();
    files.set("A", serializeSegmentProjectMetadata(draft("其他窗口")));
    const results = await Promise.allSettled([
      a.write(draft("我的草稿")),
      a.write(draft("稍后草稿")),
    ]);
    expect(results.map((x) => x.status)).toEqual(["rejected", "rejected"]);
    expect(calls).toHaveLength(1);
    expect(files.get("A")).toBe(serializeSegmentProjectMetadata(draft("其他窗口")));
    expect(await a.read()).toMatchObject(draft("其他窗口"));
  });
  it("rejects corrupt existing metadata and isolates queued writes across project changes", async () => {
    files.set("A", "{corrupt");
    const a = await mount("A");
    await expect(a.read()).rejects.toThrow();
    await expect(a.write(draft("不可覆盖"))).rejects.toThrow();
    expect(files.get("A")).toBe("{corrupt");
    const b = await mount("B");
    expect(await b.read()).toBeNull();
    const pending = b.write(draft("B"));
    const c = await mount("C");
    expect(await c.read()).toBeNull();
    await c.write(draft("C"));
    await pending;
    expect(files.get("B")).toBe(serializeSegmentProjectMetadata(draft("B")));
    expect(files.get("C")).toBe(serializeSegmentProjectMetadata(draft("C")));
  });
});
