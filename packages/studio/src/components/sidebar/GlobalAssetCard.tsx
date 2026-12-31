import { useState } from "react";
import { parseTagsInput, type GlobalAsset, type GlobalAssetMetadataPatch } from "./globalAssets";
import { formatDuration, truncateMiddle } from "./assetHelpers";
import "./globalAssets.css";

export interface GlobalAssetCardProps {
  asset: GlobalAsset;
  showSource?: boolean;
  pending: boolean;
  metadataPending?: boolean;
  canInsert: boolean;
  onPreview: (asset: GlobalAsset) => void;
  onAddAtPlayhead: (asset: GlobalAsset) => void;
  onAdoptOnly: (asset: GlobalAsset) => void;
  onUpdateMetadata?: (asset: GlobalAsset, patch: GlobalAssetMetadataPatch) => Promise<void> | void;
}

/** One global-library card: real media thumbnail, favorite star, tags with
 *  inline editing. Click = preview only; actions adopt once via parent. */
export function GlobalAssetCard({
  asset,
  showSource,
  pending,
  metadataPending,
  canInsert,
  onPreview,
  onAddAtPlayhead,
  onAdoptOnly,
  onUpdateMetadata,
}: GlobalAssetCardProps) {
  // A media load error is not "file missing", and it belongs to the exact
  // previewUrl that failed — a refreshed record gets a fresh chance.
  const [mediaErrorUrl, setMediaErrorUrl] = useState<string | null>(null);
  const mediaError = mediaErrorUrl !== null && mediaErrorUrl === asset.previewUrl;
  const [editingTags, setEditingTags] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [tagError, setTagError] = useState("");
  const [savingTags, setSavingTags] = useState(false);
  const sourceLabel =
    asset.source === "managed"
      ? "全局素材库"
      : asset.source === "legacy"
        ? "历史素材"
        : asset.source;
  const pendingVerify = asset.verificationPending;
  const missing = !pendingVerify && !asset.available;
  const unsupported = !asset.insertable;
  const reason = missing
    ? "文件丢失，无法使用"
    : unsupported
      ? "暂未支持此格式加入本期"
      : !canInsert
        ? "宿主未提供插入能力"
        : undefined;
  const duration = asset.durationSeconds != null ? formatDuration(asset.durationSeconds) : "";
  const showFallback =
    asset.kind === "audio" || asset.kind === "other" || !asset.previewUrl || mediaError;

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
        {asset.previewUrl && !mediaError && asset.kind === "image" && (
          <img
            src={asset.previewUrl}
            alt={asset.label}
            loading="lazy"
            onError={() => setMediaErrorUrl(asset.previewUrl ?? null)}
          />
        )}
        {asset.previewUrl && !mediaError && asset.kind === "video" && (
          <video
            src={asset.previewUrl}
            preload="metadata"
            muted
            playsInline
            aria-label={`${asset.label} 视频缩略`}
            onError={() => setMediaErrorUrl(asset.previewUrl ?? null)}
          />
        )}
        {showFallback && (
          <span className="mh-global-kind" aria-hidden="true">
            {asset.kind === "audio" ? "♪" : asset.kind === "video" ? "▶" : asset.type.toUpperCase()}
          </span>
        )}
        {showSource && <span className="mh-global-badge">全局资产</span>}
        {missing && (
          <span className="mh-global-badge" style={{ left: "auto", right: 4 }}>
            文件丢失
          </span>
        )}
        {pendingVerify && (
          <span className="mh-global-badge" style={{ left: "auto", right: 4 }}>
            等待验证
          </span>
        )}
        {mediaError && !missing && !pendingVerify && (
          <span className="mh-global-badge" style={{ left: "auto", right: 4 }}>
            预览加载失败
          </span>
        )}
        {duration && <span className="mh-global-duration">{duration}</span>}
        {onUpdateMetadata && (
          <button
            type="button"
            className="mh-global-star"
            disabled={metadataPending}
            aria-pressed={asset.favorite}
            aria-busy={metadataPending}
            aria-label={asset.favorite ? `取消收藏 ${asset.label}` : `收藏 ${asset.label}`}
            title={asset.favorite ? "取消收藏（不影响项目副本）" : "收藏"}
            onClick={(e) => {
              e.stopPropagation();
              // Parent surfaces the error notice; avoid an unhandled rejection.
              void Promise.resolve(onUpdateMetadata(asset, { favorite: !asset.favorite })).catch(
                () => undefined,
              );
            }}
          >
            {asset.favorite ? "★" : "☆"}
          </button>
        )}
      </div>
      <span className="text-[10px] leading-tight text-center text-panel-text-3" title={asset.label}>
        {truncateMiddle(asset.label, 22)}
      </span>
      {asset.source && (
        <p className="text-[9px] text-center text-panel-text-5 truncate" title={sourceLabel}>
          来源：{sourceLabel}
        </p>
      )}
      <div className="mh-global-tags" onClick={(e) => e.stopPropagation()}>
        {asset.tags.map((t) => (
          <span key={t} className="mh-global-tag">
            {t}
          </span>
        ))}
        {onUpdateMetadata && !editingTags && (
          <button
            type="button"
            className="mh-global-tag-edit"
            disabled={metadataPending}
            onClick={() => {
              // Comma-separated so tags containing spaces round-trip intact.
              setTagDraft(asset.tags.join(", "));
              setTagError("");
              setEditingTags(true);
            }}
          >
            {asset.tags.length ? "编辑标签" : "+ 标签"}
          </button>
        )}
        {editingTags && (
          <span className="mh-global-tag-form">
            <input
              value={tagDraft}
              autoFocus
              aria-label={`编辑 ${asset.label} 标签`}
              placeholder="逗号分隔，标签可含空格"
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setEditingTags(false);
              }}
            />
            <button
              type="button"
              disabled={metadataPending || savingTags}
              aria-busy={savingTags}
              onClick={() => {
                // Keep the draft open on server validation errors so the
                // user can fix and retry instead of losing the edit.
                setSavingTags(true);
                setTagError("");
                Promise.resolve(onUpdateMetadata?.(asset, { tags: parseTagsInput(tagDraft) }))
                  .then(() => setEditingTags(false))
                  .catch((e: unknown) =>
                    setTagError(e instanceof Error ? e.message : "保存标签失败，请重试"),
                  )
                  .finally(() => setSavingTags(false));
              }}
            >
              保存
            </button>
            <button type="button" onClick={() => setEditingTags(false)}>
              取消
            </button>
            {tagError && (
              <span role="alert" className="text-[9px] text-danger-ink">
                {tagError}
              </span>
            )}
          </span>
        )}
      </div>
      <div className="mh-global-actions" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="mh-global-btn"
          disabled={pending || pendingVerify || missing || unsupported || !canInsert}
          title={reason}
          aria-busy={pending}
          onClick={() => onAddAtPlayhead(asset)}
        >
          {pending ? "处理中…" : "添加到播放头"}
        </button>
        <button
          type="button"
          className="mh-global-btn"
          disabled={pending || pendingVerify || missing || unsupported}
          title={
            pendingVerify
              ? "等待验证，验证通过后可用"
              : missing
                ? "文件丢失，无法使用"
                : unsupported
                  ? "暂未支持此格式加入本期"
                  : undefined
          }
          onClick={() => onAdoptOnly(asset)}
        >
          仅加入本期
        </button>
      </div>
      {(pendingVerify || missing || unsupported) && (
        <p className="text-[9px] text-center text-panel-text-5">
          {pendingVerify ? "等待验证" : missing ? "文件丢失" : "暂未支持"}
        </p>
      )}
    </div>
  );
}
