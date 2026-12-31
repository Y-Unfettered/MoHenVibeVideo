import { describe, expect, it } from "vitest";
import {
  AgentApprovalGate,
  buildApprovalRequest,
  validApprovalDecision,
  validApprovalRequest,
  type AgentApprovalDecision,
} from "./mohenAgentApproval.js";

const projectDir = "/tmp/mohen-project";
const now = Date.parse("2026-12-31T21:40:00.000Z");
const params = (toolCall: Record<string, unknown>) => ({ sessionId: "s1", toolCall });
const allow = (requestId: string, decidedAt = new Date(now).toISOString()): AgentApprovalDecision => ({
  version: 1,
  requestId,
  decision: "allow_once",
  decidedAt,
});

describe("agent approval contract", () => {
  it("builds a safe single-use request with project-relative path and risk", () => {
    const request = buildApprovalRequest({
      provider: "workbuddy",
      projectDir,
      now,
      params: params({
        title: "Edit index.html",
        kind: "edit",
        locations: [{ path: "/tmp/mohen-project/index.html" }],
        rawInput: { secret: "must-not-appear" },
      }),
    });
    expect(request).toMatchObject({
      version: 1,
      provider: "workbuddy",
      tool: { title: "Edit index.html", kind: "edit" },
      path: "index.html",
      outsideProject: false,
      risk: "medium",
      singleUse: true,
    });
    expect(JSON.stringify(request)).not.toContain("must-not-appear");
    expect(validApprovalRequest(request)).toBe(true);
    expect(validApprovalDecision(allow(request.id))).toBe(true);
    expect(validApprovalDecision({ ...allow(request.id), decision: "allow_always" })).toBe(false);
  });

  it("denies by default with no approver, on reject, and on mismatch/invalid decision", () => {
    const gate = new AgentApprovalGate();
    const request = buildApprovalRequest({
      provider: "workbuddy",
      projectDir,
      now,
      params: params({ title: "Read", kind: "read", locations: [{ path: "index.html" }] }),
    });
    expect(gate.evaluate(request, undefined, now)).toEqual({
      allowed: false,
      reason: "no_approver",
    });

    const gate2 = new AgentApprovalGate();
    expect(
      gate2.evaluate(request, { ...allow(request.id), decision: "reject" }, now),
    ).toEqual({ allowed: false, reason: "rejected" });

    const gate3 = new AgentApprovalGate();
    expect(gate3.evaluate(request, allow("other-id"), now)).toEqual({
      allowed: false,
      reason: "mismatch",
    });

    const gate4 = new AgentApprovalGate();
    expect(gate4.evaluate(request, { decision: "allow_always" }, now)).toEqual({
      allowed: false,
      reason: "invalid",
    });
  });

  it("enforces single-use and expiry", () => {
    const gate = new AgentApprovalGate();
    const request = buildApprovalRequest({
      provider: "workbuddy",
      projectDir,
      now,
      ttlMs: 1000,
      params: params({ title: "Edit", kind: "edit", locations: [{ path: "index.html" }] }),
    });
    expect(gate.evaluate(request, allow(request.id), now)).toEqual({
      allowed: true,
      reason: "approved_once",
    });
    expect(gate.evaluate(request, allow(request.id), now)).toEqual({
      allowed: false,
      reason: "reused",
    });

    const expired = buildApprovalRequest({
      provider: "workbuddy",
      projectDir,
      now,
      ttlMs: 1000,
      params: params({ title: "Edit", kind: "edit", locations: [{ path: "index.html" }] }),
    });
    expect(new AgentApprovalGate().evaluate(expired, allow(expired.id), now + 2000)).toEqual({
      allowed: false,
      reason: "expired",
    });
  });

  it("denies high-risk, unknown-kind and outside-project requests even when allowed", () => {
    const execute = buildApprovalRequest({
      provider: "workbuddy",
      projectDir,
      now,
      params: params({ title: "Run command", kind: "execute", locations: [{ path: "index.html" }] }),
    });
    expect(execute.risk).toBe("high");
    expect(new AgentApprovalGate().evaluate(execute, allow(execute.id), now)).toEqual({
      allowed: false,
      reason: "high_risk",
    });

    const unknown = buildApprovalRequest({
      provider: "workbuddy",
      projectDir,
      now,
      params: params({ title: "Mystery", kind: "other" }),
    });
    expect(unknown.risk).toBe("high");

    const outside = buildApprovalRequest({
      provider: "workbuddy",
      projectDir,
      now,
      params: params({
        title: "Edit file",
        kind: "edit",
        locations: [{ path: "/tmp/elsewhere/secret.txt" }],
      }),
    });
    expect(outside).toMatchObject({ outsideProject: true, risk: "high" });
    expect(outside.path).toBeUndefined();
    expect(JSON.stringify(outside)).not.toContain("elsewhere");
    expect(new AgentApprovalGate().evaluate(outside, allow(outside.id), now)).toEqual({
      allowed: false,
      reason: "outside_project",
    });
  });
});
