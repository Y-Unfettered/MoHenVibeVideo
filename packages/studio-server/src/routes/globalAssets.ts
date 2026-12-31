import { readFileSync, realpathSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { StudioApiAdapter } from "../types.js";
import { isProjectCacheFile } from "../helpers/safePath.js";
import {
  GlobalAssetError,
  adoptGlobalAsset,
  getGlobalAsset,
  globalAssetHome,
  listGlobalAssets,
  prepareGlobalAsset,
  readProjectAsset,
  saveManaged,
  updateGlobalAssetMetadata,
  validateMetadataPatch,
} from "../helpers/globalAssetStore.js";
import { openRangeEnd } from "../helpers/mediaRange.js";
import { MAX_GLOBAL_ASSET_BYTES } from "../helpers/globalAssetValidation.js";

// Keep the existing manifest inspection helpers for callers/tests. The route
// itself uses the checked, bounded store readers and never returns cached_path.
export interface GlobalAssetRecord {
  id?: string;
  type?: string;
  description?: string;
  sha?: string;
  cached_path?: string;
  entity?: string;
}

export function readGlobalAssets(home = homedir()): GlobalAssetRecord[] {
  let text: string;
  try {
    const canonical = realpathSync(home);
    const manifestPath = join(canonical, ".media", "manifest.jsonl");
    if (
      !isProjectCacheFile(canonical, manifestPath) ||
      lstatSync(manifestPath).size > 16 * 1024 * 1024
    )
      return [];
    text = readFileSync(manifestPath, "utf8");
  } catch {
    return [];
  }
  const out: GlobalAssetRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      if (rec && rec.reusable) out.push(rec);
    } catch {
      /* skip malformed lines */
    }
  }
  return out;
}

export function toPublicAsset(r: GlobalAssetRecord): GlobalAssetRecord {
  return { id: r.id, type: r.type, description: r.description, sha: r.sha, entity: r.entity };
}

async function stringBody(c: Context, key: string): Promise<string> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new GlobalAssetError("Invalid JSON body");
  }
  const value =
    body && typeof body === "object" ? (body as Record<string, unknown>)[key] : undefined;
  if (typeof value !== "string" || !value.trim())
    throw new GlobalAssetError(`Missing or invalid ${key}`);
  return value;
}

const handle = (run: (c: Context) => Promise<Response>) => async (c: Context) => {
  try {
    return await run(c);
  } catch (error) {
    if (error instanceof GlobalAssetError) return c.json({ error: error.message }, error.status);
    // Filesystem errors carry absolute paths; never expose them over this API.
    return c.json({ error: "Global asset storage is unavailable" }, 503);
  }
};

const MAX_BATCH_BYTES = 4 * MAX_GLOBAL_ASSET_BYTES;
const MAX_BATCH_FILES = 24;
const jsonLimit = bodyLimit({
  maxSize: 64 * 1024,
  onError: (c) => c.json({ error: "Payload too large" }, 413),
});

/** Single HTTP byte range, bounded by the already verified asset length. */
function mediaRange(header: string, length: number, mime: string): [number, number] | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || length <= 0) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    return Number.isSafeInteger(suffix) && suffix > 0
      ? [Math.max(0, length - suffix), length - 1]
      : null;
  }
  const start = Number(match[1]);
  if (!Number.isSafeInteger(start) || start >= length) return null;
  if (!match[2]) return [start, openRangeEnd(start, length - 1, mime)];
  const end = Number(match[2]);
  if (!Number.isSafeInteger(end) || end < start) return null;
  return [start, Math.min(end, length - 1)];
}

export function registerGlobalAssetRoutes(
  api: Hono,
  adapter: Pick<StudioApiAdapter, "resolveProject">,
  options: { home?: string } = {},
): void {
  const home = () => options.home ?? globalAssetHome();
  api.get(
    "/assets/global",
    handle(async (c) => c.json({ assets: await listGlobalAssets(home()) })),
  );

  api.get(
    "/assets/global/:assetId/preview",
    handle(async (c) => {
      const record = await getGlobalAsset(home(), c.req.param("assetId") ?? "");
      if (!record?.bytes) return c.json({ error: "Asset preview unavailable" }, 404);
      // MIME comes only from the verified descriptor, never client headers
      // or a guessed extension in a request. Every preview is sandboxed.
      const contentType = record.asset.mimeType;
      if (!contentType) return c.json({ error: "Asset preview unavailable" }, 404);
      const headers: Record<string, string> = {
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "private, no-store",
      };
      const bytes = record.bytes;
      if (/^(audio|video)\//.test(contentType)) {
        headers["Accept-Ranges"] = "bytes";
        const range = c.req.header("range");
        if (range !== undefined) {
          const offsets = mediaRange(range, bytes.length, contentType);
          if (!offsets) {
            return c.json({ error: "Range not satisfiable" }, 416, {
              ...headers,
              "Content-Type": "application/json",
              "Content-Range": `bytes */${bytes.length}`,
            });
          }
          const [start, end] = offsets;
          headers["Content-Range"] = `bytes ${start}-${end}/${bytes.length}`;
          headers["Content-Length"] = String(end - start + 1);
          return new Response(Uint8Array.from(bytes.subarray(start, end + 1)), {
            status: 206,
            headers,
          });
        }
      }
      headers["Content-Length"] = String(bytes.length);
      return new Response(Uint8Array.from(bytes), { headers });
    }),
  );

  api.patch(
    "/assets/global/:assetId/metadata",
    jsonLimit,
    handle(async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        throw new GlobalAssetError("Invalid JSON body");
      }
      return c.json({
        asset: await updateGlobalAssetMetadata(
          home(),
          c.req.param("assetId") ?? "",
          validateMetadataPatch(body),
        ),
      });
    }),
  );

  api.post(
    "/assets/global/upload",
    bodyLimit({
      maxSize: MAX_BATCH_BYTES + 1024 * 1024,
      onError: (c) => c.json({ error: "Upload batch too large" }, 413),
    }),
    handle(async (c) => {
      let form: FormData;
      try {
        form = await c.req.formData();
      } catch {
        throw new GlobalAssetError("Invalid multipart upload");
      }
      // Node v25 ambient FormData can narrow entries to string only depending
      // on worker globals, the same runtime File|string contract as files.ts.
      type Upload = { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };
      const files = [...(form.getAll("files") as unknown as Array<Upload | string>)];
      if (
        !files.length ||
        files.length > MAX_BATCH_FILES ||
        files.some((file) => typeof file === "string")
      )
        throw new GlobalAssetError("Upload one or more files (maximum 24)");
      const uploads = files as Upload[];
      if (
        uploads.some((file) => file.size > MAX_GLOBAL_ASSET_BYTES) ||
        uploads.reduce((sum, file) => sum + file.size, 0) > MAX_BATCH_BYTES
      )
        throw new GlobalAssetError("Upload exceeds asset or batch size limit", 413);
      // Validate the entire batch before promoting any user-selected bytes.
      const prepared = [];
      for (const file of uploads)
        prepared.push(await prepareGlobalAsset(file.name, Buffer.from(await file.arrayBuffer())));
      const assets = new Map();
      for (const file of prepared) {
        const asset = await saveManaged(home(), file);
        assets.set(asset.id, asset);
      }
      return c.json({ assets: [...assets.values()] });
    }),
  );

  api.post(
    "/projects/:id/assets/global/save",
    jsonLimit,
    handle(async (c) => {
      const project = await adapter.resolveProject(c.req.param("id") ?? "");
      if (!project) return c.json({ error: "Project not found" }, 404);
      const path = await stringBody(c, "path");
      const prepared = await readProjectAsset(project.dir, path);
      return c.json({ asset: await saveManaged(home(), prepared) });
    }),
  );

  api.post(
    "/projects/:id/assets/global/adopt",
    jsonLimit,
    handle(async (c) => {
      const project = await adapter.resolveProject(c.req.param("id") ?? "");
      if (!project) return c.json({ error: "Project not found" }, 404);
      const id = await stringBody(c, "assetId");
      const record = await getGlobalAsset(home(), id);
      if (!record?.bytes || !record.asset.name)
        return c.json({ error: "Asset unavailable or unsupported" }, 404);
      const prepared = await prepareGlobalAsset(record.asset.name, record.bytes);
      return c.json(await adoptGlobalAsset(project.dir, prepared));
    }),
  );
}
