// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobalAssetsView, type GlobalAssetsViewProps } from "./GlobalAssetsView";
import { normalizeGlobalAsset } from "./globalAssets";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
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
const mp4 = normalizeGlobalAsset({ id: "g2", type: "video", name: "clip.mp4" });
const missing = normalizeGlobalAsset({
  id: "g3",
  type: "image",
  name: "gone.png",
  available: false,
});

function props(over: Partial<GlobalAssetsViewProps> = {}): GlobalAssetsViewProps {
  return {
    status: "ready",
    assets: [png],
    error: null,
    searchQuery: "",
    pending: new Set(),
    canInsert: true,
    onRetry: vi.fn(),
    onAdopt: vi.fn(async () => ({ path: "assets/logo.png", reused: false })),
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

    await act(async () => button(host, "添加到播放头").click());
    expect(p.onAdopt).toHaveBeenCalledTimes(1);
    expect(p.onAdopt).toHaveBeenCalledWith("g1");
    expect(p.onRefreshAssets).toHaveBeenCalledOnce();
    expect(p.onAddAdoptedAssetAtTime).toHaveBeenCalledWith("assets/logo.png");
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
    const host = mount(<GlobalAssetsView {...props({ assets: [mp4, missing] })} />);
    expect(host.textContent).toContain("暂未支持");
    expect(host.textContent).toContain("文件丢失");
    for (const b of Array.from(host.querySelectorAll("button"))) {
      expect(b.disabled).toBe(true);
    }
  });

  it("pending locks repeat clicks", () => {
    const host = mount(<GlobalAssetsView {...props({ pending: new Set(["adopt:g1"]) })} />);
    expect(button(host, "处理中").disabled).toBe(true);
    expect(button(host, "仅加入本期").disabled).toBe(true);
  });
});
