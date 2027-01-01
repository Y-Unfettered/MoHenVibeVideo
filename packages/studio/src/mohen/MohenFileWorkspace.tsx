import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  FileText,
  FolderSimple,
  ImageSquare,
  FilmSlate,
  MusicNote,
  ArrowSquareOut,
  DownloadSimple,
  MagnifyingGlass,
  Paperclip,
  X,
  ArrowCounterClockwise,
} from "@phosphor-icons/react";
import { useFileManagerContextOptional } from "../contexts/FileManagerContext";
import { studioApiFetch } from "../utils/studioApiFetch";
import { buildProjectApiPath } from "../utils/projectRouting";
import { activeMohenChat, readMohenWorkspace, writeMohenWorkspace } from "./mohenReferences";
import { revealProject } from "./mohenProjectNavigationClient";
import { MohenAgentMarkdown } from "./MohenAgentMarkdown";
import {
  listWorkspaceFiles,
  projectPreviewUrl,
  resolveMarkdownImage,
  type AgentArtifact,
  type WorkspaceFile,
  type FileKind,
} from "./mohenFileWorkspaceModel";
import "./mohen-file-workspace.css";

const artifactEndpoint = (project: string, name?: string) =>
  "/api/mohen/agent/projects/" +
  encodeURIComponent(project) +
  "/artifacts" +
  (name ? "/" + encodeURIComponent(name) : "");
const artifactRequest = (project: string, name?: string, signal?: AbortSignal) =>
  studioApiFetch(artifactEndpoint(project, name), {
    signal,
    headers: { "x-mohen-agent": "local-studio" },
  });
async function artifactBlob(project: string, name: string, signal?: AbortSignal): Promise<Blob> {
  const res = await artifactRequest(project, name, signal);
  if (!res.ok) throw new Error("产物不存在或无法预览。");
  const blob = await res.blob();
  if (!["image/png", "video/mp4"].includes(blob.type)) throw new Error("不支持的产物类型。");
  return blob;
}
type WorkspaceContext = {
  project: string;
  files: WorkspaceFile[];
  artifacts: AgentArtifact[];
  open: (id?: string) => void;
  refresh: () => void;
};
const Context = createContext<WorkspaceContext | null>(null);
const EMPTY_ARTIFACTS: AgentArtifact[] = [];
export const useMohenFileWorkspace = () => useContext(Context);

function FileIcon({ kind, size = 20 }: { kind: FileKind; size?: number }) {
  return kind === "image" ? (
    <ImageSquare size={size} />
  ) : kind === "video" ? (
    <FilmSlate size={size} />
  ) : kind === "audio" ? (
    <MusicNote size={size} />
  ) : (
    <FileText size={size} />
  );
}
const labels: Record<FileKind, string> = {
  image: "图片",
  video: "视频",
  audio: "音频",
  markdown: "Markdown",
  text: "文本 / 代码",
};
function fileSize(size?: number) {
  return size === undefined
    ? ""
    : size < 1024
      ? size + " B"
      : size < 1024 * 1024
        ? (size / 1024).toFixed(1) + " KB"
        : (size / 1024 / 1024).toFixed(1) + " MB";
}
function useArtifactUrl(project: string, name: string | undefined) {
  const [state, setState] = useState<{ key: string; url?: string; error?: string }>(),
    key = project + "\0" + name;
  useEffect(() => {
    if (!name) return;
    const controller = new AbortController();
    let url: string | undefined;
    void artifactBlob(project, name, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setState({ key, url });
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setState({ key, error: e instanceof Error ? e.message : "预览失败" });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [project, name, key]);
  return state?.key === key ? state : undefined;
}
function ArtifactThumbnail({ project, file }: { project: string; file: AgentArtifact }) {
  const state = useArtifactUrl(
    project,
    file.kind === "image" && file.size <= 8 * 1024 * 1024 ? file.name : undefined,
  );
  return state?.url ? (
    <img src={state.url} alt="" loading="lazy" />
  ) : (
    <FileIcon kind={file.kind} size={26} />
  );
}
/** Cards come exclusively from scoped server metadata, never from model text. */
export function MohenArtifactCards({
  runId,
  documentPaths = [],
}: {
  runId: string;
  documentPaths?: string[];
}) {
  const workspace = useMohenFileWorkspace();
  if (!workspace) return null;
  const list = workspace.artifacts.filter((a) => a.runId === runId);
  const docs = workspace.files.filter(
    (f) =>
      f.source === "project" &&
      documentPaths.includes(f.path) &&
      (f.kind === "markdown" || f.kind === "text"),
  );
  if (!list.length && !docs.length) return null;
  return (
    <div className="mh-artifact-cards" aria-label="本轮实际生成文件">
      <div className="mh-artifact-heading">
        <span>生成文件 · {list.length + docs.length}</span>
        <button onClick={() => workspace.open(list[0] ? "agent:" + list[0].name : docs[0]?.id)}>
          查看全部 <ArrowSquareOut size={12} />
        </button>
      </div>
      <div className="mh-artifact-card-grid">
        {docs.slice(0, 6).map((file) => (
          <button
            key={file.id}
            className="mh-artifact-card"
            onClick={() => workspace.open(file.id)}
            title={file.path}
          >
            <div className="mh-artifact-thumbnail">
              <FileIcon kind={file.kind} size={26} />
            </div>
            <span className="mh-artifact-card-name">{file.name}</span>
          </button>
        ))}
        {list.slice(0, 6).map((file) => (
          <button
            key={file.name}
            className="mh-artifact-card"
            onClick={() => workspace.open("agent:" + file.name)}
            title={file.name}
          >
            <div className="mh-artifact-thumbnail">
              <ArtifactThumbnail project={workspace.project} file={file} />
            </div>
            <span className="mh-artifact-card-name">
              {file.kind === "image" ? "检查截图" : "导出视频"} <small>{fileSize(file.size)}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function useRightBoundary(row: React.RefObject<HTMLDivElement | null>, filesOpen: boolean) {
  const [left, setLeft] = useState(0);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const outer = element.getBoundingClientRect(),
          chat = element.querySelector<HTMLElement>('[data-mohen-panel="mohenChat"]');
        const group = chat?.closest<HTMLElement>(".dv-groupview") ?? chat;
        const rect = group?.getBoundingClientRect();
        // The native chat stays in its normal left dock. If it is closed or
        // moved elsewhere, use the full work area rather than a tiny viewer.
        setLeft(
          rect && rect.width > 32 && Math.abs(rect.left - outer.left) < 32
            ? Math.max(0, Math.min(outer.width - 240, rect.right - outer.left))
            : 0,
        );
      });
    };
    let observed: HTMLElement | null = null;
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : undefined;
    resize?.observe(element);
    window.addEventListener("resize", measure);
    const rebind = () => {
      const chat = element.querySelector<HTMLElement>('[data-mohen-panel="mohenChat"]');
      const group = chat?.closest<HTMLElement>(".dv-groupview") ?? chat;
      if (group !== observed) {
        if (observed) resize?.unobserve(observed);
        observed = group ?? null;
        if (observed) resize?.observe(observed);
      }
      measure();
    };
    const mutations = new MutationObserver(rebind);
    mutations.observe(element, { childList: true, subtree: true });
    rebind();
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      window.removeEventListener("resize", measure);
      mutations.disconnect();
    };
  }, [row]);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element || !filesOpen) return;
    const previous = new Map<HTMLElement, boolean>();
    const apply = () => {
      const chat = element.querySelector('[data-mohen-panel="mohenChat"]');
      for (const e of element.querySelectorAll<HTMLElement>(
        ".dv-groupview,[data-mohen-panel],.mh-right-rail,.dv-sash",
      )) {
        if (
          chat &&
          left > 0 &&
          (e.contains(chat) || e.matches('.dv-groupview:has([data-tab-panel-id="mohenChat"])'))
        )
          continue;
        if (!previous.has(e)) previous.set(e, e.inert);
        e.inert = true;
      }
    };
    const observer = new MutationObserver(apply);
    observer.observe(element, { childList: true, subtree: true });
    apply();
    return () => {
      observer.disconnect();
      previous.forEach((was, e) => {
        e.inert = was;
      });
    };
  }, [row, filesOpen, left]);
  return left;
}

export function MohenFileWorkspaceLayout({
  projectId,
  pause,
  children,
}: {
  projectId: string;
  pause: () => void;
  children: ReactNode;
}) {
  const fm = useFileManagerContextOptional();
  const [mode, setMode] = useState<{ project: string; tab: "editor" | "files"; selected?: string }>(
    { project: projectId, tab: "editor" },
  );
  const current =
    mode.project === projectId ? mode : { project: projectId, tab: "editor" as const };
  const [result, setResult] = useState<{
    project: string;
    artifacts: AgentArtifact[];
    error?: string;
  }>();
  const [loading, setLoading] = useState(false);
  const fetchRef = useRef<AbortController | null>(null);
  const refresh = useCallback(() => {
    fetchRef.current?.abort();
    const c = new AbortController();
    fetchRef.current = c;
    setLoading(true);
    void artifactRequest(projectId, undefined, c.signal)
      .then(async (response) => {
        if (!response.ok) throw Error("Agent 产物列表暂时不可用");
        const json = await response.json();
        if (!c.signal.aborted)
          setResult({
            project: projectId,
            artifacts: Array.isArray(json.artifacts) ? json.artifacts : [],
          });
      })
      .catch((e) => {
        if (!c.signal.aborted)
          setResult({
            project: projectId,
            artifacts: [],
            error: e instanceof Error ? e.message : "列表读取失败",
          });
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
  }, [projectId]);
  useEffect(() => {
    if (projectId) refresh();
    return () => fetchRef.current?.abort();
  }, [projectId, refresh]);
  const artifacts = result?.project === projectId ? result.artifacts : EMPTY_ARTIFACTS;
  const files = useMemo(
    () => listWorkspaceFiles(fm?.fileTree ?? [], artifacts),
    [fm?.fileTree, artifacts],
  );
  const open = useCallback(
    (id?: string) => {
      // Leave native player mounted, but pause playback when switching to the
      // file workspace so the same playhead is available on return.
      pause();
      setMode((m) => ({
        project: projectId,
        tab: "files",
        selected: id ?? (m.project === projectId ? m.selected : undefined),
      }));
    },
    [projectId, pause],
  );
  const refreshFileTree = fm?.refreshFileTree;
  const refreshWorkspace = useCallback(() => {
    refresh();
    void refreshFileTree?.();
  }, [refresh, refreshFileTree]);
  const context = useMemo(
    () => ({ project: projectId, files, artifacts, open, refresh: refreshWorkspace }),
    [projectId, files, artifacts, open, refreshWorkspace],
  );
  const row = useRef<HTMLDivElement>(null);
  const left = useRightBoundary(row, current.tab === "files");
  return (
    <Context.Provider value={context}>
      <div
        className="mh-workspace-tabs"
        style={{ paddingInlineStart: left }}
        role="tablist"
        aria-label="工作区"
      >
        <button
          role="tab"
          aria-selected={current.tab === "editor"}
          onClick={() =>
            setMode((m) => ({ project: projectId, tab: "editor", selected: m.selected }))
          }
        >
          <FilmSlate size={15} /> 剪辑器
        </button>
        <button role="tab" aria-selected={current.tab === "files"} onClick={() => open()}>
          <FolderSimple size={15} /> 文件{artifacts.length > 0 && <small>{artifacts.length}</small>}
        </button>
      </div>
      <div
        ref={row}
        className="mh-dock-row mh-workspace-row"
        data-files-open={current.tab === "files"}
      >
        {children}
        {current.tab === "files" && (
          <div
            className="mh-file-workspace"
            style={{ insetInlineStart: left }}
            role="tabpanel"
            aria-label="文件工作区"
          >
            <FileWorkspacePanel
              selected={current.selected}
              onSelect={open}
              loading={loading}
              error={result?.project === projectId ? result.error : undefined}
            />
          </div>
        )}
      </div>
    </Context.Provider>
  );
}

function FileWorkspacePanel({
  selected,
  onSelect,
  loading,
  error,
}: {
  selected?: string;
  onSelect: (id?: string) => void;
  loading: boolean;
  error?: string;
}) {
  const workspace = useMohenFileWorkspace()!;
  const fm = useFileManagerContextOptional();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "agent" | "project">("all");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const files = workspace.files.filter(
    (f) =>
      (filter === "all" || f.source === filter) &&
      (!query.trim() || f.path.toLowerCase().includes(query.toLowerCase().trim())),
  );
  const active = workspace.files.find((f) => f.id === selected);
  const reference = async (file: WorkspaceFile) => {
    const project = workspace.project,
      chat = activeMohenChat(readMohenWorkspace(project)).id;
    setBusy(true);
    setNotice("");
    try {
      let path = file.path;
      if (file.source === "agent") {
        if (!fm) throw Error("当前项目无法导入产物");
        const blob = await artifactBlob(project, file.name);
        if (fm.projectIdRef.current !== project) throw Error("项目已切换，请重新选择。");
        const paths = await fm.uploadProjectFiles(
          [new File([blob], file.name, { type: blob.type })],
          "assets",
        );
        if (!paths[0]) throw Error("产物复制失败");
        path = paths[0];
      }
      if (fm?.projectIdRef.current !== project) throw Error("项目已切换，请重新选择。");
      const next = readMohenWorkspace(project);
      if (activeMohenChat(next).id !== chat) throw Error("对话已切换，请重新引用。");
      const target = activeMohenChat(next);
      target.pendingAssets = [...new Set([...(target.pendingAssets ?? []), path])];
      if (!writeMohenWorkspace(project, next)) throw Error("无法保存引用。");
      setNotice("已引用到当前对话，发送前可继续输入想法。");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "引用失败");
    } finally {
      setBusy(false);
    }
  };
  const openFolder = async () => {
    try {
      await revealProject(workspace.project);
    } catch {
      setNotice("暂时无法打开项目文件夹。");
    }
  };
  return (
    <>
      <aside className="mh-file-sidebar">
        <div className="mh-file-sidebar-title">
          <strong>项目文件</strong>
          <button
            title="刷新文件"
            aria-label="刷新文件"
            onClick={() => {
              workspace.refresh();
            }}
          >
            <ArrowCounterClockwise size={15} />
          </button>
        </div>
        <label className="mh-file-search">
          <MagnifyingGlass size={15} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索文件"
            aria-label="搜索文件"
          />
        </label>
        <div className="mh-file-filters">
          {(
            [
              ["all", "全部"],
              ["agent", "AI 产物"],
              ["project", "工程文件"],
            ] as const
          ).map(([key, label]) => (
            <button key={key} data-active={filter === key} onClick={() => setFilter(key)}>
              {label}
            </button>
          ))}
        </div>
        <div className="mh-file-list">
          {files.map((file) => (
            <button
              key={file.id}
              data-active={file.id === selected}
              title={file.path}
              onClick={() => onSelect(file.id)}
            >
              <FileIcon kind={file.kind} size={17} />
              <span>
                <strong>
                  {file.source === "agent"
                    ? (file.kind === "image" ? "检查截图" : "导出视频") +
                      " · " +
                      (workspace.artifacts.findIndex((a) => a.name === file.name) + 1)
                    : file.name}
                </strong>
                <small>
                  {file.source === "agent"
                    ? "AI 产物"
                    : file.path.includes("/")
                      ? file.path.split("/").slice(0, -1).join("/")
                      : labels[file.kind]}
                </small>
              </span>
            </button>
          ))}
          {!files.length && (
            <p>{loading ? "正在读取文件…" : query ? "没有匹配文件" : "还没有可预览的文件"}</p>
          )}
          {error && <p role="status">{error}</p>}
        </div>
      </aside>
      <section className="mh-file-viewer">
        {active ? (
          <>
            <header className="mh-file-viewer-header">
              <div>
                <FileIcon kind={active.kind} />
                <span>
                  <strong title={active.path}>
                    {active.source === "agent"
                      ? (active.kind === "image" ? "检查截图" : "导出视频") +
                        " · " +
                        (workspace.artifacts.findIndex((a) => a.name === active.name) + 1)
                      : active.name}
                  </strong>
                  <small>
                    {labels[active.kind]} {fileSize(active.size)}
                    {active.source === "agent" ? " · 已保存产物" : ""}
                  </small>
                </span>
              </div>
              <div className="mh-file-actions">
                <button disabled={busy} onClick={() => void reference(active)}>
                  <Paperclip size={15} />
                  {busy ? "正在引用…" : "引用到对话"}
                </button>
                <button onClick={() => void openFolder()} title="打开项目文件夹">
                  <FolderSimple size={15} /> 文件夹
                </button>
                <button aria-label="关闭预览" title="关闭预览" onClick={() => onSelect("")}>
                  <X size={16} />
                </button>
              </div>
            </header>
            <FilePreview
              key={active.id}
              project={workspace.project}
              file={active}
              paths={fm?.fileTree ?? []}
            />
          </>
        ) : (
          <div className="mh-file-empty">
            <FolderSimple size={40} />
            <strong>选择文件查看</strong>
            <span>图片、Markdown、代码、视频和音频都可以在这里预览。</span>
          </div>
        )}
        {notice && (
          <div className="mh-file-notice" role="status">
            {notice}
            <button aria-label="关闭提示" onClick={() => setNotice("")}>
              <X size={13} />
            </button>
          </div>
        )}
      </section>
    </>
  );
}
function FilePreview({
  project,
  file,
  paths,
}: {
  project: string;
  file: WorkspaceFile;
  paths: string[];
}) {
  const artifact = useArtifactUrl(project, file.source === "agent" ? file.name : undefined);
  const [text, setText] = useState<{ content?: string; error?: string }>();
  const isText = file.kind === "text" || file.kind === "markdown";
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!isText) return;
    const controller = new AbortController();
    studioApiFetch(buildProjectApiPath(project, "/files/" + encodeURIComponent(file.path)), {
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error("文件读取失败");
        const data = await r.json();
        if (!controller.signal.aborted)
          setText({ content: typeof data.content === "string" ? data.content : "" });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setText({ error: e.message });
      });
    return () => controller.abort();
  }, [project, file.path, isText]);
  const resolveImage = useCallback(
    (path: string) => resolveMarkdownImage(project, file.path, path, paths),
    [project, file.path, paths],
  );
  if (isText) {
    if (text?.error)
      return (
        <div className="mh-file-empty" role="alert">
          {text.error}
        </div>
      );
    if (text?.content === undefined) return <div className="mh-file-empty">正在读取文件…</div>;
    return (
      <div className="mh-file-document">
        {file.kind === "markdown" ? (
          <MohenAgentMarkdown text={text.content} resolveImage={resolveImage} />
        ) : (
          <pre>{text.content}</pre>
        )}
      </div>
    );
  }
  const url = file.source === "agent" ? artifact?.url : projectPreviewUrl(project, file.path);
  if (!url) return <div className="mh-file-empty">{artifact?.error ?? "正在加载预览…"}</div>;
  return (
    <div className="mh-file-media">
      <div className="mh-file-media-toolbar">
        {file.kind === "image" && (
          <>
            <button onClick={() => setZoom((v) => Math.max(0.5, v - 0.25))}>−</button>
            <button onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
            <button onClick={() => setZoom((v) => Math.min(4, v + 0.25))}>＋</button>
          </>
        )}
        <a href={url} download={file.name}>
          <DownloadSimple size={15} /> 下载
        </a>
      </div>
      <div className="mh-file-media-stage">
        {file.kind === "image" ? (
          <img
            src={url}
            alt={file.name}
            style={{
              width: zoom === 1 ? undefined : Math.round(zoom * 100) + "%",
              maxWidth: zoom > 1 ? "none" : undefined,
            }}
          />
        ) : file.kind === "video" ? (
          <video src={url} controls preload="metadata" />
        ) : (
          <audio src={url} controls preload="metadata" />
        )}
      </div>
    </div>
  );
}
