import { useEffect, useRef, useState, type ReactNode } from "react";
import {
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
import { buildProjectHash, parseProjectIdFromHash } from "../utils/projectRouting";
import { stopScreenRecording, startAutoRecordingOnOpen } from "./mohenRecording";

import {
  MohenProjectTitleContext,
  MohenWorkspaceNavigation,
  WorkMark,
} from "./MohenWorkspaceNavigation";
import {
  applyLoadedHomeChatIntent,
  projectDisplayName,
  renameLoadedHomeChat,
  setHomeChatIntent,
  summaries,
  takeHomeChatIntent,
  type HomeChatIntent,
  type MohenProject,
} from "./mohenHomeChatNavigation";
import { MOHEN_EVENT, readMohenWorkspace } from "./mohenReferences";
import { useMohenWorkspaceStatus } from "./mohenWorkspacePersistence";

export { WorkMark };
export { projectDisplayName } from "./mohenHomeChatNavigation";

export function MohenEditorFrame({ children }: { children: ReactNode }) {
  const { projectId, waitForPendingDomEditSaves, showToast } = useStudioShellContext();
  const [expanded, setExpanded] = useState(false);
  const [projects, setProjects] = useState<MohenProject[]>([]);
  const [search, setSearch] = useState("");
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const [localIntent, setLocalIntent] = useState<{
    project: string;
    intent: HomeChatIntent;
  } | null>(null);
  const navigating = useRef(false);
  const syncStatus = useMohenWorkspaceStatus(projectId);
  useEffect(() => {
    setLocalIntent((current) => (current?.project === projectId ? current : null));
  }, [projectId]);

  // Keep navigation aware of draft, rename, creation and active chat changes
  // even while the Dock chat panel is hidden or unmounted.
  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<{ project?: string }>).detail?.project === projectId) {
        setWorkspaceVersion((version) => version + 1);
      }
    };
    window.addEventListener(MOHEN_EVENT, refresh);
    return () => window.removeEventListener(MOHEN_EVENT, refresh);
  }, [projectId]);
  useEffect(() => {
    let live = true;
    studioApiFetch("/api/projects")
      .then((response) => {
        if (!response.ok) throw new Error("无法读取项目列表");
        return response.json();
      })
      .then((data) => {
        if (live) setProjects(Array.isArray(data.projects) ? data.projects : []);
      })
      .catch(() => {
        // Keep the current editor project available if listing fails.
        if (live) showToast("无法读取其他项目，当前工程仍可操作。", "error");
      });
    return () => {
      live = false;
    };
  }, [projectId, showToast]);

  // Cross-project intent is consumed at the frame, not by the Dock panel. Wait
  // for the persistence effect to load the target project's file and defer one
  // turn to avoid consuming a stale "saved" state from a prior mount.
  useEffect(() => {
    if (syncStatus === "loading" || syncStatus === "saving") return;
    const timer = window.setTimeout(() => {
      if (parseProjectIdFromHash(window.location.hash) !== projectId) return;
      // Consume the incoming route intent even if a newer same-project click
      // supersedes it. Otherwise a second timer could revert the user's latest
      // explicit conversation selection after the local request is cleared.
      const incoming = takeHomeChatIntent(projectId);
      const intent = localIntent?.project === projectId ? localIntent.intent : incoming;
      if (!intent) return;
      if (localIntent?.project === projectId) setLocalIntent(null);
      if (syncStatus === "conflict") {
        showToast("工程对话存在保存冲突，请先处理后再切换。", "error");
        return;
      }
      const result = applyLoadedHomeChatIntent(projectId, intent);
      if (result === "missing") {
        showToast("未找到该对话，请展开项目刷新选择。", "info");
      } else if (result === "error") {
        showToast("无法保存对话选择，请检查浏览器本地存储。", "error");
      } else {
        // Open or reveal the actual chat group; native Window can also recover
        // any panel. No route changes, no player seek, no editing-state reset.
        useDockLayoutStore.getState().activatePanel("mohenChat");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [projectId, syncStatus, localIntent, showToast]);

  async function navigate(hash: string, project?: string, intent?: HomeChatIntent) {
    if (project === projectId || navigating.current) return;
    navigating.current = true;
    try {
      await waitForPendingDomEditSaves();
      if (!setHomeChatIntent(project ?? "", intent) && intent) {
        showToast("无法传递对话选择，请检查浏览器会话存储后重试。", "error");
        return;
      }
      setLocalIntent(null);
      stopScreenRecording();
      if (project) startAutoRecordingOnOpen(project);
      window.location.hash = hash;
    } catch {
      showToast("当前工程尚未完成保存，暂未切换项目。", "error");
    } finally {
      navigating.current = false;
    }
  }
  function selectChat(project: MohenProject, intent: HomeChatIntent) {
    if (project.id !== projectId) {
      void navigate(buildProjectHash(project.id), project.id, intent);
      return;
    }
    // A local chat request does not need session storage or navigation.
    setLocalIntent({ project: projectId, intent });
  }
  function renameChat(chatId: string, name: string) {
    if (syncStatus === "loading" || syncStatus === "conflict") {
      showToast("工程对话暂不可编辑，请等待读取或处理保存冲突。", "info");
      return;
    }
    if (!renameLoadedHomeChat(projectId, chatId, name)) showToast("对话名称保存失败。", "error");
  }

  // workspaceVersion is a render subscription to the project-specific storage.
  // Read only the active project's summary; other project files are lazy loaded
  // by the shared navigation. Loading never exposes a stale provisional chat.
  void workspaceVersion;
  const workspace = syncStatus === "loading" ? null : readMohenWorkspace(projectId);
  const navigationProjects = projects.some((project) => project.id === projectId)
    ? projects
    : [{ id: projectId }, ...projects];

  return (
    <div data-mohen-v121-shell className={"mohen-edit-shell" + (expanded ? " nav-expanded" : "")}>
      <MohenWorkspaceNavigation
        section="workspace"
        projects={navigationProjects}
        collapsed={!expanded}
        onCollapsedChange={(value) => setExpanded(!value)}
        query={search}
        onQueryChange={setSearch}
        onSectionChange={(value) => void navigate(value === "home" ? "#home" : "#home/" + value)}
        onCreateProject={() => void navigate("#home/new")}
        onChatIntent={selectChat}
        onRenameChat={renameChat}
        current={{
          projectId,
          active: workspace?.active ?? null,
          chats: workspace ? summaries(workspace) : [],
          loading: syncStatus === "loading",
        }}
      />
      <main className="mh-editor-main">
        <MohenProjectTitleContext.Provider
          value={projectDisplayName(
            projectId,
            projects.find((project) => project.id === projectId)?.title,
          )}
        >
          {children}
        </MohenProjectTitleContext.Provider>
      </main>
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
