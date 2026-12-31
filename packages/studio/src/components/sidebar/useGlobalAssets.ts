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
  /** Invalidate in-flight callbacks (filter/view changed). */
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
  const guardRef = useRef<RequestGuard | null>(null);
  // StrictMode remount disposes the first guard; replace it on next render.
  if (!guardRef.current || guardRef.current.isDisposed) {
    guardRef.current = new RequestGuard(projectId);
  }
  const guard = guardRef.current;
  const loadedForRef = useRef<string | null>(null);

  // Project switch: drop the old project's list and invalidate callbacks.
  useEffect(() => {
    guard.invalidate(projectId);
    loadedForRef.current = null;
    setAssets([]);
    setError(null);
    setStatus("idle");
    setPending(new Set());
  }, [guard, projectId]);

  useEffect(() => () => guard.dispose(), [guard]);

  const reload = useCallback(() => {
    const token = guard.begin();
    setStatus("loading");
    setError(null);
    fetchGlobalAssets()
      .then((list) => {
        if (!guard.isCurrent(token)) return;
        loadedForRef.current = projectId;
        setAssets(list);
        setStatus("ready");
      })
      .catch((e: unknown) => {
        if (!guard.isCurrent(token)) return;
        setError(e instanceof Error ? e.message : "加载全局资产失败，请重试");
        setStatus("error");
      });
  }, [guard, projectId]);

  useEffect(() => {
    if (enabled && loadedForRef.current !== projectId && status !== "loading") reload();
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
        const token = guard.begin();
        const asset = await saveAssetToGlobal(projectId, path);
        if (guard.isCurrent(token)) mergeAssets([asset]);
        return asset;
      }),
    [guard, lock, mergeAssets, projectId],
  );

  const upload = useCallback(
    (files: FileList | File[]) =>
      lock("upload", async () => {
        const token = guard.begin();
        const list = await uploadGlobalAssets(files);
        if (guard.isCurrent(token)) mergeAssets(list);
        return list;
      }),
    [guard, lock, mergeAssets],
  );

  const adopt = useCallback(
    (assetId: string) =>
      lock(`adopt:${assetId}`, async () => {
        const token = guard.begin();
        const result = await adoptGlobalAsset(projectId, assetId);
        // Boundary check: caller must only insert when still current.
        return guard.isCurrent(token) ? result : null;
      }),
    [guard, lock, projectId],
  );

  const invalidate = useCallback(() => guard.invalidate(), [guard]);
  return { status, assets, error, pending, reload, invalidate, save, upload, adopt };
}
