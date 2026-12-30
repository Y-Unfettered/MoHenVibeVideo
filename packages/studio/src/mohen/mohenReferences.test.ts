// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  activeMohenChat,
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
  it("keeps separate projects and separate conversations", () => {
    addMohenReference("demo", anchor("A", 1, 400));
    newMohenChat("demo", "第二段");
    expect(activeMohenChat(readMohenWorkspace("demo")).pending).toHaveLength(0);
    expect(activeMohenChat(readMohenWorkspace("other")).pending).toHaveLength(0);
    expect(readMohenWorkspace("demo").chats[0].pending).toHaveLength(1);
  });
});
