// Asset-drop handlers for the timeline: drop an existing project asset at a
// placement, or upload dragged-in OS files and place them sequentially.
// Extracted verbatim from useTimelineEditing.ts to keep it under the studio
// 600-line cap.
import { useCallback, type MutableRefObject, type RefObject } from "react";
import { encodeUrlPath } from "@hyperframes/parsers";
import type { TimelineElement } from "../player";
import type { TimelineDropPlacement } from "../player/components/timelineCallbacks";
import { resolveDropTrack } from "../utils/timelineDropTrackInsert";
import { isAudioTimelineElement } from "../utils/timelineInspector";
import {
  buildTimelineAssetId,
  buildTimelineAssetInsertHtml,
  writtenTrackIndex,
  buildTimelineFileDropPlacements,
  fitTimelineAssetGeometry,
  getTimelineAssetKind,
  insertTimelineAssetIntoSource,
  resolveTimelineAssetCompositionSize,
  resolveTimelineAssetSrc,
  type TimelineAssetKind,
} from "../utils/timelineAssetDrop";
import { generateId } from "../utils/generateId";
import { saveProjectFilesWithHistory, type RecordEditInput } from "../utils/studioFileHistory";
import {
  collectHtmlIds,
  mediaMetadataUrl,
  resolveDroppedAssetDuration,
  resolveDroppedAssetHasAudio,
} from "../utils/studioHelpers";
import { formatTimelineAttributeNumber } from "./timelineEditingHelpers";
import { studioApiFetch } from "../utils/studioApiFetch";
import { buildProjectApiPath } from "../utils/projectRouting";
import { readFileContent } from "./timelineTimingSync";
import { commitTimelineCompositionInsertion } from "../utils/timelineCompositionInsert";
import { extendRootDurationInSource } from "../utils/rootDuration";
import { deriveTimelineStoreKeyForDomId } from "../player/lib/timelineElementHelpers";
import { selectAndRevealTimelineElement } from "../player/components/timelineDropReveal";

/** The first uploaded file opens the new track (if asked); each next one aims right after the previous. */
function fileDropPlacement(
  index: number,
  next: { start: number; track: number },
  dropped: TimelineDropPlacement | undefined,
  previous: TimelineElement | undefined,
): TimelineDropPlacement {
  if (index === 0) return { ...dropped, ...next };
  return previous ? { start: previous.start + previous.duration, track: previous.track } : next;
}

interface DropGesture {
  placed: TimelineElement[];
  onNewTrack: boolean;
}

function timelineDropTarget(
  sourceFile: string,
  placement: Pick<TimelineElement, "start" | "track">,
): TimelineElement {
  return {
    id: "timeline-drop",
    tag: "div",
    start: placement.start,
    duration: 0,
    track: placement.track,
    sourceFile,
  };
}

type AdoptedMediaFacts = { duration: number; hasAudio: boolean };

function positiveDuration(raw: unknown): raw is number {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0;
}

function recordValue(raw: unknown): Record<string, unknown> | null {
  return typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
}

/** Older Studio servers report the audio kind without its duration. Read the
 * actual media's metadata in that case; unlike a normal drag, an adoption must
 * never turn a metadata failure/timeout into an invented five-second clip. */
function readActualAudioDuration(projectId: string, assetPath: string): Promise<number> {
  const audio = document.createElement("audio");
  audio.preload = "metadata";
  return new Promise((resolve, reject) => {
    const fail = () => finish(null);
    const loaded = () => finish(positiveDuration(audio.duration) ? audio.duration : null);
    let settled = false;
    const finish = (duration: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      audio.removeEventListener("loadedmetadata", loaded);
      audio.removeEventListener("error", fail);
      audio.removeAttribute("src");
      // Release the decoder/buffer before resolving. A host may not implement
      // load() (notably a test DOM), but cleanup must never swallow the result.
      try {
        audio.load();
      } catch {
        /* already detached */
      }
      if (duration !== null) resolve(duration);
      else reject(new Error("无法读取音频真实时长，素材仍保留在本期素材库。"));
    };
    const timeout = window.setTimeout(fail, 5000);
    audio.addEventListener("loadedmetadata", loaded);
    audio.addEventListener("error", fail);
    audio.src = buildProjectApiPath(projectId, `/preview/${encodeUrlPath(assetPath)}`);
  });
}

/** The project-local native metadata route already probes timed media. Use its
 * real duration and decoded-video audio flag once, without touching the
 * ordinary drop's legacy browser/default fallback. Still images retain the
 * native three-second editor default; they have no media playback duration. */
async function resolveAdoptedMediaFacts(
  projectId: string,
  assetPath: string,
  kind: TimelineAssetKind,
): Promise<AdoptedMediaFacts> {
  if (kind === "image") {
    return {
      duration: await resolveDroppedAssetDuration(projectId, assetPath, kind),
      hasAudio: false,
    };
  }
  let metadata: Record<string, unknown> | null = null;
  try {
    const response = await studioApiFetch(mediaMetadataUrl(projectId, assetPath));
    if (response.ok) metadata = recordValue(recordValue(await response.json())?.metadata);
  } catch {
    // Only an actual audio metadata event may recover a missing server probe.
  }

  if (kind === "video") {
    if (
      metadata?.kind !== "video" ||
      metadata.probeError ||
      !positiveDuration(metadata.durationSeconds) ||
      typeof metadata.hasAudio !== "boolean"
    ) {
      throw new Error("无法确认视频真实时长或音轨，素材仍保留在本期素材库。");
    }
    return { duration: metadata.durationSeconds, hasAudio: metadata.hasAudio };
  }

  if ((metadata && metadata.kind !== "audio") || metadata?.hasAudio === false) {
    throw new Error("无法确认可用音轨，素材仍保留在本期素材库。");
  }
  if (
    metadata?.kind === "audio" &&
    !metadata.probeError &&
    positiveDuration(metadata.durationSeconds)
  ) {
    return { duration: metadata.durationSeconds, hasAudio: false };
  }
  return { duration: await readActualAudioDuration(projectId, assetPath), hasAudio: false };
}

/** Reserve a new authored lane rather than letting a busy row move the captured
 * playhead time. Read the locked transaction's latest source, not only the
 * preview-derived elements (which can lag the previous adopted insertion).
 * Visual drops prefer the first free index; audio stays after existing visuals.
 * No existing authored lane is renumbered, including hidden/locked clips. */
function freeAdoptedTrack(
  source: string,
  authoredElements: TimelineElement[],
  audio: boolean,
): number {
  const occupied = new Set<number>();
  let lastVisual = -1;
  const occupy = (track: number, isAudio: boolean) => {
    const lane = Number.isFinite(track) ? Math.trunc(track) : 0;
    occupied.add(lane);
    if (!isAudio) lastVisual = Math.max(lastVisual, lane);
  };
  for (const element of authoredElements) {
    occupy(element.track, isAudioTimelineElement(element));
  }
  const doc = new DOMParser().parseFromString(source, "text/html");
  for (const element of doc.querySelectorAll("[data-track-index], [data-start]")) {
    occupy(
      Number(element.getAttribute("data-track-index") ?? 0),
      isAudioTimelineElement({
        tag: element.tagName,
        src: element.getAttribute("src") ?? undefined,
      }),
    );
  }
  let lane = audio ? lastVisual + 1 : 0;
  while (occupied.has(lane)) lane += 1;
  return lane;
}

/** Identity captured by the host before the asynchronous adoption request. */
export interface AdoptedAssetScope {
  projectId: string;
  compositionPath: string;
  isCurrent: () => boolean;
}

interface UseTimelineAssetDropOpsOptions {
  projectIdRef: MutableRefObject<string | null>;
  activeCompPath: string | null;
  timelineElements: TimelineElement[];
  showToast: (message: string, tone?: "error" | "info") => void;
  writeProjectFile: (path: string, content: string, expectedContent?: string) => Promise<void>;
  recordEdit: (input: RecordEditInput) => Promise<void>;
  reloadPreview: () => void;
  uploadProjectFiles: (files: Iterable<File>, dir?: string) => Promise<string[]>;
  isRecordingRef?: RefObject<boolean>;
  forceReloadSdkSession?: () => void;
  observeProjectFileVersion?: (path: string, version: string | null) => void;
  checkEditable?: (targets: readonly TimelineElement[]) => boolean;
}

export function useTimelineAssetDropOps({
  projectIdRef,
  activeCompPath,
  timelineElements,
  showToast,
  writeProjectFile,
  recordEdit,
  reloadPreview,
  uploadProjectFiles,
  isRecordingRef,
  forceReloadSdkSession,
  observeProjectFileVersion,
  checkEditable,
}: UseTimelineAssetDropOpsOptions) {
  // fallow-ignore-next-line complexity
  const dropAssetAt = useCallback(
    // fallow-ignore-next-line complexity
    async (
      assetPath: string,
      placement: TimelineDropPlacement,
      durationOverride?: number,
      gesture: DropGesture = { placed: [], onNewTrack: false },
      isCurrentScope?: () => boolean,
    ): Promise<TimelineElement | undefined> => {
      if (isCurrentScope && !isCurrentScope()) return undefined;
      if (isRecordingRef?.current) {
        showToast("Cannot edit timeline while recording", "error");
        return undefined;
      }
      const targetPath = activeCompPath || "index.html";
      if (checkEditable && !checkEditable([timelineDropTarget(targetPath, placement)])) {
        return undefined;
      }
      const pid = projectIdRef.current;
      if (!pid) throw new Error("No active project");

      const kind = getTimelineAssetKind(assetPath);
      if (!kind) {
        showToast("Only image, video, and audio assets can be dropped onto the timeline.");
        return undefined;
      }

      try {
        const normalizedStart = Number(formatTimelineAttributeNumber(placement.start));
        const adoptedFacts = isCurrentScope
          ? await resolveAdoptedMediaFacts(pid, assetPath, kind)
          : null;
        if (isCurrentScope && !isCurrentScope()) return undefined;
        const duration =
          adoptedFacts?.duration ??
          (Number.isFinite(durationOverride) && durationOverride != null && durationOverride > 0
            ? durationOverride
            : await resolveDroppedAssetDuration(pid, assetPath, kind));
        const normalizedDuration = Number(formatTimelineAttributeNumber(duration));
        if (isCurrentScope && !positiveDuration(normalizedDuration)) {
          throw new Error("素材时长过短，无法加入时间线；素材仍保留在本期素材库。");
        }
        // A video with an audio stream lands audible; the mixer only hears a
        // <video> marked data-has-audio, and a muted drop was losing the sound.
        const hasAudio =
          adoptedFacts?.hasAudio ?? (await resolveDroppedAssetHasAudio(pid, assetPath, kind));
        const resolvedAssetSrc = resolveTimelineAssetSrc(targetPath, assetPath);

        const resolvedTargetPath = targetPath || "index.html";
        const fileElements = timelineElements
          .filter((te) => (te.sourceFile || activeCompPath || "index.html") === resolvedTargetPath)
          .map((te) => ({ ...te, sourceFile: resolvedTargetPath }));
        const newElementZIndex = Math.max(1, fileElements.length + gesture.placed.length + 1);
        const tag = kind === "image" ? "img" : kind;

        let newId = "";
        let track = 0;
        let start = normalizedStart;
        const insertAsset = (originalContent: string) => {
          // The media probes and serialized file read may outlive the
          // originating composition. For adoption, stop before writing to disk.
          if (isCurrentScope && !isCurrentScope()) {
            throw new Error("The project or composition changed before insertion");
          }
          newId = buildTimelineAssetId(assetPath, collectHtmlIds(originalContent));
          // The adoption action promises the exact time. Native drag/drop is
          // still free to snap to the nearest unoccupied time on its aimed lane.
          // Here choose an unused authored lane from current source and pass it
          // through native row placement with authored display/track IDs aligned.
          const authoredElements = isCurrentScope
            ? fileElements.map((element) => ({
                ...element,
                track: element.authoredTrack ?? element.track,
              }))
            : fileElements;
          const dropPlacement = isCurrentScope
            ? {
                start: normalizedStart,
                track: freeAdoptedTrack(originalContent, authoredElements, kind === "audio"),
              }
            : placement;
          const resolved = resolveDropTrack({
            source: originalContent,
            // Rows and insertRow count the rows the timeline shows; a track this drop opened has no others.
            elements: gesture.onNewTrack ? [] : authoredElements,
            placed: gesture.placed,
            placement: dropPlacement,
            dropped: {
              id: newId,
              tag,
              start: normalizedStart,
              duration: normalizedDuration,
            },
          });
          track = writtenTrackIndex(resolved.track);
          start = resolved.start;
          if (isCurrentScope && (start !== normalizedStart || track !== dropPlacement.track)) {
            throw new Error("Cannot insert adopted asset at the captured playhead");
          }
          return extendRootDurationInSource(
            insertTimelineAssetIntoSource(
              resolved.source,
              buildTimelineAssetInsertHtml({
                id: newId,
                hfId: `hf-${generateId()}`,
                assetPath: resolvedAssetSrc,
                kind,
                start,
                duration: normalizedDuration,
                track,
                zIndex: newElementZIndex,
                hasAudio,
                geometry: fitTimelineAssetGeometry(
                  null,
                  resolveTimelineAssetCompositionSize(originalContent),
                ),
              }),
            ),
            start + normalizedDuration,
          );
        };

        const changedPaths = await saveProjectFilesWithHistory({
          projectId: pid,
          label: "Add timeline asset",
          files: { [targetPath]: insertAsset },
          readFile: (path) => readFileContent(pid, path),
          writeFile: writeProjectFile,
          recordEdit,
        });

        if (isCurrentScope && !changedPaths.includes(targetPath)) return undefined;
        // A completed write belongs to its original project/history. Don't
        // disturb the now-active project's selection or preview if it switched.
        if (!isCurrentScope || isCurrentScope()) {
          selectAndRevealTimelineElement(deriveTimelineStoreKeyForDomId(newId, targetPath));
          forceReloadSdkSession?.();
          reloadPreview();
        }
        const lane = isCurrentScope || placement.insertRow != null ? track : placement.track;
        return {
          id: newId,
          tag,
          start,
          duration: normalizedDuration,
          track: lane,
          authoredTrack: track,
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to drop asset onto timeline";
        if (!isCurrentScope || isCurrentScope()) showToast(message);
        return undefined;
      }
    },
    [
      projectIdRef,
      activeCompPath,
      recordEdit,
      showToast,
      timelineElements,
      writeProjectFile,
      reloadPreview,
      isRecordingRef,
      forceReloadSdkSession,
      checkEditable,
    ],
  );

  const handleTimelineAssetDrop = useCallback(
    async (assetPath: string, placement: TimelineDropPlacement, durationOverride?: number) => {
      await dropAssetAt(assetPath, placement, durationOverride);
    },
    [dropAssetAt],
  );

  // Adoption uses the exact same native insertion and history transaction.
  // Unlike the existing drag/drop callback, expose the result to the host so
  // a rejected placement is not reported as successful after copying a file.
  const handleTimelineAdoptedAssetDrop = useCallback(
    (assetPath: string, placement: TimelineDropPlacement, scope: AdoptedAssetScope) => {
      // The native handlers are stable wrappers per project. Verify the
      // captured identity against this particular native handler as well as
      // the host epoch: even an update to a newer render must not redirect it.
      const isCurrentScope = () =>
        scope.isCurrent() &&
        projectIdRef.current === scope.projectId &&
        (activeCompPath || "index.html") === scope.compositionPath;
      return dropAssetAt(assetPath, placement, undefined, undefined, isCurrentScope);
    },
    [dropAssetAt, activeCompPath, projectIdRef],
  );

  // fallow-ignore-next-line complexity
  const handleTimelineFileDrop = useCallback(
    // fallow-ignore-next-line complexity
    async (files: File[], placement?: TimelineDropPlacement) => {
      if (isRecordingRef?.current) {
        showToast("Cannot edit timeline while recording", "error");
        return;
      }
      const targetPath = activeCompPath || "index.html";
      const initialPlacement = placement ?? { start: 0, track: 0 };
      if (checkEditable && !checkEditable([timelineDropTarget(targetPath, initialPlacement)])) {
        return;
      }
      const pid = projectIdRef.current;
      if (!pid) return;
      const uploaded = await uploadProjectFiles(files);
      if (uploaded.length === 0) return;
      const durations: number[] = [];
      for (const assetPath of uploaded) {
        const kind = getTimelineAssetKind(assetPath);
        const duration = kind ? await resolveDroppedAssetDuration(pid, assetPath, kind) : 0;
        durations.push(Number(formatTimelineAttributeNumber(duration)));
      }
      const placements = buildTimelineFileDropPlacements(
        placement ?? { start: 0, track: 0 },
        durations,
      );
      const gesture: DropGesture = { placed: [], onNewTrack: false };
      for (const [index, assetPath] of uploaded.entries()) {
        const next = placements[index] ?? placements[0];
        const clip = await dropAssetAt(
          assetPath,
          fileDropPlacement(index, next, placement, gesture.placed.at(-1)),
          durations[index],
          gesture,
        );
        if (!clip) continue;
        gesture.placed.push(clip);
        if (index === 0 && placement?.insertRow != null) gesture.onNewTrack = true;
      }
    },
    [
      activeCompPath,
      checkEditable,
      dropAssetAt,
      projectIdRef,
      uploadProjectFiles,
      isRecordingRef,
      showToast,
    ],
  );

  const handleTimelineCompositionDrop = useCallback(
    async (sourcePath: string, placement: Pick<TimelineElement, "start" | "track">) => {
      if (isRecordingRef?.current) {
        showToast("Cannot edit timeline while recording", "error");
        return;
      }
      const targetPath = activeCompPath || "index.html";
      if (checkEditable && !checkEditable([timelineDropTarget(targetPath, placement)])) {
        return;
      }
      const pid = projectIdRef.current;
      if (!pid) throw new Error("No active project");
      try {
        await commitTimelineCompositionInsertion({
          projectId: pid,
          targetPath,
          sourcePath,
          start: placement.start,
          track: placement.track,
          writeFile: writeProjectFile,
          recordEdit,
          observeVersion: observeProjectFileVersion,
          selectHost: selectAndRevealTimelineElement,
          resync: forceReloadSdkSession,
          refresh: reloadPreview,
        });
        showToast("Composition added to the timeline.", "info");
      } catch (error) {
        showToast(
          error instanceof Error ? error.message : "Failed to add composition to timeline",
          "error",
        );
      }
    },
    [
      activeCompPath,
      checkEditable,
      forceReloadSdkSession,
      isRecordingRef,
      observeProjectFileVersion,
      projectIdRef,
      recordEdit,
      reloadPreview,
      showToast,
      writeProjectFile,
    ],
  );

  return {
    handleTimelineAssetDrop,
    handleTimelineAdoptedAssetDrop,
    handleTimelineFileDrop,
    handleTimelineCompositionDrop,
  };
}
