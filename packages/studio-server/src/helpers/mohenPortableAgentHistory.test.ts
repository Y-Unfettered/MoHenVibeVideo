import { describe, expect, it } from "vitest";
import type { AgentRun } from "./mohenCodexAgent.js";
import {
  exportPortableAgentHistory,
  parsePortableAgentHistory,
} from "./mohenPortableAgentHistory.js";

const run: AgentRun = {
  id: "12345678-1234-1234-1234-123456789abc",
  chatId: "main",
  provider: "workbuddy",
  model: "deepseek-v4.1-flash",
  instruction: "make a circle",
  output: "finished",
  activity: "completed",
  state: "completed",
  createdAt: "2027-01-01T00:00:00.000Z",
  finishedAt: "2027-01-01T00:02:00.000Z",
  trace: [
    { id: "tool1", kind: "tool", state: "finished", startedAt: 1, endedAt: 2, label: "check" },
  ],
  sessionId: "provider-session-123",
  fullAccess: true,
  partialSaved: true,
  artifactNames: ["source-agent.mp4"],
  documentPaths: ["docs/plan.md"],
};
function payload(raw: unknown) {
  return Buffer.from(JSON.stringify({ version: 1, runs: [raw] }));
}

describe("portable Agent transcripts", () => {
  it("round trips terminal transcripts without restoring access, session or local artifacts", () => {
    const bytes = exportPortableAgentHistory([
      run,
      { ...run, id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", state: "running" },
    ])!;
    expect(bytes.toString()).not.toContain("provider-session");
    expect(bytes.toString()).not.toContain("fullAccess");
    expect(bytes.toString()).not.toContain("artifactNames");
    expect(bytes.toString()).not.toContain("partialSaved");
    const imported = parsePortableAgentHistory(bytes);
    expect(imported).toHaveLength(1);
    expect(imported[0]).toMatchObject({
      id: run.id,
      state: "completed",
      instruction: run.instruction,
      output: run.output,
      trace: run.trace,
      artifactNames: [],
      documentPaths: [],
    });
    expect(imported[0]!.activity).toContain("未重新验证");
    expect(imported[0]!.sessionId).toBeUndefined();
  });
  it("rejects live runs, active provider fields, fake artifact manifests and duplicate IDs", () => {
    const clean = JSON.parse(exportPortableAgentHistory([run])!.toString()).runs[0];
    for (const malicious of [
      { ...clean, state: "running" },
      { ...clean, sessionId: "resume-old" },
      { ...clean, fullAccess: true },
      { ...clean, artifactNames: ["someone_else.mp4"] },
      { ...clean, credential: "no" },
      { ...clean, trace: [{ ...clean.trace[0], rawInput: "no" }] },
    ]) {
      expect(() => parsePortableAgentHistory(payload(malicious))).toThrow();
    }
    expect(() =>
      parsePortableAgentHistory(Buffer.from(JSON.stringify({ version: 1, runs: [clean, clean] }))),
    ).toThrow();
  });
});
