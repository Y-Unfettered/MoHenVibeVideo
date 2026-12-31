import { createContext, useCallback, useEffect, useRef, useState } from "react";
import {
  CaretDown,
  CaretRight,
  ChatCircleDots,
  Check,
  FolderOpen,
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
import "./mohen-v12-1-navigation.css";

export type MohenNavSection = "home" | "inspiration" | "tools" | "workspace";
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
  onSectionChange: (section: Exclude<MohenNavSection, "workspace">) => void;
  onCreateProject: () => void;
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
export function MohenWorkspaceNavigation({
  section,
  projects,
  collapsed,
  onCollapsedChange,
  query,
  onQueryChange,
  onSectionChange,
  onCreateProject,
  onChatIntent,
  onRenameChat,
  current,
}: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(current ? [current.projectId] : []),
  );
  const [lists, setLists] = useState<Record<string, ListState>>({});
  const [naming, setNaming] = useState<Naming | null>(null);
  const requests = useRef(new Map<string, number>());
  const searchRef = useRef<HTMLInputElement>(null);
  const searchRequested = useRef(false);

  const projectId = current?.projectId;
  const previousCurrent = useRef(projectId);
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
  useEffect(() => {
    if (collapsed) return;
    for (const id of expanded) {
      if (id !== projectId && !lists[id]) load(id);
    }
  }, [collapsed, expanded, projectId, lists, load]);
  function toggle(id: string) {
    const opening = !expanded.has(id);
    setExpanded((previous) => {
      const next = new Set(previous);
      if (opening) next.add(id);
      else next.delete(id);
      return next;
    });
    if (opening && id !== current?.projectId) load(id);
    if (!opening && naming?.projectId === id) setNaming(null);
  }
  const openSearch = useCallback(() => {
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
    if (!expanded.has(project.id)) {
      setExpanded((previous) => new Set([...previous, project.id]));
      if (project.id !== current?.projectId) load(project.id);
    }
    setNaming({ projectId: project.id, value: chat?.name ?? "", chatId: chat?.id });
  }
  function submitName(project: MohenProject) {
    if (!naming || naming.projectId !== project.id || !naming.value.trim()) return;
    const name = naming.value.trim();
    if (naming.chatId) onRenameChat?.(naming.chatId, name);
    else onChatIntent(project, { kind: "create", name });
    setNaming(null);
  }

  const filter = query.trim().toLowerCase();
  const shown = projects.filter((project) =>
    (projectDisplayName(project.id, project.title) + " " + project.id)
      .toLowerCase()
      .includes(filter),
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
        <div data-mohen-v121="nav-search">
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
      <button
        data-mohen-v121="nav-new"
        title="新建项目"
        aria-label="新建项目"
        onClick={onCreateProject}
      >
        <Plus size={17} />
        {!collapsed && <span>新建项目</span>}
      </button>
      {!collapsed && (
        <>
          <div data-mohen-v121="nav-heading">项目</div>
          <div data-mohen-v121="nav-tree" aria-label="项目与对话">
            {shown.map((project) => {
              const label = projectDisplayName(project.id, project.title);
              const open = expanded.has(project.id);
              const isCurrent = current?.projectId === project.id;
              const list: ListState | undefined = isCurrent
                ? current.loading
                  ? "loading"
                  : { source: "local", chats: current.chats }
                : lists[project.id];
              return (
                <div data-mohen-v121="project" key={project.id}>
                  <div
                    data-mohen-v121="project-row"
                    data-mohen-current={isCurrent ? "true" : undefined}
                  >
                    <button
                      data-mohen-v121="project-folder"
                      title={label}
                      aria-label={(open ? "收起对话：" : "展开对话：") + label}
                      aria-expanded={open}
                      onClick={() => toggle(project.id)}
                    >
                      {open ? <CaretDown size={13} /> : <CaretRight size={13} />}
                      <FolderOpen size={15} />
                      <span>{label}</span>
                    </button>
                    <button
                      data-mohen-v121="project-add"
                      title="项目内新增对话"
                      aria-label={"新对话：" + label}
                      onClick={() => startNaming(project)}
                    >
                      <Plus size={15} />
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
                          {list.chats.map((chat) => (
                            <div data-mohen-v121="chat-row" key={chat.id}>
                              <button
                                data-mohen-v121="chat-open"
                                title={chat.name}
                                aria-label={"打开对话：" + chat.name}
                                aria-current={
                                  isCurrent && current.active === chat.id ? "true" : undefined
                                }
                                onClick={() =>
                                  onChatIntent(project, { kind: "select", chatId: chat.id })
                                }
                              >
                                <ChatCircleDots size={15} />
                                <span>{chat.name}</span>
                              </button>
                              {isCurrent && onRenameChat && (
                                <button
                                  data-mohen-v121="chat-rename"
                                  title="重命名对话"
                                  aria-label={"重命名对话：" + chat.name}
                                  onClick={() => startNaming(project, chat)}
                                >
                                  <PencilSimple size={13} />
                                </button>
                              )}
                            </div>
                          ))}
                          {list.chats.length === 0 && <small>暂无已保存对话</small>}
                        </>
                      )}
                      {naming?.projectId === project.id && (
                        <form
                          data-mohen-v121="chat-name-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            submitName(project);
                          }}
                        >
                          <input
                            autoFocus
                            aria-label={naming.chatId ? "重命名对话名称" : "新对话名称"}
                            placeholder={naming.chatId ? "修改名称" : "例如：第三段 · 动效优化"}
                            value={naming.value}
                            onChange={(event) =>
                              setNaming({ ...naming, value: event.target.value })
                            }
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
                            disabled={!naming.value.trim()}
                          >
                            <Check size={15} />
                          </button>
                          <button type="button" aria-label="取消" onClick={() => setNaming(null)}>
                            <X size={14} />
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {!shown.length && <small>{filter ? "没有匹配的项目" : "暂无项目"}</small>}
          </div>
        </>
      )}
      <div data-mohen-v121="nav-foot">
        <span data-mohen-v121="nav-avatar">M</span>
        {!collapsed && (
          <div>
            MoHen 工作空间<small>HyperFrames · 本地创作</small>
          </div>
        )}
      </div>
    </aside>
  );
}
