import { memo, useEffect, useRef, useState } from "react";
import { RenderQueue } from "./RenderQueue";
import type { RenderJob } from "./useRenderQueue";
import { useStudioShellContext } from "../../contexts/StudioContext";
import { usePreviewVariablesStore } from "../../hooks/previewVariablesStore";

/**
 * The Renders tab, wired to the shell context.
 *
 * Split out of StudioRightPanels because every field it needs already lives in
 * that context, so routing them through the panel only made the panel longer
 * without giving anything a second reader.
 */
export const RenderQueuePanel = memo(function RenderQueuePanel() {
  const { projectId, compositionDimensions, waitForPendingDomEditSaves, renderQueue } =
    useStudioShellContext();
  // MoHen shell shows Chinese; native standalone keeps the English default.
  const hostRef = useRef<HTMLDivElement>(null);
  const [inMohen, setInMohen] = useState(false);
  useEffect(() => {
    setInMohen(Boolean(hostRef.current?.closest(".mohen-edit-shell")));
  }, []);

  return (
    <div ref={hostRef} className="h-full">
      <RenderQueue
        locale={inMohen ? "zh" : "en"}
        jobs={renderQueue.jobs as RenderJob[]}
        projectId={projectId}
        onDelete={renderQueue.deleteRender}
        onCancel={renderQueue.cancelRender}
        loadError={renderQueue.loadError}
        onRetryLoad={renderQueue.reloadRenders}
        actionError={renderQueue.actionError}
        onDismissActionError={renderQueue.dismissActionError}
        onClearCompleted={renderQueue.clearCompleted}
        ffmpeg={renderQueue.ffmpeg}
        ffmpegChecking={renderQueue.ffmpegChecking}
        onRecheckFfmpeg={renderQueue.recheckFfmpeg}
        onStartRender={async (format, quality, resolution, fps, gpu, gifLoop) => {
          await waitForPendingDomEditSaves();
          // No `composition`: startRender targets the active one by default.
          await renderQueue.startRender({
            fps,
            quality,
            format,
            resolution,
            gpu,
            gifLoop,
            // Render what the user is previewing: active variable overrides
            // from the Variables panel ride along (undefined = defaults).
            variables: usePreviewVariablesStore.getState().values ?? undefined,
          });
        }}
        compositionDimensions={compositionDimensions}
        isRendering={renderQueue.isRendering}
      />
    </div>
  );
});
