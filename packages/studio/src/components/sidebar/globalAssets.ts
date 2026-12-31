import { studioApiFetch } from "../../utils/studioApiFetch";
import { buildProjectApiPath } from "../../utils/projectRouting";

/**
 * Cross-project ("global") assets — client for the V13 contract.
 *
 *   GET  /api/assets/global                          -> { assets }
 *   POST /api/projects/:id/assets/global/save {path} -> { asset }
 *   POST /api/assets/global/upload  FormData files   -> { assets }
 *   POST /api/projects/:id/assets/global/adopt {assetId} -> { path, reused }
 *
 * Errors are non-2xx with `{ error }`. `previewUrl` is used directly as the
 * thumbnail/preview source (audio/video served with Range by the server).
 * Writable/insertable: PNG/SVG/JPEG/WebP/MP4/WebM/MP3/WAV. Backend accepts
 * MP4 H.264/AAC, WebM VP8/VP9+Opus/Vorbis, MP3/PCM16 WAV, static JPG/WebP and
 * explicitly rejects incompatible codecs (error surfaces for retry).
 *   PATCH /api/assets/global/:id/metadata {favorite?,tags?} -> { asset }
 */

export interface GlobalAssetRecord {
  id?: string;
  type?: string;
  description?: string;
  entity?: string;
  sha?: string;
  name?: string;
  source?: string;
  available?: boolean;
  previewUrl?: string;
  managed?: boolean;
  favorite?: boolean;
  tags?: string[];
  mimeType?: string;
  durationSeconds?: number;
  /** Backend codec verification still running — not a missing file. */
  verificationPending?: boolean;
}

export type GlobalMediaKind = "image" | "video" | "audio" | "other";

export interface GlobalAsset {
  id: string;
  type: string;
  label: string;
  name?: string;
  description?: string;
  source?: string;
  available: boolean;
  previewUrl?: string;
  managed?: boolean;
  favorite: boolean;
  tags: string[];
  mimeType?: string;
  durationSeconds?: number;
  verificationPending: boolean;
  kind: GlobalMediaKind;
  /** Supported media format that may be saved/adopted/inserted. */
  insertable: boolean;
}

const INSERTABLE_EXT = /\.(png|svg|jpe?g|webp|mp4|webm|mp3|wav)$/i;
export const GLOBAL_ASSET_ACCEPT =
  ".png,.svg,.jpg,.jpeg,.webp,.mp4,.webm,.mp3,.wav,image/png,image/svg+xml,image/jpeg,image/webp,video/mp4,video/webm,audio/mpeg,audio/wav";

/** Media kind from contract type/mime/extension. Pure. */
export function globalMediaKind(type = "", mimeType = "", name = ""): GlobalMediaKind {
  const t = type.toLowerCase(),
    m = mimeType.toLowerCase(),
    n = name.split(/[?#]/)[0].toLowerCase();
  if (t === "image" || m.startsWith("image/") || /\.(png|svg|jpe?g|webp|gif)$/.test(n))
    return "image";
  if (t === "video" || m.startsWith("video/") || /\.(mp4|webm|mov)$/.test(n)) return "video";
  if (t === "audio" || m.startsWith("audio/") || /\.(mp3|wav|ogg|m4a)$/.test(n)) return "audio";
  return "other";
}

/**
 * Parse the tag editor value. Only commas / newlines separate tags — a tag
 * may itself contain spaces ("motion graphics") and the server allows up
 * to 20 distinct tags, so never split on whitespace or silently truncate;
 * over-limit input is rejected by the server and the draft is kept. Pure.
 */
export function parseTagsInput(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[,，\r\n]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}

/** Whether a local asset path may be saved to the global library. */
export function isGlobalWritablePath(path: string): boolean {
  return INSERTABLE_EXT.test(path.split(/[?#]/)[0]);
}

function recordName(r: GlobalAssetRecord): string {
  return r.name || r.description || r.entity || r.id || r.sha || "asset";
}

/** Normalize one contract record into a display asset. Pure — unit-tested. */
export function normalizeGlobalAsset(r: GlobalAssetRecord): GlobalAsset {
  const name = recordName(r);
  const type = r.type ?? "asset";
  const insertable =
    INSERTABLE_EXT.test(name.split(/[?#]/)[0]) ||
    /^(png|svg|jpe?g|webp|mp4|webm|mp3|wav|image\/(png|svg\+xml|jpeg|webp)|video\/(mp4|webm)|audio\/(mpeg|wav|x-wav))$/i.test(
      r.mimeType ?? type,
    );
  return {
    id: r.id ?? r.sha ?? name,
    type,
    label: name,
    name: r.name,
    description: r.description,
    source: r.source,
    available: r.available !== false,
    previewUrl: r.previewUrl,
    managed: r.managed,
    favorite: r.favorite === true,
    tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === "string") : [],
    mimeType: r.mimeType,
    durationSeconds: typeof r.durationSeconds === "number" ? r.durationSeconds : undefined,
    verificationPending: r.verificationPending === true,
    kind: globalMediaKind(type, r.mimeType, name),
    insertable,
  };
}

export interface GlobalAssetFilter {
  favoritesOnly?: boolean;
  tag?: string | null;
}

/** Filter by query (incl. tags), favorite flag and one tag. Pure. */
export function filterGlobalAssets(
  assets: GlobalAsset[],
  query = "",
  filter: GlobalAssetFilter = {},
): GlobalAsset[] {
  const q = query.trim().toLowerCase();
  return assets.filter((a) => {
    if (filter.favoritesOnly && !a.favorite) return false;
    if (filter.tag && !a.tags.includes(filter.tag)) return false;
    if (!q) return true;
    return [a.id, a.type, a.label, a.name, a.description, a.source, ...a.tags].some(
      (f) => f && f.toLowerCase().includes(q),
    );
  });
}

/** All distinct tags present, sorted. Pure. */
export function globalAssetTags(assets: GlobalAsset[]): string[] {
  return [...new Set(assets.flatMap((a) => a.tags))].sort((x, y) => x.localeCompare(y, "zh"));
}

/** Broadcast a server-confirmed metadata change so home/workspace stay in sync
 *  by the same server id. Never persists favorites locally. */
export const GLOBAL_ASSET_METADATA_EVENT = "mh-global-asset-metadata";
export function broadcastGlobalAsset(asset: GlobalAsset): void {
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(GLOBAL_ASSET_METADATA_EVENT, { detail: asset }));
}

/**
 * Request boundary guard: every action captures the projectId it started in
 * plus a sequence token. Switching project/filter or unmounting invalidates
 * the token, so a stale callback can never insert into the wrong project.
 */
export interface RequestToken {
  projectId: string;
  seq: number;
}

export class RequestGuard {
  private seq = 0;
  private projectId: string;
  private disposed = false;

  constructor(projectId: string) {
    this.projectId = projectId;
  }

  /** Start a request; token captures the current boundary generation. */
  begin(): RequestToken {
    return { projectId: this.projectId, seq: this.seq };
  }

  /** True only while the token is still the live boundary. */
  isCurrent(token: RequestToken): boolean {
    return !this.disposed && token.projectId === this.projectId && token.seq === this.seq;
  }

  /** Project switched / filter changed: invalidate in-flight callbacks. */
  invalidate(projectId?: string): void {
    if (projectId !== undefined) this.projectId = projectId;
    this.seq++;
  }

  dispose(): void {
    this.disposed = true;
    this.seq++;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }
}

export class GlobalAssetError extends Error {}

/** Parse a contract error body into a Chinese, retryable message. Pure. */
export function globalAssetErrorMessage(status: number, body: unknown): string {
  const server =
    body && typeof body === "object" && "error" in body
      ? String((body as { error: unknown }).error)
      : "";
  if (server) return server;
  if (status === 404) return "全局资产服务暂不可用，请稍后重试";
  if (status >= 500) return "服务器处理失败，请稍后重试";
  return `请求失败（${status}），请重试`;
}

type FetchFn = typeof studioApiFetch;

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function request(fetchFn: FetchFn, url: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch {
    throw new GlobalAssetError("网络连接失败，请检查后重试");
  }
  const body = await readJson(res);
  if (!res.ok) throw new GlobalAssetError(globalAssetErrorMessage(res.status, body));
  return body;
}

function assetsFrom(body: unknown): GlobalAsset[] {
  const list =
    body && typeof body === "object" && Array.isArray((body as { assets?: unknown }).assets)
      ? ((body as { assets: GlobalAssetRecord[] }).assets ?? [])
      : [];
  return list.map(normalizeGlobalAsset);
}

export async function fetchGlobalAssets(fetchFn: FetchFn = studioApiFetch): Promise<GlobalAsset[]> {
  return assetsFrom(await request(fetchFn, "/api/assets/global"));
}

export async function saveAssetToGlobal(
  projectId: string,
  path: string,
  fetchFn: FetchFn = studioApiFetch,
): Promise<GlobalAsset> {
  const body = await request(fetchFn, buildProjectApiPath(projectId, "/assets/global/save"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  const asset = (body as { asset?: GlobalAssetRecord })?.asset;
  if (!asset) throw new GlobalAssetError("保存结果异常，请重试");
  return normalizeGlobalAsset(asset);
}

export async function uploadGlobalAssets(
  files: FileList | File[],
  fetchFn: FetchFn = studioApiFetch,
): Promise<GlobalAsset[]> {
  const form = new FormData();
  for (const f of Array.from(files)) form.append("files", f);
  return assetsFrom(
    await request(fetchFn, "/api/assets/global/upload", { method: "POST", body: form }),
  );
}

export interface AdoptResult {
  path: string;
  reused: boolean;
}

export async function adoptGlobalAsset(
  projectId: string,
  assetId: string,
  fetchFn: FetchFn = studioApiFetch,
): Promise<AdoptResult> {
  const body = await request(fetchFn, buildProjectApiPath(projectId, "/assets/global/adopt"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assetId }),
  });
  const path = (body as { path?: unknown })?.path;
  if (typeof path !== "string" || !path) throw new GlobalAssetError("加入本期失败，请重试");
  return { path, reused: Boolean((body as { reused?: unknown }).reused) };
}

export interface GlobalAssetMetadataPatch {
  favorite?: boolean;
  tags?: string[];
}

export async function updateGlobalAssetMetadata(
  assetId: string,
  patch: GlobalAssetMetadataPatch,
  fetchFn: FetchFn = studioApiFetch,
): Promise<GlobalAsset> {
  const body = await request(
    fetchFn,
    `/api/assets/global/${encodeURIComponent(assetId)}/metadata`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  const asset = (body as { asset?: GlobalAssetRecord })?.asset;
  if (!asset) throw new GlobalAssetError("更新结果异常，请重试");
  return normalizeGlobalAsset(asset);
}
