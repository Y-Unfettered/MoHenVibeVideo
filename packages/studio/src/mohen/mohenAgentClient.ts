import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentTraceLog } from "@hyperframes/studio-server";
import { revokeCloudGrants } from "./mohenAgentConsent";
import { studioApiFetch } from "../utils/studioApiFetch";

export type AgentProvider = "codex" | "sensenova";
export type AgentProviderStatus = AgentStatus & { id: AgentProvider; label: string };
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
  instruction: string;
  createdAt: string;
  state: "running" | "stopping" | "completed" | "failed" | "cancelled" | "interrupted";
  output: string;
  activity: string;
  error?: string;
  finishedAt?: string;
};
export const runningAgentRun = (r: AgentRun) => r.state === "running" || r.state === "stopping";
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
  const fetchCatalog = useCallback(async () => {
    const generation = providerGeneration.current;
    const current = () => mounted.current && providerGeneration.current === generation;
    try {
      const result = await request(`/api/mohen/agent/models?provider=${provider}`);
      if (current())
        setCatalog({
          provider,
          catalog: result?.source === provider ? result : { source: "unavailable", models: [] },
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
    const current = () => mounted.current && providerGeneration.current === generation;
    try {
      const [result, list] = await Promise.all([
        request(`/api/mohen/agent/status?provider=${provider}`),
        request("/api/mohen/agent/providers").catch(() => null),
      ]);
      if (!current()) return;
      const entries = Array.isArray(list?.providers)
        ? (list.providers.filter(
            (p: AgentProviderStatus) =>
              ["codex", "sensenova"].includes(p?.id) && typeof p.message === "string",
          ) as AgentProviderStatus[])
        : [];
      setProviders(entries);
      const entry = entries.find((p) => p.id === provider);
      setStatus({
        provider,
        status:
          provider === "sensenova"
            ? (entry ?? { state: "unavailable", message: "当前版本未提供商汤 Agent，禁止发送。" })
            : result,
      });
    } catch {
      if (current())
        setStatus({ provider, status: { state: "unavailable", message: "Agent 检测失败。" } });
    }
  }, [provider]);
  useEffect(() => {
    void detect();
    const changed = () => {
      void detect();
      void fetchCatalog();
    };
    window.addEventListener("mohen-agent-connection", changed);
    const timer = setInterval(() => void detect(), 30000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("mohen-agent-connection", changed);
    };
  }, [detect, fetchCatalog]);
  useEffect(() => {
    if (status?.state === "ready" || (provider === "sensenova" && status?.state === "unavailable"))
      void fetchCatalog();
    else setCatalog(null);
  }, [status?.state, fetchCatalog, provider]);
  const refresh = useCallback(async () => {
    if (!project || !chat) return;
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
    if (!project || !chat) return;
    generation.current++;
    void refresh();
    const timer = setInterval(() => void refresh(), 1200);
    return () => {
      clearInterval(timer);
      generation.current++;
    };
  }, [refresh, project, chat]);
  const runs = snapshot.key === key ? snapshot.runs : [];
  return {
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
