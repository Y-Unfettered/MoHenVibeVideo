import { menuClasses } from "../components/ui/menuStyle";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowsDownUp,
  Check,
  DownloadSimple,
  UploadSimple,
  FolderOpen,
  FolderSimple,
  Plus,
  PushPin,
  Star,
  Tag,
} from "@phosphor-icons/react";
import { projectDisplayName, type MohenProject } from "./mohenHomeChatNavigation";
import {
  mutateProjectNavigation,
  readProjectNavigation,
  type ManagedProject,
  type NavigationMutation,
  type NavigationSnapshot,
} from "./mohenProjectNavigationClient";
import { downloadProjectPackage, importProjectPackage } from "./mohenProjectTransferClient";
import "./mohen-all-projects.css";

const NAV_EVENT = "mohen:project-navigation-changed";
type Menu = "sort" | "new" | null;
type Props = {
  projects: MohenProject[];
  favorites: string[];
  query: string;
  onOpenProject: (project: MohenProject) => boolean;
  onCreateProject: () => void;
  onFavoriteProject: (id: string) => void;
  onProjectsChange: (projects: MohenProject[]) => void;
};
const nameOf = (project: MohenProject) => projectDisplayName(project.id, project.title);
function dateText(value: number) {
  return Number.isFinite(value) && value > 0
    ? new Intl.DateTimeFormat("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(value))
    : "";
}

/** Dedicated real-project gallery. Its sorting/grouping uses the exact same
 * server manifest as the project tree; no mock gallery or duplicate state store. */
export function MohenAllProjects(props: Props) {
  const [snapshot, setSnapshot] = useState<NavigationSnapshot | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [transferStatus, setTransferStatus] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const [groupDialog, setGroupDialog] = useState(false);
  const [groupName, setGroupName] = useState("");
  const mounted = useRef(false);
  const generation = useRef(0);
  const mutationLock = useRef(false);
  const controls = useRef<HTMLDivElement>(null);
  const dragging = useRef<string | null>(null);
  // Invalidate in-flight reads, including on unmount. This is a generation counter, not a DOM ref.
  const invalidateReads = useCallback(() => ++generation.current, []);

  const reload = useCallback(() => {
    if (mutationLock.current) return;
    const token = invalidateReads();
    setLoading(true);
    setError("");
    void readProjectNavigation()
      .then((value) => {
        if (mounted.current && token === generation.current) setSnapshot(value);
      })
      .catch((reason: unknown) => {
        if (mounted.current && token === generation.current)
          setError(reason instanceof Error ? reason.message : "无法读取项目。");
      })
      .finally(() => {
        if (mounted.current && token === generation.current) setLoading(false);
      });
  }, [invalidateReads]);

  const projectKey = props.projects
    .map((p) => p.id)
    .sort()
    .join("\0");
  useEffect(() => {
    mounted.current = true;
    reload();
    const changed = () => reload();
    window.addEventListener(NAV_EVENT, changed);
    return () => {
      mounted.current = false;
      invalidateReads();
      window.removeEventListener(NAV_EVENT, changed);
    };
  }, [projectKey, reload, invalidateReads]);
  useEffect(() => {
    if (!menu) return;
    function outside(event: PointerEvent) {
      if (!controls.current?.contains(event.target as Node)) setMenu(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenu(null);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  async function mutate(operation: NavigationMutation) {
    if (!snapshot || mutationLock.current) return false;
    mutationLock.current = true;
    invalidateReads();
    setLoading(false);
    setBusy(true);
    setError("");
    try {
      const value = await mutateProjectNavigation(operation);
      if (!mounted.current) return false;
      setSnapshot(value);
      props.onProjectsChange(value.projects);
      window.dispatchEvent(new Event(NAV_EVENT));
      return true;
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "项目操作失败。");
      return false;
    } finally {
      mutationLock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function transfer(action: () => Promise<string>, refresh = false) {
    if (mutationLock.current) return;
    mutationLock.current = true;
    invalidateReads();
    setLoading(false);
    setBusy(true);
    setError("");
    setTransferStatus("正在处理工程包…");
    try {
      const status = await action();
      if (!mounted.current) return;
      setTransferStatus(status);
      if (refresh) {
        const value = await readProjectNavigation();
        if (!mounted.current) return;
        setSnapshot(value);
        setGroupId(null);
        props.onProjectsChange(value.projects);
        window.dispatchEvent(new Event(NAV_EVENT));
      }
    } catch (reason) {
      if (mounted.current) {
        setTransferStatus("");
        setError(reason instanceof Error ? reason.message : "工程迁移失败。");
      }
    } finally {
      mutationLock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const activeProjects: ManagedProject[] =
    snapshot?.projects ??
    props.projects.map((project, order) => ({
      ...project,
      pinned: false,
      groupId: null,
      order,
      updatedAt: 0,
    }));
  const groups = snapshot?.groups ?? [];
  const activeGroup = groups.find((group) => group.id === groupId);
  const q = props.query.trim().toLocaleLowerCase();
  // A search spans all groups instead of hiding matches behind a folder.
  const rank = (a: ManagedProject, b: ManagedProject) =>
    Number(b.pinned) - Number(a.pinned) ||
    (snapshot?.sort === "manual" ? a.order - b.order : b.updatedAt - a.updatedAt) ||
    nameOf(a).localeCompare(nameOf(b), "zh-CN");
  const ordered = [...activeProjects].sort(rank);
  const visibleProjects = ordered.filter((project) => {
    if (q) return (nameOf(project) + " " + project.id).toLocaleLowerCase().includes(q);
    return activeGroup ? project.groupId === activeGroup.id : !project.groupId;
  });
  const visibleGroups = activeGroup || q ? [] : groups;
  const manual = snapshot?.sort === "manual" && !q && !busy;
  function reorder(sourceId: string, targetId: string) {
    if (!manual || sourceId === targetId) return;
    const source = ordered.find((project) => project.id === sourceId);
    const target = ordered.find((project) => project.id === targetId);
    if (!source || !target || source.groupId !== target.groupId || source.pinned !== target.pinned)
      return;
    const ids = ordered.map((project) => project.id);
    const from = ids.indexOf(sourceId);
    const to = ids.indexOf(targetId);
    ids.splice(from, 1);
    ids.splice(to, 0, sourceId);
    void mutate({ type: "reorder", ids });
  }
  function move(project: ManagedProject, direction: number) {
    const siblings = ordered.filter(
      (p) => p.groupId === project.groupId && p.pinned === project.pinned,
    );
    const i = siblings.findIndex((p) => p.id === project.id);
    const target = siblings[i + direction];
    if (target) reorder(project.id, target.id);
  }

  return (
    <section className="mh-all-projects" aria-label="所有项目">
      <header className="mh-all-projects-title">
        <div className="mh-all-projects-heading">
          {activeGroup && (
            <button
              type="button"
              aria-label="返回所有项目"
              title="返回所有项目"
              onClick={() => setGroupId(null)}
            >
              <ArrowLeft size={19} />
            </button>
          )}
          <h1>{activeGroup?.name ?? "所有项目"}</h1>
        </div>
        <div className="mh-all-projects-actions" ref={controls}>
          <input
            type="file"
            accept=".mohen-project"
            hidden
            ref={picker}
            aria-label="选择工程包"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file)
                void transfer(async () => {
                  const imported = await importProjectPackage(file);
                  return (
                    `已导入新工程：${imported.id}（${imported.fileCount} 个文件` +
                    (imported.historyCount !== undefined
                      ? `，${imported.historyCount} 条历史执行记录`
                      : "") +
                    "）"
                  );
                }, true);
            }}
          />
          <button
            type="button"
            className="mh-all-projects-sort"
            disabled={busy}
            aria-label="导入工程包"
            title="导入工程包（创建新工程，不覆盖）"
            style={{ display: "flex", alignItems: "center", gap: 6 }}
            onClick={() => picker.current?.click()}
          >
            <UploadSimple size={18} /> 导入
          </button>
          <div className="mh-all-projects-menu-anchor">
            <button
              type="button"
              className="mh-all-projects-sort"
              aria-label="所有项目排序"
              aria-expanded={menu === "sort"}
              disabled={!snapshot || busy}
              title="项目排序"
              onClick={() => setMenu((value) => (value === "sort" ? null : "sort"))}
            >
              <ArrowsDownUp size={18} />
            </button>
            {menu === "sort" && (
              <div className={`${menuClasses.panel} mh-all-projects-menu`} role="menu">
                {(["recent", "manual"] as const).map((sort) => (
                  <button
                    type="button"
                    role="menuitem"
                    key={sort}
                    onClick={() => {
                      setMenu(null);
                      void mutate({ type: "sort", sort });
                    }}
                  >
                    {sort === "recent" ? "最近更新" : "手动排序"}
                    {snapshot?.sort === sort && <Check size={15} />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mh-all-projects-menu-anchor">
            <button
              type="button"
              className="mh-all-projects-new"
              aria-label="所有项目新建"
              aria-expanded={menu === "new"}
              disabled={busy}
              onClick={() => setMenu((value) => (value === "new" ? null : "new"))}
            >
              <Plus size={15} /> 新建
            </button>
            {menu === "new" && (
              <div className={`${menuClasses.panel} mh-all-projects-menu`} role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    props.onCreateProject();
                  }}
                >
                  <FolderSimple size={15} /> 新建项目
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!snapshot}
                  onClick={() => {
                    setMenu(null);
                    setGroupName("");
                    setGroupDialog(true);
                  }}
                >
                  <Tag size={15} /> 新建分组
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
      <div className="mh-all-projects-meta">
        {activeGroup || q
          ? `${visibleProjects.length} 个项目`
          : `${groups.length} 个分组 · ${activeProjects.length} 个项目`}
        {manual && <span>拖动项目卡片调整顺序</span>}
      </div>
      <div className="mh-all-projects-meta">
        <span>
          工程包（128 MiB / 4096 文件）：已保存的项目源码、素材、对话消息及已结束的 Agent
          执行记录（导入后标注历史记录、不会继续旧会话）；不含账号权限、配置、渲染缓存和原生撤销历史。仅导入可信工程包；分享前请检查源码、素材和对话中的敏感内容。
        </span>
      </div>
      {transferStatus && (
        <p role="status" className="mh-all-projects-meta">
          {transferStatus}
        </p>
      )}
      {error && (
        <p role="alert" className="mh-all-projects-error">
          {error} <button onClick={reload}>重试</button>
        </p>
      )}
      <div className="mh-all-projects-grid">
        {visibleGroups.map((group) => (
          <article key={"group:" + group.id} className="mh-all-projects-card">
            <button
              type="button"
              className="mh-all-projects-thumb mh-all-projects-group"
              aria-label={`打开分组：${group.name}`}
              onClick={() => setGroupId(group.id)}
            >
              <FolderOpen size={39} weight="light" />
            </button>
            <div className="mh-all-projects-caption">
              <div>
                <b title={group.name}>{group.name}</b>
                <small>{activeProjects.filter((p) => p.groupId === group.id).length} 个项目</small>
              </div>
            </div>
          </article>
        ))}
        {visibleProjects.map((project) => (
          <article
            className="mh-all-projects-card"
            key={project.id}
            draggable={manual}
            onDragStart={(event) => {
              dragging.current = project.id;
              event.dataTransfer.setData("text/plain", project.id);
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={() => {
              dragging.current = null;
            }}
            onDragOver={(event) => {
              if (dragging.current) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging.current) reorder(dragging.current, project.id);
              dragging.current = null;
            }}
          >
            <button
              type="button"
              className="mh-all-projects-thumb"
              aria-label={`打开项目：${nameOf(project)}`}
              onClick={() => props.onOpenProject(project)}
            >
              <FolderSimple size={38} weight="light" aria-hidden="true" />
              <img
                src={`/api/projects/${encodeURIComponent(project.id)}/thumbnail/index.html?t=0&format=png`}
                loading="lazy"
                alt=""
                onError={(event) => {
                  event.currentTarget.style.display = "none";
                }}
              />
              {project.pinned && (
                <PushPin className="mh-all-projects-pin" size={17} weight="fill" />
              )}
            </button>
            <div className="mh-all-projects-caption">
              <div>
                <b title={nameOf(project)}>{nameOf(project)}</b>
                <small>{dateText(project.updatedAt) || "HyperFrames 工程"}</small>
              </div>
              {manual && (
                <>
                  <button
                    aria-label={`上移项目：${nameOf(project)}`}
                    onClick={() => move(project, -1)}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    aria-label={`下移项目：${nameOf(project)}`}
                    onClick={() => move(project, 1)}
                  >
                    <ArrowDown size={14} />
                  </button>
                </>
              )}
              <button
                aria-label={`导出工程：${nameOf(project)}`}
                title="导出可编辑工程包"
                disabled={busy}
                onClick={() =>
                  void transfer(async () => {
                    const result = await downloadProjectPackage(project.id);
                    const excluded =
                      result.excludedCount === null
                        ? "排除数量未知"
                        : `排除 ${result.excludedCount} 个文件或目录（未支持类型或私有状态）`;
                    return (
                      `工程包已交给浏览器下载：${nameOf(project)}，${excluded}` +
                      (result.historyCount !== undefined
                        ? `，包含 ${result.historyCount} 条历史执行记录`
                        : "")
                    );
                  })
                }
              >
                <DownloadSimple size={18} />
              </button>
              <button
                aria-label={`${props.favorites.includes(project.id) ? "取消收藏" : "收藏"}项目：${nameOf(project)}`}
                onClick={() => props.onFavoriteProject(project.id)}
                title={props.favorites.includes(project.id) ? "移出灵感" : "加入灵感"}
              >
                <Star
                  size={18}
                  weight={props.favorites.includes(project.id) ? "fill" : "regular"}
                />
              </button>
            </div>
          </article>
        ))}
      </div>
      {!visibleGroups.length && !visibleProjects.length && !error && (
        <div className="mh-all-projects-empty">
          <FolderSimple size={38} weight="light" />
          <b>{loading ? "载入项目…" : q ? "没有匹配的项目" : "这里还没有项目"}</b>
          {!loading && !q && (
            <button onClick={props.onCreateProject}>
              <Plus size={16} /> 新建项目
            </button>
          )}
        </div>
      )}
      {groupDialog &&
        createPortal(
          <div className="mh-project-dialog-shade">
            <form
              role="dialog"
              aria-modal="true"
              aria-label="新建分组"
              className="mh-project-dialog"
              onSubmit={async (event) => {
                event.preventDefault();
                if (
                  groupName.trim() &&
                  (await mutate({ type: "createGroup", name: groupName.trim() }))
                )
                  setGroupDialog(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !busy) setGroupDialog(false);
              }}
            >
              <h3>新建分组</h3>
              <label>
                分组名称
                <input
                  autoFocus
                  aria-label="分组名称"
                  value={groupName}
                  maxLength={60}
                  onChange={(event) => setGroupName(event.target.value)}
                />
              </label>
              {error && <small role="alert">{error}</small>}
              <div>
                <button type="button" disabled={busy} onClick={() => setGroupDialog(false)}>
                  取消
                </button>
                <button type="submit" disabled={busy || !groupName.trim()}>
                  确认
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}
    </section>
  );
}
