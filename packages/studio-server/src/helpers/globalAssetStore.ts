import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { readdir, lstat } from "node:fs/promises";
import { projectPathSegments } from "@hyperframes/core/safe-path";
import { RENDER_TEMP_DIR } from "@hyperframes/core/project-folders";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createFileAtomically } from "@hyperframes/core/atomic-file";
import {
  isLinkFreeWithinProject,
  isPrivateProjectPath,
  isWritableProjectFile,
  readProjectCacheFileAsync,
  resolveWithinProject,
} from "./safePath.js";
import { savesUnderItsOwnName, uploadedFileName } from "./uploadedFileName.js";
import { MAX_GLOBAL_ASSET_BYTES, validGlobalAsset } from "./globalAssetValidation.js";

export interface PublicGlobalAsset {
  id: string;
  type: string;
  description?: string;
  entity?: string;
  sha?: string;
  name?: string;
  source?: string;
  available?: boolean;
  previewUrl?: string;
  managed?: boolean;
}

export class GlobalAssetError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413 | 415 | 503 = 400,
  ) {
    super(message);
  }
}

export const MANAGED_DIRECTORY = ".mohen-studio/global-assets";
const MANAGED_ID = /^sha256-([a-f0-9]{64})$/;
const SHA = /^[a-f0-9]{64}$/;
const MAX_METADATA_BYTES = 64 * 1024;
const LEGACY_MAX_BYTES = 16 * 1024 * 1024;
const MAX_COPY_INDEX = 10000;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const contentSha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const idFor = (sha: string) => `sha256-${sha}`;
const errorCode = (err: unknown) => (err as NodeJS.ErrnoException)?.code;
const format = (name: string) => (extname(name).toLowerCase() === ".svg" ? "svg" : "png");
const previewUrl = (id: string) => `/api/assets/global/${encodeURIComponent(id)}/preview`;

export function globalAssetHome(): string {
  return process.env.MOHEN_GLOBAL_ASSETS_HOME || process.env.HYPERFRAMES_MEDIA_HOME || homedir();
}

function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export function validGlobalName(name: string): boolean {
  return (
    name === uploadedFileName(name) &&
    !name.startsWith(".") &&
    !/[\\/:*?"<>|]/.test(name) &&
    !hasControl(name) &&
    savesUnderItsOwnName(name, "win32") &&
    Buffer.byteLength(name) <= 200 &&
    /\.(png|svg)$/i.test(name)
  );
}

function checkedName(name: string): string {
  if (!validGlobalName(name))
    throw new GlobalAssetError("Only portable PNG and SVG filenames are supported", 415);
  return name;
}

export function prepareGlobalAsset(name: string, bytes: Buffer) {
  checkedName(name);
  if (bytes.length > MAX_GLOBAL_ASSET_BYTES)
    throw new GlobalAssetError("Asset exceeds 32 MiB", 413);
  if (!validGlobalAsset(name, bytes))
    throw new GlobalAssetError("Invalid or unsafe PNG/SVG asset", 415);
  return { name, bytes, sha: contentSha(bytes) };
}
export type PreparedGlobalAsset = ReturnType<typeof prepareGlobalAsset>;

function pathInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !!rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

function statAt(path: string) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function directory(root: string, child: string, create: boolean): string | null {
  const rootStat = statAt(root);
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink() || !pathInside(root, child))
    return null;
  const parts = relative(root, child).split(sep);
  let at = root;
  for (const part of parts) {
    at = join(at, part);
    let found = statAt(at);
    if (!found && create) {
      try {
        mkdirSync(at, { mode: 0o700 });
      } catch (error) {
        if (errorCode(error) !== "EEXIST") throw error;
      }
      found = statAt(at);
    }
    if (!found || !found.isDirectory() || found.isSymbolicLink()) return null;
  }
  return at;
}

function rootDirectory(path: string): string | null {
  try {
    const canonical = realpathSync(path);
    return statAt(canonical)?.isDirectory() ? canonical : null;
  } catch {
    return null;
  }
}

function ownedRoot(home: string, create = false): string | null {
  const root = rootDirectory(home);
  return root ? directory(root, join(root, MANAGED_DIRECTORY), create) : null;
}

async function safeBytes(root: string, file: string, max: number): Promise<Buffer | null> {
  if (!pathInside(root, file)) return null;
  try {
    return await readProjectCacheFileAsync(root, file, max);
  } catch {
    return null;
  }
}

interface ManagedRecord {
  name: string;
  sha: string;
}

async function readManaged(
  root: string,
  id: string,
): Promise<{ asset: PublicGlobalAsset; bytes: Buffer | null } | null> {
  const match = MANAGED_ID.exec(id);
  if (!match) return null;
  const sha = match[1]!;
  const dir = join(root, sha);
  if (!directory(root, dir, false)) return null;
  const raw = await safeBytes(root, join(dir, "asset.json"), MAX_METADATA_BYTES);
  if (!raw) return null;
  let entry: ManagedRecord;
  try {
    entry = JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
  if (!entry || entry.sha !== sha || typeof entry.name !== "string" || !validGlobalName(entry.name))
    return null;
  const bytes = await safeBytes(
    root,
    join(dir, `content.${format(entry.name)}`),
    MAX_GLOBAL_ASSET_BYTES,
  );
  const valid =
    bytes && contentSha(bytes) === sha && validGlobalAsset(entry.name, bytes) ? bytes : null;
  const asset: PublicGlobalAsset = {
    id,
    type: "image",
    sha,
    name: entry.name,
    source: "managed",
    managed: true,
    available: valid !== null,
    ...(valid ? { previewUrl: previewUrl(id) } : {}),
  };
  return { asset, bytes: valid };
}

export async function saveManaged(
  home: string,
  prepared: PreparedGlobalAsset,
): Promise<PublicGlobalAsset> {
  const root = ownedRoot(home, true);
  if (!root) throw new GlobalAssetError("Global asset storage unavailable or unsafe", 503);
  const id = idFor(prepared.sha);
  const dest = join(root, prepared.sha);
  const existing = statAt(dest);
  if (!existing) {
    // Both metadata and content become visible together. Readers never observe
    // a new reusable entry whose bytes are not yet complete.
    const staging = mkdtempSync(join(root, ".pending-"));
    try {
      writeFileSync(join(staging, `content.${format(prepared.name)}`), prepared.bytes, {
        flag: "wx",
        mode: 0o600,
      });
      writeFileSync(
        join(staging, "asset.json"),
        JSON.stringify({ sha: prepared.sha, name: prepared.name }),
        { flag: "wx", mode: 0o600 },
      );
      // Same filesystem, complete non-empty entry. Concurrent publishers of
      // the same digest cannot replace the winning non-empty directory.
      try {
        renameSync(staging, dest);
      } catch (error) {
        if (!statAt(dest)) throw error;
      }
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  const read = await readManaged(root, id);
  if (!read?.bytes)
    throw new GlobalAssetError("Stored asset is missing, unsafe or inconsistent", 409);
  return read.asset;
}

interface LegacyAsset {
  id?: unknown;
  type?: unknown;
  description?: unknown;
  entity?: unknown;
  sha?: unknown;
  cached_path?: unknown;
  name?: unknown;
  reusable?: unknown;
}

function legacyRows(text: string): LegacyAsset[] {
  const rows: LegacyAsset[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const item: LegacyAsset = JSON.parse(line);
      if (item && item.reusable === true) rows.push(item);
    } catch {
      /* Torn legacy manifest rows should not hide other records. */
    }
  }
  return rows;
}

function safeText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

async function legacyRecords(
  home: string,
  wantedId?: string,
): Promise<Array<{ asset: PublicGlobalAsset; bytes: Buffer | null }>> {
  const canonical = rootDirectory(home);
  if (!canonical) return [];
  const root = directory(canonical, join(canonical, ".media"), false);
  if (!root) return [];
  const manifest = await safeBytes(root, join(root, "manifest.jsonl"), LEGACY_MAX_BYTES);
  if (!manifest) return [];
  const result: Array<{ asset: PublicGlobalAsset; bytes: Buffer | null }> = [];
  const used = new Set<string>();
  for (const row of legacyRows(manifest.toString("utf8"))) {
    const oldId = safeText(row.id);
    const sha = safeText(row.sha);
    const legacyPath = safeText(row.cached_path);
    const type = safeText(row.type) ?? "unknown";
    const description = safeText(row.description);
    const entity = safeText(row.entity);
    const name =
      typeof row.name === "string"
        ? uploadedFileName(row.name)
        : legacyPath
          ? uploadedFileName(legacyPath)
          : null;
    const derived = `legacy-${contentSha(Buffer.from(JSON.stringify([oldId, sha, type, entity, description, name])))}`;
    const id =
      oldId && ID.test(oldId) && !MANAGED_ID.test(oldId) && !used.has(oldId) ? oldId : derived;
    if (used.has(id)) continue;
    used.add(id);
    if (wantedId && id !== wantedId) continue;
    let bytes: Buffer | null = null;
    if (name && validGlobalName(name) && sha && SHA.test(sha) && legacyPath) {
      // Legacy cache paths are never trusted as request parameters, and they
      // must stay in the user's cache with no symlink/hardlink escape.
      const candidate = isAbsolute(legacyPath) ? resolve(legacyPath) : resolve(root, legacyPath);
      if (pathInside(root, candidate) && validGlobalName(basename(candidate))) {
        const nativeEntry = /^mu-v1-[a-f0-9]{16}$/.test(basename(dirname(candidate)));
        const complete =
          !nativeEntry || !!(await safeBytes(root, join(dirname(candidate), ".hf-complete"), 1024));
        if (complete) {
          const raw = await safeBytes(root, candidate, MAX_GLOBAL_ASSET_BYTES);
          if (
            raw &&
            contentSha(raw) === sha &&
            format(name) === format(candidate) &&
            validGlobalAsset(name, raw)
          )
            bytes = raw;
        }
      }
    }
    result.push({
      asset: {
        id,
        type,
        ...(description !== undefined ? { description } : {}),
        ...(entity !== undefined ? { entity } : {}),
        ...(sha && /^[a-zA-Z0-9_-]{1,128}$/.test(sha) ? { sha } : {}),
        ...(name && !/[\\/:*?"<>|]/.test(name) && !hasControl(name) ? { name } : {}),
        source: "legacy",
        managed: false,
        available: bytes !== null,
        ...(bytes ? { previewUrl: previewUrl(id) } : {}),
      },
      bytes: wantedId ? bytes : null,
    });
  }
  return result;
}

export async function listGlobalAssets(home: string): Promise<PublicGlobalAsset[]> {
  const managed: PublicGlobalAsset[] = [];
  const root = ownedRoot(home);
  if (root) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !SHA.test(entry.name)) continue;
      const record = await readManaged(root, idFor(entry.name));
      if (record) managed.push(record.asset);
    }
  }
  return [...managed, ...(await legacyRecords(home)).map((entry) => entry.asset)];
}

export async function getGlobalAsset(home: string, id: string) {
  if (!ID.test(id)) return null;
  if (MANAGED_ID.test(id)) {
    const root = ownedRoot(home);
    return root ? await readManaged(root, id) : null;
  }
  return (await legacyRecords(home, id)).find((record) => record.asset.id === id) ?? null;
}

function projectRoot(projectDir: string): string {
  const root = rootDirectory(projectDir);
  if (!root) throw new GlobalAssetError("Project not found", 404);
  return root;
}

function relativeAssetPath(path: string): boolean {
  return (
    !!path &&
    !isAbsolute(path) &&
    !/[\\:]/.test(path) &&
    !hasControl(path) &&
    path.split("/").every((part) => !!part) &&
    projectPathSegments(path).every(
      (part, index) =>
        !!part &&
        part !== "node_modules" &&
        (!part.startsWith(".") || (index === 0 && part === ".media")) &&
        !RENDER_TEMP_DIR.test(part),
    ) &&
    !isPrivateProjectPath(path)
  );
}

export async function readProjectAsset(
  projectDir: string,
  path: string,
): Promise<PreparedGlobalAsset> {
  const root = projectRoot(projectDir);
  if (!relativeAssetPath(path)) throw new GlobalAssetError("Invalid project asset path");
  const name = checkedName(basename(path));
  const candidate = resolveWithinProject(root, path);
  if (!candidate || !isLinkFreeWithinProject(root, dirname(candidate)))
    throw new GlobalAssetError("Unsafe project asset path");
  const bytes = await safeBytes(root, candidate, MAX_GLOBAL_ASSET_BYTES);
  if (!bytes)
    throw new GlobalAssetError("Project asset missing, unsafe or exceeds size limit", 404);
  return prepareGlobalAsset(name, bytes);
}

function candidateName(name: string, n: number): string {
  const extension = extname(name);
  return n === 1 ? name : `${name.slice(0, -extension.length)} (${n})${extension}`;
}

// Discover the same ordinary media files the native project tree lists,
// without traversing private/hidden tooling folders or following directory links.
async function projectAssetPaths(root: string, prefix = ""): Promise<string[]> {
  const at = prefix ? join(root, ...prefix.split("/")) : root;
  if (prefix && !isLinkFreeWithinProject(root, at)) return [];
  const entries = await readdir(at, { withFileTypes: true }).catch((error) => {
    if (prefix && ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(errorCode(error) ?? ""))
      return [];
    throw error;
  });
  const paths: string[] = [];
  for (const entry of entries) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (!relativeAssetPath(path) || entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) paths.push(...(await projectAssetPaths(root, path)));
    else if (entry.isFile() && validGlobalName(entry.name)) paths.push(path);
  }
  return paths;
}

async function existingProjectAsset(
  root: string,
  prepared: PreparedGlobalAsset,
): Promise<string | null> {
  const files = (await projectAssetPaths(root)).sort(
    (a, b) =>
      Number(!a.startsWith("assets/global/")) - Number(!b.startsWith("assets/global/")) ||
      a.localeCompare(b),
  );
  for (const path of files) {
    if (format(path) !== format(prepared.name)) continue;
    const candidate = resolveWithinProject(root, path);
    if (!candidate || !isLinkFreeWithinProject(root, dirname(candidate))) continue;
    const stat = await lstat(candidate).catch(() => null);
    if (
      !stat?.isFile() ||
      stat.isSymbolicLink() ||
      stat.nlink !== 1 ||
      stat.size !== prepared.bytes.length
    )
      continue;
    const raw = await safeBytes(root, candidate, MAX_GLOBAL_ASSET_BYTES);
    if (raw && contentSha(raw) === prepared.sha) return path;
  }
  return null;
}

export async function adoptGlobalAsset(
  projectDir: string,
  prepared: PreparedGlobalAsset,
): Promise<{ path: string; reused: boolean }> {
  const root = projectRoot(projectDir);
  const existing = await existingProjectAsset(root, prepared);
  if (existing) return { path: existing, reused: true };
  const dir = directory(root, join(root, "assets", "global"), true);
  if (!dir) throw new GlobalAssetError("Project asset directory is unsafe or unavailable", 409);
  const response = (name: string, reused: boolean) => ({ path: `assets/global/${name}`, reused });
  for (let n = 1; n < MAX_COPY_INDEX; n++) {
    const name = candidateName(prepared.name, n);
    const dest = join(dir, name);
    if (!directory(root, dir, false)) throw new GlobalAssetError("Unsafe project destination", 409);
    if (statAt(dest)) {
      const raw = await safeBytes(root, dest, MAX_GLOBAL_ASSET_BYTES);
      if (raw && contentSha(raw) === prepared.sha) return response(name, true);
      continue; // Name already exists, even for a dangling symlink.
    }
    if (!isWritableProjectFile(root, dest, "file"))
      throw new GlobalAssetError("Unsafe project destination", 409);
    try {
      createFileAtomically(dest, prepared.bytes);
      return response(name, false);
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
      // Another concurrent adopter claimed the name while it was free.
      const raw = await safeBytes(root, dest, MAX_GLOBAL_ASSET_BYTES);
      if (raw && contentSha(raw) === prepared.sha) return response(name, true);
    }
  }
  throw new GlobalAssetError("No available asset filename", 409);
}
