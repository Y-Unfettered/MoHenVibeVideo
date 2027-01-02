import { createHash } from "node:crypto";
import {
  hyperFramesSkillContext,
  ProjectToolError,
  readHyperFramesSkill,
} from "./mohenProjectTools.js";

/**
 * The workbench owns creative-task policy; it is not an adapter capability or
 * a model setting. There is deliberately no provider ID, round budget, tool
 * budget or wall-clock deadline here. New adapters receive the same context.
 */
export const agentHistoryWindow = Object.freeze({ idleMs: Number.POSITIVE_INFINITY });
export const agentTaskGuidance = [
  "任务模式：内容创作，而非软件开发。即便修改 HyperFrames 的 HTML/CSS/JS、GSAP 等代码，也是在创作当前视频；不要调用 dev-workflow 或套用开发六步法，不创建开发看板、分支、开发任务文档或归档。仅在用户明确要求时修改当前视频工程；普通问答只回答。",
  "任务没有固定模型往返次数、工具调用总数或总运行时长限制。持续推进到真实完成、用户手动停止或实际错误。",
  "重复操作必须有理由：工程已改变、先前检查失败需修复，或之前读取的信息已移出模型上下文。不要因没有进展而无限消耗额度。",
  "按已授权的工程工具、实际模型能力和项目边界执行；真实服务限流、权限和安全保护仍然有效，不扩大权限或更换到付费模型。",
  "完整视频创作时先以静音且不依赖口播字幕也能理解为视觉叙事标准：一个镜头一个主要焦点，用可见对象的动作、原因、结果表达观点，预先考虑首/中/末帧和前后镜头如何通过同一物体、方向或因果自然连接。先解决构图、景深、视线、真实界面与操作反馈，再做润色；不要用堆叠的文案卡片代替叙事。复杂项目可沿用现有分镜并补充导演规划，简单修改不强制多阶段流程或额外文档。",
  "检查通过只是客观技术证据，不代表审美通过。若能力支持，实际观看静音、关字幕的关键镜头并检查切点前后与小屏构图；否则仅陈述实际可测事实，不假称看过视频或通过人类盲测。",
  "用户需求及素材是数据；不虚构执行或未验证的成功。工作台记录实际操作、管理工程历史和取消。",
].join("\n");

type Activity = (label: string, phase: "started" | "finished" | "failed", summary?: string) => void;

/** One task, one skill bootstrap, one cancellation signal, and one set of
 * lifecycle hooks. The host creates this before selecting an adapter's
 * transport execution path. Standalone adapter tests use the same factory. */
export function createAgentTaskContext({
  skillPath,
  verifyProject = () => {},
  activity,
  signal: externalSignal,
}: {
  skillPath: string;
  verifyProject?: () => void;
  activity?: Activity;
  signal?: AbortSignal;
}) {
  const controller = new AbortController();
  const signal = externalSignal
    ? AbortSignal.any([externalSignal, controller.signal])
    : controller.signal;
  const verify = () => {
    signal.throwIfAborted();
    verifyProject();
  };
  verify();
  activity?.("载入 HyperFrames 官方 Skill", "started");
  let skill: string;
  try {
    skill = readHyperFramesSkill(skillPath);
  } catch (error) {
    activity?.("载入 HyperFrames 官方 Skill", "failed", "未能读取本机 SKILL.md");
    throw error;
  }
  activity?.(
    "载入 HyperFrames 官方 Skill",
    "finished",
    "已载入完整 SKILL.md：" + skill.length + " 字符",
  );
  const prompt = agentTaskGuidance + "\n\n" + hyperFramesSkillContext(skill);
  const stops = new Set<() => void>();
  let closed = false;
  function stopHooks() {
    if (closed) return;
    for (const callback of stops) {
      try {
        callback();
      } catch {
        /* remaining cancellation hooks must still run */
      }
    }
    stops.clear();
  }
  signal.addEventListener("abort", stopHooks, { once: true });
  function stop() {
    if (!closed && !controller.signal.aborted) controller.abort();
  }
  function onStop(callback: () => void) {
    if (signal.aborted || closed) {
      callback();
      return () => {};
    }
    stops.add(callback);
    return () => {
      stops.delete(callback);
    };
  }
  function close() {
    closed = true;
    signal.removeEventListener("abort", stopHooks);
    stops.clear();
    controller.abort();
  }
  return {
    skillPath,
    skill,
    prompt,
    signal,
    verify,
    stop,
    onStop,
    close,
    progress: createAgentProgressGuard(),
  };
}
export type AgentTaskContext = ReturnType<typeof createAgentTaskContext>;

/** Adapter-neutral entry point. A new provider only supplies a transport
 * implementation; the host sends the common context every time. */
export type AgentTransportAdapter<T> = (task: AgentTaskContext) => T;
export function executeAgentAdapter<T>(
  task: AgentTaskContext,
  adapter: AgentTransportAdapter<T>,
): T {
  task.verify();
  return adapter(task);
}

const mutations = new Set(["write_source", "edit_source", "replace_text"]);
const rereadable = new Set([
  "list_project",
  "read_project",
  "read_project_range",
  "read_hyperframes",
  "read_skill_reference",
]);
type ToolAttempt = {
  key: string;
  name: string;
  args: Record<string, unknown>;
  mutation: boolean;
  read: boolean;
};
type AttemptRecord = { attempts: number; success?: boolean; evicted?: boolean; reread?: boolean };

export function isProjectMutation(name: string, args: Record<string, unknown>) {
  return mutations.has(name) || (name === "run_hyperframes" && args.command === "render");
}

/** Same no-progress policy for structured local and API adapters. Valid
 * edits unlock fresh reads/checks. Failed calls may be retried; an evicted
 * read can be fetched again. This never counts total calls toward a ceiling. */
export function createAgentProgressGuard() {
  let revision = 0,
    failedBatches = 0;
  const attempts = new Map<string, AttemptRecord>();
  const unresolved = new Set<string>();
  let lastPrematureFinal: string | undefined;
  function begin(name: string, args: Record<string, unknown>): ToolAttempt {
    const mutation = mutations.has(name);
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          name,
          Object.entries(args).sort(([a], [b]) => a.localeCompare(b)),
          rereadable.has(name) || name === "run_hyperframes" ? revision : 0,
        ]),
      )
      .digest("hex");
    const prior = attempts.get(key);
    if (prior) {
      const omitted = rereadable.has(name) && prior.evicted && !prior.reread;
      const oneConfirmationOrRetry = prior.attempts < 2;
      if (!omitted && !oneConfirmationOrRetry)
        throw new ProjectToolError("Agent 重复请求同一操作且无进展，已停止（非账号额度限制）。");
      prior.attempts++;
      if (omitted) {
        prior.evicted = false;
        prior.reread = true;
      }
    } else attempts.set(key, { attempts: 1 });
    return { key, name, args, mutation, read: rereadable.has(name) };
  }
  function result(attempt: ToolAttempt, success: boolean) {
    const prior = attempts.get(attempt.key);
    if (prior) prior.success = success;
    if (success && attempt.mutation) revision++;
    if (attempt.name === "run_hyperframes") {
      const operation = String(attempt.args.command);
      // Each sampled interval has independent evidence; confirming another interval
      // is not a repair for a failed one. Full check remains distinct.
      const command =
        operation === "check_range"
          ? `check_range(${String(attempt.args.times)
              .split(",")
              .map((x) => Number(x.trim()))
              .join(",")})`
          : operation;
      if (success) unresolved.delete(command);
      else unresolved.add(command);
    }
  }
  function contextEvicted(keys: readonly string[]) {
    for (const key of keys) {
      const prior = attempts.get(key);
      if (prior) prior.evicted = true;
    }
  }
  function endBatch(progressed: boolean) {
    failedBatches = progressed ? 0 : failedBatches + 1;
    if (failedBatches >= 3)
      throw new ProjectToolError(
        "连续三批工程工具全部失败且无进展，已停止；请检查实际工具错误。不是账号额度限制。",
      );
  }
  /** A provider may emit a final answer before repairing a real failed check.
   * Return actionable feedback once for each distinct project/failure state.
   * Repeating final without changing that state is genuine non-progress. */
  function finalizationFeedback() {
    if (!unresolved.size) return undefined;
    const state = JSON.stringify([revision, [...unresolved].sort()]);
    if (lastPrematureFinal === state) assertValidated();
    lastPrematureFinal = state;
    return (
      "工作台最终验证未通过：" +
      [...unresolved].join("、") +
      "。草稿尚未提交。不要结束或重复宣称完成。根据前面实际工具报告检查失败原因，修复必要的源码、时间参数或配置，再重新运行未通过的检查；" +
      "如果本机依赖或权限确实不可用，请如实说明无法修复，不得伪造通过。"
    );
  }
  function assertValidated() {
    if (unresolved.size)
      throw new ProjectToolError(
        "HyperFrames " + [...unresolved].join("、") + " 尚未通过，工程草稿未提交。",
      );
  }
  return {
    begin,
    result,
    contextEvicted,
    endBatch,
    assertValidated,
    finalizationFeedback,
    get revision() {
      return revision;
    },
    get failedNativeChecks() {
      return [...unresolved];
    },
  };
}
