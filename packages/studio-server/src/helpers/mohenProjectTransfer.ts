import { createHash, randomBytes } from "node:crypto";
import {
  type Stats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { createFileAtomically } from "@hyperframes/core/atomic-file";
import { parsePortableAgentHistory } from "./mohenPortableAgentHistory.js";
import {
  isStudioPrivatePath,
  projectPathSegments,
  realpath,
  toolTrustedFileKind,
} from "@hyperframes/core/safe-path";

export const PROJECT_PACKAGE_LIMIT = 128 * 1024 * 1024;
const MANIFEST_LIMIT = 1024 * 1024;
const FILE_LIMIT = 4096;
const magic = Buffer.from("MOHENPK1");
export const PROJECT_PACKAGE_MIME = "application/octet-stream";
type Status = 400 | 404 | 409 | 413 | 503;
export class ProjectTransferError extends Error {
  constructor(
    readonly status: Status,
    message: string,
  ) {
    super(message);
    this.name = "ProjectTransferError";
  }
}
const invalid = () => new ProjectTransferError(400, "工程包无效、损坏或含有不允许的文件。");
const changed = () =>
  new ProjectTransferError(409, "工程正在修改或包含不安全的链接，请停止修改后重试。");
const oversized = () => new ProjectTransferError(413, "工程包超过 128 MiB 或 4096 个文件的限制。");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const extensions = new Set(
  "html htm css js mjs cjs jsx ts tsx json jsonl txt md markdown csv tsv xml srt vtt ass svg png jpg jpeg gif webp avif ico bmp tif tiff heic heif mp4 mov webm mkv avi m4v mxf mp3 wav m4a aac ogg oga opus flac woff woff2 ttf otf pdf docx xlsx pptx lottie gltf glb bin".split(
    " ",
  ),
);
const blocked = new Set([
  "node_modules",
  "cache",
  "caches",
  "renders",
  "render-output",
  "render-outputs",
  "dist",
  "build",
  "tmp",
  "temp",
  "credentials",
  "sessions",
  "profiles",
  "history",
  "backups",
  "undo",
  "logs",
  "runs",
  "run-records",
  "agent-runs",
  "run-logs",
]);
function safePath(path: string): string[] {
  if (!path || Buffer.byteLength(path) > 1024 || path.includes("\\") || path.includes(":"))
    throw invalid();
  const segments = path.split("/");
  if (segments.length > 24) throw invalid();
  for (const part of segments) {
    const norm = part.normalize("NFKC");
    if (
      !part ||
      part === "." ||
      part === ".." ||
      norm === "." ||
      norm === ".." ||
      /[<>:"/\\|?*\u0000-\u001f\u007f\p{Default_Ignorable_Code_Point}]/u.test(norm) ||
      /[. ]$/.test(norm) ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(norm) ||
      /~\d/.test(norm) ||
      Buffer.byteLength(part) > 255
    )
      throw invalid();
  }
  return segments;
}
function allowed(path: string, directory: boolean): boolean {
  const segments = projectPathSegments(path);
  const folded = segments.join("/");
  const dirs = directory ? segments : segments.slice(0, -1);
  if (
    segments.some((s) => s.startsWith(".mohen")) ||
    dirs.some((s) => blocked.has(s) || ["auth", "secrets", "tokens", "permissions"].includes(s))
  )
    return false;
  // Sensitive state filenames are blocked, not ordinary visual filenames
  // such as assets/token-counter.png or assets/auth-diagram.svg.
  if (
    !directory &&
    /^(?:auth|oauth|credentials?|secrets?|tokens?|(?:access|refresh|id)[-_.]?token|sessions?|api[-_.]?key|provider[-_.]?config|permissions?)(?:[-_.]?(?:config|settings|state|profile|cache|data))?\.(?:jsonl?|ya?ml|toml|ini|txt|dat)$/i.test(
      segments.at(-1) ?? "",
    )
  )
    return false;
  if (segments[0] === ".hyperframes") {
    if (directory && folded === ".hyperframes") return true;
    if (
      !directory &&
      [".hyperframes/studio-motion.json", ".hyperframes/studio-manual-edits.json"].includes(folded)
    )
      return path === folded;
    if (
      !(
        folded === ".hyperframes/prepared-assets" ||
        folded.startsWith(".hyperframes/prepared-assets/")
      )
    )
      return false;
    // Unconverted downloads and internal request/history files are not portable.
    if (segments.includes("downloads")) return false;
  }
  if (
    segments.some(
      (s, i) => s.startsWith(".") && !(i === 0 && [".media", ".hyperframes"].includes(s)),
    )
  )
    return false;
  if (isStudioPrivatePath(path)) return false;
  if (directory) return true;
  if (
    ["mohen-workspace.json", "mohen-production.json", "mohen-segments.json"].includes(folded) &&
    path !== folded
  )
    return false;
  if (toolTrustedFileKind(path)) return false;
  if (
    /^(?:codex|workbuddy|sensenova|provider|agent|settings|login|oauth|account)[-_.]?(?:config|state|settings|profile|session|auth)?\.json$/i.test(
      segments.at(-1) ?? "",
    )
  )
    return false;
  return extensions.has(extname(folded).slice(1));
}
type FileEntry = { path: string; size: number; sha256: string };
type Manifest = {
  version: 1;
  sourceId: string;
  entry: string;
  files: FileEntry[];
  excludedCount?: number;
  agentHistory?: { size: number; sha256: string };
};
type Candidate = { path: string; pathOnDisk: string; stamp: string; size: number };
type Snapshot = { files: Candidate[]; dirs: string[]; total: number; excludedCount: number };
const fingerprint = (s: Stats) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.nlink].join(":");
function verifyPathSet(files: string[]) {
  const seen = new Map<string, { original: string; file: boolean }>();
  for (const path of files) {
    const segments = safePath(path);
    for (let i = 1; i <= segments.length; i++) {
      const original = segments.slice(0, i).join("/");
      const key = projectPathSegments(original).join("/");
      const file = i === segments.length;
      const existing = seen.get(key);
      if (existing && (existing.original !== original || existing.file || file)) throw invalid();
      seen.set(key, { original, file });
    }
  }
}
function scan(root: string): Snapshot {
  const files: Candidate[] = [];
  const dirs: string[] = [];
  let total = 0,
    scanned = 0,
    excludedCount = 0;
  function walk(dir: string, prefix: string) {
    const directory = lstatSync(dir);
    if (!directory.isDirectory() || directory.isSymbolicLink() || realpath(dir) !== dir)
      throw changed();
    dirs.push(prefix + ":" + fingerprint(directory));
    for (const name of readdirSync(dir).sort()) {
      if (++scanned > 20000) throw oversized();
      const path = prefix ? prefix + "/" + name : name;
      const pathOnDisk = join(dir, name);
      const s = lstatSync(pathOnDisk);
      if (s.isSymbolicLink()) {
        if (allowed(path, true) || allowed(path, false)) throw changed();
        excludedCount++;
        continue;
      }
      if (!allowed(path, s.isDirectory())) {
        excludedCount++;
        continue;
      }
      safePath(path);
      if (s.isDirectory()) {
        walk(pathOnDisk, path);
        continue;
      }
      if (!s.isFile() || s.nlink !== 1 || realpath(pathOnDisk) !== pathOnDisk) throw changed();
      total += s.size;
      if (total > PROJECT_PACKAGE_LIMIT || files.length >= FILE_LIMIT) throw oversized();
      files.push({ path, pathOnDisk, stamp: fingerprint(s), size: s.size });
    }
  }
  walk(root, "");
  verifyPathSet(files.map((f) => f.path));
  return { files, dirs, total, excludedCount };
}
function readCandidate(candidate: Candidate): Buffer {
  if (realpath(candidate.pathOnDisk) !== candidate.pathOnDisk) throw changed();
  const fd = openSync(candidate.pathOnDisk, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = fstatSync(fd);
    if (!before.isFile() || fingerprint(before) !== candidate.stamp) throw changed();
    const bytes = Buffer.alloc(candidate.size);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!n) throw changed();
      offset += n;
    }
    if (fingerprint(fstatSync(fd)) !== candidate.stamp) throw changed();
    return bytes;
  } finally {
    closeSync(fd);
  }
}
function workspaceValid(bytes: Buffer) {
  try {
    const workspace = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const strings = (v: unknown) =>
      v === undefined || (Array.isArray(v) && v.every((s) => typeof s === "string"));
    const refs = (v: unknown) =>
      Array.isArray(v) &&
      v.every(
        (r) =>
          r &&
          typeof r.id === "string" &&
          ["position", "motion"].includes(r.kind) &&
          Array.isArray(r.anchors) &&
          r.anchors.length &&
          r.anchors.every(
            (a: any) =>
              a &&
              typeof a.id === "string" &&
              typeof a.label === "string" &&
              typeof a.sourceFile === "string" &&
              Number.isFinite(a.seconds) &&
              Number.isFinite(a.center?.x) &&
              Number.isFinite(a.center?.y),
          ),
      );
    const fields = (v: object, names: string[]) =>
      Object.keys(v).every((key) => names.includes(key));
    return (
      workspace &&
      fields(workspace, ["active", "chats"]) &&
      typeof workspace.active === "string" &&
      Array.isArray(workspace.chats) &&
      workspace.chats.some((c: any) => c?.id === workspace.active) &&
      workspace.chats.every(
        (c: any) =>
          c &&
          fields(c, ["id", "name", "draft", "pending", "pendingAssets", "messages"]) &&
          typeof c.id === "string" &&
          typeof c.name === "string" &&
          (c.draft === undefined || typeof c.draft === "string") &&
          strings(c.pendingAssets) &&
          refs(c.pending) &&
          Array.isArray(c.messages) &&
          c.messages.every(
            (m: any) =>
              m &&
              fields(m, [
                "id",
                "text",
                "role",
                "agentRunId",
                "provider",
                "references",
                "assets",
                "scope",
                "createdAt",
              ]) &&
              typeof m.id === "string" &&
              typeof m.text === "string" &&
              refs(m.references) &&
              strings(m.assets),
          ),
      )
    );
  } catch {
    return false;
  }
}
function parseArchive(bytes: Buffer): {
  manifest: Manifest;
  parts: Buffer[];
  history?: Buffer;
  historyCount: number;
} {
  if (bytes.length > PROJECT_PACKAGE_LIMIT) throw oversized();
  if (bytes.length < 12 || !bytes.subarray(0, 8).equals(magic)) throw invalid();
  const size = bytes.readUInt32BE(8);
  if (!size || size > MANIFEST_LIMIT || size > bytes.length - 12) throw invalid();
  let m: Manifest;
  try {
    m = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(12, 12 + size)));
  } catch {
    throw invalid();
  }
  if (
    !m ||
    m.version !== 1 ||
    typeof m.sourceId !== "string" ||
    (m.excludedCount !== undefined &&
      (!Number.isSafeInteger(m.excludedCount) || m.excludedCount < 0 || m.excludedCount > 20000)) ||
    m.sourceId.length > 255 ||
    !m.sourceId ||
    safePath(m.sourceId).length !== 1 ||
    (m.entry !== "index.html" && m.entry !== m.sourceId + ".html") ||
    !Array.isArray(m.files) ||
    !m.files.length ||
    m.files.length > FILE_LIMIT
  )
    throw invalid();
  if (
    !m.files.every(
      (f) =>
        f &&
        typeof f.path === "string" &&
        Number.isSafeInteger(f.size) &&
        f.size >= 0 &&
        typeof f.sha256 === "string" &&
        /^[a-f0-9]{64}$/.test(f.sha256),
    )
  )
    throw invalid();
  verifyPathSet(m.files.map((f) => f.path));
  let offset = 12 + size;
  const parts = m.files.map((f) => {
    if (!allowed(f.path, false) || f.size > bytes.length - offset) throw invalid();
    for (const dir of f.path
      .split("/")
      .slice(0, -1)
      .map((_d, i, dirs) => dirs.slice(0, i + 1).join("/")))
      if (!allowed(dir, true)) throw invalid();
    const part = bytes.subarray(offset, (offset += f.size));
    if (sha(part) !== f.sha256 || (f.path === "mohen-workspace.json" && !workspaceValid(part)))
      throw invalid();
    return part;
  });
  let history: Buffer | undefined;
  let historyCount = 0;
  if (m.agentHistory !== undefined) {
    const h = m.agentHistory;
    if (
      !h ||
      typeof h !== "object" ||
      Object.keys(h).some((k) => k !== "size" && k !== "sha256") ||
      !Number.isSafeInteger(h.size) ||
      h.size <= 0 ||
      h.size > bytes.length - offset ||
      typeof h.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(h.sha256)
    )
      throw invalid();
    history = bytes.subarray(offset, (offset += h.size));
    if (sha(history) !== h.sha256) throw invalid();
    try {
      historyCount = parsePortableAgentHistory(history).length;
    } catch {
      throw invalid();
    }
  }
  if (offset !== bytes.length || !m.files.some((f) => f.path === m.entry && f.size > 0))
    throw invalid();
  if (
    m.entry !== "index.html" &&
    m.files.some((f) => projectPathSegments(f.path)[0] === "index.html")
  )
    throw invalid();
  return { manifest: m, parts, history, historyCount };
}

export interface ProjectTransfer {
  export(id: string): {
    parts: Buffer[];
    size: number;
    fileCount: number;
    excludedCount: number;
    historyCount?: number;
  };
  import(bytes: Buffer): { id: string; fileCount: number; historyCount?: number };
}
export function createProjectTransfer(
  projectsDir: string,
  busy: (dir: string) => boolean,
  historyAdapter?: {
    export(id: string, dir: string): Buffer | undefined;
    import(id: string, dir: string, bytes: Buffer): void;
  },
): ProjectTransfer {
  function root() {
    mkdirSync(projectsDir, { recursive: true });
    const s = lstatSync(projectsDir);
    if (!s.isDirectory() || s.isSymbolicLink()) throw changed();
    return realpath(projectsDir);
  }
  return {
    export(id) {
      if (typeof id !== "string" || safePath(id).length !== 1 || id.startsWith("."))
        throw invalid();
      const path = join(root(), id);
      let s: Stats;
      try {
        s = lstatSync(path);
      } catch {
        throw new ProjectTransferError(404, "工程不存在。");
      }
      if (!s.isDirectory() || s.isSymbolicLink() || realpath(path) !== path || busy(path))
        throw changed();
      const initial = scan(path);
      const entry =
        initial.files.find((f) => f.path === "index.html") ??
        initial.files.find((f) => f.path === id + ".html");
      if (!entry || !entry.size) throw new ProjectTransferError(404, "没有可编辑的工程入口。");
      if (
        entry.path !== "index.html" &&
        initial.files.some((f) => projectPathSegments(f.path)[0] === "index.html")
      )
        throw invalid();
      const parts = initial.files.map(readCandidate);
      const files = initial.files.map((f, i) => ({
        path: f.path,
        size: f.size,
        sha256: sha(parts[i]!),
      }));
      const workspace = files.findIndex((f) => f.path === "mohen-workspace.json");
      if (workspace >= 0 && !workspaceValid(parts[workspace]!)) throw invalid();
      const history = historyAdapter?.export(id, path);
      const historyCount = history ? parsePortableAgentHistory(history).length : 0;
      const end = scan(path);
      if (JSON.stringify(initial) !== JSON.stringify(end) || busy(path)) throw changed();
      const header = Buffer.from(
        JSON.stringify({
          version: 1,
          sourceId: id,
          entry: entry.path,
          files,
          excludedCount: initial.excludedCount,
          ...(history ? { agentHistory: { size: history.length, sha256: sha(history) } } : {}),
        }),
      );
      if (
        header.length > MANIFEST_LIMIT ||
        12 + header.length + initial.total + (history?.length ?? 0) > PROJECT_PACKAGE_LIMIT
      )
        throw oversized();
      const prefix = Buffer.alloc(12);
      magic.copy(prefix);
      prefix.writeUInt32BE(header.length, 8);
      return {
        parts: [prefix, header, ...parts, ...(history ? [history] : [])],
        size: 12 + header.length + initial.total + (history?.length ?? 0),
        fileCount: files.length,
        excludedCount: initial.excludedCount,
        historyCount,
      };
    },
    import(bytes) {
      const { manifest, parts, history, historyCount } = parseArchive(bytes);
      if (history && !historyAdapter)
        throw new ProjectTransferError(503, "当前运行方式不支持恢复 Agent 历史记录。");
      const parent = root();
      const label =
        Array.from(manifest.sourceId.replace(/[^\p{L}\p{N} _-]/gu, "").trim())
          .slice(0, 34)
          .join("") || "Imported";
      let id = "",
        path = "";
      for (let attempt = 0; attempt < 5; attempt++) {
        id = label + "-import-" + randomBytes(6).toString("hex");
        if (
          manifest.files.some(
            (f) => projectPathSegments(f.path)[0] === (id + ".html").toLowerCase(),
          )
        )
          continue;
        path = join(parent, id);
        try {
          mkdirSync(path);
          break;
        } catch (error) {
          path = "";
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      if (!path) throw new ProjectTransferError(409, "无法创建新的工程目录。");
      const owner = lstatSync(path);
      const owns = () => {
        try {
          const now = lstatSync(path);
          return (
            now.isDirectory() &&
            !now.isSymbolicLink() &&
            now.dev === owner.dev &&
            now.ino === owner.ino &&
            realpath(path) === path
          );
        } catch {
          return false;
        }
      };
      try {
        const entry = manifest.files.findIndex((f) => f.path === manifest.entry);
        // The project listing only recognizes the entry file. Publish it atomically last.
        for (let i = 0; i < manifest.files.length; i++) {
          if (i === entry && manifest.entry === "index.html") continue;
          if (!owns()) throw changed();
          const target = join(path, manifest.files[i]!.path);
          let current = path;
          for (const segment of manifest.files[i]!.path.split("/").slice(0, -1)) {
            current = join(current, segment);
            try {
              mkdirSync(current);
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
            }
            const directory = lstatSync(current);
            if (
              !directory.isDirectory() ||
              directory.isSymbolicLink() ||
              realpath(current) !== current
            )
              throw changed();
          }
          if (realpath(dirname(target)) !== dirname(target)) throw changed();
          writeFileSync(target, parts[i]!, { flag: "wx" });
        }
        if (!owns()) throw changed();
        // Reuse HyperFrames exclusive atomic publication, including the
        // platform fallback when NTFS disallows hard links.
        createFileAtomically(join(path, "index.html"), parts[entry]!);
        if (history) historyAdapter!.import(id, path, history);
        return {
          id: basename(path),
          fileCount: manifest.files.length,
          ...(history ? { historyCount } : {}),
        };
      } catch (error) {
        if (owns()) rmSync(path, { recursive: true, force: true });
        throw error;
      }
    },
  };
}
