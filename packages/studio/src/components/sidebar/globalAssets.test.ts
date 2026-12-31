import { describe, expect, it, vi } from "vitest";
import {
  adoptGlobalAsset,
  fetchGlobalAssets,
  filterGlobalAssets,
  globalAssetErrorMessage,
  isGlobalWritablePath,
  normalizeGlobalAsset,
  RequestGuard,
  saveAssetToGlobal,
  uploadGlobalAssets,
} from "./globalAssets";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("isGlobalWritablePath", () => {
  it("only PNG/SVG are writable in the first batch", () => {
    expect(isGlobalWritablePath("assets/logo.png")).toBe(true);
    expect(isGlobalWritablePath("assets/icon.SVG")).toBe(true);
    expect(isGlobalWritablePath("assets/clip.mp4")).toBe(false);
    expect(isGlobalWritablePath("assets/bgm.mp3")).toBe(false);
    expect(isGlobalWritablePath("assets/photo.jpg")).toBe(false);
  });
});

describe("normalizeGlobalAsset / filterGlobalAssets", () => {
  it("maps contract fields and insertable flag", () => {
    const a = normalizeGlobalAsset({
      id: "g1",
      type: "image",
      name: "logo.png",
      source: "项目A",
      previewUrl: "/api/assets/global/g1/preview",
      managed: true,
    });
    expect(a).toMatchObject({ id: "g1", label: "logo.png", available: true, insertable: true });
    const b = normalizeGlobalAsset({ id: "g2", type: "video", name: "clip.mp4", available: false });
    expect(b.insertable).toBe(false);
    expect(b.available).toBe(false);
    expect(filterGlobalAssets([a, b], "项目a").map((x) => x.id)).toEqual(["g1"]);
    expect(filterGlobalAssets([a, b], "clip").map((x) => x.id)).toEqual(["g2"]);
  });
});

describe("RequestGuard", () => {
  it("invalidates on project switch, filter change and dispose", () => {
    const g = new RequestGuard("p1");
    const t1 = g.begin();
    expect(g.isCurrent(t1)).toBe(true);
    g.invalidate();
    expect(g.isCurrent(t1)).toBe(false);
    const t2 = g.begin();
    g.invalidate("p2");
    expect(g.isCurrent(t2)).toBe(false);
    const t3 = g.begin();
    expect(t3.projectId).toBe("p2");
    g.dispose();
    expect(g.isCurrent(t3)).toBe(false);
  });
});

describe("global assets API contract", () => {
  it("GET /api/assets/global", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ assets: [{ id: "g1", name: "a.png" }] }));
    const list = await fetchGlobalAssets(fetchFn as never);
    expect(fetchFn).toHaveBeenCalledWith("/api/assets/global", undefined);
    expect(list[0].id).toBe("g1");
  });

  it("POST save / adopt with project path and JSON body", async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.endsWith("/save")
        ? jsonResponse({ asset: { id: "g1", name: "logo.png" } })
        : jsonResponse({ path: "assets/logo.png", reused: true }),
    );
    const saved = await saveAssetToGlobal("p1", "assets/logo.png", fetchFn as never);
    expect(saved.id).toBe("g1");
    expect(fetchFn.mock.calls[0][0]).toContain("/api/projects/p1/assets/global/save");
    const adopted = await adoptGlobalAsset("p1", "g1", fetchFn as never);
    expect(adopted).toEqual({ path: "assets/logo.png", reused: true });
    expect(fetchFn.mock.calls[1][0]).toContain("/api/projects/p1/assets/global/adopt");
  });

  it("POST upload sends FormData files", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ assets: [{ id: "g9", name: "x.svg" }] }));
    const file = new File(["<svg/>"], "x.svg", { type: "image/svg+xml" });
    const list = await uploadGlobalAssets([file], fetchFn as never);
    expect(list[0].id).toBe("g9");
    const init = fetchFn.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.body).toBeInstanceOf(FormData);
  });

  it("non-2xx {error} surfaces as Chinese retryable message", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: "文件不存在" }, 404));
    await expect(fetchGlobalAssets(fetchFn as never)).rejects.toThrow("文件不存在");
    expect(globalAssetErrorMessage(500, null)).toContain("重试");
  });
});
