import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export const reasoningEfforts = ["none", "minimal", "low", "medium", "high", "xhigh"] as const;
export type ReasoningEffort = (typeof reasoningEfforts)[number];
/**
 * A reasoning tier as announced by the provider. Codex tiers are the enum
 * above; other providers (WorkBuddy ACP) may announce tiers such as
 * "auto" or "max" that must be preserved verbatim instead of being
 * hard-fitted to the Codex enum.
 */
export type AgentReasoningEffort = string;
export type AgentModelSettings = { model?: string; reasoningEffort?: AgentReasoningEffort };
export type AgentModel = {
  id: string;
  label: string;
  isDefault: boolean;
  reasoningEfforts: AgentReasoningEffort[];
  reasoningControl?: "reported" | "not-reported" | "unsupported";
  defaultReasoningEffort?: AgentReasoningEffort;
  /** Provider discovery metadata. Absent for legacy Codex catalogs. */
  selectable?: boolean;
  note?: string;
};
export type AgentProvider = "codex" | "sensenova" | "workbuddy";
export const validAgentProvider = (value: unknown): value is AgentProvider =>
  value === "codex" || value === "sensenova" || value === "workbuddy";
export type AgentModelCatalog = {
  source: AgentProvider | "unavailable";
  models: AgentModel[];
  message?: string;
};

// An identifier only: never a flag, free-form config, URL or path.
// Unknown but syntactically valid IDs may be explicitly selected; CLI verifies
// actual availability. The app-server catalog is not an entitlement check.
export const validModelId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value) &&
  !value.includes("://") &&
  !value.includes("..") &&
  !value.endsWith("/");
export const validReasoningEffort = (value: unknown): value is ReasoningEffort =>
  reasoningEfforts.includes(value as ReasoningEffort);
/** Syntactically safe provider-announced tier (e.g. "max", "auto"). */
export const validAgentReasoningEffort = (value: unknown): value is AgentReasoningEffort =>
  typeof value === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(value);
export const validModelSettings = (
  value: { model?: unknown; reasoningEffort?: unknown },
  provider: AgentProvider = "codex",
) =>
  (value.model === undefined || validModelId(value.model)) &&
  (value.reasoningEffort === undefined ||
    (provider !== "codex"
      ? validAgentReasoningEffort(value.reasoningEffort)
      : validReasoningEffort(value.reasoningEffort)));

export const unavailableModelCatalog = (message: string): AgentModelCatalog => ({
  source: "unavailable",
  models: [],
  message,
});

function parseModel(value: unknown): AgentModel | undefined {
  if (!value || typeof value !== "object") return;
  const entry = value as Record<string, unknown>;
  // Codex's model field is the actual string accepted by --model, not
  // necessarily the catalog record's id.
  if (!validModelId(entry.model) || entry.hidden === true) return;
  const efforts = Array.isArray(entry.supportedReasoningEfforts)
    ? [
        ...new Set(
          entry.supportedReasoningEfforts
            .map((e) => e?.reasoningEffort)
            .filter(validReasoningEffort),
        ),
      ]
    : [];
  const label =
    typeof entry.displayName === "string"
      ? entry.displayName
          .replace(/\p{Cc}/gu, "")
          .slice(0, 128)
          .trim()
      : "";
  return {
    id: entry.model,
    label: label || entry.model,
    isDefault: entry.isDefault === true,
    reasoningEfforts: efforts,
    reasoningControl: efforts.length
      ? "reported"
      : Array.isArray(entry.supportedReasoningEfforts) &&
          entry.supportedReasoningEfforts.length === 0
        ? "unsupported"
        : "not-reported",
    ...(validReasoningEffort(entry.defaultReasoningEffort) &&
    efforts.includes(entry.defaultReasoningEffort)
      ? { defaultReasoningEffort: entry.defaultReasoningEffort }
      : {}),
  };
}

/** Official stdio app-server model/list RPC. No session or inference is started. */
export function discoverCodexModels(
  launch: { command: string; prefix: string[] },
  cwd: string,
  spawnProcess = spawn,
): Promise<AgentModelCatalog> {
  return new Promise((resolve) => {
    const unavailable = () =>
      unavailableModelCatalog(
        "未能读取本机 Codex 模型目录；可使用 Codex 默认配置或输入明确的模型 ID。",
      );
    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawnProcess(
        launch.command,
        [
          ...launch.prefix,
          "app-server",
          "-c",
          'sandbox_mode="read-only"',
          "-c",
          'approval_policy="never"',
          "-c",
          "sandbox_workspace_write.network_access=false",
          "-c",
          "sandbox_workspace_write.writable_roots=[]",
        ],
        { cwd, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
      );
    } catch {
      resolve(unavailable());
      return;
    }
    if (!proc.stdin || !proc.stdout || !proc.stderr) {
      proc.kill();
      resolve(unavailable());
      return;
    }
    const input = proc.stdin;
    const output = proc.stdout;
    let settled = false;
    let totalBytes = 0;
    let pending = 1;
    const models = new Map<string, AgentModel>();
    const cursors = new Set<string>();
    const timer = setTimeout(() => finish(unavailable()), 8000);
    const lines = createInterface({ input: output, crlfDelay: Infinity });
    function finish(catalog: AgentModelCatalog) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      lines.close();
      input.end();
      proc.kill();
      resolve(catalog);
    }
    const send = (value: unknown) => {
      if (!settled) input.write(JSON.stringify(value) + "\n");
    };
    const list = (cursor?: string) => {
      pending++;
      send({
        id: pending,
        method: "model/list",
        params: { includeHidden: false, limit: 100, ...(cursor ? { cursor } : {}) },
      });
    };
    proc.stderr.resume(); // Never expose CLI diagnostics or credentials to the browser.
    proc.once("error", () => finish(unavailable()));
    proc.once("close", () => finish(unavailable()));
    input.on("error", () => finish(unavailable()));
    output.on("error", () => finish(unavailable()));
    output.on("data", (chunk) => {
      totalBytes += Buffer.byteLength(chunk);
      if (totalBytes > 1_000_000) finish(unavailable());
    });
    lines.on("line", (line) => {
      if (settled || line.length > 1_000_000) return;
      try {
        const message = JSON.parse(line);
        if (message.id !== pending) return;
        if (message.error || !message.result || typeof message.result !== "object")
          return finish(unavailable());
        if (pending === 1) {
          send({ method: "initialized" });
          list();
          return;
        }
        const { data, nextCursor } = message.result;
        if (!Array.isArray(data)) return finish(unavailable());
        for (const item of data) {
          const model = parseModel(item);
          if (model && !models.has(model.id)) models.set(model.id, model);
        }
        if (nextCursor != null) {
          if (
            typeof nextCursor !== "string" ||
            nextCursor.length > 1024 ||
            cursors.has(nextCursor) ||
            pending >= 6
          )
            return finish(unavailable());
          cursors.add(nextCursor);
          list(nextCursor);
          return;
        }
        finish({
          source: "codex",
          models: [...models.values()],
          message: "来自本机 Codex 模型目录；实际账号可用性以每次执行结果为准。",
        });
      } catch {
        finish(unavailable());
      }
    });
    send({
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "mohen_studio", title: "MoHen Studio", version: "0.1.0" } },
    });
  });
}
