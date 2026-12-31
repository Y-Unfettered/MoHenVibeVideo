import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import {
  unavailableModelCatalog,
  validAgentReasoningEffort,
  validModelId,
  type AgentModel,
  type AgentModelCatalog,
  type AgentModelSettings,
} from "./mohenCodexModels.js";
import {
  AgentApprovalGate,
  approvable,
  buildApprovalRequest,
  type AgentApprovalDecision,
  type AgentApprovalOutcome,
  type AgentApprovalRequest,
} from "./mohenAgentApproval.js";

export type { AgentApprovalDecision, AgentApprovalOutcome, AgentApprovalRequest };

export type WorkBuddyLaunch = { command: string; prefix: string[] };
export type WorkBuddyStatus = {
  state: "disabled" | "missing" | "signed-out" | "ready" | "unavailable";
  message: string;
};
export type WorkBuddyProbe = { status: WorkBuddyStatus; catalog: AgentModelCatalog };

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject =>
  !!value && typeof value === "object" && !Array.isArray(value);
const cleanLabel = (value: unknown, fallback: string) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .trim()
        .slice(0, 128) || fallback
    : fallback;

export class WorkBuddyFailure extends Error {
  constructor(
    public kind:
      | "auth"
      | "protocol"
      | "timeout"
      | "exit"
      | "cancelled"
      | "config"
      | "permission"
      | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "WorkBuddyFailure";
  }
}

/**
 * Locate only the official `codebuddy` CLI on PATH. A desktop app bundle is
 * deliberately not guessed: its bundled CLI may require the unverified
 * `--acp --serve` variant and its login state must not be reused.
 */
export function findWorkBuddy(
  env = process.env,
  platform = process.platform,
): WorkBuddyLaunch | null {
  const folders = (env.PATH ?? env.Path ?? "").split(delimiter).filter((p) => p && isAbsolute(p));
  for (const folder of folders) {
    const native = join(folder, platform === "win32" ? "codebuddy.exe" : "codebuddy");
    if (existsSync(native)) return { command: native, prefix: [] };
    if (platform === "win32" && existsSync(join(folder, "codebuddy.cmd"))) {
      // Resolve npm's .cmd wrapper to the package entry point and run it with
      // Node directly; never invoke a shell with user-controlled input.
      const entries = [
        join(folder, "node_modules", "@tencent-ai", "codebuddy-code", "bin", "codebuddy.js"),
        join(folder, "node_modules", "@tencent-ai", "codebuddy-code", "bin", "codebuddy"),
      ];
      const entry = entries.find((p) => existsSync(p));
      const node = folders.map((p) => join(p, "node.exe")).find((p) => existsSync(p));
      if (entry && node) return { command: node, prefix: [entry] };
    }
  }
  return null;
}

/**
 * Environment for the isolated WorkBuddy profile: an explicit whitelist,
 * never an inherited copy. HOME/USERPROFILE and the XDG/AppData roots point
 * inside the isolated profile so global rules, MCP config and desktop
 * login state under the real home are not read. Every credential-shaped
 * variable (GH_TOKEN/GITHUB_TOKEN included) is dropped by construction:
 * only the named keys below survive. No undocumented env/config switch is
 * invented to disable global rules/MCP/auto-approval; prompt execution
 * stays fail-closed until a mandatory tool boundary is verified (see
 * WORKBUDDY_TOOL_BOUNDARY_VERIFIED).
 */
const workBuddyEnvAllowlist = [
  "PATH",
  "Path",
  "PATHEXT",
  "SystemRoot",
  "windir",
  "SystemDrive",
  "ComSpec",
  "LANG",
  "LC_ALL",
  "TZ",
  "TERM",
] as const;

export function workBuddyEnv(configDir: string, base = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of workBuddyEnvAllowlist) {
    const value = base[key];
    if (value !== undefined) env[key] = value;
  }
  const home = join(configDir, "home");
  env.HOME = home;
  env.USERPROFILE = home;
  env.APPDATA = join(home, "AppData", "Roaming");
  env.LOCALAPPDATA = join(home, "AppData", "Local");
  env.XDG_CONFIG_HOME = join(home, ".config");
  env.XDG_CACHE_HOME = join(home, ".cache");
  env.XDG_DATA_HOME = join(home, ".local", "share");
  env.TMP = join(configDir, "tmp");
  env.TEMP = join(configDir, "tmp");
  env.TMPDIR = join(configDir, "tmp");
  env.CODEBUDDY_CONFIG_DIR = configDir;
  env.DISABLE_AUTOUPDATER = "1";
  return env;
}

/**
 * Mandatory tool-access boundary for prompt execution.
 *
 * ACP `clientCapabilities.fs/terminal = false` only means this client does
 * not proxy filesystem/terminal requests; it does NOT sandbox the CLI's
 * built-in tools at OS level, and cwd + isolated config dir do not prove
 * project-only access or per-item confirmation for built-in tools. Prompt
 * execution therefore fails closed until BOTH exist:
 *  1. an official, documented mandatory restriction (sandbox/allowlist)
 *     that the CLI cannot bypass from global config, and
 *  2. a controlled-fixture verification that tool access outside the
 *     approved boundary is actually denied.
 * Neither is available today, so this stays false in production. Status
 * and model discovery (no prompt, no inference) may still run with
 * warnings; sending a prompt may not.
 */
export const WORKBUDDY_TOOL_BOUNDARY_VERIFIED = false;
export const workBuddyPromptUnavailableMessage =
  "WorkBuddy 提示执行已按安全边界停用：尚未验证 CLI 内置工具的强制隔离（ACP 客户端能力关闭不等于操作系统级沙箱），无法保证仅访问当前项目并逐项确认。状态与模型目录仅供发现，不会发送提示或消耗推理。";

type ConfigOption = {
  id: string;
  category?: string;
  currentValue?: string;
  values: Array<{ value: string; name: string }>;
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
          values.push({ value: item.value, name: cleanLabel(item.name, item.value) });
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
  options.find((o) => ["thought_level", "reasoning_effort", "effort"].includes(o.id));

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
          label: value.name,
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

type RpcError = { code?: number; message: string };
const authError = (error: RpcError) =>
  /auth|login|log in|sign in|unauthorized|401|credential/i.test(error.message);

class AcpClient {
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }
  >();
  private closed = false;
  private bannerLines = 0;
  private totalBytes = 0;
  private approvalGate = new AgentApprovalGate();
  /** Tool calls whose permission was approved once via the gate. */
  readonly approvedToolCallIds = new Set<string>();
  /** Tool calls that went through session/request_permission at all. */
  readonly permissionToolCallIds = new Set<string>();
  readonly child: ChildProcessWithoutNullStreams;

  constructor(
    launch: WorkBuddyLaunch,
    cwd: string,
    configDir: string,
    private onNotification: (method: string, params: unknown) => void,
    spawnProcess: typeof spawn = spawn,
    private approval?: {
      projectDir: string;
      ttlMs?: number;
      requestApproval?: (
        request: AgentApprovalRequest,
      ) => Promise<AgentApprovalDecision | undefined>;
      onRejected: (request: AgentApprovalRequest, outcome: AgentApprovalOutcome) => void;
      /** Protocol violation that must stop the run (e.g. malformed allow_once). */
      onViolation?: (message: string) => void;
    },
  ) {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    mkdirSync(join(configDir, "home"), { recursive: true, mode: 0o700 });
    mkdirSync(join(configDir, "tmp"), { recursive: true, mode: 0o700 });
    this.child = spawnProcess(launch.command, [...launch.prefix, "--acp"], {
      cwd,
      env: workBuddyEnv(configDir),
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    }) as ChildProcessWithoutNullStreams;
    // Diagnostics may contain banners, paths or credential hints: drain and drop.
    this.child.stderr.resume();
    this.child.stdin.on("error", () =>
      this.fail(new WorkBuddyFailure("exit", "WorkBuddy ACP 输入已关闭。")),
    );
    this.child.once("error", () =>
      this.fail(new WorkBuddyFailure("exit", "WorkBuddy CLI 无法启动，请检查安装。")),
    );
    this.child.once("close", () => {
      if (!this.closed)
        this.fail(new WorkBuddyFailure("exit", "WorkBuddy ACP 进程已退出。"));
    });
    const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => this.onLine(line));
  }

  private fail(error: Error) {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private send(value: unknown) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(value) + "\n");
  }

  private onLine(line: string) {
    if (this.closed) return;
    this.totalBytes += Buffer.byteLength(line, "utf8");
    if (line.length > 2_000_000 || this.totalBytes > 64_000_000) {
      this.fail(new WorkBuddyFailure("protocol", "WorkBuddy ACP 输出超过安全上限，已停止。"));
      this.kill();
      return;
    }
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      // Some builds print a bounded non-JSON banner before ACP starts. It is
      // never stored or surfaced; a real JSON-RPC handshake must still follow.
      if (++this.bannerLines > 20) {
        this.fail(new WorkBuddyFailure("protocol", "WorkBuddy ACP 握手失败：输出不是 ACP JSON-RPC。"));
        this.kill();
      }
      return;
    }
    if (!isObject(message)) return;
    const id = typeof message.id === "number" ? message.id : undefined;
    if (id !== undefined && (message.result !== undefined || message.error !== undefined)) {
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      if (pending.timer) clearTimeout(pending.timer);
      if (isObject(message.error)) {
        const error: RpcError = {
          ...(typeof message.error.code === "number" ? { code: message.error.code } : {}),
          message: typeof message.error.message === "string" ? message.error.message : "",
        };
        pending.reject(
          authError(error)
            ? new WorkBuddyFailure("auth", "WorkBuddy 尚未在隔离配置中登录。")
            : new WorkBuddyFailure("protocol", "WorkBuddy ACP 请求被拒绝。"),
        );
      } else pending.resolve(message.result);
      return;
    }
    if (typeof message.method !== "string") return;
    if (message.id !== undefined) {
      // Agent -> client request. Permissions are never auto-approved in this
      // backend: choose an explicit reject option when offered, otherwise
      // report cancellation. Filesystem/terminal proxying is not advertised,
      // so those requests are refused as unsupported.
      if (message.method === "session/request_permission") {
        void this.handlePermission(message.id, message.params);
      } else {
        this.send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: "Client capability not supported" },
        });
      }
      return;
    }
    this.onNotification(message.method, message.params);
  }

  /**
   * Per-item approval enforcement. Without a wired approver (current UI
   * state) every request is rejected. With an approver, only a valid,
   * unexpired, single-use allow_once decision for a low/medium in-project
   * request selects the agent's allow_once option; allow_always is never
   * selected or inherited.
   */
  private async handlePermission(id: unknown, params: unknown) {
    const request = buildApprovalRequest({
      provider: "workbuddy",
      params,
      projectDir: this.approval?.projectDir ?? process.cwd(),
      ...(this.approval?.ttlMs !== undefined ? { ttlMs: this.approval.ttlMs } : {}),
    });
    let decision: AgentApprovalDecision | undefined;
    if (this.approval?.requestApproval && approvable(request)) {
      try {
        decision = await Promise.race([
          this.approval.requestApproval(request),
          new Promise<undefined>((resolve) =>
            setTimeout(resolve, Math.max(0, Date.parse(request.expiresAt) - Date.now())),
          ),
        ]);
      } catch {
        decision = undefined;
      }
    }
    const toolCallId =
      isObject(params) && isObject(params.toolCall) && typeof params.toolCall.toolCallId === "string"
        ? params.toolCall.toolCallId
        : undefined;
    if (toolCallId) this.permissionToolCallIds.add(toolCallId);
    const outcome = this.approvalGate.evaluate(request, decision);
    const offered =
      isObject(params) && Array.isArray(params.options) ? params.options.filter(isObject) : [];
    const allowOnce = offered.find(
      (o) => o.kind === "allow_once" && typeof o.optionId === "string" && o.optionId.length > 0,
    );
    const rejectOnce = offered.find(
      (o) => o.kind === "reject_once" && typeof o.optionId === "string" && o.optionId.length > 0,
    );
    if (outcome.allowed && !allowOnce) {
      // Approved by the user but the agent offered no well-formed
      // allow_once option: protocol violation, fail closed. Never fall
      // back to allow_always or any other option kind.
      this.send({ jsonrpc: "2.0", id, result: { outcome: { outcome: "cancelled" } } });
      this.approval?.onRejected(request, { allowed: false, reason: "invalid" });
      this.approval?.onViolation?.(
        "WorkBuddy 权限请求缺少有效的 allow_once 选项，已按协议违规停止本轮。",
      );
      return;
    }
    if (outcome.allowed && toolCallId) this.approvedToolCallIds.add(toolCallId);
    const selected = outcome.allowed ? allowOnce : rejectOnce;
    this.send({
      jsonrpc: "2.0",
      id,
      result: {
        outcome:
          selected && typeof selected.optionId === "string"
            ? { outcome: "selected", optionId: selected.optionId }
            : { outcome: "cancelled" },
      },
    });
    if (!outcome.allowed) {
      this.approval?.onRejected(request, outcome);
      this.onNotification("mohen/permission_rejected", { request, outcome });
    }
  }

  request(method: string, params: unknown, timeoutMs = 15_000): Promise<unknown> {
    if (this.closed) return Promise.reject(new WorkBuddyFailure("exit", "WorkBuddy ACP 已关闭。"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new WorkBuddyFailure("timeout", "WorkBuddy ACP 请求超时。"));
              this.kill();
            }, timeoutMs)
          : undefined;
      timer?.unref();
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown) {
    this.send({ jsonrpc: "2.0", method, params });
  }

  kill() {
    const child = this.child;
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === "win32") {
      const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.once("error", () => child.kill());
    } else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill();
      }
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            process.kill(-child.pid!, "SIGKILL");
          } catch {}
        }
      }, 1500);
      timer.unref();
    }
  }

  dispose() {
    const wasClosed = this.closed;
    this.closed = true;
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(new WorkBuddyFailure("cancelled", "WorkBuddy ACP 已停止。"));
    }
    this.pending.clear();
    try {
      this.child.stdin.end();
    } catch {}
    if (!wasClosed) this.kill();
  }
}

type InitializeInfo = {
  loadSession: boolean;
  authMethods: string[];
  authStatusCapable: boolean;
};

async function initialize(client: AcpClient, timeoutMs = 15_000): Promise<InitializeInfo> {
  const result = await client.request(
    "initialize",
    {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "mohen_studio", title: "MoHen Studio", version: "0.1.0" },
    },
    timeoutMs,
  );
  if (!isObject(result) || result.protocolVersion !== 1)
    throw new WorkBuddyFailure("protocol", "WorkBuddy ACP 协议版本不受支持。");
  const capabilities = isObject(result.agentCapabilities) ? result.agentCapabilities : {};
  const authCapabilities = isObject(capabilities.auth) ? capabilities.auth : {};
  const authMethods = Array.isArray(result.authMethods)
    ? result.authMethods
        .filter(isObject)
        .map((m) => (typeof m.id === "string" ? m.id : ""))
        .filter(Boolean)
    : [];
  return {
    loadSession: capabilities.loadSession === true,
    authMethods,
    // ACP auth/status is supported only when advertised as an object ({}).
    authStatusCapable: isObject(authCapabilities.status),
  };
}

export type WorkBuddyAuthProof =
  | { state: "authenticated"; source: "auth/status" | "getUserInfo" }
  | { state: "unauthenticated"; source: "auth/status" | "getUserInfo" }
  | { state: "unproven"; source: "none" };

function hasUserInfo(value: unknown): boolean {
  if (!isObject(value)) return false;
  const meta = isObject(value._meta) ? value._meta : {};
  const candidates = [value, value.userinfo, meta["codebuddy.ai/userinfo"], meta.userinfo];
  return candidates.some(
    (c) =>
      isObject(c) &&
      ((typeof c.userId === "string" && c.userId.trim().length > 0) ||
        (typeof c.userName === "string" && c.userName.trim().length > 0)),
  );
}

/**
 * No-inference authentication proof, fail-closed.
 *
 * `initialize` + `session/new` succeeding (even with a model catalog) does
 * NOT prove authentication: unauthenticated agents may do both. Ready
 * requires an explicit signal in the isolated profile:
 *  1. ACP `auth/status` when advertised via agentCapabilities.auth.status
 *     (read-only; state authenticated/not_required), or
 *  2. CodeBuddy's public `_codebuddy.ai/getUserInfo` extension returning
 *     user info. The returned identity is checked for presence only and is
 *     never stored, logged or surfaced.
 * `authenticate` is never called here: it may start a login flow and needs
 * an explicit user action. Anything else is "unproven" and not ready.
 */
export async function verifyWorkBuddyAuth(
  client: AcpClient,
  init: InitializeInfo,
  timeoutMs = 10_000,
): Promise<WorkBuddyAuthProof> {
  if (init.authStatusCapable) {
    try {
      const result = await client.request("auth/status", {}, timeoutMs);
      const state = isObject(result) && typeof result.state === "string" ? result.state : "";
      if (state === "authenticated" || state === "not_required")
        return { state: "authenticated", source: "auth/status" };
      if (state === "unauthenticated") return { state: "unauthenticated", source: "auth/status" };
      return { state: "unproven", source: "none" };
    } catch (error) {
      if (error instanceof WorkBuddyFailure && error.kind === "auth")
        return { state: "unauthenticated", source: "auth/status" };
      return { state: "unproven", source: "none" };
    }
  }
  try {
    const result = await client.request("_codebuddy.ai/getUserInfo", {}, timeoutMs);
    return hasUserInfo(result)
      ? { state: "authenticated", source: "getUserInfo" }
      : { state: "unproven", source: "none" };
  } catch (error) {
    if (error instanceof WorkBuddyFailure && error.kind === "auth")
      return { state: "unauthenticated", source: "getUserInfo" };
    return { state: "unproven", source: "none" };
  }
}

const signedOutStatus: WorkBuddyStatus = {
  state: "signed-out",
  message:
    "WorkBuddy CLI 已检测到，但隔离配置尚未登录。真实登录需单独授权后在隔离配置中完成；不会复用桌面应用登录。",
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
}: {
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
        message: "未检测到官方 CodeBuddy CLI（codebuddy）。安装并重新启动工作台后再检测。",
      },
      catalog: unavailableModelCatalog("未检测到官方 CodeBuddy CLI。"),
    };
  mkdirSync(probeDir, { recursive: true, mode: 0o700 });
  const client = new AcpClient(launch, probeDir, configDir, () => {}, spawnProcess);
  try {
    const init = await initialize(client, handshakeTimeoutMs);
    const proof = await verifyWorkBuddyAuth(client, init, handshakeTimeoutMs);
    if (proof.state === "unauthenticated")
      return { status: signedOutStatus, catalog: unavailableModelCatalog(signedOutStatus.message) };
    const session = await client.request("session/new", { cwd: probeDir, mcpServers: [] });
    if (!isObject(session) || typeof session.sessionId !== "string" || !session.sessionId)
      throw new WorkBuddyFailure("protocol", "WorkBuddy ACP 未返回有效会话。");
    const catalog = workBuddyCatalogFromSession(session);
    if (proof.state !== "authenticated") {
      // Models may be advertised before login; that is discovery only and
      // must never be reported as ready or used to start a run.
      return {
        status: unprovenAuthStatus,
        catalog: { ...catalog, message: unprovenAuthStatus.message },
      };
    }
    // Auth is proven, but prompt execution still fails closed until a
    // mandatory tool boundary is verified: discovery is not readiness.
    return {
      status: WORKBUDDY_TOOL_BOUNDARY_VERIFIED
        ? { state: "ready", message: "WorkBuddy 已在隔离配置中登录 · 本机 ACP 执行" }
        : { state: "unavailable", message: workBuddyPromptUnavailableMessage },
      catalog: WORKBUDDY_TOOL_BOUNDARY_VERIFIED
        ? catalog
        : { ...catalog, message: workBuddyPromptUnavailableMessage },
    };
  } catch (error) {
    if (error instanceof WorkBuddyFailure && error.kind === "auth")
      return { status: signedOutStatus, catalog: unavailableModelCatalog(signedOutStatus.message) };
    const message =
      error instanceof WorkBuddyFailure
        ? error.message
        : "WorkBuddy ACP 检测失败，请检查 CLI 安装与版本。";
    return {
      status: { state: "unavailable", message },
      catalog: unavailableModelCatalog(message),
    };
  } finally {
    client.dispose();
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
  onApprovalRequest?(
    request: AgentApprovalRequest,
  ): Promise<AgentApprovalDecision | undefined>;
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
}): WorkBuddyRunHandle {
  if (!toolBoundaryVerified) {
    // Fail closed before spawning anything: no prompt, no inference, and
    // no claim that built-in tools are project-only or per-item gated.
    return {
      done: Promise.reject(
        new WorkBuddyFailure("unavailable", workBuddyPromptUnavailableMessage),
      ),
      cancel() {},
    };
  }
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
    clientRef?.kill();
  };
  const client = new AcpClient(
    launch,
    projectDir,
    configDir,
    (method, params) => {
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
      if (
        (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") &&
        typeof update.status === "string" &&
        ["in_progress", "completed", "failed"].includes(update.status)
      ) {
        // Direct tool execution without a prior approved permission
        // request is a protocol violation: stop the run as incomplete.
        // A merely announced (pending) tool call is not execution.
        const toolCallId = typeof update.toolCallId === "string" ? update.toolCallId : undefined;
        if (!toolCallId || !clientRef?.approvedToolCallIds.has(toolCallId)) {
          violate(
            "WorkBuddy 未经逐项授权直接执行了工具，已停止本轮且不计为完成创建。",
          );
          return;
        }
      }
      if (!replaying) callbacks.onUpdate(params);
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
  );
  clientRef = client;

  const done = (async () => {
    try {
      const init = await initialize(client, handshakeTimeoutMs);
      const proof = await verifyWorkBuddyAuth(client, init, handshakeTimeoutMs);
      if (proof.state !== "authenticated")
        throw new WorkBuddyFailure(
          "auth",
          proof.state === "unauthenticated"
            ? signedOutStatus.message
            : unprovenAuthStatus.message,
        );
      const { loadSession } = init;
      let session: unknown;
      if (previousSessionId && loadSession) {
        sessionId = previousSessionId;
        replaying = true;
        try {
          session = await client.request("session/load", {
            sessionId: previousSessionId,
            cwd: projectDir,
            mcpServers: [],
          });
          sessionId = previousSessionId;
        } catch (error) {
          if (error instanceof WorkBuddyFailure && error.kind === "auth") throw error;
          sessionId = "";
          session = await client.request("session/new", { cwd: projectDir, mcpServers: [] });
        } finally {
          replaying = false;
        }
      } else {
        session = await client.request("session/new", { cwd: projectDir, mcpServers: [] });
      }
      if (!sessionId) {
        if (!isObject(session) || typeof session.sessionId !== "string" || !session.sessionId)
          throw new WorkBuddyFailure("protocol", "WorkBuddy ACP 未返回有效会话。");
        sessionId = session.sessionId;
      }
      callbacks.onSession(sessionId);

      // Apply only selections the agent actually advertised for this session.
      const options = parseConfigOptions(isObject(session) ? session.configOptions : undefined);
      const catalog = workBuddyCatalogFromSession(session);
      if (settings.model) {
        const option = modelOption(options);
        if (!option || !catalog.models.some((m) => m.id === settings.model))
          throw new WorkBuddyFailure("config", "所选 WorkBuddy 模型未在实际目录中公布，已停止发送。");
        if (option.currentValue !== settings.model)
          await client.request("session/set_config_option", {
            sessionId,
            configId: option.id,
            value: settings.model,
          });
      }
      if (settings.reasoningEffort) {
        const option = thoughtOption(options);
        if (!option || !option.values.some((v) => v.value === settings.reasoningEffort))
          throw new WorkBuddyFailure("config", "所选思考强度未在 WorkBuddy 实际档位中公布，已停止发送。");
        if (option.currentValue !== settings.reasoningEffort)
          await client.request("session/set_config_option", {
            sessionId,
            configId: option.id,
            value: settings.reasoningEffort,
          });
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
      return { sessionId, stopReason };
    } catch (error) {
      if (protocolViolation) throw new WorkBuddyFailure("permission", protocolViolation);
      throw error;
    } finally {
      client.dispose();
    }
  })();

  return {
    done,
    cancel() {
      if (cancelled) return;
      cancelled = true;
      if (sessionId) client.notify("session/cancel", { sessionId });
      const timer = setTimeout(() => client.kill(), 3000);
      timer.unref();
    },
  };
}
