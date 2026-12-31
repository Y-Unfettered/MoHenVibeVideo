// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useGlobalAssets, type UseGlobalAssets } from "./useGlobalAssets";
import {
  adoptGlobalAsset,
  fetchGlobalAssets,
  normalizeGlobalAsset,
  saveAssetToGlobal,
  updateGlobalAssetMetadata,
  broadcastGlobalAsset,
  GLOBAL_ASSET_METADATA_EVENT,
  type GlobalAsset,
} from "./globalAssets";

vi.mock("./globalAssets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./globalAssets")>()),
  adoptGlobalAsset: vi.fn(),
  fetchGlobalAssets: vi.fn(),
  saveAssetToGlobal: vi.fn(),
  updateGlobalAssetMetadata: vi.fn(),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asset = normalizeGlobalAsset({ id: "png", name: "logo.png" });
let root: Root | null = null;
let state: UseGlobalAssets;
function render(project = "p", enabled = true, scope = "global", strict = false) {
  if (!root) {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  act(() =>
    root?.render(
      strict ? (
        <React.StrictMode>
          <Harness project={project} enabled={enabled} scope={scope} />
        </React.StrictMode>
      ) : (
        <Harness project={project} enabled={enabled} scope={scope} />
      ),
    ),
  );
}
function Harness({
  project,
  enabled,
  scope,
}: {
  project: string;
  enabled: boolean;
  scope: string;
}) {
  state = useGlobalAssets(project, enabled, scope);
  return null;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.resetAllMocks();
});

describe("global list lifetime", () => {
  it("keeps delayed first GET alive as search and filter scope changes", async () => {
    const list = deferred<(typeof asset)[]>();
    vi.mocked(fetchGlobalAssets).mockReturnValue(list.promise);
    render("p", false, "local");
    render("p", true, "local:a");
    render("p", true, "local:ab");
    expect(fetchGlobalAssets).toHaveBeenCalledTimes(1);
    expect(state.status).toBe("loading");
    await act(async () => list.resolve([asset]));
    expect(state.status).toBe("ready");
    expect(state.assets).toEqual([asset]);
  });
  it("stops after a failed GET; manual retry works", async () => {
    vi.mocked(fetchGlobalAssets)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([asset]);
    render();
    await act(async () => {});
    expect(fetchGlobalAssets).toHaveBeenCalledTimes(1);
    expect(state.status).toBe("error");
    render("p", true, "global:query");
    await act(async () => {});
    expect(fetchGlobalAssets).toHaveBeenCalledTimes(1);
    await act(async () => state.reload());
    expect(fetchGlobalAssets).toHaveBeenCalledTimes(2);
    expect(state.status).toBe("ready");
  });
  it("ignores an older list response after explicit reload", async () => {
    const old = deferred<(typeof asset)[]>();
    const newer = deferred<(typeof asset)[]>();
    vi.mocked(fetchGlobalAssets)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(newer.promise);
    render();
    act(() => state.reload());
    await act(async () => newer.resolve([asset]));
    await act(async () => old.resolve([]));
    expect(state.assets).toEqual([asset]);
  });
  it("authoritative reload does not resurrect an earlier completed save", async () => {
    vi.mocked(fetchGlobalAssets).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    vi.mocked(saveAssetToGlobal).mockResolvedValue(asset);
    render();
    await act(async () => {});
    await act(async () => {
      await state.save("assets/logo.png");
    });
    expect(state.assets).toEqual([asset]);
    await act(async () => state.reload());
    expect(state.status).toBe("ready");
    expect(state.assets).toEqual([]);
  });
  it("preserves save completed while list loads and search changes", async () => {
    const list = deferred<(typeof asset)[]>();
    const save = deferred<typeof asset>();
    vi.mocked(fetchGlobalAssets).mockReturnValue(list.promise);
    vi.mocked(saveAssetToGlobal).mockReturnValue(save.promise);
    render();
    let result!: Promise<typeof asset | null>;
    act(() => {
      result = state.save("assets/logo.png");
    });
    render("p", true, "local:other");
    await act(async () => save.resolve(asset));
    expect(await result).toEqual(asset);
    await act(async () => list.resolve([]));
    expect(state.assets).toEqual([asset]);
  });
});

describe("adoption lock and scope", () => {
  it("holds the lock through asynchronous native completion and rejects duplicate clicks", async () => {
    vi.mocked(fetchGlobalAssets).mockResolvedValue([asset]);
    vi.mocked(adoptGlobalAsset).mockResolvedValue({ path: "assets/logo.png", reused: false });
    const native = deferred<void>();
    render();
    let first!: Promise<unknown>;
    await act(async () => {
      first = state.adopt("png", async () => native.promise);
    });
    expect(state.pending.has("adopt:png")).toBe(true);
    await act(async () => {
      expect(await state.adopt("png")).toBe(null);
    });
    expect(adoptGlobalAsset).toHaveBeenCalledTimes(1);
    await act(async () => native.resolve());
    expect(await first).toEqual({ path: "assets/logo.png", reused: false });
    expect(state.pending.has("adopt:png")).toBe(false);
  });
  it.each(["view", "filter", "project", "unmount"] as const)(
    "invalidates stale completion on %s",
    async (change) => {
      vi.mocked(fetchGlobalAssets).mockResolvedValue([asset]);
      vi.mocked(adoptGlobalAsset).mockResolvedValue({ path: "assets/logo.png", reused: false });
      const refresh = deferred<void>();
      const insert = vi.fn();
      render("p", true, "global", true);
      let request!: Promise<unknown>;
      await act(async () => {
        request = state.adopt("png", async (_result, current) => {
          await refresh.promise;
          if (current()) insert();
        });
      });
      if (change === "unmount") {
        act(() => root?.unmount());
        root = null;
      } else if (change === "project") render("q", true, "global", true);
      else render("p", true, change === "view" ? "local" : "global:filter", true);
      await act(async () => refresh.resolve());
      expect(await request).toBe(null);
      expect(insert).not.toHaveBeenCalled();
    },
  );
});

// Muse's project-switch regression, strengthened to assert the old list cannot
// overwrite the new project's list and the copy never reaches its consumer.
it("project switch during the first list and pending copy reloads new list and ignores both old results", async () => {
  const oldList = deferred<(typeof asset)[]>();
  const copy = deferred<{ path: string; reused: boolean }>();
  const nextAsset = normalizeGlobalAsset({ id: "new", name: "new.svg" });
  vi.mocked(fetchGlobalAssets)
    .mockReturnValueOnce(oldList.promise)
    .mockResolvedValueOnce([nextAsset]);
  vi.mocked(adoptGlobalAsset).mockReturnValue(copy.promise);
  render("old", true, "global");
  const consume = vi.fn(async () => {});
  let request!: Promise<unknown>;
  act(() => {
    request = state.adopt("png", consume);
  });
  render("new", true, "global");
  await act(async () => {});
  expect(fetchGlobalAssets).toHaveBeenCalledTimes(2);
  expect(state.assets).toEqual([nextAsset]);
  await act(async () => {
    oldList.resolve([asset]);
    copy.resolve({ path: "assets/logo.png", reused: false });
  });
  expect(await request).toBeNull();
  expect(consume).not.toHaveBeenCalled();
  expect(state.assets).toEqual([nextAsset]);
  expect(state.pending.size).toBe(0);
});

it("action generation A → B → A during delayed adopt still invalidates it", async () => {
  vi.mocked(fetchGlobalAssets).mockResolvedValue([asset]);
  const copy = deferred<{ path: string; reused: boolean }>();
  vi.mocked(adoptGlobalAsset).mockReturnValue(copy.promise);
  render("p", true, "A");
  const consume = vi.fn(async () => {});
  let request!: Promise<unknown>;
  act(() => {
    request = state.adopt("png", consume);
  });
  render("p", true, "B");
  render("p", true, "A");
  await act(async () => copy.resolve({ path: "assets/logo.png", reused: false }));
  expect(await request).toBeNull();
  expect(consume).not.toHaveBeenCalled();
});

describe("metadata sync", () => {
  it("updateMetadata merges server record; same-id broadcast syncs other surface", async () => {
    vi.mocked(fetchGlobalAssets).mockResolvedValue([asset]);
    render();
    await act(async () => {});
    expect(state.assets[0].favorite).toBe(false);
    const fav = { ...asset, favorite: true, tags: ["开场"] };
    vi.mocked(updateGlobalAssetMetadata).mockResolvedValue(fav);
    await act(async () => {
      await state.updateMetadata("png", { favorite: true, tags: ["开场"] });
    });
    expect(state.assets[0].favorite).toBe(true);
    // Home surface unfavorites same id -> workspace state follows.
    await act(async () => broadcastGlobalAsset({ ...asset, favorite: false, tags: [] }));
    expect(state.assets[0].favorite).toBe(false);
    // Reload keeps server metadata.
    vi.mocked(fetchGlobalAssets).mockResolvedValue([fav]);
    await act(async () => state.reload());
    await act(async () => {});
    expect(state.assets[0].tags).toEqual(["开场"]);
  });
});

it("002B: PATCH confirmed after project unmount still broadcasts the global record", async () => {
  vi.mocked(fetchGlobalAssets).mockResolvedValue([asset]);
  const patch = deferred<typeof asset>();
  vi.mocked(updateGlobalAssetMetadata).mockReturnValue(patch.promise);
  render();
  await act(async () => {});
  const seen: GlobalAsset[] = [];
  const onMeta = (e: Event) => seen.push((e as CustomEvent<GlobalAsset>).detail);
  window.addEventListener(GLOBAL_ASSET_METADATA_EVENT, onMeta);
  let request!: Promise<unknown>;
  act(() => {
    request = state.updateMetadata("png", { favorite: true });
  });
  act(() => root?.unmount());
  root = null;
  const confirmed = { ...asset, favorite: true };
  await act(async () => patch.resolve(confirmed));
  window.removeEventListener(GLOBAL_ASSET_METADATA_EVENT, onMeta);
  expect(await request).toBeNull();
  expect(seen).toEqual([confirmed]);
});
