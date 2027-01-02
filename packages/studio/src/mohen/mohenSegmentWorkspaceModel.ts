/**
 * V22 segment workspace model.
 *
 * One project keeps ONE master timeline. A segment is only a named window
 * (absolute seconds on that master timeline) over it — opening a segment
 * never switches composition, never resets the playhead clock, selection or
 * zoom; it scopes loop / AI reference / range export to [start, end).
 * Sub-composition clips on the master timeline surface as ready-made
 * segments; a segment can also come from the current clip selection or an
 * explicit timecode range.
 */
import type { TimelineElement } from "../player/store/timelineElement";
import type { MohenAnchor } from "./mohenReferences";

export type MohenSegmentStatus = "idle" | "rendering" | "complete" | "failed" | "cancelled";

export interface MohenSegment {
  id: string;
  name: string;
  /** Absolute seconds on the master timeline. */
  start: number;
  end: number;
  source: "sub-composition" | "selection" | "range";
  /** Timeline element id when the segment mirrors one clip. */
  clipId?: string;
  compositionSrc?: string;
  status: MohenSegmentStatus;
  /** 0-100 while rendering. */
  progress: number;
  jobId?: string;
  error?: string;
}

export interface MohenSegmentWorkspaceState {
  segments: MohenSegment[];
  activeSegmentId: string | null;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const newSegmentId = () =>
  globalThis.crypto?.randomUUID?.() ?? `segment-${Date.now()}-${Math.random()}`;

export function formatSegmentClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00.0";
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
}

export type SegmentRangeCheck =
  | { ok: true; start: number; end: number }
  | { ok: false; error: string };

/**
 * The UI-side gate for the range-render contract: absolute seconds, a real
 * selection, and `end` never past the project duration. The server is still
 * the authority; this only stops a doomed request from being sent.
 */
export function validateSegmentRange(
  start: number | null | undefined,
  end: number | null | undefined,
  projectDuration: number,
): SegmentRangeCheck {
  if (start == null || end == null || !Number.isFinite(start) || !Number.isFinite(end)) {
    return { ok: false, error: "尚未选中片段或时间码范围，先在时间线上选择再新建分段。" };
  }
  if (start < 0) return { ok: false, error: "分段起始时间不能小于 0。" };
  if (end <= start) return { ok: false, error: "分段结束时间必须晚于起始时间。" };
  if (Number.isFinite(projectDuration) && projectDuration > 0 && end > projectDuration) {
    return {
      ok: false,
      error: `分段结束 ${formatSegmentClock(end)} 超出项目时长 ${formatSegmentClock(projectDuration)}。`,
    };
  }
  return { ok: true, start: round3(start), end: round3(end) };
}

function clipDisplayName(element: TimelineElement): string {
  if (element.label?.trim()) return element.label.trim();
  const base = element.compositionSrc
    ?.split("/")
    .at(-1)
    ?.replace(/\.[^.]+$/, "");
  return base || element.id;
}

/** Native sub-composition clips on the master timeline, in timeline order. */
export function subCompositionSegments(elements: readonly TimelineElement[]): MohenSegment[] {
  return elements
    .filter((el) => Boolean(el.compositionSrc) && el.duration > 0)
    .slice()
    .sort((a, b) => a.start - b.start || a.track - b.track)
    .map((el) => ({
      id: `subcomp:${el.id}`,
      name: clipDisplayName(el),
      start: round3(el.start),
      end: round3(el.start + el.duration),
      source: "sub-composition" as const,
      clipId: el.id,
      compositionSrc: el.compositionSrc,
      status: "idle" as const,
      progress: 0,
    }));
}

/**
 * The range the user currently means: an explicit ruler range wins, then the
 * union of selected clips, then the work-area in/out points. Null when
 * nothing is selected — the caller shows the no-selection state instead of
 * inventing a range.
 */
export function currentSelectionRange(input: {
  elements: readonly TimelineElement[];
  selectedElementIds: ReadonlySet<string>;
  rangeSelection: { t0: number; t1: number } | null;
  inPoint: number | null;
  outPoint: number | null;
}): { start: number; end: number; clipIds: string[] } | null {
  const { elements, selectedElementIds, rangeSelection, inPoint, outPoint } = input;
  if (rangeSelection && rangeSelection.t1 > rangeSelection.t0) {
    return { start: rangeSelection.t0, end: rangeSelection.t1, clipIds: [] };
  }
  const selected = elements.filter((el) => selectedElementIds.has(el.id) && el.duration > 0);
  if (selected.length > 0) {
    return {
      start: Math.min(...selected.map((el) => el.start)),
      end: Math.max(...selected.map((el) => el.start + el.duration)),
      clipIds: selected.map((el) => el.id),
    };
  }
  if (inPoint != null && outPoint != null && outPoint > inPoint) {
    return { start: inPoint, end: outPoint, clipIds: [] };
  }
  return null;
}

export function createSegment(input: {
  name?: string;
  start: number;
  end: number;
  source: MohenSegment["source"];
  clipId?: string;
  compositionSrc?: string;
  existingCount: number;
}): MohenSegment {
  return {
    id: newSegmentId(),
    name: input.name?.trim() || `分段 ${input.existingCount + 1}`,
    start: round3(input.start),
    end: round3(input.end),
    source: input.source,
    clipId: input.clipId,
    compositionSrc: input.compositionSrc,
    status: "idle",
    progress: 0,
  };
}

/**
 * Merge the live sub-composition windows with the user's saved segments.
 * Saved state (name edits, export status) wins per id; a sub-composition
 * whose clip moved keeps its saved name/status but follows the clip's new
 * window, so the master timeline stays the single source of timing truth.
 */
export function mergeSegments(
  live: readonly MohenSegment[],
  saved: readonly MohenSegment[],
): MohenSegment[] {
  const savedById = new Map(saved.map((s) => [s.id, s]));
  const merged = live.map((segment) => {
    const prior = savedById.get(segment.id);
    return prior
      ? { ...prior, start: segment.start, end: segment.end, compositionSrc: segment.compositionSrc }
      : segment;
  });
  for (const segment of saved) {
    if (segment.source !== "sub-composition") merged.push(segment);
  }
  return merged.sort((a, b) => a.start - b.start || a.name.localeCompare(b.name));
}

/** Dot's range-render contract body: absolute seconds, fixed mp4/30/standard. */
export function segmentRenderBody(segment: Pick<MohenSegment, "start" | "end">) {
  return {
    start: round3(segment.start),
    end: round3(segment.end),
    format: "mp4" as const,
    fps: 30,
    quality: "standard" as const,
  };
}

export const segmentRenderViewUrl = (jobId: string) =>
  `/api/render/${encodeURIComponent(jobId)}/view`;
export const segmentRenderDownloadUrl = (jobId: string) =>
  `/api/render/${encodeURIComponent(jobId)}/download`;

/**
 * A segment as an AI-input reference. It rides the existing pending-reference
 * channel (MohenAnchor), so it shows in the composer and in the request
 * payload without touching the collaboration panel. The label carries the
 * explicit range; `seconds` is the segment start, so clicking the reference
 * seeks the master timeline there.
 */
export function segmentReferenceAnchor(
  segment: MohenSegment,
  compositionPath: string,
): MohenAnchor {
  const range = `${formatSegmentClock(segment.start)}–${formatSegmentClock(segment.end)}`;
  return {
    id: newSegmentId(),
    role: "point",
    objectKey: `segment|${segment.id}|${segment.start}|${segment.end}`,
    label: `分段「${segment.name}」${range}`,
    sourceFile: segment.compositionSrc ?? compositionPath,
    compositionPath,
    domId: segment.clipId ?? null,
    hfId: null,
    selector: null,
    selectorIndex: null,
    seconds: round3(segment.start),
    coordinateSpace: null,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    center: { x: 0, y: 0 },
    styles: {},
  };
}

const storageKey = (projectId: string) =>
  `mohen.segment-workspace.v1.${encodeURIComponent(projectId)}`;

function isSegment(value: unknown): value is MohenSegment {
  if (!value || typeof value !== "object") return false;
  const s = value as Partial<MohenSegment>;
  return (
    typeof s.id === "string" &&
    typeof s.name === "string" &&
    Number.isFinite(s.start) &&
    Number.isFinite(s.end) &&
    (s.end as number) > (s.start as number) &&
    (s.source === "sub-composition" || s.source === "selection" || s.source === "range")
  );
}

/**
 * Reopen persistence. A segment left "rendering" across a reload has no live
 * SSE stream in the new tab (the queue only reattaches history), so it is
 * surfaced as interrupted/failed with a retry path instead of spinning
 * forever; completed segments keep their job id for view/download.
 */
export function loadSegmentWorkspace(projectId: string): MohenSegmentWorkspaceState {
  try {
    const raw = localStorage.getItem(storageKey(projectId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return { segments: [], activeSegmentId: null };
    const state = parsed as Partial<MohenSegmentWorkspaceState>;
    const segments = (Array.isArray(state.segments) ? state.segments : [])
      .filter(isSegment)
      .map((s) =>
        s.status === "rendering"
          ? { ...s, status: "failed" as const, error: "导出在页面重开时中断，可重新导出。" }
          : { ...s, progress: Number.isFinite(s.progress) ? s.progress : 0 },
      );
    const activeSegmentId =
      typeof state.activeSegmentId === "string" &&
      segments.some((s) => s.id === state.activeSegmentId)
        ? state.activeSegmentId
        : null;
    return { segments, activeSegmentId };
  } catch {
    return { segments: [], activeSegmentId: null };
  }
}

export function saveSegmentWorkspace(projectId: string, state: MohenSegmentWorkspaceState): void {
  try {
    localStorage.setItem(storageKey(projectId), JSON.stringify(state));
  } catch {
    /* localStorage may be unavailable or full; segments stay in memory */
  }
}
