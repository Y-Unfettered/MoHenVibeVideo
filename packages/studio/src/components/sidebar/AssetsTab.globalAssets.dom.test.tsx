// @vitest-environment happy-dom
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AssetsTab } from "./AssetsTab";
import { usePlayerStore } from "../../player/store/playerStore";
import { adoptGlobalAsset, fetchGlobalAssets, normalizeGlobalAsset } from "./globalAssets";

vi.mock("./globalAssets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./globalAssets")>()),
  adoptGlobalAsset: vi.fn(),
  fetchGlobalAssets: vi.fn(),
}));
vi.mock("../../utils/studioApiFetch", () => ({
  studioApiFetch: vi.fn(async () => ({ ok: false })),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.resetAllMocks();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function button(host: HTMLElement, text: string) {
  const found = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

it.each([true, false])(
  "local search fallback survives refresh and completes insertion=%s",
  async (insert) => {
    const source = normalizeGlobalAsset({ id: "g1", name: "logo.png", source: "managed" });
    const list = deferred<(typeof source)[]>();
    const native = deferred<void>();
    vi.mocked(fetchGlobalAssets).mockReturnValue(list.promise);
    vi.mocked(adoptGlobalAsset).mockResolvedValue({ path: "assets/logo.png", reused: false });
    const add = vi.fn(() => native.promise);
    function Host() {
      const [assets, setAssets] = useState<string[]>([]);
      return (
        <AssetsTab
          projectId="demo"
          assets={assets}
          onRefreshAssets={async () => setAssets(["assets/logo.png"])}
          onAddAdoptedAssetAtTime={add}
        />
      );
    }
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root?.render(<Host />));
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search assets"]')!;
    function type(query: string) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        search,
        query,
      );
      search.dispatchEvent(new Event("input", { bubbles: true }));
    }
    act(() => type("l"));
    act(() => type("logo"));
    expect(fetchGlobalAssets).toHaveBeenCalledOnce();
    await act(async () => list.resolve([source]));
    expect(host.textContent).toContain("全局资产匹配");
    expect(host.textContent).toContain("来源：全局素材库");
    act(() => usePlayerStore.getState().setCurrentTime(5));
    await act(async () => button(host, insert ? "添加到播放头" : "仅加入本期").click());
    expect(adoptGlobalAsset).toHaveBeenCalledWith("demo", "g1");
    expect(adoptGlobalAsset).toHaveBeenCalledOnce();
    if (insert) {
      expect(add).toHaveBeenCalledWith("assets/logo.png", 5);
      expect(button(host, "处理中").disabled).toBe(true);
      expect(host.textContent).not.toContain("已添加到播放头");
      await act(async () => native.resolve());
      expect(host.textContent).toContain("已添加到播放头");
    } else {
      expect(add).not.toHaveBeenCalled();
      expect(host.textContent).toContain("已加入本期素材");
      expect(host.textContent).not.toContain("已添加到播放头");
    }
    expect(host.textContent).toContain("logo.png");
    expect(host.textContent).not.toContain("全局资产匹配");
  },
);

it("full filename filters local same-stem audio formats independently", async () => {
  vi.mocked(fetchGlobalAssets).mockResolvedValue([]);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root?.render(<AssetsTab projectId="demo" assets={["assets/intro.wav", "assets/intro.mp3"]} />),
  );
  expect(host.querySelector('[title="intro.wav"]')).toBeTruthy();
  expect(host.querySelector('[title="intro.mp3"]')).toBeTruthy();
  expect(host.textContent).toContain("WAV");
  expect(host.textContent).toContain("MP3");
  const search = host.querySelector<HTMLInputElement>('input[aria-label="Search assets"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      search,
      "intro.wav",
    );
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelector('[title="intro.wav"]')).toBeTruthy();
  expect(host.querySelector('[title="intro.mp3"]')).toBeNull();
});
