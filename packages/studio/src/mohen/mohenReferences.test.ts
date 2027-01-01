// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { startAgentRun } from "./mohenAgentClient";
import {
  activeMohenChat,
  buildMohenRequest,
  setMohenChatDraft,
  parseMohenWorkspace,
  serializeMohenWorkspace,
  writeMohenWorkspace,
  addMohenReference,
  newMohenChat,
  readMohenWorkspace,
  recordMohenMessage,
  type MohenAnchor,
} from "./mohenReferences";

const anchor = (
  role: MohenAnchor["role"],
  seconds: number,
  x: number,
  objectKey = "index.html|card",
): MohenAnchor => ({
  id: role + seconds,
  role,
  objectKey,
  label: "UI 卡片",
  sourceFile: "index.html",
  compositionPath: "index.html",
  domId: "card",
  hfId: null,
  selector: "#card",
  selectorIndex: 0,
  seconds,
  coordinateSpace: { width: 1920, height: 1080, origin: "composition-top-left", unit: "px" },
  bounds: { x: x - 100, y: 100, width: 200, height: 150 },
  center: { x, y: 175 },
  styles: { width: "200px" },
});
describe("MoHen references", () => {
  beforeEach(() => localStorage.clear());
  it("sends Studio's native request using the captured element and time, not the later playhead", async () => {
    const point = {
      ...anchor("point", 3.125, 400),
      tagName: "div",
      selectorIndex: 2,
      sourceFile: "hero.html",
      styles: { opacity: "0.8", backgroundImage: "do-not-forward" },
    };
    addMohenReference("demo", point);
    setMohenChatDraft("demo", "main", "把标题往右移");
    const payload = buildMohenRequest(
      "demo",
      "index.html",
      9,
      activeMohenChat(readMohenWorkspace("demo")),
    )!;
    const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ run: { id: "run" } }),
    );
    vi.stubGlobal("fetch", fetch);
    try {
      await startAgentRun("demo", "main", "run", payload.instruction, payload);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0]!;
      expect(url).toBe("/api/mohen/agent/projects/demo/chats/main");
      const body = JSON.parse(String(init?.body));
      expect(body.instruction).toBe("把标题往右移");
      expect(body.context.references[0].anchors[0].seconds).toBe(3.125);
      const prompt = body.context.elementRequest;
      expect(prompt).toContain("## HyperFrames element edit request v1");
      expect(prompt).toContain("Playback time: 00:03");
      expect(prompt).toContain('Source file: "hero.html"');
      expect(prompt).toContain("Selector index: 2");
      expect(prompt).toContain("Bounds: x=300, y=100, width=200, height=150");
      expect(prompt).toContain('opacity: "0.8"');
      expect(prompt).not.toContain("do-not-forward");
      expect(prompt).toContain("Guardrails:");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("keeps the single-element prompt out of other chats, legacy anchors, pairs and large contexts", () => {
    const current = () =>
      buildMohenRequest("demo", "index.html", 0, activeMohenChat(readMohenWorkspace("demo")));
    const point = { ...anchor("point", 1, 20), tagName: "div" };
    addMohenReference("demo", point);
    expect(current()).toHaveProperty("elementRequest");
    addMohenReference("demo", { ...point, id: "other" });
    expect(current()).not.toHaveProperty("elementRequest");
    newMohenChat("demo", "another");
    setMohenChatDraft("demo", activeMohenChat(readMohenWorkspace("demo")).id, "hello");
    expect(current()).not.toHaveProperty("elementRequest");
    addMohenReference("demo", anchor("point", 1, 20));
    expect(current()).not.toHaveProperty("elementRequest");
    newMohenChat("demo", "motion");
    addMohenReference("demo", { ...point, role: "A" });
    expect(current()).not.toHaveProperty("elementRequest");
    addMohenReference("demo", { ...point, role: "B", seconds: 2 });
    expect(current()?.references[0]?.kind).toBe("motion");
    expect(current()).not.toHaveProperty("elementRequest");
    newMohenChat("demo", "big");
    addMohenReference("demo", { ...point, selector: "a".repeat(61000) });
    expect(current()).not.toHaveProperty("elementRequest");
  });
  it("pairs immutable A/B anchors with correct time and displacement", () => {
    expect(addMohenReference("demo", anchor("A", 1.2, 400)).ok).toBe(true);
    expect(addMohenReference("demo", anchor("B", 2.7, 800)).ok).toBe(true);
    const ref = activeMohenChat(readMohenWorkspace("demo")).pending[0];
    expect(ref.kind).toBe("motion");
    expect(ref.duration).toBe(1.5);
    expect(ref.delta).toEqual({ x: 400, y: 0 });
    expect(ref.anchors.map((x) => x.center.x)).toEqual([400, 800]);
    expect(recordMohenMessage("demo", "缓入缓出")).toBe(true);
    const chat = activeMohenChat(readMohenWorkspace("demo"));
    expect(chat.pending).toHaveLength(0);
    expect(chat.messages[0].references[0].anchors.map((x) => x.center.x)).toEqual([400, 800]);
  });
  it("rejects mismatched objects and backwards time", () => {
    addMohenReference("demo", anchor("A", 2, 400));
    expect(addMohenReference("demo", anchor("B", 1, 800)).ok).toBe(false);
    expect(addMohenReference("demo", anchor("B", 3, 800, "other")).ok).toBe(false);
    expect(activeMohenChat(readMohenWorkspace("demo")).pending).toHaveLength(1);
  });
  it("retains unsent drafts when changing project conversations", () => {
    setMohenChatDraft("demo", "main", "第一段需要调整");
    newMohenChat("demo", "第二段");
    const second = activeMohenChat(readMohenWorkspace("demo"));
    setMohenChatDraft("demo", second.id, "保留第二段草稿");
    const saved = readMohenWorkspace("demo");
    saved.active = "main";
    writeMohenWorkspace("demo", saved);
    expect(activeMohenChat(readMohenWorkspace("demo")).draft).toBe("第一段需要调整");
    recordMohenMessage("demo", "第一段需要调整", { composition: "s01.html", time: 1.25 });
    const workspace = readMohenWorkspace("demo");
    expect(workspace.chats[0].draft).toBe("");
    expect(workspace.chats[1].draft).toBe("保留第二段草稿");
    expect(workspace.chats[0].messages[0].scope).toEqual({ composition: "s01.html", time: 1.25 });
    expect(parseMohenWorkspace(serializeMohenWorkspace(workspace))).toEqual(workspace);
  });
  it("exports a real current request and only bounded active conversation context", () => {
    for (let i = 0; i < 8; i++) recordMohenMessage("demo", "指令 " + i);
    recordMohenMessage("demo", "最后一轮", { composition: "s02.html", time: 3 });
    const latest = buildMohenRequest(
      "demo",
      "index.html",
      0,
      activeMohenChat(readMohenWorkspace("demo")),
    )!;
    expect(latest.instruction).toBe("最后一轮");
    expect(latest.composition).toBe("s02.html");
    expect(latest.time).toBe(3);
    expect(latest.messages).toHaveLength(5);
    expect(latest.omittedMessages).toBe(3);
    newMohenChat("demo", "未提交对话");
    const second = activeMohenChat(readMohenWorkspace("demo"));
    expect(buildMohenRequest("demo", "index.html", 0, second)).toBeNull();
    setMohenChatDraft("demo", second.id, "新镜头");
    const current = buildMohenRequest(
      "demo",
      "s03.html",
      1,
      activeMohenChat(readMohenWorkspace("demo")),
    )!;
    expect(current.instruction).toBe("新镜头");
    expect(current.messages).toEqual([]);
  });
  it("keeps separate projects and separate conversations", () => {
    addMohenReference("demo", anchor("A", 1, 400));
    newMohenChat("demo", "第二段");
    expect(activeMohenChat(readMohenWorkspace("demo")).pending).toHaveLength(0);
    expect(activeMohenChat(readMohenWorkspace("other")).pending).toHaveLength(0);
    expect(readMohenWorkspace("demo").chats[0].pending).toHaveLength(1);
  });
});

describe("MoHen Codex transcript", () => {
  beforeEach(() => localStorage.clear());
  it("records only the target chat, retains newer draft and saves replies idempotently", async () => {
    const { recordMohenAgentRequest, recordMohenAgentReplies } = await import("./mohenReferences");
    setMohenChatDraft("demo", "main", "原始任务");
    const payload = buildMohenRequest(
      "demo",
      "index.html",
      1,
      activeMohenChat(readMohenWorkspace("demo")),
    )!;
    setMohenChatDraft("demo", "main", "新的草稿");
    newMohenChat("demo", "第二段");
    const second = activeMohenChat(readMohenWorkspace("demo"));
    setMohenChatDraft("demo", second.id, "第二段草稿");
    recordMohenAgentRequest("demo", "main", "run1", payload);
    const run = {
      id: "run1",
      instruction: "原始任务",
      state: "completed",
      output: "已经修改",
      createdAt: "2026-12-31T00:00:00Z",
    };
    recordMohenAgentReplies("demo", "main", [run]);
    recordMohenAgentReplies("demo", "main", [run]);
    const ws = readMohenWorkspace("demo");
    expect(ws.chats[0].messages.map((m) => m.text)).toEqual(["原始任务", "已经修改"]);
    expect(ws.chats[0].draft).toBe("新的草稿");
    expect(ws.chats[1].draft).toBe("第二段草稿");
    expect(ws.chats[1].messages).toHaveLength(0);
    expect(parseMohenWorkspace(serializeMohenWorkspace(ws))).toEqual(ws);
  });
  it("records the actual provider on the final assistant message", async () => {
    const { recordMohenAgentReplies } = await import("./mohenReferences");
    setMohenChatDraft("demo", "main", "任务");
    recordMohenAgentReplies("demo", "main", [
      {
        id: "run-wb",
        instruction: "任务",
        state: "completed",
        output: "",
        createdAt: "2026-12-31T00:00:00Z",
        provider: "workbuddy" as const,
      },
    ]);
    const reply = readMohenWorkspace("demo").chats[0].messages.find((m) => m.role === "assistant");
    expect(reply?.provider).toBe("workbuddy");
    expect(reply?.text).toContain("WorkBuddy");
  });
});
