import {
  createProjectTools,
  ProjectToolError,
  type NativeProjectOptions,
} from "./mohenProjectTools.js";
import { createAgentTaskContext, isProjectMutation } from "./mohenAgentExecutionPolicy.js";
import { isObject } from "./mohenWorkBuddyRuntime.js";

type DelegateResult =
  | { status: "success"; output: string }
  | { status: "error"; error: { message: string } };

const reject = (message: string): DelegateResult => ({ status: "error", error: { message } });

/** WorkBuddy's public ACP delegate-tool contract (2.185). The CLI receives
 * only tool definitions, not project paths or an arbitrary terminal. The
 * same validated, transactional tools used by SenseNova do the actual work.
 * Each bridge belongs to one process/turn; no global tool server or port. */
export function createWorkBuddyDelegate({
  projectDir,
  skillPath,
  verify,
  native,
  authorize,
  activity,
}: {
  projectDir: string;
  skillPath: string;
  verify: () => void;
  native: NativeProjectOptions;
  authorize: (name: string, args: Record<string, unknown>) => Promise<boolean>;
  activity?: (label: string, state: "started" | "finished" | "failed", summary?: string) => void;
}) {
  const tools = createProjectTools(projectDir, skillPath, verify, native);
  const definitions = tools.toolSpecs.map((tool) => ({
    id: "mohen_" + tool.name,
    name: "mohen_" + tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
    provider: "mohen_studio",
    category: "project",
    // The MoHen server performs actual approval for mutations and exports.
    requiresApproval: false,
  }));
  const seen = new Set<string>();
  let sessionId: string | undefined;
  let active = false;
  let running = false;
  let compromised = false;
  const denied = (message: string) => {
    compromised = true;
    return reject(message);
  };
  return {
    definitions,
    readCapturedFrame(name: string, maxBytes: number) {
      if (!active || compromised || running || native.signal.aborted) return undefined;
      return tools.readCapturedFrame(name, maxBytes);
    },
    prepareTask() {
      return createAgentTaskContext({
        skillPath,
        verifyProject: verify,
        activity,
        signal: native.signal,
      });
    },
    bind(id: string) {
      if (!id || sessionId) throw new ProjectToolError("WorkBuddy 会话绑定异常。");
      sessionId = id;
      active = true;
    },
    // Host-only session rollover. The transaction, approval checks, replay
    // protection and staged files stay bound to the same MoHen task.
    rebind(previous: string, next: string) {
      if (
        !active ||
        running ||
        compromised ||
        native.signal.aborted ||
        sessionId !== previous ||
        !next ||
        previous === next
      )
        throw new ProjectToolError("WorkBuddy 恢复会话绑定异常。");
      verify();
      sessionId = next;
    },
    async call(raw: unknown): Promise<DelegateResult> {
      if (!active || native.signal.aborted || running || compromised)
        return denied("WorkBuddy 工具调用已停止、重复或并发。");
      if (
        !isObject(raw) ||
        (raw.sessionId !== "" && raw.sessionId !== sessionId) ||
        typeof raw.toolCallId !== "string" ||
        !raw.toolCallId ||
        raw.toolCallId.length > 256 ||
        seen.has(raw.toolCallId) ||
        typeof raw.toolId !== "string" ||
        !isObject(raw.input)
      )
        return denied("WorkBuddy 工具调用不属于当前会话或参数不合法。");
      const definition = definitions.find((item) => item.id === raw.toolId);
      if (!definition) return denied("未经授权的 WorkBuddy 工具。");
      const name = definition.id.slice("mohen_".length);
      const args = raw.input;
      seen.add(raw.toolCallId);
      running = true;
      const label = "WorkBuddy · " + name;
      activity?.(label, "started");
      try {
        verify();
        // Reads within the approved project are safe; all writes and
        // native rendering require an explicit MoHen-side decision.
        const mutating = isProjectMutation(name, args);
        if (mutating && !(await authorize(name, args)))
          return denied("本轮工程修改或导出未获授权。");
        if (!active || native.signal.aborted) return denied("任务已停止。");
        verify();
        const result = await tools.call(name, args);
        if (!active || native.signal.aborted) return denied("任务已停止。");
        verify();
        // The transport can successfully return a native lint/check failure.
        // Reflect the actual exit status in the visible execution trace.
        if (
          name === "run_hyperframes" &&
          isObject(result) &&
          "exitCode" in result &&
          typeof result.exitCode === "number"
        ) {
          activity?.(
            label,
            result.exitCode === 0 ? "finished" : "failed",
            "HyperFrames " + String(args.command) + " · 退出码 " + result.exitCode,
          );
        } else activity?.(label, "finished");
        return {
          status: "success",
          output: typeof result === "string" ? result : JSON.stringify(result),
        };
      } catch (error) {
        const message = error instanceof ProjectToolError ? error.message : "工程工具执行失败。";
        // Surface the same bounded, host-generated diagnostic sent to the model.
        // Never expose unexpected OS errors or raw tool output.
        activity?.(label, "failed", message.slice(0, 360));
        return reject(message);
      } finally {
        running = false;
      }
    },
    rememberVerifiedRevision() {
      if (!active || compromised || running || native.signal.aborted) return false;
      return tools.rememberVerifiedRevision();
    },
    commitVerifiedRevision() {
      if (!active || compromised || running || native.signal.aborted)
        throw new ProjectToolError("WorkBuddy 工程工具未完整结束，未保存草稿。");
      active = false;
      return tools.commitVerifiedRevision();
    },
    commit() {
      if (!active || compromised || running || native.signal.aborted)
        throw new ProjectToolError("WorkBuddy 工程工具未完整结束，未保存草稿。");
      active = false;
      return tools.commit();
    },
    close() {
      active = false;
      tools.close();
    },
  };
}

export type WorkBuddyDelegate = ReturnType<typeof createWorkBuddyDelegate>;
