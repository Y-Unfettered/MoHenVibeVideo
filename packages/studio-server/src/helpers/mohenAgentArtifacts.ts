import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  readdirSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";

export type MohenAgentArtifact = {
  name: string;
  runId: string;
  chatId: string;
  kind: "image" | "video";
  size: number;
  createdAt: string;
};
type ArtifactRun = {
  id: string;
  chatId: string;
  state: string;
  provider?: string;
  createdAt: string;
  finishedAt?: string;
  output: string;
  artifactNames?: string[];
  partialSaved?: true;
};

const suffix = /_agent_[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.(png|mp4)$/i;
const namePrefix = (projectId: string) => projectId.replace(/[^\p{L}\p{N}_ -]/gu, "_");
export const validAgentArtifactName = (name: unknown): name is string =>
  typeof name === "string" &&
  name.length <= 300 &&
  basename(name) === name &&
  !/[\\/]/.test(name) &&
  ![...name].some((c) => c.charCodeAt(0) < 32) &&
  /^[\p{L}\p{N}_ -]+_agent_[\da-f-]+\.(png|mp4)$/iu.test(name) &&
  suffix.test(name);
const projectArtifact = (name: string, projectId: string) =>
  validAgentArtifactName(name) && name.slice(0, name.search(suffix)) === namePrefix(projectId);
const maxPreviewBytes = 160 * 1024 * 1024;

function actualFile(root: string, name: string) {
  if (!validAgentArtifactName(name)) return null;
  try {
    const dir = resolve(root),
      dirStat = lstatSync(dir);
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink() || realpathSync(dir) !== dir)
      return null;
    const path = join(dir, name),
      stat = lstatSync(path);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.nlink !== 1 ||
      stat.size < 8 ||
      realpathSync(path) !== path
    )
      return null;
    return { path, stat };
  } catch {
    return null;
  }
}

/** Older runs appended a host-generated footer rather than keeping a manifest.
 * Only accept exact footer names, the current project's unique prefix, and
 * actual files created within that run. Never turn arbitrary model paths into URLs. */
function legacyNames(run: ArtifactRun): string[] {
  const output = run.output.trimEnd();
  const work = /\n\n已保存产物：([\s\S]+)$/u.exec(output);
  if (run.provider === "workbuddy" && work) {
    const tokens = work[1]!.split("、");
    if (tokens.every((token) => /^\x60[^\x60\r\n]+\x60$/u.test(token)))
      return tokens.map((token) => token.slice(1, -1));
  }
  const sense = /\n\n本机实际生成（本轮最终版本）：\n([\s\S]+)$/u.exec(output);
  if (run.provider === "sensenova" && sense) {
    const lines = sense[1]!.split("\n");
    if (lines.every((line) => /^- [^\r\n]+$/u.test(line)))
      return lines.map((line) => line.slice(2));
  }
  return [];
}

export function listVerifiedAgentArtifacts(
  projectId: string,
  projectRoot: string,
  outputDir: string | undefined,
  runs: ArtifactRun[],
): MohenAgentArtifact[] {
  if (!outputDir) return [];
  let uniqueLegacyPrefix = false;
  try {
    uniqueLegacyPrefix =
      readdirSync(projectRoot, { withFileTypes: true }).filter(
        (entry) => entry.isDirectory() && namePrefix(entry.name) === namePrefix(projectId),
      ).length === 1;
  } catch {
    /* no legacy access when project ownership cannot be checked */
  }
  const result: MohenAgentArtifact[] = [],
    seen = new Set<string>();
  for (const run of [...runs].reverse()) {
    // Partial recovery exposes only an explicit host-generated manifest,
    // never a legacy text footer or an ordinary failed/aborted run.
    if (
      run.state !== "completed" &&
      !(
        run.state === "failed" &&
        run.provider === "workbuddy" &&
        run.partialSaved === true &&
        Array.isArray(run.artifactNames)
      )
    )
      continue;
    const legacy = run.artifactNames === undefined;
    const names = run.artifactNames ?? (uniqueLegacyPrefix ? legacyNames(run) : []);
    for (const name of names.slice(0, 100)) {
      if (seen.has(name) || !projectArtifact(name, projectId)) continue;
      const file = actualFile(outputDir, name);
      if (!file) continue;
      if (legacy) {
        const start = Date.parse(run.createdAt),
          end = Date.parse(run.finishedAt ?? "");
        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          file.stat.mtimeMs < start - 1000 ||
          file.stat.mtimeMs > end + 2000
        )
          continue;
      }
      seen.add(name);
      result.push({
        name,
        runId: run.id,
        chatId: run.chatId,
        kind: name.toLowerCase().endsWith(".png") ? "image" : "video",
        size: file.stat.size,
        createdAt: run.finishedAt ?? run.createdAt,
      });
    }
  }
  return result;
}

export function readVerifiedAgentArtifact(
  outputDir: string,
  artifact: MohenAgentArtifact,
): Uint8Array | null {
  const file = actualFile(outputDir, artifact.name);
  if (!file || file.stat.size > maxPreviewBytes) return null;
  let fd: number | undefined;
  try {
    fd = openSync(file.path, "r");
    const opened = fstatSync(fd);
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.dev !== file.stat.dev ||
      opened.ino !== file.stat.ino ||
      opened.size !== file.stat.size ||
      realpathSync(file.path) !== file.path
    )
      return null;
    const bytes = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!n) return null;
      offset += n;
    }
    if (fstatSync(fd).size !== opened.size) return null;
    if (
      bytes.length > maxPreviewBytes ||
      bytes.length !== opened.size ||
      (artifact.kind === "image"
        ? !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : bytes.toString("ascii", 4, 8) !== "ftyp")
    )
      return null;
    return new Uint8Array(bytes);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
