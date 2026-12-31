// @vitest-environment happy-dom

import React, { act } from "react";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createStudioApi,
  openProjectHistory,
  type StudioApiAdapter,
} from "@hyperframes/studio-server";
import { expect, it, vi } from "vitest";
import { usePlayerStore, type TimelineElement } from "../player";
import { installReactActEnvironment, mountReactHarness } from "./domSelectionTestHarness";
import { resolveAdoptedCompositionScope, useAdoptedAssetBridge } from "./useAdoptedAssetBridge";
import { usePersistentEditHistory } from "./usePersistentEditHistory";
import { useTimelineEditing } from "./useTimelineEditing";

installReactActEnvironment();

it.each(["compositions/second.html", null])(
  "inserts the copied asset in native composition %s at each captured playhead and undoes/redoes actual source",
  async (activeCompPath) => {
    const dir = mkdtempSync(join(tmpdir(), "hf-v13-adoption-"));
    const historyRoot = mkdtempSync(join(tmpdir(), "hf-v13-adoption-history-"));
    const composition = activeCompPath || "index.html";
    const expectedSrc = activeCompPath
      ? "../assets/global/example.png"
      : "assets/global/example.png";
    const assetPath = "assets/global/example.png";
    const before =
      '<main data-composition-id="scene" data-duration="12" data-width="1920" data-height="1080">' +
      '<div id="occupied" data-hf-id="hf-occupied" data-start="0" data-duration="12" data-track-index="0"></div>' +
      "</main>";
    mkdirSync(join(dir, "compositions"), { recursive: true });
    mkdirSync(join(dir, "assets/global"), { recursive: true });
    writeFileSync(join(dir, "index.html"), '<main data-composition-id="root"></main>');
    writeFileSync(join(dir, composition), before);
    // Already copied by the adoption server: the native timeline operation must
    // not import, overwrite, or remove it (even when its placement is undone).
    writeFileSync(join(dir, assetPath), "already-copied-demo-bytes");
    const history = await openProjectHistory({ projectDir: dir, historyRoot });
    const api = createStudioApi({
      listProjects: () => [],
      resolveProject: (id: string) => (id === "demo" ? { id, dir } : null),
      history: () => history,
    } as unknown as StudioApiAdapter);
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      api.request(url.replace(/^\/api/, ""), init),
    );
    usePlayerStore.setState({ timelineProjectId: "demo", currentTime: 3.5 });
    const timelineElements: TimelineElement[] = [
      {
        id: "occupied",
        domId: "occupied",
        hfId: "hf-occupied",
        tag: "div",
        start: 0,
        duration: 12,
        track: 0,
        authoredTrack: 0,
        sourceFile: composition,
      },
    ];
    const upload = vi.fn(async () => []);
    const refresh = vi.fn(async () => {});
    const toast = vi.fn();
    let editHistory!: ReturnType<typeof usePersistentEditHistory>;
    let bridge!: ReturnType<typeof useAdoptedAssetBridge>;
    function Harness() {
      editHistory = usePersistentEditHistory({ projectId: "demo" });
      const editing = useTimelineEditing({
        projectId: "demo",
        activeCompPath,
        timelineElements,
        showToast: toast,
        writeProjectFile: async (path, content) => writeFileSync(join(dir, path), content),
        recordEdit: editHistory.recordEdit,
        reloadPreview: vi.fn(),
        previewIframeRef: { current: null },
        pendingTimelineEditPathRef: { current: new Set() },
        uploadProjectFiles: upload,
      });
      bridge = useAdoptedAssetBridge({
        projectId: "demo",
        ...resolveAdoptedCompositionScope(
          activeCompPath,
          true,
          true,
          activeCompPath ? ["index.html", composition] : [],
          { fileTree: ["index.html", composition, assetPath], previewLoadedForProject: true },
        ),
        refreshFileTree: refresh,
        dropAdoptedAsset: editing.handleTimelineAdoptedAssetDrop,
      });
      return null;
    }
    const root = mountReactHarness(<Harness />);
    const file = () => readFileSync(join(dir, composition), "utf8");
    const readFile = async (path: string) => readFileSync(join(dir, path), "utf8");
    const inspect = (source: string) =>
      Array.from(new DOMParser().parseFromString(source, "text/html").querySelectorAll("img")).map(
        (node) => ({
          start: node.getAttribute("data-start"),
          track: node.getAttribute("data-track-index"),
          src: node.getAttribute("src"),
        }),
      );
    try {
      const captured = usePlayerStore.getState().currentTime;
      usePlayerStore.setState({ currentTime: 7 });
      await act(async () => {
        await bridge.onRefreshAssets!();
        await bridge.onAddAdoptedAssetAtTime!(assetPath, captured);
      });
      const once = file();
      expect(inspect(once)).toEqual([{ start: "3.5", track: "1", src: expectedSrc }]);
      // Intentionally keep the player element list stale: the serialized source
      // is authoritative for a rapid second native adoption.
      const capturedAgain = usePlayerStore.getState().currentTime;
      usePlayerStore.setState({ currentTime: 9.75 });
      await act(async () => bridge.onAddAdoptedAssetAtTime!(assetPath, capturedAgain));
      const twice = file();
      expect(inspect(twice).sort((a, b) => Number(a.start) - Number(b.start))).toEqual([
        { start: "3.5", track: "1", src: expectedSrc },
        { start: "7", track: "2", src: expectedSrc },
      ]);
      expect(twice).toContain(
        'id="occupied" data-hf-id="hf-occupied" data-start="0" data-duration="12" data-track-index="0"',
      );
      expect(upload).not.toHaveBeenCalled();
      expect(refresh).toHaveBeenCalledOnce();
      expect(toast).not.toHaveBeenCalled();
      if (activeCompPath) {
        expect(readFileSync(join(dir, "index.html"), "utf8")).toBe(
          '<main data-composition-id="root"></main>',
        );
      }

      await act(async () => {
        await editHistory.undo({ readFile });
      });
      expect(file()).toBe(once);
      await act(async () => {
        await editHistory.undo({ readFile });
      });
      expect(file()).toBe(before);
      expect(readFileSync(join(dir, assetPath), "utf8")).toBe("already-copied-demo-bytes");
      await act(async () => {
        await editHistory.redo({ readFile });
      });
      expect(file()).toBe(once);
      await act(async () => {
        await editHistory.redo({ readFile });
      });
      expect(file()).toBe(twice);
    } finally {
      act(() => root.unmount());
      await history.close();
      vi.unstubAllGlobals();
      usePlayerStore.getState().reset();
      rmSync(dir, { recursive: true, force: true });
      rmSync(historyRoot, { recursive: true, force: true });
    }
  },
);
