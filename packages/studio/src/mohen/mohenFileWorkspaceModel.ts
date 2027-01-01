import { encodeUrlPath } from "@hyperframes/parsers";
import { buildProjectApiPath } from "../utils/projectRouting";

export type FileKind = "image" | "video" | "audio" | "markdown" | "text";
export type AgentArtifact = {
  name: string;
  runId: string;
  chatId: string;
  kind: "image" | "video";
  size: number;
  createdAt: string;
};
export type WorkspaceFile = {
  id: string;
  name: string;
  path: string;
  kind: FileKind;
  source: "project" | "agent";
  size?: number;
  runId?: string;
  createdAt?: string;
};

const hasControl = (value: string) => [...value].some((c) => c.charCodeAt(0) < 32);

export function projectFileKind(path: string): FileKind | undefined {
  if (
    !path ||
    path.length > 1024 ||
    path.includes("\\") ||
    hasControl(path) ||
    path.startsWith("/") ||
    /(?:^|\/)(?:mohen-workspace\.json|(?:api[-_]?key|token|password|secret|credential)(?:[._-]|$))/i.test(
      path,
    ) ||
    path
      .split("/")
      .some(
        (p) =>
          !p || p.startsWith(".") || /^(?:node_modules|vendor|credentials?|secrets?)$/i.test(p),
      )
  )
    return;
  const ext = path.split(".").pop()?.toLowerCase();
  if (["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp"].includes(ext ?? ""))
    return "image";
  if (["mp4", "webm", "mov", "m4v"].includes(ext ?? "")) return "video";
  if (["mp3", "wav", "ogg", "m4a", "flac", "aac"].includes(ext ?? "")) return "audio";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (["txt", "json", "html", "css", "js", "ts", "csv", "srt", "vtt"].includes(ext ?? ""))
    return "text";
}
export function listWorkspaceFiles(paths: string[], artifacts: AgentArtifact[]): WorkspaceFile[] {
  const out: WorkspaceFile[] = [];
  for (const artifact of artifacts) {
    out.push({
      id: "agent:" + artifact.name,
      name: artifact.name,
      path: artifact.name,
      kind: artifact.kind,
      source: "agent",
      size: artifact.size,
      runId: artifact.runId,
      createdAt: artifact.createdAt,
    });
  }
  for (const path of [...new Set(paths)]) {
    const kind = projectFileKind(path);
    if (kind)
      out.push({
        id: "project:" + path,
        name: path.split("/").at(-1)!,
        path,
        kind,
        source: "project",
      });
  }
  return out;
}

export function projectPreviewUrl(project: string, path: string): string {
  return buildProjectApiPath(project, "/preview/" + encodeUrlPath(path));
}
/** Markdown cannot fetch arbitrary URLs or outside-project files. Resolve only
 * relative images already present in the current project's file tree. */
export function resolveMarkdownImage(
  project: string,
  documentPath: string,
  raw: string,
  files: readonly string[],
): string | undefined {
  if (!raw || /^(?:[a-z][a-z\d+.-]*:|\/|\\)/i.test(raw) || /[?#\\]/.test(raw)) return;
  let relative: string;
  try {
    relative = decodeURIComponent(raw);
  } catch {
    return;
  }
  if (
    /^(?:[a-z][a-z\d+.-]*:|\/|\\)/i.test(relative) ||
    /[?#\\]/.test(relative) ||
    hasControl(relative)
  )
    return;
  const base = documentPath.split("/").slice(0, -1);
  for (const segment of relative.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!base.length) return;
      base.pop();
    } else base.push(segment);
  }
  const path = base.join("/");
  return projectFileKind(path) === "image" && files.includes(path)
    ? projectPreviewUrl(project, path)
    : undefined;
}
