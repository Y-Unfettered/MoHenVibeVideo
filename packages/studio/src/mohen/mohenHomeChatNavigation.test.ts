// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyLoadedHomeChatIntent,
  renameLoadedHomeChat,
  matchesMohenChatTarget,
  loadHomeChats,
  selectLoadedHomeChat,
  setHomeChatIntent,
  takeHomeChatIntent,
} from "./mohenHomeChatNavigation";
import {
  type MohenWorkspace,
  readStoredMohenWorkspace,
  writeMohenWorkspace,
} from "./mohenReferences";

const sample: MohenWorkspace = {
  active: "main",
  chats: [
    {
      id: "main",
      name: "本期",
      draft: "first draft",
      pending: [],
      messages: [{ id: "m1", text: "private message", references: [] }],
    },
    { id: "review", name: "第二段", draft: "second draft", pending: [], messages: [] },
  ],
};
const list = sample.chats.map(({ id, name }) => ({ id, name }));
function mockResponse(content: unknown, ok = true) {
  const fetcher = vi.fn().mockResolvedValue({ ok, json: async () => ({ content }) });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());
describe("home conversation navigation", () => {
  it("reads only names and IDs from the encoded project file without writing cache", async () => {
    const fetcher = mockResponse(JSON.stringify(sample));
    expect(await loadHomeChats("a/b")).toEqual({ source: "project", chats: list });
    expect(fetcher).toHaveBeenCalledWith(
      "/api/projects/a%2Fb/files/mohen-workspace.json?optional=1",
      expect.anything(),
    );
    expect(readStoredMohenWorkspace("a/b")).toBeNull();
    expect(localStorage.length).toBe(0);
  });
  it("keeps unsaved local workspace ahead of disk", async () => {
    const fetcher = mockResponse(JSON.stringify(sample));
    writeMohenWorkspace("p", {
      ...sample,
      chats: [...sample.chats, { id: "local", name: "未保存", pending: [], messages: [] }],
    });
    expect(await loadHomeChats("p")).toEqual({
      source: "local",
      chats: [...list, { id: "local", name: "未保存" }],
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("shows a genuine empty project without creating a fake conversation", async () => {
    mockResponse(null);
    expect(await loadHomeChats("empty")).toEqual({ source: "empty", chats: [] });
    expect(localStorage.length).toBe(0);
  });
  it("rejects an invalid project file when no local fallback exists", async () => {
    mockResponse("{bad");
    await expect(loadHomeChats("p")).rejects.toThrow("项目对话文件无效");
    expect(localStorage.length).toBe(0);
  });
  it("does not mislabel an existing empty file as a new project", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue({ ok: true, json: async () => ({ content: "", version: "existing" }) }),
    );
    await expect(loadHomeChats("p")).rejects.toThrow("项目对话文件无效");
    expect(localStorage.length).toBe(0);
  });
  it("falls back to the same project's clean cache if unavailable", async () => {
    mockResponse(null, false);
    writeMohenWorkspace("p", sample, "disk");
    expect(await loadHomeChats("p")).toEqual({ source: "local", chats: list });
    await expect(loadHomeChats("other")).rejects.toThrow();
  });
  it("consumes an exact-project navigation intent once and never crosses projects", () => {
    expect(setHomeChatIntent("p", { kind: "select", chatId: "review" })).toBe(true);
    expect(takeHomeChatIntent("p")).toEqual({ kind: "select", chatId: "review" });
    expect(takeHomeChatIntent("p")).toBeNull();
    setHomeChatIntent("p", { kind: "create" });
    expect(takeHomeChatIntent("different")).toBeNull();
    expect(takeHomeChatIntent("p")).toBeNull();
  });
  it("clears an intent on regular project navigation and rejects malformed intents", () => {
    setHomeChatIntent("p", { kind: "create" });
    setHomeChatIntent("p");
    expect(takeHomeChatIntent("p")).toBeNull();
    sessionStorage.setItem(
      "mohen.home-chat-intent.v1",
      JSON.stringify({ projectId: "p", at: Date.now(), intent: { kind: "bogus" } }),
    );
    expect(takeHomeChatIntent("p")).toBeNull();
  });
  it("selects only an existing chat while preserving every draft and message", () => {
    expect(selectLoadedHomeChat(sample, "review")).toEqual({ ...sample, active: "review" });
    expect(sample.active).toBe("main");
    expect(selectLoadedHomeChat(sample, "missing")).toBeNull();
    expect(localStorage.length).toBe(0);
  });
});

describe("editor conversation navigation writes", () => {
  it("switches only the active chat, preserving all stored content and the exact URL", () => {
    window.location.hash = "#project/p?v=1&t=3.2";
    writeMohenWorkspace("p", sample);
    expect(applyLoadedHomeChatIntent("p", { kind: "select", chatId: "review" })).toBe("selected");
    expect(readStoredMohenWorkspace("p")).toEqual({ ...sample, active: "review" });
    expect(window.location.hash).toBe("#project/p?v=1&t=3.2");
    expect(applyLoadedHomeChatIntent("p", { kind: "select", chatId: "missing" })).toBe("missing");
    expect(readStoredMohenWorkspace("p")).toEqual({ ...sample, active: "review" });
  });
  it("adds an isolated named chat without transferring any other draft or history", () => {
    writeMohenWorkspace("p", sample);
    expect(applyLoadedHomeChatIntent("p", { kind: "create", name: "第三段" })).toBe("created");
    const created = readStoredMohenWorkspace("p")!;
    expect(created.chats.slice(0, 2)).toEqual(sample.chats);
    expect(created.chats[2]).toEqual({
      id: created.active,
      name: "第三段",
      pending: [],
      messages: [],
    });
    expect(readStoredMohenWorkspace("other")).toBeNull();
  });
  it("creates only the requested first conversation when a project had no saved chats", () => {
    expect(applyLoadedHomeChatIntent("empty", { kind: "create", name: "初次策划" })).toBe(
      "created",
    );
    const created = readStoredMohenWorkspace("empty")!;
    expect(created.chats).toEqual([
      { id: created.active, name: "初次策划", pending: [], messages: [] },
    ]);
  });
  it("renames an existing conversation without changing id, active selection or other data", () => {
    writeMohenWorkspace("p", sample);
    expect(renameLoadedHomeChat("p", "review", " 字幕精修 ")).toBe(true);
    expect(readStoredMohenWorkspace("p")).toEqual({
      ...sample,
      chats: [sample.chats[0], { ...sample.chats[1], name: "字幕精修" }],
    });
    expect(renameLoadedHomeChat("p", "missing", "无效")).toBe(false);
    expect(renameLoadedHomeChat("p", "review", " ")).toBe(false);
  });
  it("preserves an inspiration draft and adopted project paths only in a new chat", () => {
    writeMohenWorkspace("p", sample);
    const intent = {
      kind: "create" as const,
      name: "灵感与创作",
      draft: "参考图",
      pendingAssets: ["assets/global/ref.png", "assets/global/ref.png"],
    };
    expect(setHomeChatIntent("p", intent)).toBe(true);
    const loaded = takeHomeChatIntent("p")!;
    expect(loaded).toEqual({ ...intent, pendingAssets: ["assets/global/ref.png"] });
    expect(applyLoadedHomeChatIntent("p", loaded)).toBe("created");
    const workspace = readStoredMohenWorkspace("p")!;
    expect(workspace.chats.slice(0, 2)).toEqual(sample.chats);
    expect(workspace.chats[2]).toMatchObject({
      id: workspace.active,
      name: "灵感与创作",
      draft: "参考图",
      pendingAssets: ["assets/global/ref.png"],
      messages: [],
      pending: [],
    });
    expect(readStoredMohenWorkspace("other")).toBeNull();
    expect(takeHomeChatIntent("p")).toBeNull();
  });
  it("preserves the selected name in a cross-project create intent", () => {
    expect(setHomeChatIntent("p", { kind: "create", name: "第三段" })).toBe(true);
    expect(takeHomeChatIntent("p")).toEqual({ kind: "create", name: "第三段" });
  });
});

it("invalidates a pending asynchronous capture when the active chat or project changes", () => {
  writeMohenWorkspace("p", sample);
  expect(matchesMohenChatTarget("p", "main", "p")).toBe(true);
  expect(matchesMohenChatTarget("p", "main", "other")).toBe(false);
  applyLoadedHomeChatIntent("p", { kind: "select", chatId: "review" });
  expect(matchesMohenChatTarget("p", "main", "p")).toBe(false);
  expect(matchesMohenChatTarget("p", "review", "p")).toBe(true);
  expect(readStoredMohenWorkspace("p")?.chats).toEqual(sample.chats);
});
