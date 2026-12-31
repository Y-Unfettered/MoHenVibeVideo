// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  consumeStudioWriteToken,
  resetStudioWriteTokens,
  studioFileRevision,
} from "../utils/studioFileVersion";
import { StudioFileConflictError } from "../utils/studioSaveDiagnostics";
import { MOHEN_WORKSPACE_FILE } from "../mohen/mohenWorkspaceFile";
import { useProjectFileWriter, useMohenWorkspaceFileWriter } from "./useProjectFileWriter";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
  resetStudioWriteTokens();
});

function mountWriters() {
  let metadata: ReturnType<typeof useMohenWorkspaceFileWriter> | undefined;
  let native: ReturnType<typeof useProjectFileWriter> | undefined;
  function Harness() {
    metadata = useMohenWorkspaceFileWriter({ projectId: "p" });
    native = useProjectFileWriter({ projectId: "p" });
    return null;
  }
  root = createRoot(document.createElement("div"));
  act(() => root?.render(<Harness />));
  return { metadata: metadata!, native: native! };
}

describe("internal metadata file writer", () => {
  it("persists chat with ETag and receipt but does not advance the native composition revision", async () => {
    const tokenHeaders: Headers[] = [];
    const fetchMock = vi.fn(async (_request: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT") {
        tokenHeaders.push(new Headers(init.headers));
        return Response.json({ version: "v2" });
      }
      return Response.json({ content: "old", version: "v1" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { metadata, native } = mountWriters();
    await metadata.readWorkspace();
    const revision = studioFileRevision();
    await metadata.writeWorkspace("new");
    expect(metadata.fileVersions.get(MOHEN_WORKSPACE_FILE)).toBe("v2");
    expect(fetchMock.mock.calls.map(([request]) => String(request))).toEqual([
      "/api/projects/p/files/mohen-workspace.json?optional=1",
      "/api/projects/p/files/mohen-workspace.json",
    ]);
    expect(tokenHeaders[0]?.get("If-Match")).toBe("v1");
    expect(consumeStudioWriteToken(tokenHeaders[0]?.get("X-Hyperframes-Write-Token") ?? null)).toBe(
      true,
    );
    expect(studioFileRevision()).toBe(revision);

    await native.readProjectFile("index.html");
    await native.writeProjectFile("index.html", "new");
    expect(tokenHeaders[1]?.get("If-Match")).toBe("v1");
    expect(studioFileRevision()).toBe(revision + 1);
  });

  it("still rejects a concurrent modification of the metadata sidecar", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_request: RequestInfo | URL, init?: RequestInit) =>
        init?.method === "PUT"
          ? Response.json({ currentVersion: "v2", currentContent: "other writer" }, { status: 409 })
          : Response.json({ content: "old", version: "v1" }),
      ),
    );
    const { metadata } = mountWriters();
    await metadata.readWorkspace();
    const revision = studioFileRevision();
    await expect(metadata.writeWorkspace("new")).rejects.toBeInstanceOf(StudioFileConflictError);
    expect(metadata.fileVersions.get(MOHEN_WORKSPACE_FILE)).toBe("v1");
    expect(studioFileRevision()).toBe(revision);
  });
});
