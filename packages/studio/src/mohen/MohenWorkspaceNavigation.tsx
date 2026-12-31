import { menuClasses } from "../components/ui/menuStyle";
import { createContext, useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowsDownUp,
  ArrowUp,
  ArrowDown,
  PushPin,
  Tag,
  Trash,
  CaretDown,
  CaretRight,
  ChatCircleDots,
  Check,
  FolderOpen,
  Gear,
  House,
  MagnifyingGlass,
  PencilSimple,
  Plugs,
  Plus,
  SidebarSimple,
  Sparkle,
  X,
} from "@phosphor-icons/react";
import {
  loadHomeChats,
  projectDisplayName,
  type HomeChatIntent,
  type HomeChatList,
  type MohenProject,
} from "./mohenHomeChatNavigation";
import {
  type ManagedProject,
  type NavigationSnapshot,
  type NavigationMutation,
  readProjectNavigation,
  mutateProjectNavigation,
  revealProject,
  renameRemoteChat,
} from "./mohenProjectNavigationClient";
import { MohenGlobalAgentSettings } from "./MohenAgentComposer";
import "./mohen-v12-1-navigation.css";

export type MohenNavSection = "home" | "inspiration" | "tools" | "chat" | "projects" | "workspace";
type CurrentChatList = {
  projectId: string;
  active: string | null;
  chats: HomeChatList["chats"];
  loading?: boolean;
};
export const MohenProjectTitleContext = createContext<string | null>(null);
const NAV_COLLAPSED_KEY = "mohen.global-navigation.collapsed.v1";

/** A single preference across Home and the editor, independent of project data.
 * Fresh sessions show the V10 project tree. Existing user choices stay put. */
export function useMohenNavigationCollapsed() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(NAV_COLLAPSED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const update = useCallback((value: boolean) => {
    setCollapsed(value);
    try {
      localStorage.setItem(NAV_COLLAPSED_KEY, String(value));
    } catch {
      // Navigation can still be toggled when storage is unavailable.
    }
  }, []);
  return [collapsed, update] as const;
}

type ListState = HomeChatList | "loading" | "error";
const PROJECT_NAVIGATION_EVENT = "mohen:project-navigation-changed";
const PROJECT_FLYOUT_OPEN_DELAY = 280;
const PROJECT_FLYOUT_CLOSE_DELAY = 260;
type FlyoutPosition = { left: number; top: number };

function ChatCirclePlus({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M11.5 3.7H4.2A2.5 2.5 0 0 0 1.7 6.2v7a2.5 2.5 0 0 0 2.5 2.5v2l3.1-2H14A2.5 2.5 0 0 0 16.5 13.2v-3" />
      <path d="M15.7 1.7v6.2m-3.1-3.1h6.2" />
    </svg>
  );
}
export function WorkMark() {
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

interface Props {
  section: MohenNavSection;
  projects: MohenProject[];
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onSectionChange: (section: Exclude<MohenNavSection, "workspace" | "projects">) => void;
  onOpenProjects?: () => void;
  onCreateProject: () => void;
  onNewChat?: (project?: MohenProject) => void;
  onProjectsChange?: (projects: MohenProject[]) => void;
  onChatIntent: (project: MohenProject, intent: HomeChatIntent) => void;
  onRenameChat?: (chatId: string, name: string) => void;
  current?: CurrentChatList;
}

const sections = [
  ["home", "首页", House],
  ["inspiration", "灵感", Sparkle],
  ["tools", "自定义", Plugs],
] as const;
type Naming = { projectId: string; value: string; chatId?: string };
type Menu = {
  kind: "sort" | "new" | "project" | "group";
  x: number;
  y: number;
  project?: MohenProject;
};
type ManagerDialog = {
  kind: "rename" | "createGroup" | "trash";
  project?: MohenProject;
  value: string;
};
function managementName(project: MohenProject) {
  return project.title && project.title !== project.id
    ? project.title
    : projectDisplayName(project.id, project.title);
}
function managed(project: MohenProject, snapshot: NavigationSnapshot | null): ManagedProject {
  const found = snapshot?.projects.find((p) => p.id === project.id);
  return (
    found ?? {
      ...project,
      updatedAt:
        typeof (project as Partial<ManagedProject>).updatedAt === "number"
          ? (project as ManagedProject).updatedAt
          : 0,
      order:
        typeof (project as Partial<ManagedProject>).order === "number"
          ? (project as ManagedProject).order
          : Number.MAX_SAFE_INTEGER,
      pinned: (project as Partial<ManagedProject>).pinned ?? false,
      groupId: (project as Partial<ManagedProject>).groupId ?? null,
    }
  );
}
export function MohenWorkspaceNavigation({
  section,
  projects,
  collapsed,
  onCollapsedChange,
  query,
  onQueryChange,
  onSectionChange,
  onOpenProjects,
  onCreateProject,
  onNewChat,
  onProjectsChange,
  onChatIntent,
  onRenameChat,
  current,
}: Props) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(current ? [current.projectId] : []),
  );
  const [hoverExpanded, setHoverExpanded] = useState<Set<string>>(new Set());
  const hoverSeeded = useRef(false);
  const [flyout, setFlyout] = useState<FlyoutPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const pointerOnTrigger = useRef(false);
  const pointerOnFlyout = useRef(false);
  const keyboardFlyout = useRef(false);
  const focusFlyout = useRef(false);
  const [lists, setLists] = useState<Record<string, ListState>>({});
  const [naming, setNaming] = useState<Naming | null>(null);
  const [treeOpen, setTreeOpen] = useState(true);
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());
  const [snapshot, setSnapshot] = useState<NavigationSnapshot | null>(null);
  const [managementError, setManagementError] = useState("");
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuAnchor = useRef<HTMLElement | null>(null);
  const [dialog, setDialog] = useState<ManagerDialog | null>(null);
  const dragId = useRef<string | null>(null);
  const overlayActive = useRef(false);
  overlayActive.current = Boolean(menu || dialog);
  const clearFlyoutTimers = useCallback(() => {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current);
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    openTimer.current = null;
    closeTimer.current = null;
  }, []);
  const closeFlyout = useCallback(() => {
    clearFlyoutTimers();
    setFlyout(null);
    pointerOnFlyout.current = false;
    keyboardFlyout.current = false;
    focusFlyout.current = false;
  }, [clearFlyoutTimers]);
  const flyoutPosition = useCallback((): FlyoutPosition | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const anchor = trigger.getBoundingClientRect();
    const railElement = trigger.closest("aside");
    const rail = railElement?.getBoundingClientRect();
    const headerBottom = railElement
      ?.closest("[data-mohen-v121-shell]")
      ?.querySelector(".mohen-home-top")
      ?.getBoundingClientRect().bottom;
    return {
      left: Math.max(0, Math.min((rail?.right ?? anchor.right) + 3, window.innerWidth - 126)),
      // Match the main breadcrumb rather than the icon. The preview is a
      // full-height side panel; even a short viewport retains room to scroll.
      top: Math.max(6, Math.min(headerBottom || 58, window.innerHeight - 110)),
    };
  }, []);
  const showFlyout = useCallback(
    (keyboard = false) => {
      clearFlyoutTimers();
      if (!collapsed) return;
      const position = flyoutPosition();
      if (!position) return;
      keyboardFlyout.current = keyboard;
      focusFlyout.current = keyboard;
      setFlyout(position);
    },
    [collapsed, clearFlyoutTimers, flyoutPosition],
  );
  const scheduleClose = useCallback(() => {
    clearFlyoutTimers();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      const active = document.activeElement;
      const focusedInside = flyoutRef.current?.contains(active);
      // A deliberate keyboard session and an active inline text edit stay
      // usable when a pointer leaves. Ordinary mouse clicks do not hold open.
      const holdFocus =
        focusedInside &&
        (keyboardFlyout.current ||
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement);
      if (
        !pointerOnTrigger.current &&
        !pointerOnFlyout.current &&
        !overlayActive.current &&
        !holdFocus
      ) {
        closeFlyout();
        setNaming(null);
      }
    }, PROJECT_FLYOUT_CLOSE_DELAY);
  }, [clearFlyoutTimers, closeFlyout]);
  function enterTrigger() {
    pointerOnTrigger.current = true;
    clearFlyoutTimers();
    if (!flyout)
      openTimer.current = window.setTimeout(() => {
        openTimer.current = null;
        if (pointerOnTrigger.current) showFlyout();
      }, PROJECT_FLYOUT_OPEN_DELAY);
  }
  function leaveTrigger() {
    pointerOnTrigger.current = false;
    scheduleClose();
  }
  function navigateProjects() {
    closeFlyout();
    setMenu(null);
    if (onOpenProjects) onOpenProjects();
    else {
      setTreeOpen(true);
      onCollapsedChange(false);
    }
  }
  useEffect(() => {
    if (!collapsed) closeFlyout();
  }, [collapsed, closeFlyout]);
  useEffect(() => () => clearFlyoutTimers(), [clearFlyoutTimers]);
  useEffect(() => {
    if (!flyout) return;
    if (focusFlyout.current) {
      focusFlyout.current = false;
      (
        flyoutRef.current?.querySelector<HTMLButtonElement>('[data-mohen-v121="project-folder"]') ??
        flyoutRef.current?.querySelector<HTMLButtonElement>("button")
      )?.focus();
    }
  }, [flyout]);
  useEffect(() => {
    if (!flyout) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !flyoutRef.current?.contains(target) &&
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target) &&
        !dialog
      ) {
        closeFlyout();
        setNaming(null);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || overlayActive.current || event.defaultPrevented) return;
      event.preventDefault();
      const focused = flyoutRef.current?.contains(document.activeElement);
      closeFlyout();
      setNaming(null);
      if (focused) triggerRef.current?.focus();
    };
    const resize = () => {
      const position = flyoutPosition();
      if (position) setFlyout(position);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", resize);
    };
  }, [flyout, dialog, closeFlyout, flyoutPosition]);
  useEffect(() => {
    // A menu/dialog is part of the flyout session even though it is portalled.
    // On dismissal give the pointer a grace period to return to the panel.
    if (flyout && !menu && !dialog && !pointerOnTrigger.current && !pointerOnFlyout.current)
      scheduleClose();
  }, [flyout, menu, dialog, scheduleClose]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const requests = useRef(new Map<string, number>());
  const managementEnabled = Boolean(onProjectsChange);
  const navigationEpoch = useRef(0);
  const projectKey = JSON.stringify(projects.map((project) => project.id));
  const readSnapshot = useCallback(() => {
    if (!managementEnabled) return;
    let live = true;
    const epoch = ++navigationEpoch.current;
    void readProjectNavigation()
      .then((value) => {
        if (live && mounted.current && epoch === navigationEpoch.current && !busyRef.current) {
          setSnapshot(value);
          setManagementError("");
        }
      })
      .catch((error) => {
        if (live && mounted.current && epoch === navigationEpoch.current && !busyRef.current)
          setManagementError(error instanceof Error ? error.message : "无法读取项目管理信息。");
      });
    return () => {
      live = false;
    };
  }, [managementEnabled]);
  useEffect(() => readSnapshot(), [readSnapshot, projectKey, current?.projectId]);
  useEffect(() => {
    let cancelRead: (() => void) | undefined;
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ source?: string }>).detail?.source === "navigation") return;
      cancelRead?.();
      cancelRead = readSnapshot();
    };
    window.addEventListener(PROJECT_NAVIGATION_EVENT, changed);
    return () => {
      cancelRead?.();
      window.removeEventListener(PROJECT_NAVIGATION_EVENT, changed);
    };
  }, [readSnapshot]);
  useEffect(() => {
    if (!menu) return;
    const closeOutside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    };
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const closeKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu(null);
        menuAnchor.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeKey);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeKey);
    };
  }, [menu]);
  useEffect(() => {
    if (collapsed) setMenu(null);
  }, [collapsed]);
  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  function recycleBlocker(id: string): string | null {
    if (current?.projectId === id)
      return "当前工程正在打开，请先保存并返回首页，再移到电脑回收站。";
    if (snapshot?.recycleMode !== "system")
      return "当前工作台服务不支持系统回收站，请更新并重启工作台后重试。不会删除项目。";
    return null;
  }
  async function perform(operation: NavigationMutation): Promise<boolean> {
    if (!managementEnabled || busyRef.current) return false;
    if (operation.type === "trash") {
      const message = recycleBlocker(operation.id);
      if (!operation.trashed || message) {
        setManagementError(message ?? "请在电脑的回收站中还原项目。");
        return false;
      }
    }
    busyRef.current = true;
    ++navigationEpoch.current;
    setBusy(true);
    setManagementError("");
    try {
      const value = await mutateProjectNavigation(operation);
      if (mounted.current) {
        setSnapshot(value);
        onProjectsChange?.(value.projects);
        window.dispatchEvent(
          new CustomEvent(PROJECT_NAVIGATION_EVENT, { detail: { source: "navigation" } }),
        );
      }
      return true;
    } catch (error) {
      if (mounted.current)
        setManagementError(error instanceof Error ? error.message : "项目操作失败。");
      return false;
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function reveal(project: MohenProject) {
    setMenu(null);
    setManagementError("");
    try {
      const result = await revealProject(project.id);
      if (mounted.current)
        setNotice({
          text:
            result.foreground === false
              ? "项目文件夹已打开或显示，Windows 未允许切到前台，请在任务栏选择资源管理器。"
              : result.foreground === true
                ? "已打开项目文件夹。"
                : "已向系统请求打开项目文件夹。",
          error: false,
        });
    } catch (error) {
      if (mounted.current) {
        const message = error instanceof Error ? error.message : "打开文件夹失败。";
        setManagementError(message);
        setNotice({ text: message, error: true });
      }
    }
  }
  function openMenu(event: MouseEvent, kind: Menu["kind"], project?: MohenProject) {
    event.preventDefault();
    event.stopPropagation();
    menuAnchor.current = event.currentTarget as HTMLElement;
    const rect = event.currentTarget.getBoundingClientRect();
    // Menus are portalled outside the clipped/scrolling navigation; clamp them
    // to the viewport (large right-click menus may open above the pointer).
    const width = 220;
    const height = kind === "project" ? 335 : kind === "group" ? 240 : 105;
    const x = Math.max(
      6,
      Math.min(
        event.type === "contextmenu" ? event.clientX : rect.left,
        window.innerWidth - width - 6,
      ),
    );
    const anchorY = event.type === "contextmenu" ? event.clientY : rect.bottom + 3;
    setMenu({
      kind,
      x,
      y: Math.max(6, Math.min(anchorY, window.innerHeight - height - 6)),
      project,
    });
  }
  function openProjectMenuFromKeyboard(element: HTMLElement, project: MohenProject) {
    menuAnchor.current = element;
    const rect = element.getBoundingClientRect();
    setMenu({
      kind: "project",
      project,
      x: Math.max(6, Math.min(rect.left, window.innerWidth - 226)),
      y: Math.max(6, Math.min(rect.bottom, window.innerHeight - 341)),
    });
  }
  const searchRef = useRef<HTMLInputElement>(null);
  const searchRequested = useRef(false);

  const projectId = current?.projectId;
  const previousCurrent = useRef(projectId);
  const currentProjectRef = useRef(projectId);
  currentProjectRef.current = projectId;
  useEffect(() => {
    const previousId = previousCurrent.current;
    previousCurrent.current = projectId;
    if (projectId) setExpanded((previous) => new Set([...previous, projectId]));
    // Once the previous current project becomes a remote folder, its cached
    // summary may predate edits made in the live editor. Invalidate it instead
    // of retaining a permanent loading state or stale names.
    if (previousId && previousId !== projectId) {
      requests.current.set(previousId, (requests.current.get(previousId) ?? 0) + 1);
      setLists((previous) => {
        const next = { ...previous };
        delete next[previousId];
        return next;
      });
      setNaming((previous) => (previous?.projectId === previousId ? null : previous));
    }
  }, [projectId]);

  const load = useCallback((id: string) => {
    const request = (requests.current.get(id) ?? 0) + 1;
    requests.current.set(id, request);
    setLists((previous) => ({ ...previous, [id]: "loading" }));
    void loadHomeChats(id)
      .then((value) => {
        if (requests.current.get(id) === request)
          setLists((previous) => ({ ...previous, [id]: value }));
      })
      .catch(() => {
        if (requests.current.get(id) === request)
          setLists((previous) => ({ ...previous, [id]: "error" }));
      });
  }, []);
  const activeExpanded = flyout && collapsed ? hoverExpanded : expanded;
  const setActiveExpanded = flyout && collapsed ? setHoverExpanded : setExpanded;
  useEffect(() => {
    if (collapsed && !flyout) return;
    for (const id of activeExpanded) {
      if (id !== projectId && !lists[id]) load(id);
    }
  }, [collapsed, flyout, activeExpanded, projectId, lists, load]);
  function toggle(id: string) {
    const opening = !activeExpanded.has(id);
    setActiveExpanded((previous) => {
      const next = new Set(previous);
      if (opening) next.add(id);
      else next.delete(id);
      return next;
    });
    if (opening && id !== current?.projectId) load(id);
    if (!opening && naming?.projectId === id) setNaming(null);
  }
  const openSearch = useCallback(() => {
    setTreeOpen(true);
    if (searchRef.current) searchRef.current.focus();
    else {
      searchRequested.current = true;
      onCollapsedChange(false);
    }
  }, [onCollapsedChange]);
  useEffect(() => {
    if (!collapsed && searchRequested.current) {
      searchRequested.current = false;
      searchRef.current?.focus();
    }
  }, [collapsed]);
  useEffect(() => {
    // Project search owns Ctrl+K only on the home surface. Native editor Ctrl+K
    // remains the assets shortcut and is not intercepted by the navigation.
    if (section === "workspace") return;
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [section, openSearch]);
  function startNaming(project: MohenProject, chat?: { id: string; name: string }) {
    if (!activeExpanded.has(project.id)) {
      setActiveExpanded((previous) => new Set([...previous, project.id]));
      if (project.id !== current?.projectId) load(project.id);
    }
    setNaming({ projectId: project.id, value: chat?.name ?? "", chatId: chat?.id });
  }
  function startNewChat(project: MohenProject) {
    if (onNewChat) {
      closeFlyout();
      onNewChat(project);
    } else startNaming(project);
  }
  async function submitName(project: MohenProject) {
    if (!naming || naming.projectId !== project.id || !naming.value.trim()) return;
    const name = naming.value.trim();
    if (naming.chatId) {
      if (project.id === current?.projectId && onRenameChat) onRenameChat(naming.chatId, name);
      else {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        setManagementError("");
        try {
          const chatId = naming.chatId;
          const list = await renameRemoteChat(
            project.id,
            chatId,
            name,
            () => currentProjectRef.current !== project.id,
          );
          if (mounted.current) {
            requests.current.set(project.id, (requests.current.get(project.id) ?? 0) + 1);
            setLists((previous) => ({ ...previous, [project.id]: list }));
          }
        } catch (error) {
          if (mounted.current)
            setManagementError(error instanceof Error ? error.message : "对话名称保存失败。");
          return;
        } finally {
          busyRef.current = false;
          if (mounted.current) setBusy(false);
        }
      }
    } else {
      closeFlyout();
      onChatIntent(project, { kind: "create", name });
    }
    if (mounted.current) setNaming(null);
  }

  const filter = query.trim().toLowerCase();
  // The server's active list is authoritative: projects removed by the OS
  // disappear from it. No application-side recycle group or tombstone.
  const available = projects;
  const enriched = available.map((p) => managed(p, snapshot));
  const ranking = (a: ManagedProject, b: ManagedProject) =>
    Number(b.pinned) - Number(a.pinned) ||
    (snapshot?.sort === "manual" ? a.order - b.order : b.updatedAt - a.updatedAt) ||
    managementName(a).localeCompare(managementName(b), "zh-CN");
  const allOrdered = [...enriched].sort(ranking);
  const shown = allOrdered.filter((project) =>
    (managementName(project) + " " + project.id).toLowerCase().includes(filter),
  );
  const groups = snapshot?.groups ?? [];
  const knownGroups = new Set(groups.map((group) => group.id));
  const ungrouped = shown.filter(
    (project) => !project.groupId || !knownGroups.has(project.groupId),
  );
  const firstVisibleProject =
    ungrouped[0] ?? shown.find((project) => project.groupId && !closedGroups.has(project.groupId));
  const firstVisibleId = firstVisibleProject?.id;
  useEffect(() => {
    if (!flyout || !firstVisibleId || hoverSeeded.current) return;
    hoverSeeded.current = true;
    // The first real project is useful immediately. Other summaries are
    // fetched only as the user expands their folders.
    setHoverExpanded(new Set([firstVisibleId]));
  }, [flyout, firstVisibleId]);
  function reorder(sourceId: string, targetId: string) {
    if (snapshot?.sort !== "manual" || sourceId === targetId || filter) return;
    const source = allOrdered.find((p) => p.id === sourceId);
    const target = allOrdered.find((p) => p.id === targetId);
    if (!source || !target || source.groupId !== target.groupId || source.pinned !== target.pinned)
      return;
    const ids = allOrdered.map((p) => p.id);
    const start = ids.indexOf(sourceId);
    const end = ids.indexOf(targetId);
    ids.splice(start, 1);
    ids.splice(end, 0, sourceId);
    void perform({ type: "reorder", ids });
  }
  function move(project: ManagedProject, delta: number) {
    const siblings = allOrdered.filter(
      (p) => p.pinned === project.pinned && p.groupId === project.groupId,
    );
    const index = siblings.findIndex((p) => p.id === project.id);
    const destination = siblings[index + delta];
    if (destination) reorder(project.id, destination.id);
  }
  function renderProject(project: ManagedProject) {
    const label = managementName(project);
    const open = activeExpanded.has(project.id);
    const isCurrent = current?.projectId === project.id;
    const list: ListState | undefined = isCurrent
      ? current.loading
        ? "loading"
        : { source: "local", chats: current.chats }
      : lists[project.id];
    const pins = snapshot?.chatPins[project.id] ?? [];
    const chats =
      list && typeof list !== "string"
        ? [...list.chats].sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)))
        : [];
    return (
      <div data-mohen-v121="project" key={project.id}>
        <div
          data-mohen-v121="project-row"
          data-mohen-current={isCurrent ? "true" : undefined}
          onContextMenu={
            managementEnabled ? (event) => openMenu(event, "project", project) : undefined
          }
          draggable={snapshot?.sort === "manual" && !filter && !busy}
          onDragStart={(event) => {
            dragId.current = project.id;
            event.dataTransfer.setData("text/plain", project.id);
            event.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => {
            dragId.current = null;
          }}
          onDragOver={(event) => {
            if (dragId.current) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (dragId.current) reorder(dragId.current, project.id);
            dragId.current = null;
          }}
        >
          <button
            data-mohen-v121="project-folder"
            title={label}
            aria-label={(open ? "收起对话：" : "展开对话：") + label}
            aria-expanded={open}
            onClick={() => toggle(project.id)}
            onKeyDown={(event) => {
              if (
                managementEnabled &&
                (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
              ) {
                event.preventDefault();
                openProjectMenuFromKeyboard(event.currentTarget, project);
              }
            }}
          >
            <span data-mohen-v121="project-icon">
              <FolderOpen size={16} className="mh-project-folder-icon" />
              {open ? (
                <CaretDown size={13} className="mh-project-caret-icon" />
              ) : (
                <CaretRight size={13} className="mh-project-caret-icon" />
              )}
            </span>
            <span>{label}</span>
            {project.pinned && <PushPin size={12} weight="fill" aria-label="已置顶" />}
          </button>
          <button
            data-mohen-v121="project-add"
            title="项目内新增对话"
            aria-label={"新对话：" + label}
            onClick={() => startNewChat(project)}
          >
            <ChatCirclePlus size={15} />
          </button>
        </div>
        {open && (
          <div data-mohen-v121="project-chats" aria-label={label + "的对话"}>
            {list === "loading" || !list ? (
              <small>读取工程对话…</small>
            ) : list === "error" ? (
              <button onClick={() => load(project.id)}>读取失败 · 重试</button>
            ) : (
              <>
                {!isCurrent && list.source === "local" && <small>本地对话缓存</small>}
                {chats.map((chat) => (
                  <div
                    data-mohen-v121="chat-row"
                    key={chat.id}
                    data-pinned={pins.includes(chat.id) ? "true" : undefined}
                  >
                    <button
                      data-mohen-v121="chat-open"
                      title={chat.name}
                      aria-label={"打开对话：" + chat.name}
                      aria-current={isCurrent && current.active === chat.id ? "true" : undefined}
                      onClick={() => {
                        closeFlyout();
                        onChatIntent(available.find((p) => p.id === project.id) ?? project, {
                          kind: "select",
                          chatId: chat.id,
                        });
                      }}
                    >
                      <ChatCircleDots size={15} />
                      <span>{chat.name}</span>
                    </button>
                    {((isCurrent && onRenameChat) || managementEnabled) && (
                      <button
                        data-mohen-v121="chat-rename"
                        title="重命名对话"
                        aria-label={"重命名对话：" + chat.name}
                        disabled={busy}
                        onClick={() => startNaming(project, chat)}
                      >
                        <PencilSimple size={13} />
                      </button>
                    )}
                    {managementEnabled && (
                      <button
                        data-mohen-v121="chat-pin"
                        title={pins.includes(chat.id) ? "取消置顶" : "置顶"}
                        aria-label={
                          (pins.includes(chat.id) ? "取消置顶对话：" : "置顶对话：") + chat.name
                        }
                        disabled={busy}
                        onClick={() =>
                          void perform({
                            type: "pinChat",
                            id: project.id,
                            chatId: chat.id,
                            pinned: !pins.includes(chat.id),
                          })
                        }
                      >
                        <PushPin size={13} weight={pins.includes(chat.id) ? "fill" : "regular"} />
                      </button>
                    )}
                  </div>
                ))}
                {!chats.length && <small>暂无已保存对话</small>}
              </>
            )}
            {naming?.projectId === project.id && (
              <form
                data-mohen-v121="chat-name-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitName(available.find((p) => p.id === project.id) ?? project);
                }}
              >
                <input
                  autoFocus
                  aria-label={naming.chatId ? "重命名对话名称" : "新对话名称"}
                  placeholder={naming.chatId ? "修改名称" : "例如：第三段 · 动效优化"}
                  value={naming.value}
                  onChange={(event) => setNaming({ ...naming, value: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setNaming(null);
                    }
                  }}
                />
                <button
                  type="submit"
                  aria-label={naming.chatId ? "确认重命名" : "创建对话"}
                  disabled={!naming.value.trim() || busy}
                >
                  <Check size={15} />
                </button>
                <button
                  type="button"
                  aria-label="取消"
                  disabled={busy}
                  onClick={() => setNaming(null)}
                >
                  <X size={14} />
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    );
  }
  const menuProject = menu?.project ? managed(menu.project, snapshot) : null;
  function choose(operation: NavigationMutation) {
    setMenu(null);
    void perform(operation);
  }
  function startDialog(kind: ManagerDialog["kind"], project?: MohenProject) {
    setMenu(null);
    setManagementError("");
    if (kind === "trash" && project) {
      const message = recycleBlocker(project.id);
      if (message) {
        setNotice({ text: message, error: true });
        return;
      }
    }
    setDialog({
      kind,
      project,
      value: kind === "rename" && project ? managementName(project) : "",
    });
  }
  async function submitDialog() {
    if (!dialog) return;
    const value = dialog.value.trim();
    const operation: NavigationMutation | null =
      dialog.kind === "createGroup" && value
        ? { type: "createGroup", name: value }
        : dialog.kind === "rename" && value && dialog.project
          ? { type: "rename", id: dialog.project.id, title: value }
          : dialog.kind === "trash" && dialog.project
            ? { type: "trash", id: dialog.project.id, trashed: true }
            : null;
    if (operation && (await perform(operation))) setDialog(null);
  }
  const overlay =
    menu &&
    createPortal(
      <div
        className={`${menuClasses.panel} mh-project-menu`}
        role="menu"
        ref={menuRef}
        style={{ left: menu.x, top: menu.y }}
      >
        {menu.kind === "sort" && (
          <>
            <button role="menuitem" onClick={() => choose({ type: "sort", sort: "recent" })}>
              最近更新{snapshot?.sort !== "manual" && <Check size={14} />}
            </button>
            <button role="menuitem" onClick={() => choose({ type: "sort", sort: "manual" })}>
              手动排序{snapshot?.sort === "manual" && <Check size={14} />}
            </button>
          </>
        )}
        {menu.kind === "new" && (
          <>
            <button
              role="menuitem"
              onClick={() => {
                setMenu(null);
                closeFlyout();
                onCreateProject();
              }}
            >
              <FolderOpen size={15} />
              新建项目
            </button>
            <button role="menuitem" onClick={() => startDialog("createGroup")}>
              <Tag size={15} />
              新建分组
            </button>
          </>
        )}
        {menu.kind === "project" && menuProject && (
          <>
            <button role="menuitem" onClick={() => startDialog("rename", menuProject)}>
              重命名
            </button>
            <button
              role="menuitem"
              onClick={() =>
                choose({ type: "pin", id: menuProject.id, pinned: !menuProject.pinned })
              }
            >
              {menuProject.pinned ? "取消置顶" : "置顶"}
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setMenu(null);
                startNewChat(menuProject);
              }}
            >
              新建对话
            </button>
            <button role="menuitem" onClick={() => void reveal(menuProject)}>
              在资源管理器中显示
            </button>
            <div className="mh-project-menu-divider" />
            <button role="menuitem" onClick={() => setMenu({ ...menu, kind: "group" })}>
              移到分组
              <CaretRight size={14} />
            </button>
            {snapshot?.sort === "manual" && !filter && (
              <>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    move(menuProject, -1);
                  }}
                >
                  <ArrowUp size={14} />
                  上移
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    move(menuProject, 1);
                  }}
                >
                  <ArrowDown size={14} />
                  下移
                </button>
              </>
            )}
            <div className="mh-project-menu-divider" />
            <button
              role="menuitem"
              className="mh-project-danger"
              onClick={() => startDialog("trash", menuProject)}
            >
              <Trash size={15} /> 移到电脑回收站
            </button>
          </>
        )}
        {menu.kind === "group" && menuProject && (
          <>
            <button role="menuitem" onClick={() => setMenu({ ...menu, kind: "project" })}>
              返回项目菜单
            </button>
            <div className="mh-project-menu-divider" />
            <button
              role="menuitem"
              onClick={() => choose({ type: "group", id: menuProject.id, groupId: null })}
            >
              未分组{!menuProject.groupId && <Check size={14} />}
            </button>
            {groups.map((group) => (
              <button
                role="menuitem"
                key={group.id}
                onClick={() => choose({ type: "group", id: menuProject.id, groupId: group.id })}
              >
                {group.name}
                {menuProject.groupId === group.id && <Check size={14} />}
              </button>
            ))}
          </>
        )}
      </div>,
      document.body,
    );
  const dialogOverlay =
    dialog &&
    createPortal(
      <div
        className="mh-project-dialog-shade"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !busy) setDialog(null);
        }}
      >
        <form
          role="dialog"
          aria-modal="true"
          aria-label={
            dialog.kind === "trash"
              ? "移到电脑回收站"
              : dialog.kind === "rename"
                ? "重命名项目"
                : "新建分组"
          }
          className="mh-project-dialog"
          onSubmit={(event) => {
            event.preventDefault();
            void submitDialog();
          }}
        >
          <h3>
            {dialog.kind === "trash"
              ? "移到电脑回收站"
              : dialog.kind === "rename"
                ? "重命名项目"
                : "新建分组"}
          </h3>
          {dialog.kind === "trash" ? (
            <p>
              将「{managementName(dialog.project!)}
              」的整个项目文件夹移到电脑的系统回收站？这会将它从工作台移除，不会永久删除。可到电脑回收站还原后刷新工作台。
            </p>
          ) : (
            <label>
              {dialog.kind === "rename" ? "项目名称" : "分组名称"}
              <input
                autoFocus
                value={dialog.value}
                maxLength={60}
                onChange={(event) => setDialog({ ...dialog, value: event.target.value })}
              />
            </label>
          )}
          {managementError && <small role="alert">{managementError}</small>}
          <div>
            <button type="button" onClick={() => setDialog(null)} disabled={busy}>
              取消
            </button>
            <button
              type="submit"
              disabled={busy || (dialog.kind !== "trash" && !dialog.value.trim())}
            >
              {dialog.kind === "trash" ? "移到电脑回收站" : "确认"}
            </button>
          </div>
        </form>
      </div>,
      document.body,
    );
  function renderProjectTree(isFlyout = false) {
    return (
      <>
        <div data-mohen-v121="nav-heading">
          {isFlyout ? (
            <button
              data-mohen-v121="nav-heading-toggle"
              aria-label="查看所有项目"
              onClick={navigateProjects}
            >
              所有项目
              <CaretRight size={13} />
            </button>
          ) : (
            <button
              data-mohen-v121="nav-heading-toggle"
              aria-label={treeOpen ? "收起项目列表" : "展开项目列表"}
              aria-expanded={treeOpen}
              onClick={() => setTreeOpen((value) => !value)}
            >
              项目{treeOpen ? <CaretDown size={11} /> : <CaretRight size={11} />}
            </button>
          )}
          {managementEnabled && (
            <div data-mohen-v121="nav-heading-actions">
              <button
                aria-label="项目排序"
                title="项目排序"
                disabled={busy}
                onClick={(event) => openMenu(event, "sort")}
              >
                <ArrowsDownUp size={14} />
              </button>
              <button
                aria-label="新建项目或分组"
                title="新建项目或分组"
                disabled={busy}
                onClick={(event) => openMenu(event, "new")}
              >
                <Plus size={13} />
                新建
              </button>
            </div>
          )}
        </div>
        {managementError && (
          <div data-mohen-v121="nav-error" role="alert">
            {managementError}
            <button aria-label="重新读取项目管理信息" onClick={() => readSnapshot()}>
              重试
            </button>
          </div>
        )}
        {(treeOpen || isFlyout) && (
          <div data-mohen-v121="nav-tree" aria-label="项目与对话">
            {ungrouped.map(renderProject)}
            {groups.map((group) => (
              <div data-mohen-v121="project-group" key={group.id}>
                <button
                  data-mohen-v121="group-toggle"
                  aria-label={
                    (closedGroups.has(group.id) ? "展开分组：" : "收起分组：") + group.name
                  }
                  aria-expanded={!closedGroups.has(group.id)}
                  onClick={() =>
                    setClosedGroups((previous) => {
                      const next = new Set(previous);
                      if (next.has(group.id)) next.delete(group.id);
                      else next.add(group.id);
                      return next;
                    })
                  }
                >
                  {closedGroups.has(group.id) ? <CaretRight size={13} /> : <CaretDown size={13} />}
                  <Tag size={14} />
                  <span>{group.name}</span>
                </button>
                {!closedGroups.has(group.id) && (
                  <div data-mohen-v121="group-projects">
                    {shown.filter((project) => project.groupId === group.id).map(renderProject)}
                  </div>
                )}
              </div>
            ))}
            {!shown.length && <small>{filter ? "没有匹配的项目" : "暂无项目"}</small>}
          </div>
        )}
      </>
    );
  }
  const projectFlyout =
    collapsed &&
    flyout &&
    createPortal(
      <div
        className="mh-project-flyout-root"
        data-mohen-v121-shell
        ref={flyoutRef}
        style={{
          left: flyout.left,
          top: flyout.top,
          bottom: 8,
        }}
        onMouseEnter={() => {
          pointerOnFlyout.current = true;
          keyboardFlyout.current = false;
          clearFlyoutTimers();
        }}
        onMouseLeave={() => {
          pointerOnFlyout.current = false;
          scheduleClose();
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) scheduleClose();
        }}
      >
        <div
          data-mohen-v121="nav"
          data-mohen-project-flyout
          id="mohen-project-flyout"
          role="region"
          aria-label="项目快捷列表"
        >
          {renderProjectTree(true)}
        </div>
      </div>,
      document.body,
    );
  return (
    <aside data-mohen-v121="nav" aria-label="全局导航">
      <button
        type="button"
        data-mohen-v121="nav-toggle"
        aria-label={collapsed ? "展开导航" : "收起导航"}
        title={collapsed ? "展开导航" : "收起导航"}
        aria-expanded={!collapsed}
        onClick={() => onCollapsedChange(!collapsed)}
      >
        <SidebarSimple size={19} />
        {!collapsed && <span>创作空间</span>}
      </button>
      <button
        data-mohen-v121="nav-brand"
        title="回首页"
        aria-label="回首页"
        onClick={() => onSectionChange("home")}
      >
        <WorkMark />
        {!collapsed && (
          <strong>
            MoHen <span>Studio</span>
          </strong>
        )}
      </button>
      {collapsed ? (
        <button
          data-mohen-v121="nav-search-trigger"
          aria-label="搜索项目"
          title="搜索项目"
          onClick={openSearch}
        >
          <MagnifyingGlass size={19} />
        </button>
      ) : (
        <div data-mohen-v121="nav-search" data-panel-search>
          <MagnifyingGlass size={16} />
          <input
            ref={searchRef}
            aria-label="搜索项目"
            placeholder="搜索项目…"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
          />
          {section !== "workspace" && <kbd>Ctrl+K</kbd>}
        </div>
      )}
      <nav data-mohen-v121="nav-links" aria-label="产品页面">
        {sections.map(([id, label, Icon]) => (
          <button
            key={id}
            title={label}
            aria-label={label}
            aria-current={section === id ? "page" : undefined}
            onClick={() => onSectionChange(id)}
          >
            <Icon size={19} />
            {!collapsed && <span>{label}</span>}
          </button>
        ))}
      </nav>
      {collapsed && (
        <button
          data-mohen-v121="nav-projects"
          ref={triggerRef}
          title="所有项目"
          aria-label="项目列表"
          aria-current={section === "projects" ? "page" : undefined}
          aria-expanded={Boolean(flyout)}
          aria-controls={flyout ? "mohen-project-flyout" : undefined}
          onMouseEnter={enterTrigger}
          onMouseLeave={leaveTrigger}
          onClick={navigateProjects}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight" || event.key === "ArrowDown") {
              event.preventDefault();
              showFlyout(true);
            } else if (event.key === "Escape") closeFlyout();
          }}
        >
          <FolderOpen size={19} />
        </button>
      )}
      <button
        data-mohen-v121="nav-new"
        title={onNewChat ? "新建对话" : "新建项目"}
        aria-label={onNewChat ? "新建对话" : "新建项目"}
        onClick={() => (onNewChat ? onNewChat() : onCreateProject())}
      >
        <ChatCirclePlus size={18} />
        {!collapsed && <span>{onNewChat ? "新建对话" : "新建项目"}</span>}
      </button>
      {!collapsed && renderProjectTree()}
      {notice &&
        createPortal(
          <div className="mh-project-operation-notice" role={notice.error ? "alert" : "status"}>
            <span>{notice.text}</span>
            <button type="button" aria-label="关闭项目提示" onClick={() => setNotice(null)}>
              <X size={15} />
            </button>
          </div>,
          document.body,
        )}
      {projectFlyout}
      {overlay}
      {dialogOverlay}
      {settingsOpen && (
        <MohenGlobalAgentSettings
          onClose={() => setSettingsOpen(false)}
          project={current?.projectId}
          chat={current?.active ?? undefined}
        />
      )}
      {collapsed && (
        <button
          data-mohen-v121="nav-settings-collapsed"
          type="button"
          title="设置"
          aria-label="设置"
          onClick={() => setSettingsOpen(true)}
        >
          <Gear size={19} />
        </button>
      )}
      <div data-mohen-v121="nav-foot">
        <span data-mohen-v121="nav-avatar">M</span>
        {!collapsed && (
          <div>
            MoHen 工作空间<small>HyperFrames · 本地创作</small>
          </div>
        )}
        {!collapsed && (
          <button
            data-mohen-v121="nav-settings"
            type="button"
            title="设置"
            aria-label="设置"
            onClick={() => setSettingsOpen(true)}
          >
            <Gear size={17} />
          </button>
        )}
      </div>
    </aside>
  );
}
