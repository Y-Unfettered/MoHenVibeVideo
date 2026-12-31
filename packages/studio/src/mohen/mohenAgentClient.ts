import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentTraceLog } from "@hyperframes/studio-server";
import { studioApiFetch } from "../utils/studioApiFetch";

export type AgentProviderId = "codex" | "workbuddy";
export type AgentProvider = {
  id: AgentProviderId;
  label: string;
  state: AgentStatus["state"];
  message: string;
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
};
export type AgentReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh";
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
    const { id, label, state, message } = item as Record<string, unknown>;
    if (
      (id === "codex" || id === "workbuddy") &&
      typeof label === "string" &&
      providerStates.includes(state as AgentStatus["state"]) &&
      typeof message === "string" &&
      !providers.some((item) => item.id === id)
    )
      providers.push({ id, label, state: state as AgentStatus["state"], message });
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
  return { state: entry.state, message: entry.message };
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
export function useMohenAgent(project: string, chat: string, provider: AgentProviderId = "codex") {
  const key = project + "\0" + chat;
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [catalog, setCatalog] = useState<AgentModelCatalog | null>(null);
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
      if (current()) setCatalog(resolveProviderCatalog(provider, result));
    } catch {
      if (current())
        setCatalog({ source: "unavailable", models: [], message: "本机 CLI 无法提供模型目录。" });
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
      setStatus(resolveProviderStatus(provider, result, parsed));
    } catch (e) {
      if (current())
        setStatus({ state: "unavailable", message: e instanceof Error ? e.message : "检测失败。" });
    }
  }, [provider]);
  useEffect(() => {
    setStatus(null);
    setCatalog(null);
    void detect();
    const timer = setInterval(() => void detect(), 30000);
    return () => clearInterval(timer);
  }, [detect]);
  useEffect(() => {
    if (status?.state === "ready") void fetchCatalog();
    else setCatalog(null);
  }, [status?.state, fetchCatalog]);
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
  return {
    providers,
    status,
    catalog,
    refreshCatalog: fetchCatalog,
    runs,
    error: snapshot.key === key ? snapshot.error : undefined,
    detect,
    refresh,
  };
}
