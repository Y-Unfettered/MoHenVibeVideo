import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentTraceLog } from "@hyperframes/studio-server";
import { studioApiFetch } from "../utils/studioApiFetch";

export type AgentProviderId = "codex" | "workbuddy";
/**
 * Backend confirmation that a provider's tool execution is isolated to the
 * current project. Only an explicit `true` / `"verified"` counts; a missing
 * or unknown value means isolation is unconfirmed and sending stays blocked
 * for providers without a proven sandbox (WorkBuddy).
 */
export type AgentExecutionIsolation = boolean | "verified";
export const isolationVerified = (value: AgentExecutionIsolation | undefined) =>
  value === true || value === "verified";
export type AgentProvider = {
  id: AgentProviderId;
  label: string;
  state: AgentStatus["state"];
  message: string;
  executionIsolation?: AgentExecutionIsolation;
};
export const agentProviderLabels: Record<AgentProviderId, string> = {
  codex: "Codex",
  workbuddy: "WorkBuddy",
};
export const agentStatusLabels: Record<AgentStatus["state"], string> = {
  disabled: "不可用",
  missing: "待安装",
  "signed-out": "待登录",
  ready: "已连接",
  unavailable: "不可用",
};
export type AgentStatus = {
  state: "disabled" | "missing" | "signed-out" | "ready" | "unavailable";
  message: string;
  executionIsolation?: AgentExecutionIsolation;
};
/**
 * Reasoning-effort tiers come from the provider's real catalog, not a fixed
 * frontend enum: a provider may advertise tiers such as "max" that Codex
 * does not have. The string is passed through only when the selected
 * model's catalog entry lists it (see resolveSendEffort).
 */
export type AgentReasoningEffort = string;
export const codexFallbackEfforts: AgentReasoningEffort[] = ["low", "medium", "high", "xhigh"];
/**
 * Same model-ID rule as the backend (validModelId in studio-server):
 * slash-namespaced IDs such as "wb/default" are legal, while URL-like,
 * parent-traversing or trailing-slash values are not.
 */
export function validAgentModelId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value) &&
    !value.includes("://") &&
    !value.includes("..") &&
    !value.endsWith("/")
  );
}
export type AgentModel = {
  id: string;
  label: string;
  isDefault: boolean;
  reasoningEfforts: AgentReasoningEffort[];
  defaultReasoningEffort?: AgentReasoningEffort;
};
export type AgentModelCatalog = {
  source: AgentProviderId | "unavailable";
  models: AgentModel[];
  message?: string;
};
export type AgentRun = AgentTraceLog & {
  id: string;
  chatId: string;
  provider?: AgentProviderId;
  instruction: string;
  createdAt: string;
  state: "running" | "stopping" | "completed" | "failed" | "cancelled" | "interrupted";
  output: string;
  activity: string;
  error?: string;
  finishedAt?: string;
};
export const runningAgentRun = (r: AgentRun) => r.state === "running" || r.state === "stopping";
/** Runs recorded before provider support have no provider field; they were Codex. */
export const agentRunProvider = (r: Pick<AgentRun, "provider">): AgentProviderId =>
  r.provider === "workbuddy" ? "workbuddy" : "codex";
const providerStates: AgentStatus["state"][] = [
  "disabled",
  "missing",
  "signed-out",
  "ready",
  "unavailable",
];
export function parseAgentProviders(value: unknown): AgentProvider[] | null {
  if (!Array.isArray(value)) return null;
  const providers: AgentProvider[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { id, label, state, message, executionIsolation } = item as Record<string, unknown>;
    if (
      (id === "codex" || id === "workbuddy") &&
      typeof label === "string" &&
      providerStates.includes(state as AgentStatus["state"]) &&
      typeof message === "string" &&
      !providers.some((item) => item.id === id)
    )
      providers.push({
        id,
        label,
        state: state as AgentStatus["state"],
        message,
        ...(executionIsolation === true ||
        executionIsolation === false ||
        executionIsolation === "verified"
          ? { executionIsolation }
          : {}),
      });
  }
  return providers;
}
/**
 * An older server may ignore `?provider=workbuddy` and answer with Codex's
 * ready status. WorkBuddy is therefore only trusted when the providers list
 * itself contains a WorkBuddy entry; its state wins over the status reply.
 */
export function resolveProviderStatus(
  provider: AgentProviderId,
  status: AgentStatus,
  providers: AgentProvider[] | null,
): AgentStatus {
  if (provider === "codex") return status;
  const entry = providers?.find((item) => item.id === "workbuddy");
  if (!entry)
    return {
      state: "unavailable",
      message: "当前服务未提供 WorkBuddy 连接（可能是旧版本服务），已禁止发送，避免误发给 Codex。",
    };
  return {
    state: entry.state,
    message: entry.message,
    ...(entry.executionIsolation !== undefined
      ? { executionIsolation: entry.executionIsolation }
      : {}),
  };
}
/**
 * Whether a run may be sent to this provider right now. Codex runs in its
 * proven project sandbox. WorkBuddy's CLI tool execution is not yet proven
 * isolated, so a ready/authenticated state alone never enables sending:
 * the backend must explicitly confirm execution isolation first. Per-item
 * approval (allow_once) is wired regardless, but it is not a substitute
 * for isolation, so it does not lift this gate.
 */
export function providerSendGate(
  provider: AgentProviderId,
  status: AgentStatus | null,
): { allowed: boolean; reason?: string } {
  if (status?.state !== "ready") return { allowed: false, reason: "Agent 尚未连接。" };
  if (provider === "workbuddy" && !isolationVerified(status.executionIsolation))
    return {
      allowed: false,
      reason: "WorkBuddy 执行隔离尚未经后端确认，暂不可发送。逐项审批已接线，隔离确认后开放发送。",
    };
  return { allowed: true };
}
/**
 * How a provider's state may be presented. A WorkBuddy entry that is
 * authenticated ("ready") but whose execution isolation is unverified must
 * never read as connected/usable: it is labelled not-yet-sendable and its
 * ready dot stays off, even though discovery (catalog) may still show.
 */
export function providerStatusDisplay(
  provider: AgentProviderId,
  status: AgentStatus | null,
): { label: string; shortLabel: string; sendable: boolean } {
  if (!status) return { label: "检测中", shortLabel: "检测中", sendable: false };
  const sendable = providerSendGate(provider, status).allowed;
  if (provider === "workbuddy" && status.state === "ready" && !sendable)
    return { label: "已认证 · 暂不可发送", shortLabel: "不可发送", sendable };
  const label = agentStatusLabels[status.state];
  return { label, shortLabel: label, sendable };
}
/**
 * The effort actually sent with a run: only a tier the selected model's
 * real catalog entry lists. Without a catalog entry, Codex keeps its known
 * fallback tiers and WorkBuddy sends no tier (its tiers are unknown until
 * its catalog reports them, including tiers like "max").
 */
export function resolveSendEffort(
  provider: AgentProviderId,
  catalog: AgentModelCatalog | null,
  model: string,
  effort: string,
): AgentReasoningEffort | undefined {
  if (!effort || effort === "default") return undefined;
  const entry =
    catalog?.source === provider
      ? catalog.models.find((m) => (model ? m.id === model : m.isDefault))
      : undefined;
  const supported = entry
    ? entry.reasoningEfforts
    : provider === "codex"
      ? codexFallbackEfforts
      : [];
  return supported.includes(effort) ? effort : undefined;
}
/** A catalog is only usable when it provably came from the selected provider. */
export function resolveProviderCatalog(
  provider: AgentProviderId,
  catalog: AgentModelCatalog,
): AgentModelCatalog {
  if (catalog.source === provider && Array.isArray(catalog.models)) return catalog;
  return {
    source: "unavailable",
    models: [],
    message: "模型目录与当前 Agent 不一致，已忽略，避免串用其他 Agent 的模型。",
  };
}
const endpoint = (project: string, chat: string) =>
  `/api/mohen/agent/projects/${encodeURIComponent(project)}/chats/${encodeURIComponent(chat)}`;
async function request(url: string, init?: RequestInit) {
  const response = await studioApiFetch(url, {
    ...init,
    headers: { "x-mohen-agent": "local-studio", ...init?.headers },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "本机 Agent 暂时不可用。");
  return data;
}
export async function startAgentRun(
  project: string,
  chat: string,
  id: string,
  instruction: string,
  context: Record<string, unknown>,
  model?: string,
  reasoningEffort?: AgentReasoningEffort,
  provider: AgentProviderId = "codex",
): Promise<AgentRun> {
  const result = await request(endpoint(project, chat), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, instruction, context, model, reasoningEffort, provider }),
  });
  return result.run;
}
export async function stopAgentRun(project: string, chat: string, run: string): Promise<AgentRun> {
  return (
    await request(endpoint(project, chat) + "/" + encodeURIComponent(run) + "/stop", {
      method: "POST",
    })
  ).run;
}

/**
 * Per-item tool approval (backend contract version 1, PR #63). A request is
 * bound to exactly one project/chat/run, is single-use, expires, and
 * defaults to rejection when unanswered. `allow_always` does not exist.
 * Risk and deniedReason are computed by the server from the canonical path
 * and tool allowlist; high-risk / outside-project / shell / network /
 * unknown / multi-path requests stay denied even on allow_once.
 */
export type AgentApprovalDecision = "allow_once" | "reject" | "cancelled";
export type AgentApprovalBinding = { projectId: string; chatId: string; runId: string };
export type AgentApprovalRequest = {
  version: 1;
  id: string;
  provider: AgentProviderId;
  tool: { title: string; kind: string };
  path?: string;
  outsideProject: boolean;
  risk: "low" | "medium" | "high";
  deniedReason?: string;
  binding: AgentApprovalBinding;
  singleUse: true;
  createdAt: string;
  expiresAt: string;
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const boundedString = (value: unknown, max = 256): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;
/**
 * Keep only well-formed approvals bound to exactly this project/chat/run.
 * Anything malformed or bound elsewhere is dropped, never shown as
 * approvable, so a stale or foreign request cannot be acted on here.
 */
export function parseAgentApprovals(
  value: unknown,
  binding: AgentApprovalBinding,
): AgentApprovalRequest[] {
  if (!Array.isArray(value)) return [];
  const approvals: AgentApprovalRequest[] = [];
  for (const item of value) {
    if (!isRecord(item) || !isRecord(item.tool) || !isRecord(item.binding)) continue;
    const created = typeof item.createdAt === "string" ? Date.parse(item.createdAt) : NaN;
    const expires = typeof item.expiresAt === "string" ? Date.parse(item.expiresAt) : NaN;
    if (
      item.version !== 1 ||
      !boundedString(item.id, 128) ||
      (item.provider !== "codex" && item.provider !== "workbuddy") ||
      !boundedString(item.tool.title) ||
      !boundedString(item.tool.kind, 64) ||
      typeof item.outsideProject !== "boolean" ||
      (item.risk !== "low" && item.risk !== "medium" && item.risk !== "high") ||
      item.singleUse !== true ||
      !Number.isFinite(created) ||
      !Number.isFinite(expires) ||
      expires <= created ||
      item.binding.projectId !== binding.projectId ||
      item.binding.chatId !== binding.chatId ||
      item.binding.runId !== binding.runId ||
      (item.path !== undefined &&
        (!boundedString(item.path, 512) ||
          item.path.startsWith("/") ||
          /^[A-Za-z]:[\\/]/.test(item.path) ||
          item.path.split(/[\\/]/).includes(".."))) ||
      (item.deniedReason !== undefined && !boundedString(item.deniedReason, 64)) ||
      approvals.some((approval) => approval.id === item.id)
    )
      continue;
    approvals.push({
      version: 1,
      id: item.id,
      provider: item.provider,
      tool: { title: item.tool.title, kind: item.tool.kind },
      ...(typeof item.path === "string" ? { path: item.path } : {}),
      outsideProject: item.outsideProject,
      risk: item.risk,
      ...(typeof item.deniedReason === "string" ? { deniedReason: item.deniedReason } : {}),
      binding: { ...binding },
      singleUse: true,
      createdAt: item.createdAt as string,
      expiresAt: item.expiresAt as string,
    });
  }
  return approvals;
}
/** True only when an allow_once from the user may release this request. */
export function approvableApproval(request: AgentApprovalRequest, now = Date.now()): boolean {
  return (
    !request.deniedReason &&
    !request.outsideProject &&
    request.risk !== "high" &&
    now <= Date.parse(request.expiresAt)
  );
}
export async function fetchAgentApprovals(
  project: string,
  chat: string,
  run: string,
): Promise<AgentApprovalRequest[]> {
  const result = await request(
    endpoint(project, chat) + "/" + encodeURIComponent(run) + "/approvals",
  );
  return parseAgentApprovals(result?.approvals, { projectId: project, chatId: chat, runId: run });
}
export async function decideAgentApproval(
  project: string,
  chat: string,
  run: string,
  approvalId: string,
  decision: AgentApprovalDecision,
): Promise<void> {
  await request(
    endpoint(project, chat) +
      "/" +
      encodeURIComponent(run) +
      "/approvals/" +
      encodeURIComponent(approvalId) +
      "/decision",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    },
  );
}
export function useMohenAgent(project: string, chat: string, provider: AgentProviderId = "codex") {
  const key = project + "\0" + chat;
  // Status/catalog are tagged with the provider they belong to, so the very
  // first render after a provider switch already shows "detecting" instead
  // of the previous provider's ready state (which could mis-send).
  const [statusState, setStatusState] = useState<{
    provider: AgentProviderId;
    status: AgentStatus | null;
  }>({ provider, status: null });
  const [catalogState, setCatalogState] = useState<{
    provider: AgentProviderId;
    catalog: AgentModelCatalog | null;
  }>({ provider, catalog: null });
  const status = statusState.provider === provider ? statusState.status : null;
  const catalog = catalogState.provider === provider ? catalogState.catalog : null;
  const [providers, setProviders] = useState<AgentProvider[]>([]);
  const providerGeneration = useRef(0);
  const providerRef = useRef(provider);
  if (providerRef.current !== provider) {
    providerRef.current = provider;
    providerGeneration.current++;
  }
  const fetchCatalog = useCallback(async () => {
    const generation = providerGeneration.current;
    const current = () =>
      mounted.current &&
      providerGeneration.current === generation &&
      providerRef.current === provider;
    try {
      const result = await request(`/api/mohen/agent/models?provider=${provider}`);
      if (current())
        setCatalogState({ provider, catalog: resolveProviderCatalog(provider, result) });
    } catch {
      if (current())
        setCatalogState({
          provider,
          catalog: { source: "unavailable", models: [], message: "本机 CLI 无法提供模型目录。" },
        });
    }
  }, [provider]);
  const [snapshot, setSnapshot] = useState<{ key: string; runs: AgentRun[]; error?: string }>({
    key: "",
    runs: [],
  });
  const generation = useRef(0);
  const keyRef = useRef(key);
  keyRef.current = key;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const detect = useCallback(async () => {
    const generation = providerGeneration.current;
    const current = () =>
      mounted.current &&
      providerGeneration.current === generation &&
      providerRef.current === provider;
    try {
      const [result, list] = await Promise.all([
        request(`/api/mohen/agent/status?provider=${provider}`),
        request("/api/mohen/agent/providers").catch(() => null),
      ]);
      if (!current()) return;
      const parsed = parseAgentProviders(list?.providers);
      if (parsed) setProviders(parsed);
      setStatusState({ provider, status: resolveProviderStatus(provider, result, parsed) });
    } catch (e) {
      if (current())
        setStatusState({
          provider,
          status: {
            state: "unavailable",
            message: e instanceof Error ? e.message : "检测失败。",
          },
        });
    }
  }, [provider]);
  useEffect(() => {
    setStatusState({ provider, status: null });
    setCatalogState({ provider, catalog: null });
    void detect();
    const timer = setInterval(() => void detect(), 30000);
    return () => clearInterval(timer);
  }, [detect, provider]);
  useEffect(() => {
    // WorkBuddy discovery is separate from executability: an authenticated
    // provider whose execution isolation is unverified reports
    // "unavailable" (and a signed-out one reports "signed-out"), yet its
    // real model catalog may still be shown for discovery. Showing the
    // catalog never enables sending (see providerSendGate), and the
    // catalog source guard drops an old server's Codex catalog.
    const discovery =
      status?.state === "ready" ||
      (provider === "workbuddy" &&
        (status?.state === "unavailable" || status?.state === "signed-out"));
    if (discovery) void fetchCatalog();
    else setCatalogState({ provider, catalog: null });
  }, [status?.state, fetchCatalog, provider]);
  const refresh = useCallback(async () => {
    const version = generation.current;
    try {
      const data = await request(endpoint(project, chat));
      if (mounted.current && generation.current === version && keyRef.current === key)
        setSnapshot({ key, runs: Array.isArray(data.runs) ? data.runs : [] });
    } catch (e) {
      if (mounted.current && generation.current === version && keyRef.current === key)
        setSnapshot((prev) => ({
          key,
          runs: prev.key === key ? prev.runs : [],
          error: e instanceof Error ? e.message : "无法读取 Agent 记录。",
        }));
    }
  }, [project, chat, key]);
  useEffect(() => {
    generation.current++;
    void refresh();
    const timer = setInterval(() => void refresh(), 1200);
    return () => {
      clearInterval(timer);
      generation.current++;
    };
  }, [refresh]);
  const runs = snapshot.key === key ? snapshot.runs : [];
  // Pending per-item approvals for the currently running run in this exact
  // project/chat. Polling is keyed by the stable project/chat/run IDs only:
  // runs refresh replaces run objects every poll, and keying effects or
  // callbacks on those objects would restart the approval poll (and let
  // overlapping responses race) on every refresh. Tagged by binding so a
  // previous run's approvals can never surface (or be decided) under a new
  // run. No decision = backend rejects on expiry; an old server without
  // the route simply yields none.
  const activeRunId = runs.find((run) => runningAgentRun(run))?.id ?? "";
  const approvalKey = activeRunId ? key + "\0" + activeRunId : "";
  const [approvalState, setApprovalState] = useState<{
    key: string;
    approvals: AgentApprovalRequest[];
  }>({ key: "", approvals: [] });
  const approvalKeyRef = useRef(approvalKey);
  approvalKeyRef.current = approvalKey;
  const approvalSeq = useRef(0);
  // Approvals already decided in this binding: a poll issued before the
  // decision may still resolve afterwards carrying the handled card, and
  // it must not reappear.
  const decidedApprovals = useRef(new Set<string>());
  const refreshApprovals = useCallback(async () => {
    if (!activeRunId) return;
    const bindingKey = approvalKey;
    const seq = ++approvalSeq.current;
    const current = () =>
      mounted.current && approvalSeq.current === seq && approvalKeyRef.current === bindingKey;
    try {
      const approvals = await fetchAgentApprovals(project, chat, activeRunId);
      if (current())
        setApprovalState({
          key: bindingKey,
          approvals: approvals.filter(
            (approval) => !decidedApprovals.current.has(bindingKey + "\0" + approval.id),
          ),
        });
    } catch {
      if (current()) setApprovalState({ key: bindingKey, approvals: [] });
    }
  }, [project, chat, activeRunId, approvalKey]);
  useEffect(() => {
    if (!activeRunId) return;
    void refreshApprovals();
    const timer = setInterval(() => void refreshApprovals(), 800);
    return () => clearInterval(timer);
  }, [activeRunId, refreshApprovals]);
  const decideApproval = useCallback(
    async (approvalId: string, decision: AgentApprovalDecision) => {
      // Re-verify against the live binding, not the render that created
      // this callback: the card must still be pending for the currently
      // active run in this project/chat.
      const bindingKey = approvalKeyRef.current;
      const pending =
        bindingKey === approvalKey &&
        approvalState.key === bindingKey &&
        approvalState.approvals.some(
          (approval) => approval.id === approvalId && approval.binding.runId === activeRunId,
        );
      if (!activeRunId || !pending)
        throw new Error("当前审批已失效或不属于正在运行的任务，请刷新后重试。");
      decidedApprovals.current.add(bindingKey + "\0" + approvalId);
      // Invalidate any poll already in flight so its pre-decision snapshot
      // cannot restore the handled card; the refresh below re-reads.
      approvalSeq.current++;
      setApprovalState((prev) =>
        prev.key === bindingKey
          ? { key: bindingKey, approvals: prev.approvals.filter((a) => a.id !== approvalId) }
          : prev,
      );
      try {
        await decideAgentApproval(project, chat, activeRunId, approvalId, decision);
      } catch (e) {
        decidedApprovals.current.delete(bindingKey + "\0" + approvalId);
        throw e;
      }
      await refreshApprovals();
    },
    [project, chat, activeRunId, approvalKey, approvalState, refreshApprovals],
  );
  return {
    providers,
    status,
    catalog,
    refreshCatalog: fetchCatalog,
    runs,
    approvals: approvalState.key === approvalKey ? approvalState.approvals : [],
    decideApproval,
    refreshApprovals,
    error: snapshot.key === key ? snapshot.error : undefined,
    detect,
    refresh,
  };
}
