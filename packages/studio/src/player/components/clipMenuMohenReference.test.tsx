// @vitest-environment happy-dom
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { captureTimelineClipReference, canReferenceTimelineClip } from "./clipMenuMohenReference";
import { findSelectionElement } from "../../components/editor/previewSelection";
import type { DomEditSelection } from "../../components/editor/domEditing";
import { readMohenWorkspace, writeMohenWorkspace } from "../../mohen/mohenReferences";
import { usePlayerStore, type TimelineElement } from "../store/playerStore";

vi.mock("../../components/editor/previewSelection", () => ({
  findSelectionElement: vi.fn(),
}));
vi.mock("../../components/dock/dockLayoutStore", () => ({
  useDockLayoutStore: { getState: () => ({ activatePanel: vi.fn() }) },
}));

const clip: TimelineElement = {
  id: "clip", key: "clip", tag: "img", domId: "code", hfId: "hf-code",
  sourceFile: "index.html", start: 0, duration: 4, track: 0,
};
const initial = usePlayerStore.getState();
function setup() {
  usePlayerStore.setState({ timelineProjectId: "p", timelineSessionEpoch: 7,
    currentTime: 1.25, isPlaying: false, elements: [clip] });
  const node = document.createElement("img");
  const selection = {
    element: node, hfId: "hf-code", id: "code", label: "Code", tagName: "img",
    sourceFile: "index.html", compositionPath: "index.html",
    boundingBox: { x: 130, y: 290, width: 672, height: 365 }, computedStyles: {},
    inlineStyles: {}, dataAttributes: {}, textFields: [],
  } as unknown as DomEditSelection;
  vi.mocked(findSelectionElement).mockResolvedValue(node);
  const shell = {
    projectId: "p", activeCompPath: "index.html",
    previewIframeRef: { current: document.createElement("iframe") },
    compositionDimensions: { width: 1920, height: 1080 },
    waitForPendingDomEditSaves: vi.fn(async () => {}),
    showToast: vi.fn(),
  };
  const actions = {
    buildDomSelectionForTimelineElement: vi.fn(async () => selection),
    buildDomSelectionFromTarget: vi.fn(async () => selection),
  };
  return { shell, actions, selection };
}
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  usePlayerStore.setState(initial, true);
});
describe("timeline reference entrance", () => {
  it("only offers a time-valid visible non-audio clip while paused", () => {
    expect(canReferenceTimelineClip(clip, 0, false)).toBe(true);
    expect(canReferenceTimelineClip(clip, 4, false)).toBe(false);
    expect(canReferenceTimelineClip(clip, -1, false)).toBe(false);
    expect(canReferenceTimelineClip(clip, 1, true)).toBe(false);
    expect(canReferenceTimelineClip({ ...clip, tag: "audio" }, 1, false)).toBe(false);
    expect(canReferenceTimelineClip({ ...clip, hidden: true }, 1, false)).toBe(false);
  });
  it("uses clicked clip and live bounds rather than a previous selection", async () => {
    const { shell, actions } = setup();
    usePlayerStore.setState({ selectedElementId: "different" });
    expect(await captureTimelineClipReference(clip, shell, actions)).toBe(true);
    expect(actions.buildDomSelectionForTimelineElement).toHaveBeenCalledWith(clip);
    const refs = readMohenWorkspace("p").chats[0].pending;
    expect(refs).toHaveLength(1);
    expect(refs[0].anchors[0]).toMatchObject({
      role: "point", seconds: 1.25, domId: "code", hfId: "hf-code",
      bounds: { x: 130, y: 290, width: 672, height: 365 },
      coordinateSpace: { width: 1920, height: 1080, origin: "composition-top-left", unit: "px" },
    });
  });
  it("does not capture a different element when the native result is stale", async () => {
    const { shell, actions, selection } = setup();
    actions.buildDomSelectionFromTarget.mockResolvedValue({ ...selection, hfId: "different" });
    expect(await captureTimelineClipReference(clip, shell, actions)).toBe(false);
    expect(readMohenWorkspace("p").chats[0].pending).toHaveLength(0);
  });
  it("does not write after the time moves during resolution", async () => {
    const { shell, actions, selection } = setup();
    actions.buildDomSelectionFromTarget.mockImplementation(async () => {
      usePlayerStore.setState({ currentTime: 2 });
      return selection;
    });
    expect(await captureTimelineClipReference(clip, shell, actions)).toBe(false);
    expect(readMohenWorkspace("p").chats[0].pending).toHaveLength(0);
  });
  it("does not write into the wrong conversation after asynchronous selection", async () => {
    const { shell, actions, selection } = setup();
    actions.buildDomSelectionFromTarget.mockImplementation(async () => {
      const workspace = readMohenWorkspace("p");
      workspace.chats.push({ id: "second", name: "Second", pending: [], messages: [] });
      workspace.active = "second";
      writeMohenWorkspace("p", workspace);
      return selection;
    });
    expect(await captureTimelineClipReference(clip, shell, actions)).toBe(false);
    expect(readMohenWorkspace("p").chats.every(c => c.pending.length === 0)).toBe(true);
  });
  it("does not fabricate coordinates for an off-canvas or disappeared clip", async () => {
    const { shell, actions, selection } = setup();
    actions.buildDomSelectionFromTarget.mockResolvedValue({
      ...selection, boundingBox: { x: 2000, y: 0, width: 100, height: 100 },
    });
    expect(await captureTimelineClipReference(clip, shell, actions)).toBe(false);
    usePlayerStore.setState({ elements: [] });
    expect(await captureTimelineClipReference(clip, shell, actions)).toBe(false);
    expect(readMohenWorkspace("p").chats[0].pending).toHaveLength(0);
  });
});
