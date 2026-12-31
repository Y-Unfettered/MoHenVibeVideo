// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobalAssetsView, type GlobalAssetsViewProps } from "./GlobalAssetsView";
import { usePlayerStore } from "../../player/store/playerStore";
import type { CompleteAdoption } from "./useGlobalAssets";
import { normalizeGlobalAsset } from "./globalAssets";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  usePlayerStore.setState({ currentTime: 0 });
  vi.restoreAllMocks();
});

function mount(node: React.ReactElement): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

const png = normalizeGlobalAsset({
  id: "g1",
  type: "image",
  name: "logo.png",
  source: "项目A",
  previewUrl: "/preview/logo.png",
});
const mp4 = normalizeGlobalAsset({
  id: "g2",
  type: "video",
  name: "clip.mp4",
  previewUrl: "/preview/clip.mp4",
  durationSeconds: 12,
});
const gif = normalizeGlobalAsset({ id: "g4", type: "image", name: "anim.gif" });
const mp3 = normalizeGlobalAsset({
  id: "g5",
  type: "audio",
  name: "bgm.mp3",
  previewUrl: "/preview/bgm.mp3",
  favorite: true,
  tags: ["开场"],
  durationSeconds: 65,
});
const missing = normalizeGlobalAsset({
  id: "g3",
  type: "image",
  name: "gone.png",
  available: false,
});

function props(over: Partial<GlobalAssetsViewProps> = {}): GlobalAssetsViewProps {
  return {
    actionScope: "p:global",
    status: "ready",
    assets: [png],
    error: null,
    searchQuery: "",
    pending: new Set(),
    canInsert: true,
    onRetry: vi.fn(),
    onAdopt: vi.fn(async (_id: string, complete?: CompleteAdoption) => {
      const result = { path: "assets/logo.png", reused: false };
      await complete?.(result, () => true);
      return result;
    }),
    onRefreshAssets: vi.fn(),
    onAddAdoptedAssetAtTime: vi.fn(),
    onNotice: vi.fn(),
    ...over,
  };
}

function button(host: HTMLElement, text: string): HTMLButtonElement {
  const b = Array.from(host.querySelectorAll("button")).find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`button ${text} not found`);
  return b;
}

describe("GlobalAssetsView states", () => {
  it("distinguishes loading / error+retry / empty / no-match", () => {
    let host = mount(<GlobalAssetsView {...props({ status: "loading" })} />);
    expect(host.textContent).toContain("正在加载全局资产");
    act(() => root?.unmount());

    const onRetry = vi.fn();
    host = mount(
      <GlobalAssetsView {...props({ status: "error", error: "服务不可用", onRetry })} />,
    );
    expect(host.textContent).toContain("服务不可用");
    act(() => button(host, "重试").click());
    expect(onRetry).toHaveBeenCalledOnce();
    act(() => root?.unmount());

    host = mount(<GlobalAssetsView {...props({ assets: [] })} />);
    expect(host.textContent).toContain("全局资产库还是空的");
    act(() => root?.unmount());

    host = mount(<GlobalAssetsView {...props({ searchQuery: "zzz" })} />);
    expect(host.textContent).toContain("没有与");
  });
});

describe("GlobalAssetsView actions", () => {
  it("click card only previews; 添加到播放头 adopts exactly once then inserts", async () => {
    const p = props();
    const host = mount(<GlobalAssetsView {...p} />);
    const card = host.querySelector('[role="button"]') as HTMLElement;
    act(() => card.click());
    expect(host.textContent).toContain("关闭预览");
    expect(p.onAdopt).not.toHaveBeenCalled();

    act(() => usePlayerStore.getState().setCurrentTime(2.5));
    await act(async () => button(host, "添加到播放头").click());
    expect(p.onAdopt).toHaveBeenCalledTimes(1);
    expect(p.onAdopt).toHaveBeenCalledWith("g1", expect.any(Function));
    expect(p.onRefreshAssets).toHaveBeenCalledOnce();
    expect(p.onAddAdoptedAssetAtTime).toHaveBeenCalledWith("assets/logo.png", 2.5);
  });

  it("仅加入本期 adopts once without inserting", async () => {
    const p = props();
    const host = mount(<GlobalAssetsView {...p} />);
    await act(async () => button(host, "仅加入本期").click());
    expect(p.onAdopt).toHaveBeenCalledTimes(1);
    expect(p.onAddAdoptedAssetAtTime).not.toHaveBeenCalled();
  });

  it("without host insert capability, 添加到播放头 disabled but adopt-only works", async () => {
    const p = props({ canInsert: false, onAddAdoptedAssetAtTime: undefined });
    const host = mount(<GlobalAssetsView {...p} />);
    expect(button(host, "添加到播放头").disabled).toBe(true);
    await act(async () => button(host, "仅加入本期").click());
    expect(p.onAdopt).toHaveBeenCalledTimes(1);
  });

  it("unsupported format and missing file are read-only with reasons", () => {
    const host = mount(<GlobalAssetsView {...props({ assets: [gif, missing] })} />);
    expect(host.textContent).toContain("暂未支持");
    expect(host.textContent).toContain("文件丢失");
    for (const b of Array.from(
      host.querySelectorAll<HTMLButtonElement>(".mh-global-actions button"),
    )) {
      expect(b.disabled).toBe(true);
    }
  });

  it("video thumbnail does not autoplay; click preview has controls; audio preview too", async () => {
    const host = mount(<GlobalAssetsView {...props({ assets: [mp4, mp3] })} />);
    const thumb = host.querySelector("video")!;
    expect(thumb.hasAttribute("autoplay")).toBe(false);
    expect(thumb.getAttribute("preload")).toBe("metadata");
    expect(host.textContent).toContain("00:12");
    expect(host.textContent).toContain("01:05");
    const card = Array.from(host.querySelectorAll(".mh-global-card"))[0] as HTMLElement;
    await act(async () => card.click());
    expect(host.querySelector(".mh-global-preview video")?.hasAttribute("controls")).toBe(true);
    const audioCard = Array.from(host.querySelectorAll(".mh-global-card"))[1] as HTMLElement;
    await act(async () => audioCard.click());
    expect(host.querySelector(".mh-global-preview audio")?.hasAttribute("controls")).toBe(true);
  });

  it("favorite filter, tag filter and metadata callbacks", async () => {
    const onUpdateMetadata = vi.fn(async () => undefined);
    const host = mount(<GlobalAssetsView {...props({ assets: [png, mp3], onUpdateMetadata })} />);
    await act(async () => button(host, "★ 收藏").click());
    expect(host.textContent).toContain("bgm.mp3");
    expect(host.textContent).not.toContain("logo.png");
    await act(async () => button(host, "开场").click());
    expect(host.textContent).toContain("bgm.mp3");
    const star = host.querySelector('[aria-label="取消收藏 bgm.mp3"]') as HTMLButtonElement;
    await act(async () => star.click());
    expect(onUpdateMetadata).toHaveBeenCalledWith("g5", { favorite: false });
  });

  it("metadata error surfaces notice, no fake success", async () => {
    const p = props({
      assets: [mp3],
      onUpdateMetadata: vi.fn(async () => {
        throw new Error("保存失败，请重试");
      }),
    });
    const host = mount(<GlobalAssetsView {...p} />);
    const star = host.querySelector('[aria-label="取消收藏 bgm.mp3"]') as HTMLButtonElement;
    await act(async () => star.click());
    expect(p.onNotice).toHaveBeenCalledWith("保存失败，请重试", false);
  });

  it("verificationPending shows 等待验证, not 文件丢失, actions disabled, preview refresh", async () => {
    const pendingAsset = normalizeGlobalAsset({
      id: "g6",
      type: "video",
      name: "new.mp4",
      available: false,
      verificationPending: true,
    });
    const p = props({ assets: [pendingAsset] });
    const host = mount(<GlobalAssetsView {...p} />);
    expect(host.textContent).toContain("等待验证");
    expect(host.textContent).not.toContain("文件丢失");
    for (const b of Array.from(host.querySelectorAll(".mh-global-actions button")))
      expect((b as HTMLButtonElement).disabled).toBe(true);
    const card = host.querySelector(".mh-global-card") as HTMLElement;
    await act(async () => card.click());
    await act(async () => button(host, "刷新").click());
    expect(p.onRetry).toHaveBeenCalled();
  });

  it("002B: no favorites -> ★ filter keeps controls reachable, 清空筛选 recovers", async () => {
    const host = mount(<GlobalAssetsView {...props({ assets: [png] })} />);
    await act(async () => button(host, "★ 收藏").click());
    expect(host.textContent).toContain("还没有收藏的全局资产");
    // Filter bar must not vanish with the empty result.
    expect(button(host, "全部")).toBeTruthy();
    expect(button(host, "★ 收藏")).toBeTruthy();
    await act(async () => button(host, "清空筛选").click());
    expect(host.textContent).toContain("logo.png");
  });

  it("002B: unfavoriting the last favorite keeps filters reachable", async () => {
    const p = props({ assets: [mp3] });
    const host = mount(<GlobalAssetsView {...p} />);
    await act(async () => button(host, "★ 收藏").click());
    expect(host.textContent).toContain("bgm.mp3");
    act(() => root?.render(<GlobalAssetsView {...p} assets={[{ ...mp3, favorite: false }]} />));
    expect(host.textContent).toContain("还没有收藏的全局资产");
    await act(async () => button(host, "全部").click());
    expect(host.textContent).toContain("bgm.mp3");
  });

  it("002B: pending preview refreshes to the same id's available record without reselecting", async () => {
    const pendingAsset = normalizeGlobalAsset({
      id: "g6",
      type: "video",
      name: "new.mp4",
      available: false,
      verificationPending: true,
    });
    const p = props({ assets: [pendingAsset] });
    const host = mount(<GlobalAssetsView {...p} />);
    const card = host.querySelector(".mh-global-card") as HTMLElement;
    await act(async () => card.click());
    expect(host.querySelector(".mh-global-preview")?.textContent).toContain("等待验证");
    const ready = normalizeGlobalAsset({
      id: "g6",
      type: "video",
      name: "new.mp4",
      previewUrl: "/preview/new.mp4",
    });
    act(() => root?.render(<GlobalAssetsView {...p} assets={[ready]} />));
    expect(host.querySelector(".mh-global-preview video")).toBeTruthy();
    expect(host.querySelector(".mh-global-preview")?.textContent).not.toContain("等待验证");
    // Deleted record clears the preview safely.
    act(() => root?.render(<GlobalAssetsView {...p} assets={[png]} />));
    expect(host.querySelector(".mh-global-preview")).toBeNull();
  });

  it("002B: tag editor round-trips space tags and >=13 tags; server error keeps draft", async () => {
    const tags = ["motion graphics", ...Array.from({ length: 14 }, (_, i) => `tag ${i + 2}`)];
    const tagged = { ...png, tags };
    const onUpdateMetadata = vi
      .fn()
      .mockRejectedValueOnce(new Error("标签不合法，请修改后重试"))
      .mockResolvedValue(undefined);
    const host = mount(<GlobalAssetsView {...props({ assets: [tagged], onUpdateMetadata })} />);
    await act(async () => button(host, "编辑标签").click());
    const input = host.querySelector("input") as HTMLInputElement;
    expect(input.value).toContain("motion graphics");
    await act(async () => button(host, "保存").click());
    expect(onUpdateMetadata).toHaveBeenCalledWith("g1", { tags });
    // Draft retained with the server error for correction/retry.
    expect(host.querySelector("input")).toBeTruthy();
    expect(host.textContent).toContain("标签不合法，请修改后重试");
    await act(async () => button(host, "保存").click());
    expect(onUpdateMetadata).toHaveBeenCalledTimes(2);
    expect(host.querySelector("input")).toBeNull();
  });

  it("pending locks repeat clicks", () => {
    const host = mount(<GlobalAssetsView {...props({ pending: new Set(["adopt:g1"]) })} />);
    expect(button(host, "处理中").disabled).toBe(true);
    expect(button(host, "仅加入本期").disabled).toBe(true);
  });
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe("adoption asynchronous boundaries", () => {
  it("captures original playhead and native callback, awaits insertion before success", async () => {
    const refresh = deferred();
    const native = deferred();
    const add = vi.fn(() => native.promise);
    const replacement = vi.fn();
    const p = props({ onRefreshAssets: () => refresh.promise, onAddAdoptedAssetAtTime: add });
    const host = mount(
      <React.StrictMode>
        <GlobalAssetsView {...p} />
      </React.StrictMode>,
    );
    act(() => usePlayerStore.getState().setCurrentTime(3.25));
    await act(async () => button(host, "添加到播放头").click());
    expect(add).not.toHaveBeenCalled();
    act(() => {
      usePlayerStore.getState().setCurrentTime(9);
      root?.render(
        <React.StrictMode>
          <GlobalAssetsView {...p} onAddAdoptedAssetAtTime={replacement} />
        </React.StrictMode>,
      );
    });
    await act(async () => refresh.resolve());
    expect(add).toHaveBeenCalledWith("assets/logo.png", 3.25);
    expect(replacement).not.toHaveBeenCalled();
    expect(p.onNotice).not.toHaveBeenCalled();
    await act(async () => native.resolve());
    expect(p.onNotice).toHaveBeenCalledWith("已添加到播放头", true);
  });

  it("reports copied but failed native insertion as a failure, not success", async () => {
    const native = deferred();
    const p = props({ onAddAdoptedAssetAtTime: () => native.promise });
    const host = mount(<GlobalAssetsView {...p} />);
    await act(async () => button(host, "添加到播放头").click());
    await act(async () => native.reject(new Error("native rejected")));
    expect(p.onNotice).toHaveBeenCalledWith(
      expect.stringContaining("素材已加入本期，但未能添加到播放头"),
      false,
    );
    expect(p.onNotice).not.toHaveBeenCalledWith(expect.anything(), true);
  });

  it.each(["change scope", "unmount"])(
    "does not insert after delayed refresh: %s",
    async (mode) => {
      const refresh = deferred();
      const p = props({ onRefreshAssets: () => refresh.promise });
      const host = mount(<GlobalAssetsView {...p} />);
      await act(async () => button(host, "添加到播放头").click());
      act(() => {
        if (mode === "unmount") root?.unmount();
        else root?.render(<GlobalAssetsView {...p} actionScope="p:local:search" />);
      });
      if (mode === "unmount") root = null;
      await act(async () => refresh.resolve());
      expect(p.onAddAdoptedAssetAtTime).not.toHaveBeenCalled();
      expect(p.onNotice).not.toHaveBeenCalled();
    },
  );
});

// Reconciled Muse V13-MUSE-001B coverage: delayed copy and source labels.
it.each(["search", "unmount"] as const)("delayed copy must not insert after %s", async (change) => {
  const copy = deferred<{ path: string; reused: boolean }>();
  const p = props({
    onAdopt: vi.fn(async (_id: string, done?: CompleteAdoption) => {
      const result = await copy.promise;
      await done?.(result, () => true);
      return result;
    }),
  });
  const host = mount(<GlobalAssetsView {...p} />);
  act(() => button(host, "添加到播放头").click());
  act(() => {
    if (change === "unmount") root?.unmount();
    else root?.render(<GlobalAssetsView {...p} searchQuery="logo" />);
  });
  if (change === "unmount") root = null;
  await act(async () => copy.resolve({ path: "assets/logo.png", reused: false }));
  expect(p.onAddAdoptedAssetAtTime).not.toHaveBeenCalled();
  expect(p.onNotice).not.toHaveBeenCalled();
});

it("scope A → B → A during refresh must never revive an earlier adoption", async () => {
  const refresh = deferred();
  const p = props({ onRefreshAssets: () => refresh.promise, actionScope: "A" });
  const host = mount(<GlobalAssetsView {...p} />);
  await act(async () => button(host, "添加到播放头").click());
  act(() => root?.render(<GlobalAssetsView {...p} actionScope="B" />));
  act(() => root?.render(<GlobalAssetsView {...p} actionScope="A" />));
  await act(async () => refresh.resolve());
  expect(p.onAddAdoptedAssetAtTime).not.toHaveBeenCalled();
  expect(p.onNotice).not.toHaveBeenCalled();
});

it("managed/legacy sources display as Chinese labels, never internal words", () => {
  const managed = normalizeGlobalAsset({
    id: "g4",
    type: "image",
    name: "mine.png",
    source: "managed",
  });
  const legacy = normalizeGlobalAsset({
    id: "g5",
    type: "image",
    name: "cache.png",
    source: "legacy",
  });
  const host = mount(<GlobalAssetsView {...props({ assets: [managed, legacy] })} />);
  expect(host.textContent).toContain("来源：全局素材库");
  expect(host.textContent).toContain("来源：历史素材");
  expect(host.textContent).not.toContain("managed");
  expect(host.textContent).not.toContain("legacy");
});
