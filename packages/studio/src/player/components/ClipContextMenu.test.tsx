// @vitest-environment happy-dom
import { act, StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TimelineElement } from "../store/playerStore";
import { ClipContextMenu } from "./ClipContextMenu";
import { pointAnchor } from "../../components/ui/menuPosition";
import type { TimelineClipMenuItem } from "./TimelineTypes";
import { TimelineEditProvider } from "../../contexts/TimelineEditContext";

const shellState = vi.hoisted(() => ({ iframe: null as HTMLIFrameElement | null }));
vi.mock("../../contexts/StudioContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../contexts/StudioContext")>();
  return {
    ...actual,
    useStudioShellContextOptional: () =>
      shellState.iframe ? { previewIframeRef: { current: shellState.iframe } } : null,
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  shellState.iframe = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const element = {
  id: "title",
  tag: "div",
  start: 0,
  duration: 2,
  track: 0,
} as unknown as TimelineElement;

function renderMenu(hostItems: readonly TimelineClipMenuItem[], onClose = vi.fn()) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <ClipContextMenu
        anchor={pointAnchor(10, 10)}
        element={element}
        currentTime={1}
        onClose={onClose}
        onSplit={vi.fn()}
        onDelete={vi.fn()}
        onCopy={() => true}
        hostItems={hostItems}
      />,
    ),
  );
  const items = () =>
    Array.from(document.body.querySelectorAll<HTMLButtonElement>("[role=menuitem]"));
  return { items, unmount: () => act(() => root.unmount()) };
}

describe("ClipContextMenu host items", () => {
  beforeEach(() => void vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel"));
  it("lists the host's items first, with their icon and shortcut, and closes on a pick", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const { items, unmount } = renderMenu(
      [{ id: "ask", label: "Ask", icon: <svg data-testid="ask-icon" />, shortcut: "A", onSelect }],
      onClose,
    );
    expect(items().map((item) => item.textContent)).toEqual(["AskA", "Copy⌘C", "Delete⌫"]);
    expect(items()[0]!.querySelector("[data-testid=ask-icon]")).not.toBeNull();
    act(() => items()[0]!.click());
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
  });

  it.each([
    ["a pointer near the window's bottom", pointAnchor(10, 550), 400],
    ["an anchor element near the window's bottom", { left: 10, top: 540, bottom: 564 }, 390],
  ])("opens the menu, host rows included, above %s by its measured height", (_, anchor, top) => {
    const innerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    const offsetHeight = vi
      .spyOn(HTMLElement.prototype, "offsetHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute("role") === "menu" ? 150 : 0;
      });
    try {
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      const ask = { label: "Ask", onSelect: vi.fn() };
      act(() =>
        root.render(
          <ClipContextMenu
            anchor={anchor}
            element={element}
            currentTime={1}
            onClose={vi.fn()}
            onSplit={vi.fn()}
            onDelete={vi.fn()}
            onCopy={() => true}
            hostItems={[
              { id: "a", ...ask },
              { id: "b", ...ask },
            ]}
          />,
        ),
      );
      // 150 px does not fit below, so its bottom lands on the anchor's top, never over it.
      expect(document.body.querySelector<HTMLElement>("[role=menu]")!.style.top).toBe(`${top}px`);
      act(() => root.unmount());
    } finally {
      offsetHeight.mockRestore();
      if (innerHeight) Object.defineProperty(window, "innerHeight", innerHeight);
    }
  });

  it("keeps a disabled host item inert", () => {
    const onSelect = vi.fn();
    const { items, unmount } = renderMenu([{ id: "ask", label: "Ask", disabled: true, onSelect }]);
    expect(items()[0]!.disabled).toBe(true);
    act(() => items()[0]!.click());
    expect(onSelect).not.toHaveBeenCalled();
    unmount();
  });

  it("names the keys a person on Linux has", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const { items, unmount } = renderMenu([]);
    expect(items().map((item) => item.textContent)).toEqual(["CopyCtrl+C", "DeleteBackspace"]);
    unmount();
  });

  it("shows only Studio's items when the host adds none", () => {
    const { items, unmount } = renderMenu([]);
    expect(items().map((item) => item.textContent)).toEqual(["Copy⌘C", "Delete⌫"]);
    expect(document.body.querySelector("[role=group][aria-label=Host]")).toBeNull();
    unmount();
  });
});

describe("ClipContextMenu tools", () => {
  const video = {
    id: "talk",
    domId: "talk",
    tag: "video",
    start: 0,
    duration: 4,
    track: 0,
    hasAudio: true,
  } as unknown as TimelineElement;

  function menuWith(clipMenuTools: boolean | undefined) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <TimelineEditProvider
          value={{
            onFreezeFrame: vi.fn(),
            onSetElementAttributeQuiet: vi.fn(),
            onLinkEdit: vi.fn(),
            ...(clipMenuTools === undefined ? {} : { clipMenuTools }),
          }}
        >
          <ClipContextMenu
            anchor={pointAnchor(10, 10)}
            element={video}
            currentTime={1}
            onClose={vi.fn()}
            onSplit={vi.fn()}
            onDelete={vi.fn()}
          />
        </TimelineEditProvider>,
      ),
    );
    const labels = () =>
      Array.from(document.body.querySelectorAll("[role=menuitem]")).map((item) => item.textContent);
    return { labels, unmount: () => act(() => root.unmount()) };
  }

  function splitRow(splitShortcut?: string) {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    act(() =>
      root.render(
        <ClipContextMenu
          anchor={pointAnchor(10, 10)}
          element={video}
          currentTime={1}
          onClose={vi.fn()}
          onSplit={vi.fn()}
          onDelete={vi.fn()}
          splitShortcut={splitShortcut}
        />,
      ),
    );
    const row = Array.from(document.body.querySelectorAll("[role=menuitem]")).find((item) =>
      item.textContent?.startsWith("Split"),
    );
    const text = row?.textContent;
    act(() => root.unmount());
    host.remove();
    return text;
  }

  it("hints Split with Studio's own S, or with the key the host binds Split to", () => {
    expect(splitRow()).toBe("Split at 1.00sS");
    expect(splitRow("⌥S")).toBe("Split at 1.00s⌥S");
  });

  it("offers Freeze frame and the attribute tools by default", () => {
    const { labels, unmount } = menuWith(undefined);
    expect(labels().some((label) => label?.startsWith("Freeze frame"))).toBe(true);
    expect(labels().some((label) => label?.startsWith("Look"))).toBe(true);
    expect(labels().some((label) => label?.startsWith("Voice"))).toBe(true);
    unmount();
  });

  it("hides every tool when the host turns them off, keeping Split and Delete", () => {
    const { labels, unmount } = menuWith(false);
    expect(labels().some((label) => label?.startsWith("Freeze frame"))).toBe(false);
    expect(labels().some((label) => label?.startsWith("Look"))).toBe(false);
    expect(labels().some((label) => label?.startsWith("Voice"))).toBe(false);
    expect(labels().some((label) => label?.startsWith("Split"))).toBe(true);
    expect(labels().some((label) => label?.startsWith("Delete"))).toBe(true);
    unmount();
  });
});

/** A clip button that opens the real menu, whose Ask moves the focus the way `focus` says. */
function FocusHost({ focus }: { focus: "existing" | "mounted" }) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  const existing = useRef<HTMLInputElement>(null);
  const ask = () => (focus === "existing" ? existing.current!.focus() : setAsked(true));
  return (
    <>
      <button type="button" data-testid="clip" onClick={() => setOpen(true)} />
      <input ref={existing} data-testid="existing" />
      {asked && <input data-testid="mounted" autoFocus />}
      {open && (
        <ClipContextMenu
          anchor={pointAnchor(10, 10)}
          element={element}
          currentTime={1}
          onClose={() => setOpen(false)}
          onSplit={vi.fn()}
          onDelete={vi.fn()}
          hostItems={[{ id: "ask", label: "Ask", onSelect: ask }]}
        />
      )}
    </>
  );
}

function openFrom(focus: "existing" | "mounted") {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  // StrictMode runs the menu's effect cleanup once while it is still mounted, as Studio's dev build does.
  act(() =>
    root.render(
      <StrictMode>
        <FocusHost focus={focus} />
      </StrictMode>,
    ),
  );
  const clip = document.body.querySelector<HTMLButtonElement>("[data-testid=clip]")!;
  clip.focus();
  act(() => clip.click());
  const menuItem = () => document.body.querySelector<HTMLButtonElement>("[role=menuitem]");
  expect(document.activeElement).toBe(menuItem());
  return { menuItem, unmount: () => act(() => root.unmount()) };
}

const focusedId = () => (document.activeElement as HTMLElement | null)?.dataset.testid;

describe("ClipContextMenu focus on close", () => {
  it.each(["existing", "mounted"] as const)(
    "leaves the focus where a host item put it (%s field)",
    (focus) => {
      const { menuItem, unmount } = openFrom(focus);
      act(() => menuItem()!.click());
      expect(menuItem()).toBeNull();
      expect(focusedId()).toBe(focus);
      unmount();
    },
  );

  it("gives the focus back to the clip when the menu closes without moving it", () => {
    const { menuItem, unmount } = openFrom("existing");
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(menuItem()).toBeNull();
    expect(focusedId()).toBe("clip");
    unmount();
  });
});

describe("ClipContextMenu row fill", () => {
  it("leaves no padding or margin between its rows and the panel edge or a divider", () => {
    renderMenu([{ id: "ask", label: "Ask", onSelect: vi.fn() }]);
    const menu = document.body.querySelector<HTMLElement>("[role=menu]")!;
    const spacing = /(^| )(p|py|pt|pb|m|my|mt|mb)-\d/;
    expect(menu.className).not.toMatch(spacing);
    for (const group of menu.querySelectorAll<HTMLElement>("[role=group]"))
      expect(group.className).not.toMatch(spacing);
  });
});

describe("MoHen clip actions", () => {
  it("localizes and groups host actions while preserving selection and native callbacks", () => {
    const shell = document.createElement("div");
    shell.className = "mohen-edit-shell";
    // The preview can be detached from the workbench; the original click
    // must still drive product-scoped presentation for the body portal.
    shellState.iframe = document.createElement("iframe");
    document.body.append(shell, shellState.iframe);
    const clipTarget = document.createElement("div");
    shell.append(clipTarget);
    vi.spyOn(document, "elementFromPoint").mockReturnValue(clipTarget);
    const onDelete = vi.fn();
    const onSplit = vi.fn();
    const onCopy = vi.fn(() => true);
    const onClose = vi.fn();
    const onPaste = vi.fn(async () => {});
    const onDuplicate = vi.fn(async () => true);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const clip = { ...element, domId: "title", tag: "img", src: "demo.png" } as TimelineElement;
    act(() =>
      root.render(
        <ClipContextMenu
          anchor={pointAnchor(10, 10)}
          element={clip}
          currentTime={1}
          onClose={onClose}
          onSplit={onSplit}
          onDelete={onDelete}
          onCopy={onCopy}
          onPaste={onPaste}
          canPaste={false}
          onDuplicate={onDuplicate}
        />,
      ),
    );
    const menu = document.querySelector("[data-mohen-clip-menu]")!;
    expect(menu.getAttribute("aria-label")).toBe("Clip actions");
    expect(
      menu.querySelector('[aria-label="Time"][data-mohen-group-label="时间编辑"]'),
    ).not.toBeNull();
    expect(
      menu.querySelector('[aria-label="Clipboard"][data-mohen-group-label="复制与粘贴"]'),
    ).not.toBeNull();
    const item = (label: string) =>
      Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((button) =>
        button.textContent?.startsWith(label),
      )!;
    expect(item("粘贴").disabled).toBe(true);
    act(() => item("粘贴").click());
    expect(onPaste).not.toHaveBeenCalled();
    act(() => item("在 1.00 秒处分割").click());
    expect(onSplit).toHaveBeenCalledWith(clip, 1);
    act(() => item("复制").click());
    expect(onCopy).toHaveBeenCalledOnce();
    act(() => item("创建副本").click());
    expect(onDuplicate).toHaveBeenCalledOnce();
    act(() => item("删除").click());
    expect(onDelete).toHaveBeenCalledWith(clip);
    expect(onClose).toHaveBeenCalledTimes(4);
    act(() => root.unmount());
  });
});
