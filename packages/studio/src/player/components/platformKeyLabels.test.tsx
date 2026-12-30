// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LinkedSelectionToggle } from "../../components/LinkedSelectionToggle";
import { SlideshowPanel } from "../../components/panels/SlideshowPanel";
import { BeatStrip } from "./BeatStrip";
import { getShortcutSections } from "./studioShortcuts";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../contexts/FileManagerContext", () => ({
  useFileManagerContext: () => ({ editingFile: null }),
}));
vi.mock("../../contexts/DomEditContext", () => ({
  useDomEditSelectionContext: () => ({ domEditSelection: null }),
}));

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

async function rendered(node: React.ReactElement, read: () => unknown) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(node));
  const value = await read();
  act(() => root.unmount());
  return value;
}

const click = (selector: string) =>
  act(async () => document.querySelector<HTMLElement>(selector)?.click());

const beatTitle = () =>
  rendered(
    <BeatStrip
      beatTimes={[1, 3]}
      beatStrengths={[0.5, 0.5]}
      pps={100}
      renderTimeRange={{ start: 0, end: 4 }}
    />,
    () => document.querySelector<HTMLElement>("[title]")?.title,
  );

const slideshowUndoTitle = () =>
  rendered(
    <SlideshowPanel
      scenes={[{ id: "s1", label: "One", start: 0, duration: 1 }]}
      onPersist={async () => {}}
      onPersistNotes={async () => {}}
    />,
    async () => {
      await click('input[type="checkbox"]');
      return document.querySelector<HTMLElement>('[title^="撤销"]')?.title;
    },
  );

const linkedSelectionLabel = () =>
  rendered(<LinkedSelectionToggle />, async () => {
    act(() => document.querySelector("button")?.focus());
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    return document.querySelector('[role="tooltip"]')?.textContent;
  });

const mouseRows = () =>
  getShortcutSections()
    .flatMap((section) => section.hints)
    .filter((hint) => /单击|拖动|滚动/.test(hint.key))
    .map((hint) => hint.key);

describe.each([
  ["MacIntel", "⌥-单击", "⌘Z", "⇧单击", ["⇧ 拖动", "⌥ 拖动", "⌘ 拖动↕", "⌘ 滚动"]],
  [
    "Linux x86_64",
    "Alt+单击",
    "Ctrl+Z",
    "Shift+单击",
    ["Shift+拖动", "Alt+拖动", "Ctrl+拖动↕", "Ctrl+滚动"],
  ],
  [
    "Win32",
    "Alt+单击",
    "Ctrl+Z",
    "Shift+单击",
    ["Shift+拖动", "Alt+拖动", "Ctrl+拖动↕", "Ctrl+滚动"],
  ],
])("key labels on %s", (platform, altClick, undo, shiftClick, [shift, alt, mod, scroll]) => {
  it("names the keys that platform has", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    expect(await beatTitle()).toBe(`拖动以移动 · ${altClick}删除`);
    expect(await slideshowUndoTitle()).toBe(`撤销上次幻灯片编辑（${undo}）`);
    expect(await linkedSelectionLabel()).toBe(
      `关联选择已开：点击同时选中两半（${altClick} 只选一个）`,
    );
    expect(mouseRows()).toEqual([
      shiftClick,
      ...["拖动", "滚动", shift, alt, mod, scroll],
      ...["拖动", alt, shift, "拖动边缘", "拖动中心"],
    ]);
  });
});
