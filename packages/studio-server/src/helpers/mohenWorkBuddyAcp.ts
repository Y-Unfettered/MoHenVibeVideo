import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { WorkBuddyDelegate } from "./mohenWorkBuddyDelegate.js";
import {
  AgentApprovalGate,
  approvable,
  buildApprovalRequest,
  type AgentApprovalDecision,
  type AgentApprovalOutcome,
  type AgentApprovalRequest,
} from "./mohenAgentApproval.js";
import {
  workBuddyEnv,
  supportsWorkBuddyStructuredMode,
  isObject,
  WorkBuddyFailure,
  type WorkBuddyLaunch,
} from "./mohenWorkBuddyRuntime.js";

/** Login links are emitted by WorkBuddy's public ACP authUrl notification.
 * Never send them through traces or store them in the repository. */
export function workBuddyAuthUrl(params: unknown): string | undefined {
  if (!isObject(params) || typeof params.authUrl !== "string" || params.authUrl.length > 8192)
    return undefined;
  try {
    const url = new URL(params.authUrl);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !["www.workbuddy.cn", "www.codebuddy.cn", "copilot.tencent.com", "www.codebuddy.ai"].includes(
        url.hostname,
      ) ||
      !/login|auth|authorize|plugin/i.test(url.pathname)
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}
export function openWorkBuddyAuthUrl(url: string) {
  // Only a validated, transient official login link is opened, never
  // through a shell or written to the conversation.
  const systemRoot = process.env.SystemRoot;
  if (process.platform === "win32" && (!systemRoot || !isAbsolute(systemRoot))) return;
  const command =
    process.platform === "win32"
      ? join(systemRoot!, "System32", "rundll32.exe")
      : process.platform === "darwin"
        ? "/usr/bin/open"
        : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  const child = spawn(command, args, { shell: false, windowsHide: true, stdio: "ignore" });
  child.once("error", () => {});
  child.unref();
}

type RpcError = { code?: number; message: string };
const authError = (error: RpcError) =>
  /auth|login|log in|sign in|unauthorized|401|credential/i.test(error.message);
// Do not surface raw provider error text, which may contain credentials or
// private endpoint information; preserve a narrow human-readable category.
function protocolError(error: RpcError): string {
  const category = /invalid session mode/i.test(error.message)
    ? "会话模式无效"
    : /(?:insufficient|exceeded|exhausted).{0,25}(?:quota|credit|balance)|(?:quota|credit|balance).{0,25}(?:insufficient|exceeded|exhausted)/i.test(
          error.message,
        )
      ? "账号额度受限"
      : /rate.?limit|too many requests|\b429\b/i.test(error.message)
        ? "请求频率受限"
        : /model.{0,30}(?:unavailable|not found|not supported)/i.test(error.message)
          ? "模型不可用"
          : undefined;
  return (
    "WorkBuddy ACP 请求被拒绝" +
    (category ? "：" + category : "") +
    (Number.isSafeInteger(error.code) ? "（RPC " + error.code + "）" : "") +
    "。"
  );
}

/** The bounded ACP pipe is no longer usable. Only this classified failure
 * permits a structured-text task to restart the transport, not a generic
 * provider/auth/permission failure. No oversized payload is executed. */
export class AcpOutputLimitFailure extends WorkBuddyFailure {
  constructor(public readonly limit: "line" | "process" | "message") {
    super(
      "protocol",
      "WorkBuddy ACP " +
        (limit === "line" ? "单条消息" : limit === "process" ? "进程累计输出" : "本轮文本输出") +
        "超过安全上限。",
    );
  }
}

export class AcpClient {
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }
  >();
  private closed = false;
  private prompt?: { id: number; session: string };
  private awaiting = new Set<string>();
  private killing = false;
  private stop = new AbortController();
  private bannerLines = 0;
  private openedLogin = false;
  private activeDelegates = 0;
  private totalBytes = 0;
  private approvalGate = new AgentApprovalGate();
  /** Tool calls whose permission was approved once via the gate. */
  readonly approvedTools = new Map<string, { request: AgentApprovalRequest; started: boolean }>();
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
    private access: {
      discovery?: boolean;
      structuredText?: boolean;
      interactiveLogin?: boolean;
      openAuthUrl?: (url: string) => void;
      delegate?: WorkBuddyDelegate;
    } = {},
  ) {
    for (const dir of [configDir, join(configDir, "home"), join(configDir, "tmp")]) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (lstatSync(dir).isSymbolicLink() || realpathSync(dir) !== resolve(dir))
        throw new WorkBuddyFailure("config", "WorkBuddy 独立目录异常，已停止。");
    }

    // Login/discovery is a separate, no-prompt process using the provider's
    // official isolated profile. Runtime permission flags broke the actual
    // 2.185 account bootstrap and session discovery on Windows. The
    // model-execution process remains gated and uses the restrictive flags;
    // the discovery process can never issue session/prompt or delegate tools.
    const script = launch.prefix[0];
    if (launch.bundled && (!script || !isAbsolute(script)))
      throw new WorkBuddyFailure("config", "无效的 WorkBuddy CLI 入口。");
    const args = [
      ...(launch.bundled && script && !access.discovery && !access.structuredText
        ? [
            "--permission",
            "--allow-fs-read=" + resolve(script, "../.."),
            "--allow-fs-read=" + configDir,
            "--allow-fs-write=" + configDir,
          ]
        : []),
      ...launch.prefix,
      "--acp",
      ...(launch.bundled ? ["--serve", "--host", "127.0.0.1", "--auth", "password"] : []),
      "--tools",
      "",
      "--strict-mcp-config",
      "--setting-sources",
      "user",
      ...(access.structuredText ? ["--permission-mode", "dontAsk"] : []),
    ];
    this.child = spawnProcess(launch.command, args, {
      cwd,
      env: {
        ...workBuddyEnv(configDir),
        ...(launch.bundled ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
        ...(supportsWorkBuddyStructuredMode(launch)
          ? { CODEBUDDY_INTERNET_ENVIRONMENT: "internal" }
          : {}),
      },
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
      if (!this.closed) this.fail(new WorkBuddyFailure("exit", "WorkBuddy ACP 进程已退出。"));
    });
    const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => this.onLine(line));
  }

  private fail(error: Error) {
    if (this.closed) return;
    this.closed = true;
    this.stop.abort();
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
      this.fail(new AcpOutputLimitFailure(line.length > 2_000_000 ? "line" : "process"));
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
        this.fail(
          new WorkBuddyFailure("protocol", "WorkBuddy ACP 握手失败：输出不是 ACP JSON-RPC。"),
        );
        this.kill();
      }
      return;
    }
    if (!isObject(message)) return;
    const id = typeof message.id === "number" ? message.id : undefined;
    if (id !== undefined && (message.result !== undefined || message.error !== undefined)) {
      const pending = this.pending.get(id);
      if (!pending) return;
      // readline can emit more lines from this very same buffer before
      // request() resumes. Seal the turn synchronously on its terminal reply.
      if (this.prompt?.id === id) {
        this.prompt = undefined;
        if (this.awaiting.size || this.activeDelegates) {
          this.approval?.onViolation?.("WorkBuddy 在批准前结束了任务，已停止。");
          return;
        }
      }
      this.pending.delete(id);
      if (pending.timer) clearTimeout(pending.timer);
      if (isObject(message.error)) {
        const error: RpcError = {
          ...(typeof message.error.code === "number" ? { code: message.error.code } : {}),
          message: typeof message.error.message === "string" ? message.error.message : "",
        };
        pending.reject(
          authError(error) ||
            (isObject(message.error.data) && message.error.data.category === "auth")
            ? new WorkBuddyFailure("auth", "WorkBuddy 尚未在隔离配置中登录。")
            : new WorkBuddyFailure("protocol", protocolError(error)),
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
      if (this.access.structuredText && this.prompt) {
        // This process is a model-only transport, never a project agent.
        // No direct filesystem, terminal, MCP, delegate, approval or
        // other client operation can be granted by the transport.
        if (message.method === "session/request_permission")
          this.send({
            jsonrpc: "2.0",
            id: message.id,
            result: { outcome: { outcome: "cancelled" } },
          });
        else
          this.send({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32601, message: "Model-only session" },
          });
        // Some WorkBuddy builds issue workspace-info requests; deny them
        // without ending the turn. An actual tool request stops it.
        if (/permission|delegateTool|^fs\/|^terminal\//i.test(message.method))
          this.approval?.onViolation?.("WorkBuddy 文本模式尝试直接使用工具，已停止。");
      } else if (message.method === "_codebuddy.ai/delegateTool" && this.access.delegate) {
        const delegate = this.access.delegate;
        if (!this.prompt || this.access.discovery) {
          this.send({
            jsonrpc: "2.0",
            id: message.id,
            result: { status: "error", error: { message: "当前无授权工程任务。" } },
          });
          return;
        }
        // One bridge is bound to one active prompt process. WorkBuddy 2.185
        // may use an empty sessionId for delegated calls; the bridge also
        // rejects replayed call IDs, foreign sessions and unknown tools.
        this.activeDelegates++;
        const replyId = message.id;
        void delegate
          .call(message.params)
          .then((result) => {
            if (this.prompt && !this.closed) this.send({ jsonrpc: "2.0", id: replyId, result });
          })
          .catch(() => {
            this.approval?.onViolation?.("WorkBuddy 工程工具执行异常，已停止。");
          })
          .finally(() => {
            this.activeDelegates--;
          });
      } else if (message.method === "session/request_permission") {
        if (this.access.delegate) {
          // No provider-side arbitrary terminal/filesystem action is ever
          // granted in delegated mode; the MoHen bridge handles approvals.
          this.send({
            jsonrpc: "2.0",
            id: message.id,
            result: { outcome: { outcome: "cancelled" } },
          });
          this.approval?.onViolation?.("WorkBuddy 请求了未代理的工具权限，已停止。");
          return;
        }
        const params = message.params;
        const callId =
          isObject(params) && isObject(params.toolCall) ? params.toolCall.toolCallId : undefined;
        if (
          !this.prompt ||
          !isObject(params) ||
          params.sessionId !== this.prompt.session ||
          typeof callId !== "string" ||
          !callId ||
          this.permissionToolCallIds.has(callId)
        ) {
          this.send({
            jsonrpc: "2.0",
            id: message.id,
            result: { outcome: { outcome: "cancelled" } },
          });
          if (this.prompt)
            this.approval?.onViolation?.("WorkBuddy 审批会话无效或请求重复，已停止。");
          return;
        }
        this.permissionToolCallIds.add(callId);
        this.awaiting.add(callId);
        void this.handlePermission(message.id, params, callId).catch(() =>
          this.approval?.onViolation?.("WorkBuddy 审批失败，已停止。"),
        );
      } else {
        this.send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: "Client capability not supported" },
        });
      }
      return;
    }
    if (
      message.method === "_codebuddy.ai/authUrl" &&
      this.access.interactiveLogin &&
      !this.prompt
    ) {
      const url = workBuddyAuthUrl(message.params);
      if (url && !this.openedLogin) {
        this.openedLogin = true;
        try {
          (this.access.openAuthUrl ?? openWorkBuddyAuthUrl)(url);
        } catch {}
      }
      return;
    }
    if (
      this.access.structuredText &&
      this.prompt &&
      message.method === "session/update" &&
      isObject(message.params) &&
      message.params.sessionId === this.prompt.session &&
      isObject(message.params.update) &&
      ["agent_message_chunk", "agent_thought_chunk"].includes(
        String(message.params.update.sessionUpdate),
      ) &&
      isObject(message.params.update.content) &&
      typeof message.params.update.content.text === "string" &&
      message.params.update.content.text.length
    ) {
      // This is an inactivity timer, not a task-duration limit. Thought
      // notifications refresh transport liveness only and are never surfaced.
      this.pending.get(this.prompt.id)?.timer?.refresh();
    }
    if (
      this.prompt ||
      ((this.access.discovery || this.access.structuredText) && message.method === "session/update")
    )
      this.onNotification(message.method, message.params);
  }

  /**
   * Per-item approval enforcement. Without a wired approver (current UI
   * state) every request is rejected. With an approver, only a valid,
   * unexpired, single-use allow_once decision for a low/medium in-project
   * request selects the agent's allow_once option; allow_always is never
   * selected or inherited.
   */
  private async handlePermission(id: unknown, params: unknown, toolCallId: string) {
    const request = buildApprovalRequest({
      provider: "workbuddy",
      params,
      projectDir: this.approval?.projectDir ?? process.cwd(),
      ...(this.approval?.ttlMs !== undefined ? { ttlMs: this.approval.ttlMs } : {}),
    });
    let decision: AgentApprovalDecision | undefined;
    if (this.approval?.requestApproval && approvable(request)) {
      let timer: NodeJS.Timeout | undefined;
      let finished: (() => void) | undefined;
      try {
        decision = await Promise.race([
          this.approval.requestApproval(request),
          new Promise<undefined>((resolve) => {
            finished = () => resolve(undefined);
            timer = setTimeout(finished, Math.max(0, Date.parse(request.expiresAt) - Date.now()));
            this.stop.signal.addEventListener("abort", finished, { once: true });
          }),
        ]);
      } catch {
        decision = undefined;
      } finally {
        if (timer) clearTimeout(timer);
        if (finished) this.stop.signal.removeEventListener("abort", finished);
      }
    }
    this.awaiting.delete(toolCallId);
    if (this.closed || !this.prompt) return;
    const outcome = this.approvalGate.evaluate(request, decision);
    const offered =
      isObject(params) && Array.isArray(params.options) ? params.options.filter(isObject) : [];
    const allowOnce = offered.find(
      (o) => o.kind === "allow_once" && typeof o.optionId === "string" && o.optionId.length > 0,
    );
    const rejectOnce = offered.find(
      (o) => o.kind === "reject_once" && typeof o.optionId === "string" && o.optionId.length > 0,
    );
    const ambiguous = new Set(offered.map((o) => o.optionId)).size !== offered.length;
    if (
      ambiguous ||
      (outcome.allowed &&
        (!allowOnce || offered.filter((o) => o.kind === "allow_once").length !== 1))
    ) {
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
    if (outcome.allowed && toolCallId)
      this.approvedTools.set(toolCallId, { request, started: false });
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
    if (
      this.access.discovery &&
      ![
        "initialize",
        "authenticate",
        "auth/status",
        "_codebuddy.ai/getUserInfo",
        "session/new",
      ].includes(method)
    )
      return Promise.reject(
        new WorkBuddyFailure("permission", "独立登录进程不允许模型推理或工程操作。"),
      );
    if (
      this.access.structuredText &&
      ![
        "initialize",
        "auth/status",
        "_codebuddy.ai/getUserInfo",
        "session/new",
        "session/set_config_option",
        "session/prompt",
      ].includes(method)
    )
      return Promise.reject(
        new WorkBuddyFailure("permission", "WorkBuddy 文本模式拒绝未授权协议操作。"),
      );
    if (method === "authenticate" && !this.access.interactiveLogin)
      return Promise.reject(new WorkBuddyFailure("permission", "仅用户主动登录时允许认证。"));
    const id = this.nextId++;
    if (method === "session/prompt" && isObject(params) && typeof params.sessionId === "string") {
      this.prompt = { id, session: params.sessionId };
      // Retain a per-response flood guard without imposing a cumulative
      // byte/round budget on an otherwise productive structured task.
      if (this.access.structuredText) this.totalBytes = 0;
    }
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(
                new WorkBuddyFailure(
                  "timeout",
                  this.access.structuredText && method === "session/prompt"
                    ? "WorkBuddy 单次请求长时间无响应，已停止。不是任务总时长或账号额度限制。"
                    : "WorkBuddy ACP 请求超时。",
                ),
              );
              this.kill();
            }, timeoutMs)
          : undefined;
      timer?.unref();
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  /** Renew proactively between complete prompts, before the process-wide
   * safety cap. The cap itself stays unchanged. */
  get shouldRotateOutput(): boolean {
    return this.totalBytes >= 48_000_000;
  }

  notify(method: string, params: unknown) {
    this.send({ jsonrpc: "2.0", method, params });
  }

  kill() {
    if (this.killing) return;
    this.killing = true;
    const child = this.child;
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === "win32") {
      const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      const fallback = () => {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      };
      killer.once("error", fallback);
      killer.once("exit", (code) => {
        if (code !== 0) fallback();
      });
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

  async closedProcess() {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 2000);
      this.child.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  dispose() {
    this.closed = true;
    this.stop.abort();
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(new WorkBuddyFailure("cancelled", "WorkBuddy ACP 已停止。"));
    }
    this.pending.clear();
    try {
      this.child.stdin.end();
    } catch {}
    this.kill();
  }
}

type InitializeInfo = {
  loadSession: boolean;
  imagePrompt: boolean;
  authMethods: string[];
  authStatusCapable: boolean;
  delegateToolsSupport: boolean;
};

export async function initialize(client: AcpClient, timeoutMs = 15_000): Promise<InitializeInfo> {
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
    imagePrompt:
      isObject(capabilities.promptCapabilities) && capabilities.promptCapabilities.image === true,
    delegateToolsSupport: capabilities.delegateToolsSupport === true,
    authMethods,
    // ACP auth/status is supported only when advertised as an object ({}).
    authStatusCapable: isObject(authCapabilities.status),
  };
}

export type WorkBuddyAuthProof =
  | { state: "authenticated"; source: "auth/status" | "getUserInfo" | "authenticate" }
  | { state: "unauthenticated"; source: "auth/status" | "getUserInfo" }
  | { state: "unproven"; source: "none" };

export function hasWorkBuddyUserInfo(value: unknown): boolean {
  if (!isObject(value)) return false;
  const meta = isObject(value._meta) ? value._meta : {};
  const candidates = [
    value,
    value.userInfo,
    value.userinfo,
    meta["codebuddy.ai/userinfo"],
    meta.userinfo,
  ];
  return candidates.some(
    (c) => isObject(c) && typeof c.userId === "string" && c.userId.trim().length > 0,
  );
}

/**
 * No-inference authentication proof, fail-closed.
 *
 * `initialize` + `session/new` succeeding (even with a model catalog) does
 * NOT prove authentication: unauthenticated agents may do both. Ready
 * requires an explicit signal in the isolated profile:
 *  1. ACP `auth/status` when advertised via agentCapabilities.auth.status
 *     (read-only; state authenticated), or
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
      if (state === "authenticated") return { state: "authenticated", source: "auth/status" };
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
    return hasWorkBuddyUserInfo(result)
      ? { state: "authenticated", source: "getUserInfo" }
      : { state: "unproven", source: "none" };
  } catch (error) {
    if (error instanceof WorkBuddyFailure && error.kind === "auth")
      return { state: "unauthenticated", source: "getUserInfo" };
    return { state: "unproven", source: "none" };
  }
}
