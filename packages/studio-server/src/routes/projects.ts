import type { Hono } from "hono";
import type { StudioApiAdapter } from "../types.js";
import { isPrivateProjectPath, walkDir } from "../helpers/safePath.js";
import { isCompositionPath } from "../helpers/hfIdPersist.js";
import { runOffThread } from "../helpers/subCompositionBuild.js";
import { resolveProjectSignature } from "../helpers/projectSignature.js";
import { isLoopbackHost } from "../helpers/requestIdentity.js";

const WHOLE_SCAN_LIMIT_MS = 30_000;
const PAGE_IN_PROGRESS_GRACE_MS = 5_000;

type OneReadingOfAProject = Promise<{ files: string[]; compositions: string[] | undefined }>;

async function scan(projectDir: string, files: string[]): OneReadingOfAProject {
  const htmlFiles = files.filter(isCompositionPath);
  if (htmlFiles.length === 0) return { files, compositions: [] };
  const job = {
    kind: "compositions" as const,
    projectDir,
    files: htmlFiles,
    keptBackForPageInProgressMs: PAGE_IN_PROGRESS_GRACE_MS,
  };
  const deadline = performance.now() + WHOLE_SCAN_LIMIT_MS + PAGE_IN_PROGRESS_GRACE_MS;
  const listing = `[hyperframes] listing ${projectDir}: the compositions are left out of this answer,`;
  try {
    const { compositions, unchecked } = await runOffThread(job, deadline, projectDir);
    if (unchecked === 0) return { files, compositions };
    console.warn(`${listing} ${unchecked} of ${htmlFiles.length} HTML files were not read in time`);
  } catch (error) {
    console.warn(`${listing} the scan did not end:`, error);
  }
  return { files, compositions: undefined };
}

const scans = new Map<
  string,
  { last: OneReadingOfAProject; waiting?: { files: string[]; answer: OneReadingOfAProject } }
>();

/** A project folder has one scan with the worker and at most one waiting behind it. Every listing that arrives
 * meanwhile shares the waiting one and its answer: the files the latest of them saw, and the compositions among those. */
function listingOf(projectDir: string, files: string[]): OneReadingOfAProject {
  const now = scans.get(projectDir);
  if (now?.waiting) {
    now.waiting.files = files;
    return now.waiting.answer;
  }
  const start = (seen: string[]): OneReadingOfAProject => {
    const answer = scan(projectDir, seen).finally(() => {
      if (scans.get(projectDir)?.last === answer) scans.delete(projectDir);
    });
    scans.set(projectDir, { last: answer });
    return answer;
  };
  if (!now) return start(files);
  const waiting: { files: string[]; answer: OneReadingOfAProject } = {
    files,
    answer: now.last.then(() => start(waiting.files)),
  };
  now.waiting = waiting;
  return waiting.answer;
}

export function registerProjectRoutes(api: Hono, adapter: StudioApiAdapter): void {
  // List all projects
  api.get("/projects", async (c) => {
    if (adapter.projectNavigation) {
      try {
        const { projects } = await adapter.projectNavigation.snapshot();
        return c.json({ projects });
      } catch {
        // A corrupt navigation record must not lock the user out of the editor.
        // The separate navigation request reports the error and refuses mutations.
        return c.json({
          projects: await adapter.listProjects(),
          navigationError: "无法读取项目导航配置",
        });
      }
    }
    return c.json({ projects: await adapter.listProjects() });
  });

  // Kept outside /projects/:id so existing IDs (including "navigation") work unchanged.
  api.get("/mohen/navigation", async (c) => {
    if (!adapter.projectNavigation) return c.json({ error: "当前运行方式不支持项目导航管理" }, 501);
    try {
      return c.json(await adapter.projectNavigation.snapshot());
    } catch {
      return c.json({ error: "无法读取项目导航配置，请检查本地存储" }, 503);
    }
  });

  api.patch("/mohen/navigation", async (c) => {
    if (!adapter.projectNavigation) return c.json({ error: "当前运行方式不支持项目导航管理" }, 501);
    const body = await c.req.json().catch(() => null);
    if (body && typeof body === "object" && (body as { type?: unknown }).type === "trash") {
      const host = c.req.header("host") ?? new URL(c.req.url).host;
      if (!isLoopbackHost(host) || c.req.header("x-forwarded-host"))
        return c.json({ error: "仅可在本机工作台使用系统回收站" }, 403);
    }
    const result = await adapter.projectNavigation.mutate(body);
    return result.ok ? c.json(result.snapshot) : c.json({ error: result.error }, result.status);
  });

  // Local workspace creation, behind the same-origin write guard.
  api.post("/projects", async (c) => {
    if (!adapter.createProject) return c.json({ error: "当前运行方式不支持新建工程" }, 501);
    const body = (await c.req.json().catch(() => null)) as {
      name?: unknown;
      format?: unknown;
    } | null;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (
      !name ||
      name.length > 60 ||
      !/^[\p{L}\p{N} _-]+$/u.test(name) ||
      /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(name)
    )
      return c.json({ error: "项目名称仅支持文字、数字、空格、下划线或短横线" }, 400);
    const format = body?.format === "portrait" ? "portrait" : "landscape";
    const project = await adapter.createProject(name, format);
    return project
      ? c.json({ id: project.id, title: project.title }, 201)
      : c.json({ error: "同名项目已存在" }, 409);
  });

  // Resolve session to project (multi-project mode)
  api.get("/resolve-session/:sessionId", async (c) => {
    if (!adapter.resolveSession) {
      return c.json({ error: "not available" }, 404);
    }
    const { sessionId } = c.req.param();
    const result = await adapter.resolveSession(sessionId);
    if (!result) return c.json({ error: "Session not found" }, 404);
    return c.json(result);
  });

  // Current content signature for a project: a cheap poll target for clients that refresh when files change on disk.
  api.get("/projects/:id/signature", async (c) => {
    const project = await adapter.resolveProject(c.req.param("id"));
    if (!project) return c.json({ error: "not found" }, 404);
    return c.json({ signature: await resolveProjectSignature(adapter, project.dir) });
  });

  // Project file tree
  api.get("/projects/:id", async (c) => {
    const project = await adapter.resolveProject(c.req.param("id"));
    if (!project) return c.json({ error: "not found" }, 404);
    const seen = walkDir(project.dir).filter((file) => !isPrivateProjectPath(file));
    const { files, compositions } = await listingOf(project.dir, seen);
    return c.json({ id: project.id, dir: project.dir, title: project.title, files, compositions });
  });
}

/** This side effect is not an edit; registered before project-write history/signature middleware. */
export function registerProjectRevealRoute(api: Hono, adapter: StudioApiAdapter): void {
  api.post("/projects/:id/reveal", async (c) => {
    if (!adapter.revealProject) return c.json({ error: "当前运行方式不支持文件资源管理器" }, 501);
    // The global same-origin write gate also applies. Do not allow remote preview
    // host names or forwarded requests to launch a desktop application.
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    if (!isLoopbackHost(host) || c.req.header("x-forwarded-host")) {
      return c.json({ error: "仅可在本机工作台打开文件资源管理器" }, 403);
    }
    const result = await adapter.revealProject(c.req.param("id"));
    return result.ok ? c.json(result) : c.json({ error: result.error }, result.status);
  });
}
