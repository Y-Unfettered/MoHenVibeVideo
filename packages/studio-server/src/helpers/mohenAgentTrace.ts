import { isAbsolute, relative, resolve } from "node:path";

/** A deliberately small, user-facing projection of Codex JSONL, never a raw event log. */
export type AgentTraceKind = "message" | "command" | "files" | "tool" | "search" | "plan";
export type AgentTraceState = "running" | "finished" | "failed" | "declined" | "interrupted";
export interface AgentTraceEntry {
  id: string;
  kind: AgentTraceKind;
  state: AgentTraceState;
  startedAt: number;
  endedAt?: number;
  label: string;
  text?: string;
  command?: string;
  exitCode?: number;
  files?: Array<{ path: string; action: "add" | "update" | "delete" | "change" }>;
  tasks?: Array<{ text: string; completed: boolean }>;
  count?: number;
}
export interface AgentTraceLog {
  trace?: AgentTraceEntry[];
  traceOmitted?: number;
}
const MAX_ENTRIES = 200;
const MAX_TRACE_BYTES = 48_000;
// oxlint-disable-next-line no-control-regex -- strip ANSI escapes and non-printing bytes from tool logs
const CONTROL = /\x1b\[[0-?]*[ -/]*[@-~]|[\x00-\x08\x0b-\x1f\x7f]/g;
const SECRET =
  /(?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|client[-_ ]?secret|password|passwd|authorization|bearer\s|private[-_ ]?key|cookie|sk-[\w-]{12,}|gh[pousr]_[\w-]{12,}|-----BEGIN|\.env(?:\b|\.)|\.ssh[\\/]|\.codex[\\/](?:auth|sessions)|credential|(?:^|[;&|\s])(?:printenv|env|set)\s*(?:[;&|]|$)|https?:\/\/[^\s/]+:[^\s/]+@)/i;
const KINDS = new Set<AgentTraceKind>(["message", "command", "files", "tool", "search", "plan"]);
const STATES = new Set<AgentTraceState>([
  "running",
  "finished",
  "failed",
  "declined",
  "interrupted",
]);
const trim = (value: unknown, limit: number) =>
  typeof value === "string" ? value.replace(CONTROL, "").trim().slice(0, limit) : "";
function safeDetail(value: unknown, limit: number) {
  if (typeof value !== "string") return "";
  // Check the entire input before truncation. Do not persist raw stdout, tool payloads, or sensitive commands.
  const cleaned = value.replace(CONTROL, "").trim();
  if (SECRET.test(cleaned)) return "（可能含敏感信息，已隐藏）";
  return cleaned.length > limit ? cleaned.slice(0, limit) + "…" : cleaned;
}
function safePath(value: unknown, projectDir: string): string {
  if (typeof value !== "string" || !value.trim()) return "（未知路径）";
  if (SECRET.test(value)) return "（敏感路径已隐藏）";
  const raw = value.replaceAll("\\", "/");
  const full = isAbsolute(value) ? value : resolve(projectDir, value);
  const rel = relative(projectDir, full).replaceAll("\\", "/");
  // Windows absolute paths cannot safely be resolved by a POSIX host and vice versa.
  if (
    (/^[A-Za-z]:\//.test(raw) && !isAbsolute(value)) ||
    rel === ".." ||
    rel.startsWith("../") ||
    isAbsolute(rel)
  )
    return "（项目外路径已隐藏）";
  if (rel === "" || /(^|\/)\.(?:git|codex|codebuddy|workbuddy|hyperframes)(?:\/|$)/i.test(rel))
    return "（内部路径已隐藏）";
  return safeDetail(rel, 240);
}
function toolName(value: unknown) {
  const name = trim(value, 100);
  return /^[\p{L}\p{N} ._-]{1,100}$/u.test(name) && !SECRET.test(name) ? name : "";
}
function stateFor(phase: string, item: Record<string, unknown>): AgentTraceState {
  if (item.status === "declined") return "declined";
  if (item.status === "interrupted" || item.status === "cancelled") return "interrupted";
  if (
    item.status === "failed" ||
    (typeof item.exit_code === "number" && item.exit_code !== 0) ||
    item.error
  )
    return "failed";
  return phase === "item.completed" ? "finished" : "running";
}
function projectItem(
  value: unknown,
  phase: string,
  dir: string,
): Omit<AgentTraceEntry, "id" | "startedAt" | "endedAt"> | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const state = stateFor(phase, item);
  switch (item.type) {
    case "agent_message": {
      // Only model messages actually intended for the user, not reasoning items.
      if (phase !== "item.completed" || typeof item.text !== "string" || !item.text.trim())
        return null;
      const text = item.text.replace(CONTROL, "").trim();
      return {
        kind: "message",
        state: "finished",
        label: "Codex",
        text: text.length > 12_000 ? text.slice(0, 12_000) + "\n（本条显示已截断）" : text,
      };
    }
    case "command_execution":
      return {
        kind: "command",
        state,
        label: "本机命令",
        command: safeDetail(item.command, 800) || "（命令详情未提供）",
        ...(typeof item.exit_code === "number" && Number.isSafeInteger(item.exit_code)
          ? { exitCode: item.exit_code }
          : {}),
      };
    case "file_change": {
      const changes = Array.isArray(item.changes) ? item.changes : [];
      const files: NonNullable<AgentTraceEntry["files"]> = changes
        .slice(0, 24)
        .filter((c) => c && typeof c === "object")
        .map((c) => {
          const action =
            c.kind === "add" || c.kind === "update" || c.kind === "delete" ? c.kind : "change";
          return { path: safePath(c.path, dir), action };
        });
      return { kind: "files", state, label: "文件更改", files, count: changes.length };
    }
    case "mcp_tool_call":
    case "dynamic_tool_call": {
      const server = toolName(item.server ?? item.namespace);
      const tool = toolName(item.tool);
      return {
        kind: "tool",
        state,
        label: [server, tool].filter(Boolean).join(" / ") || "工具调用",
      };
    }
    case "web_search":
      return {
        kind: "search",
        state,
        label: "网页查询",
        text: safeDetail(item.query, 200) || undefined,
      };
    case "todo_list": {
      const list = Array.isArray(item.items) ? item.items : [];
      const tasks = list
        .slice(0, 20)
        .filter((t) => t && typeof t === "object" && typeof t.text === "string")
        .map((t) => ({ text: safeDetail(t.text, 180), completed: t.completed === true }));
      return { kind: "plan", state, label: "任务清单", tasks, count: list.length };
    }
    // Deliberately ignore reasoning/internal summaries, raw errors, subprocess output,
    // MCP arguments/results, and all unknown/future event types.
    default:
      return null;
  }
}
function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
/** Returns true only when an actual public trace entry changed; repeated snapshots deduplicate by item ID. */
export function recordAgentTrace(
  log: AgentTraceLog,
  event: unknown,
  projectDir: string,
  now = Date.now(),
): boolean {
  if (
    !isObject(event) ||
    !["item.started", "item.updated", "item.completed"].includes(String(event.type)) ||
    !isObject(event.item)
  )
    return false;
  const phase = String(event.type);
  const projected = projectItem(event.item, phase, projectDir);
  if (!projected) return false;
  const trace = log.trace ?? (log.trace = []);
  const wireId =
    typeof event.item.id === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(event.item.id)
      ? "item:" + event.item.id
      : null;
  let previous = wireId ? trace.find((entry) => entry.id === wireId) : undefined;
  // Older/test transports may omit item IDs. Match only the latest open same-kind item.
  if (!wireId && phase !== "item.started" && projected.kind !== "message")
    previous = trace
      .slice()
      .reverse()
      .find((entry) => entry.kind === projected.kind && entry.state === "running");
  if (previous && previous.kind !== projected.kind) return false;
  // Do not let late updates undo a completed item.
  if (previous && previous.state !== "running" && phase !== "item.completed") return false;
  const id =
    previous?.id ?? wireId ?? "local:" + now + ":" + trace.length + ":" + (log.traceOmitted ?? 0);
  const startedAt = previous?.startedAt ?? now;
  const next: AgentTraceEntry = {
    ...projected,
    id,
    startedAt,
    ...(projected.state !== "running" && { endedAt: previous?.endedAt ?? now }),
  };
  if (previous && JSON.stringify(previous) === JSON.stringify(next)) return false;
  if (previous) trace[trace.indexOf(previous)] = next;
  else trace.push(next);
  while (
    trace.length > MAX_ENTRIES ||
    Buffer.byteLength(JSON.stringify(trace), "utf8") > MAX_TRACE_BYTES
  ) {
    const index = trace.findIndex((item) => item.state !== "running");
    trace.splice(index < 0 ? 0 : index, 1);
    log.traceOmitted = (log.traceOmitted ?? 0) + 1;
  }
  return true;
}
export function interruptOpenTrace(log: AgentTraceLog, now = Date.now()) {
  for (const entry of log.trace ?? [])
    if (entry.state === "running") {
      entry.state = "interrupted";
      entry.endedAt = now;
    }
}
export function validAgentTrace(log: AgentTraceLog): boolean {
  if (
    log.traceOmitted !== undefined &&
    (!Number.isSafeInteger(log.traceOmitted) || log.traceOmitted < 0)
  )
    return false;
  if (log.trace === undefined) return true;
  if (
    !Array.isArray(log.trace) ||
    log.trace.length > MAX_ENTRIES ||
    Buffer.byteLength(JSON.stringify(log.trace), "utf8") > MAX_TRACE_BYTES
  )
    return false;
  const keys = new Set([
    "id",
    "kind",
    "state",
    "startedAt",
    "endedAt",
    "label",
    "text",
    "command",
    "exitCode",
    "files",
    "tasks",
    "count",
  ]);
  return log.trace.every(
    (e) =>
      isObject(e) &&
      Object.keys(e).every((k) => keys.has(k)) &&
      typeof e.id === "string" &&
      e.id.length <= 160 &&
      KINDS.has(e.kind) &&
      STATES.has(e.state) &&
      typeof e.label === "string" &&
      typeof e.startedAt === "number" &&
      Number.isFinite(e.startedAt) &&
      (e.endedAt === undefined || Number.isFinite(e.endedAt)) &&
      (e.text === undefined || typeof e.text === "string") &&
      (e.command === undefined || typeof e.command === "string") &&
      (e.exitCode === undefined || Number.isSafeInteger(e.exitCode)) &&
      (e.count === undefined || (Number.isSafeInteger(e.count) && e.count >= 0)) &&
      (e.files === undefined ||
        (Array.isArray(e.files) &&
          e.files.every(
            (f) =>
              isObject(f) &&
              Object.keys(f).every((k) => k === "path" || k === "action") &&
              typeof f.path === "string" &&
              ["add", "update", "delete", "change"].includes(f.action),
          ))) &&
      (e.tasks === undefined ||
        (Array.isArray(e.tasks) &&
          e.tasks.every(
            (t) =>
              isObject(t) &&
              Object.keys(t).every((k) => k === "text" || k === "completed") &&
              typeof t.text === "string" &&
              typeof t.completed === "boolean",
          ))),
  );
}

function appendTrace(log: AgentTraceLog, next: AgentTraceEntry): boolean {
  const trace = log.trace ?? (log.trace = []);
  const index = trace.findIndex((entry) => entry.id === next.id);
  const previous = index >= 0 ? trace[index] : undefined;
  if (previous && previous.state !== "running" && next.state === "running") return false;
  const merged: AgentTraceEntry = {
    ...next,
    startedAt: previous?.startedAt ?? next.startedAt,
    ...(next.state !== "running" && { endedAt: previous?.endedAt ?? next.endedAt }),
  };
  if (previous && JSON.stringify(previous) === JSON.stringify(merged)) return false;
  if (previous) trace[index] = merged;
  else trace.push(merged);
  while (
    trace.length > MAX_ENTRIES ||
    Buffer.byteLength(JSON.stringify(trace), "utf8") > MAX_TRACE_BYTES
  ) {
    const removable = trace.findIndex((item) => item.state !== "running");
    trace.splice(removable < 0 ? 0 : removable, 1);
    log.traceOmitted = (log.traceOmitted ?? 0) + 1;
  }
  return true;
}

/**
 * Redacted projection of ACP session/update notifications. Thought chunks,
 * raw tool input/output, diffs and unknown update kinds are never stored.
 */
export function recordAcpTrace(
  log: AgentTraceLog,
  params: unknown,
  projectDir: string,
  now = Date.now(),
): boolean {
  if (!isObject(params) || !isObject(params.update)) return false;
  const update = params.update;
  if (update.sessionUpdate === "plan") {
    const entries = Array.isArray(update.entries) ? update.entries : [];
    const tasks = entries
      .slice(0, 20)
      .filter((t) => isObject(t) && typeof t.content === "string")
      .map((t) => ({
        text: safeDetail((t as JsonRecord).content, 180),
        completed: (t as JsonRecord).status === "completed",
      }));
    if (!tasks.length) return false;
    return appendTrace(log, {
      id: "acp:plan",
      kind: "plan",
      state: tasks.every((t) => t.completed) ? "finished" : "running",
      startedAt: now,
      ...(tasks.every((t) => t.completed) ? { endedAt: now } : {}),
      label: "任务清单",
      tasks,
      count: entries.length,
    });
  }
  if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update")
    return false;
  const toolCallId =
    typeof update.toolCallId === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(update.toolCallId)
      ? update.toolCallId
      : null;
  if (!toolCallId) return false;
  const status = typeof update.status === "string" ? update.status : "pending";
  const state: AgentTraceState =
    status === "completed"
      ? "finished"
      : status === "failed"
        ? "failed"
        : status === "cancelled"
          ? "interrupted"
          : "running";
  const title = safeDetail(update.title, 160) || "工具调用";
  const kind = typeof update.kind === "string" ? update.kind : "other";
  const locations = Array.isArray(update.locations) ? update.locations : [];
  const files = locations
    .slice(0, 24)
    .filter((l) => isObject(l))
    .map((l) => ({
      path: safePath((l as JsonRecord).path, projectDir),
      action: (kind === "delete" ? "delete" : "change") as "delete" | "change",
    }));
  const traceKind: AgentTraceKind =
    kind === "execute"
      ? "command"
      : kind === "edit" || kind === "delete" || kind === "move"
        ? "files"
        : kind === "search" || kind === "fetch"
          ? "search"
          : "tool";
  return appendTrace(log, {
    id: "acp:tool:" + toolCallId,
    kind: traceKind,
    state,
    startedAt: now,
    ...(state !== "running" ? { endedAt: now } : {}),
    label: traceKind === "command" ? "本机命令" : title,
    ...(traceKind === "command" ? { command: title } : {}),
    ...(files.length ? { files, count: locations.length } : {}),
  });
}

type JsonRecord = Record<string, unknown>;

/** One public message entry for a completed ACP turn (chunks are not stored). */
export function recordAcpMessage(log: AgentTraceLog, text: string, now = Date.now()): boolean {
  const cleaned = text.replace(CONTROL, "").trim();
  if (!cleaned) return false;
  return appendTrace(log, {
    id: "acp:message:" + now + ":" + (log.trace?.length ?? 0),
    kind: "message",
    state: "finished",
    startedAt: now,
    endedAt: now,
    label: "WorkBuddy",
    text: cleaned.length > 12_000 ? cleaned.slice(0, 12_000) + "\n（本条显示已截断）" : cleaned,
  });
}

/** Bounded, redacted record of MoHen-owned WorkBuddy tools. Log retention
 * limits cannot stop an otherwise productive long-running project. */
export function recordWorkBuddyToolTrace(
  log: AgentTraceLog,
  id: string,
  label: string,
  phase: "started" | "finished" | "failed",
  summary?: string,
  now = Date.now(),
): boolean {
  return appendTrace(log, {
    id,
    kind: "tool",
    label: safeDetail(label, 160) || "WorkBuddy 工具",
    state: phase === "started" ? "running" : phase,
    startedAt: now,
    ...(phase !== "started" ? { endedAt: now } : {}),
    ...(summary ? { text: safeDetail(summary, 180) } : {}),
  });
}
