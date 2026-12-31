// @vitest-environment happy-dom
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { renameRemoteChat } from "./mohenProjectNavigationClient";
import { readStoredMohenWorkspace, writeMohenWorkspace } from "./mohenReferences";
const workspace = {
  active: "a",
  chats: [
    { id: "a", name: "first", draft: "preserve", pending: [], messages: [] },
    { id: "b", name: "second", pending: [], messages: [] },
  ],
};
const read = () =>
  new Response(JSON.stringify({ content: JSON.stringify(workspace), version: "v1" }));
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());
it("writes remote sidecar with If-Match and preserves other chats/drafts", async () => {
  const calls = vi
    .fn()
    .mockResolvedValueOnce(read())
    .mockResolvedValueOnce(new Response(JSON.stringify({ version: "v2" })));
  vi.stubGlobal("fetch", calls);
  const result = await renameRemoteChat("p", "b", "new", () => true);
  expect(calls.mock.calls[1][0]).toBe("/api/projects/p/files/mohen-workspace.json");
  const { headers, body } = calls.mock.calls[1][1];
  expect(headers["If-Match"]).toBe("v1");
  expect(JSON.parse(body)).toEqual({
    ...workspace,
    chats: [workspace.chats[0], { ...workspace.chats[1], name: "new" }],
  });
  expect(result.chats).toEqual([
    { id: "a", name: "first" },
    { id: "b", name: "new" },
  ]);
  expect(readStoredMohenWorkspace("p")?.chats[0].draft).toBe("preserve");
});
it("refuses to overwrite an unsaved local draft", async () => {
  const calls = vi.fn();
  vi.stubGlobal("fetch", calls);
  writeMohenWorkspace("p", workspace);
  await expect(renameRemoteChat("p", "b", "new", () => true)).rejects.toThrow("未保存");
  expect(calls).not.toHaveBeenCalled();
});
it("refuses a conflicting remote version without replacing cache", async () => {
  const calls = vi
    .fn()
    .mockResolvedValueOnce(read())
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: "conflict" }), { status: 409 }));
  vi.stubGlobal("fetch", calls);
  await expect(renameRemoteChat("p", "b", "new", () => true)).rejects.toThrow("已被更新");
  expect(readStoredMohenWorkspace("p")).toBeNull();
});
