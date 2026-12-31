import { useLayoutEffect, useMemo, useRef } from "react";
import { usePlayerStore, type TimelineElement } from "../player";
import type { TimelineDropPlacement } from "../player/components/timelineCallbacks";
import type { AdoptedAssetScope } from "./useTimelineAssetDropOps";

type AdoptedAssetDrop = (
  path: string,
  placement: TimelineDropPlacement,
  scope: AdoptedAssetScope,
) => Promise<TimelineElement | undefined>;

interface Options {
  projectId: string | null;
  compositionPath: string | null;
  compositionReady: boolean;
  refreshFileTree: () => Promise<void>;
  dropAdoptedAsset: AdoptedAssetDrop;
}

const staleMessage = "项目或合成已切换；素材仍保留在原项目素材库，未插入当前时间线。";
const placementMessage = "素材已保存到项目素材库，但未能加入时间线。请检查当前合成及编辑状态。";

function isProjectAssetPath(path: string): boolean {
  return (
    path.length > 0 &&
    !/[\\:]/.test(path) &&
    !path.includes("\0") &&
    path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  );
}

/**
 * The NLE master stack reports null, even when index.html is open. Match
 * native timeline insertion's effective path, while still requiring that the
 * hydrated server composition list identifies the actual target.
 */
export function resolveAdoptedCompositionScope(
  activeCompPath: string | null,
  activeCompPathHydrated: boolean,
  fileTreeLoaded: boolean,
  compositions: readonly string[],
  root: { fileTree: readonly string[]; previewLoadedForProject: boolean },
): Pick<Options, "compositionPath" | "compositionReady"> {
  const compositionPath = activeCompPath || "index.html";
  // When the server's composition scan times out it can omit the filtered
  // list entirely, yet the native master preview successfully opens index.html.
  // Only this canonical native entry gets a fallback, and only if both the
  // current project's real file listing and booted player independently agree.
  const targetReady =
    compositionPath === "index.html"
      ? root.previewLoadedForProject &&
        root.fileTree.includes("index.html") &&
        (compositions.includes(compositionPath) || compositions.length === 0)
      : compositions.includes(compositionPath);
  return {
    compositionPath,
    compositionReady: activeCompPathHydrated && fileTreeLoaded && targetReady,
  };
}

/**
 * Adoption copies the asset on the server before the UI calls these callbacks.
 * Keep their identities tied to the project/composition at the start of that
 * request, not to the latest render. A retained callback must not silently
 * place the adopted file in a different project or composition.
 */
export function useAdoptedAssetBridge({
  projectId,
  compositionPath,
  compositionReady,
  refreshFileTree,
  dropAdoptedAsset,
}: Options) {
  // A → B → A is a new epoch, even when the path string matches the old one.
  const projectEpoch = useMemo(() => ({ projectId }), [projectId]);
  const compositionEpoch = useMemo(
    () => ({ projectEpoch, compositionPath, compositionReady }),
    [projectEpoch, compositionPath, compositionReady],
  );
  const committed = useRef<{
    projectEpoch: typeof projectEpoch;
    compositionEpoch: typeof compositionEpoch;
    refreshFileTree: Options["refreshFileTree"];
    dropAdoptedAsset: AdoptedAssetDrop;
  } | null>(null);

  useLayoutEffect(() => {
    const current = { projectEpoch, compositionEpoch, refreshFileTree, dropAdoptedAsset };
    committed.current = current;
    return () => {
      if (committed.current === current) committed.current = null;
    };
  }, [projectEpoch, compositionEpoch, refreshFileTree, dropAdoptedAsset]);

  const onRefreshAssets = useMemo(() => {
    if (!projectEpoch.projectId) return undefined;
    return async () => {
      const live = committed.current;
      if (live?.projectEpoch !== projectEpoch) throw new Error(staleMessage);
      await live.refreshFileTree();
      if (committed.current?.projectEpoch !== projectEpoch) throw new Error(staleMessage);
    };
  }, [projectEpoch]);

  const onAddAdoptedAssetAtTime = useMemo(() => {
    const pid = compositionEpoch.projectEpoch.projectId;
    const pathAtStart = compositionEpoch.compositionPath;
    if (!pid || !pathAtStart || !compositionEpoch.compositionReady) return undefined;

    const isCurrentScope = () =>
      committed.current?.compositionEpoch === compositionEpoch &&
      usePlayerStore.getState().timelineProjectId === pid;

    return async (path: string, time: number) => {
      const live = committed.current;
      if (!live || !isCurrentScope()) throw new Error(staleMessage);
      if (!isProjectAssetPath(path) || !Number.isFinite(time) || time < 0) {
        throw new Error(placementMessage);
      }
      // Time is supplied by the UI at the start of its adoption request.
      // Never re-read the live playhead after the asynchronous copy.
      const inserted = await live.dropAdoptedAsset(
        path,
        { start: time, track: 0 },
        {
          projectId: pid,
          compositionPath: pathAtStart,
          isCurrent: isCurrentScope,
        },
      );
      if (!inserted) throw new Error(isCurrentScope() ? placementMessage : staleMessage);
    };
  }, [compositionEpoch]);

  return { onRefreshAssets, onAddAdoptedAssetAtTime };
}
