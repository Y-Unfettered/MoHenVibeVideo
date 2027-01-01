import { spawn } from "node:child_process";
import { mkdirSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import type { WorkBuddyDelegate } from "./mohenWorkBuddyDelegate.js";
import {
  unavailableModelCatalog,
  validAgentReasoningEffort,
  validModelId,
  type AgentModel,
  type AgentModelCatalog,
  type AgentModelSettings,
} from "./mohenCodexModels.js";
import {
  approvable,
  buildApprovalRequest,
  type AgentApprovalDecision,
  type AgentApprovalOutcome,
  type AgentApprovalRequest,
} from "./mohenAgentApproval.js";

export type { AgentApprovalDecision, AgentApprovalOutcome, AgentApprovalRequest };

import {
  AcpClient,
  initialize,
  verifyWorkBuddyAuth,
  hasWorkBuddyUserInfo,
} from "./mohenWorkBuddyAcp.js";
import {
  WorkBuddyFailure,
  WORKBUDDY_TOOL_BOUNDARY_VERIFIED,
  workBuddyPromptUnavailableMessage,
  supportsWorkBuddyStructuredMode,
  cleanLabel,
  isObject,
  type WorkBuddyStatus,
  type WorkBuddyLaunch,
  type WorkBuddyProbe,
} from "./mohenWorkBuddyRuntime.js";
export { verifyWorkBuddyAuth, type WorkBuddyAuthProof } from "./mohenWorkBuddyAcp.js";
export {
  findWorkBuddy,
  workBuddyEnv,
  WorkBuddyFailure,
  WORKBUDDY_TOOL_BOUNDARY_VERIFIED,
  workBuddyPromptUnavailableMessage,
  type WorkBuddyLaunch,
  type WorkBuddyProbe,
  type WorkBuddyStatus,
} from "./mohenWorkBuddyRuntime.js";
type ConfigOption = {
  id: string;
  category?: string;
  currentValue?: string;
  values: Array<{ value: string; name: string; rate?: string }>;
};

function parseConfigOptions(value: unknown): ConfigOption[] {
  if (!Array.isArray(value)) return [];
  const options: ConfigOption[] = [];
  for (const raw of value) {
    if (!isObject(raw) || typeof raw.id !== "string" || raw.type !== "select") continue;
    const values: ConfigOption["values"] = [];
    const collect = (items: unknown) => {
      if (!Array.isArray(items)) return;
      for (const item of items) {
        if (!isObject(item)) continue;
        if (typeof item.value === "string")
          values.push({
            value: item.value,
            name: cleanLabel(item.name, item.value),
            ...(typeof item.description === "string" &&
            /^x\d{1,3}(?:\.\d{1,4})?$/i.test(item.description)
              ? { rate: item.description }
              : {}),
          });
        else collect(item.options); // grouped select options
      }
    };
    collect(raw.options);
    if (!values.length) continue;
    options.push({
      id: raw.id,
      ...(typeof raw.category === "string" ? { category: raw.category } : {}),
      ...(typeof raw.currentValue === "string" ? { currentValue: raw.currentValue } : {}),
      values,
    });
  }
  return options;
}

const modelOption = (options: ConfigOption[]) =>
  options.find((o) => o.category === "model" && o.id === "model") ??
  options.find((o) => o.id === "model") ??
  options.find((o) => o.category === "model");
const thoughtOption = (options: ConfigOption[]) =>
  options.find((o) => o.category === "thought_level") ??
  options.find((o) => ["thought_level", "reasoning_effort", "effort", "thinking"].includes(o.id));

/** Project an ACP session setup response into the shared model catalog shape. */
export function workBuddyCatalogFromSession(result: unknown): AgentModelCatalog {
  if (!isObject(result)) return unavailableModelCatalog("WorkBuddy 未返回模型目录。");
  const options = parseConfigOptions(result.configOptions);
  const thought = thoughtOption(options);
  // Preserve provider-announced tiers verbatim (including "max"/"auto");
  // never hard-fit them to the Codex enum.
  const efforts = [
    ...new Set((thought?.values ?? []).map((v) => v.value).filter(validAgentReasoningEffort)),
  ];
  const defaultEffort =
    thought?.currentValue && validAgentReasoningEffort(thought.currentValue)
      ? thought.currentValue
      : undefined;
  const withEfforts = (model: Omit<AgentModel, "reasoningEfforts">): AgentModel => ({
    ...model,
    reasoningEfforts: efforts,
    reasoningControl: efforts.length ? "reported" : "not-reported",
    ...(defaultEffort && efforts.includes(defaultEffort)
      ? { defaultReasoningEffort: defaultEffort }
      : {}),
  });

  const models: AgentModel[] = [];
  const option = modelOption(options);
  if (option) {
    for (const value of option.values) {
      if (!validModelId(value.value) || models.some((m) => m.id === value.value)) continue;
      models.push(
        withEfforts({
          id: value.value,
          label:
            value.name +
            (value.value.endsWith("-paid") ? "（付费标识）" : "") +
            (value.rate ? " · " + value.rate : ""),
          ...(value.rate
            ? { note: "WorkBuddy 当前公布倍率 " + value.rate + "；以服务端实际计费为准。" }
            : value.value.endsWith("-paid")
              ? { note: "账号目录中的付费模型 ID" }
              : {}),
          isDefault: option.currentValue === value.value,
        }),
      );
    }
  }
  // Legacy ACP model state (models.availableModels) is discovery metadata
  // only: without a settable model config option those IDs cannot actually
  // be selected via session/set_config_option, so they must never be shown
  // as selectable catalog entries.
  const legacyOnly =
    !option && isObject(result.models) && Array.isArray(result.models.availableModels);
  return {
    source: "workbuddy",
    models,
    message: models.length
      ? "来自本机 WorkBuddy ACP 会话的实际模型与思考档位；账号可用性以每次执行结果为准。"
      : legacyOnly
        ? "WorkBuddy 仅公布了旧版模型列表，未公布可设置的模型选项；这些模型不可选，将使用其默认模型。"
        : "WorkBuddy ACP 握手成功，但未公布可选模型；将使用其默认模型。",
  };
}

const signedOutStatus: WorkBuddyStatus = {
  state: "signed-out",
  message: "已检测到 WorkBuddy，独立配置尚未登录。请点击独立登录，在官方窗口完成授权。",
};
const unprovenAuthStatus: WorkBuddyStatus = {
  state: "signed-out",
  message:
    "WorkBuddy ACP 握手成功，但未能以无推理方式证明隔离配置已登录（无 auth/status 已认证结果或用户信息），按未登录处理。真实登录需单独授权后在隔离配置中完成；不会复用桌面应用登录。",
};

/**
 * Real status probe in an isolated profile and probe directory. No prompt
 * is sent, so no inference is consumed. "ready" requires explicit
 * no-inference auth proof (see verifyWorkBuddyAuth); initialize/session/new
 * success or file existence alone never yields "ready".
 */
export async function probeWorkBuddy({
  launch,
  configDir,
  probeDir,
  spawnProcess = spawn,
  handshakeTimeoutMs,
  interactiveLogin = false,
  openAuthUrl,
}: {
  interactiveLogin?: boolean;
  openAuthUrl?: (url: string) => void;
  launch: WorkBuddyLaunch | null;
  configDir: string;
  probeDir: string;
  spawnProcess?: typeof spawn;
  handshakeTimeoutMs?: number;
}): Promise<WorkBuddyProbe> {
  if (!launch)
    return {
      status: {
        state: "missing",
        message: "未检测到 WorkBuddy 桌面版或官方 CodeBuddy CLI。请检查安装目录和 PATH。",
      },
      catalog: unavailableModelCatalog("未检测到官方 CodeBuddy CLI。"),
    };
  let client: AcpClient | undefined;
  try {
    mkdirSync(probeDir, { recursive: true, mode: 0o700 });
    if (lstatSync(probeDir).isSymbolicLink() || realpathSync(probeDir) !== resolve(probeDir))
      throw new WorkBuddyFailure("config", "WorkBuddy 探测目录异常。");
    const updates = new Map<string, { catalog: AgentModelCatalog; time: number }>();
    client = new AcpClient(
      launch,
      probeDir,
      configDir,
      (method, params) => {
        if (
          method !== "session/update" ||
          !isObject(params) ||
          typeof params.sessionId !== "string" ||
          !isObject(params.update) ||
          params.update.sessionUpdate !== "config_option_update"
        )
          return;
        const candidate = workBuddyCatalogFromSession(params.update);
        if (candidate.models.length)
          updates.set(params.sessionId, { catalog: candidate, time: Date.now() });
      },
      spawnProcess,
      undefined,
      {
        discovery: true,
        interactiveLogin,
        openAuthUrl,
      },
    );
    const init = await initialize(client, handshakeTimeoutMs);
    let proof = await verifyWorkBuddyAuth(client, init, handshakeTimeoutMs);
    if (interactiveLogin && proof.state !== "authenticated") {
      // China WorkBuddy advertises internal (WeChat); external is the
      // international Google/GitHub flow. Never force reauthentication of
      // an already authenticated profile (authenticate may log it out).
      const methodId = ["internal", "external"].find((method) => init.authMethods.includes(method));
      if (!methodId)
        throw new WorkBuddyFailure("auth", "CLI 没有公布受支持的微信或国际站登录方式。");
      const result = await client.request("authenticate", { methodId }, 150_000);
      proof = hasWorkBuddyUserInfo(result)
        ? { state: "authenticated", source: "authenticate" }
        : await verifyWorkBuddyAuth(client, init, handshakeTimeoutMs);
    }
    if (proof.state === "unauthenticated")
      return { status: signedOutStatus, catalog: unavailableModelCatalog(signedOutStatus.message) };
    const session = await client.request("session/new", { cwd: probeDir, mcpServers: [] });
    if (!isObject(session) || typeof session.sessionId !== "string" || !session.sessionId)
      throw new WorkBuddyFailure("protocol", "WorkBuddy ACP 未返回有效会话。");
    let catalog = updates.get(session.sessionId)?.catalog ?? workBuddyCatalogFromSession(session);
    // Windows WorkBuddy can first announce a nonempty stale directory, then
    // asynchronously publish the real account's current model/rate catalog.
    // Give even nonempty initial catalogs a short refresh window; never
    // merge removed models into a freshly announced directory.
    if (proof.state === "authenticated" && launch.bundled) {
      const start = Date.now();
      const until = start + 30_000;
      while (Date.now() < until) {
        const update = updates.get(session.sessionId);
        if (update) catalog = update.catalog;
        if (
          catalog.models.length &&
          Date.now() >= start + 5_000 &&
          (!update || Date.now() >= update.time + 1_000)
        )
          break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    if (proof.state !== "authenticated") {
      // Models may be advertised before login; that is discovery only and
      // must never be reported as ready or used to start a run.
      return {
        status: unprovenAuthStatus,
        catalog: { ...catalog, message: unprovenAuthStatus.message },
      };
    }
    // The real 5.13.2 model-only validation used JSON actions and MoHen's
    // own scoped project tools, not WorkBuddy's native tool execution.
    // The old direct ACP prompt path is still gated independently.
    if (supportsWorkBuddyStructuredMode(launch) && catalog.models.length)
      return {
        status: {
          state: "ready",
          executionIsolation: true,
          message:
            "WorkBuddy 已独立登录 · 模型生成结构化操作，MoHen 负责受控项目工具（非系统级沙箱）。",
        },
        catalog,
      };
    // Other builds must not be marked ready using an unverified pathway.
    return {
      status: WORKBUDDY_TOOL_BOUNDARY_VERIFIED
        ? {
            state: "ready",
            executionIsolation: true,
            message: "WorkBuddy 已在隔离配置中登录 · 本机 ACP 执行",
          }
        : {
            state: "unavailable",
            executionIsolation: false,
            message: workBuddyPromptUnavailableMessage,
          },
      catalog: WORKBUDDY_TOOL_BOUNDARY_VERIFIED
        ? catalog
        : { ...catalog, message: workBuddyPromptUnavailableMessage },
    };
  } catch (error) {
    if (error instanceof WorkBuddyFailure && error.kind === "auth")
      return { status: signedOutStatus, catalog: unavailableModelCatalog(signedOutStatus.message) };
    const message =
      interactiveLogin && error instanceof WorkBuddyFailure && error.kind === "timeout"
        ? "WorkBuddy 登录超时。若没有打开官方授权页，请检查本机工作台的浏览器和网络权限。暂不可发送。"
        : error instanceof WorkBuddyFailure
          ? error.message
          : "WorkBuddy ACP 检测失败，请检查 CLI 安装与版本。";
    return {
      status: { state: "unavailable", message },
      catalog: unavailableModelCatalog(message),
    };
  } finally {
    client?.dispose();
    await client?.closedProcess();
  }
}

export interface WorkBuddyRunCallbacks {
  onSession(sessionId: string): void;
  onText(text: string): void;
  onActivity(activity: string): void;
  /** Raw ACP session/update params for redacted trace projection by the caller. */
  onUpdate(params: unknown): void;
  onPermissionRejected(request: AgentApprovalRequest, outcome: AgentApprovalOutcome): void;
  /**
   * Optional per-item approver (future UI). When absent, every tool
   * permission request is rejected. Decisions are single-use, expiring,
   * and high-risk/outside-project requests are denied regardless.
   */
  onApprovalRequest?(request: AgentApprovalRequest): Promise<AgentApprovalDecision | undefined>;
}

export interface WorkBuddyRunHandle {
  done: Promise<{ sessionId: string; stopReason: string }>;
  cancel(): void;
}

/**
 * One ACP prompt turn in the project directory. Authentication must be
 * proven without inference before any session/prompt. Session load replays
 * history; replayed chunks are not treated as new output. Tool permissions
 * follow the per-item approval contract (default reject); a run with any
 * denied permission fails as incomplete instead of completed creation.
 */
export function startWorkBuddyRun({
  launch,
  configDir,
  projectDir,
  prompt,
  settings,
  previousSessionId,
  callbacks,
  spawnProcess = spawn,
  handshakeTimeoutMs,
  approvalTtlMs,
  toolBoundaryVerified = WORKBUDDY_TOOL_BOUNDARY_VERIFIED,
  delegate,
}: {
  launch: WorkBuddyLaunch;
  configDir: string;
  projectDir: string;
  prompt: string;
  settings: AgentModelSettings;
  previousSessionId?: string;
  callbacks: WorkBuddyRunCallbacks;
  spawnProcess?: typeof spawn;
  handshakeTimeoutMs?: number;
  approvalTtlMs?: number;
  /**
   * Only a verified mandatory tool boundary (official documented
   * restriction + controlled-fixture proof) may set this. Production
   * callers never do today; tests use it with fake ACP fixtures.
   */
  toolBoundaryVerified?: boolean;
  delegate?: WorkBuddyDelegate;
}): WorkBuddyRunHandle {
  if (!toolBoundaryVerified) {
    // Fail closed before spawning anything: no prompt, no inference, and
    // no claim that built-in tools are project-only or per-item gated.
    return {
      done: Promise.reject(new WorkBuddyFailure("unavailable", workBuddyPromptUnavailableMessage)),
      cancel() {},
    };
  }
  // Delegated runs never hand the actual project's cwd to the CLI. Only
  // MoHen has the project root; the CLI uses a dedicated blank workspace.
  const executionDir = delegate ? join(configDir, "delegated-workspace") : projectDir;
  if (delegate) mkdirSync(executionDir, { recursive: true, mode: 0o700 });
  if (
    delegate &&
    (lstatSync(executionDir).isSymbolicLink() ||
      realpathSync(executionDir) !== resolve(executionDir))
  )
    throw new WorkBuddyFailure("config", "WorkBuddy 代理工作目录异常。");
  let sessionId = "";
  let replaying = false;
  let cancelled = false;
  let permissionDenied = 0;
  let protocolViolation: string | undefined;
  let clientRef: AcpClient | undefined;
  const violate = (message: string) => {
    if (protocolViolation) return;
    protocolViolation = message;
    callbacks.onActivity("WorkBuddy 协议违规，已停止本轮");
    if (sessionId) clientRef?.notify("session/cancel", { sessionId });
    clientRef?.dispose();
  };
  const client = new AcpClient(
    launch,
    executionDir,
    configDir,
    (method, params) => {
      if (cancelled || protocolViolation || replaying) return;
      if (method === "mohen/permission_rejected") {
        // Counted in the approval onRejected hook below.
        callbacks.onActivity("WorkBuddy 请求了未授权操作，已拒绝");
        return;
      }
      if (method !== "session/update" || !isObject(params) || !isObject(params.update)) return;
      // Updates before the session is established, or for another session,
      // are never exposed as this run's output/trace/activity.
      if (!sessionId || params.sessionId !== sessionId) return;
      const update = params.update;
      // Actual delegated calls are traced by the MoHen tool executor.
      // Provider-reported tool events are not proof that a tool ran.
      if (
        delegate &&
        (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update")
      ) {
        return;
      }
      if (
        (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") &&
        update.status !== "pending"
      ) {
        // Direct tool execution without a prior approved permission
        // request is a protocol violation: stop the run as incomplete.
        // A merely announced (pending) tool call is not execution.
        const toolCallId = typeof update.toolCallId === "string" ? update.toolCallId : undefined;
        const grant = toolCallId ? clientRef?.approvedTools.get(toolCallId) : undefined;
        if (!grant || !toolCallId) {
          violate("WorkBuddy 未经逐项授权直接执行了工具，已停止本轮且不计为完成创建。");
          return;
        }
        const { request } = grant;
        // Partial ACP updates can omit the kind or locations. Re-evaluate every
        // supplied target and input, and consume the grant at its terminal event.
        const actual = buildApprovalRequest({
          provider: "workbuddy",
          projectDir,
          params: {
            toolCall: {
              kind: request.tool.kind,
              ...(request.path ? { locations: [{ path: request.path }] } : {}),
              ...update,
            },
          },
        });
        const terminal = update.status === "completed" || update.status === "failed";
        if (
          !approvable(actual) ||
          actual.path !== request.path ||
          actual.tool.kind !== request.tool.kind ||
          (grant.started && update.sessionUpdate === "tool_call") ||
          (!grant.started && Date.now() >= Date.parse(request.expiresAt)) ||
          (!terminal && update.status !== "in_progress" && update.status !== undefined)
        ) {
          violate("WorkBuddy 操作与单次授权不符，已停止本轮。");
          return;
        }
        grant.started = true;
        if (terminal) clientRef?.approvedTools.delete(toolCallId);
      }
      callbacks.onUpdate(params);
      switch (update.sessionUpdate) {
        case "agent_message_chunk": {
          if (replaying) return;
          const content = isObject(update.content) ? update.content : {};
          if (content.type === "text" && typeof content.text === "string" && content.text) {
            callbacks.onText(content.text);
            callbacks.onActivity("WorkBuddy 正在回复…");
          }
          return;
        }
        case "tool_call":
        case "tool_call_update":
          if (!replaying) callbacks.onActivity("WorkBuddy 正在执行本机工具…");
          return;
        case "plan":
          if (!replaying) callbacks.onActivity("WorkBuddy 已更新任务清单");
          return;
        default:
          // agent_thought_chunk and unknown updates are never surfaced/stored.
          return;
      }
    },
    spawnProcess,
    {
      projectDir,
      ...(approvalTtlMs !== undefined ? { ttlMs: approvalTtlMs } : {}),
      requestApproval: callbacks.onApprovalRequest,
      onRejected(request, outcome) {
        permissionDenied++;
        callbacks.onPermissionRejected(request, outcome);
      },
      onViolation(message) {
        permissionDenied++;
        violate(message);
      },
    },
    { delegate },
  );
  clientRef = client;

  const done = (async () => {
    try {
      const init = await initialize(client, handshakeTimeoutMs);
      const proof = await verifyWorkBuddyAuth(client, init, handshakeTimeoutMs);
      if (proof.state !== "authenticated")
        throw new WorkBuddyFailure(
          "auth",
          proof.state === "unauthenticated" ? signedOutStatus.message : unprovenAuthStatus.message,
        );
      const { loadSession } = init;
      if (delegate && !init.delegateToolsSupport)
        throw new WorkBuddyFailure("protocol", "WorkBuddy 未声明支持公开工具代理。");
      let session: unknown;
      if (previousSessionId && loadSession) {
        sessionId = previousSessionId;
        replaying = true;
        try {
          session = await client.request("session/load", {
            sessionId: previousSessionId,
            cwd: executionDir,
            mcpServers: [],
          });
          sessionId = previousSessionId;
        } catch (error) {
          if (error instanceof WorkBuddyFailure && error.kind === "auth") throw error;
          sessionId = "";
          session = await client.request("session/new", { cwd: executionDir, mcpServers: [] });
        } finally {
          replaying = false;
        }
      } else {
        session = await client.request("session/new", { cwd: executionDir, mcpServers: [] });
      }
      if (!sessionId) {
        if (!isObject(session) || typeof session.sessionId !== "string" || !session.sessionId)
          throw new WorkBuddyFailure("protocol", "WorkBuddy ACP 未返回有效会话。");
        sessionId = session.sessionId;
      }
      if (delegate) {
        delegate.bind(sessionId);
        const registered = await client.request("_codebuddy.ai/delegateToolsChanged", {
          sessionId,
          providerId: "mohen_studio",
          changeType: "added",
          tools: delegate.definitions,
        });
        if (!isObject(registered))
          throw new WorkBuddyFailure("protocol", "WorkBuddy 未确认工具代理注册。");
      }
      callbacks.onSession(sessionId);

      // Apply only selections the agent actually advertised for this session.
      let options = parseConfigOptions(isObject(session) ? session.configOptions : undefined);
      const catalog = workBuddyCatalogFromSession(session);
      if (settings.model) {
        const option = modelOption(options);
        if (!option || !catalog.models.some((m) => m.id === settings.model))
          throw new WorkBuddyFailure(
            "config",
            "所选 WorkBuddy 模型未在实际目录中公布，已停止发送。",
          );
        if (option.currentValue !== settings.model) {
          const changed = await client.request("session/set_config_option", {
            sessionId,
            configId: option.id,
            value: settings.model,
          });
          options = parseConfigOptions(isObject(changed) ? changed.configOptions : undefined);
          if (modelOption(options)?.currentValue !== settings.model)
            throw new WorkBuddyFailure("config", "WorkBuddy 未确认所选模型，已停止发送。");
        }
      }
      if (settings.reasoningEffort) {
        const option = thoughtOption(options);
        if (!option || !option.values.some((v) => v.value === settings.reasoningEffort))
          throw new WorkBuddyFailure(
            "config",
            "所选思考强度未在 WorkBuddy 实际档位中公布，已停止发送。",
          );
        if (option.currentValue !== settings.reasoningEffort) {
          const changed = await client.request("session/set_config_option", {
            sessionId,
            configId: option.id,
            value: settings.reasoningEffort,
          });
          options = parseConfigOptions(isObject(changed) ? changed.configOptions : undefined);
          if (
            thoughtOption(options)?.currentValue !== settings.reasoningEffort ||
            (settings.model && modelOption(options)?.currentValue !== settings.model)
          )
            throw new WorkBuddyFailure("config", "WorkBuddy 未确认模型及思考档位，已停止发送。");
        }
      }
      if (cancelled) throw new WorkBuddyFailure("cancelled", "任务已取消。");
      callbacks.onActivity("正在理解任务…");
      const result = await client.request(
        "session/prompt",
        { sessionId, prompt: [{ type: "text", text: prompt }] },
        0, // The caller's run deadline governs the whole turn.
      );
      if (protocolViolation) throw new WorkBuddyFailure("permission", protocolViolation);
      const stopReason =
        isObject(result) && typeof result.stopReason === "string" ? result.stopReason : undefined;
      if (cancelled || stopReason === "cancelled")
        throw new WorkBuddyFailure("cancelled", "任务已取消。");
      // Missing or unknown stopReason is never defaulted to end_turn.
      if (stopReason !== "end_turn")
        throw new WorkBuddyFailure(
          "protocol",
          stopReason
            ? `WorkBuddy 本轮未正常完成（${stopReason}）。`
            : "WorkBuddy 未返回有效的 stopReason，本轮不计为完成。",
        );
      if (permissionDenied > 0)
        throw new WorkBuddyFailure(
          "permission",
          `WorkBuddy 有 ${permissionDenied} 项操作未获授权已被拒绝，本轮未完成创建；已保留公开进度，请检查项目文件后重新发起并逐项批准。`,
        );
      if (delegate) delegate.commit();
      return { sessionId, stopReason };
    } catch (error) {
      if (protocolViolation) throw new WorkBuddyFailure("permission", protocolViolation);
      throw error;
    } finally {
      client.dispose();
      await client.closedProcess();
      delegate?.close();
    }
  })();

  return {
    done,
    cancel() {
      if (cancelled) return;
      cancelled = true;
      if (sessionId) {
        client.notify("session/cancel", { sessionId });
        // Give the provider a bounded chance to acknowledge cancellation
        // before terminating its process tree. No updates are accepted
        // after cancelled has been set.
        const stop = setTimeout(() => client.dispose(), 400);
        stop.unref();
      } else client.dispose();
    },
  };
}
