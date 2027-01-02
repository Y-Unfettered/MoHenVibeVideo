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
import { useStudioShellContext } from "../contexts/StudioContext";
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
}

const STATUS_LABEL: Record<MohenSegment["status"], string> = {
  idle: "未导出",
  rendering: "导出中",
  complete: "已完成",
  failed: "导出失败",
  cancelled: "已取消",
};

export function MohenSegmentWorkspacePanel({
  projectId,
  activeCompPath,
  renderQueue,
  initialState,
  onPersist,
  persistenceIndicator,
}: MohenSegmentWorkspaceProps) {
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
    () => mergeSegments(subCompositionSegments(elements), saved),
    [elements, saved],
  );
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
    // Same master timeline: seek inside it, keep selection/zoom/preview.
    usePlayerStore.getState().requestSeek(segment.start);
    if (segment.clipId) usePlayerStore.getState().setSelectedElementId(segment.clipId);
  }

  function closeWorkspace() {
    setDetailsOpen(false);
    setReferenceNotice("");
    restoreWorkArea();
    setLoopSegmentId(null);
    persist(segments, null);
  }

  function toggleLoop(segment: MohenSegment) {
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
    const anchor = segmentReferenceAnchor(segment, activeCompPath ?? "index.html");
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
      <div className="mh-segment-row">
        <strong className="mh-segment-title">分段工作区</strong>
        {persistenceIndicator}
        <span className="mh-segment-global" title="主时间线全局时间，分段不改变它">
          全局 {formatSegmentClock(currentTime)} / {formatSegmentClock(duration)}
        </span>
        <div className="mh-segment-chips" role="list" aria-label="分段列表">
          {segments.length === 0 && (
            <span className="mh-segment-empty">暂无分段：选中片段或输入时间码范围新建。</span>
          )}
          {segments.map((segment) => (
            <button
              key={segment.id}
              type="button"
              role="listitem"
              className={"mh-segment-chip" + (segment.id === activeId ? " active" : "")}
              aria-pressed={segment.id === activeId}
              title={`${segment.compositionSrc ?? segment.source} · ${formatSegmentClock(segment.start)}–${formatSegmentClock(segment.end)}`}
              onClick={() => openSegment(segment)}
            >
              <span>{segment.name}</span>
              <small>
                {formatSegmentClock(segment.start)}–{formatSegmentClock(segment.end)}
              </small>
              <small data-status={segment.status}>
                {STATUS_LABEL[segment.status]}
                {segment.status === "rendering" ? ` ${Math.round(segment.progress)}%` : ""}
              </small>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="mh-segment-toggle"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((open) => !open)}
        >
          {detailsOpen ? "收起新建/详情" : "新建/详情"}
        </button>
      </div>

      <div className="mh-segment-row mh-segment-create" hidden={!detailsOpen}>
        <input
          aria-label="新分段名称"
          placeholder="新分段名称（可空）"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
        />
        <button type="button" onClick={createFromSelection} disabled={!selectionRange}>
          从选中片段/范围新建
          {selectionRange
            ? ` ${formatSegmentClock(selectionRange.start)}–${formatSegmentClock(selectionRange.end)}`
            : ""}
        </button>
        <label>
          起
          <input
            aria-label="新分段起始秒"
            type="number"
            min="0"
            step="0.1"
            value={draftStart}
            onChange={(e) => setDraftStart(e.target.value)}
          />
        </label>
        <label>
          止
          <input
            aria-label="新分段结束秒"
            type="number"
            min="0"
            step="0.1"
            value={draftEnd}
            onChange={(e) => setDraftEnd(e.target.value)}
          />
        </label>
        <button type="button" onClick={createFromInputs}>
          按时间码新建
        </button>
        {!selectionRange && <span className="mh-segment-hint">未选中片段或范围</span>}
      </div>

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
              disabled={active.source === "sub-composition"}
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
              disabled={active.source === "sub-composition"}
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
            {STATUS_LABEL[active.status]}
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
              onClick={() => usePlayerStore.getState().requestSeek(active.start)}
            >
              定位起点
            </button>
            <button
              type="button"
              aria-pressed={loopSegmentId === active.id}
              onClick={() => toggleLoop(active)}
            >
              {loopSegmentId === active.id ? "取消区间循环" : "区间循环播放"}
            </button>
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
              <button type="button" onClick={() => void exportSegment(active)}>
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
      ++sequence.current;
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

export function MohenSegmentWorkspace() {
  const { projectId, activeCompPath, showToast, renderQueue } = useStudioShellContext();
  return (
    <MohenSegmentWorkspaceWithProjectFile
      key={projectId}
      projectId={projectId}
      activeCompPath={activeCompPath}
      showToast={showToast}
      renderQueue={renderQueue}
    />
  );
}
