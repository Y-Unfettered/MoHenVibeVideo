import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  filterGlobalAssets,
  globalAssetTags,
  type GlobalAssetMetadataPatch,
  type AdoptResult,
  type GlobalAsset,
  type GlobalAssetRecord,
} from "./globalAssets";
import { usePlayerStore } from "../../player/store/playerStore";
import type { CompleteAdoption, GlobalAssetsStatus } from "./useGlobalAssets";
import { GlobalAssetCard } from "./GlobalAssetCard";
import "./globalAssets.css";

// Cross-project asset view — the global library, fetched from
// /api/assets/global by useGlobalAssets in AssetsTab. This component is
// presentational: loading / error / empty / no-match are distinct states,
// clicking a card only previews, and adopt is called exactly once per action.

export type { GlobalAssetRecord };

export interface GlobalAssetRow {
  id: string;
  type: string;
  label: string;
}

/**
 * Normalize global records into display rows, filtered by an optional query
 * (id / type / description / entity). Pure — unit-tested.
 */
export function globalAssetRows(records: GlobalAssetRecord[], query = ""): GlobalAssetRow[] {
  const q = query.trim().toLowerCase();
  return records
    .filter((r) =>
      !q
        ? true
        : [r.id, r.type, r.description, r.entity].some(
            (f) => f && String(f).toLowerCase().includes(q),
          ),
    )
    .map((r) => ({
      id: r.id ?? r.sha ?? "asset",
      type: r.type ?? "asset",
      label: r.description || r.entity || r.id || r.sha || "asset",
    }));
}

export interface GlobalAssetsViewProps {
  actionScope: string;
  status: GlobalAssetsStatus;
  assets: GlobalAsset[];
  error: string | null;
  searchQuery: string;
  pending: ReadonlySet<string>;
  /** Heading shown above the grid (e.g. local-search fallback). */
  heading?: string;
  showSource?: boolean;
  canInsert: boolean;
  onRetry: () => void;
  onAdopt: (assetId: string, complete?: CompleteAdoption) => Promise<AdoptResult | null>;
  onRefreshAssets?: () => void | Promise<void>;
  onAddAdoptedAssetAtTime?: (path: string, time: number) => void | Promise<void>;
  onNotice?: (message: string, ok: boolean) => void;
  onUpdateMetadata?: (assetId: string, patch: GlobalAssetMetadataPatch) => Promise<unknown>;
}

export function GlobalAssetsView({
  actionScope,
  status,
  assets,
  error,
  searchQuery,
  pending,
  heading,
  showSource,
  canInsert,
  onRetry,
  onAdopt,
  onRefreshAssets,
  onAddAdoptedAssetAtTime,
  onNotice,
  onUpdateMetadata,
}: GlobalAssetsViewProps) {
  // Store only the selected id and read the record from the latest assets,
  // so a verificationPending asset refreshed into an available one previews
  // immediately; a deleted record simply resolves to no preview.
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [previewErrorUrl, setPreviewErrorUrl] = useState<string | null>(null);
  const preview = assets.find((a) => a.id === selectedAssetId) ?? null;
  const previewMediaError =
    preview !== null && previewErrorUrl !== null && previewErrorUrl === preview.previewUrl;
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const allTags = useMemo(() => globalAssetTags(assets), [assets]);
  const rows = useMemo(
    () => filterGlobalAssets(assets, searchQuery, { favoritesOnly, tag: activeTag }),
    [assets, searchQuery, favoritesOnly, activeTag],
  );
  const handleMetadata = useCallback(
    async (asset: GlobalAsset, patch: GlobalAssetMetadataPatch) => {
      try {
        await onUpdateMetadata?.(asset.id, patch);
      } catch (e) {
        onNotice?.(e instanceof Error ? e.message : "更新失败，请重试", false);
        // Rethrow so the tag editor keeps its draft for correction/retry.
        throw e;
      }
    },
    [onUpdateMetadata, onNotice],
  );

  // Project/view switch: never carry a preview selection across scopes.
  useLayoutEffect(() => {
    setSelectedAssetId(null);
    setPreviewErrorUrl(null);
  }, [actionScope]);

  const viewLifetime = useRef<object | null>(null);
  useLayoutEffect(() => {
    const lifetime = {};
    viewLifetime.current = lifetime;
    return () => {
      if (viewLifetime.current === lifetime) viewLifetime.current = null;
    };
  }, [actionScope, searchQuery, favoritesOnly, activeTag]);

  const runAdopt = useCallback(
    async (asset: GlobalAsset, insert: boolean) => {
      const lifetime = viewLifetime.current;
      const isLive = () => lifetime !== null && viewLifetime.current === lifetime;
      // Preserve the click-time playhead and the original host callbacks.
      const time = usePlayerStore.getState().currentTime;
      const refresh = onRefreshAssets;
      const add = onAddAdoptedAssetAtTime;
      if (!isLive() || (insert && !add)) return;
      let copied = false;
      try {
        await onAdopt(asset.id, async (result, isCurrent) => {
          copied = true;
          const live = () => isLive() && isCurrent();
          if (!live()) return;
          await refresh?.();
          // View, filters, project or lifecycle may have changed during refresh.
          if (!live()) return;
          if (insert && add) {
            await add(result.path, time);
            if (live()) {
              onNotice?.(result.reused ? "已复用本期素材并添加到播放头" : "已添加到播放头", true);
            }
          } else if (live()) {
            onNotice?.(result.reused ? "本期已有该素材" : "已加入本期素材", true);
          }
        });
      } catch (e) {
        if (isLive()) {
          const message = e instanceof Error ? e.message : "操作失败，请重试";
          onNotice?.(
            copied
              ? `素材已加入本期，但${insert ? "未能添加到播放头" : "素材列表刷新失败"}：${message}`
              : message,
            false,
          );
        }
      }
    },
    [onAdopt, onRefreshAssets, onAddAdoptedAssetAtTime, onNotice],
  );

  if (status === "loading" || status === "idle") {
    return (
      <p className="px-4 py-3 text-[11px] text-panel-text-5" role="status">
        正在加载全局资产…
      </p>
    );
  }
  if (status === "error") {
    return (
      <div className="px-4 py-3 flex flex-col items-start gap-2">
        <p className="text-[11px] text-danger-ink">{error ?? "加载全局资产失败"}</p>
        <button
          type="button"
          onClick={onRetry}
          className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-panel-input text-panel-text-3 hover:text-panel-text-1 active:scale-[0.98] transition-colors"
        >
          重试
        </button>
      </div>
    );
  }
  if (assets.length === 0) {
    return (
      <p className="px-4 py-3 text-[11px] text-panel-text-5">
        全局资产库还是空的。在本期素材上右键「存入全局资产」，或切换到全局资产后导入，即可跨项目复用。
      </p>
    );
  }
  // With assets present the filter controls stay reachable even when the
  // current filter/search matches nothing — otherwise clicking ★ with no
  // favorites (or unfavoriting the last one) strands the user with no way
  // back to 全部. The empty message lives in the grid area below.
  return (
    <div className="mh-global-assets">
      <div className="px-4 py-2 border-t border-panel-border text-[11px] text-panel-text-5">
        {heading ?? `${rows.length} 个素材可在所有项目间复用`}
      </div>
      <div className="mh-global-filters" role="group" aria-label="全局资产过滤">
        <button
          type="button"
          aria-pressed={!favoritesOnly && !activeTag}
          className={!favoritesOnly && !activeTag ? "is-active" : ""}
          onClick={() => {
            setFavoritesOnly(false);
            setActiveTag(null);
          }}
        >
          全部
        </button>
        <button
          type="button"
          aria-pressed={favoritesOnly}
          className={favoritesOnly ? "is-active" : ""}
          onClick={() => setFavoritesOnly((v) => !v)}
        >
          ★ 收藏
        </button>
        {allTags.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={activeTag === t}
            className={activeTag === t ? "is-active" : ""}
            onClick={() => setActiveTag(activeTag === t ? null : t)}
          >
            {t}
          </button>
        ))}
      </div>
      {preview && (
        <div className="mh-global-preview">
          {preview.verificationPending ? (
            <div className="px-3 py-6 text-center">
              <p className="text-[11px] text-panel-text-5">等待验证，验证通过后可预览使用</p>
              <button
                type="button"
                onClick={onRetry}
                className="mt-2 px-2.5 py-1 text-[11px] font-medium rounded-md bg-panel-input text-panel-text-3 hover:text-panel-text-1"
              >
                刷新
              </button>
            </div>
          ) : !preview.available ? (
            <p className="px-3 py-6 text-center text-[11px] text-panel-text-5">
              文件丢失，无法预览
            </p>
          ) : previewMediaError ? (
            // A failed preview load is not a missing file.
            <div className="px-3 py-6 text-center">
              <p className="text-[11px] text-panel-text-5">预览加载失败，请重试</p>
              <button
                type="button"
                onClick={() => {
                  setPreviewErrorUrl(null);
                  onRetry();
                }}
                className="mt-2 px-2.5 py-1 text-[11px] font-medium rounded-md bg-panel-input text-panel-text-3 hover:text-panel-text-1"
              >
                刷新
              </button>
            </div>
          ) : preview.previewUrl && preview.kind === "video" ? (
            <video
              src={preview.previewUrl}
              controls
              preload="metadata"
              playsInline
              aria-label={`${preview.label} 视频预览`}
              onError={() => setPreviewErrorUrl(preview.previewUrl ?? null)}
            />
          ) : preview.previewUrl && preview.kind === "audio" ? (
            <div className="mh-global-audio-preview">
              <span aria-hidden="true">♪</span>
              <audio
                src={preview.previewUrl}
                controls
                preload="metadata"
                aria-label={`${preview.label} 音频试听`}
                onError={() => setPreviewErrorUrl(preview.previewUrl ?? null)}
              />
            </div>
          ) : preview.previewUrl && preview.kind === "image" ? (
            <img
              src={preview.previewUrl}
              alt={preview.label}
              onError={() => setPreviewErrorUrl(preview.previewUrl ?? null)}
            />
          ) : (
            <p className="px-3 py-6 text-center text-[11px] text-panel-text-5">
              暂未支持预览此格式
            </p>
          )}
          <div className="flex items-center justify-between px-2.5 py-1.5">
            <span className="text-[11px] text-panel-text-2 truncate">{preview.label}</span>
            <button
              type="button"
              onClick={() => setSelectedAssetId(null)}
              className="text-[10px] text-panel-text-5 hover:text-panel-text-1 shrink-0 ml-2"
            >
              关闭预览
            </button>
          </div>
        </div>
      )}
      {rows.length === 0 ? (
        <div className="px-4 py-3 flex flex-col items-start gap-2">
          <p className="text-[11px] text-panel-text-5">
            {favoritesOnly ? (
              "还没有收藏的全局资产"
            ) : activeTag ? (
              `没有标签为「${activeTag}」的素材`
            ) : (
              <>全局资产中没有与 &ldquo;{searchQuery}&rdquo; 匹配的素材</>
            )}
          </p>
          {(favoritesOnly || activeTag) && (
            <button
              type="button"
              onClick={() => {
                setFavoritesOnly(false);
                setActiveTag(null);
              }}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-panel-input text-panel-text-3 hover:text-panel-text-1 active:scale-[0.98] transition-colors"
            >
              清空筛选
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-1 px-2 pb-2">
          {rows.map((asset) => (
            <GlobalAssetCard
              key={asset.id}
              asset={asset}
              showSource={showSource}
              pending={pending.has(`adopt:${asset.id}`)}
              metadataPending={pending.has(`meta:${asset.id}`)}
              canInsert={canInsert}
              onUpdateMetadata={
                onUpdateMetadata ? (a, patch) => handleMetadata(a, patch) : undefined
              }
              onPreview={(a) => {
                setPreviewErrorUrl(null);
                setSelectedAssetId(a.id);
              }}
              onAddAtPlayhead={(a) => void runAdopt(a, true)}
              onAdoptOnly={(a) => void runAdopt(a, false)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
