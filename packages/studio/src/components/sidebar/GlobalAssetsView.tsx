import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePlayerStore } from "../../player/store/playerStore";
import {
  filterGlobalAssets,
  type AdoptResult,
  type GlobalAsset,
  type GlobalAssetRecord,
} from "./globalAssets";
import type { GlobalAssetsStatus } from "./useGlobalAssets";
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
  onAdopt: (assetId: string) => Promise<AdoptResult | null>;
  onRefreshAssets?: () => void | Promise<void>;
  /** Insert at the playhead time captured when the action started. */
  onAddAdoptedAssetAtTime?: (path: string, time: number) => void | Promise<void>;
  /**
   * Boundary key (project / view / filters). Changing it — or the search
   * query, or unmounting — while an adopt is in flight suppresses the
   * late insert and any success notice.
   */
  scopeKey?: string;
  onNotice?: (message: string, ok: boolean) => void;
}

export function GlobalAssetsView({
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
  scopeKey,
}: GlobalAssetsViewProps) {
  const [preview, setPreview] = useState<GlobalAsset | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const scopeRef = useRef("");
  scopeRef.current = `${scopeKey ?? ""}|${searchQuery}`;
  const rows = useMemo(() => filterGlobalAssets(assets, searchQuery), [assets, searchQuery]);

  const runAdopt = useCallback(
    async (asset: GlobalAsset, insert: boolean) => {
      // Snapshot everything the late callbacks depend on BEFORE any await:
      // playhead time, host callbacks, and the scope boundary. A playhead
      // move during adopt must not retarget the insert, and a scope change
      // (project / view / filter / search) or unmount must suppress it.
      const capturedTime = usePlayerStore.getState().currentTime;
      const capturedScope = scopeRef.current;
      const adopt = onAdopt;
      const refresh = onRefreshAssets;
      const insertAtTime = onAddAdoptedAssetAtTime;
      const notice = onNotice;
      const stale = () => !mountedRef.current || scopeRef.current !== capturedScope;
      let adopted = false;
      try {
        const result = await adopt(asset.id);
        if (!result || stale()) return; // locked repeat click or stale boundary
        adopted = true;
        await refresh?.();
        if (stale()) return;
        if (insert) {
          if (!insertAtTime) throw new Error("宿主未提供插入能力");
          await insertAtTime(result.path, capturedTime);
          if (stale()) return;
          notice?.(result.reused ? "已复用本期素材并添加到播放头" : "已添加到播放头", true);
        } else {
          notice?.(result.reused ? "本期已有该素材" : "已加入本期素材", true);
        }
      } catch (e) {
        if (stale()) return;
        const message = e instanceof Error ? e.message : "操作失败，请重试";
        // Adopt already landed a local copy: never report fake success, and
        // say plainly that only the timeline insert did not happen.
        if (adopted && insert) notice?.(`素材已加入本期，但未插入时间线：${message}`, false);
        else if (adopted) notice?.(`素材已加入本期，但刷新失败：${message}`, false);
        else notice?.(message, false);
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
  if (rows.length === 0) {
    return (
      <p className="px-4 py-3 text-[11px] text-panel-text-5">
        全局资产中没有与 &ldquo;{searchQuery}&rdquo; 匹配的素材
      </p>
    );
  }
  return (
    <div className="mh-global-assets">
      <div className="px-4 py-2 border-t border-panel-border text-[11px] text-panel-text-5">
        {heading ?? `${rows.length} 个素材可在所有项目间复用`}
      </div>
      {preview && (
        <div className="mh-global-preview">
          {preview.previewUrl ? (
            <img src={preview.previewUrl} alt={preview.label} />
          ) : (
            <p className="px-3 py-6 text-center text-[11px] text-panel-text-5">无预览图</p>
          )}
          <div className="flex items-center justify-between px-2.5 py-1.5">
            <span className="text-[11px] text-panel-text-2 truncate">{preview.label}</span>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="text-[10px] text-panel-text-5 hover:text-panel-text-1 shrink-0 ml-2"
            >
              关闭预览
            </button>
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-1 px-2 pb-2">
        {rows.map((asset) => (
          <GlobalAssetCard
            key={asset.id}
            asset={asset}
            showSource={showSource}
            pending={pending.has(`adopt:${asset.id}`)}
            canInsert={canInsert}
            onPreview={setPreview}
            onAddAtPlayhead={(a) => void runAdopt(a, true)}
            onAdoptOnly={(a) => void runAdopt(a, false)}
          />
        ))}
      </div>
    </div>
  );
}
