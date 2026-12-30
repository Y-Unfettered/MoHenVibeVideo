import { useCallback, useRef } from "react";
import type { TimelineElement } from "../player";
import { usePlayerStore } from "../player";
import { getTimelineElementLabel } from "../utils/studioHelpers";
import { trackStudioRazorSplit } from "../telemetry/events";
import { canSplitElementAt, selectSplittableElements } from "../utils/timelineElementSplit";
import { linkedMembersOf } from "../player/components/audioClipLink";
import { isLinkedSelectionOn } from "../utils/linkedClipPreferences";
import { buildAtomicCutIntents, runAtomicCutTransaction } from "../utils/razorSplitTransaction";
import type { RecordEditInput } from "./timelineEditingHelpers";
import { useFreezeFrame } from "./useFreezeFrame";
import { toastFailure, type StudioToastFailure } from "../utils/studioSaveDiagnostics";

interface UseRazorSplitOptions {
  projectId: string | null;
  // fallow-ignore-next-line code-duplication
  activeCompPath: string | null;
  showToast: (message: string, tone?: "error" | "info", failure?: StudioToastFailure) => void;
  writeProjectFile: (path: string, content: string, expectedContent?: string) => Promise<void>;
  observeProjectFileVersion?: (path: string, version: string | null) => void;
  recordEdit: (input: RecordEditInput) => Promise<void>;
  reloadPreview: () => void;
  forceReloadSdkSession?: () => void;
  isRecordingRef?: React.RefObject<boolean>;
}

export function useRazorSplit({
  projectId,
  activeCompPath,
  showToast,
  writeProjectFile,
  observeProjectFileVersion,
  recordEdit,
  reloadPreview,
  forceReloadSdkSession,
  isRecordingRef,
}: UseRazorSplitOptions) {
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;

  const synchronize = useCallback(() => {
    let failure: unknown;
    try {
      forceReloadSdkSession?.();
    } catch (error) {
      failure = error;
    }
    try {
      reloadPreview();
    } catch (error) {
      failure ??= error;
    }
    if (failure) throw failure;
  }, [forceReloadSdkSession, reloadPreview]);

  const runCut = useCallback(
    async (elements: readonly TimelineElement[], splitTime: number, mode: "single" | "all") => {
      const pid = projectIdRef.current;
      if (!pid || elements.length === 0) return;
      const intents = buildAtomicCutIntents(elements, splitTime, activeCompPath);
      const requestedCount = intents.reduce((count, file) => count + file.targets.length, 0);
      const label =
        mode === "single"
          ? "拆分时间线片段"
          : `在 ${splitTime.toFixed(2)}s 处拆分 ${requestedCount} 个片段`;

      const result = await runAtomicCutTransaction({
        projectId: pid,
        intents,
        label,
        writeProjectFile,
        recordEdit,
        observeProjectFileVersion,
        synchronize,
      });
      trackStudioRazorSplit({ mode, count: result.splitCount });
      if (result.syncFailed) {
        showToast(
          "剪切已保存，但 Studio 无法刷新，请重新加载预览以重新同步。",
          "error",
        );
      }
      if (result.skippedSelectors.length > 0) {
        showToast(
          `部分动画使用非 ID 选择器（${result.skippedSelectors.join(", ")}），未重新指定目标`,
          "info",
        );
      }
      return result;
    },
    [
      activeCompPath,
      observeProjectFileVersion,
      recordEdit,
      showToast,
      synchronize,
      writeProjectFile,
    ],
  );

  const handleRazorSplit = useCallback(
    async (element: TimelineElement, splitTime: number) => {
      if (isRecordingRef?.current) {
        showToast("录制期间无法编辑时间线", "error");
        return;
      }
      if (!canSplitElementAt(element, splitTime)) return;
      try {
        const members = linkedMembersOf(
          element,
          usePlayerStore.getState().elements,
          isLinkedSelectionOn(),
        );
        const result = await runCut(
          members.filter((member) => canSplitElementAt(member, splitTime)),
          splitTime,
          "single",
        );
        if (!result) return;
        if (result.syncFailed) return;
        showToast(`在 ${splitTime.toFixed(2)}s 处拆分 ${getTimelineElementLabel(element)}`, "info");
      } catch (error) {
        const message = error instanceof Error ? error.message : "拆分时间线片段失败";
        showToast(message, "error", toastFailure("razor", error));
      }
    },
    [isRecordingRef, runCut, showToast],
  );

  const handleRazorSplitAll = useCallback(
    async (splitTime: number) => {
      if (isRecordingRef?.current) {
        showToast("录制期间无法编辑时间线", "error");
        return;
      }
      const splittable = selectSplittableElements(usePlayerStore.getState().elements, splitTime);
      if (splittable.length === 0) return;
      try {
        const result = await runCut(splittable, splitTime, "all");
        if (!result) return;
        if (result.syncFailed) return;
        showToast(
          `在 ${splitTime.toFixed(2)}s 处拆分 ${result.splitCount} 个片段`,
          "info",
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "拆分片段失败";
        showToast(message, "error", toastFailure("razor", error));
      }
    },
    [isRecordingRef, runCut, showToast],
  );

  const handleFreezeFrame = useFreezeFrame({
    projectId,
    activeCompPath,
    showToast,
    writeProjectFile,
    observeProjectFileVersion,
    recordEdit,
    reloadPreview,
    forceReloadSdkSession,
    isRecordingRef,
  });

  return { handleRazorSplit, handleRazorSplitAll, handleFreezeFrame };
}
