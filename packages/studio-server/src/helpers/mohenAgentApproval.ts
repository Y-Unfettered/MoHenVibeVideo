import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * Explicit per-item approval contract for local agent tool permissions.
 *
 * Risk is judged by the server, never by the agent: the tool kind must be
 * on an explicit allowlist and every target path is canonicalized against
 * the project root (symlink escapes, internal config dirs, unknown or
 * multiple paths, shell/network/delete and unknown kinds are high risk and
 * denied even if a user clicks allow). A request is single-use, expiring,
 * and bound to one run/project/chat. It carries only a safe projection:
 * cleaned title/kind, a project-relative path when safely inside, the
 * server-computed risk, expiry and binding ids. Raw tool input/output,
 * credentials and absolute outside-project paths are never included.
 *
 * Default is reject/cancel. `allow_always` is deliberately not part of the
 * decision shape and can never be inherited from an earlier approval.
 */
export type AgentApprovalRisk = "low" | "medium" | "high";
export type AgentApprovalBinding = { projectId: string; chatId: string; runId: string };
export type AgentApprovalDeniedReason =
  | "unknown_tool"
  | "unknown_path"
  | "multiple_paths"
  | "outside_project"
  | "internal_path"
  | "shell_or_network"
  | "delete";
export type AgentApprovalRequest = {
  version: 1;
  id: string;
  provider: "codex" | "workbuddy" | "sensenova";
  tool: { title: string; kind: string };
  /** Project-relative canonical path, present only when safely inside. */
  path?: string;
  outsideProject: boolean;
  risk: AgentApprovalRisk;
  /** Server-computed hard-deny reason; present means allow_once cannot pass. */
  deniedReason?: AgentApprovalDeniedReason;
  binding?: AgentApprovalBinding;
  singleUse: true;
  createdAt: string;
  expiresAt: string;
};
export type AgentApprovalDecision = {
  version: 1;
  requestId: string;
  decision: "allow_once" | "reject" | "cancelled";
  decidedAt: string;
};
export type AgentApprovalOutcome =
  | { allowed: true; reason: "approved_once" }
  | {
      allowed: false;
      reason:
        | "no_approver"
        | "rejected"
        | "cancelled"
        | "expired"
        | "reused"
        | "mismatch"
        | "invalid"
        | "high_risk"
        | "outside_project";
    };

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const clean = (value: unknown, fallback: string, limit = 128) =>
  typeof value === "string"
    ? value
        .replace(/\p{Cc}/gu, "")
        .trim()
        .slice(0, limit) || fallback
    : fallback;

const shellNetworkKinds = new Set(["execute", "terminal", "shell", "fetch", "network"]);
const mediumRiskKinds = new Set(["edit", "write", "create"]);
const lowRiskKinds = new Set(["read", "search"]);
const noPathKinds = new Set(["think", "plan"]);
const internalDirs = new Set([
  "vendor",
  "credentials.json",
  "auth.json",
  ".codebuddy",
  ".workbuddy",
  ".hyperframes",
  ".git",
  ".codex",
  ".env",
  "mohen-workspace.json",
  "mohen-production.json",
  "mohen-segments.json",
  "node_modules",
]);

export function approvalRiskForKind(kind: string, outsideProject: boolean): AgentApprovalRisk {
  if (outsideProject || shellNetworkKinds.has(kind) || kind === "delete") return "high";
  if (mediumRiskKinds.has(kind)) return "medium";
  if (lowRiskKinds.has(kind) || noPathKinds.has(kind)) return "low";
  return "high"; // Unknown tool kinds fail closed.
}

type CanonicalPath =
  | { state: "inside"; rel: string; isDirectory: boolean }
  | { state: "outside" }
  | { state: "internal" }
  | { state: "unknown" };

/**
 * Canonicalize a candidate path against the project root. Existing
 * ancestors are resolved with realpath so a symlinked directory escaping
 * the project is detected; a final-component symlink is never approved
 * (writing through it could land anywhere). Non-existent tails (create)
 * are appended to the canonical existing ancestor.
 */
function canonicalProjectPath(projectDir: string, candidate: string): CanonicalPath {
  let root: string;
  try {
    root = realpathSync(projectDir);
  } catch {
    return { state: "unknown" };
  }
  // Normalize Windows separators so "dir\\.CodeBuddy\\x" cannot slip past
  // on POSIX, and compare internal dirs case-insensitively: Windows
  // filesystems treat .CodeBuddy/.WORKBUDDY as the same directory.
  const normalized = candidate.replace(/\\/g, "/");
  if (
    /^\/\/|^[A-Za-z]:[^/]|[\p{Cc}]/u.test(normalized) ||
    normalized
      .replace(/^[A-Za-z]:\//, "")
      .split("/")
      .some(
        (part) =>
          part !== "." &&
          part !== ".." &&
          (/[<>:"|?*]|[. ]$/.test(part) ||
            /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)),
      )
  )
    return { state: "unknown" };
  if (
    normalized
      .split("/")
      .some(
        (part) =>
          internalDirs.has(part.toLowerCase()) ||
          (part.startsWith(".") && part !== "." && part !== ".."),
      )
  )
    return { state: "internal" };
  const absolute = isAbsolute(normalized) ? resolve(normalized) : resolve(root, normalized);

  let current = absolute;
  const tail: string[] = [];
  let canonical: string | undefined;
  let targetIsDirectory = false;
  for (;;) {
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
        return { state: "unknown" };
      const parent = dirname(current);
      if (parent === current) return { state: "unknown" };
      tail.unshift(basename(current));
      current = parent;
      continue;
    }
    if (stat.isFile() && stat.nlink !== 1) return { state: "unknown" };
    if (stat.isSymbolicLink()) {
      if (current === absolute) return { state: "unknown" }; // final symlink: never approve
      try {
        canonical = join(realpathSync(current), ...tail);
      } catch {
        return { state: "unknown" };
      }
    } else {
      if (current === absolute) targetIsDirectory = stat.isDirectory();
      try {
        canonical = join(realpathSync(current), ...tail);
      } catch {
        return { state: "unknown" };
      }
    }
    break;
  }
  const rel = relative(root, canonical);
  if (!rel) return { state: "inside", rel: ".", isDirectory: true }; // project root: search only
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return { state: "outside" };
  if (rel.split(sep).some((part) => part.startsWith(".") || internalDirs.has(part.toLowerCase())))
    return { state: "internal" };
  return { state: "inside", rel: rel.split(sep).join("/"), isDirectory: targetIsDirectory };
}

const rawPathKeys = new Set([
  "path",
  "file_path",
  "filepath",
  "cwd",
  "directory",
  "working_directory",
  "oldpath",
  "newpath",
  "old_path",
  "new_path",
  "filename",
  "file",
  "target",
  "destination",
  "source",
]);
const rawPathListKeys = new Set(["paths", "files", "targets", "destinations", "sources"]);
const rawCommandKeys = new Set([
  "command",
  "cmd",
  "script",
  "shell",
  "url",
  "href",
  "uri",
  "endpoint",
  "argv",
  "executable",
  "commandline",
  "command_line",
  "host",
  "hostname",
  "port",
]);

/**
 * Recursively collect path candidates from nested raw input. Unknown
 * shapes under a path key (objects, numbers, nested arrays) are malformed
 * and fail closed; a path hidden in a nested object/array is still a
 * target the server must judge, never an invisible side channel.
 */
function collectRawPaths(
  value: unknown,
  candidates: string[],
  depth = 0,
): { malformed: boolean; hasCommand: boolean } {
  let malformed = false;
  let hasCommand = false;
  if (depth > 6) return { malformed: true, hasCommand };
  if (Array.isArray(value)) {
    for (const item of value) {
      const r = collectRawPaths(item, candidates, depth + 1);
      malformed ||= r.malformed;
      hasCommand ||= r.hasCommand;
    }
    return { malformed, hasCommand };
  }
  if (!isObject(value)) return { malformed, hasCommand };
  for (const [key, entry] of Object.entries(value)) {
    if (rawCommandKeys.has(key.toLowerCase())) hasCommand = true;
    if (rawPathKeys.has(key.toLowerCase())) {
      if (typeof entry === "string" && entry) candidates.push(entry);
      else malformed = true;
      continue;
    }
    if (rawPathListKeys.has(key.toLowerCase())) {
      if (!Array.isArray(entry) || !entry.length) malformed = true;
      else
        for (const item of entry) {
          if (typeof item === "string" && item) candidates.push(item);
          else malformed = true;
        }
      continue;
    }
    if (isObject(entry) || Array.isArray(entry)) {
      const r = collectRawPaths(entry, candidates, depth + 1);
      malformed ||= r.malformed;
      hasCommand ||= r.hasCommand;
    }
  }
  return { malformed, hasCommand };
}

/** Project a raw ACP permission params object into the safe approval shape. */
export function buildApprovalRequest({
  provider,
  params,
  projectDir,
  binding,
  now = Date.now(),
  ttlMs = 60_000,
  id = randomUUID(),
}: {
  provider: "codex" | "workbuddy" | "sensenova";
  params: unknown;
  projectDir: string;
  binding?: AgentApprovalBinding;
  now?: number;
  ttlMs?: number;
  id?: string;
}): AgentApprovalRequest {
  const root = isObject(params) ? params : {};
  const toolCall = isObject(root.toolCall) ? root.toolCall : {};
  // Agent-reported risk/outsideProject are deliberately never read.
  const kind =
    typeof toolCall.kind === "string" && /^[a-z]{1,32}$/.test(toolCall.kind)
      ? toolCall.kind
      : "other";
  const rawInput = isObject(toolCall.rawInput) ? toolCall.rawInput : {};

  const candidates: string[] = [];
  let malformedLocation = toolCall.rawInput !== undefined && !isObject(toolCall.rawInput);
  if (toolCall.locations !== undefined) {
    if (!Array.isArray(toolCall.locations)) malformedLocation = true;
    else
      for (const location of toolCall.locations) {
        if (isObject(location) && typeof location.path === "string" && location.path)
          candidates.push(location.path);
        else malformedLocation = true;
      }
  }
  // Nested input/arguments/params containers are scanned too: a target
  // path does not become safe by being buried one level down.
  const scanned = collectRawPaths(
    { rawInput, input: toolCall.input, arguments: toolCall.arguments, params: toolCall.params },
    candidates,
  );
  if (
    scanned.malformed ||
    ["input", "arguments", "params"].some(
      (k) => toolCall[k] !== undefined && !isObject(toolCall[k]),
    )
  )
    malformedLocation = true;
  const hasCommand = scanned.hasCommand;

  let path: string | undefined;
  let outsideProject = false;
  let deniedReason: AgentApprovalDeniedReason | undefined;
  const insideRels = new Set<string>();
  for (const candidate of candidates) {
    const result = canonicalProjectPath(projectDir, candidate);
    if (result.state === "inside") {
      // Only search may target a directory; file tools need a file target.
      if (result.isDirectory && kind !== "search") deniedReason ??= "unknown_path";
      else insideRels.add(result.rel);
    } else if (result.state === "outside") {
      outsideProject = true;
      deniedReason ??= "outside_project";
    } else if (result.state === "internal") {
      outsideProject = true;
      deniedReason ??= "internal_path";
    } else deniedReason ??= "unknown_path";
  }
  if (malformedLocation) deniedReason ??= "unknown_path";
  if (insideRels.size > 1) deniedReason = "multiple_paths";
  else if (insideRels.size === 1 && !deniedReason) path = [...insideRels][0];

  if (shellNetworkKinds.has(kind) || hasCommand) deniedReason = "shell_or_network";
  else if (kind === "delete") deniedReason = "delete";
  else if (!mediumRiskKinds.has(kind) && !lowRiskKinds.has(kind) && !noPathKinds.has(kind))
    deniedReason ??= "unknown_tool";
  else if (!noPathKinds.has(kind) && !path && !deniedReason) deniedReason = "unknown_path";
  if (deniedReason) path = undefined;

  const risk: AgentApprovalRisk = deniedReason ? "high" : approvalRiskForKind(kind, outsideProject);
  return {
    version: 1,
    id,
    provider,
    tool: { title: clean(toolCall.title, "工具操作"), kind },
    ...(path ? { path } : {}),
    outsideProject,
    risk,
    ...(deniedReason ? { deniedReason } : {}),
    ...(binding ? { binding } : {}),
    singleUse: true,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
  };
}

const validBinding = (value: unknown): value is AgentApprovalBinding =>
  isObject(value) &&
  typeof value.projectId === "string" &&
  value.projectId.length > 0 &&
  value.projectId.length <= 128 &&
  typeof value.chatId === "string" &&
  value.chatId.length > 0 &&
  value.chatId.length <= 128 &&
  typeof value.runId === "string" &&
  value.runId.length > 0 &&
  value.runId.length <= 128;

const deniedReasons = new Set([
  "unknown_tool",
  "unknown_path",
  "multiple_paths",
  "outside_project",
  "internal_path",
  "shell_or_network",
  "delete",
]);

export function validApprovalRequest(value: unknown): value is AgentApprovalRequest {
  if (!isObject(value)) return false;
  const tool = isObject(value.tool) ? value.tool : null;
  return (
    value.version === 1 &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    value.id.length <= 128 &&
    (value.provider === "codex" ||
      value.provider === "workbuddy" ||
      value.provider === "sensenova") &&
    !!tool &&
    typeof tool.title === "string" &&
    tool.title.length > 0 &&
    typeof tool.kind === "string" &&
    tool.kind.length > 0 &&
    (value.path === undefined ||
      (typeof value.path === "string" &&
        value.path.length > 0 &&
        !isAbsolute(value.path) &&
        !value.path.split(/[\\/]/).includes(".."))) &&
    typeof value.outsideProject === "boolean" &&
    (value.risk === "low" || value.risk === "medium" || value.risk === "high") &&
    (value.deniedReason === undefined ||
      (typeof value.deniedReason === "string" && deniedReasons.has(value.deniedReason))) &&
    (value.binding === undefined || validBinding(value.binding)) &&
    value.singleUse === true &&
    typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    typeof value.expiresAt === "string" &&
    Number.isFinite(Date.parse(value.expiresAt)) &&
    Date.parse(value.expiresAt) > Date.parse(value.createdAt)
  );
}

export function validApprovalDecision(value: unknown): value is AgentApprovalDecision {
  if (!isObject(value)) return false;
  return (
    value.version === 1 &&
    typeof value.requestId === "string" &&
    value.requestId.length > 0 &&
    (value.decision === "allow_once" ||
      value.decision === "reject" ||
      value.decision === "cancelled") &&
    typeof value.decidedAt === "string" &&
    Number.isFinite(Date.parse(value.decidedAt))
  );
}

/** True only for requests a user allow_once may ever pass. */
export function approvable(request: AgentApprovalRequest): boolean {
  return !request.deniedReason && !request.outsideProject && request.risk !== "high";
}

function outcomeFor(
  request: AgentApprovalRequest,
  decision: AgentApprovalDecision,
): AgentApprovalOutcome {
  if (decision.decision === "reject") return { allowed: false, reason: "rejected" };
  if (decision.decision === "cancelled") return { allowed: false, reason: "cancelled" };
  if (request.outsideProject) return { allowed: false, reason: "outside_project" };
  if (!approvable(request)) return { allowed: false, reason: "high_risk" };
  return { allowed: true, reason: "approved_once" };
}

/**
 * Single-use approval gate. Each request id can be consumed exactly once;
 * expiry, mismatch, reuse, high risk and outside-project targets all deny.
 * With no decision (no approver wired yet) the outcome is denial.
 */
export class AgentApprovalGate {
  private consumed = new Set<string>();

  evaluate(request: unknown, decision: unknown, now = Date.now()): AgentApprovalOutcome {
    if (!validApprovalRequest(request)) return { allowed: false, reason: "invalid" };
    if (this.consumed.has(request.id)) return { allowed: false, reason: "reused" };
    this.consumed.add(request.id);
    if (now >= Date.parse(request.expiresAt)) return { allowed: false, reason: "expired" };
    if (decision === undefined || decision === null)
      return { allowed: false, reason: "no_approver" };
    if (!validApprovalDecision(decision)) return { allowed: false, reason: "invalid" };
    if (decision.requestId !== request.id) return { allowed: false, reason: "mismatch" };
    if (Date.parse(decision.decidedAt) > Date.parse(request.expiresAt))
      return { allowed: false, reason: "expired" };
    return outcomeFor(request, decision);
  }
}

export class ApprovalRegistryError extends Error {
  constructor(
    public status: 400 | 404 | 409 | 410,
    public code: "invalid_decision" | "not_found" | "binding_mismatch" | "reused" | "expired",
    message: string,
  ) {
    super(message);
    this.name = "ApprovalRegistryError";
  }
}

type PendingEntry = {
  request: AgentApprovalRequest & { binding: AgentApprovalBinding };
  state: "pending" | "decided" | "expired" | "cancelled";
  resolve: (decision: AgentApprovalDecision | undefined) => void;
  timer?: NodeJS.Timeout;
  settledAt?: number;
};

const sameBinding = (a: AgentApprovalBinding, b: AgentApprovalBinding) =>
  a.projectId === b.projectId && a.chatId === b.chatId && a.runId === b.runId;

/**
 * Pending-approval registry bridging ACP session/request_permission to the
 * HTTP approval routes. A request is exposed only under its exact
 * run/project/chat binding; decisions are single-use and expiring, and a
 * hard-denied request (server risk high / deniedReason) stays denied even
 * when the posted decision is allow_once. Without a UI decision the entry
 * expires and resolves undefined, which the gate treats as rejection.
 */
export class PendingApprovalRegistry {
  private entries = new Map<string, PendingEntry>();

  private prune(now = Date.now()) {
    for (const [id, entry] of this.entries) {
      if (entry.state === "pending" && now >= Date.parse(entry.request.expiresAt)) {
        entry.state = "expired";
        entry.settledAt = now;
        if (entry.timer) clearTimeout(entry.timer);
        entry.resolve(undefined);
      } else if (entry.settledAt && now - entry.settledAt > 10 * 60_000) {
        this.entries.delete(id);
      }
    }
  }

  /** Register a request and wait for a UI decision (undefined on expiry/cancel). */
  request(
    request: AgentApprovalRequest,
    binding: AgentApprovalBinding,
  ): Promise<AgentApprovalDecision | undefined> {
    this.prune();
    if (this.entries.has(request.id) || this.entries.size >= 100) return Promise.resolve(undefined);
    const bound = { ...request, binding };
    return new Promise((resolve) => {
      const entry: PendingEntry = { request: bound, state: "pending", resolve };
      const wait = Math.max(0, Date.parse(request.expiresAt) - Date.now());
      entry.timer = setTimeout(() => {
        if (entry.state !== "pending") return;
        entry.state = "expired";
        entry.settledAt = Date.now();
        resolve(undefined);
      }, wait);
      entry.timer.unref?.();
      this.entries.set(request.id, entry);
    });
  }

  /** Pending approvals for exactly this run/project/chat, safe projection only. */
  list(
    binding: AgentApprovalBinding,
  ): Array<AgentApprovalRequest & { binding: AgentApprovalBinding }> {
    this.prune();
    return [...this.entries.values()]
      .filter((e) => e.state === "pending" && sameBinding(e.request.binding, binding))
      .map((e) => e.request);
  }

  /**
   * Apply a UI decision. Input is `{ decision: "allow_once"|"reject"|"cancelled" }`
   * (or a full decision object); the server stamps version/requestId/decidedAt.
   * Binding mismatch is reported as not_found so other runs' approvals are
   * not enumerable. Returns the stamped decision and the enforced outcome.
   */
  decide(
    binding: AgentApprovalBinding,
    approvalId: string,
    input: unknown,
    now = Date.now(),
  ): {
    approval: AgentApprovalRequest & { binding: AgentApprovalBinding };
    decision: AgentApprovalDecision;
    outcome: AgentApprovalOutcome;
  } {
    this.prune(now);
    const entry = this.entries.get(approvalId);
    if (!entry || !sameBinding(entry.request.binding, binding))
      throw new ApprovalRegistryError(404, "not_found", "审批请求不存在或已失效。");
    if (entry.state === "expired" || now >= Date.parse(entry.request.expiresAt)) {
      if (entry.state === "pending") {
        entry.state = "expired";
        entry.settledAt = now;
        entry.resolve(undefined);
      }
      throw new ApprovalRegistryError(410, "expired", "审批请求已过期，已按拒绝处理。");
    }
    if (entry.state !== "pending")
      throw new ApprovalRegistryError(409, "reused", "审批请求已被处理，不能重复决定。");
    if (isObject(input) && input.requestId !== undefined && input.requestId !== approvalId)
      throw new ApprovalRegistryError(400, "invalid_decision", "审批 ID 不匹配。");
    const raw = isObject(input) ? input.decision : input;
    if (raw !== "allow_once" && raw !== "reject" && raw !== "cancelled")
      throw new ApprovalRegistryError(
        400,
        "invalid_decision",
        "审批决定无效，仅允许 allow_once、reject 或 cancelled。",
      );
    const decision: AgentApprovalDecision = {
      version: 1,
      requestId: approvalId,
      decision: raw,
      decidedAt: new Date(now).toISOString(),
    };
    entry.state = "decided";
    entry.settledAt = now;
    if (entry.timer) clearTimeout(entry.timer);
    const outcome = outcomeFor(entry.request, decision);
    entry.resolve(decision);
    return { approval: entry.request, decision, outcome };
  }

  /** Cancel pending approvals for one binding (run stopped/finished). */
  cancel(binding: AgentApprovalBinding) {
    for (const entry of this.entries.values()) {
      if (entry.state === "pending" && sameBinding(entry.request.binding, binding)) {
        entry.state = "cancelled";
        entry.settledAt = Date.now();
        if (entry.timer) clearTimeout(entry.timer);
        entry.resolve(undefined);
      }
    }
  }

  cancelAll() {
    for (const entry of this.entries.values()) {
      if (entry.state === "pending") {
        entry.state = "cancelled";
        entry.settledAt = Date.now();
        if (entry.timer) clearTimeout(entry.timer);
        entry.resolve(undefined);
      }
    }
  }
}
