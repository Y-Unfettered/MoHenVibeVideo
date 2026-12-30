import { useEffect, useState, type ReactNode } from "react";
import {
  House,
  Sparkle,
  Plugs,
  FolderOpen,
  SidebarSimple,
  ChatCircleDots,
  MagnifyingGlass,
  CaretRight,
  SlidersHorizontal,
  Subtitles,
  Image,
  Stack,
  FilmSlate,
  BracketsCurly,
  Aperture,
  SidebarSimple as PanelIcon,
} from "@phosphor-icons/react";
import { useStudioShellContext } from "../contexts/StudioContext";
import { useDockLayoutStore, visiblePanelInZone } from "../components/dock/dockLayoutStore";
import { type PanelId } from "../components/dock/panelRegistry";
import { studioApiFetch } from "../utils/studioApiFetch";
import { buildProjectHash } from "../utils/projectRouting";
import { stopScreenRecording, startAutoRecordingOnOpen } from "./mohenRecording";

type Project = { id: string; title?: string };
function WorkMark() {
  return (
    <span className="mh-brand-mark">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M5 17V7l7 5 7-5v10M8 17l4-3 4 3"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
export { WorkMark };
export function MohenEditorFrame({ children }: { children: ReactNode }) {
  const { projectId, waitForPendingDomEditSaves } = useStudioShellContext();
  const [expanded, setExpanded] = useState(false),
    [projects, setProjects] = useState<Project[]>([]),
    [search, setSearch] = useState("");
  useEffect(() => {
    if (!expanded) return;
    let live = true;
    studioApiFetch("/api/projects")
      .then((r) => r.json())
      .then((data) => {
        if (live) setProjects(Array.isArray(data.projects) ? data.projects : []);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [expanded]);
  async function navigate(hash: string, project?: string) {
    if (project === projectId) return;
    await waitForPendingDomEditSaves();
    stopScreenRecording();
    if (project) startAutoRecordingOnOpen(project);
    window.location.hash = hash;
  }
  const leftVisible = useDockLayoutStore(
    (s) => visiblePanelInZone("left", s.lastActive, s.visiblePanels) !== null,
  );
  return (
    <div className={"mohen-edit-shell" + (expanded ? " nav-expanded" : "")}>
      <aside className="mh-editor-nav">
        <button
          className="mh-nav-rail-btn"
          aria-label={expanded ? "收起导航" : "展开导航"}
          title={expanded ? "收起导航" : "展开导航"}
          onClick={() => setExpanded(!expanded)}
        >
          <SidebarSimple size={19} />
          {expanded && <span>WORKSPACE</span>}
        </button>
        <button className="mh-editor-logo" title="回首页" onClick={() => void navigate("#home")}>
          <WorkMark />
          {expanded && (
            <strong>
              MoHen <span>Studio</span>
            </strong>
          )}
        </button>
        {expanded && (
          <div className="mh-rail-search">
            <MagnifyingGlass size={15} />
            <input
              placeholder="搜索项目"
              aria-label="搜索工作台项目"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        )}
        <div className="mh-editor-links">
          {(
            [
              ["#home", "首页", House],
              ["#home/inspiration", "灵感", Sparkle],
              ["#home/tools", "自定义", Plugs],
            ] as const
          ).map(([hash, label, Icon]) => (
            <button key={hash} title={label} aria-label={label} onClick={() => void navigate(hash)}>
              <Icon size={19} />
              {expanded && <span>{label}</span>}
            </button>
          ))}
          <button
            title="项目"
            aria-label="项目列表"
            className="on"
            onClick={() => setExpanded(!expanded)}
          >
            <FolderOpen size={19} />
            {expanded && <span>项目</span>}
          </button>
          <button
            title="AI 对话"
            aria-label="切换 AI 对话栏"
            className={leftVisible ? "on" : ""}
            onClick={() => {
              const dock = useDockLayoutStore.getState();
              if (leftVisible) dock.setZoneVisible("left", false);
              else dock.activatePanel("mohenChat");
            }}
          >
            <ChatCircleDots size={19} />
            {expanded && <span>AI 对话</span>}
          </button>
        </div>
        {expanded && (
          <div className="mh-editor-projects">
            <small>我的项目</small>
            {projects
              .filter((p) => (p.title ?? p.id).toLowerCase().includes(search.toLowerCase()))
              .map((p) => (
                <button
                  key={p.id}
                  className={p.id === projectId ? "active" : ""}
                  onClick={() => void navigate(buildProjectHash(p.id), p.id)}
                >
                  <FolderOpen size={15} />
                  <span>{projectDisplayName(p.id, p.title)}</span>
                </button>
              ))}
          </div>
        )}
        <div className="mh-nav-profile">
          <span>M</span>
          {expanded && (
            <div>
              MoHen 工作空间<small>原生 HyperFrames</small>
            </div>
          )}
        </div>
      </aside>
      <main className="mh-editor-main">{children}</main>
    </div>
  );
}
const steps = ["稿件与配音", "导演与分镜", "全篇简样", "分段精修", "成片验收"] as const;
export function MohenStageBar() {
  const { projectId } = useStudioShellContext();
  const key = "mohen.stage.v1." + projectId;
  const [stage, setStage] = useState(() => {
    try {
      const n = localStorage.getItem(key);
      return n !== null && Number(n) >= 0 && Number(n) < steps.length
        ? Number(n)
        : projectId === "mohen-demo" || projectId === "mohen-v10-visual-reference"
          ? 3
          : 0;
    } catch {
      return 0;
    }
  });
  function change(i: number) {
    setStage(i);
    try {
      localStorage.setItem(key, String(i));
    } catch {
      /* optional */
    }
  }
  return (
    <nav className="mh-stage-bar" aria-label="制作阶段">
      <span className="mh-stage-label">制作流程</span>
      {steps.map((label, i) => (
        <div key={label} className="mh-step-wrap">
          {i > 0 && <CaretRight size={11} className="mh-step-sep" />}
          <button
            className={"mh-step" + (i === stage ? " active" : "")}
            title="手动标记当前制作阶段"
            aria-current={i === stage ? "step" : undefined}
            onClick={() => change(i)}
          >
            <span>{i + 1}</span>
            {label}
          </button>
        </div>
      ))}
      <span className="mh-stage-state">
        <i /> {steps[stage]} · 手动阶段
      </span>
    </nav>
  );
}
const rightItems = [
  ["assets", "素材", Image],
  ["design", "属性", SlidersHorizontal],
  ["mohenCaptions", "字幕", Subtitles],
  ["layers", "图层", Stack],
  ["renders", "导出", FilmSlate],
  ["variables", "变量", BracketsCurly],
  ["motionBlur", "动效", Aperture],
] as const;
export function MohenRightRail() {
  const current = useDockLayoutStore((s) =>
    visiblePanelInZone("right", s.lastActive, s.visiblePanels),
  );
  const actions = useDockLayoutStore.getState();
  return (
    <aside className="mh-right-rail" aria-label="右侧工具栏">
      <button
        className="mh-right-toggle"
        title={current ? "收起右栏" : "展开右栏"}
        aria-label={current ? "收起右栏" : "展开右栏"}
        onClick={() => {
          if (current) actions.setZoneVisible("right", false);
          else actions.activatePanel("assets");
        }}
      >
        <PanelIcon size={18} />
      </button>
      {rightItems.map(([id, label, Icon]) => (
        <button
          key={id}
          className={current === id ? "active" : ""}
          title={label}
          aria-label={"打开" + label}
          aria-pressed={current === id}
          onClick={() => actions.activatePanel(id as PanelId)}
        >
          <Icon size={19} />
          <span>{label}</span>
        </button>
      ))}
    </aside>
  );
}

export function projectDisplayName(id: string, title?: string) {
  return id === "mohen-v10-visual-reference"
    ? "工作流该瘦身了 · V10"
    : id === "mohen-demo"
      ? "原生编辑验证"
      : (title ?? id);
}
