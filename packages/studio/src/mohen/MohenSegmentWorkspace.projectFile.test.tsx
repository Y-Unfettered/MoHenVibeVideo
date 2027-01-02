// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MohenSegmentWorkspaceWithProjectFile,
  hydrateSegmentWorkspace,
} from "./MohenSegmentWorkspace";
import { usePlayerStore } from "../player/store/playerStore";
import { studioFileContentVersion } from "../utils/studioFileVersion";
import {
  serializeSegmentProjectMetadata,
  parseSegmentProjectMetadata,
} from "./mohenSegmentProjectMetadata";
import { saveSegmentWorkspace } from "./mohenSegmentWorkspaceModel";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const files = new Map<string, string>();
const queue = { jobs: [], startRender: vi.fn(async () => "job-1"), cancelRender: vi.fn() };
const first = { id: "manual", name: "迁移分段", start: 1, end: 2, source: "range" as const };
const response = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
async function mount(id: string) {
  await act(async () =>
    root.render(
      <MohenSegmentWorkspaceWithProjectFile
        key={id}
        projectId={id}
        activeCompPath="index.html"
        showToast={vi.fn()}
        renderQueue={queue}
      />,
    ),
  );
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.querySelector(".mh-segment-chips")).toBeTruthy();
  });
}
function click(label: string) {
  const b = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label));
  expect(b).toBeTruthy();
  act(() => b!.click());
}
beforeEach(() => {
  files.clear();
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  usePlayerStore.setState({
    duration: 6,
    currentTime: 0,
    elements: [
      {
        id: "scene-a",
        tag: "div",
        label: "SceneA",
        start: 0,
        duration: 3,
        track: 0,
        compositionSrc: "a.html",
      },
      {
        id: "scene-b",
        tag: "div",
        label: "SceneB",
        start: 3,
        duration: 3,
        track: 0,
        compositionSrc: "b.html",
      },
    ],
    selectedElementIds: new Set<string>(),
    rangeSelection: null,
    inPoint: null,
    outPoint: null,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const id = input.match(/\/projects\/([^/]+)\/files\/mohen-segments.json/)?.[1];
      if (!id) throw Error("Unexpected path " + input);
      const current = files.get(id),
        version = current === undefined ? null : await studioFileContentVersion(current);
      if (init?.method !== "PUT") return response({ content: current ?? "", version });
      const headers = new Headers(init.headers),
        content = String(init.body);
      if (
        (current === undefined && headers.get("If-None-Match") !== "*") ||
        (current !== undefined && headers.get("If-Match") !== version)
      )
        return response({ currentVersion: version, currentContent: current ?? null }, 409);
      files.set(id, content);
      return response({ version: await studioFileContentVersion(content) });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
describe("segment project sidecar actual panel wiring", () => {
  it("creates a named segment in the project file, restores after migration and never transfers job IDs", async () => {
    await mount("original");
    click("SceneB");
    click("从选中片段/范围新建");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(files.get("original")).toContain("分段 3");
    });
    const portable = parseSegmentProjectMetadata(files.get("original")!)!;
    expect(portable.segments.find((s) => s.name === "分段 3")).toMatchObject({
      start: 3,
      end: 6,
      source: "selection",
    });
    expect(files.get("original")).not.toContain("jobId");
    files.set("imported", files.get("original")!);
    await mount("imported");
    expect(host.textContent).toContain("分段 3");
    expect(host.querySelector('input[aria-label="分段名称"]')).toBeTruthy();
    expect(host.textContent).not.toContain("查看成片");
  });
  it("migrates old local definitions only if the project file is absent, not stale completed artifacts", async () => {
    saveSegmentWorkspace("old", {
      activeSegmentId: first.id,
      segments: [
        {
          ...first,
          status: "complete",
          progress: 100,
          jobId: "old-ledger",
          renderedStart: 1,
          renderedEnd: 2,
        },
      ],
    });
    await mount("old");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(files.get("old")).toContain("迁移分段");
    });
    expect(files.get("old")).not.toContain("old-ledger");
    const raw = files.get("old")!;
    files.set("new", raw);
    await mount("new");
    expect(host.textContent).toContain("迁移分段");
    expect(host.textContent).not.toContain("查看成片");
    expect(
      hydrateSegmentWorkspace(parseSegmentProjectMetadata(raw)!, {
        segments: [{ ...first, start: 0, status: "complete", progress: 100, jobId: "wrong-range" }],
        activeSegmentId: first.id,
      }).segments[0],
    ).toMatchObject({ status: "idle", progress: 0 });
  });
  it("retains local draft on concurrent conflict and does not overwrite the other project file", async () => {
    files.set(
      "original",
      serializeSegmentProjectMetadata({ segments: [first], activeSegmentId: first.id }),
    );
    await mount("original");
    const remote = serializeSegmentProjectMetadata({
      segments: [{ ...first, name: "另一个窗口" }],
      activeSegmentId: first.id,
    });
    files.set("original", remote);
    click("SceneB");
    click("从选中片段/范围新建");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain("分段未同步");
    });
    expect(host.textContent).toContain("分段 4");
    expect(files.get("original")).toBe(remote);
  });
});
