import { revokeCloudGrants } from "./mohenAgentConsent";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentTraceLog } from "@hyperframes/studio-server";
import { studioApiFetch } from "../utils/studioApiFetch";

export type AgentProvider = "codex" | "workbuddy" | "sensenova";
export type AgentProviderId = AgentProvider;
/**
 * Backend confirmation that a provider's tool execution is isolated to the
 * current project. Only an explicit `true` / `"verified"` counts; a missing
 * or unknown value means isolation is unconfirmed and sending stays blocked
 * for providers without a proven sandbox (WorkBuddy).
 */
export type AgentExecutionIsolation = boolean | "verified";
export const isolationVerified = (value: AgentExecutionIsolation | undefined) =>
  value === true || value === "verified";
export type AgentExecutionMode = "confirm" | "project" | "full";
export type AgentProviderStatus = {
  id: AgentProvider;
  label: string;
  state: AgentStatus["state"];
  message: string;
  executionIsolation?: AgentExecutionIsolation;
  executionModes?: AgentExecutionMode[];
};
export const agentProviderLabels: Record<AgentProvider, string> = {
  codex: "Codex",
  sensenova: "SenseNova",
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
  executionModes?: AgentExecutionMode[];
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
  reasoningControl?: "reported" | "not-reported" | "unsupported";
  defaultReasoningEffort?: AgentReasoningEffort;
  selectable?: boolean;
  note?: string;
};
export type AgentModelCatalog = {
  source: AgentProvider | "unavailable";
  models: AgentModel[];
  message?: string;
};
export type AgentRun = AgentTraceLog & {
  id: string;
  chatId: string;
  provider?: AgentProvider;
  fullAccess?: boolean;
  instruction: string;
  createdAt: string;
  state: "running" | "stopping" | "completed" | "failed" | "cancelled" | "interrupted";
  output: string;
  activity: string;
  error?: string;
  finishedAt?: string;
  documentPaths?: string[];
  partialSaved?: true;
};
export const runningAgentRun = (r: AgentRun) => r.state === "running" || r.state === "stopping";
/** Runs recorded before provider support have no provider field; they were Codex. */
export const agentRunProvider = (r: Pick<AgentRun, "provider">): AgentProvider =>
  r.provider ?? "codex";
const providerStates: AgentStatus["state"][] = [
  "disabled",
  "missing",
  "signed-out",
  "ready",
  "unavailable",
];
export function parseAgentProviders(value: unknown): AgentProviderStatus[] | null {
  if (!Array.isArray(value)) return null;
  const providers: AgentProviderStatus[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { id, label, state, message, executionIsolation, executionModes } = item as Record<
      string,
      unknown
    >;
    if (
      (id === "codex" || id === "workbuddy" || id === "sensenova") &&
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
        ...(Array.isArray(executionModes)
          ? {
              executionModes: executionModes.filter(
                (m): m is AgentExecutionMode => m === "confirm" || m === "project" || m === "full",
              ),
            }
          : {}),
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
  provider: AgentProvider,
  status: AgentStatus,
  providers: AgentProviderStatus[] | null,
): AgentStatus {
  if (provider === "codex") return status;
  const entry = providers?.find((item) => item.id === provider);
  if (!entry)
    return {
      state: "unavailable",
      message:
        "当前服务未提供 " + agentProviderLabels[provider] + " 连接，已禁止发送，避免误发给 Codex。",
    };
  return {
    state: entry.state,
    message: entry.message,
    ...(entry.executionModes ? { executionModes: entry.executionModes } : {}),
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
  provider: AgentProvider,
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
/** Keep connection labels consistent with the actual provider send gate. */
export function providerStatusDisplay(
  provider: AgentProvider,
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
  provider: AgentProvider,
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
  provider: AgentProvider,
  catalog: AgentModelCatalog,
): AgentModelCatalog {
  if (catalog?.source === provider && Array.isArray(catalog.models)) {
    const seen = new Set<string>();
    const models = catalog.models.filter((m) => {
      if (
        !m ||
        !validAgentModelId(m.id) ||
        seen.has(m.id) ||
        typeof m.label !== "string" ||
        !Array.isArray(m.reasoningEfforts)
      )
        return false;
      seen.add(m.id);
      return true;
    });
    return models.length === catalog.models.length ? catalog : { ...catalog, models };
  }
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
  provider: AgentProvider = "codex",
  cloudConsent = false,
  projectApproval = false,
  fullAccessToken?: string,
): Promise<AgentRun> {
  const result = await request(endpoint(project, chat), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id,
      instruction,
      context,
      model,
      reasoningEffort,
      provider,
      cloudConsent,
      ...(fullAccessToken ? { fullAccessToken } : {}),
      ...((provider === "sensenova" || provider === "workbuddy") && projectApproval
        ? { projectApproval: true }
        : {}),
    }),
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
export async function connectSenseNova(key: string): Promise<AgentStatus> {
  revokeCloudGrants();
  const result = await request("/api/mohen/agent/sensenova/connect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key }),
  });
  window.dispatchEvent(new Event("mohen-agent-connection"));
  return result;
}
export async function refreshSenseNova(): Promise<AgentStatus> {
  return request("/api/mohen/agent/sensenova/refresh", { method: "POST" });
}
export async function disconnectSenseNova(): Promise<AgentStatus> {
  revokeCloudGrants();
  const result = await request("/api/mohen/agent/sensenova/disconnect", { method: "POST" });
  window.dispatchEvent(new Event("mohen-agent-connection"));
  return result;
}
export type AgentApprovalDecision = "allow_once" | "reject" | "cancelled";
export type AgentApprovalBinding = { projectId: string; chatId: string; runId: string };
export type AgentApprovalRequest = {
  version: 1;
  id: string;
  provider: AgentProvider;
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
      (item.provider !== "codex" &&
        item.provider !== "workbuddy" &&
        item.provider !== "sensenova") ||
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
          item.path.includes("\\") ||
          item.path.includes(":") ||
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
    now < Date.parse(request.expiresAt)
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
export function useMohenAgent(project: string, chat: string, provider: AgentProvider = "codex") {
  const key = project + "\0" + chat;
  const [providerStatus, setStatus] = useState<{
    provider: AgentProvider;
    status: AgentStatus;
  } | null>(null);
  const [providerCatalog, setCatalog] = useState<{
    provider: AgentProvider;
    catalog: AgentModelCatalog;
  } | null>(null);
  const [providers, setProviders] = useState<AgentProviderStatus[]>([]);
  const providerRef = useRef(provider);
  const providerGeneration = useRef(0);
  if (providerRef.current !== provider) {
    providerRef.current = provider;
    providerGeneration.current++;
  }
  const status = providerStatus?.provider === provider ? providerStatus.status : null;
  const catalog =
    providerCatalog?.provider === provider && providerCatalog.catalog.source === provider
      ? providerCatalog.catalog
      : null;
  const statusSequence = useRef(0);
  const catalogSequence = useRef(0);
  const fetchCatalog = useCallback(async () => {
    const generation = providerGeneration.current;
    if (providerRef.current !== provider) return;
    const seq = ++catalogSequence.current;
    const current = () =>
      mounted.current &&
      providerGeneration.current === generation &&
      seq === catalogSequence.current;
    try {
      const result = await request(`/api/mohen/agent/models?provider=${provider}`);
      if (current())
        setCatalog({
          provider,
          catalog: resolveProviderCatalog(provider, result),
        });
    } catch {
      if (current()) setCatalog({ provider, catalog: { source: "unavailable", models: [] } });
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
    if (providerRef.current !== provider) return;
    const seq = ++statusSequence.current;
    const current = () =>
      mounted.current &&
      providerGeneration.current === generation &&
      seq === statusSequence.current;
    try {
      const [result, list] = await Promise.all([
        request(`/api/mohen/agent/status?provider=${provider}`),
        request("/api/mohen/agent/providers").catch(() => null),
      ]);
      if (!current()) return;
      const entries = parseAgentProviders(list?.providers) ?? [];
      setProviders(entries);
      const resolved = resolveProviderStatus(provider, result, entries);
      setStatus({ provider, status: resolved });
      if (resolved.state !== "ready" && provider === "codex") {
        catalogSequence.current++;
        setCatalog(null);
      }
    } catch {
      if (current())
        setStatus({ provider, status: { state: "unavailable", message: "Agent 检测失败。" } });
    }
  }, [provider]);
  useEffect(() => {
    void detect();
    const changed = () => {
      if (provider === "sensenova") {
        setStatus(null);
        setCatalog(null);
      }
      void detect();
      void fetchCatalog();
    };
    window.addEventListener("mohen-agent-connection", changed);
    const timer = setInterval(() => void detect(), 30000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("mohen-agent-connection", changed);
    };
  }, [detect, fetchCatalog, provider]);
  useEffect(() => {
    if (
      status?.state === "ready" ||
      (provider !== "codex" && (status?.state === "unavailable" || status?.state === "signed-out"))
    )
      void fetchCatalog();
    else setCatalog(null);
  }, [status?.state, fetchCatalog, provider]);
  const refresh = useCallback(async () => {
    if (!project || !chat) return;
    if (keyRef.current !== key) return;
    const version = ++generation.current;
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
    if (!project || !chat) return;
    generation.current++;
    void refresh();
    const timer = setInterval(() => void refresh(), 1200);
    return () => {
      clearInterval(timer);
    };
  }, [refresh, project, chat]);
  const runs = snapshot.key === key ? snapshot.runs : [];
  const approvalRun = runs.find(
    (r) => r.state === "running" && (r.provider === "workbuddy" || r.provider === "sensenova"),
  );
  const pending = usePendingApprovals(project, chat, approvalRun?.id, approvalRun?.provider);
  return {
    ...pending,
    status,
    catalog,
    providers,
    refreshCatalog: fetchCatalog,
    runs,
    error: snapshot.key === key ? snapshot.error : undefined,
    detect,
    refresh,
  };
}

function usePendingApprovals(
  project: string,
  chat: string,
  run?: string,
  provider?: AgentProvider,
) {
  const binding = JSON.stringify([project, chat, run, provider]);
  const guard = useRef({
    binding,
    version: 0,
    resolved: new Set<string>(),
    sending: new Set<string>(),
  });
  if (guard.current.binding !== binding)
    guard.current = { binding, version: 0, resolved: new Set(), sending: new Set() };
  const [view, setView] = useState<{ binding: string; items: AgentApprovalRequest[] }>({
    binding: "",
    items: [],
  });
  const refreshApprovals = useCallback(async () => {
    const lock = guard.current;
    if (!run || lock.binding !== binding) return;
    const version = ++lock.version;
    const items = await fetchAgentApprovals(project, chat, run).catch(() => []);
    if (guard.current !== lock || lock.version !== version) return;
    setView({
      binding,
      items: items.filter(
        (item) =>
          item.provider === provider &&
          !lock.resolved.has(item.id) &&
          Date.parse(item.expiresAt) > Date.now(),
      ),
    });
  }, [binding, project, chat, run, provider]);
  useEffect(() => {
    if (!run) return;
    const lock = guard.current;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    async function poll() {
      await refreshApprovals();
      if (active) timer = setTimeout(() => void poll(), 800);
    }
    void poll();
    return () => {
      active = false;
      lock.version++;
      clearTimeout(timer);
    };
  }, [run, refreshApprovals]);
  const approvals = view.binding === binding ? view.items : [];
  async function decideApproval(id: string, decision: AgentApprovalDecision) {
    const lock = guard.current;
    const item = approvals.find((x) => x.id === id);
    if (
      !run ||
      !item ||
      lock.binding !== binding ||
      lock.resolved.has(id) ||
      lock.sending.has(id) ||
      Date.parse(item.expiresAt) <= Date.now() ||
      (decision === "allow_once" && !approvableApproval(item))
    )
      return;
    lock.sending.add(id);
    try {
      await decideAgentApproval(project, chat, run, id, decision);
      lock.resolved.add(id);
      lock.version++;
      if (guard.current === lock)
        setView((v) =>
          v.binding === binding ? { binding, items: v.items.filter((i) => i.id !== id) } : v,
        );
    } finally {
      lock.sending.delete(id);
    }
  }
  return { approvals, decideApproval, refreshApprovals };
}

export function loginWorkBuddy(): Promise<AgentStatus> {
  return request("/api/mohen/agent/workbuddy/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ methodId: "external" }),
  });
}
