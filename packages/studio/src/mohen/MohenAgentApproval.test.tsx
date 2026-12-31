// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MohenAgentApprovalCard } from "./MohenAgentApproval";
import type { AgentApprovalRequest } from "./mohenAgentClient";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-31T14:00:00.000Z"));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.useRealTimers();
});
const approval = (over: Partial<AgentApprovalRequest> = {}): AgentApprovalRequest => ({
  version: 1,
  id: "a1",
  provider: "workbuddy",
  tool: { title: "Edit index.html", kind: "edit" },
  path: "index.html",
  outsideProject: false,
  risk: "medium",
  binding: { projectId: "one", chatId: "main", runId: "run-1" },
  singleUse: true,
  createdAt: "2026-12-31T14:00:00.000Z",
  expiresAt: "2026-12-31T14:01:00.000Z",
  ...over,
});
function mount(request: AgentApprovalRequest, onDecide = vi.fn()) {
  act(() =>
    root.render(<MohenAgentApprovalCard approval={request} deciding={false} onDecide={onDecide} />),
  );
  return onDecide;
}
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === label,
  );
describe("per-item approval card", () => {
  it("offers allow-once / reject / cancelled and reports the exact decision", () => {
    const decide = mount(approval());
    expect(document.body.textContent).toContain("Edit index.html");
    expect(document.body.textContent).toContain("index.html");
    expect(document.body.textContent).toContain("中风险");
    act(() => button("允许一次")?.click());
    expect(decide).toHaveBeenCalledWith("a1", "allow_once");
    act(() => button("拒绝")?.click());
    expect(decide).toHaveBeenCalledWith("a1", "reject");
    act(() => button("取消")?.click());
    expect(decide).toHaveBeenCalledWith("a1", "cancelled");
    expect(document.body.textContent).not.toContain("始终允许");
  });
  it("keeps allow-once disabled for hard-denied high-risk requests", () => {
    const decide = mount(
      approval({ risk: "high", deniedReason: "shell_or_network", path: undefined }),
    );
    expect(button("允许一次")?.disabled).toBe(true);
    act(() => button("允许一次")?.click());
    expect(decide).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("硬性拒绝");
    expect(button("拒绝")?.disabled).toBe(false);
  });
  it("disables every decision after expiry (expiry means rejection)", () => {
    mount(approval({ expiresAt: "2026-12-31T13:59:59.000Z" }));
    expect(document.body.textContent).toContain("已过期，按拒绝处理");
    expect(button("允许一次")?.disabled).toBe(true);
    expect(button("拒绝")?.disabled).toBe(true);
    expect(button("取消")?.disabled).toBe(true);
  });
});
