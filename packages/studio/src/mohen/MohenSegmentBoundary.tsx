/**
 * Global/local time boundary for the segment workspace.
 *
 * Inside a drilled-down sub-composition the player clock, elements and
 * duration are that file's LOCAL timeline (e.g. compositions/b.html 0-3s),
 * while every segment window is a GLOBAL master-timeline window (e.g.
 * SceneB 3-6s). The two must never be mixed: segment create/export/loop/
 * seek are master-only operations, paused until the user returns.
 */
import type { ReactNode } from "react";
import { formatSegmentClock, type MohenSegment } from "./mohenSegmentWorkspaceModel";

export function isSubCompositionPath(activeCompPath: string | null): boolean {
  return Boolean(activeCompPath) && activeCompPath !== "index.html";
}

export const SEGMENT_STATUS_LABEL: Record<MohenSegment["status"], string> = {
  idle: "未导出",
  rendering: "导出中",
  complete: "已完成",
  failed: "导出失败",
  cancelled: "已取消",
};

export function SegmentBarHeader(props: {
  persistenceIndicator?: ReactNode;
  inSubComposition: boolean;
  activeCompPath: string | null;
  currentTime: number;
  duration: number;
  segments: MohenSegment[];
  activeId: string | null;
  detailsOpen: boolean;
  onOpenSegment: (segment: MohenSegment) => void;
  onReturnToMaster?: () => void;
  onToggleDetails: () => void;
}) {
  const { inSubComposition, segments, activeId } = props;
  return (
    <div className="mh-segment-row">
      <strong className="mh-segment-title">分段工作区</strong>
      {props.persistenceIndicator}
      {inSubComposition ? (
        <span
          className="mh-segment-global"
          title="子合成文件自己的局部时间线；分段区间仍是主合成全局时间"
        >
          子合成局部 {formatSegmentClock(props.currentTime)} / {formatSegmentClock(props.duration)}
          （{props.activeCompPath}）
        </span>
      ) : (
        <span className="mh-segment-global" title="主时间线全局时间，分段不改变它">
          全局 {formatSegmentClock(props.currentTime)} / {formatSegmentClock(props.duration)}
        </span>
      )}
      {inSubComposition && props.onReturnToMaster && (
        <button type="button" className="mh-segment-toggle" onClick={props.onReturnToMaster}>
          返回主合成
        </button>
      )}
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
            onClick={() => props.onOpenSegment(segment)}
          >
            <span>{segment.name}</span>
            <small>
              {formatSegmentClock(segment.start)}–{formatSegmentClock(segment.end)}
            </small>
            <small data-status={segment.status}>
              {SEGMENT_STATUS_LABEL[segment.status]}
              {segment.status === "rendering" ? ` ${Math.round(segment.progress)}%` : ""}
            </small>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="mh-segment-toggle"
        aria-expanded={props.detailsOpen}
        onClick={props.onToggleDetails}
      >
        {props.detailsOpen ? "收起新建/详情" : "新建/详情"}
      </button>
    </div>
  );
}

export function SegmentCreateRow(props: {
  hidden: boolean;
  inSubComposition: boolean;
  draftName: string;
  draftStart: string;
  draftEnd: string;
  selectionRange: { start: number; end: number } | null;
  onDraftName: (value: string) => void;
  onDraftStart: (value: string) => void;
  onDraftEnd: (value: string) => void;
  onCreateFromSelection: () => void;
  onCreateFromInputs: () => void;
}) {
  const { inSubComposition, selectionRange } = props;
  return (
    <div className="mh-segment-row mh-segment-create" hidden={props.hidden}>
      <input
        aria-label="新分段名称"
        placeholder="新分段名称（可空）"
        value={props.draftName}
        disabled={inSubComposition}
        onChange={(e) => props.onDraftName(e.target.value)}
      />
      <button
        type="button"
        onClick={props.onCreateFromSelection}
        disabled={inSubComposition || !selectionRange}
        title={inSubComposition ? "子合成局部时间不能当作全片时间新建分段" : undefined}
      >
        从选中片段/范围新建
        {!inSubComposition && selectionRange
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
          disabled={inSubComposition}
          value={props.draftStart}
          onChange={(e) => props.onDraftStart(e.target.value)}
        />
      </label>
      <label>
        止
        <input
          aria-label="新分段结束秒"
          type="number"
          min="0"
          step="0.1"
          disabled={inSubComposition}
          value={props.draftEnd}
          onChange={(e) => props.onDraftEnd(e.target.value)}
        />
      </label>
      <button type="button" onClick={props.onCreateFromInputs} disabled={inSubComposition}>
        按时间码新建
      </button>
      {inSubComposition ? (
        <span className="mh-segment-hint">
          子合成局部时间不等于全片时间：新建/导出分段请返回主合成（分段区间为全局时间）
        </span>
      ) : (
        !selectionRange && <span className="mh-segment-hint">未选中片段或范围</span>
      )}
    </div>
  );
}
