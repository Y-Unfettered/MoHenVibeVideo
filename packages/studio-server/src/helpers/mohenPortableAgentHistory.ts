import type { AgentRun } from "./mohenCodexAgent.js";
import { validAgentProvider, validModelSettings } from "./mohenCodexModels.js";
import { interruptOpenTrace, validAgentTrace } from "./mohenAgentTrace.js";

const MAX_HISTORY_BYTES = 48_000_000;
const MAX_RUNS = 250;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const CHAT = /^[a-zA-Z0-9._-]{1,128}$/;
const TERMINAL = new Set(["completed", "failed", "cancelled", "interrupted"]);
const KEYS = new Set([
  "id",
  "chatId",
  "provider",
  "model",
  "reasoningEffort",
  "instruction",
  "createdAt",
  "finishedAt",
  "state",
  "output",
  "activity",
  "error",
  "trace",
  "traceOmitted",
]);
const LABEL = "历史导入（未重新验证）";
const invalid = () => new Error("Invalid portable Agent history");
const text = (v: unknown, n: number) => typeof v === "string" && v.length <= n;
const date = (v: unknown) =>
  typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));

/** A project package contains user-facing terminal transcripts only. Never
 * serialize provider session identifiers, grants, credentials, artifact handles,
 * mutable approval requests or any arbitrary state fields. */
export function exportPortableAgentHistory(runs: AgentRun[]): Buffer | undefined {
  const history = runs
    .filter((run) => TERMINAL.has(run.state))
    .map((run) => ({
      id: run.id,
      chatId: run.chatId,
      provider: run.provider,
      model: run.model,
      reasoningEffort: run.reasoningEffort,
      instruction: run.instruction,
      createdAt: run.createdAt,
      finishedAt: run.finishedAt,
      state: run.state,
      output: run.output,
      activity: run.activity,
      error: run.error,
      trace: run.trace,
      traceOmitted: run.traceOmitted,
    }));
  if (!history.length) return undefined;
  const bytes = Buffer.from(JSON.stringify({ version: 1, runs: history }), "utf8");
  // Validate the same portable form that will be accepted by the importer.
  parsePortableAgentHistory(bytes);
  return bytes;
}

/** Imported transcripts are not executable continuation state. They are never
 * restored as running, never resume a provider session, never authorize a tool,
 * never prove an artifact exists and are visibly distinguished from new runs. */
export function parsePortableAgentHistory(bytes: Buffer): AgentRun[] {
  if (bytes.length > MAX_HISTORY_BYTES) throw invalid();
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw invalid();
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw invalid();
  const value = payload as { version?: unknown; runs?: unknown };
  if (
    Object.keys(value).some((k) => k !== "version" && k !== "runs") ||
    value.version !== 1 ||
    !Array.isArray(value.runs) ||
    value.runs.length > MAX_RUNS
  )
    throw invalid();
  const seen = new Set<string>();
  const result: AgentRun[] = [];
  for (const run of value.runs) {
    if (
      !run ||
      typeof run !== "object" ||
      Array.isArray(run) ||
      Object.keys(run).some((k) => !KEYS.has(k)) ||
      typeof run.id !== "string" ||
      !UUID.test(run.id) ||
      seen.has(run.id) ||
      typeof run.chatId !== "string" ||
      !CHAT.test(run.chatId) ||
      !TERMINAL.has(run.state) ||
      !text(run.instruction, 128_000) ||
      !text(run.output, 64_000) ||
      !text(run.activity, 8_000) ||
      !date(run.createdAt) ||
      (run.finishedAt !== undefined && !date(run.finishedAt)) ||
      (run.error !== undefined && !text(run.error, 8_000)) ||
      (run.provider !== undefined && !validAgentProvider(run.provider)) ||
      !validModelSettings(run, run.provider ?? "codex") ||
      !validAgentTrace(run)
    )
      throw invalid();
    seen.add(run.id);
    const activity = run.activity.startsWith(LABEL) ? run.activity : `${LABEL} · ${run.activity}`;
    // Explicit empty manifest prevents legacy footer inference from binding an
    // imported transcript to any local rendered file. Omit source session/approval.
    const archived = { ...(run as AgentRun), activity, artifactNames: [], documentPaths: [] };
    interruptOpenTrace(archived);
    result.push(archived);
  }
  return result;
}
