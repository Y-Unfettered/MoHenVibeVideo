// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGlobalAssets, type UseGlobalAssets } from "./useGlobalAssets";
import {
  adoptGlobalAsset,
  fetchGlobalAssets,
  normalizeGlobalAsset,
  type AdoptResult,
  type GlobalAsset,
} from "./globalAssets";

vi.mock("./globalAssets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./globalAssets")>();
  return {
    ...actual,
    fetchGlobalAssets: vi.fn(),
    adoptGlobalAsset: vi.fn(),
    saveAssetToGlobal: vi.fn(),
    uploadGlobalAssets: vi.fn(),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetchMock = vi.mocked(fetchGlobalAssets);
const adoptMock = vi.mocked(adoptGlobalAsset);
const asset = normalizeGlobalAsset({ id: "g1", type: "image", name: "logo.png" });

let root: Root | null = null;
let hook: UseGlobalAssets | null = null;

function Probe({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  hook = useGlobalAssets(projectId, enabled);
  return null;
}

function render(projectId = "projA", enabled = true): void {
  if (!root) {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  act(() => root?.render(<Probe projectId={projectId} enabled={enabled} />));
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
} {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  hook = null;
  document.body.innerHTML = "";
});

describe("useGlobalAssets list loading (V13-MUSE-001B)", () => {
  it("typing (invalidate) during the first fetch does not discard the list", async () => {
    const list = deferred<GlobalAsset[]>();
    fetchMock.mockReturnValueOnce(list.promise);
    render();
    expect(hook?.status).toBe("loading");
    // Search keystrokes invalidate only the adopt scope.
    act(() => hook?.invalidate());
    act(() => hook?.invalidate());
    await act(async () => list.resolve([asset]));
    expect(hook?.status).toBe("ready");
    expect(hook?.assets.map((a) => a.id)).toEqual(["g1"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("error does not auto-retry; only explicit reload fetches again", async () => {
    fetchMock.mockRejectedValueOnce(new Error("服务不可用"));
    render();
    await act(async () => {});
    expect(hook?.status).toBe("error");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Re-renders / enable toggles must not loop requests.
    render("projA", false);
    render("projA", true);
    await act(async () => {});
    expect(hook?.status).toBe("error");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce([asset]);
    await act(async () => hook?.reload());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(hook?.status).toBe("ready");
  });

  it("invalidate during adopt suppresses the result (no late insert)", async () => {
    fetchMock.mockResolvedValueOnce([asset]);
    render();
    await act(async () => {});
    expect(hook?.status).toBe("ready");

    const adopt = deferred<AdoptResult>();
    adoptMock.mockReturnValueOnce(adopt.promise);
    let result: AdoptResult | null | undefined;
    act(() => {
      void hook?.adopt("g1").then((r) => {
        result = r;
      });
    });
    act(() => hook?.invalidate());
    await act(async () => adopt.resolve({ path: "assets/logo.png", reused: false }));
    expect(result).toBeNull();
  });

  it("project switch invalidates adopt and reloads the list for the new project", async () => {
    fetchMock.mockResolvedValueOnce([asset]);
    render("projA");
    await act(async () => {});
    expect(hook?.status).toBe("ready");

    const adopt = deferred<AdoptResult>();
    adoptMock.mockReturnValueOnce(adopt.promise);
    let result: AdoptResult | null | undefined;
    act(() => {
      void hook?.adopt("g1").then((r) => {
        result = r;
      });
    });

    const other = normalizeGlobalAsset({ id: "g2", type: "image", name: "other.png" });
    fetchMock.mockResolvedValueOnce([other]);
    render("projB");
    await act(async () => adopt.resolve({ path: "assets/logo.png", reused: false }));
    expect(result).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(hook?.status).toBe("ready");
    expect(hook?.assets.map((a) => a.id)).toEqual(["g2"]);
  });
});
