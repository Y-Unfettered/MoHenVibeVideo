import type { Context, Hono } from "hono";
import type { StudioApiAdapter } from "../types.js";
import { validModelSettings, validAgentProvider } from "../helpers/mohenCodexModels.js";
import { AgentFailure, type AgentRun } from "../helpers/mohenCodexAgent.js";
import { isLoopbackHost, requestFromAnotherSite } from "../helpers/requestIdentity.js";

function publicRun(run: AgentRun) {
  const { sessionId: _sessionId, ...rest } = run;
  return rest;
}

function allowed(c: Context) {
  const host = c.req.header("host") ?? new URL(c.req.url).host;
  const fetchSite = c.req.header("sec-fetch-site");
  const origin = c.req.header("origin");
  const referer = c.req.header("referer");
  let fromStudio = true;
  if (referer) {
    try {
      const url = new URL(referer);
      fromStudio = url.host === host && url.pathname === "/";
    } catch {
      fromStudio = false;
    }
  }
  return (
    (!fetchSite || fetchSite === "same-origin" || fetchSite === "none") &&
    (!origin || origin === new URL(c.req.url).origin) &&
    fromStudio &&
    isLoopbackHost(host) &&
    !c.req.header("x-forwarded-host") &&
    c.req.header("x-mohen-agent") === "local-studio" &&
    !requestFromAnotherSite({
      host,
      fetchSite: c.req.header("sec-fetch-site"),
      referer: c.req.header("referer"),
    })
  );
}
export function registerMohenCodexAgentRoutes(api: Hono, adapter: StudioApiAdapter) {
  api.use("/mohen/agent/*", async (c, next) => {
    if (!allowed(c)) return c.json({ error: "Agent 仅允许本机工作台访问。" }, 403);
    if (!adapter.mohenAgent) return c.json({ error: "当前运行方式不支持本机 Agent。" }, 501);
    c.header("Cache-Control", "no-store");
    await next();
  });
  api.get("/mohen/agent/providers", async (c) =>
    c.json({ providers: await adapter.mohenAgent!.providers() }),
  );
  api.get("/mohen/agent/status", async (c) => {
    const provider = c.req.query("provider") ?? "codex";
    if (!validAgentProvider(provider)) return c.json({ error: "Agent provider 无效。" }, 400);
    return c.json(await adapter.mohenAgent!.status(provider));
  });
  api.get("/mohen/agent/models", async (c) => {
    const provider = c.req.query("provider") ?? "codex";
    if (!validAgentProvider(provider)) return c.json({ error: "Agent provider 无效。" }, 400);
    return c.json(await adapter.mohenAgent!.models(provider));
  });
  api.post("/mohen/agent/workbuddy/login", async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json"))
      return c.json({ error: "无效请求。" }, 400);
    const body = await c.req.json().catch(() => null);
    if (body?.methodId !== "external") return c.json({ error: "登录方式无效。" }, 400);
    try {
      return c.json(await adapter.mohenAgent!.loginWorkBuddy());
    } catch {
      return c.json({ error: "WorkBuddy 独立登录失败，请检查安装和网络。" }, 503);
    }
  });
  api.post("/mohen/agent/sensenova/connect", async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json"))
      return c.json({ error: "请求无效。" }, 400);
    const raw = await c.req.text();
    if (raw.length > 1200) return c.json({ error: "请求无效。" }, 400);
    try {
      const { key } = JSON.parse(raw);
      return c.json(await adapter.mohenAgent!.connectSenseNova(key));
    } catch {
      return c.json({ error: "商汤连接失败。" }, 503);
    }
  });
  api.post("/mohen/agent/sensenova/refresh", async (c) =>
    c.json(await adapter.mohenAgent!.refreshSenseNova()),
  );
  api.post("/mohen/agent/sensenova/disconnect", (c) =>
    c.json(adapter.mohenAgent!.disconnectSenseNova()),
  );
  const guarded = (action: (c: Context) => Promise<unknown>) => async (c: Context) => {
    try {
      return c.json(await action(c));
    } catch (e) {
      return e instanceof AgentFailure ||
        (e instanceof Error &&
          e.name === "MohenAgentFailure" &&
          [400, 403, 404, 409, 410, 503].includes((e as AgentFailure).status))
        ? c.json({ error: e.message }, (e as AgentFailure).status)
        : c.json({ error: "本机 Agent 操作失败，请检查工程和 Codex。" }, 503);
    }
  };
  async function projectFor(c: Context) {
    const id = c.req.param("id") ?? "";
    const project = await adapter.resolveProject(id);
    if (!project || project.id !== id) throw new AgentFailure(404, "项目不存在。");
    return project;
  }
  api.get(
    "/mohen/agent/projects/:id/artifacts",
    guarded(async (c) => ({
      artifacts: adapter.mohenAgent!.listArtifacts?.(await projectFor(c)) ?? [],
    })),
  );
  api.get("/mohen/agent/projects/:id/artifacts/:name", async (c) => {
    try {
      const value = adapter.mohenAgent!.readArtifact?.(
        await projectFor(c),
        c.req.param("name") ?? "",
      );
      if (!value) return c.json({ error: "文件不存在、未授权或超过预览大小限制。" }, 404);
      return new Response(new Uint8Array(value.data).buffer, {
        headers: {
          "Content-Type": value.artifact.kind === "image" ? "image/png" : "video/mp4",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Disposition": "inline",
        },
      });
    } catch {
      return c.json({ error: "无法读取项目产物。" }, 404);
    }
  });
  api.get(
    "/mohen/agent/projects/:id/chats/:chat",
    guarded(async (c) => ({
      runs: adapter.mohenAgent!.list(await projectFor(c), c.req.param("chat") ?? "").map(publicRun),
    })),
  );
  api.post(
    "/mohen/agent/projects/:id/chats/:chat",
    guarded(async (c) => {
      if (!c.req.header("content-type")?.startsWith("application/json"))
        throw new AgentFailure(400, "无效请求。");
      const raw = await c.req.text();
      if (raw.length > 150000) throw new AgentFailure(400, "请求过长。");
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new AgentFailure(400, "无效请求。");
      }
      if (
        !body ||
        typeof body.id !== "string" ||
        typeof body.instruction !== "string" ||
        !body.context ||
        typeof body.context !== "object" ||
        Array.isArray(body.context)
      )
        throw new AgentFailure(400, "无效请求。");
      if (body.provider !== undefined && !validAgentProvider(body.provider))
        throw new AgentFailure(400, "Agent provider 无效。");
      if (!validModelSettings(body, body.provider ?? "codex"))
        throw new AgentFailure(400, "模型 ID 或思考强度无效。");
      if (
        body.fullAccessToken !== undefined &&
        ((body.provider ?? "codex") !== "codex" ||
          typeof body.fullAccessToken !== "string" ||
          !/^[a-f0-9-]{36}$/i.test(body.fullAccessToken))
      )
        throw new AgentFailure(400, "完全访问授权无效。");
      const project = await projectFor(c);
      return {
        run: publicRun(
          await adapter.mohenAgent!.start(
            project,
            {
              id: body.id,
              instruction: body.instruction,
              chatId: c.req.param("chat") ?? "",
              context: body.context,
              ...(body.provider !== undefined ? { provider: body.provider } : {}),
              ...(body.cloudConsent === true ? { cloudConsent: true } : {}),
              ...(body.fullAccessToken !== undefined
                ? { fullAccessToken: body.fullAccessToken }
                : {}),
              ...((body.provider === "sensenova" || body.provider === "workbuddy") &&
              body.projectApproval === true
                ? { projectApproval: true }
                : {}),
              ...(body.model !== undefined ? { model: body.model } : {}),
              ...(body.reasoningEffort !== undefined
                ? { reasoningEffort: body.reasoningEffort }
                : {}),
            },
            await adapter.history?.(project),
          ),
        ),
      };
    }),
  );
  // Per-item tool approvals, bound to one run/project/chat. GET lists the
  // safe projection of pending requests; POST stamps a single-use decision
  // (allow_once | reject | cancelled). Hard-denied requests (server risk
  // high) stay denied even on allow_once; see mohenAgentApproval.
  api.get(
    "/mohen/agent/projects/:id/chats/:chat/:run/approvals",
    guarded(async (c) => ({
      approvals: adapter.mohenAgent!.listApprovals(
        await projectFor(c),
        c.req.param("chat") ?? "",
        c.req.param("run") ?? "",
      ),
    })),
  );
  api.post(
    "/mohen/agent/projects/:id/chats/:chat/:run/approvals/:approval/decision",
    guarded(async (c) => {
      if (!c.req.header("content-type")?.startsWith("application/json"))
        throw new AgentFailure(400, "无效请求。");
      const raw = await c.req.text();
      if (raw.length > 4096) throw new AgentFailure(400, "请求过长。");
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new AgentFailure(400, "无效请求。");
      }
      if (!body || typeof body !== "object" || Array.isArray(body))
        throw new AgentFailure(400, "无效请求。");
      return adapter.mohenAgent!.decideApproval(
        await projectFor(c),
        c.req.param("chat") ?? "",
        c.req.param("run") ?? "",
        c.req.param("approval") ?? "",
        body,
      );
    }),
  );
  api.post(
    "/mohen/agent/projects/:id/chats/:chat/:run/stop",
    guarded(async (c) => ({
      run: publicRun(
        adapter.mohenAgent!.stop(
          await projectFor(c),
          c.req.param("chat") ?? "",
          c.req.param("run") ?? "",
        ),
      ),
    })),
  );
}
