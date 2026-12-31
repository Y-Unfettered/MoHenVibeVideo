import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Check, Copy, PencilSimple } from "@phosphor-icons/react";
import type { AgentRun } from "./mohenAgentClient";
import type { MohenMessage } from "./mohenReferences";
import "./mohen-chat-interaction.css";

/** Use the same send path as the button, without intercepting IME confirmation
 * or Shift+Enter. Retain Ctrl/Cmd+Enter as an alternative to plain Enter. */
export function useChatSendKeys(onSend: () => void) {
  const composing = useRef(false);
  return {
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: () => {
      composing.current = false;
    },
    onBlur: () => {
      composing.current = false;
    },
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        event.key !== "Enter" ||
        event.shiftKey ||
        event.altKey ||
        composing.current ||
        event.nativeEvent.isComposing ||
        event.nativeEvent.keyCode === 229
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onSend();
    },
  };
}

export function MohenMessageActions({
  text,
  onEdit,
  editDisabled = false,
}: {
  text: string;
  onEdit?: () => void;
  editDisabled?: boolean;
}) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }
  return (
    <div className="mh-message-actions" aria-label="消息操作">
      <button
        type="button"
        title="复制消息"
        aria-label="复制消息"
        onClick={() => void copyMessage()}
      >
        {copyState === "copied" ? <Check size={14} /> : <Copy size={14} />}
      </button>
      {onEdit && (
        <button
          type="button"
          title="编辑消息并重新发送"
          aria-label="编辑消息"
          disabled={editDisabled}
          onClick={onEdit}
        >
          <PencilSimple size={14} />
        </button>
      )}
      {copyState !== "idle" && (
        <span role="status" className="mh-message-action-feedback">
          {copyState === "copied" ? "已复制" : "复制失败"}
        </span>
      )}
    </div>
  );
}

/** Follow the latest message only while the reader is near the bottom. Keep
 * following actual content growth, including streaming text, expanded traces
 * and viewport changes, without rerendering or jumping a history reader. */
export function useChatHistoryScroll(chatId: string) {
  const viewportRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [showLatest, setShowLatest] = useState(false);
  const follow = useCallback(() => {
    const el = viewportRef.current;
    if (el && pinned.current && el.scrollTop !== el.scrollHeight - el.clientHeight)
      el.scrollTop = el.scrollHeight;
  }, []);
  const jumpToLatest = useCallback(() => {
    pinned.current = true;
    setShowLatest(false);
    follow();
  }, [follow]);
  useLayoutEffect(() => {
    jumpToLatest();
  }, [chatId, jumpToLatest]);
  // React message updates are synchronized before paint.
  useLayoutEffect(follow);
  useEffect(() => {
    const observer = new ResizeObserver(follow);
    if (viewportRef.current) observer.observe(viewportRef.current);
    if (contentRef.current) observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [follow]);
  function onScroll() {
    const el = viewportRef.current;
    if (!el) return;
    pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 48;
    setShowLatest(!pinned.current);
  }
  return { viewportRef, contentRef, onScroll, showLatest, jumpToLatest };
}

/** The active provider's live ledger supersedes its saved message pair. Merge
 * its turns with local records and other providers by time, not by provider. */
export function orderedChatHistory(messages: MohenMessage[], runs: AgentRun[]) {
  const runIds = new Set(runs.map((run) => run.id));
  const entries = [
    ...messages
      .filter((message) => !message.agentRunId || !runIds.has(message.agentRunId))
      .map((message) => ({
        kind: "message" as const,
        message,
        time: Date.parse(message.createdAt ?? "") || 0,
      })),
    ...runs.map((run) => ({ kind: "run" as const, run, time: Date.parse(run.createdAt) || 0 })),
  ];
  return entries.sort((a, b) => a.time - b.time);
}
