import { buildProjectApiPath } from "../../utils/projectRouting";
// fallow-ignore-file code-duplication
import { memo, useState, useCallback, useRef, useMemo, useEffect } from "react";
import { SearchInput } from "../ui/SearchInput";
import { MEDIA_EXT, FONT_EXT } from "../../utils/mediaTypes";
import { copyTextToClipboard } from "../../utils/clipboard";
import { usePlayerStore } from "../../player/store/playerStore";
import {
  type MediaCategory,
  type CopyFeedback,
  getCategory,
  basename,
  filename,
  CATEGORY_LABELS,
  FILTER_ORDER,
} from "./assetHelpers";
import { AudioRow } from "./AudioRow";
import { GlobalAssetsView } from "./GlobalAssetsView";
import { useGlobalAssets } from "./useGlobalAssets";
import { GLOBAL_ASSET_ACCEPT, isGlobalWritablePath } from "./globalAssets";
import { AssetCard, FontRow } from "./AssetCard";
import { ImportButton, EmptyState } from "./AssetsTabParts";
import { studioApiFetch } from "../../utils/studioApiFetch";

interface AssetsTabProps {
  projectId: string;
  assets: string[];
  onImport?: (files: FileList) => void | Promise<void>;
  onDelete?: (path: string) => void;
  onRename?: (oldPath: string, newPath: string) => void;
  onAddAssetToTimeline?: (path: string) => void;
  /** Refresh the host asset list after a global adopt lands a local file. */
  onRefreshAssets?: () => void | Promise<void>;
  /** Insert an adopted asset at the playhead. Absent = insertion disabled. */
  onAddAdoptedAssetAtTime?: (path: string, time: number) => void | Promise<void>;
}

export type UsageFilter = "all" | "used" | "unused";

/** Filter assets by whether the composition references them. Pure — unit-tested. */
export function filterByUsage(
  assets: string[],
  usedPaths: Set<string>,
  usageFilter: UsageFilter,
): string[] {
  if (usageFilter === "used") return assets.filter((a) => usedPaths.has(a));
  if (usageFilter === "unused") return assets.filter((a) => !usedPaths.has(a));
  return assets;
}

/**
 * Whether a project asset matches the sidebar search. Matches the FULL
 * filename (extension included, so "小帧-角色.svg" and ".wav" work and
 * same-stem WAV/MP3 files stay distinguishable), the short name, and the
 * manifest description. Pure — unit-tested.
 */
export function matchesAssetSearch(asset: string, query: string, description?: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    filename(asset).toLowerCase().includes(q) ||
    basename(asset).toLowerCase().includes(q) ||
    (description?.toLowerCase().includes(q) ?? false)
  );
}

/** Count used vs unused over a media set. Pure — unit-tested. */
export function countUsage(
  assets: string[],
  usedPaths: Set<string>,
): { used: number; unused: number } {
  let used = 0;
  for (const a of assets) if (usedPaths.has(a)) used++;
  return { used, unused: assets.length - used };
}

/**
 * Project-relative asset paths referenced by composition elements — the set the
 * "in use" badge, used-first sort, and usage filter all key on. Element src is
 * populated from the core runtime's `resolveNodeAssetUrl` which calls
 * `new URL(raw, document.baseURI).toString()`, turning authored relative paths
 * into fully-absolute URLs with percent-encoded characters, e.g.
 *   "assets/my file (1).mp4"
 *   → "http://localhost:3012/api/projects/demo/preview/assets/my%20file%20(1).mp4"
 *
 * This function normalizes every src shape to the bare project-relative path so
 * it matches the asset-list entries:
 *   - Absolute URL  → strip origin + /api/projects/<id>/preview/ prefix, decode %XX
 *   - Server-relative /api/…preview/… → same strip + decode
 *   - Relative "./"-prefixed or bare → strip leading ./ or /
 *   - ?query / #hash → dropped
 *
 * Pure — unit-tested.
 */
export function deriveUsedPaths(elements: Array<{ src?: string }>): Set<string> {
  const paths = new Set<string>();
  for (const el of elements) {
    if (!el.src) continue;
    let s = el.src;

    // Strip absolute origin if present (http://host/path → /path)
    try {
      const u = new URL(s);
      s = u.pathname + (u.search ? u.search : "") + (u.hash ? u.hash : "");
    } catch {
      // Not a valid absolute URL — leave as-is (relative path)
    }

    s = s
      .replace(/^\/api\/projects\/[^/]+\/preview\//, "") // strip the dev serve prefix
      .replace(/^\.?\//, "") // strip leading ./ or /
      .split(/[?#]/)[0]; // drop query / hash

    // Decode percent-encoded characters (spaces, parens, etc.) so the path
    // matches the plain-text asset-list entries the server returns.
    try {
      s = decodeURIComponent(s);
    } catch {
      // Malformed encoding — use as-is
    }

    if (s) paths.add(s);
  }
  return paths;
}

export const AssetsTab = memo(function AssetsTab({
  projectId,
  assets,
  onImport,
  onDelete,
  onRename,
  onAddAssetToTimeline,
  onRefreshAssets,
  onAddAdoptedAssetAtTime,
}: AssetsTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback>(null);
  const [importing, setImporting] = useState(false);
  const [activeFilter, setActiveFilter] = useState<MediaCategory | "all">("all");
  const [usageFilter, setUsageFilter] = useState<"all" | "used" | "unused">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"local" | "global">("local");
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const showNotice = useCallback((text: string, ok: boolean) => {
    setNotice({ text, ok });
    setTimeout(() => setNotice(null), ok ? 2500 : 4500);
  }, []);
  const [manifest, setManifest] = useState<
    Map<string, { description?: string; duration?: number; width?: number; height?: number }>
  >(new Map());

  const manifest404Ref = useRef<Set<string>>(new Set());
  const assetsKey = assets.join("|");
  useEffect(() => {
    if (manifest404Ref.current.has(projectId)) return;
    let cancelled = false;
    studioApiFetch(buildProjectApiPath(projectId, `/preview/.media/manifest.jsonl`))
      .then((r) => {
        if (!r.ok) {
          manifest404Ref.current.add(projectId);
          return "";
        }
        return r.text();
      })
      .then((text) => {
        if (cancelled || !text) return;
        const m = new Map<
          string,
          { description?: string; duration?: number; width?: number; height?: number }
        >();
        for (const line of text.split("\n")) {
          if (!line.trim()) continue;
          try {
            const rec = JSON.parse(line);
            if (rec.path) m.set(rec.path, rec);
          } catch {
            /* skip */
          }
        }
        setManifest(m);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId, assetsKey]);

  // Import/drop scope is strict: local view imports into this project,
  // global view uploads to the global library — never cross-routed.
  const globalActionScope = JSON.stringify([
    projectId,
    viewMode,
    searchQuery,
    activeFilter,
    usageFilter,
  ]);
  const globalAssets = useGlobalAssets(
    projectId,
    viewMode === "global" || (viewMode === "local" && searchQuery.trim().length > 0),
    globalActionScope,
  );
  const handleImport = useCallback(
    async (files: FileList) => {
      setImporting(true);
      try {
        if (viewMode === "global") {
          const list = await globalAssets.upload(files);
          if (list) showNotice(`已导入 ${list.length} 个素材到全局资产`, true);
        } else if (onImport) {
          await onImport(files);
        }
      } catch (e) {
        showNotice(e instanceof Error ? e.message : "导入失败，请重试", false);
      } finally {
        setImporting(false);
      }
    },
    [onImport, viewMode, globalAssets, showNotice],
  );

  const handleSaveToGlobal = useCallback(
    async (path: string) => {
      try {
        const asset = await globalAssets.save(path);
        if (asset) showNotice("已存入全局资产", true);
      } catch (e) {
        showNotice(e instanceof Error ? e.message : "存入全局资产失败，请重试", false);
      }
    },
    [globalAssets, showNotice],
  );
  const savePropsFor = useCallback(
    (path: string) =>
      isGlobalWritablePath(path)
        ? { onSaveToGlobal: handleSaveToGlobal }
        : { saveToGlobalDisabledReason: "暂未支持" },
    [handleSaveToGlobal],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      if (e.dataTransfer.files.length) void handleImport(e.dataTransfer.files);
    },
    [handleImport],
  );

  const handleCopyPath = useCallback(async (path: string) => {
    const copied = await copyTextToClipboard(path);
    setCopyFeedback({ path, ok: copied });
    setTimeout(() => setCopyFeedback(null), copied ? 1500 : 3000);
  }, []);
  const elements = usePlayerStore((s) => s.elements);
  const usedPaths = useMemo(() => deriveUsedPaths(elements), [elements]);

  // Unfiltered pool — header controls (search, chips) are gated on THIS, not
  // the search-filtered list, so a no-match query can't unmount its own input.
  const allMediaAssets = useMemo(
    () => assets.filter((a) => MEDIA_EXT.test(a) || FONT_EXT.test(a)),
    [assets],
  );

  const mediaAssets = useMemo(() => {
    const all = filterByUsage(allMediaAssets, usedPaths, usageFilter);
    if (!searchQuery) return all;
    return all.filter((a) => matchesAssetSearch(a, searchQuery, manifest.get(a)?.description));
  }, [allMediaAssets, searchQuery, manifest, usageFilter, usedPaths]);

  const categorized = useMemo(() => {
    const groups: Record<MediaCategory, string[]> = { audio: [], images: [], video: [], fonts: [] };
    for (const a of mediaAssets) {
      const cat = getCategory(a);
      if (cat) groups[cat].push(a);
    }
    // Sort: used assets first within each category
    for (const cat of FILTER_ORDER) {
      groups[cat].sort((a, b) => {
        const aUsed = usedPaths.has(a) ? 0 : 1;
        const bUsed = usedPaths.has(b) ? 0 : 1;
        return aUsed - bUsed;
      });
    }
    return groups;
  }, [mediaAssets, usedPaths]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: mediaAssets.length };
    for (const cat of FILTER_ORDER) c[cat] = categorized[cat].length;
    return c;
  }, [mediaAssets, categorized]);
  const usageCounts = useMemo(
    () =>
      countUsage(
        assets.filter((a) => MEDIA_EXT.test(a) || FONT_EXT.test(a)),
        usedPaths,
      ),
    [assets, usedPaths],
  );
  const visibleCategories =
    activeFilter === "all"
      ? FILTER_ORDER.filter((c) => categorized[c].length > 0)
      : [activeFilter as MediaCategory].filter((c) => categorized[c].length > 0);
  return (
    <div
      className={`mh-assets-panel flex-1 flex flex-col min-h-0 transition-colors ${dragOver ? "bg-studio-accent/5" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      {/* Header — matches design panel Section pattern */}
      <div className="px-4 pt-2.5 pb-1.5 shrink-0">
        {/* Scope toggle */}
        <div className="flex gap-1 mb-2.5 p-0.5 rounded-md bg-panel-input">
          {(["local", "global"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setViewMode(m)}
              className={`flex-1 px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                viewMode === m
                  ? "bg-panel-accent/15 text-accent-ink"
                  : "text-panel-text-3 hover:text-panel-text-1"
              }`}
            >
              {m === "local" ? "本期素材" : "全局资产"}
            </button>
          ))}
        </div>
        {/* Import */}
        {(onImport || viewMode === "global") && (
          <>
            <ImportButton
              importing={importing}
              label={viewMode === "global" ? "导入到全局资产" : "导入素材"}
              onClick={() => fileInputRef.current?.click()}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept={
                viewMode === "global" ? GLOBAL_ASSET_ACCEPT : "video/*,image/*,audio/*,font/*"
              }
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleImport(e.target.files);
                  e.target.value = "";
                }
              }}
            />
          </>
        )}

        {/* Search — gated on the UNFILTERED pool so it never unmounts itself */}
        {
          <SearchInput
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索素材…"
            aria-label="Search assets"
            hint="Ctrl + K"
            className="mb-2"
          />
        }

        {/* Filter chips */}
        {viewMode === "local" && allMediaAssets.length > 0 && (
          <div className="flex gap-1.5 flex-wrap">
            <button
              onClick={() => setActiveFilter("all")}
              aria-pressed={activeFilter === "all"}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors active:scale-[0.98] ${
                activeFilter === "all"
                  ? "bg-panel-accent/15 text-accent-ink"
                  : "bg-panel-input text-panel-text-3 hover:text-panel-text-1"
              }`}
            >
              全部 {counts.all}
            </button>
            {FILTER_ORDER.map((cat) =>
              counts[cat] > 0 ? (
                <button
                  key={cat}
                  onClick={() => setActiveFilter(activeFilter === cat ? "all" : cat)}
                  aria-pressed={activeFilter === cat}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors active:scale-[0.98] ${
                    activeFilter === cat
                      ? "bg-panel-accent/15 text-accent-ink"
                      : "bg-panel-input text-panel-text-3 hover:text-panel-text-1"
                  }`}
                >
                  {CATEGORY_LABELS[cat]} {counts[cat]}
                </button>
              ) : null,
            )}
            {usageCounts.used > 0 && usageCounts.unused > 0 && (
              <>
                <span className="w-px self-stretch bg-panel-input mx-0.5" aria-hidden="true" />
                <button
                  onClick={() => setUsageFilter(usageFilter === "used" ? "all" : "used")}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    usageFilter === "used"
                      ? "bg-panel-accent/15 text-accent-ink"
                      : "bg-panel-input text-panel-text-3 hover:text-panel-text-1"
                  }`}
                >
                  已使用 {usageCounts.used}
                </button>
                <button
                  onClick={() => setUsageFilter(usageFilter === "unused" ? "all" : "unused")}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    usageFilter === "unused"
                      ? "bg-panel-accent/15 text-accent-ink"
                      : "bg-panel-input text-panel-text-3 hover:text-panel-text-1"
                  }`}
                >
                  未使用 {usageCounts.unused}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className={`mx-3 mb-1 px-2.5 py-1.5 rounded-md text-[11px] shrink-0 ${
            notice.ok ? "bg-panel-accent/10 text-accent-ink" : "bg-red-500/10 text-danger-ink"
          }`}
        >
          {notice.text}
        </div>
      )}
      <div className="flex-1 overflow-y-auto mt-1">
        {viewMode === "global" ? (
          <GlobalAssetsView
            actionScope={globalActionScope}
            status={globalAssets.status}
            assets={globalAssets.assets}
            error={globalAssets.error}
            searchQuery={searchQuery}
            pending={globalAssets.pending}
            canInsert={Boolean(onAddAdoptedAssetAtTime)}
            onRetry={globalAssets.reload}
            onAdopt={globalAssets.adopt}
            onRefreshAssets={onRefreshAssets}
            onAddAdoptedAssetAtTime={onAddAdoptedAssetAtTime}
            onNotice={showNotice}
            onUpdateMetadata={globalAssets.updateMetadata}
          />
        ) : (
          <>
            {mediaAssets.length === 0 ? (
              <EmptyState searchQuery={searchQuery} onClearSearch={() => setSearchQuery("")} />
            ) : (
              visibleCategories.map((cat) => (
                <div key={cat} className="mb-1">
                  {activeFilter === "all" && (
                    <div className="flex items-center gap-2 px-4 py-2 border-t border-panel-border">
                      <h3 className="text-[12px] font-semibold text-panel-text-1">
                        {CATEGORY_LABELS[cat]}
                      </h3>
                      <span className="text-[11px] text-panel-text-5">
                        {categorized[cat].length}
                      </span>
                    </div>
                  )}
                  {cat === "audio" &&
                    categorized[cat].map((a) => (
                      <AudioRow
                        key={a}
                        projectId={projectId}
                        asset={a}
                        used={usedPaths.has(a)}
                        meta={manifest.get(a)}
                        onCopy={handleCopyPath}
                        copyFeedback={copyFeedback}
                        onDelete={onDelete}
                        onRename={onRename}
                        onAddAssetToTimeline={onAddAssetToTimeline}
                        {...savePropsFor(a)}
                      />
                    ))}
                  {(cat === "images" || cat === "video") && (
                    <div className="grid grid-cols-2 gap-1 px-2 pb-1">
                      {categorized[cat].map((a) => (
                        <AssetCard
                          key={a}
                          projectId={projectId}
                          asset={a}
                          used={usedPaths.has(a)}
                          duration={manifest.get(a)?.duration}
                          onCopy={handleCopyPath}
                          copyFeedback={copyFeedback}
                          onDelete={onDelete}
                          onRename={onRename}
                          onAddAssetToTimeline={onAddAssetToTimeline}
                          {...savePropsFor(a)}
                        />
                      ))}
                    </div>
                  )}
                  {cat === "fonts" &&
                    categorized[cat].map((a) => (
                      <FontRow
                        key={a}
                        asset={a}
                        used={usedPaths.has(a)}
                        onCopy={handleCopyPath}
                        copyFeedback={copyFeedback}
                        onDelete={onDelete}
                        onRename={onRename}
                        onAddAssetToTimeline={onAddAssetToTimeline}
                        {...savePropsFor(a)}
                      />
                    ))}
                </div>
              ))
            )}
            {/* A successful copy can make the local list match during refresh.
                Keep the same fallback view mounted until its native action settles. */}
            {searchQuery.trim() &&
              (mediaAssets.length === 0 ||
                [...globalAssets.pending].some((key) => key.startsWith("adopt:"))) && (
                <GlobalAssetsView
                  actionScope={globalActionScope}
                  status={globalAssets.status}
                  assets={globalAssets.assets}
                  error={globalAssets.error}
                  searchQuery={searchQuery}
                  pending={globalAssets.pending}
                  heading="全局资产匹配（点击只预览）"
                  showSource
                  canInsert={Boolean(onAddAdoptedAssetAtTime)}
                  onRetry={globalAssets.reload}
                  onAdopt={globalAssets.adopt}
                  onRefreshAssets={onRefreshAssets}
                  onAddAdoptedAssetAtTime={onAddAdoptedAssetAtTime}
                  onNotice={showNotice}
                  onUpdateMetadata={globalAssets.updateMetadata}
                />
              )}
          </>
        )}
      </div>
    </div>
  );
});
