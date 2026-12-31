import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { replaceFileAtomically } from "@hyperframes/core/atomic-file";
import type {
  NavigationProject,
  ProjectNavigationFailure,
  ProjectNavigationSnapshot,
  ProjectNavigationStore,
  ResolvedProject,
} from "../types.js";
import { projectLatestSourceMtime } from "./projectSignature.js";
import {
  recycleWindowsFolder,
  revealWindowsFolder,
  supportsWindowsRecycle,
} from "./mohenWindowsProjectShell.js";

const MANIFEST = ".mohen-project-navigation.json";
type ProjectMetadata = {
  id: string;
  identity: string;
  title?: string;
  pinned: boolean;
  groupId: string | null;
  trashed: boolean;
  order?: number;
  chatPins: string[];
};
type Manifest = {
  version: 1;
  projects: ProjectMetadata[];
  groups: Array<{ id: string; name: string }>;
  sort: "recent" | "manual";
};
type LiveProject = {
  project: ResolvedProject;
  identity: string;
  updatedAt: number;
};

function emptyManifest(): Manifest {
  return { version: 1, projects: [], groups: [], sort: "recent" };
}

const plain = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const idString = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 1024 &&
  !/[\x00-\x1f\x7f]/.test(value);
const text = (value: unknown, max = 100): value is string =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.trim().length <= max &&
  !/[\x00-\x1f\x7f]/.test(value);
const validSort = (value: unknown): value is Manifest["sort"] =>
  value === "recent" || value === "manual";
const stringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(idString);
const unique = (values: readonly string[]) => new Set(values).size === values.length;
function isGroup(value: unknown): value is Manifest["groups"][number] {
  return plain(value) && idString(value.id) && text(value.name, 80);
}
function isMetadata(value: unknown): value is ProjectMetadata {
  return (
    plain(value) &&
    idString(value.id) &&
    idString(value.identity) &&
    (value.title === undefined || text(value.title)) &&
    typeof value.pinned === "boolean" &&
    (value.groupId === null || idString(value.groupId)) &&
    typeof value.trashed === "boolean" &&
    (value.order === undefined ||
      (typeof value.order === "number" && Number.isSafeInteger(value.order) && value.order >= 0)) &&
    stringList(value.chatPins) &&
    unique(value.chatPins)
  );
}
function parseManifest(raw: string): Manifest {
  const value: unknown = JSON.parse(raw);
  if (
    !plain(value) ||
    value.version !== 1 ||
    !validSort(value.sort) ||
    !Array.isArray(value.projects) ||
    !value.projects.every(isMetadata) ||
    !unique(value.projects.map((p) => p.id)) ||
    !Array.isArray(value.groups) ||
    !value.groups.every(isGroup) ||
    !unique(value.groups.map((g) => g.id))
  ) {
    throw new Error("Invalid navigation manifest");
  }
  const groups = value.groups;
  if (value.projects.some((p) => p.groupId !== null && !groups.some((g) => g.id === p.groupId)))
    throw new Error("Invalid project group");
  return { version: 1, projects: value.projects, groups, sort: value.sort };
}
function readManifest(file: string): Manifest {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4_000_000)
      throw new Error("Invalid navigation manifest");
    return parseManifest(readFileSync(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyManifest();
    throw error;
  }
}
const failure = (
  status: ProjectNavigationFailure["status"],
  error: string,
): ProjectNavigationFailure => ({ ok: false, status, error });

function identityOf(dir: string): string | null {
  try {
    // Target identity, so a replaced directory at the same name is not accidentally
    // hidden by the previous project's trash marker, alias, or pinned chats.
    const stat = statSync(dir);
    return stat.isDirectory() ? `${stat.dev}:${stat.ino}:${stat.birthtimeMs}` : null;
  } catch {
    return null;
  }
}

async function liveProjects(list: readonly ResolvedProject[]): Promise<LiveProject[]> {
  const result: LiveProject[] = [];
  // Limit simultaneous project scans; each is already an asynchronous stat-batch
  // walk. Large renders/caches and symlink children are excluded by that walk.
  for (let offset = 0; offset < list.length; offset += 4) {
    await Promise.all(
      list.slice(offset, offset + 4).map(async (project) => {
        const identity = identityOf(project.dir);
        if (!identity) return;
        try {
          const updatedAt = await projectLatestSourceMtime(realpathSync(project.dir)).catch(
            () => 0,
          );
          if (identity === identityOf(project.dir)) result.push({ project, identity, updatedAt });
        } catch {
          // A folder removed between listing and stat is not an active item.
        }
      }),
    );
  }
  return result;
}

const byId = (
  metadata: readonly ProjectMetadata[],
  item: LiveProject,
): ProjectMetadata | undefined =>
  metadata.find((entry) => entry.id === item.project.id && entry.identity === item.identity);

function navigationSnapshot(
  manifest: Manifest,
  live: readonly LiveProject[],
  recycleMode: ProjectNavigationSnapshot["recycleMode"],
): ProjectNavigationSnapshot {
  const records = live.map((item) => {
    const meta = byId(manifest.projects, item);
    return { item, meta };
  });
  // Give new projects a deterministic position after the saved manual arrangement.
  // The identity check above makes a replacement folder a new item.
  records.sort(
    (a, b) =>
      (a.meta?.order ?? Infinity) - (b.meta?.order ?? Infinity) ||
      (a.item.project.title ?? a.item.project.id).localeCompare(
        b.item.project.title ?? b.item.project.id,
      ) ||
      a.item.project.id.localeCompare(b.item.project.id),
  );
  const projects: NavigationProject[] = [];
  const chatPins: [string, string[]][] = [];
  records.forEach(({ item, meta }, order) => {
    const project = {
      ...item.project,
      title: meta?.title ?? item.project.title ?? item.project.id,
      updatedAt: item.updatedAt,
      pinned: meta?.pinned ?? false,
      groupId: meta?.groupId ?? null,
      order,
    };
    // Older releases used a manifest tombstone without moving the real folder.
    // Existing folders are always active now; never silently hide or recycle them.
    projects.push(project);
    if (meta?.chatPins.length) chatPins.push([project.id, [...meta.chatPins]]);
  });
  const compare = (a: NavigationProject, b: NavigationProject) =>
    Number(b.pinned) - Number(a.pinned) ||
    (manifest.sort === "recent" ? b.updatedAt - a.updatedAt : 0) ||
    a.order - b.order;
  return {
    projects: projects.sort(compare),
    trashedProjects: [],
    recycleMode,
    groups: manifest.groups.map((group) => ({ ...group })),
    sort: manifest.sort,
    chatPins: Object.fromEntries(chatPins),
  };
}
function metadataFor(manifest: Manifest, item: LiveProject): ProjectMetadata {
  const current = byId(manifest.projects, item);
  if (current) return current;
  const fresh: ProjectMetadata = {
    id: item.project.id,
    identity: item.identity,
    pinned: false,
    groupId: null,
    trashed: false,
    chatPins: [],
  };
  // Replace stale identity only when explicitly acting on the new project.
  manifest.projects = manifest.projects.filter((m) => m.id !== fresh.id);
  manifest.projects.push(fresh);
  return fresh;
}

export function createProjectNavigationStore(
  projectsDir: string,
  list: () => readonly ResolvedProject[] | Promise<readonly ResolvedProject[]>,
  options: {
    recycleFolder?: (dir: string) => Promise<void>;
    beforeRecycle?: (dir: string) => Promise<boolean> | boolean;
  } = {},
): ProjectNavigationStore {
  const file = join(resolve(projectsDir), MANIFEST);
  const recycle = options.recycleFolder ?? (supportsWindowsRecycle() ? recycleWindowsFolder : null);
  const recycleMode = recycle ? "system" : "unsupported";
  let queued: Promise<unknown> = Promise.resolve();
  const snapshot = async () =>
    navigationSnapshot(readManifest(file), await liveProjects(await list()), recycleMode);
  const apply = async (value: unknown) => {
    if (!plain(value) || typeof value.type !== "string") return failure(400, "无效的项目导航操作");
    try {
      // All mutations use a fresh manifest and one queue, so concurrent requests
      // from tabs cannot overwrite each other within this running Studio host.
      const live = await liveProjects(await list());
      const manifest = readManifest(file);
      const view = navigationSnapshot(manifest, live, recycleMode);
      const saveOrder = (ids: readonly string[]) => {
        ids.forEach((id, order) => {
          const item = live.find((p) => p.project.id === id);
          if (item) metadataFor(manifest, item).order = order;
        });
      };
      const allOrder = [...view.projects, ...view.trashedProjects]
        .sort((a, b) => a.order - b.order)
        .map((p) => p.id);
      if (value.type === "createGroup") {
        if (!text(value.name, 80)) return failure(400, "请输入有效的分组名称（最多80字）");
        const name = value.name.trim();
        if (manifest.groups.some((g) => g.name.toLowerCase() === name.toLowerCase()))
          return failure(409, "同名分组已存在");
        manifest.groups.push({ id: randomUUID(), name });
      } else if (value.type === "sort") {
        if (!validSort(value.sort)) return failure(400, "无效的排序方式");
        if (value.sort === "manual" && !manifest.projects.some((m) => m.order !== undefined))
          saveOrder([...view.projects, ...view.trashedProjects].map((p) => p.id));
        manifest.sort = value.sort;
      } else if (value.type === "reorder") {
        if (
          !stringList(value.ids) ||
          !unique(value.ids) ||
          value.ids.length === 0 ||
          value.ids.some((id) => !view.projects.some((p) => p.id === id))
        )
          return failure(400, "项目排序列表无效");
        const ordered = [...value.ids];
        const set = new Set(ordered);
        // A group/filter can submit just its visible subset; unaffected items
        // retain their positions.
        saveOrder(allOrder.map((id) => (set.has(id) ? ordered.shift()! : id)));
        manifest.sort = "manual";
      } else {
        if (!idString(value.id)) return failure(400, "无效的项目 ID");
        const item = live.find((p) => p.project.id === value.id);
        if (!item) return failure(404, "未找到项目");
        if (value.type === "trash") {
          if (value.trashed !== true)
            return failure(400, "请在系统回收站中恢复项目文件夹，再刷新工作台");
          if (!recycle) return failure(501, "当前系统不支持安全的系统回收站，项目未被删除");
          // No application tombstone or alternate deletion is written. Keep the
          // old alias/pins/group metadata keyed to the directory identity; a
          // folder restored by the OS returns naturally on the next listing.
          const result = await recycleOwnedProject(
            projectsDir,
            item,
            recycle,
            options.beforeRecycle,
          );
          if (!result.ok) return result;
          return {
            ok: true as const,
            snapshot: navigationSnapshot(
              manifest,
              live.filter((p) => p !== item),
              recycleMode,
            ),
          };
        }
        const meta = metadataFor(manifest, item);
        switch (value.type) {
          case "rename": {
            if (!text(value.title)) return failure(400, "请输入有效的项目名称（最多100字）");
            const title = value.title.trim();
            if (
              [...view.projects, ...view.trashedProjects].some(
                (p) => p.id !== item.project.id && p.title.toLowerCase() === title.toLowerCase(),
              )
            )
              return failure(409, "同名项目已存在");
            meta.title = title;
            break;
          }
          case "pin":
            if (typeof value.pinned !== "boolean") return failure(400, "无效的置顶状态");
            meta.pinned = value.pinned;
            break;
          case "group":
            if (
              value.groupId !== null &&
              (!idString(value.groupId) ||
                !manifest.groups.some((group) => group.id === value.groupId))
            )
              return failure(400, "未找到分组");
            meta.groupId = value.groupId as string | null;
            break;
          case "pinChat": {
            if (!idString(value.chatId) || typeof value.pinned !== "boolean")
              return failure(400, "无效的对话置顶状态");
            meta.chatPins = value.pinned
              ? [...new Set([...meta.chatPins, value.chatId])]
              : meta.chatPins.filter((id) => id !== value.chatId);
            break;
          }
          default:
            return failure(400, "不支持的项目导航操作");
        }
      }
      mkdirSync(resolve(projectsDir), { recursive: true });
      // Refuse a substituted metadata symlink rather than reading/writing a
      // file outside the workspace. Atomic replacement never follows its target.
      try {
        if (!lstatSync(file).isFile()) return failure(503, "项目导航配置不是普通文件");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      replaceFileAtomically(file, JSON.stringify(manifest, null, 2) + "\n", 0o600);
      return { ok: true as const, snapshot: navigationSnapshot(manifest, live, recycleMode) };
    } catch {
      return failure(503, "无法读取或保存项目导航配置，请检查本地存储");
    }
  };
  return {
    snapshot,
    mutate(value) {
      const result = queued.then(
        () => apply(value),
        () => apply(value),
      );
      queued = result.catch(() => undefined);
      return result;
    },
  };
}

/** Recycle a direct, physical project directory only; never follow a junction,
 * delete a directory substituted since listing, or permanently delete anything. */
async function recycleOwnedProject(
  projectsDir: string,
  item: LiveProject,
  recycle: (dir: string) => Promise<void>,
  beforeRecycle?: (dir: string) => Promise<boolean> | boolean,
): Promise<{ ok: true } | ProjectNavigationFailure> {
  const path = resolve(item.project.dir);
  let dir: string;
  const validate = () => {
    const root = realpathSync(projectsDir);
    // The listed folder must be exactly a child of the configured projects root.
    const lexical = relative(resolve(projectsDir), path);
    if (
      !lexical ||
      lexical === "." ||
      lexical === ".." ||
      lexical !== item.project.id ||
      lexical.includes(sep) ||
      isAbsolute(lexical)
    )
      throw new Error("Not an owned project");
    const info = lstatSync(path);
    if (!info.isDirectory() || info.isSymbolicLink() || item.identity !== identityOf(path))
      throw new Error("Not the listed physical folder");
    const actual = realpathSync(path);
    const rel = relative(root, actual);
    if (
      rel !== item.project.id ||
      isAbsolute(rel) ||
      (process.platform === "win32" && actual.startsWith("\\"))
    )
      throw new Error("Not within local root");
    const marker = ["index.html", item.project.id + ".html"].some((name) => {
      try {
        const s = lstatSync(join(path, name));
        return s.isFile() && !s.isSymbolicLink();
      } catch {
        return false;
      }
    });
    if (!marker) throw new Error("Missing real project entrypoint");
    return actual;
  };
  try {
    dir = validate();
  } catch {
    return failure(403, "只能将工作区内真实、未被替换的项目文件夹移到系统回收站");
  }
  if (beforeRecycle && !(await beforeRecycle(dir)))
    return failure(409, "项目正在使用，请关闭该项目并停止相关任务后重试");
  try {
    // Recheck after any pending-work guard, immediately before the native call.
    if (validate() !== dir) throw new Error("Project directory changed");
    await recycle(dir);
  } catch {
    return failure(503, "系统回收站操作未确认成功，请检查原目录和系统回收站；不会改用永久删除");
  }
  try {
    lstatSync(path);
    return failure(409, "原项目文件夹仍存在，不能确认已移到系统回收站");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT")
      return failure(503, "无法确认原项目文件夹已离开工作区");
  }
  return { ok: true };
}

/** Open a local folder using OS APIs, with no command shell or interpolated command. */
export async function launchProjectFolder(dir: string): Promise<void | { foreground: boolean }> {
  if (process.platform === "win32") return revealWindowsFolder(dir);
  const command =
    process.platform === "darwin"
      ? "/usr/bin/open"
      : process.platform === "linux" && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
        ? "xdg-open"
        : null;
  if (!command) throw new Error("File manager unavailable");
  await new Promise<void>((resolveLaunch, reject) => {
    const child = spawn(command, [dir], { shell: false, detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolveLaunch();
    });
  });
}

/** Never reveal caller-controlled paths or follow project links outside this local root. */
export async function revealListedProject(
  projectsDir: string,
  listed: readonly ResolvedProject[],
  id: string,
  launch: (path: string) => Promise<void | { foreground: boolean }>,
): Promise<{ ok: true; foreground?: boolean } | ProjectNavigationFailure> {
  const project = listed.find((p) => p.id === id);
  if (!project) return failure(404, "未找到项目");
  let dir: string;
  try {
    const root = realpathSync(projectsDir);
    dir = realpathSync(project.dir);
    const rel = relative(root, dir);
    if (
      !rel ||
      rel === ".." ||
      rel.startsWith(`..${sep}`) ||
      isAbsolute(rel) ||
      !statSync(dir).isDirectory() ||
      (process.platform === "win32" && dir.startsWith("\\\\"))
    ) {
      return failure(403, "只支持打开本地工作区内的项目文件夹");
    }
  } catch {
    return failure(404, "项目文件夹已不存在");
  }
  try {
    const result = await launch(dir);
    return result ? { ok: true, foreground: result.foreground } : { ok: true };
  } catch {
    return failure(501, "无法打开可见的文件资源管理器窗口，请检查系统桌面会话");
  }
}
