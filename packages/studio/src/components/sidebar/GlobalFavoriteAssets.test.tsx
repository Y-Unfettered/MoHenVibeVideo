// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobalFavoriteAssets } from "./GlobalFavoriteAssets";
import {
  broadcastGlobalAsset,
  fetchGlobalAssets,
  normalizeGlobalAsset,
  updateGlobalAssetMetadata,
} from "./globalAssets";

vi.mock("./globalAssets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./globalAssets")>()),
  fetchGlobalAssets: vi.fn(),
  updateGlobalAssetMetadata: vi.fn(),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const fav = normalizeGlobalAsset({
  id: "g1",
  type: "video",
  name: "clip.mp4",
  previewUrl: "/p/clip.mp4",
  favorite: true,
  tags: ["开场"],
});
const other = normalizeGlobalAsset({ id: "g2", type: "image", name: "logo.png", favorite: false });

describe("GlobalFavoriteAssets (home)", () => {
  it("shows only server favorites; unfavorite removes via PATCH", async () => {
    vi.mocked(fetchGlobalAssets).mockResolvedValue([fav, other]);
    vi.mocked(updateGlobalAssetMetadata).mockResolvedValue({ ...fav, favorite: false });
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<GlobalFavoriteAssets query="" />));
    expect(host.textContent).toContain("clip.mp4");
    expect(host.textContent).not.toContain("logo.png");
    expect(host.textContent).toContain("开场");
    expect(host.querySelector(".mh-home-fav-head.mohen-home-section-title")).not.toBeNull();
    expect(host.querySelector(".mh-home-fav-grid.mohen-project-grid")).not.toBeNull();
    expect(host.querySelector(".mh-home-fav-card.mohen-project-card")).not.toBeNull();
    expect(host.querySelector(".mh-home-fav-thumb.mohen-project-thumb")).not.toBeNull();
    expect(host.querySelector(".mh-home-fav-info.mohen-project-card-info")).not.toBeNull();
    const btn = host.querySelector('[aria-label="取消收藏 clip.mp4"]') as HTMLButtonElement;
    await act(async () => btn.click());
    expect(updateGlobalAssetMetadata).toHaveBeenCalledWith("g1", { favorite: false });
    expect(host.textContent).toContain("点星标");
    expect(
      host.querySelector(".mohen-project-grid > .mh-home-fav-empty.mohen-home-empty"),
    ).not.toBeNull();
  });

  it("002B: confirmed favorite during first GET survives the late stale list", async () => {
    let resolveList!: (v: (typeof fav)[]) => void;
    vi.mocked(fetchGlobalAssets).mockReturnValue(
      new Promise((yes) => {
        resolveList = yes;
      }),
    );
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root?.render(<GlobalFavoriteAssets query="" />));
    // assets === null here; the confirmed broadcast must be retained.
    act(() => broadcastGlobalAsset(fav));
    await act(async () => resolveList([{ ...fav, favorite: false }, other]));
    expect(host.textContent).toContain("clip.mp4");
    expect(host.textContent).toContain("1 项");
  });

  it("error is retryable", async () => {
    vi.mocked(fetchGlobalAssets)
      .mockRejectedValueOnce(new Error("加载失败，请重试"))
      .mockResolvedValueOnce([fav]);
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<GlobalFavoriteAssets query="" />));
    expect(host.textContent).toContain("加载失败");
    const retry = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "重试",
    )!;
    await act(async () => retry.click());
    expect(host.textContent).toContain("clip.mp4");
  });
});
