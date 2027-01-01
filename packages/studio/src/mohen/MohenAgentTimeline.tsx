import { useState } from "react";
import {
  CaretRight,
  TerminalWindow,
  FileText,
  Wrench,
  MagnifyingGlass,
  ListChecks,
} from "@phosphor-icons/react";
import type { AgentTraceEntry, AgentTraceKind, AgentTraceState } from "@hyperframes/studio-server";
import { runningAgentRun, type AgentRun } from "./mohenAgentClient";
import "./mohen-agent-trace.css";
import { MohenMessageActions } from "./MohenChatInteraction";
import { MohenAgentMarkdown } from "./MohenAgentMarkdown";
import { MohenArtifactCards } from "./MohenFileWorkspace";

const stepLabel: Record<AgentTraceState, string> = {
  running: "执行中",
  finished: "已结束",
  failed: "失败",
  declined: "已拒绝",
  interrupted: "未完成",
};
const fileAction = { add: "新增", update: "修改", delete: "删除", change: "变更" };
function duration(ms: number) {
  if (!Number.isFinite(ms)) return "";
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 1) return ms < 1 ? "<1 毫秒" : Math.floor(ms) + " 毫秒";
  if (seconds < 60) return seconds + " 秒";
  const minutes = Math.floor(seconds / 60);
  return minutes + " 分" + (seconds % 60 ? " " + (seconds % 60) + " 秒" : "");
}
function TraceIcon({ kind }: { kind: AgentTraceKind }) {
  switch (kind) {
    case "command":
      return <TerminalWindow size={13} />;
    case "files":
      return <FileText size={13} />;
    case "search":
      return <MagnifyingGlass size={13} />;
    case "plan":
      return <ListChecks size={13} />;
    default:
      return <Wrench size={13} />;
  }
}
function stepTitle(step: AgentTraceEntry) {
  if (step.kind === "command")
    return (step.command ?? step.label).replace(/\s+/g, " ").slice(0, 95);
  if (step.kind === "files") return step.label + (step.count ? " · " + step.count + " 个文件" : "");
  if (step.kind === "search") return step.label + (step.text ? " · " + step.text : "");
  return step.label;
}
function TraceStep({ step }: { step: AgentTraceEntry }) {
  return (
    <details className="mh-agent-trace-step" data-kind={step.kind} data-state={step.state}>
      <summary title={stepTitle(step)}>
        <CaretRight className="mh-agent-trace-caret" size={12} />
        <TraceIcon kind={step.kind} />
        <span className="mh-agent-trace-step-title">{stepTitle(step)}</span>
        <span className="mh-agent-trace-status" data-state={step.state}>
          {stepLabel[step.state]}
        </span>
      </summary>
      <div className="mh-agent-trace-detail">
        <div className="mh-agent-trace-meta">
          <span>{step.label}</span>
          {step.endedAt !== undefined && <span>{duration(step.endedAt - step.startedAt)}</span>}
          {step.exitCode !== undefined && <span>退出码 {step.exitCode}</span>}
        </div>
        {step.command && <pre className="mh-agent-trace-command">{step.command}</pre>}
        {!!step.files?.length && (
          <ul className="mh-agent-trace-file-list">
            {step.files.map((file, i) => (
              <li key={i}>
                <span data-action={file.action}>{fileAction[file.action]}</span>
                <code>{file.path}</code>
              </li>
            ))}
          </ul>
        )}
        {step.count !== undefined &&
          step.kind === "files" &&
          step.count > (step.files?.length ?? 0) && (
            <small>另有 {step.count - (step.files?.length ?? 0)} 个文件未展开记录</small>
          )}
        {!!step.tasks?.length && (
          <ul className="mh-agent-trace-file-list">
            {step.tasks.map((task, i) => (
              <li key={i}>
                <span data-action={task.completed ? "add" : "change"}>
                  {task.completed ? "✓" : "○"}
                </span>
                <span>{task.text}</span>
              </li>
            ))}
          </ul>
        )}
        {(step.kind === "search" || step.kind === "tool") && step.text && <p>{step.text}</p>}
        {!step.command &&
          !step.files?.length &&
          !step.tasks?.length &&
          !((step.kind === "search" || step.kind === "tool") && step.text) && (
            <small>仅保留实际工具名称和执行状态，不保存工具输入输出原文。</small>
          )}
      </div>
    </details>
  );
}
function batchLabel(steps: AgentTraceEntry[]) {
  const counts = [
    { count: steps.filter((s) => s.kind === "command").length, label: "条命令" },
    { count: steps.filter((s) => s.kind === "files").length, label: "项文件更改" },
    { count: steps.filter((s) => s.kind === "tool").length, label: "次工具调用" },
    { count: steps.filter((s) => s.kind === "search").length, label: "次网页查询" },
    { count: steps.filter((s) => s.kind === "plan").length, label: "项任务清单" },
  ].filter((c) => c.count);
  const active = steps.filter((s) => s.state === "running").length;
  const failed = steps.filter((s) => s.state === "failed" || s.state === "declined").length;
  return { text: counts.map((c) => c.count + " " + c.label).join(" · "), active, failed };
}
function TraceBatch({ steps }: { steps: AgentTraceEntry[] }) {
  const { text, active, failed } = batchLabel(steps);
  return (
    <details className="mh-agent-trace-batch">
      <summary>
        <CaretRight className="mh-agent-trace-caret" size={13} />
        <TerminalWindow size={14} />
        <span className="mh-agent-batch-label">
          {active
            ? "正在执行"
            : steps.every((s) => s.kind === "command" && s.state === "finished")
              ? "已执行"
              : "已记录"}{" "}
          {text}
        </span>
        {!!active && (
          <span className="mh-agent-batch-running">
            <i /> {active} 项进行中
          </span>
        )}
        {!!failed && (
          <span className="mh-agent-trace-status" data-state="failed">
            {failed} 项失败
          </span>
        )}
      </summary>
      <div className="mh-agent-trace-batch-list">
        {steps.map((step) => (
          <TraceStep key={step.id} step={step} />
        ))}
      </div>
    </details>
  );
}
type Chunk =
  | { kind: "message"; entry: AgentTraceEntry }
  | { kind: "batch"; steps: AgentTraceEntry[] };
export function groupAgentTrace(entries: AgentTraceEntry[]): Chunk[] {
  const chunks: Chunk[] = [];
  for (const entry of entries) {
    if (entry.kind === "message") chunks.push({ kind: "message", entry });
    else {
      const last = chunks.at(-1);
      if (last?.kind === "batch") last.steps.push(entry);
      else chunks.push({ kind: "batch", steps: [entry] });
    }
  }
  return chunks;
}
/** A chronological public activity record, with final reply outside the collapsible execution log. */
export function MohenAgentTimeline({ run }: { run: AgentRun }) {
  const running = runningAgentRun(run);
  const [expanded, setExpanded] = useState(running);
  const entries = Array.isArray(run.trace) ? run.trace : [];
  const last = entries.at(-1);
  // A late checklist or tool completion should not hide the final public reply
  // under the disclosure; on stopped/failed runs, do not promote an old preamble.
  const finalMessage = running
    ? undefined
    : run.state === "completed"
      ? entries
          .slice()
          .reverse()
          .find((entry) => entry.kind === "message")
      : last?.kind === "message"
        ? last
        : undefined;
  // Direct Responses providers persist final public text in run.output, not
  // necessarily a message trace item. Tool traces must never hide that reply.
  const finalText =
    finalMessage?.text ||
    (!running && run.state === "completed" ? run.output : entries.length === 0 ? run.output : "");
  const processEntries = finalMessage ? entries.filter((entry) => entry !== finalMessage) : entries;
  const chunks = groupAgentTrace(processEntries);
  const count = entries.filter((e) => e.kind !== "message").length;
  const start = Date.parse(run.createdAt);
  const elapsed = Number.isFinite(start)
    ? duration((run.finishedAt ? Date.parse(run.finishedAt) : Date.now()) - start)
    : "";
  return (
    <article className="mohen-agent-response mh-agent-timeline">
      <small className="mh-agent-turn-state" role="status">
        {run.provider === "sensenova"
          ? "SenseNova"
          : run.provider === "workbuddy"
            ? "WorkBuddy"
            : "Codex"}{" "}
        · {run.activity}
        {elapsed && chunks.length === 0 && !run.traceOmitted ? " · " + elapsed : ""}
      </small>
      {(chunks.length > 0 || !!run.traceOmitted) && (
        <details
          className="mh-agent-trace-root"
          open={expanded}
          onToggle={(event) => setExpanded(event.currentTarget.open)}
        >
          <summary>
            <CaretRight className="mh-agent-trace-caret" size={14} />
            <span>{running ? "执行过程" : "执行记录"}</span>
            <span className="mh-agent-trace-count">
              {count} 项操作{elapsed ? " · " + elapsed : ""}
            </span>
          </summary>
          <div className="mh-agent-trace-content">
            {!!run.traceOmitted && (
              <small className="mh-agent-trace-truncated">
                早期 {run.traceOmitted} 条记录因长度限制未保留。
              </small>
            )}
            {chunks.map((chunk) =>
              chunk.kind === "message" ? (
                <MohenAgentMarkdown
                  className="mh-agent-trace-narrative"
                  text={chunk.entry.text ?? ""}
                  key={chunk.entry.id}
                />
              ) : (
                <TraceBatch steps={chunk.steps} key={chunk.steps[0].id} />
              ),
            )}
          </div>
        </details>
      )}
      {finalText && <MohenAgentMarkdown className="mh-agent-final-reply" text={finalText} />}
      {(!!run.traceOmitted ||
        entries.some(
          (entry) => entry.kind === "message" && entry.text?.endsWith("（本条显示已截断）"),
        )) && (
        <details className="mh-agent-trace-full-reply">
          <summary>公开回复（已保存）</summary>
          <MohenAgentMarkdown text={run.output} />
        </details>
      )}
      {running && (
        <div className="mohen-agent-running">
          <i />
          正在本机执行
        </div>
      )}
      {run.error && (
        <p role="alert" className="mohen-agent-error">
          {run.error}
        </p>
      )}
      {!running && (
        <MohenArtifactCards
          runId={run.id}
          documentPaths={
            run.state === "completed" ||
            (run.state === "failed" && run.partialSaved === true && run.provider === "workbuddy")
              ? [
                  ...(run.documentPaths ?? []),
                  ...entries
                    .filter((e) => e.kind === "files" && e.state === "finished")
                    .flatMap((e) =>
                      (e.files ?? []).filter((f) => f.action !== "delete").map((f) => f.path),
                    ),
                ]
              : []
          }
        />
      )}
      {!running && finalText && <MohenMessageActions text={finalText} />}
    </article>
  );
}
