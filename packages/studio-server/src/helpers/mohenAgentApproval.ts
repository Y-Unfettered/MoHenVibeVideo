import { randomUUID } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";

/**
 * Explicit per-item approval contract for local agent tool permissions.
 *
 * A request is single-use and short-lived. It carries only a safe projection
 * of the tool call: a cleaned title/kind, a project-relative path when the
 * target is inside the project, and a risk level. Raw tool input/output,
 * credentials and absolute outside-project paths are never included.
 *
 * Default is reject/cancel. `allow_always` is deliberately not part of the
 * decision shape and can never be inherited from an earlier approval.
 * High-risk and outside-project requests are denied even if a decision
 * claims to allow them; a future UI may only approve low/medium in-project
 * requests, one at a time.
 */
export type AgentApprovalRisk = "low" | "medium" | "high";
export type AgentApprovalRequest = {
  version: 1;
  id: string;
  provider: "codex" | "workbuddy";
  tool: { title: string; kind: string };
  /** Project-relative path, present only when safely inside the project. */
  path?: string;
  outsideProject: boolean;
  risk: AgentApprovalRisk;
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
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .trim()
        .slice(0, limit) || fallback
    : fallback;

const highRiskKinds = new Set(["delete", "execute", "terminal", "shell", "fetch", "network"]);
const mediumRiskKinds = new Set(["edit", "move", "write", "create"]);
const lowRiskKinds = new Set(["read", "search", "think", "plan"]);

export function approvalRiskForKind(kind: string, outsideProject: boolean): AgentApprovalRisk {
  if (outsideProject || highRiskKinds.has(kind)) return "high";
  if (mediumRiskKinds.has(kind)) return "medium";
  if (lowRiskKinds.has(kind)) return "low";
  return "high"; // Unknown tool kinds fail closed.
}

/** Project a raw ACP permission params object into the safe approval shape. */
export function buildApprovalRequest({
  provider,
  params,
  projectDir,
  now = Date.now(),
  ttlMs = 60_000,
  id = randomUUID(),
}: {
  provider: "codex" | "workbuddy";
  params: unknown;
  projectDir: string;
  now?: number;
  ttlMs?: number;
  id?: string;
}): AgentApprovalRequest {
  const root = isObject(params) ? params : {};
  const toolCall = isObject(root.toolCall) ? root.toolCall : {};
  const kind = clean(toolCall.kind, "other", 32).toLowerCase();
  const locations = Array.isArray(toolCall.locations) ? toolCall.locations.filter(isObject) : [];
  let path: string | undefined;
  let outsideProject = false;
  for (const location of locations) {
    if (typeof location.path !== "string" || !location.path) continue;
    const absolute = isAbsolute(location.path)
      ? resolve(location.path)
      : resolve(projectDir, location.path);
    const rel = relative(resolve(projectDir), absolute);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      outsideProject = true;
      path = undefined;
      break;
    }
    // Internal agent/config paths are never approval targets.
    if (rel.split(sep).some((part) => [".codebuddy", ".workbuddy", ".hyperframes"].includes(part))) {
      outsideProject = true;
      path = undefined;
      break;
    }
    path ??= rel.split(sep).join("/");
  }
  return {
    version: 1,
    id,
    provider,
    tool: { title: clean(toolCall.title, "工具操作"), kind },
    ...(path ? { path } : {}),
    outsideProject,
    risk: approvalRiskForKind(kind, outsideProject),
    singleUse: true,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
  };
}

export function validApprovalRequest(value: unknown): value is AgentApprovalRequest {
  if (!isObject(value)) return false;
  const tool = isObject(value.tool) ? value.tool : null;
  return (
    value.version === 1 &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    value.id.length <= 128 &&
    (value.provider === "codex" || value.provider === "workbuddy") &&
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

/**
 * Single-use approval gate. Each request id can be consumed exactly once;
 * expiry, mismatch, reuse, high risk and outside-project targets all deny.
 * With no decision (no approver wired yet) the outcome is denial.
 */
export class AgentApprovalGate {
  private consumed = new Set<string>();

  evaluate(
    request: unknown,
    decision: unknown,
    now = Date.now(),
  ): AgentApprovalOutcome {
    if (!validApprovalRequest(request)) return { allowed: false, reason: "invalid" };
    if (this.consumed.has(request.id)) return { allowed: false, reason: "reused" };
    this.consumed.add(request.id);
    if (now > Date.parse(request.expiresAt)) return { allowed: false, reason: "expired" };
    if (request.outsideProject) return { allowed: false, reason: "outside_project" };
    if (request.risk === "high") return { allowed: false, reason: "high_risk" };
    if (decision === undefined || decision === null)
      return { allowed: false, reason: "no_approver" };
    if (!validApprovalDecision(decision)) return { allowed: false, reason: "invalid" };
    if (decision.requestId !== request.id) return { allowed: false, reason: "mismatch" };
    if (Date.parse(decision.decidedAt) > Date.parse(request.expiresAt))
      return { allowed: false, reason: "expired" };
    if (decision.decision === "reject") return { allowed: false, reason: "rejected" };
    if (decision.decision === "cancelled") return { allowed: false, reason: "cancelled" };
    return { allowed: true, reason: "approved_once" };
  }
}
