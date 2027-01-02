import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentHistoryWindow,
  createAgentTaskContext,
  executeAgentAdapter,
  createAgentProgressGuard,
  isProjectMutation,
} from "./mohenAgentExecutionPolicy.js";
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "mohen-agent-policy-"));
  roots.push(root);
  const skillPath = join(root, "SKILL.md");
  writeFileSync(skillPath, "official fixture skill: define a paused GSAP timeline.");
  return skillPath;
}
describe("provider-independent Agent task context", () => {
  it("a previously unknown adapter uses the identical skill, cancellation, and long task rules without provider registration in policy", async () => {
    const activity = vi.fn();
    const skillPath = fixture();
    const task = createAgentTaskContext({ skillPath, activity });
    const syntheticFutureAdapter = async (ctx: typeof task) => {
      expect(ctx.prompt).toContain("official fixture skill");
      expect(ctx.prompt).toContain("没有固定模型往返次数");
      for (let i = 0; i < 140; i++) {
        ctx.verify();
        const attempt = ctx.progress.begin("write_source", {
          path: "scene-" + i + ".html",
          content: "scene " + i,
        });
        ctx.progress.result(attempt, true);
        ctx.progress.endBatch(true);
      }
      return "finished";
    };
    expect(agentHistoryWindow.idleMs).toBe(Infinity);
    await expect(executeAgentAdapter(task, syntheticFutureAdapter)).resolves.toBe("finished");
    expect(task.progress.revision).toBe(140);
    expect(activity).toHaveBeenCalledTimes(2);
    writeFileSync(skillPath, "changed after starting");
    expect(task.prompt).toContain("official fixture skill");
    expect(task.prompt).not.toContain("changed after starting");
    task.close();
  });
  it("propagates cancellation through the same task signal and registered transport hooks", () => {
    const controller = new AbortController();
    const task = createAgentTaskContext({ skillPath: fixture(), signal: controller.signal });
    const stop = vi.fn();
    task.onStop(stop);
    controller.abort();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(task.signal.aborted).toBe(true);
    expect(() => executeAgentAdapter(task, () => true)).toThrow();
  });
  it("normal completion cleans up without asking the provider to cancel", () => {
    const task = createAgentTaskContext({ skillPath: fixture() });
    const stop = vi.fn();
    task.onStop(stop);
    task.close();
    expect(stop).not.toHaveBeenCalled();
  });
  it("validates project scope before adapter launch", () => {
    let current = true;
    const task = createAgentTaskContext({
      skillPath: fixture(),
      verifyProject() {
        if (!current) throw Error("changed project");
      },
    });
    current = false;
    const adapter = vi.fn();
    expect(() => executeAgentAdapter(task, adapter)).toThrow("changed project");
    expect(adapter).not.toHaveBeenCalled();
    task.close();
  });
});
describe("shared progress guards", () => {
  it("allows repeated validation after each actual edit, and one retry on the same revision", () => {
    const p = createAgentProgressGuard();
    const args = { command: "lint", times: "" };
    const first = p.begin("run_hyperframes", args);
    p.result(first, false);
    const retry = p.begin("run_hyperframes", args);
    p.result(retry, true);
    p.assertValidated();
    expect(() => p.begin("run_hyperframes", args)).toThrow("无进展");
    const edit = p.begin("edit_source", { path: "index.html", before: "a", after: "b" });
    p.result(edit, true);
    const check = p.begin("run_hyperframes", args);
    p.result(check, true);
    expect(p.revision).toBe(1);
  });
  it("returns repair feedback for premature final and only fails unchanged repeated final", () => {
    const p = createAgentProgressGuard();
    const args = { command: "check", times: "" };
    p.result(p.begin("run_hyperframes", args), false);
    expect(p.finalizationFeedback()).toContain("草稿尚未提交");
    expect(() => p.finalizationFeedback()).toThrow("check 尚未通过");
    p.result(p.begin("edit_source", { path: "index.html", before: "a", after: "b" }), true);
    expect(p.finalizationFeedback()).toContain("check");
    p.result(p.begin("run_hyperframes", args), true);
    expect(p.finalizationFeedback()).toBeUndefined();
  });
  it("does not clear a failed interval when a different interval or full check succeeds", () => {
    const p = createAgentProgressGuard();
    p.result(p.begin("run_hyperframes", { command: "check_range", times: "1,2.0" }), false);
    p.result(p.begin("run_hyperframes", { command: "check_range", times: "3,4" }), true);
    p.result(p.begin("run_hyperframes", { command: "check", times: "" }), true);
    expect(p.failedNativeChecks).toEqual(["check_range(1,2)"]);
    expect(p.finalizationFeedback()).toContain("check_range(1,2)");
    p.result(p.begin("edit_source", { path: "index.html", before: "a", after: "b" }), true);
    p.result(p.begin("run_hyperframes", { command: "check_range", times: "1,2" }), true);
    expect(p.failedNativeChecks).toEqual([]);
    p.assertValidated();
  });
  it("permits a reread after context eviction without allowing an endless cycle", () => {
    const p = createAgentProgressGuard(),
      args = { path: "index.html" };
    const first = p.begin("read_project", args);
    p.result(first, true);
    const second = p.begin("read_project", args);
    p.result(second, true);
    p.contextEvicted([first.key]);
    const third = p.begin("read_project", args);
    p.result(third, true);
    p.contextEvicted([third.key]);
    expect(() => p.begin("read_project", args)).toThrow("无进展");
  });
  it("stops actual repeated failure and preserves mutation classification", () => {
    const p = createAgentProgressGuard();
    p.endBatch(false);
    p.endBatch(false);
    expect(() => p.endBatch(false)).toThrow("全部失败");
    expect(isProjectMutation("write_source", {})).toBe(true);
    expect(isProjectMutation("run_hyperframes", { command: "render" })).toBe(true);
    expect(isProjectMutation("run_hyperframes", { command: "lint" })).toBe(false);
  });
});
