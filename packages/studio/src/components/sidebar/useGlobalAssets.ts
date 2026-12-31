import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  adoptGlobalAsset,
  fetchGlobalAssets,
  saveAssetToGlobal,
  updateGlobalAssetMetadata,
  broadcastGlobalAsset,
  GLOBAL_ASSET_METADATA_EVENT,
  uploadGlobalAssets,
  type AdoptResult,
  type GlobalAsset,
  type GlobalAssetMetadataPatch,
} from "./globalAssets";

export type GlobalAssetsStatus = "idle" | "loading" | "ready" | "error";
export type CompleteAdoption = (result: AdoptResult, isCurrent: () => boolean) => Promise<void>;

export interface UseGlobalAssets {
  status: GlobalAssetsStatus;
  assets: GlobalAsset[];
  error: string | null;
  pending: ReadonlySet<string>;
  reload: () => void;
  save: (path: string) => Promise<GlobalAsset | null>;
  upload: (files: FileList | File[]) => Promise<GlobalAsset[] | null>;
  adopt: (assetId: string, complete?: CompleteAdoption) => Promise<AdoptResult | null>;
  updateMetadata: (assetId: string, patch: GlobalAssetMetadataPatch) => Promise<GlobalAsset | null>;
}

interface Session {
  projectId: string;
  listGeneration: number;
  attempted: boolean;
  actionGeneration: number;
  pending: Set<string>;
  mutations: Map<string, GlobalAsset>;
}

function mergedAssets(existing: GlobalAsset[], incoming: Iterable<GlobalAsset>): GlobalAsset[] {
  const byId = new Map(existing.map((a) => [a.id, a]));
  for (const asset of incoming) byId.set(asset.id, asset);
  return Array.from(byId.values());
}

/**
 * The global list is independent of local filter changes. A project lifetime
 * owns list requests and save/upload locks; an additional view generation
 * bounds adoption through its native insertion, including after refresh.
 */
export function useGlobalAssets(
  projectId: string,
  enabled: boolean,
  actionScope: string,
): UseGlobalAssets {
  const [status, setStatus] = useState<GlobalAssetsStatus>("idle");
  const [assets, setAssets] = useState<GlobalAsset[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const sessionRef = useRef<Session | null>(null);

  // An actual committed lifetime, not render identity. StrictMode's simulated
  // teardown invalidates previous promises even if projectId is unchanged.
  useLayoutEffect(() => {
    const session: Session = {
      projectId,
      listGeneration: 0,
      attempted: false,
      actionGeneration: 0,
      pending: new Set(),
      mutations: new Map(),
    };
    sessionRef.current = session;
    setAssets([]);
    setError(null);
    setStatus("idle");
    setPending(new Set());
    return () => {
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [projectId]);

  useLayoutEffect(() => {
    if (sessionRef.current) sessionRef.current.actionGeneration++;
  }, [projectId, actionScope]);

  const reload = useCallback(() => {
    const session = sessionRef.current;
    if (session?.projectId !== projectId) return;
    const generation = ++session.listGeneration;
    // A new authoritative GET supersedes all earlier completed mutations.
    // Overlay only save/upload completions that race this request.
    session.mutations.clear();
    session.attempted = true;
    const current = () => sessionRef.current === session && session.listGeneration === generation;
    setStatus("loading");
    setError(null);
    fetchGlobalAssets()
      .then((list) => {
        if (!current()) return;
        // A concurrent save/upload can complete while the list is fetching.
        setAssets(mergedAssets(list, session.mutations.values()));
        setStatus("ready");
      })
      .catch((e: unknown) => {
        if (!current()) return;
        setError(e instanceof Error ? e.message : "加载全局资产失败，请重试");
        setStatus("error");
      });
  }, [projectId]);

  useEffect(() => {
    if (enabled && !sessionRef.current?.attempted) reload();
  }, [enabled, reload]);

  // Same server id, same state: a favorite/tag change confirmed on the home
  // surface merges here (and vice versa) without localStorage copies.
  useEffect(() => {
    const onMeta = (e: Event) => {
      const asset = (e as CustomEvent<GlobalAsset>).detail;
      const session = sessionRef.current;
      if (!asset?.id || !session) return;
      session.mutations.set(asset.id, asset);
      setAssets((prev) => mergedAssets(prev, [asset]));
    };
    window.addEventListener(GLOBAL_ASSET_METADATA_EVENT, onMeta);
    return () => window.removeEventListener(GLOBAL_ASSET_METADATA_EVENT, onMeta);
  }, []);

  const lock = useCallback(
    async <T>(key: string, run: (session: Session) => Promise<T | null>): Promise<T | null> => {
      const session = sessionRef.current;
      if (session?.projectId !== projectId || session.pending.has(key)) return null;
      session.pending.add(key);
      setPending(new Set(session.pending));
      try {
        return await run(session);
      } catch (e) {
        if (sessionRef.current !== session) return null;
        throw e;
      } finally {
        session.pending.delete(key);
        if (sessionRef.current === session) setPending(new Set(session.pending));
      }
    },
    [projectId],
  );

  const mergeAssets = useCallback((session: Session, incoming: GlobalAsset[]) => {
    if (sessionRef.current !== session) return false;
    for (const asset of incoming) session.mutations.set(asset.id, asset);
    setAssets((prev) => mergedAssets(prev, incoming));
    return true;
  }, []);

  const save = useCallback(
    (path: string) =>
      lock(`save:${path}`, async (session) => {
        const asset = await saveAssetToGlobal(projectId, path);
        return mergeAssets(session, [asset]) ? asset : null;
      }),
    [lock, mergeAssets, projectId],
  );

  const upload = useCallback(
    (files: FileList | File[]) =>
      lock("upload", async (session) => {
        const list = await uploadGlobalAssets(files);
        return mergeAssets(session, list) ? list : null;
      }),
    [lock, mergeAssets],
  );

  const adopt = useCallback(
    (assetId: string, complete?: CompleteAdoption) =>
      lock(`adopt:${assetId}`, async (session) => {
        const generation = session.actionGeneration;
        const isCurrent = () =>
          sessionRef.current === session && session.actionGeneration === generation;
        try {
          const result = await adoptGlobalAsset(projectId, assetId);
          if (!isCurrent()) return null;
          await complete?.(result, isCurrent);
          return isCurrent() ? result : null;
        } catch (e) {
          if (!isCurrent()) return null;
          throw e;
        }
      }),
    [lock, projectId],
  );

  const updateMetadata = useCallback(
    (assetId: string, patch: GlobalAssetMetadataPatch) =>
      lock(`meta:${assetId}`, async (session) => {
        // Only the server-confirmed record is merged/broadcast — no fake success.
        const asset = await updateGlobalAssetMetadata(assetId, patch);
        const applied = mergeAssets(session, [asset]);
        // Metadata is global, not project-bound: even if this project
        // unmounted/switched while the PATCH was in flight, broadcast the
        // confirmed record so other surfaces (e.g. home favorites with a
        // late GET) don't lose it. The stale local UI is not applied.
        broadcastGlobalAsset(asset);
        return applied ? asset : null;
      }),
    [lock, mergeAssets],
  );

  return { status, assets, error, pending, reload, save, upload, adopt, updateMetadata };
}
