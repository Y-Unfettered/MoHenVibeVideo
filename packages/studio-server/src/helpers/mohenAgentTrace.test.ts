import { describe, expect, it } from "vitest";
import {
  recordAgentTrace,
  recordWorkBuddyToolTrace,
  interruptOpenTrace,
  validAgentTrace,
  type AgentTraceLog,
} from "./mohenAgentTrace.js";
const project = "/work/video";
const event = (phase: string, item: Record<string, unknown>) => ({ type: phase, item });
describe("MoHen public agent activity trace", () => {
  it("keeps public messages interleaved with actual started and finished tool records", () => {
    const log: AgentTraceLog = {};
    expect(
      recordAgentTrace(
        log,
        event("item.completed", { id: "m1", type: "agent_message", text: "先定位标题。" }),
        project,
        100,
      ),
    ).toBe(true);
    expect(
      recordAgentTrace(
        log,
        event("item.started", {
          id: "c1",
          type: "command_execution",
          command: "Get-Content index.html",
          status: "in_progress",
        }),
        project,
        110,
      ),
    ).toBe(true);
    expect(log.trace?.at(-1)).toMatchObject({
      kind: "command",
      state: "running",
      command: "Get-Content index.html",
    });
    expect(
      recordAgentTrace(
        log,
        event("item.updated", {
          id: "c1",
          type: "command_execution",
          command: "Get-Content index.html",
          status: "in_progress",
          aggregated_output: "private raw output",
        }),
        project,
        120,
      ),
    ).toBe(false);
    recordAgentTrace(
      log,
      event("item.completed", {
        id: "c1",
        type: "command_execution",
        command: "Get-Content index.html",
        status: "completed",
        exit_code: 0,
        aggregated_output: "private raw output",
      }),
      project,
      150,
    );
    recordAgentTrace(
      log,
      event("item.started", {
        id: "f1",
        type: "file_change",
        changes: [{ path: "/work/video/index.html", kind: "update" }],
        status: "in_progress",
      }),
      project,
      160,
    );
    recordAgentTrace(
      log,
      event("item.completed", {
        id: "f1",
        type: "file_change",
        changes: [{ path: "/work/video/index.html", kind: "update" }],
        status: "completed",
      }),
      project,
      170,
    );
    recordAgentTrace(
      log,
      event("item.completed", { id: "m2", type: "agent_message", text: "标题已调整。" }),
      project,
      180,
    );
    expect(log.trace?.map((e) => e.kind)).toEqual(["message", "command", "files", "message"]);
    expect(log.trace?.[1]).toMatchObject({
      state: "finished",
      exitCode: 0,
      startedAt: 110,
      endedAt: 150,
    });
    expect(log.trace?.[2]?.files).toEqual([{ path: "index.html", action: "update" }]);
    expect(JSON.stringify(log)).not.toContain("private raw output");
    expect(validAgentTrace(log)).toBe(true);
  });
  it("drops all reasoning and raw MCP content, hides sensitive commands and external paths", () => {
    const log: AgentTraceLog = {};
    for (const type of ["reasoning", "reasoning_summary", "internal_message", "error"]) {
      expect(
        recordAgentTrace(
          log,
          event("item.completed", {
            id: type,
            type,
            text: "PRIVATE_INTERNAL",
            message: "PRIVATE_INTERNAL",
          }),
          project,
        ),
      ).toBe(false);
    }
    recordAgentTrace(
      log,
      event("item.completed", {
        id: "cmd",
        type: "command_execution",
        command: "curl --header 'Authorization: Bearer abc123' https://example.invalid",
        exit_code: 1,
        aggregated_output: "RAW_TOKEN",
      }),
      project,
    );
    recordAgentTrace(
      log,
      event("item.completed", {
        id: "mcp",
        type: "mcp_tool_call",
        server: "HyperFrames",
        tool: "preview",
        arguments: { secret: "RAW_ARGS" },
        result: { content: ["RAW_RESULT"] },
        status: "completed",
      }),
      project,
    );
    recordAgentTrace(
      log,
      event("item.completed", {
        id: "file",
        type: "file_change",
        changes: [
          { path: "../secret.txt", kind: "update" },
          { path: "/outside/passwords.txt", kind: "delete" },
          { path: "/work/video/assets/logo.svg", kind: "add" },
        ],
        status: "failed",
      }),
      project,
    );
    const text = JSON.stringify(log);
    for (const hidden of [
      "PRIVATE_INTERNAL",
      "abc123",
      "RAW_TOKEN",
      "RAW_ARGS",
      "RAW_RESULT",
      "../secret.txt",
      "/outside/passwords.txt",
    ])
      expect(text).not.toContain(hidden);
    expect(log.trace?.[0]).toMatchObject({
      kind: "command",
      state: "failed",
      command: "（可能含敏感信息，已隐藏）",
      exitCode: 1,
    });
    expect(log.trace?.[1]).toMatchObject({ kind: "tool", label: "HyperFrames / preview" });
    expect(log.trace?.[2]?.files?.[2]?.path).toBe("assets/logo.svg");
    expect(log.trace?.[2]?.state).toBe("failed");
  });
  it("preserves first timestamp, marks pending items interrupted and bounds retained trace", () => {
    const log: AgentTraceLog = {};
    recordAgentTrace(
      log,
      event("item.started", {
        id: "pending",
        type: "command_execution",
        command: "render index.html",
      }),
      project,
      1,
    );
    for (let i = 0; i < 240; i++)
      recordAgentTrace(
        log,
        event("item.completed", {
          id: "command-" + i,
          type: "command_execution",
          command: "inspect scene " + i,
          exit_code: 0,
        }),
        project,
        100 + i,
      );
    expect(log.trace!.length).toBeLessThanOrEqual(200);
    expect(log.traceOmitted).toBeGreaterThan(0);
    interruptOpenTrace(log, 500);
    expect(log.trace?.find((e) => e.id === "item:pending")).toMatchObject({
      state: "interrupted",
      startedAt: 1,
      endedAt: 500,
    });
    expect(validAgentTrace(log)).toBe(true);
    expect(
      validAgentTrace({ trace: [{ ...log.trace![0], rawOutput: "not allowed" }] as any }),
    ).toBe(false);
  });
  it("understands plans and search but never invents tool results", () => {
    const log: AgentTraceLog = {};
    recordAgentTrace(
      log,
      event("item.started", {
        id: "plan",
        type: "todo_list",
        items: [{ text: "定位标题", completed: false }],
      }),
      project,
      1,
    );
    recordAgentTrace(
      log,
      event("item.completed", {
        id: "plan",
        type: "todo_list",
        items: [{ text: "定位标题", completed: true }],
      }),
      project,
      2,
    );
    recordAgentTrace(
      log,
      event("item.completed", {
        id: "search",
        type: "web_search",
        query: "HyperFrames animation",
        results: [{ text: "PRIVATE_RESULT" }],
      }),
      project,
      3,
    );
    expect(log.trace?.[0]).toMatchObject({
      kind: "plan",
      tasks: [{ text: "定位标题", completed: true }],
      startedAt: 1,
      endedAt: 2,
    });
    expect(log.trace?.[1]).toMatchObject({ kind: "search", text: "HyperFrames animation" });
    expect(JSON.stringify(log)).not.toContain("PRIVATE_RESULT");
  });
});

it("retains a bounded valid trace after hundreds of successful WorkBuddy tool calls", () => {
  const log: AgentTraceLog = {};
  for (let i = 0; i < 350; i++) {
    recordWorkBuddyToolTrace(
      log,
      "wb-" + i,
      "WorkBuddy · edit_source",
      "started",
      undefined,
      i * 10,
    );
    recordWorkBuddyToolTrace(
      log,
      "wb-" + i,
      "WorkBuddy · edit_source",
      "finished",
      undefined,
      i * 10 + 1,
    );
  }
  expect(log.trace?.length).toBeLessThanOrEqual(200);
  expect(log.traceOmitted).toBeGreaterThan(0);
  expect(log.trace?.at(-1)).toMatchObject({ id: "wb-349", state: "finished" });
  expect(validAgentTrace(log)).toBe(true);
});
