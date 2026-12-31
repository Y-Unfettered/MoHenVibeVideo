// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MohenWorkspacePersistence, useMohenWorkspaceStatus } from "./mohenWorkspacePersistence";
import {
  readMohenWorkspace,
  readMohenWorkspaceMeta,
  serializeMohenWorkspace,
  setMohenChatDraft,
  writeMohenWorkspace,
  type MohenWorkspace,
} from "./mohenReferences";
import { studioFileContentVersion, studioFileRevision } from "../utils/studioFileVersion";

// Host availability only; the real persistence component and ETag file writer
// are exercised against the server-like conditional requests below.
vi.mock("../contexts/FileManagerContext", () => ({ useFileManagerContextOptional: () => ({}) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  localStorage.clear();
  vi.unstubAllGlobals();
});

const initial: MohenWorkspace = {
  active: "main",
  chats: [
    { id: "main", name: "原对话", draft: "原草稿", pending: [], messages: [] },
    { id: "review", name: "第二段", draft: "第二段草稿", pending: [], messages: [] },
  ],
};

describe("chat sidecar lifecycle", () => {
  it("switches and saves independently of native revisions, and does not clobber a late competing write", async () => {
    const projectId = "chat-persistence-lifecycle";
    let disk = serializeMohenWorkspace(initial);
    let diskVersion = await studioFileContentVersion(disk);
    const putHeaders: Headers[] = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== "PUT") return Response.json({ content: disk, version: diskVersion });
      const headers = new Headers(init.headers);
      putHeaders.push(headers);
      if (headers.get("If-Match") !== diskVersion) {
        return Response.json(
          { currentVersion: diskVersion, currentContent: disk },
          { status: 409 },
        );
      }
      disk = String(init.body);
      diskVersion = await studioFileContentVersion(disk);
      return Response.json({ version: diskVersion });
    });
    vi.stubGlobal("fetch", fetchMock);
    const host = document.createElement("div");
    function Status() {
      return createElement("span", null, useMohenWorkspaceStatus(projectId));
    }
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <>
          <MohenWorkspacePersistence projectId={projectId} />
          <Status />
        </>,
      );
    });
    expect(host.textContent).toBe("saved");
    expect(readMohenWorkspace(projectId)).toEqual(initial);
    const revision = studioFileRevision();
    const firstVersion = diskVersion;
    const selected = { ...initial, active: "review" };
    await act(async () => {
      expect(writeMohenWorkspace(projectId, selected)).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 550));
    });
    expect(host.textContent).toBe("saved");
    expect(disk).toBe(serializeMohenWorkspace(selected));
    expect(putHeaders[0]?.get("If-Match")).toBe(firstVersion);
    expect(studioFileRevision()).toBe(revision);
    expect(readMohenWorkspaceMeta(projectId)).toEqual({ dirty: false, baseVersion: diskVersion });

    // Another editor writes a newer sidecar while the local chat receives an
    // edit. Its conditional save must fail without changing either draft.
    const other = { ...selected, active: "main" };
    disk = serializeMohenWorkspace(other);
    diskVersion = await studioFileContentVersion(disk);
    await act(async () => {
      setMohenChatDraft(projectId, "review", "本地未发送草稿");
      await new Promise((resolve) => setTimeout(resolve, 550));
    });
    expect(host.textContent).toBe("conflict");
    expect(disk).toBe(serializeMohenWorkspace(other));
    expect(readMohenWorkspace(projectId).chats[1]?.draft).toBe("本地未发送草稿");
    expect(readMohenWorkspaceMeta(projectId).dirty).toBe(true);
    expect(studioFileRevision()).toBe(revision);
  });
});
