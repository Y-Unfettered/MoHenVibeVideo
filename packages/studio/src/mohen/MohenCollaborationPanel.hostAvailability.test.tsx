// @vitest-environment happy-dom

import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MohenCollaborationPanel } from "./MohenCollaborationPanel";
import { MohenWorkspacePersistence } from "./mohenWorkspacePersistence";

const writer = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("No file access in this host");
  }),
);
vi.mock("../hooks/useProjectFileWriter", () => ({ useMohenWorkspaceFileWriter: writer }));

vi.mock("../contexts/StudioContext", () => ({
  useStudioShellContext: () => ({ projectId: "embedded-demo" }),
}));

// A host can register the panel with no FileManagerProvider or editing contexts.
// If the workspace is mounted before checking availability, it would throw.
vi.mock("../contexts/DomEditContext", () => ({
  useDomEditSelectionContext: () => {
    throw new Error("The host does not provide editable DOM selection");
  },
  useDomEditActionsContext: () => {
    throw new Error("The host does not provide editable DOM actions");
  },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

describe("MoHen collaboration panel host availability", () => {
  it("renders an honest unavailable state without requiring a FileManagerProvider", () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root?.render(<MohenCollaborationPanel />));

    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "AI chat requires project file access in this host.",
    );
    expect(host.querySelector("input, textarea, button")).toBeNull();
    expect(host.querySelector(".mohen-compose")).toBeNull();
  });

  it("does not create the workspace writer for an embedded host without project file access", () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root?.render(<MohenWorkspacePersistence projectId="embedded-demo" />));

    expect(writer).not.toHaveBeenCalled();
    expect(host.innerHTML).toBe("");
  });
});
