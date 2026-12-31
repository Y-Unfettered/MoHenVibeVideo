// @vitest-environment happy-dom

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePlayerStore, type TimelineElement } from "../../player/store/playerStore";
import { useAssetPreviewStore } from "../../utils/assetPreviewStore";
import { AssetCard } from "./AssetCard";
import { AudioRow } from "./AudioRow";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  document.body.innerHTML = "";
  usePlayerStore.getState().reset();
  useAssetPreviewStore.getState().clearPreviewAsset();
  vi.restoreAllMocks();
});

function mount(node: React.ReactElement): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(node);
  });
  return host;
}

function clip(input: Partial<TimelineElement> & { id: string; src: string }): TimelineElement {
  return { tag: "div", start: 0, duration: 5, track: 0, ...input };
}

/** Simulate a drag-free click: pointerdown + pointerup at the same point. */
function clickCard(host: HTMLElement, button = 0): void {
  const card = host.querySelector('[draggable="true"]');
  if (!card) throw new Error("Expected a draggable card root");
  const PointerCtor = (window as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
  act(() => {
    card.dispatchEvent(
      new PointerCtor("pointerdown", { bubbles: true, clientX: 5, clientY: 5, button }),
    );
    card.dispatchEvent(
      new PointerCtor("pointerup", { bubbles: true, clientX: 5, clientY: 5, button }),
    );
  });
}

describe("AssetCard click behavior", () => {
  const cardProps = {
    projectId: "p1",
    onCopy: vi.fn(),
    copyFeedback: null,
  };

  it("clears an open preview overlay when clicking an already-added asset (reveal branch)", () => {
    usePlayerStore.getState().setElements([clip({ id: "img1", src: "assets/logo.png" })]);
    // Preview overlay is open on ANOTHER asset — the reveal must dismiss it,
    // or it stays stuck over the canvas while the timeline reveals the clip.
    useAssetPreviewStore.getState().setPreviewAsset("assets/other.png", "p1");

    const host = mount(<AssetCard {...cardProps} asset="assets/logo.png" used />);
    clickCard(host);

    expect(useAssetPreviewStore.getState().previewAsset).toBeNull();
    expect(usePlayerStore.getState().selectedElementId).toBe("img1");
  });

  it("opens the preview overlay for a not-yet-added asset", () => {
    const host = mount(<AssetCard {...cardProps} asset="assets/logo.png" used={false} />);
    clickCard(host);

    expect(useAssetPreviewStore.getState().previewAsset).toBe("assets/logo.png");
    expect(useAssetPreviewStore.getState().previewProjectId).toBe("p1");
  });
});

describe("AudioRow click behavior", () => {
  const rowProps = {
    projectId: "p1",
    onCopy: vi.fn(),
    copyFeedback: null,
  };

  it("clears an open preview overlay when clicking an already-added audio asset (reveal branch)", () => {
    usePlayerStore
      .getState()
      .setElements([clip({ id: "bgm1", tag: "audio", src: "assets/bgm.mp3" })]);
    useAssetPreviewStore.getState().setPreviewAsset("assets/other.mp3", "p1");

    const host = mount(<AudioRow {...rowProps} asset="assets/bgm.mp3" used />);
    clickCard(host);

    expect(useAssetPreviewStore.getState().previewAsset).toBeNull();
    expect(usePlayerStore.getState().selectedElementId).toBe("bgm1");
  });

  it("opens the preview overlay for a not-yet-added audio asset", () => {
    const host = mount(<AudioRow {...rowProps} asset="assets/bgm.mp3" used={false} />);
    clickCard(host);

    expect(useAssetPreviewStore.getState().previewAsset).toBe("assets/bgm.mp3");
  });

  it("002B: same-stem WAV/MP3 rows are distinguishable by format, title and aria", () => {
    const host = mount(
      <>
        <AudioRow {...rowProps} asset="assets/bgm.wav" used={false} />
        <AudioRow {...rowProps} asset="assets/bgm.mp3" used={false} />
      </>,
    );
    expect(host.textContent).toContain("WAV");
    expect(host.textContent).toContain("MP3");
    expect(host.querySelector('[title="bgm.wav"]')).not.toBeNull();
    expect(host.querySelector('[title="bgm.mp3"]')).not.toBeNull();
    expect(
      host.querySelector('[aria-label="bgm.wav: open, drag to timeline, right-click for actions"]'),
    ).not.toBeNull();
    expect(host.querySelector('button[aria-label="Play preview of bgm.mp3"]')).not.toBeNull();
  });

  it.each([false, true])(
    "keeps the row action separate from its nested play button (used=%s)",
    (used) => {
      usePlayerStore
        .getState()
        .setElements([clip({ id: "bgm1", tag: "audio", src: "assets/bgm.mp3" })]);
      usePlayerStore.getState().setSelectedElementId("other");
      useAssetPreviewStore.getState().setPreviewAsset("assets/other.mp3", "p1");
      const host = mount(<AudioRow {...rowProps} asset="assets/bgm.mp3" used={used} />);
      const button = host.querySelector('button[aria-label="Play preview of bgm.mp3"]');
      if (!button) throw new Error("Expected the inner preview button");
      const PointerCtor =
        (window as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
      act(() => {
        button.dispatchEvent(
          new PointerCtor("pointerdown", { bubbles: true, clientX: 5, clientY: 5, button: 0 }),
        );
        button.dispatchEvent(
          new PointerCtor("pointerup", { bubbles: true, clientX: 5, clientY: 5, button: 0 }),
        );
      });
      // The button's eventual click controls inline playback; its pointer events
      // must not activate the independently clickable row or change selection.
      expect(useAssetPreviewStore.getState().previewAsset).toBe("assets/other.mp3");
      expect(usePlayerStore.getState().selectedElementId).toBe("other");
    },
  );
});

describe("Asset context actions", () => {
  const props = { projectId: "p1", onCopy: vi.fn(), copyFeedback: null };
  function contextClick(host: HTMLElement) {
    const card = host.querySelector('[draggable="true"]')!;
    clickCard(host, 2);
    act(() =>
      card.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 50,
          clientY: 50,
        }),
      ),
    );
  }

  it.each([
    { name: "image", Card: AssetCard, asset: "assets/logo.png" },
    { name: "audio", Card: AudioRow, asset: "assets/demo.mp3" },
  ])("does not open an unused $name preview on a secondary click", ({ Card, asset }) => {
    const host = mount(<Card {...props} asset={asset} used={false} />);
    contextClick(host);
    expect(useAssetPreviewStore.getState().previewAsset).toBeNull();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
  });

  it("does not select a used asset when opening its actions", () => {
    usePlayerStore.getState().setElements([clip({ id: "img1", src: "assets/logo.png" })]);
    usePlayerStore.getState().setSelectedElementId("other");
    const host = mount(<AssetCard {...props} asset="assets/logo.png" used />);
    contextClick(host);
    expect(usePlayerStore.getState().selectedElementId).toBe("other");
  });

  it("escapes the transformed dock container and keeps Add at playhead and Escape", () => {
    const add = vi.fn();
    const host = mount(
      <div style={{ transform: "translateX(80px)", contain: "layout paint" }}>
        <AssetCard {...props} asset="assets/logo.png" used={false} onAddAssetToTimeline={add} />
      </div>,
    );
    contextClick(host);
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.parentElement?.parentElement).toBe(document.body);
    expect(host.contains(menu)).toBe(false);
    const addButton = Array.from(menu.querySelectorAll("button")).find(
      (b) => b.textContent === "Add at playhead",
    )!;
    act(() => addButton.click());
    expect(add).toHaveBeenCalledExactlyOnceWith("assets/logo.png");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    contextClick(host);
    act(() =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});
