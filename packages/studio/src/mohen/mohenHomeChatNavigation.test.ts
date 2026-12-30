// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadHomeChats, selectLoadedHomeChat, setHomeChatIntent, takeHomeChatIntent } from "./mohenHomeChatNavigation";
import { type MohenWorkspace, readStoredMohenWorkspace, writeMohenWorkspace } from "./mohenReferences";

const sample: MohenWorkspace = {
  active: "main",
  chats: [
    { id: "main", name: "本期", draft: "first draft", pending: [], messages: [{ id: "m1", text: "private message", references: [] }] },
    { id: "review", name: "第二段", draft: "second draft", pending: [], messages: [] },
  ],
};
const list = sample.chats.map(({ id, name }) => ({ id, name }));
function mockResponse(content: unknown, ok = true) {
  const fetcher = vi.fn().mockResolvedValue({ ok, json: async () => ({ content }) });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => vi.unstubAllGlobals());
describe("home conversation navigation", () => {
  it("reads only names and IDs from the encoded project file without writing cache", async () => {
    const fetcher = mockResponse(JSON.stringify(sample));
    expect(await loadHomeChats("a/b")).toEqual({ source: "project", chats: list });
    expect(fetcher).toHaveBeenCalledWith("/api/projects/a%2Fb/files/mohen-workspace.json?optional=1", expect.anything());
    expect(readStoredMohenWorkspace("a/b")).toBeNull();
    expect(localStorage.length).toBe(0);
  });
  it("keeps unsaved local workspace ahead of disk", async () => {
    const fetcher = mockResponse(JSON.stringify(sample));
    writeMohenWorkspace("p", { ...sample, chats: [...sample.chats, {id:"local",name:"未保存",pending:[],messages:[]}] });
    expect(await loadHomeChats("p")).toEqual({source:"local",chats:[...list,{id:"local",name:"未保存"}]});
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("shows a genuine empty project without creating a fake conversation", async () => {
    mockResponse(null);
    expect(await loadHomeChats("empty")).toEqual({ source:"empty",chats:[] });
    expect(localStorage.length).toBe(0);
  });
  it("rejects an invalid project file when no local fallback exists", async () => {
    mockResponse("{bad");
    await expect(loadHomeChats("p")).rejects.toThrow("项目对话文件无效");
    expect(localStorage.length).toBe(0);
  });
  it("does not mislabel an existing empty file as a new project", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ok:true,json:async()=>({content:"",version:"existing"})}));
    await expect(loadHomeChats("p")).rejects.toThrow("项目对话文件无效");
    expect(localStorage.length).toBe(0);
  });
  it("falls back to the same project's clean cache if unavailable", async () => {
    mockResponse(null, false);
    writeMohenWorkspace("p", sample, "disk");
    expect(await loadHomeChats("p")).toEqual({source:"local",chats:list});
    await expect(loadHomeChats("other")).rejects.toThrow();
  });
  it("consumes an exact-project navigation intent once and never crosses projects", () => {
    expect(setHomeChatIntent("p",{kind:"select",chatId:"review"})).toBe(true);
    expect(takeHomeChatIntent("p")).toEqual({kind:"select",chatId:"review"});
    expect(takeHomeChatIntent("p")).toBeNull();
    setHomeChatIntent("p",{kind:"create"});
    expect(takeHomeChatIntent("different")).toBeNull();
    expect(takeHomeChatIntent("p")).toBeNull();
  });
  it("clears an intent on regular project navigation and rejects malformed intents", () => {
    setHomeChatIntent("p",{kind:"create"});
    setHomeChatIntent("p");
    expect(takeHomeChatIntent("p")).toBeNull();
    sessionStorage.setItem("mohen.home-chat-intent.v1", JSON.stringify({projectId:"p",at:Date.now(),intent:{kind:"bogus"}}));
    expect(takeHomeChatIntent("p")).toBeNull();
  });
  it("selects only an existing chat while preserving every draft and message", () => {
    expect(selectLoadedHomeChat(sample,"review")).toEqual({...sample,active:"review"});
    expect(sample.active).toBe("main");
    expect(selectLoadedHomeChat(sample,"missing")).toBeNull();
    expect(localStorage.length).toBe(0);
  });
});
