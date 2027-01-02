/**
 * V22 segment workspace bar, mounted directly above the native timeline.
 *
 * The master timeline, preview, playback, selection and zoom all stay the
 * native ones — a segment only scopes loop points, the AI reference and the
 * range export to a named [start, end) window in absolute master-timeline
 * seconds. Range exports run through the existing RenderQueue (same SSE
 * progress + cancel), bound to the segment by jobId.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePlayerStore } from "../player/store/playerStore";
import type { RenderJob } from "../components/renders/useRenderQueue";
import { activeMohenChat, addMohenReference, readMohenWorkspace } from "./mohenReferences";
import {
  createSegment,
  currentSelectionRange,
  invalidateStaleRender,
  parseSegmentSecondsInput,
  formatSegmentClock,
  loadSegmentWorkspace,
  mergeSegments,
  saveSegmentWorkspace,
  segmentReferenceAnchor,
  segmentRenderDownloadUrl,
  segmentRenderViewUrl,
  subCompositionSegments,
  validateSegmentRange,
  type MohenSegment,
  type MohenSegmentWorkspaceState,
} from "./mohenSegmentWorkspaceModel";
import { useMohenSegmentProjectFile } from "./useMohenSegmentProjectFile";
import {
  serializeSegmentProjectMetadata,
  type SegmentProjectMetadata,
} from "./mohenSegmentProjectMetadata";
import {
  isSubCompositionPath,
  SegmentBarHeader,
  SegmentCreateRow,
  SEGMENT_STATUS_LABEL,
} from "./MohenSegmentBoundary";
import "./mohen-segment-workspace.css";

export interface MohenSegmentWorkspaceProps {
  projectId: string;
  activeCompPath: string | null;
  showToast: (message: string, tone?: "error" | "info") => void;
  initialState?: MohenSegmentWorkspaceState;
  onPersist?: (state: MohenSegmentWorkspaceState) => void;
  persistenceIndicator?: ReactNode;
  renderQueue: {
    jobs: unknown[];
    startRender: (options: unknown) => Promise<string | undefined>;
    cancelRender: (jobId: string) => void;
  };
  /** Native HyperFrames drill-down into the segment's sub-composition file. */
  onDrillDownSegment?: (segment: MohenSegment) => void;
  /** Native composition-stack navigation back to the master composition. */
  onReturnToMaster?: () => void;
}

export function MohenSegmentWorkspacePanel({
  projectId,
  activeCompPath,
  renderQueue,
  initialState,
  onPersist,
  persistenceIndicator,
  onDrillDownSegment,
  onReturnToMaster,
}: MohenSegmentWorkspaceProps) {
  const inSubComposition = isSubCompositionPath(activeCompPath);
  const elements = usePlayerStore((s) => s.elements);
  const selectedElementIds = usePlayerStore((s) => s.selectedElementIds);
  const rangeSelection = usePlayerStore((s) => s.rangeSelection);
  const inPoint = usePlayerStore((s) => s.inPoint);
  const outPoint = usePlayerStore((s) => s.outPoint);
  const duration = usePlayerStore((s) => s.duration);
  const currentTime = usePlayerStore((s) => s.currentTime);

  const [saved, setSaved] = useState<MohenSegment[]>(
    () => (initialState ?? loadSegmentWorkspace(projectId)).segments,
  );
  const [activeId, setActiveId] = useState<string | null>(
    () => (initialState ?? loadSegmentWorkspace(projectId)).activeSegmentId,
  );
  const [loopSegmentId, setLoopSegmentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [referenceNotice, setReferenceNotice] = useState("");
  const [draftName, setDraftName] = useState("");
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  // Create/detail rows start collapsed to one bar so native timeline
  // tracks stay visible at 1440x900 (Dot Windows acceptance, PR #8).
  const [detailsOpen, setDetailsOpen] = useState(false);
  const priorWorkArea = useRef<{
    inPoint: number | null;
    outPoint: number | null;
    loopEnabled: boolean;
  } | null>(null);
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;

  // Restore the work area exactly as it was before segment looping,
  // including loopEnabled (setInPoint/setOutPoint auto-enable looping, so
  // loopEnabled is restored last).
  const restoreWorkArea = useCallback(() => {
    if (!priorWorkArea.current) return;
    const store = usePlayerStore.getState();
    store.setInPoint(priorWorkArea.current.inPoint);
    store.setOutPoint(priorWorkArea.current.outPoint);
    store.setLoopEnabled(priorWorkArea.current.loopEnabled);
    priorWorkArea.current = null;
  }, []);

  useEffect(() => {
    // Switching projects must not leak this project's segment loop into
    // the next one.
    restoreWorkArea();
    const loaded = initialState ?? loadSegmentWorkspace(projectId);
    setSaved(loaded.segments);
    setActiveId(loaded.activeSegmentId);
    setLoopSegmentId(null);
  }, [projectId, restoreWorkArea, initialState]);

  const segments = useMemo(
    () =>
      inSubComposition
        ? // Local elements are the sub-composition's own clips; deriving
          // segments from them would mint global windows out of local
          // times. Show the saved global windows unchanged instead.
          [...saved].sort((a, b) => a.start - b.start || a.name.localeCompare(b.name))
        : mergeSegments(subCompositionSegments(elements), saved),
    [elements, saved, inSubComposition],
  );
  // A segment loop's in/out points are global; they must not ride into
  // the sub-composition's local timeline when the user drills down. The
  // local playhead likewise starts at local 0 (the native stack has
  // already saved the master seek and restores it on return), instead of
  // showing the master position clamped onto the local duration.
  const wasInSubComposition = useRef(false);
  useEffect(() => {
    const entered = inSubComposition && !wasInSubComposition.current;
    wasInSubComposition.current = inSubComposition;
    if (!entered) return;
    restoreWorkArea();
    setLoopSegmentId(null);
    usePlayerStore.getState().requestSeek(0);
  }, [inSubComposition, restoreWorkArea]);

  const active = segments.find((s) => s.id === activeId) ?? null;
  const selectionRange = currentSelectionRange({
    elements,
    selectedElementIds,
    rangeSelection,
    inPoint,
    outPoint,
  });

  const persist = useCallback(
    (nextSegments: MohenSegment[], nextActiveId: string | null) => {
      // Keep saved sub-composition entries whose clips have not loaded yet,
      // so an early save never drops their name/status.
      const nextIds = new Set(nextSegments.map((s) => s.id));
      // Only sub-composition entries are retained (their clips may not
      // have loaded yet). Retaining everything would resurrect a manual
      // segment the user just deleted.
      const retained = saved.filter((s) => s.source === "sub-composition" && !nextIds.has(s.id));
      const all = [...nextSegments, ...retained];
      setSaved(all);
      setActiveId(nextActiveId);
      const state = { segments: all, activeSegmentId: nextActiveId };
      saveSegmentWorkspace(projectId, state);
      onPersist?.(state);
    },
    [projectId, saved, onPersist],
  );

  const updateSegment = useCallback(
    (id: string, patch: Partial<MohenSegment>) => {
      persist(
        segments.map((s) => (s.id === id ? { ...s, ...patch } : s)),
        activeId,
      );
    },
    [segments, activeId, persist],
  );

  // Bind queue jobs back onto their segments: progress, terminal status and
  // the failure reason all come from the shared RenderQueue.
  const jobs = renderQueue.jobs as RenderJob[];
  useEffect(() => {
    let changed = false;
    const next = segments.map((segment) => {
      if (!segment.jobId) return segment;
      const job = jobs.find((j) => j.id === segment.jobId);
      if (!job) return segment;
      // A locally terminal segment (e.g. just cancelled) must not be
      // resurrected by a stale still-rendering job snapshot.
      if (
        segment.status !== "rendering" &&
        segment.status !== "idle" &&
        job.status === "rendering"
      ) {
        return segment;
      }
      if (
        job.status === segment.status &&
        job.progress === segment.progress &&
        (job.error ?? undefined) === segment.error
      ) {
        return segment;
      }
      changed = true;
      return { ...segment, status: job.status, progress: job.progress, error: job.error };
    });
    if (changed) persist(next, activeId);
    // `segments` is a trigger too: a fast job can reach a terminal state
    // before its jobId is bound to the segment, and binding must re-run
    // this sync or the segment would spin in "rendering" forever. The
    // changed-guard keeps the re-run from looping.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, segments]);

  function openSegment(segment: MohenSegment) {
    setError(null);
    setReferenceNotice("");
    setDetailsOpen(true);
    persist(segments, segment.id);
    if (inSubComposition) return; // global start is not a local seek target
    // Same master timeline: seek inside it, keep selection/zoom/preview.
    usePlayerStore.getState().requestSeek(segment.start);
    if (segment.clipId) usePlayerStore.getState().setSelectedElementId(segment.clipId);
  }

  function drillDownSegment(segment: MohenSegment) {
    if (inSubComposition || !segment.compositionSrc || !onDrillDownSegment) return;
    setError(null);
    // Persist the global window first so it survives the local timeline,
    // and park the master playhead at the segment start: the native
    // composition stack saves/restores that master seek across drill-down.
    persist(segments, segment.id);
    restoreWorkArea();
    setLoopSegmentId(null);
    usePlayerStore.getState().requestSeek(segment.start);
    onDrillDownSegment(segment);
  }

  function closeWorkspace() {
    setDetailsOpen(false);
    setReferenceNotice("");
    restoreWorkArea();
    setLoopSegmentId(null);
    persist(segments, null);
  }

  function toggleLoop(segment: MohenSegment) {
    if (inSubComposition) return;
    const store = usePlayerStore.getState();
    if (loopSegmentId === segment.id) {
      restoreWorkArea();
      setLoopSegmentId(null);
      return;
    }
    if (!priorWorkArea.current) {
      priorWorkArea.current = {
        inPoint: store.inPoint,
        outPoint: store.outPoint,
        loopEnabled: store.loopEnabled,
      };
    }
    store.setInPoint(segment.start);
    store.setOutPoint(segment.end);
    store.setLoopEnabled(true);
    setLoopSegmentId(segment.id);
  }

  function addSegment(segment: MohenSegment) {
    if (inSubComposition) {
      setError("当前在子合成局部时间线，分段按主合成全局时间新建；先返回主合成。");
      return;
    }
    const check = validateSegmentRange(segment.start, segment.end, duration);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError(null);
    persist([...segments, { ...segment, start: check.start, end: check.end }], segment.id);
    usePlayerStore.getState().requestSeek(check.start);
  }

  function createFromSelection() {
    if (!selectionRange) {
      setError("尚未选中片段或时间码范围，先在时间线上选择再新建分段。");
      return;
    }
    const clip =
      selectionRange.clipIds.length === 1
        ? elements.find((el) => el.id === selectionRange.clipIds[0])
        : undefined;
    addSegment(
      createSegment({
        name: draftName,
        start: selectionRange.start,
        end: selectionRange.end,
        source: "selection",
        clipId: clip?.id,
        compositionSrc: clip?.compositionSrc,
        existingCount: segments.length,
      }),
    );
    setDraftName("");
  }

  function createFromInputs() {
    addSegment(
      createSegment({
        name: draftName,
        start: parseSegmentSecondsInput(draftStart),
        end: parseSegmentSecondsInput(draftEnd),
        source: "range",
        existingCount: segments.length,
      }),
    );
    setDraftName("");
  }

  function referenceToAi(segment: MohenSegment) {
    // Segment seconds are global, so the anchor always addresses the
    // master composition even while a sub-composition file is open.
    const anchor = segmentReferenceAnchor(segment, "index.html");
    const pending = activeMohenChat(readMohenWorkspace(projectId)).pending;
    if (pending.some((ref) => ref.anchors[0]?.objectKey === anchor.objectKey)) {
      setReferenceNotice("已在 AI 输入引用中");
      return;
    }
    const result = addMohenReference(projectId, anchor);
    // An inline announcement must not intercept the very next render/cancel
    // click. The original global dismissible toast overlaps this footer.
    if (result.ok) {
      setError(null);
      setReferenceNotice("分段已引用到 AI 输入");
    } else {
      setReferenceNotice("");
      setError(result.message);
    }
  }

  async function exportSegment(segment: MohenSegment) {
    if (inSubComposition) {
      // duration/currentTime here are local; validating a global window
      // against them would reject or mis-scope the export.
      setError("当前在子合成局部时间线，区间导出按主合成全局时间；先返回主合成再导出。");
      return;
    }
    const check = validateSegmentRange(segment.start, segment.end, duration);
    if (!check.ok) {
      setError(check.error);
      updateSegment(segment.id, { status: "failed", error: check.error });
      return;
    }
    setError(null);
    const exportProjectId = projectId;
    updateSegment(segment.id, {
      status: "rendering",
      progress: 0,
      error: undefined,
      jobId: undefined,
      renderedStart: check.start,
      renderedEnd: check.end,
    });
    // The startRender callback may land after a project switch; it must
    // patch the project the export belongs to, never the newly opened one.
    const patchExportSegment = (patch: Partial<MohenSegment>) => {
      if (projectIdRef.current === exportProjectId) {
        updateSegment(segment.id, patch);
        return;
      }
      const stored = loadSegmentWorkspace(exportProjectId);
      saveSegmentWorkspace(exportProjectId, {
        ...stored,
        segments: stored.segments.map((s) => (s.id === segment.id ? { ...s, ...patch } : s)),
      });
    };
    // useRenderQueue turns `range` into the contract's start/end body fields.
    const jobId = await renderQueue.startRender({
      format: "mp4",
      fps: 30,
      quality: "standard",
      // Absolute root-timeline seconds: render the root composition even
      // while a sub-composition file is open in the editor.
      composition: null,
      range: { start: check.start, end: check.end },
    });
    if (!jobId) {
      patchExportSegment({
        status: "failed",
        progress: 0,
        error: "区间导出未能启动，原因见渲染队列。",
      });
      return;
    }
    patchExportSegment({ jobId, status: "rendering", progress: 0 });
  }

  function cancelExport(segment: MohenSegment) {
    if (segment.jobId) renderQueue.cancelRender(segment.jobId);
    updateSegment(segment.id, { status: "cancelled" });
  }

  function applyRangeEdit(segment: MohenSegment, startText: string, endText: string) {
    if (inSubComposition) return;
    const check = validateSegmentRange(
      parseSegmentSecondsInput(startText),
      parseSegmentSecondsInput(endText),
      duration,
    );
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError(null);
    // Editing the window invalidates any artifact rendered for the old one.
    const edited = invalidateStaleRender({ ...segment, start: check.start, end: check.end });
    updateSegment(segment.id, edited);
    if (loopSegmentId === segment.id) {
      const store = usePlayerStore.getState();
      store.setInPoint(check.start);
      store.setOutPoint(check.end);
    }
  }

  return (
    <section className="mh-segment-bar" aria-label="分段工作区">
      <SegmentBarHeader
        persistenceIndicator={persistenceIndicator}
        inSubComposition={inSubComposition}
        activeCompPath={activeCompPath}
        currentTime={currentTime}
        duration={duration}
        segments={segments}
        activeId={activeId}
        detailsOpen={detailsOpen}
        onOpenSegment={openSegment}
        onReturnToMaster={onReturnToMaster}
        onToggleDetails={() => setDetailsOpen((open) => !open)}
      />
      <SegmentCreateRow
        hidden={!detailsOpen}
        inSubComposition={inSubComposition}
        draftName={draftName}
        draftStart={draftStart}
        draftEnd={draftEnd}
        selectionRange={selectionRange}
        onDraftName={setDraftName}
        onDraftStart={setDraftStart}
        onDraftEnd={setDraftEnd}
        onCreateFromSelection={createFromSelection}
        onCreateFromInputs={createFromInputs}
      />

      {error && (
        <div className="mh-segment-error" role="alert" hidden={!detailsOpen}>
          {error}
        </div>
      )}

      {active && (
        <div
          className="mh-segment-active"
          aria-label={`当前分段 ${active.name}`}
          hidden={!detailsOpen}
        >
          <input
            aria-label="分段名称"
            className="mh-segment-name"
            value={active.name}
            onChange={(e) => updateSegment(active.id, { name: e.target.value })}
          />
          <span className="mh-segment-range">
            {formatSegmentClock(active.start)} – {formatSegmentClock(active.end)}（
            {(active.end - active.start).toFixed(1)}s）
          </span>
          <label>
            起
            <input
              aria-label="分段起始秒"
              type="number"
              min="0"
              step="0.1"
              defaultValue={active.start}
              key={`start-${active.id}-${active.start}`}
              disabled={inSubComposition || active.source === "sub-composition"}
              title={
                active.source === "sub-composition"
                  ? "子合成区间跟随主时间线片段，只读；在时间线上移动/裁剪片段即可"
                  : undefined
              }
              onBlur={(e) => applyRangeEdit(active, e.target.value, String(active.end))}
            />
          </label>
          <label>
            止
            <input
              aria-label="分段结束秒"
              type="number"
              min="0"
              step="0.1"
              defaultValue={active.end}
              key={`end-${active.id}-${active.end}`}
              disabled={inSubComposition || active.source === "sub-composition"}
              title={
                active.source === "sub-composition"
                  ? "子合成区间跟随主时间线片段，只读；在时间线上移动/裁剪片段即可"
                  : undefined
              }
              onBlur={(e) => applyRangeEdit(active, String(active.start), e.target.value)}
            />
          </label>
          {active.source === "sub-composition" && (
            <span className="mh-segment-hint">子合成区间跟随时间线片段（只读）</span>
          )}
          <span className="mh-segment-status" data-status={active.status}>
            {SEGMENT_STATUS_LABEL[active.status]}
            {active.status === "rendering" ? ` ${Math.round(active.progress)}%` : ""}
          </span>
          {active.status === "rendering" && (
            <progress aria-label="区间导出进度" value={active.progress} max={100} />
          )}
          {active.error && active.status !== "rendering" && (
            <span className="mh-segment-error-inline">{active.error}</span>
          )}
          <div className="mh-segment-actions">
            <button
              type="button"
              disabled={inSubComposition}
              title={inSubComposition ? "分段起点是全局时间，返回主合成后定位" : undefined}
              onClick={() => usePlayerStore.getState().requestSeek(active.start)}
            >
              定位起点
            </button>
            <button
              type="button"
              disabled={inSubComposition}
              aria-pressed={loopSegmentId === active.id}
              onClick={() => toggleLoop(active)}
            >
              {loopSegmentId === active.id ? "取消区间循环" : "区间循环播放"}
            </button>
            {!inSubComposition && active.compositionSrc && onDrillDownSegment && (
              <button
                type="button"
                title={`用原生子合成编辑打开 ${active.compositionSrc}（局部时间线），返回后仍是全局 ${formatSegmentClock(active.start)}–${formatSegmentClock(active.end)}`}
                onClick={() => drillDownSegment(active)}
              >
                进入子合成编辑
              </button>
            )}
            <button type="button" onClick={() => referenceToAi(active)}>
              引用到 AI 输入
            </button>
            {referenceNotice && (
              <small role="status" aria-live="polite">
                {referenceNotice}
              </small>
            )}
            {active.status === "rendering" ? (
              <button type="button" onClick={() => cancelExport(active)}>
                取消导出
              </button>
            ) : (
              <button
                type="button"
                disabled={inSubComposition}
                title={inSubComposition ? "区间导出按主合成全局时间，返回主合成后导出" : undefined}
                onClick={() => void exportSegment(active)}
              >
                导出区间 MP4
              </button>
            )}
            {active.status === "complete" && active.jobId && (
              <>
                <a href={segmentRenderViewUrl(active.jobId)} target="_blank" rel="noreferrer">
                  查看成片
                </a>
                <a href={segmentRenderDownloadUrl(active.jobId)} download>
                  下载
                </a>
              </>
            )}
            {active.source !== "sub-composition" && (
              <button
                type="button"
                disabled={inSubComposition}
                onClick={() => {
                  persist(
                    segments.filter((s) => s.id !== active.id),
                    null,
                  );
                }}
              >
                删除分段
              </button>
            )}
            <button type="button" onClick={closeWorkspace}>
              关闭工作区
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** The project file is the portable source of definitions. Only an exact
 * same-project cached range may retain a machine-local render job. An imported
 * project has a new ID, so no previous job state can appear in it. */
export function hydrateSegmentWorkspace(
  remote: SegmentProjectMetadata,
  local: MohenSegmentWorkspaceState,
): MohenSegmentWorkspaceState {
  return {
    activeSegmentId: remote.activeSegmentId,
    segments: remote.segments.map((definition) => {
      const prior = local.segments.find(
        (item) =>
          item.id === definition.id &&
          item.start === definition.start &&
          item.end === definition.end &&
          item.source === definition.source &&
          item.clipId === definition.clipId &&
          item.compositionSrc === definition.compositionSrc,
      );
      return prior ? { ...prior, ...definition } : { ...definition, status: "idle", progress: 0 };
    }),
  };
}

/** UI wrapper owns the project-file lifecycle. Native timeline remains mounted
 * while this small footer loads. Corrupt/conflicting files are not overwritten. */
export function MohenSegmentWorkspaceWithProjectFile(props: MohenSegmentWorkspaceProps) {
  const { projectId } = props;
  const file = useMohenSegmentProjectFile(projectId);
  const [initial, setInitial] = useState<MohenSegmentWorkspaceState | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [status, setStatus] = useState<"loading" | "saving" | "saved" | "error">("loading");
  const alive = useRef(false);
  const sequence = useRef(0);
  const lastRequested = useRef<string | null>(null);
  const load = useCallback(async () => {
    const token = ++sequence.current;
    setStatus("loading");
    const local = loadSegmentWorkspace(projectId);
    try {
      const remote = await file.read();
      if (!alive.current || token !== sequence.current) return;
      if (remote) {
        const state = hydrateSegmentWorkspace(remote, local);
        lastRequested.current = serializeSegmentProjectMetadata(state);
        setInitial(state);
      } else {
        setInitial(local);
        // Migrate genuine pre-sidecar records only when the server confirmed the file is absent.
        if (local.segments.length) {
          setStatus("saving");
          await file.write(local);
          if (!alive.current || token !== sequence.current) return;
          lastRequested.current = serializeSegmentProjectMetadata(local);
        } else {
          lastRequested.current = serializeSegmentProjectMetadata(local);
        }
      }
      setEpoch((value) => value + 1);
      setStatus("saved");
    } catch {
      if (!alive.current || token !== sequence.current) return;
      lastRequested.current = null;
      setInitial((previous) => previous ?? local);
      setStatus("error");
    }
  }, [file, projectId]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);
  const persist = useCallback(
    (state: MohenSegmentWorkspaceState) => {
      let raw: string;
      try {
        raw = serializeSegmentProjectMetadata(state);
      } catch {
        setStatus("error");
        return;
      }
      if (raw === lastRequested.current) return;
      lastRequested.current = raw;
      const token = ++sequence.current;
      setStatus("saving");
      void file.write(state).then(
        () => {
          if (alive.current && token === sequence.current) setStatus("saved");
        },
        () => {
          if (alive.current && token === sequence.current) setStatus("error");
        },
      );
    },
    [file],
  );
  if (!initial)
    return (
      <div className="mh-segment-bar" role="status">
        正在读取工程分段记录…
      </div>
    );
  const indicator =
    status === "error" ? (
      <span role="alert" className="mh-segment-error-inline">
        分段未同步 · 本机草稿保留{" "}
        <button
          type="button"
          onClick={() => void load()}
          title="放弃未同步的本机分段修改，重新读取工程记录"
        >
          读取工程版本（放弃未同步修改）
        </button>
      </span>
    ) : (
      <small role="status" title="分段定义保存在当前工程内">
        {status === "saving" ? "同步中…" : status === "loading" ? "读取中…" : "工程分段已同步"}
      </small>
    );
  return (
    <MohenSegmentWorkspacePanel
      {...props}
      key={`${projectId}:${epoch}`}
      initialState={initial}
      onPersist={persist}
      persistenceIndicator={indicator}
    />
  );
}
