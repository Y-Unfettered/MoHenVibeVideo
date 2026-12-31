import { useState } from "react";
import type { GlobalAsset } from "./globalAssets";
import { truncateMiddle } from "./assetHelpers";
import "./globalAssets.css";

export interface GlobalAssetCardProps {
  asset: GlobalAsset;
  /** Show the 来源 (global) badge — used in local-search fallback results. */
  showSource?: boolean;
  pending: boolean;
  /** Host can insert at playhead; without it insertion stays disabled. */
  canInsert: boolean;
  onPreview: (asset: GlobalAsset) => void;
  onAddAtPlayhead: (asset: GlobalAsset) => void;
  onAdoptOnly: (asset: GlobalAsset) => void;
}

/**
 * One global-library card. Click = preview only (never inserts). Primary
 * action 添加到播放头, secondary 仅加入本期; both adopt exactly once via the
 * parent. Non-PNG/SVG and missing files are read-only with a clear reason.
 */
export function GlobalAssetCard({
  asset,
  showSource,
  pending,
  canInsert,
  onPreview,
  onAddAtPlayhead,
  onAdoptOnly,
}: GlobalAssetCardProps) {
  const [imgError, setImgError] = useState(false);
  const missing = !asset.available || imgError;
  const unsupported = !asset.insertable;
  const insertDisabled = pending || missing || unsupported || !canInsert;
  const adoptDisabled = pending || missing || unsupported;
  // Internal grouping words never reach the UI.
  const sourceLabel =
    asset.source === "managed"
      ? "自存资产"
      : asset.source === "legacy"
        ? "原生缓存"
        : (asset.source ??
          (asset.managed === true ? "自存资产" : asset.managed === false ? "原生缓存" : undefined));
  const reason = missing
    ? "文件丢失，无法使用"
    : unsupported
      ? "暂未支持此格式加入本期"
      : !canInsert
        ? "宿主未提供插入能力"
        : undefined;

  return (
    <div
      className="mh-global-card"
      role="button"
      tabIndex={0}
      aria-label={`${asset.label}：全局资产，点击预览`}
      onClick={() => onPreview(asset)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPreview(asset);
        }
      }}
    >
      <div className="mh-global-thumb">
        {asset.previewUrl && !imgError ? (
          <img
            src={asset.previewUrl}
            alt={asset.label}
            loading="lazy"
            onError={() => setImgError(true)}
          />
        ) : (
          <span className="text-[10px] font-medium text-neutral-600 uppercase">{asset.type}</span>
        )}
        {showSource && <span className="mh-global-badge">全局资产</span>}
        {missing && (
          <span className="mh-global-badge" style={{ left: "auto", right: 4 }}>
            文件丢失
          </span>
        )}
      </div>
      <div className="flex items-center justify-center gap-1">
        <span
          className="text-[10px] leading-tight text-center text-panel-text-3"
          title={asset.label}
        >
          {truncateMiddle(asset.label, 22)}
        </span>
      </div>
      {sourceLabel && (
        <p className="text-[9px] text-center text-panel-text-5 truncate" title={sourceLabel}>
          来源：{sourceLabel}
        </p>
      )}
      <div className="mh-global-actions" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="mh-global-btn"
          disabled={insertDisabled}
          title={reason}
          aria-busy={pending}
          onClick={() => onAddAtPlayhead(asset)}
        >
          {pending ? "处理中…" : "添加到播放头"}
        </button>
        <button
          type="button"
          className="mh-global-btn"
          disabled={adoptDisabled}
          title={
            missing ? "文件丢失，无法使用" : unsupported ? "暂未支持此格式加入本期" : undefined
          }
          onClick={() => onAdoptOnly(asset)}
        >
          仅加入本期
        </button>
      </div>
      {(missing || unsupported) && (
        <p className="text-[9px] text-center text-panel-text-5">
          {missing ? "文件丢失" : "暂未支持"}
        </p>
      )}
    </div>
  );
}
