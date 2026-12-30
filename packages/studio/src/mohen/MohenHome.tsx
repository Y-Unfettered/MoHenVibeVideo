import { useCallback, useEffect, useRef, useState } from "react";
import { StudioApp } from "../App";
import { buildProjectHash, parseProjectIdFromHash } from "../utils/projectRouting";
import { studioApiFetch } from "../utils/studioApiFetch";
import {
  House,
  Sparkle,
  Toolbox,
  MagnifyingGlass,
  Plus,
  SidebarSimple,
  ArrowUpRight,
  FilmSlate,
  FolderOpen,
  CaretRight,
  CaretDown,
  ChatCircleDots,
  Star,
  X,
  Waveform,
  Microphone,
  Stack,
} from "@phosphor-icons/react";
import "./mohen.css";
import { WorkMark, projectDisplayName } from "./MohenEditorFrame";
import { MohenRecordingControls } from "./MohenRecordingControls";
import { startAutoRecordingOnOpen } from "./mohenRecording";
import { loadHomeChats, setHomeChatIntent, type HomeChatIntent, type HomeChatList } from "./mohenHomeChatNavigation";

type Project = { id: string; title?: string };
type Section = "home" | "inspiration" | "tools";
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
  const [section, setSection] = useState<Section>(() =>
      window.location.hash.endsWith("/inspiration")
        ? "inspiration"
        : window.location.hash.endsWith("/tools")
          ? "tools"
          : "home",
    ),
    [collapsed, setCollapsed] = useState(false),
    [query, setQuery] = useState("");
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => new Set());
  const [projectChats, setProjectChats] = useState<Record<string, HomeChatList | "loading" | "error">>({});
  const chatRequests = useRef(new Map<string, number>());
  const [projects, setProjects] = useState<Project[]>([]),
    [busy, setBusy] = useState(true),
    [err, setErr] = useState(""),
    [favorites, setFavorites] = useState(() => stored(favoriteKey));
  const [create, setCreate] = useState(false),
    [name, setName] = useState(""),
    [format, setFormat] = useState<"landscape" | "portrait">("portrait"),
    [submitting, setSubmitting] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const projectsRef = useRef<HTMLElement>(null);
  const projectsRequested = useRef(false);
  const searchRequested = useRef(false);
  const openProjectSearch = useCallback(() => {
    if (searchRef.current) searchRef.current.focus();
    else {
      searchRequested.current = true;
      setCollapsed(false);
    }
  }, []);
  useEffect(() => {
    if (!collapsed && searchRequested.current) {
      searchRequested.current = false;
      searchRef.current?.focus();
    }
  }, [collapsed]);
  useEffect(() => {
    if (section === "home" && projectsRequested.current) {
      projectsRequested.current = false;
      projectsRef.current?.scrollIntoView({ block: "start" });
    }
  }, [section]);
  function showProjects() {
    setQuery("");
    if (section === "home") projectsRef.current?.scrollIntoView({ block: "start" });
    else {
      projectsRequested.current = true;
      setSection("home");
    }
  }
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
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openProjectSearch();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [openProjectSearch]);
  function open(p: Project, intent?: HomeChatIntent) {
    if (!setHomeChatIntent(p.id, intent) && intent) {
      setErr("无法传递对话选择，请打开工程后手动切换。");
      return;
    }
    startAutoRecordingOnOpen(p.id);
    setStored(recentKey, [p.id, ...stored(recentKey).filter((x) => x !== p.id)].slice(0, 20));
    window.location.hash = buildProjectHash(p.id);
  }
  function loadProjectChats(id: string) {
    const request = (chatRequests.current.get(id) ?? 0) + 1;
    chatRequests.current.set(id, request);
    setProjectChats((prev) => ({ ...prev, [id]: "loading" }));
    void loadHomeChats(id)
      .then((list) => {
        if (chatRequests.current.get(id) === request) setProjectChats((prev) => ({ ...prev, [id]: list }));
      })
      .catch(() => {
        if (chatRequests.current.get(id) === request) setProjectChats((prev) => ({ ...prev, [id]: "error" }));
      });
  }
  function toggleProjectChats(id: string) {
    if (expandedProjects.has(id)) {
      setExpandedProjects((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    } else {
      setExpandedProjects((prev) => new Set([...prev, id]));
      loadProjectChats(id);
    }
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
      if (!res.ok) throw new Error(data.error ?? "新建项目失败");
      open(data);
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
    .filter((p) => filter(p) && (section !== "inspiration" || favorites.includes(p.id)))
    .sort(
      (a, b) =>
        (recent.indexOf(a.id) < 0 ? 1e6 : recent.indexOf(a.id)) -
        (recent.indexOf(b.id) < 0 ? 1e6 : recent.indexOf(b.id)),
    );
  return (
    <div className={"mohen-home" + (collapsed ? " collapsed" : "")}>
      <aside className="mohen-home-nav">
        <button
          className="mohen-home-nav-toggle"
          title={collapsed ? "展开导航" : "收起导航"}
          aria-label={collapsed ? "展开导航" : "收起导航"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <SidebarSimple size={18} />
          {!collapsed && <span>WORKSPACE</span>}
        </button>
        <div className="mohen-home-brand">
          <WorkMark />
          {!collapsed && (
            <div>
              <b>MoHen Studio</b>
              <small>个人视频创作工作台</small>
            </div>
          )}
        </div>
        {!collapsed ? (
          <div className="mohen-home-search">
            <MagnifyingGlass size={17} />
            <input
              ref={searchRef}
              aria-label="搜索项目"
              placeholder="搜索项目…"
              value={query}
              onChange={(e) => {
                if (section === "tools") setSection("home");
                setQuery(e.target.value);
              }}
            />
            <kbd>Ctrl + K</kbd>
          </div>
        ) : (
          <button
            className="mohen-home-search-trigger"
            title="搜索项目"
            aria-label="搜索项目"
            onClick={openProjectSearch}
          >
            <MagnifyingGlass size={19} />
          </button>
        )}
        <div className="mohen-home-navlinks">
          {(
            [
              ["home", "首页", House],
              ["inspiration", "灵感", Sparkle],
              ["tools", "自定义", Toolbox],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              title={label}
              className={section === id ? "current" : ""}
              onClick={() => {
                setSection(id);
                setQuery("");
              }}
            >
              <Icon size={19} />
              {!collapsed && <span>{label}</span>}
            </button>
          ))}
          <button title="项目" aria-label="项目" onClick={showProjects}>
            <FolderOpen size={19} />
            {!collapsed && <span>项目</span>}
          </button>
        </div>
        <button
          className="mohen-create-primary mohen-home-nav-create"
          aria-label="新建项目"
          title="新建项目"
          onClick={() => {
            setCreate(true);
            setErr("");
          }}
        >
          <Plus size={17} />
          {!collapsed && <span>新建项目</span>}
        </button>
        {!collapsed && (
          <>
            <div className="mohen-nav-heading">
              项目{" "}
              <button
                aria-label="新建项目"
                onClick={() => {
                  setCreate(true);
                  setErr("");
                }}
              >
                <Plus size={15} />
              </button>
            </div>
            <div className="mohen-nav-projects">
              {projects.filter(filter).map((p) => {
                const label = projectDisplayName(p.id, p.title);
                const expanded = expandedProjects.has(p.id);
                const list = projectChats[p.id];
                return (
                  <div className="mohen-project-tree-node" key={p.id}>
                    <div className="mohen-project-tree-row">
                      <button
                        title={expanded ? "收起对话" : "展开对话"}
                        aria-label={(expanded ? "收起对话：" : "展开对话：") + label}
                        aria-expanded={expanded}
                        onClick={() => toggleProjectChats(p.id)}
                      >
                        {expanded ? <CaretDown size={13} /> : <CaretRight size={13} />}
                      </button>
                      <button className="mohen-project-tree-open" onClick={() => open(p)} title={label}>
                        <FolderOpen size={15} />
                        <span>{label}</span>
                      </button>
                      <button title="新对话" aria-label={"新对话：" + label} onClick={() => open(p, { kind: "create" })}>
                        <Plus size={14} />
                      </button>
                    </div>
                    {expanded && (
                      <div className="mohen-project-tree-chats" aria-label={label + "的对话"}>
                        {list === "loading" || !list ? (
                          <small>读取工程对话…</small>
                        ) : list === "error" ? (
                          <button onClick={() => loadProjectChats(p.id)}>读取失败 · 重试</button>
                        ) : (
                          <>
                            {list.source === "local" && <small>本地对话缓存</small>}
                            {list.chats.map((chat) => (
                              <button
                                key={chat.id}
                                title={chat.name}
                                onClick={() => open(p, { kind: "select", chatId: chat.id })}
                              >
                                <ChatCircleDots size={14} />
                                <span>{chat.name}</span>
                              </button>
                            ))}
                            {!list.chats.length && <small>暂无已保存对话</small>}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mohen-home-foot">
              <span className="mohen-status-dot" /> HyperFrames v0.10.15
              <br />
              <small>云端 · 本地工作流</small>
            </div>
          </>
        )}
      </aside>
      <main className="mohen-home-main">
        <header className="mohen-home-top">
          <div className="mh-home-crumb">
            <House size={15} /> MoHen Studio <span>/</span>{" "}
            <strong>
              {section === "home" ? "首页" : section === "inspiration" ? "灵感" : "自定义"}
            </strong>
          </div>
          <div className="mh-home-status">
            <i /> 本地工作空间
          </div>
          <MohenRecordingControls />
          <button
            className="mohen-create-primary"
            onClick={() => {
              setCreate(true);
              setErr("");
            }}
          >
            <Plus size={17} /> 新建项目
          </button>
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
                  <button
                    onClick={() => {
                      setCreate(true);
                      setErr("");
                    }}
                  >
                    <Plus size={16} /> 新建项目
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
                          fill="#63452f"
                          d="M9 5h6v2h8v3h4v6h-2v7h-3v5h-5v-3h-5v3H7v-5H4v-7H2v-5h4V7h3Z"
                        />
                        <path
                          fill="#d78b4a"
                          d="M9 7h6v2h8v3h2v5h-2v5h-5v-2h-5v2H6v-7H4v-3h4V9h1Z"
                        />
                        <path
                          fill="#f5d5aa"
                          d="M14 9h4v3h4v4h-1v4h-5v-1h-3v-4h1ZM8 24h3v3H8ZM18 24h3v3h-3Z"
                        />
                        <path fill="#a55a36" d="M6 7h3v7H5v-2H3v-3h3ZM21 10h5v7h-4v-3h-1Z" />
                        <path
                          fill="#30312c"
                          d="M10 14h2v3h-2ZM20 14h2v3h-2ZM15 17h3v2h-3ZM15 20h3v1h-3Z"
                        />
                        <path fill="#fff3d7" d="M10 14h1v1h-1ZM20 14h1v1h-1Z" />
                        <path fill="#578d7d" d="M9 21h14v3h-7v4H9Z" />
                        <path fill="#efc16d" d="M17 21h4v3h-4Z" />
                        <path fill="#8b6c39" d="M18 22h1v1h1v1h-2Z" />
                        <path fill="#d78b4a" d="M25 19h3v-3h2v5h-2v3h-3Z" />
                        <path fill="#f5d5aa" d="M28 16h2v3h-2Z" />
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
        {section !== "tools" ? (
          <section className="mohen-home-project-section" ref={section === "home" ? projectsRef : undefined}>
            <div className="mohen-home-section-title">
              <div>
                <span>{section === "inspiration" ? "SAVED / 收藏" : "WORKSPACE / 工作区"}</span>
                <h2>{section === "inspiration" ? "我的灵感" : "最近项目"}</h2>
                <p>
                  {section === "inspiration"
                    ? "收藏自己的作品，日后快速复用。"
                    : "每一期视频是一份独立的工程，进入后可建立分段对话。"}
                </p>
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
                {section === "home" && !query && !projects.length && (
                  <button
                    className="mohen-new-card"
                    onClick={() => {
                      setCreate(true);
                      setErr("");
                    }}
                  >
                    <span>
                      <Plus size={26} />
                    </span>
                    <b>新建视频项目</b>
                    <small>从一个独立工作区开始</small>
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
                {!shown.length && (section === "inspiration" || query) && (
                  <p className="mohen-home-empty">
                    {query ? "没有匹配项目" : "点击首页项目卡片上的星标，即可收藏到灵感。"}
                  </p>
                )}
              </div>
            )}
          </section>
        ) : (
          <section className="mohen-home-project-section">
            <div className="mohen-home-section-title">
              <div>
                <span>TOOLS / 本地工具</span>
                <h2>我的自定义能力</h2>
                <p>统一接入自己常用的工具。连接器尚未配置，不会自动调用任何服务。</p>
              </div>
            </div>
            <div className="mohen-tools-grid">
              {[
                ["ACE 音乐", "本地音乐生成模型", Waveform],
                ["Index TTS", "声音克隆与口播配音", Microphone],
                ["AE MCP Pro", "After Effects 动效工具", Stack],
              ].map(([name, desc, Icon]) => {
                const ToolIcon = Icon as typeof Waveform;
                return (
                  <article key={name as string}>
                    <ToolIcon size={28} />
                    <b>{name as string}</b>
                    <p>{desc as string}</p>
                    <span>待接入</span>
                  </article>
                );
              })}
            </div>
          </section>
        )}
        {section === "home" && (
          <section className="mh-home-tools">
            <div className="mohen-home-section-title">
              <div>
                <h2>我的创作工具</h2>
                <p>本地模型与工具入口，连接器尚待接入。</p>
              </div>
              <button onClick={() => setSection("tools")}>管理工具 ›</button>
            </div>
            <div className="mh-tool-quick">
              {[
                ["ACE 音乐", "本地音乐生成", Waveform],
                ["Index TTS", "声音克隆与配音", Microphone],
                ["AE MCP Pro", "After Effects 动效", Stack],
              ].map(([name, detail, Icon]) => {
                const ToolIcon = Icon as typeof Waveform;
                return (
                  <button key={name as string} onClick={() => setSection("tools")}>
                    <span className="mh-tool-icon">
                      <ToolIcon size={20} />
                    </span>
                    <div>
                      <b>{name as string}</b>
                      <small>{detail as string}</small>
                    </div>
                    <em>待接入</em>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </main>
      {create && (
        <div className="mohen-home-dialog-backdrop">
          <form className="mohen-home-dialog" onSubmit={createProject}>
            <header>
              <div>
                <span>NEW PROJECT</span>
                <h2>新建视频项目</h2>
              </div>
              <button type="button" aria-label="取消新建" onClick={() => setCreate(false)}>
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
              {submitting ? "创建中…" : "创建并打开工作台"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
