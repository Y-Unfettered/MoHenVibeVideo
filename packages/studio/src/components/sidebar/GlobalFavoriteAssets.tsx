import { useCallback, useEffect, useRef, useState } from "react";
import { File, FilmSlate, MusicNote, Star } from "@phosphor-icons/react";
import {
  broadcastGlobalAsset,
  fetchGlobalAssets,
  filterGlobalAssets,
  updateGlobalAssetMetadata,
  GLOBAL_ASSET_METADATA_EVENT,
  type GlobalAsset,
} from "./globalAssets";
import { formatDuration } from "./assetHelpers";
import "./globalFavoriteAssets.css";

/**
 * Home 灵感 favorite-assets view. Favorites live on the server keyed by asset
 * id — this reads/writes the same records as the workspace panel, never a
 * localStorage copy. Unfavorite/tag edits don't touch project copies.
 */
function mergedAssets(existing: GlobalAsset[], incoming: Iterable<GlobalAsset>): GlobalAsset[] {
  const byId = new Map(existing.map((a) => [a.id, a]));
  for (const asset of incoming) byId.set(asset.id, asset);
  return Array.from(byId.values());
}

export function GlobalFavoriteAssets({ query }: { query: string }) {
  const [assets, setAssets] = useState<GlobalAsset[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  // Same discipline as useGlobalAssets: a list generation plus the
  // server-confirmed records seen while that GET is in flight. A late,
  // stale list must never overwrite a confirmed favorite/tag change, and
  // a broadcast arriving before the first list resolves (assets === null)
  // is retained, not dropped.
  const loadGeneration = useRef(0);
  const confirmedDuringLoad = useRef(new Map<string, GlobalAsset>());

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    // A new authoritative GET supersedes earlier confirmed records; only
    // changes confirmed while this request is in flight overlay it.
    confirmedDuringLoad.current.clear();
    setError("");
    try {
      const list = await fetchGlobalAssets();
      if (loadGeneration.current !== generation) return;
      setAssets(mergedAssets(list, confirmedDuringLoad.current.values()));
    } catch (e) {
      if (loadGeneration.current !== generation) return;
      setError(e instanceof Error ? e.message : "加载收藏资产失败，请重试");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const onMeta = (e: Event) => {
      const asset = (e as CustomEvent<GlobalAsset>).detail;
      if (!asset?.id) return;
      confirmedDuringLoad.current.set(asset.id, asset);
      setAssets((prev) => (prev ? mergedAssets(prev, [asset]) : prev));
    };
    window.addEventListener(GLOBAL_ASSET_METADATA_EVENT, onMeta);
    return () => window.removeEventListener(GLOBAL_ASSET_METADATA_EVENT, onMeta);
  }, []);

  const unfavorite = useCallback(
    async (asset: GlobalAsset) => {
      if (pending.has(asset.id)) return;
      setPending(new Set(pending).add(asset.id));
      try {
        const updated = await updateGlobalAssetMetadata(asset.id, { favorite: false });
        confirmedDuringLoad.current.set(updated.id, updated);
        setAssets((prev) => (prev ? mergedAssets(prev, [updated]) : prev));
        broadcastGlobalAsset(updated);
      } catch (e) {
        setError(e instanceof Error ? e.message : "取消收藏失败，请重试");
      } finally {
        setPending((prev) => {
          const n = new Set(prev);
          n.delete(asset.id);
          return n;
        });
      }
    },
    [pending],
  );

  const favorites = assets ? filterGlobalAssets(assets, query, { favoritesOnly: true }) : [];
  return (
    <section className="mohen-home-project-section mh-home-fav-assets" aria-label="收藏资产">
      <div className="mohen-home-section-title mh-home-fav-head">
        <div>
          <span>SAVED ASSETS / 收藏资产</span>
          <h2>收藏资产</h2>
          <p>收藏工作台的全局资产，日后快速复用。</p>
        </div>
        <span>{assets ? `${favorites.length} 项` : ""}</span>
      </div>
      {error && (
        <p className="mohen-home-empty mh-home-fav-empty">
          {error} <button onClick={() => void load()}>重试</button>
        </p>
      )}
      {!error && assets === null && (
        <p className="mohen-home-empty mh-home-fav-empty">载入收藏资产…</p>
      )}
      <div className="mohen-project-grid mh-home-fav-grid">
        {!error && assets !== null && favorites.length === 0 && (
          <p className="mohen-home-empty mh-home-fav-empty">
            {query ? "没有匹配的收藏资产" : "在工作台全局资产里点星标，即可收藏到这里。"}
          </p>
        )}
        {favorites.map((a) => (
          <article key={a.id} className="mohen-project-card mh-home-fav-card">
            <div className="mohen-project-thumb mh-home-fav-thumb">
              {!a.verificationPending && a.available && a.previewUrl && a.kind === "image" && (
                <img src={a.previewUrl} alt={a.label} loading="lazy" />
              )}
              {!a.verificationPending && a.available && a.previewUrl && a.kind === "video" && (
                <video
                  src={a.previewUrl}
                  preload="metadata"
                  muted
                  playsInline
                  aria-label={`${a.label} 视频缩略`}
                />
              )}
              {(!a.available || a.kind === "audio" || a.kind === "other" || !a.previewUrl) && (
                a.kind === "audio" ? (
                  <MusicNote size={42} aria-hidden="true" />
                ) : a.kind === "video" ? (
                  <FilmSlate size={42} aria-hidden="true" />
                ) : (
                  <File size={42} aria-hidden="true" />
                )
              )}
              {a.verificationPending ? <em>等待验证</em> : !a.available && <em>文件丢失</em>}
              {a.durationSeconds != null && (
                <em className="dur">{formatDuration(a.durationSeconds)}</em>
              )}
            </div>
            <div className="mohen-project-card-info mh-home-fav-info">
              <b title={a.label}>{a.label}</b>
              <button
                type="button"
                disabled={pending.has(a.id)}
                aria-busy={pending.has(a.id)}
                aria-label={`取消收藏 ${a.label}`}
                title="取消收藏（不影响项目副本）"
                onClick={() => void unfavorite(a)}
              >
                <Star weight="fill" size={19} />
              </button>
            </div>
            {a.tags.length > 0 && (
              <div className="mh-home-fav-tags">
                {a.tags.map((t) => (
                  <span key={t}>{t}</span>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
