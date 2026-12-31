// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MohenMessageActions,
  orderedChatHistory,
  useChatHistoryScroll,
  useChatSendKeys,
} from "./MohenChatInteraction";

let host: HTMLDivElement, root: Root;
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
function Composer({ send }: { send: () => void }) {
  return <textarea {...useChatSendKeys(send)} />;
}
function History({ id, text }: { id: string; text: string }) {
  const history = useChatHistoryScroll(id);
  return (
    <>
      <main ref={history.viewportRef} onScroll={history.onScroll}>
        <div ref={history.contentRef}>{text}</div>
      </main>
      {history.showLatest && <button onClick={history.jumpToLatest}>Latest</button>}
    </>
  );
}
describe("chat basics", () => {
  it("Enter sends, Shift+Enter and IME confirmation do not, repeated keys do not send", () => {
    const send = vi.fn();
    act(() => root.render(<Composer send={send} />));
    const box = host.querySelector("textarea")!;
    const enter = (init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        ...init,
      });
      act(() => box.dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(enter()).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(enter({ shiftKey: true })).toBe(false);
    expect(enter({ isComposing: true })).toBe(false);
    expect(enter({ repeat: true })).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(enter({ ctrlKey: true })).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("copies the exact message and exposes edit only when allowed", async () => {
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const edit = vi.fn();
    act(() => root.render(<MohenMessageActions text={"line 1\nline 2"} onEdit={edit} />));
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="复制消息"]')!.click(),
    );
    expect(copy).toHaveBeenCalledWith("line 1\nline 2");
    expect(host.textContent).toContain("已复制");
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="编辑消息"]')!.click());
    expect(edit).toHaveBeenCalledTimes(1);
    act(() => root.render(<MohenMessageActions text="assistant" />));
    expect(host.querySelector('[aria-label="编辑消息"]')).toBeNull();
  });
  it("follows streaming growth when pinned, preserves manual scroll, jumps to latest and resets on chat switch", () => {
    act(() => root.render(<History id="a" text="first" />));
    const pane = host.querySelector("main")!;
    let height = 1000;
    Object.defineProperties(pane, {
      scrollHeight: { get: () => height },
      clientHeight: { get: () => 300 },
    });
    act(() => root.render(<History id="a" text="second" />));
    expect(pane.scrollTop).toBe(1000);
    // happy-dom has no browser clamping; emulate the real maximum scroll offset.
    pane.scrollTop = 700;
    act(() => pane.dispatchEvent(new Event("scroll")));
    height = 1200;
    act(() => root.render(<History id="a" text="streaming" />));
    expect(pane.scrollTop).toBe(1200);
    pane.scrollTop = 150;
    act(() => pane.dispatchEvent(new Event("scroll")));
    height = 1500;
    act(() => root.render(<History id="a" text="more streaming" />));
    expect(pane.scrollTop).toBe(150);
    act(() => host.querySelector("button")!.click());
    expect(pane.scrollTop).toBe(1500);
    pane.scrollTop = 20;
    act(() => pane.dispatchEvent(new Event("scroll")));
    act(() => root.render(<History id="b" text="new chat" />));
    expect(pane.scrollTop).toBe(1500);
    expect(host.querySelector("button")).toBeNull();
  });
});

it("keeps messages from different providers and later local messages in chronological order", () => {
  const history = orderedChatHistory(
    [
      { id: "old", text: "old", references: [], createdAt: new Date(1000).toISOString() },
      {
        id: "duplicate",
        text: "already in run",
        references: [],
        agentRunId: "run",
        createdAt: new Date(2000).toISOString(),
      },
      { id: "newest", text: "newest", references: [], createdAt: new Date(3000).toISOString() },
    ],
    [
      {
        id: "run",
        chatId: "main",
        instruction: "sent",
        createdAt: new Date(2000).toISOString(),
        state: "completed",
        activity: "done",
        output: "reply",
      },
    ],
  );
  expect(
    history.map((entry) => (entry.kind === "message" ? entry.message.id : entry.run.id)),
  ).toEqual(["old", "run", "newest"]);
});
