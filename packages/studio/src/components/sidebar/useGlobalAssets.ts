import { useCallback, useEffect, useRef, useState } from "react";
import {
  adoptGlobalAsset,
  fetchGlobalAssets,
  saveAssetToGlobal,
  uploadGlobalAssets,
  RequestGuard,
  type AdoptResult,
  type GlobalAsset,
} from "./globalAssets";

export type GlobalAssetsStatus = "idle" | "loading" | "ready" | "error";

export interface UseGlobalAssets {
  status: GlobalAssetsStatus;
  assets: GlobalAsset[];
  error: string | null;
  /** Asset ids / action keys currently locked against repeat clicks. */
  pending: ReadonlySet<string>;
  reload: () => void;
  /**
   * Invalidate in-flight adopt/save/upload callbacks (filter/view changed).
   * Deliberately does NOT touch list loading: typing in search must not
   * discard an in-flight first fetch and strand the view on "loading".
   */
  invalidate: () => void;
  save: (path: string) => Promise<GlobalAsset | null>;
  upload: (files: FileList | File[]) => Promise<GlobalAsset[] | null>;
  adopt: (assetId: string) => Promise<AdoptResult | null>;
}

/**
 * Global-assets state + actions, bounded by the project that started each
 * request. `enabled` gates the first fetch (global tab open, or a local
 * search with no match). Project switch / unmount invalidates in-flight
 * callbacks so they never insert into the wrong project.
 */
export function useGlobalAssets(projectId: string, enabled: boolean): UseGlobalAssets {
  const [status, setStatus] = useState<GlobalAssetsStatus>("idle");
  const [assets, setAssets] = useState<GlobalAsset[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  // Two independent generations: list loading vs adopt/save/upload scope.
  // Filter/search/view changes invalidate only the adopt scope; a project
  // switch invalidates both.
  const guardsRef = useRef<{ list: RequestGuard; adopt: RequestGuard } | null>(null);
  // StrictMode remount disposes the first guards; replace them on next render.
  if (
    !guardsRef.current ||
    guardsRef.current.list.isDisposed ||
    guardsRef.current.adopt.isDisposed
  ) {
    guardsRef.current = { list: new RequestGuard(projectId), adopt: new RequestGuard(projectId) };
  }
  const listGuard = guardsRef.current.list;
  const adoptGuard = guardsRef.current.adopt;
  const loadedForRef = useRef<string | null>(null);

  // Project switch: drop the old project's list and invalidate callbacks.
  useEffect(() => {
    listGuard.invalidate(projectId);
    adoptGuard.invalidate(projectId);
    loadedForRef.current = null;
    setAssets([]);
    setError(null);
    setStatus("idle");
    setPending(new Set());
  }, [listGuard, adoptGuard, projectId]);

  useEffect(
    () => () => {
      listGuard.dispose();
      adoptGuard.dispose();
    },
    [listGuard, adoptGuard],
  );

  const reload = useCallback(() => {
    // Supersede any earlier list fetch; adopt scope is untouched.
    listGuard.invalidate();
    const token = listGuard.begin();
    setStatus("loading");
    setError(null);
    fetchGlobalAssets()
      .then((list) => {
        if (!listGuard.isCurrent(token)) return;
        loadedForRef.current = projectId;
        setAssets(list);
        setStatus("ready");
      })
      .catch((e: unknown) => {
        if (!listGuard.isCurrent(token)) return;
        setError(e instanceof Error ? e.message : "加载全局资产失败，请重试");
        setStatus("error");
      });
  }, [listGuard, projectId]);

  // Auto-load only from idle. An error stays put until the user explicitly
  // retries — never an automatic request loop.
  useEffect(() => {
    if (enabled && status === "idle" && loadedForRef.current !== projectId) reload();
  }, [enabled, projectId, status, reload]);

  const pendingRef = useRef<Set<string>>(new Set());
  const lock = useCallback(async <T>(key: string, run: () => Promise<T>): Promise<T | null> => {
    if (pendingRef.current.has(key)) return null;
    pendingRef.current.add(key);
    setPending(new Set(pendingRef.current));
    try {
      return await run();
    } finally {
      pendingRef.current.delete(key);
      setPending(new Set(pendingRef.current));
    }
  }, []);

  const mergeAssets = useCallback((incoming: GlobalAsset[]) => {
    setAssets((prev) => {
      const byId = new Map(prev.map((a) => [a.id, a]));
      for (const a of incoming) byId.set(a.id, a);
      return Array.from(byId.values());
    });
    setStatus("ready");
  }, []);

  const save = useCallback(
    (path: string) =>
      lock(`save:${path}`, async () => {
        const token = adoptGuard.begin();
        const asset = await saveAssetToGlobal(projectId, path);
        if (!adoptGuard.isCurrent(token)) return null;
        mergeAssets([asset]);
        return asset;
      }),
    [adoptGuard, lock, mergeAssets, projectId],
  );

  const upload = useCallback(
    (files: FileList | File[]) =>
      lock("upload", async () => {
        const token = adoptGuard.begin();
        const list = await uploadGlobalAssets(files);
        if (!adoptGuard.isCurrent(token)) return null;
        mergeAssets(list);
        return list;
      }),
    [adoptGuard, lock, mergeAssets],
  );

  const adopt = useCallback(
    (assetId: string) =>
      lock(`adopt:${assetId}`, async () => {
        const token = adoptGuard.begin();
        const result = await adoptGlobalAsset(projectId, assetId);
        // Boundary check: caller must only insert when still current.
        return adoptGuard.isCurrent(token) ? result : null;
      }),
    [adoptGuard, lock, projectId],
  );

  const invalidate = useCallback(() => adoptGuard.invalidate(), [adoptGuard]);
  return { status, assets, error, pending, reload, invalidate, save, upload, adopt };
}
