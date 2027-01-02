import type { Context, Hono } from "hono";
import { isLoopbackHost, requestFromAnotherSite } from "../helpers/requestIdentity.js";
import {
  PROJECT_PACKAGE_LIMIT,
  PROJECT_PACKAGE_MIME,
  ProjectTransferError,
} from "../helpers/mohenProjectTransfer.js";
import type { StudioApiAdapter } from "../types.js";

function allowed(c: Context) {
  const url = new URL(c.req.url);
  const host = c.req.header("host") ?? url.host;
  const site = c.req.header("sec-fetch-site");
  const origin = c.req.header("origin");
  return (
    isLoopbackHost(host) &&
    host === url.host &&
    (!site || site === "same-origin" || site === "none") &&
    (!origin || origin === url.origin) &&
    !["forwarded", "x-forwarded-host", "x-forwarded-for", "x-forwarded-proto"].some((h) =>
      c.req.header(h),
    ) &&
    c.req.header("x-mohen-project-transfer") === "1" &&
    !requestFromAnotherSite({ host, fetchSite: site, referer: c.req.header("referer") })
  );
}
async function boundedBody(c: Context) {
  const declared = c.req.header("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > PROJECT_PACKAGE_LIMIT))
    throw new ProjectTransferError(413, "工程包超过 128 MiB。");
  const reader = c.req.raw.body?.getReader();
  if (!reader) throw new ProjectTransferError(400, "没有工程包。");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > PROJECT_PACKAGE_LIMIT || parts.length >= 65536) {
        await reader.cancel();
        throw new ProjectTransferError(413, "工程包超过 128 MiB。");
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (declared && Number(declared) !== size)
    throw new ProjectTransferError(400, "工程包长度不匹配。");
  return Buffer.concat(parts, size);
}
export function registerProjectTransferRoutes(api: Hono, adapter: StudioApiAdapter) {
  api.use("/mohen/project-transfer/*", async (c, next) => {
    if (!allowed(c)) return c.json({ error: "工程迁移仅允许本机工作台访问。" }, 403);
    if (!adapter.projectTransfer) return c.json({ error: "当前运行方式不支持工程迁移。" }, 501);
    c.header("Cache-Control", "no-store");
    await next();
  });
  const failure = (c: Context, error: unknown) => {
    if (error instanceof ProjectTransferError)
      return c.json({ error: error.message }, error.status);
    // The Vite adapter and engine may load different copies of this class.
    const e = error as Partial<ProjectTransferError> | null;
    if (
      e?.name === "ProjectTransferError" &&
      e.status &&
      [400, 404, 409, 413, 503].includes(e.status) &&
      typeof e.message === "string"
    )
      return c.json({ error: e.message }, e.status);
    return c.json({ error: "工程迁移失败，请检查磁盘权限、剩余空间或文件占用。" }, 503);
  };
  api.post("/mohen/project-transfer/:id/export", async (c) => {
    try {
      const id = c.req.param("id");
      if (!(await adapter.listProjects()).some((project) => project.id === id))
        return c.json({ error: "工程不存在。" }, 404);
      const archive = adapter.projectTransfer!.export(id);
      let i = 0;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (i >= archive.parts.length) controller.close();
            else controller.enqueue(new Uint8Array(archive.parts[i++]!));
          },
        }),
        {
          headers: {
            "content-type": PROJECT_PACKAGE_MIME,
            "content-length": String(archive.size),
            "x-mohen-project-excluded-count": String(archive.excludedCount),
            "x-mohen-project-history-count": String(archive.historyCount ?? 0),
            "content-disposition": "attachment; filename=project.mohen-project",
            "cache-control": "no-store",
          },
        },
      );
    } catch (error) {
      return failure(c, error);
    }
  });
  api.post("/mohen/project-transfer/import", async (c) => {
    if (c.req.header("content-type") !== PROJECT_PACKAGE_MIME)
      return c.json({ error: "工程包格式无效。" }, 400);
    try {
      return c.json(adapter.projectTransfer!.import(await boundedBody(c)), 201);
    } catch (error) {
      return failure(c, error);
    }
  });
}
