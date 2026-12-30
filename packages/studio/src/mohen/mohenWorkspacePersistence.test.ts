// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { chooseMohenWorkspace } from "./mohenWorkspacePersistence";
import {
  markMohenWorkspaceSynced,
  readMohenWorkspace,
  readMohenWorkspaceMeta,
  recordMohenMessage,
  serializeMohenWorkspace,
  setMohenChatDraft,
} from "./mohenReferences";

describe("Project workspace persistence", () => {
  beforeEach(() => localStorage.clear());
  it("migrates a local-only chat when the project does not have a sidecar", () => {
    recordMohenMessage("a", "保留对话");
    const local = readMohenWorkspace("a");
    expect(chooseMohenWorkspace(local, readMohenWorkspaceMeta("a"), "", null)).toBe("save");
  });
  it("loads project data on a new browser and rejects malformed or empty project data", () => {
    recordMohenMessage("a", "工程内容");
    const raw = serializeMohenWorkspace(readMohenWorkspace("a"));
    expect(chooseMohenWorkspace(null, { dirty: false }, raw, "v1")).toBe("load");
    expect(chooseMohenWorkspace(null, { dirty: false }, "not JSON", "v1")).toBe("conflict");
    expect(chooseMohenWorkspace(null, { dirty: false }, "", "v1")).toBe("conflict");
  });
  it("keeps local edits only when the project version is the one read previously", () => {
    recordMohenMessage("a", "工程原内容");
    const raw = serializeMohenWorkspace(readMohenWorkspace("a"));
    markMohenWorkspaceSynced("a", raw, "v1");
    setMohenChatDraft("a", "main", "未发送草稿");
    const local = readMohenWorkspace("a");
    const meta = readMohenWorkspaceMeta("a");
    expect(meta).toEqual({ dirty: true, baseVersion: "v1" });
    expect(chooseMohenWorkspace(local, meta, raw, "v1")).toBe("save");
    expect(chooseMohenWorkspace(local, meta, raw, "v2")).toBe("conflict");
    expect(chooseMohenWorkspace(local, meta, "", null)).toBe("conflict");
  });
  it("a completion for an older snapshot does not clear newer local edits", () => {
    setMohenChatDraft("a", "main", "版本一");
    const raw = serializeMohenWorkspace(readMohenWorkspace("a"));
    setMohenChatDraft("a", "main", "版本二");
    markMohenWorkspaceSynced("a", raw, "v1");
    expect(readMohenWorkspaceMeta("a")).toEqual({ dirty: true, baseVersion: "v1" });
  });
});
