// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MohenAgentTimeline, groupAgentTrace } from "./MohenAgentTimeline";
import type { AgentRun } from "./mohenAgentClient";
import type { AgentTraceEntry } from "@hyperframes/studio-server";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const entries: AgentTraceEntry[] = [
  {
    id: "m1",
    kind: "message",
    state: "finished",
    label: "Codex",
    text: "先查看标题",
    startedAt: 1,
    endedAt: 1,
  },
  {
    id: "c1",
    kind: "command",
    state: "finished",
    label: "本机命令",
    command: "Get-Content index.html",
    startedAt: 2,
    endedAt: 3,
    exitCode: 0,
  },
  {
    id: "f1",
    kind: "files",
    state: "finished",
    label: "文件更改",
    files: [{ path: "index.html", action: "update" }],
    count: 1,
    startedAt: 4,
    endedAt: 5,
  },
  {
    id: "m2",
    kind: "message",
    state: "finished",
    label: "Codex",
    text: "标题已经更新",
    startedAt: 6,
    endedAt: 6,
  },
];
const run: AgentRun = {
  id: "run",
  chatId: "main",
  instruction: "修改标题",
  createdAt: new Date(0).toISOString(),
  finishedAt: new Date(6000).toISOString(),
  state: "completed",
  activity: "回复完成",
  output: "先查看标题\n\n标题已经更新",
  trace: entries,
};
describe("MoHen Agent activity timeline", () => {
  it("groups consecutive actual tools with narrative in order, and leaves final answer outside the fold", () => {
    expect(groupAgentTrace(entries).map((c) => c.kind)).toEqual(["message", "batch", "message"]);
    act(() => root.render(<MohenAgentTimeline run={run} />));
    const outer = host.querySelector<HTMLDetailsElement>(".mh-agent-trace-root")!;
    expect(outer.open).toBe(false);
    expect(host.querySelector(".mh-agent-final-reply")?.textContent).toBe("标题已经更新");
    expect(outer.textContent).toContain("先查看标题");
    expect(outer.querySelector(".mh-agent-trace-batch summary")?.textContent).toContain("1 条命令");
    expect(outer.querySelector(".mh-agent-trace-batch summary")?.textContent).toContain(
      "1 项文件更改",
    );
    expect(outer.querySelectorAll(".mh-agent-trace-step")).toHaveLength(2);
    expect(outer.querySelector(".mh-agent-trace-command")?.textContent).toBe(
      "Get-Content index.html",
    );
    expect(outer.querySelector(".mh-agent-trace-file-list code")?.textContent).toBe("index.html");
    expect(host.querySelector(".mh-agent-trace-meta")?.textContent).toContain("退出码 0");
  });
  it("shows a live pending command and retains an open disclosure after progress updates", () => {
    const live = {
      ...run,
      state: "running" as const,
      finishedAt: undefined,
      activity: "正在执行本机工具…",
      trace: [
        entries[0],
        { ...entries[1], state: "running" as const, endedAt: undefined, exitCode: undefined },
      ],
    };
    act(() => root.render(<MohenAgentTimeline run={live} />));
    const outer = host.querySelector<HTMLDetailsElement>(".mh-agent-trace-root")!;
    expect(outer.open).toBe(true);
    expect(host.querySelector(".mh-agent-batch-running")?.textContent).toContain("1 项进行中");
    const batch = host.querySelector<HTMLDetailsElement>(".mh-agent-trace-batch")!;
    const step = host.querySelector<HTMLDetailsElement>(".mh-agent-trace-step")!;
    batch.open = true;
    step.open = true;
    act(() => root.render(<MohenAgentTimeline run={run} />));
    expect(host.querySelector(".mh-agent-trace-batch")).toBe(batch);
    expect(batch.open).toBe(true);
    expect(step.open).toBe(true);
    expect(host.querySelector(".mh-agent-final-reply")?.textContent).toBe("标题已经更新");
  });
  it("shows a saved SenseNova final reply when only real tools are in its trace", () => {
    const sense: AgentRun = {
      ...run,
      provider: "sensenova",
      output: "已读取 index.html，画面包含标题与数字动画。",
      trace: [
        {
          id: "tool1",
          kind: "tool",
          state: "finished",
          label: "读取工程源码",
          startedAt: 2,
          endedAt: 5,
          text: "已读取 index.html，返回 1270 个字符。",
        },
      ],
    };
    act(() => root.render(<MohenAgentTimeline run={sense} />));
    expect(host.querySelector(".mh-agent-trace-root")).not.toBeNull();
    expect(host.querySelector(".mh-agent-final-reply")?.textContent).toBe(sense.output);
    expect(host.querySelectorAll(".mh-agent-final-reply")).toHaveLength(1);
    expect(host.querySelector(".mh-agent-trace-detail")?.textContent).toContain("返回 1270 个字符");
    expect(host.querySelector(".mh-agent-trace-meta")?.textContent).toContain("3 毫秒");
    expect(host.querySelector(".mh-agent-trace-root")?.textContent).not.toContain(sense.output);
  });
  it("shows a verified partial save as unfinished and preserves the recovery trace", () => {
    const partial: AgentRun = {
      ...run,
      provider: "workbuddy",
      state: "failed",
      partialSaved: true,
      activity: "阶段性版本已保存 · 任务未完成",
      error: "恢复会话后仍无进展；已保存通过原生检查的阶段性版本，任务尚未完成。",
      output: "",
      trace: [
        {
          id: "recovery-1",
          kind: "tool",
          state: "finished",
          label: "WorkBuddy · 恢复模型会话（保留工程草稿）",
          startedAt: 1,
          endedAt: 2,
        },
      ],
    };
    act(() => root.render(<MohenAgentTimeline run={partial} />));
    expect(host.querySelector("[role=status]")?.textContent).toContain("任务未完成");
    expect(host.querySelector("[role=alert]")?.textContent).toContain(
      "已保存通过原生检查的阶段性版本",
    );
    expect(host.querySelector(".mh-agent-trace-root")?.textContent).toContain("恢复模型会话");
    expect(host.querySelector(".mh-agent-final-reply")).toBeNull();
  });
  it("preserves legacy reply without invented execution history", () => {
    act(() => root.render(<MohenAgentTimeline run={{ ...run, trace: undefined }} />));
    expect(host.querySelector(".mh-agent-trace-root")).toBeNull();
    expect([...host.querySelectorAll(".mh-agent-final-reply p")].map((p) => p.textContent)).toEqual(
      run.output.split("\n\n"),
    );
  });
});
