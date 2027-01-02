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
import { MohenSegmentWorkspacePanel } from "./MohenSegmentWorkspace";

export function MohenSegmentWorkspace() {
  const { projectId, activeCompPath, showToast, renderQueue } = useStudioShellContext();
  const { handleDrillDown, handleNavigateComposition } = useNLEContext();
  return (
    <MohenSegmentWorkspacePanel
      projectId={projectId}
      activeCompPath={activeCompPath}
      showToast={showToast}
      renderQueue={renderQueue}
      onDrillDownSegment={(segment) => {
        if (!segment.compositionSrc) return;
        const element = usePlayerStore.getState().elements.find((el) => el.id === segment.clipId);
        handleDrillDown(
          element ?? {
            id: segment.clipId ?? segment.id,
            tag: "div",
            label: segment.name,
            start: segment.start,
            duration: segment.end - segment.start,
            track: 0,
            compositionSrc: segment.compositionSrc,
          },
        );
      }}
      onReturnToMaster={() => handleNavigateComposition(0)}
    />
  );
}
