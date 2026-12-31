// @vitest-environment happy-dom

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayerStore, type TimelineElement } from "../player";
import { resolveAdoptedCompositionScope, useAdoptedAssetBridge } from "./useAdoptedAssetBridge";
import type { AdoptedAssetScope } from "./useTimelineAssetDropOps";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asset = "assets/global/example.png";
const inserted: TimelineElement = { id: "example", tag: "img", start: 2, duration: 3, track: 0 };
let root: Root;
let latest: ReturnType<typeof useAdoptedAssetBridge>;
const refresh = vi.fn(async () => {});
const drop = vi.fn(
  async (_path: string, _placement: { start: number; track: number }, _scope: AdoptedAssetScope) =>
    inserted as TimelineElement | undefined,
);

function Harness({
  project,
  composition,
  ready,
  nativeDrop = drop,
}: {
  project: string;
  composition: string | null;
  ready: boolean;
  nativeDrop?: typeof drop;
}) {
  latest = useAdoptedAssetBridge({
    projectId: project,
    compositionPath: composition,
    compositionReady: ready,
    refreshFileTree: refresh,
    dropAdoptedAsset: nativeDrop,
  });
  return null;
}

function render(
  project = "one",
  composition: string | null = "index.html",
  ready = true,
  nativeDrop = drop,
) {
  act(() => {
    usePlayerStore.setState({ timelineProjectId: project });
    root.render(
      <Harness project={project} composition={composition} ready={ready} nativeDrop={nativeDrop} />,
    );
  });
  return latest;
}

beforeEach(() => {
  root = createRoot(document.createElement("div"));
  drop.mockReset().mockResolvedValue(inserted);
  refresh.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  usePlayerStore.getState().reset();
});

describe("adopted asset host bridge", () => {
  it("uses the captured time, refreshes the native project tree, and uses the latest native handler without changing callback identities", async () => {
    const first = render();
    const captured = 2.25;
    usePlayerStore.setState({ currentTime: 9 });
    const updatedDrop = vi.fn<typeof drop>().mockResolvedValue(inserted);
    const next = render("one", "index.html", true, updatedDrop);
    expect(next.onAddAdoptedAssetAtTime).toBe(first.onAddAdoptedAssetAtTime);
    expect(next.onRefreshAssets).toBe(first.onRefreshAssets);

    await first.onRefreshAssets!();
    await first.onAddAdoptedAssetAtTime!(asset, captured);
    expect(refresh).toHaveBeenCalledOnce();
    expect(updatedDrop).toHaveBeenCalledWith(
      asset,
      { start: captured, track: 0 },
      expect.objectContaining({
        projectId: "one",
        compositionPath: "index.html",
        isCurrent: expect.any(Function),
      }),
    );
    expect(drop).not.toHaveBeenCalled();
  });

  it("rejects a retained insertion after composition change, including an A → B → A roundtrip", async () => {
    const first = render();
    const next = render("one", "other.html");
    await expect(first.onAddAdoptedAssetAtTime!(asset, 2)).rejects.toThrow("已切换");
    // The adopted file is project-scoped; a composition switch does not prevent
    // refreshing the same project's asset list.
    await first.onRefreshAssets!();
    expect(refresh).toHaveBeenCalledOnce();
    await next.onAddAdoptedAssetAtTime!(asset, 3);
    render("one", "index.html");
    await expect(first.onAddAdoptedAssetAtTime!(asset, 2)).rejects.toThrow("已切换");
    expect(drop).toHaveBeenCalledTimes(1);
  });

  it("rejects retained project refresh and insertion callbacks after switching projects and back", async () => {
    const first = render();
    const next = render("two");
    await expect(first.onRefreshAssets!()).rejects.toThrow("已切换");
    await expect(first.onAddAdoptedAssetAtTime!(asset, 2)).rejects.toThrow("已切换");
    await next.onRefreshAssets!();
    await next.onAddAdoptedAssetAtTime!(asset, 5);
    render("one");
    await expect(first.onRefreshAssets!()).rejects.toThrow("已切换");
    await expect(first.onAddAdoptedAssetAtTime!(asset, 2)).rejects.toThrow("已切换");
    expect(drop).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("invalidates the native mutation guard if a request outlives its composition", async () => {
    let release!: () => void;
    let guard!: () => boolean;
    drop.mockImplementationOnce(async (_path, _placement, scope) => {
      guard = scope.isCurrent;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return scope.isCurrent() ? inserted : undefined;
    });
    const first = render();
    const pending = first.onAddAdoptedAssetAtTime!(asset, 2);
    expect(guard()).toBe(true);
    render("one", "other.html");
    expect(guard()).toBe(false);
    release();
    await expect(pending).rejects.toThrow("素材仍保留");
  });

  it("does not insert when the actual timeline belongs to another project or inputs are invalid", async () => {
    const first = render();
    await expect(first.onAddAdoptedAssetAtTime!("../foreign.png", 2)).rejects.toThrow("素材已保存");
    await expect(first.onAddAdoptedAssetAtTime!(asset, Number.NaN)).rejects.toThrow("素材已保存");
    usePlayerStore.setState({ timelineProjectId: "another" });
    await expect(first.onAddAdoptedAssetAtTime!(asset, 2)).rejects.toThrow("已切换");
    expect(drop).not.toHaveBeenCalled();
  });

  it("distinguishes a refused native insertion from a successful adopted file copy", async () => {
    drop.mockResolvedValueOnce(undefined);
    await expect(render().onAddAdoptedAssetAtTime!(asset, 2)).rejects.toThrow(
      "素材已保存到项目素材库",
    );
    const unavailable = render("one", null, false);
    expect(unavailable.onAddAdoptedAssetAtTime).toBeUndefined();
    expect(unavailable.onRefreshAssets).toBeDefined();
  });
});

describe("native master composition scope", () => {
  const ready = {
    fileTree: ["index.html", "compositions/child.html"],
    previewLoadedForProject: true,
  };

  it("treats the loaded root stack null and explicit index.html as the same verified composition", () => {
    const list = ["index.html", "compositions/child.html"];
    expect(resolveAdoptedCompositionScope(null, true, true, list, ready)).toEqual({
      compositionPath: "index.html",
      compositionReady: true,
    });
    expect(resolveAdoptedCompositionScope("index.html", true, true, list, ready)).toEqual(
      resolveAdoptedCompositionScope(null, true, true, list, ready),
    );
    expect(
      resolveAdoptedCompositionScope("compositions/child.html", true, true, list, ready),
    ).toEqual({
      compositionPath: "compositions/child.html",
      compositionReady: true,
    });
  });

  it("permits only the verified, booted native index fallback when composition scan was omitted", () => {
    expect(resolveAdoptedCompositionScope(null, true, true, [], ready).compositionReady).toBe(true);
    expect(
      resolveAdoptedCompositionScope(null, true, true, [], { ...ready, fileTree: [] })
        .compositionReady,
    ).toBe(false);
    expect(
      resolveAdoptedCompositionScope(null, true, true, [], {
        ...ready,
        previewLoadedForProject: false,
      }).compositionReady,
    ).toBe(false);
    expect(
      resolveAdoptedCompositionScope("compositions/child.html", true, true, [], ready)
        .compositionReady,
    ).toBe(false);
  });

  it("does not assume a missing root or unhydrated composition is editable", () => {
    expect(
      resolveAdoptedCompositionScope(null, true, true, ["compositions/child.html"], ready)
        .compositionReady,
    ).toBe(false);
    expect(
      resolveAdoptedCompositionScope(null, false, true, ["index.html"], ready).compositionReady,
    ).toBe(false);
    expect(
      resolveAdoptedCompositionScope(null, true, false, ["index.html"], ready).compositionReady,
    ).toBe(false);
    expect(
      resolveAdoptedCompositionScope("missing.html", true, true, ["index.html"], ready)
        .compositionReady,
    ).toBe(false);
  });
});
