import { useEffect, useRef, useState } from "react";
import { StudioApp } from "../App";
import { buildProjectHash, parseProjectIdFromHash } from "../utils/projectRouting";
import { studioApiFetch } from "../utils/studioApiFetch";
import {
  House,
  Plus,
  ArrowUpRight,
  FilmSlate,
  Star,
  X,
  ChatCircleDots,
} from "@phosphor-icons/react";
import "./mohen.css";
import { MohenWorkspaceNavigation, useMohenNavigationCollapsed } from "./MohenWorkspaceNavigation";
import { MohenRecordingControls } from "./MohenRecordingControls";
import { MohenInspiration } from "./MohenInspiration";
import { MohenAllProjects } from "./MohenAllProjects";
import { MohenGlobalAgentSettings } from "./MohenAgentComposer";
import { buildSettingsHash, parseSettingsHash } from "./mohenSettingsRoute";
import { buildNewChatHash, isNewChatHash, newChatTarget } from "./mohenNewChatRoute";
import { startAutoRecordingOnOpen } from "./mohenRecording";
import {
  projectDisplayName,
  setHomeChatIntent,
  type HomeChatIntent,
  type MohenProject as Project,
} from "./mohenHomeChatNavigation";

type Section = "home" | "inspiration" | "tools" | "chat" | "projects" | "settings";
function homeSection(hash: string): Section {
  if (parseSettingsHash(hash)) return "settings";
  if (isNewChatHash(hash)) return "chat";
  if (hash === "#home/inspiration") return "inspiration";
  if (hash === "#home/tools") return "tools";
  if (hash === "#home/projects") return "projects";
  return "home";
}
const recentKey = "mohen.recent-projects.v1",
  favoriteKey = "mohen.inspiration-projects.v1";
function stored(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function setStored(key: string, items: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    /* optional convenience */
  }
}
export function MohenWorkspace() {
  const [project, setProject] = useState(() => parseProjectIdFromHash(window.location.hash));
  useEffect(() => {
    const handle = () => setProject(parseProjectIdFromHash(window.location.hash));
    window.addEventListener("hashchange", handle);
    return () => window.removeEventListener("hashchange", handle);
  }, []);
  return project ? <StudioApp /> : <MohenHome />;
}
function MohenHome() {
  const [section, setSection] = useState<Section>(() => homeSection(window.location.hash)),
    [query, setQuery] = useState("");
  const [settingsRoute, setSettingsRoute] = useState(() => parseSettingsHash(window.location.hash));
  const [chatTarget, setChatTarget] = useState(() => newChatTarget(window.location.hash));
  const [collapsed, setCollapsed] = useMohenNavigationCollapsed();
  const [projects, setProjects] = useState<Project[]>([]),
    [busy, setBusy] = useState(true),
    [err, setErr] = useState(""),
    [favorites, setFavorites] = useState(() => stored(favoriteKey));
  const [create, setCreate] = useState(() => window.location.hash === "#home/new"),
    [name, setName] = useState(""),
    [format, setFormat] = useState<"landscape" | "portrait">("portrait"),
    [submitting, setSubmitting] = useState(false);
  const createRecipient = useRef<((project: Project) => void) | null>(null);
  function requestCreate(recipient?: (project: Project) => void) {
    createRecipient.current = recipient ?? null;
    setName("");
    setFormat("portrait");
    setCreate(true);
    setErr("");
  }
  function newChat(project?: Project) {
    setChatTarget(project?.id ?? "");
    setSection("chat");
    setQuery("");
    window.location.hash = buildNewChatHash(project?.id);
  }
  function showSection(value: Section) {
    if (value === "chat") return newChat();
    if (value === "settings") {
      if (section !== "settings") window.location.hash = buildSettingsHash("agents");
      return;
    }
    setSection(value);
    setQuery("");
    window.location.hash = value === "home" ? "#home" : "#home/" + value;
  }
  useEffect(() => {
    const handle = () => {
      const hash = window.location.hash;
      if (parseProjectIdFromHash(hash)) return;
      setSection(homeSection(hash));
      setSettingsRoute(parseSettingsHash(hash));
      if (isNewChatHash(hash)) setChatTarget(newChatTarget(hash));
      if (hash === "#home/new") {
        createRecipient.current = null;
        setCreate(true);
      }
    };
    window.addEventListener("hashchange", handle);
    return () => window.removeEventListener("hashchange", handle);
  }, []);
  async function refresh() {
    setBusy(true);
    setErr("");
    try {
      const res = await studioApiFetch("/api/projects");
      if (!res.ok) throw new Error("无法读取项目列表");
      const data = await res.json();
      setProjects(Array.isArray(data.projects) ? data.projects : []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "加载失败");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  function open(p: Project, intent?: HomeChatIntent) {
    if (!setHomeChatIntent(p.id, intent) && intent) {
      setErr("无法传递对话选择，请检查浏览器会话存储后重试。");
      return false;
    }
    startAutoRecordingOnOpen(p.id);
    setStored(recentKey, [p.id, ...stored(recentKey).filter((x) => x !== p.id)].slice(0, 20));
    window.location.hash = buildProjectHash(p.id);
    return true;
  }
  function favorite(id: string) {
    const next = favorites.includes(id) ? favorites.filter((x) => x !== id) : [...favorites, id];
    setFavorites(next);
    setStored(favoriteKey, next);
  }
  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    setErr("");
    try {
      const res = await studioApiFetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), format }),
      });
      const data = await res.json();
      if (!res.ok || typeof data.id !== "string") throw new Error(data.error ?? "新建项目失败");
      const created = { id: data.id, title: data.title ?? name.trim() };
      const recipient = createRecipient.current;
      if (recipient) {
        // The very same dialog can assign a new project to the inspiration
        // composer without navigating or writing a conversation prematurely.
        createRecipient.current = null;
        setProjects((list) => [...list.filter((p) => p.id !== created.id), created]);
        setCreate(false);
        setName("");
        recipient(created);
      } else {
        open(created);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "新建失败");
    } finally {
      setSubmitting(false);
    }
  }
  const recent = stored(recentKey),
    filter = (p: Project) =>
      (projectDisplayName(p.id, p.title) + " " + p.id)
        .toLowerCase()
        .includes(query.trim().toLowerCase());
  const shown = [...projects]
    .filter(filter)
    .sort(
      (a, b) =>
        (recent.indexOf(a.id) < 0 ? 1e6 : recent.indexOf(a.id)) -
        (recent.indexOf(b.id) < 0 ? 1e6 : recent.indexOf(b.id)),
    );
  return (
    <div data-mohen-v121-shell className={"mohen-home" + (collapsed ? " collapsed" : "")}>
      <MohenWorkspaceNavigation
        section={section}
        projects={projects}
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        query={query}
        onQueryChange={(value) => {
          if (section === "tools") {
            setSection("home");
            window.location.hash = "#home";
          }
          setQuery(value);
        }}
        onSectionChange={showSection}
        onOpenProjects={() => showSection("projects")}
        onCreateProject={() => requestCreate()}
        onNewChat={newChat}
        onProjectsChange={setProjects}
        onChatIntent={open}
      />
      <main className="mohen-home-main">
        <header className="mohen-home-top">
          <div className="mh-home-crumb">
            {section === "chat" ? <ChatCircleDots size={15} /> : <House size={15} />} MoHen Studio{" "}
            <span>/</span>{" "}
            <strong>
              {section === "home"
                ? "首页"
                : section === "inspiration"
                  ? "灵感"
                  : section === "settings"
                    ? "设置"
                    : section === "chat"
                      ? "新建对话"
                      : section === "projects"
                        ? "所有项目"
                        : "自定义"}
            </strong>
          </div>
          <div className="mh-home-status">
            <i /> 本地工作空间
          </div>
          <MohenRecordingControls />
        </header>
        {section === "home" && (
          <>
            <div className="mh-page-heading">
              <h1>创作工作台</h1>
              <p>管理你的作品、沉淀创作资产，让每一期视频都能接着上一次往前走。</p>
            </div>
            <section className="mohen-home-hero">
              <div className="mohen-hero-copy">
                <span>
                  <FilmSlate size={15} /> MOHEN · 创作空间
                </span>
                <h1>
                  从你的想法，
                  <br />
                  <em>到下一条作品。</em>
                </h1>
                <p>项目、素材、AI 对话与制作过程聚在同一个空间。不靠堆积上下文，按镜头工作。</p>
                <div className="mh-hero-actions">
                  <button onClick={() => newChat()}>
                    <ChatCircleDots size={16} /> 新建对话
                  </button>
                  <button
                    disabled={!projects.length}
                    onClick={() => {
                      const target = shown[0] ?? projects[0];
                      if (target) open(target);
                    }}
                  >
                    继续上次制作 <ArrowUpRight size={15} />
                  </button>
                </div>
              </div>
              <div className="mohen-hero-art" aria-hidden="true">
                <div className="mohen-art-window">
                  <div className="mohen-art-chrome">
                    <i />
                    <i />
                    <i />
                    <span>创作进行中</span>
                  </div>
                  <div className="mohen-art-preview">
                    <strong>
                      先定方向，
                      <br />
                      <em>再让 AI 跑。</em>
                    </strong>
                    <svg className="mh-hero-dog" viewBox="0 0 32 32" aria-hidden="true">
                      <g shapeRendering="crispEdges">
                        <path
                          fill="var(--mohen-palette-mascot-outline)"
                          d="M9 5h6v2h8v3h4v6h-2v7h-3v5h-5v-3h-5v3H7v-5H4v-7H2v-5h4V7h3Z"
                        />
                        <path
                          fill="var(--mohen-palette-mascot-fur)"
                          d="M9 7h6v2h8v3h2v5h-2v5h-5v-2h-5v2H6v-7H4v-3h4V9h1Z"
                        />
                        <path
                          fill="var(--mohen-palette-mascot-light)"
                          d="M14 9h4v3h4v4h-1v4h-5v-1h-3v-4h1ZM8 24h3v3H8ZM18 24h3v3h-3Z"
                        />
                        <path
                          fill="var(--mohen-palette-mascot-shadow)"
                          d="M6 7h3v7H5v-2H3v-3h3ZM21 10h5v7h-4v-3h-1Z"
                        />
                        <path
                          fill="var(--mohen-palette-mascot-dark)"
                          d="M10 14h2v3h-2ZM20 14h2v3h-2ZM15 17h3v2h-3ZM15 20h3v1h-3Z"
                        />
                        <path
                          fill="var(--mohen-palette-mascot-eye)"
                          d="M10 14h1v1h-1ZM20 14h1v1h-1Z"
                        />
                        <path fill="var(--mohen-palette-mascot-shirt)" d="M9 21h14v3h-7v4H9Z" />
                        <path fill="var(--mohen-palette-mascot-badge)" d="M17 21h4v3h-4Z" />
                        <path fill="var(--mohen-palette-mascot-badge-ink)" d="M18 22h1v1h1v1h-2Z" />
                        <path fill="var(--mohen-palette-mascot-fur)" d="M25 19h3v-3h2v5h-2v3h-3Z" />
                        <path fill="var(--mohen-palette-mascot-light)" d="M28 16h2v3h-2Z" />
                      </g>
                    </svg>
                  </div>
                  <div className="mohen-art-track">
                    <i />
                    <i />
                    <i />
                    <i />
                  </div>
                  <div className="mohen-art-track two">
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
                <span className="mohen-art-tag">EDIT · PREVIEW · ITERATE</span>
                <span className="mh-hero-float">✓ 当前镜头预览</span>
              </div>
            </section>
          </>
        )}
        {section === "home" ? (
          <section className="mohen-home-project-section">
            <div className="mohen-home-section-title">
              <div>
                <span>WORKSPACE / 工作区</span>
                <h2>最近项目</h2>
                <p>每一期视频是一份独立的工程，进入后可建立分段对话。</p>
              </div>
              <span>{shown.length} 项</span>
            </div>
            {busy ? (
              <p className="mohen-home-empty">载入真实项目…</p>
            ) : err && !create ? (
              <p className="mohen-home-empty">
                {err} <button onClick={() => void refresh()}>重试</button>
              </p>
            ) : (
              <div className="mohen-project-grid">
                {!query && !projects.length && (
                  <button className="mohen-new-card" onClick={() => newChat()}>
                    <span>
                      <Plus size={26} />
                    </span>
                    <b>新建对话</b>
                    <small>从创作想法开始</small>
                  </button>
                )}
                {shown.map((p) => (
                  <article className="mohen-project-card" key={p.id}>
                    <button className="mohen-project-thumb" onClick={() => open(p)}>
                      <FilmSlate size={42} />
                      <img
                        alt=""
                        loading="lazy"
                        src={
                          "/api/projects/" +
                          encodeURIComponent(p.id) +
                          "/thumbnail/index.html?t=0&format=png"
                        }
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                      <span>
                        打开工程 <ArrowUpRight size={14} />
                      </span>
                    </button>
                    <div className="mohen-project-card-info">
                      <button onClick={() => open(p)}>
                        <b>{projectDisplayName(p.id, p.title)}</b>
                        <small>HyperFrames 工程</small>
                      </button>
                      <button
                        title={favorites.includes(p.id) ? "移出灵感" : "加入灵感"}
                        aria-label={favorites.includes(p.id) ? "移出灵感" : "加入灵感"}
                        onClick={() => favorite(p.id)}
                      >
                        <Star weight={favorites.includes(p.id) ? "fill" : "regular"} size={19} />
                      </button>
                    </div>
                  </article>
                ))}
                {!shown.length && query && <p className="mohen-home-empty">没有匹配项目</p>}
              </div>
            )}
          </section>
        ) : section === "tools" ? (
          <section className="mohen-home-project-section">
            <div className="mohen-home-section-title">
              <div>
                <span>TOOLS / 本地工具</span>
                <h2>我的自定义能力</h2>
                <p>后续计划接入 ACE 音乐、IndexTTS、AE MCP Pro。</p>
              </div>
            </div>
          </section>
        ) : section === "settings" ? (
          <MohenGlobalAgentSettings
            section={settingsRoute?.section ?? "agents"}
            onSectionChange={(value) => {
              window.location.hash = buildSettingsHash(value, settingsRoute ?? undefined);
            }}
            project={settingsRoute?.project}
            chat={settingsRoute?.chat}
            onReturn={
              settingsRoute?.returnHash
                ? () => {
                    window.location.hash = settingsRoute.returnHash!;
                  }
                : undefined
            }
          />
        ) : section === "projects" ? (
          <MohenAllProjects
            projects={projects}
            favorites={favorites}
            query={query}
            onOpenProject={open}
            onFavoriteProject={favorite}
            onCreateProject={() => requestCreate()}
            onProjectsChange={setProjects}
          />
        ) : (
          <MohenInspiration
            mode={section === "chat" ? "chat" : "inspiration"}
            initialProjectId={chatTarget}
            onBrowseInspiration={() => showSection("inspiration")}
            projects={projects}
            projectFavorites={favorites}
            onFavoriteProject={favorite}
            query={query}
            onQueryChange={setQuery}
            onOpenProject={open}
            onCreateProject={requestCreate}
            projectError={err}
            projectsLoading={busy}
            onRefreshProjects={() => void refresh()}
          />
        )}
        {section === "home" && (
          <section className="mh-home-tools">
            <div className="mohen-home-section-title">
              <div>
                <h2>我的创作工具</h2>
                <p>本地工具接入计划可在自定义页面查看。</p>
              </div>
              <button onClick={() => showSection("tools")}>查看自定义 ›</button>
            </div>
          </section>
        )}
      </main>
      {create && (
        <div className="mohen-home-dialog-backdrop">
          <form
            className="mohen-home-dialog"
            onSubmit={createProject}
            role="dialog"
            aria-modal="true"
            aria-label="新建视频项目"
          >
            <header>
              <div>
                <span>NEW PROJECT</span>
                <h2>新建视频项目</h2>
              </div>
              <button
                type="button"
                aria-label="取消新建"
                disabled={submitting}
                onClick={() => {
                  createRecipient.current = null;
                  setCreate(false);
                  if (window.location.hash === "#home/new") {
                    // Cancel is not a new navigation entry; Back must not reopen it.
                    window.history.replaceState(window.history.state, "", "#home");
                  }
                }}
              >
                <X size={20} />
              </button>
            </header>
            <label>
              项目名称
              <input
                autoFocus
                aria-label="项目名称"
                placeholder="例如：AI 职场 第一期"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <p>选择画布比例</p>
            <div className="mohen-format-select">
              <button
                type="button"
                aria-pressed={format === "portrait"}
                onClick={() => setFormat("portrait")}
              >
                <i className="portrait" />
                9:16 竖屏 <small>1080 × 1920</small>
              </button>
              <button
                type="button"
                aria-pressed={format === "landscape"}
                onClick={() => setFormat("landscape")}
              >
                <i />
                16:9 横屏 <small>1920 × 1080</small>
              </button>
            </div>
            {err && <p className="mohen-dialog-error">{err}</p>}
            <button
              type="submit"
              className="mohen-create-primary"
              disabled={!name.trim() || submitting}
            >
              {submitting ? "创建中…" : createRecipient.current ? "新建项目" : "创建并打开工作台"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
