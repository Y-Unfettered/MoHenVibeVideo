/**
 * Host wiring for the segment workspace: shell context plus the native
 * HyperFrames composition stack. Entering a segment's sub-composition
 * reuses handleDrillDown (same stack, breadcrumb, preview swap and
 * master-seek restore as double-clicking the clip on the timeline);
 * returning reuses handleNavigateComposition(0). No parallel editor.
 */
import { usePlayerStore } from "../player/store/playerStore";
import { useStudioShellContext } from "../contexts/StudioContext";
import { useNLEContext } from "../components/nle/NLEContext";
import { MohenSegmentWorkspaceWithProjectFile } from "./MohenSegmentWorkspace";

export function MohenSegmentWorkspace() {
  const { projectId, activeCompPath, showToast, renderQueue } = useStudioShellContext();
  const { handleDrillDown, handleNavigateComposition } = useNLEContext();
  return (
    <MohenSegmentWorkspaceWithProjectFile
      key={projectId}
      projectId={projectId}
      activeCompPath={activeCompPath}
      showToast={showToast}
      renderQueue={renderQueue}
      onDrillDownSegment={(segment) => {
        if (!segment.compositionSrc) return;
        const element = usePlayerStore.getState().elements.find((el) => el.id === segment.clipId);
        if (!element?.compositionSrc || element.compositionSrc !== segment.compositionSrc) {
          showToast("对应子合成片段尚未加载或已变更，请在主时间线重新选择。", "error");
          return;
        }
        handleDrillDown(element);
      }}
      onReturnToMaster={() => handleNavigateComposition(0)}
    />
  );
}
