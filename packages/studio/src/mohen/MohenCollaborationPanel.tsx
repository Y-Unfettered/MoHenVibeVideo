import { useContext, useEffect, useRef, useState } from "react";
import { CaretDown, ChatCircleDots } from "@phosphor-icons/react";
import {
  useFileManagerContext,
  useFileManagerContextOptional,
} from "../contexts/FileManagerContext";
import { useStudioShellContext } from "../contexts/StudioContext";
import { useDomEditActionsContext, useDomEditSelectionContext } from "../contexts/DomEditContext";
import { usePlayerStore } from "../player";
import { findSelectionElement } from "../components/editor/previewSelection";
import {
  activeMohenChat,
  addMohenReference,
  captureMohenPosition,
  buildMohenRequest,
  setMohenChatDraft,
  serializeMohenWorkspace,
  MOHEN_EVENT,
  readMohenWorkspace,
  recordMohenMessage,
  recordMohenAgentRequest,
  recordMohenAgentReplies,
  writeMohenWorkspace,
  type MohenAnchorRole,
  type MohenReference,
} from "./mohenReferences";
import { useMohenWorkspaceStatus } from "./mohenWorkspacePersistence";
import { matchesMohenChatTarget, projectDisplayName } from "./mohenHomeChatNavigation";
import { MohenProjectTitleContext } from "./MohenWorkspaceNavigation";
import {
  useMohenAgent,
  startAgentRun,
  stopAgentRun,
  runningAgentRun,
  providerSendGate,
  resolveSendEffort,
  validAgentModelId,
  type AgentApprovalDecision,
  type AgentProviderId,
} from "./mohenAgentClient";
import { MohenAgentTimeline } from "./MohenAgentTimeline";
import { MohenAgentApprovalCard } from "./MohenAgentApproval";
import "./mohen-agent.css";
import {
  MohenAgentComposer,
  AgentPermissionDialog,
  useAgentPreferences,
} from "./MohenAgentComposer";
import "./mohen-v12-1-chat.css";
import "./mohen.css";

function clock(seconds: number) {
  const whole = Math.floor(seconds);
  return (
    String(Math.floor(whole / 60)).padStart(2, "0") +
    ":" +
    String(whole % 60).padStart(2, "0") +
    "." +
    String(Math.round((seconds - whole) * 1000)).padStart(3, "0")
  );
}

function RefCard({ reference, onRemove }: { reference: MohenReference; onRemove?: () => void }) {
  return (
    <div className="mohen-ref-card">
      <div className="mohen-ref-head">
        <strong>
          {reference.kind === "motion"
            ? "运动 A → B"
            : reference.anchors[0]?.role === "A"
              ? "起点 A"
              : "时间 / 位置"}{" "}
          · {reference.anchors[0]?.label}
        </strong>
        {onRemove && (
          <button aria-label="移除位置引用" onClick={onRemove}>
            ×
          </button>
        )}
      </div>
      {reference.anchors.map((anchor) => (
        <button
          className="mohen-ref-line"
          key={anchor.id}
          title={anchor.sourceFile}
          onClick={() => usePlayerStore.getState().requestSeek(anchor.seconds)}
        >
          <span>
            {anchor.role === "point" ? "" : anchor.role + " "}
            {clock(anchor.seconds)}
          </span>
          <span>
            X {anchor.center.x} / Y {anchor.center.y}
          </span>
        </button>
      ))}
      {reference.kind === "motion" && (
        <small>
          ΔX {reference.delta?.x} · ΔY {reference.delta?.y} · {reference.duration}s
        </small>
      )}
    </div>
  );
}

export function MohenCollaborationPanel() {
  const { projectId } = useStudioShellContext();
  const fileManager = useFileManagerContextOptional();
  // An embedded native EditorShell can be hosted without project-file access.
  // Do not mount the MoHen file-backed workspace in that host; its other panels
  // and native editing controls must remain usable.
  if (!fileManager) {
    return (
      <div role="status" className="px-4 py-3 text-xs text-text-4">
        AI chat requires project file access in this host.
      </div>
    );
  }
  return <MohenPanel key={projectId} />;
}
function MohenPanel() {
  const {
    projectId,
    activeCompPath,
    compositionDimensions,
    showToast,
    waitForPendingDomEditSaves,
    previewIframeRef,
  } = useStudioShellContext();
  const projectTitle = useContext(MohenProjectTitleContext) ?? projectDisplayName(projectId);
  const { domEditSelection, domEditSelectionRef } = useDomEditSelectionContext();
  const { buildDomSelectionFromTarget, applyDomSelection } = useDomEditActionsContext();
  const { uploadProjectFiles, projectIdRef } = useFileManagerContext();
  const filesRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const playing = usePlayerStore((s) => s.isPlaying);
  const [workspace, setWorkspace] = useState(() => readMohenWorkspace(projectId));
  const syncStatus = useMohenWorkspaceStatus(projectId);
  const chat = activeMohenChat(workspace);
  const draft = chat.draft ?? "";
  const [preferences, setPreferences] = useAgentPreferences();
  const agent = useMohenAgent(projectId, chat.id, preferences.provider);
  const [sending, setSending] = useState(false);
  const [connectSignal, setConnectSignal] = useState(0);
  // A send confirmation is bound to the exact chat AND provider it was
  // opened for; switching either invalidates it, so a confirmation can
  // never release a send to a different provider or conversation.
  const [confirmTarget, setConfirmTarget] = useState<{
    chatId: string;
    provider: AgentProviderId;
  } | null>(null);
  const [decidingApprovals, setDecidingApprovals] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    setConfirmTarget(null);
    setConnectSignal(0);
  }, [chat.id, preferences.provider]);
  const activeRun = agent.runs.find((r) => runningAgentRun(r));
  const ready = agent.status?.state === "ready";
  // Discovery/status is not executability: WorkBuddy stays unsendable
  // until the backend confirms execution isolation, even when ready.
  const sendGate = providerSendGate(preferences.provider, agent.status);
  const sendBlockedReason =
    preferences.provider === "workbuddy" && !sendGate.allowed && ready
      ? sendGate.reason
      : preferences.provider === "workbuddy" && agent.status?.state === "unavailable"
        ? `${agent.status.message} 可查看发现的模型目录，但暂不可发送。`
        : undefined;
  const sentIds = new Set(agent.runs.map((r) => r.id));
  const hasDraft = Boolean(draft.trim() || chat.pending.length || chat.pendingAssets?.length);
  useEffect(() => {
    if (syncStatus !== "loading" && syncStatus !== "conflict" && syncStatus !== "local")
      recordMohenAgentReplies(projectId, chat.id, agent.runs);
  }, [projectId, chat.id, agent.runs, syncStatus]);
  function requestSend() {
    if (!sendGate.allowed) {
      // Not connected, or WorkBuddy isolation unconfirmed: explain via
      // the settings card instead of sending (never fall back to Codex).
      setConnectSignal((v) => v + 1);
      return;
    }
    if (!hasDraft || sending || activeRun) return;
    // WorkBuddy always confirms the send itself (per-item tool approval
    // follows during the run); Codex follows the chosen approval mode.
    if (preferences.provider === "workbuddy" || preferences.approval === "confirm")
      setConfirmTarget({ chatId: chat.id, provider: preferences.provider });
    else void sendAgent();
  }
  async function sendAgent() {
    if (sending || activeRun || !sendGate.allowed || !hasDraft) return;
    if (preferences.model && !validAgentModelId(preferences.model))
      return showToast("模型 ID 无效，请在 Agent 设置中修正后再发送。", "error");
    if (syncStatus === "loading" || syncStatus === "conflict" || syncStatus === "local")
      return showToast(
        `请先解决工程保存问题，再发送给 ${preferences.provider === "workbuddy" ? "WorkBuddy" : "Codex"}。`,
        "error",
      );
    const chatId = chat.id;
    const payload = buildMohenRequest(
      projectId,
      activeCompPath ?? "index.html",
      usePlayerStore.getState().currentTime,
      chat,
    );
    if (!payload) return;
    setSending(true);
    try {
      await waitForPendingDomEditSaves();
      if (!matchesMohenChatTarget(projectId, chatId, projectIdRef.current)) return;
      const run = await startAgentRun(
        projectId,
        chatId,
        crypto.randomUUID(),
        payload.instruction,
        payload,
        preferences.model || undefined,
        // Only a tier the selected model's real catalog entry lists is
        // sent (WorkBuddy tiers such as "max" included); anything else
        // falls back to the provider default instead of being invented.
        resolveSendEffort(
          preferences.provider,
          agent.catalog,
          preferences.model,
          preferences.effort,
        ),
        preferences.provider,
      );
      recordMohenAgentRequest(projectId, chatId, run.id, payload);
      await agent.refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "发送失败，草稿仍保留。", "error");
    } finally {
      setSending(false);
    }
  }
  async function stopAgent() {
    if (!activeRun) return;
    try {
      await stopAgentRun(projectId, chat.id, activeRun.id);
      await agent.refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "停止失败。", "error");
    }
  }
  async function decideApproval(approvalId: string, decision: AgentApprovalDecision) {
    setDecidingApprovals((prev) => new Set(prev).add(approvalId));
    try {
      await agent.decideApproval(approvalId, decision);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "审批提交失败，请求仍按拒绝处理。",
        "error",
      );
      await agent.refreshApprovals().catch(() => {});
    } finally {
      setDecidingApprovals((prev) => {
        const next = new Set(prev);
        next.delete(approvalId);
        return next;
      });
    }
  }
  const setDraft = (value: string) => setMohenChatDraft(projectId, chat.id, value);
  const syncLabels = {
    loading: "读取工程…",
    saving: "保存中…",
    saved: "工程已保存",
    local: "仅本地缓存",
    conflict: "保存冲突",
  };
  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<{ project?: string }>).detail?.project === projectId) {
        setWorkspace(readMohenWorkspace(projectId));
      }
    };
    window.addEventListener(MOHEN_EVENT, refresh);
    return () => window.removeEventListener(MOHEN_EVENT, refresh);
  }, [projectId]);
  async function capture(role: MohenAnchorRole) {
    if (syncStatus === "loading") return showToast("工程对话正在读取，请稍后重试。", "info");
    if (playing) return showToast("先暂停播放，再记录准确位置。", "info");
    const targetChat = chat.id;
    const targetIsCurrent = () =>
      matchesMohenChatTarget(projectId, targetChat, projectIdRef.current);
    if (!targetIsCurrent()) return showToast("对话已切换，请重新引用。", "info");
    await waitForPendingDomEditSaves();
    if (!targetIsCurrent()) return showToast("对话已切换，请重新引用。", "info");
    const selection = domEditSelectionRef.current;
    if (!selection) return showToast("请先在画布中选中元素。", "info");
    const time = usePlayerStore.getState().currentTime;
    const found = await findSelectionElement(previewIframeRef.current, selection, activeCompPath);
    const live =
      found &&
      (await buildDomSelectionFromTarget(found, {
        exactTarget: true,
        skipSourceProbe: true,
        previous: selection,
      }));
    if (!targetIsCurrent()) return showToast("对话已切换，请重新引用。", "info");
    if (
      !live ||
      usePlayerStore.getState().isPlaying ||
      usePlayerStore.getState().currentTime !== time
    )
      return showToast("画面正在刷新，请暂停后重新引用。", "info");
    applyDomSelection(live, { revealPanel: false, preserveGroup: true, announce: false });
    const anchor = captureMohenPosition(live, time, compositionDimensions, role);
    const result = addMohenReference(projectId, anchor);
    showToast(result.message, result.ok ? "info" : "error");
  }
  function remove(refId: string) {
    const next = readMohenWorkspace(projectId),
      current = activeMohenChat(next);
    current.pending = current.pending.filter((ref) => ref.id !== refId);
    writeMohenWorkspace(projectId, next);
  }
  async function upload(files: FileList) {
    const chatId = chat.id;
    setUploading(true);
    try {
      const paths = await uploadProjectFiles(Array.from(files), "assets");
      if (projectIdRef.current !== projectId) return;
      const next = readMohenWorkspace(projectId);
      const target = next.chats.find((c) => c.id === chatId);
      if (target && paths.length) {
        target.pendingAssets = [...new Set([...(target.pendingAssets ?? []), ...paths])];
        writeMohenWorkspace(projectId, next);
        showToast(`素材已上传并附加到「${target.name}」`, "info");
      }
    } finally {
      setUploading(false);
    }
  }
  function removeAsset(path: string) {
    const next = readMohenWorkspace(projectId);
    const target = activeMohenChat(next);
    target.pendingAssets = (target.pendingAssets ?? []).filter((p) => p !== path);
    writeMohenWorkspace(projectId, next);
  }
  function submit() {
    if (!matchesMohenChatTarget(projectId, chat.id, projectIdRef.current)) {
      return showToast("对话已切换，请在目标对话中重新记录。", "info");
    }
    if (
      recordMohenMessage(projectId, draft, {
        composition: activeCompPath ?? "index.html",
        time: usePlayerStore.getState().currentTime,
      })
    ) {
      showToast("指令已保存到本对话，未发送给 AI。", "info");
    }
  }
  function downloadLocalBackup() {
    const json = serializeMohenWorkspace(readMohenWorkspace(projectId));
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = projectId.replace(/[^\p{L}\p{N}_-]+/gu, "-") + "-对话备份.json";
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function copyRequest() {
    const payload = buildMohenRequest(
      projectId,
      activeCompPath ?? "index.html",
      usePlayerStore.getState().currentTime,
      chat,
    );
    if (!payload) return showToast("先写一条修改指令或引用元素。", "info");
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      showToast("已复制结构化请求，可粘贴给 WorkBuddy 或其他 Agent。", "info");
    } catch {
      showToast("剪贴板不可用。", "error");
    }
  }
  return (
    <div className="mohen-native-chat" data-mohen-v121="chat">
      <header className="mohen-chat-header">
        <div>
          <b title={chat.name}>{chat.name}</b>
          <small title={projectTitle}>{projectTitle} · 独立对话</small>
        </div>
        <span
          className={syncStatus === "local" || syncStatus === "conflict" ? "mohen-sync-warn" : ""}
          title={
            syncStatus === "conflict"
              ? "工程文件与本地缓存有差异，已保留本地内容，不会覆盖磁盘。"
              : "对话与草稿保存在工程的 mohen-workspace.json 中。"
          }
        >
          {syncLabels[syncStatus]}
        </span>
      </header>
      {(syncStatus === "local" || syncStatus === "conflict") && (
        <p data-mohen-v121="chat-sync-notice" role="status">
          {syncStatus === "conflict"
            ? "工程对话存在保存冲突，已保留本地副本。"
            : "当前内容仅存于本地缓存。"}
          可在手动交接中导出备份。
        </p>
      )}
      <details className="mohen-scope" data-mohen-v121="chat-scope">
        <summary>
          <span>当前上下文 · {activeCompPath ?? "index.html"}</span>
          <CaretDown size={14} />
        </summary>
        <strong>{domEditSelection?.label ?? "尚未选中元素"}</strong>
        <small>
          {domEditSelection
            ? `${domEditSelection.sourceFile} · 选中元素`
            : "从真实画布或图层选择元素"}
        </small>
        <div className="mohen-anchor-buttons">
          <button
            disabled={!domEditSelection || playing || syncStatus === "loading"}
            onClick={() => void capture("point")}
          >
            引用位置
          </button>
          <button
            disabled={!domEditSelection || playing || syncStatus === "loading"}
            onClick={() => void capture("A")}
          >
            起点 A
          </button>
          <button
            disabled={!domEditSelection || playing || syncStatus === "loading"}
            onClick={() => void capture("B")}
          >
            终点 B
          </button>
        </div>
      </details>
      <main className="mohen-history">
        {!chat.messages.length && !agent.runs.length && (
          <div className="mohen-welcome" data-mohen-v121="chat-empty">
            <ChatCircleDots size={24} />
            <b>开始本轮创作</b>
            <p>描述想要调整的内容。可从真实画布右键引用时间和位置，也能上传素材。</p>
            <small>每段对话独立保存，不携带其他对话历史。</small>
          </div>
        )}
        {chat.messages
          .filter((message) => !message.agentRunId || !sentIds.has(message.agentRunId))
          .map((message) => (
            <article
              className={message.role === "assistant" ? "mohen-agent-response" : undefined}
              key={message.id}
            >
              <small>
                {message.role === "assistant"
                  ? message.provider === "workbuddy"
                    ? "WorkBuddy"
                    : "Codex"
                  : "你 · 已记录"}
              </small>
              {message.references.map((ref) => (
                <RefCard key={ref.id} reference={ref} />
              ))}
              {message.assets?.map((path) => (
                <small key={path}>素材 · {path}</small>
              ))}
              <p>{message.text}</p>
            </article>
          ))}
        {agent.runs.map((run) => (
          <div className="mohen-agent-turn" key={run.id}>
            <article>
              <small>你 · 已发送</small>
              {chat.messages
                .find((m) => m.agentRunId === run.id && !m.role)
                ?.references.map((ref) => (
                  <RefCard key={ref.id} reference={ref} />
                ))}
              <p>{run.instruction}</p>
            </article>
            <MohenAgentTimeline run={run} />
          </div>
        ))}
        {agent.error && agent.status?.state === "ready" && (
          <small role="status" className="mohen-agent-error">
            {agent.error}
          </small>
        )}
        {agent.approvals.map((approval) => (
          <MohenAgentApprovalCard
            key={approval.id}
            approval={approval}
            deciding={decidingApprovals.has(approval.id)}
            onDecide={(approvalId, decision) => void decideApproval(approvalId, decision)}
          />
        ))}
      </main>
      <footer className="mohen-compose">
        <div className="mohen-pending">
          {chat.pendingAssets?.map((path) => (
            <div className="mohen-ref-card mohen-ref-head" key={path}>
              <strong title={path}>素材 · {path.split("/").at(-1)}</strong>
              <button title="移除附件引用（保留项目素材）" onClick={() => removeAsset(path)}>
                ×
              </button>
            </div>
          ))}
          {chat.pending.map((ref) => (
            <RefCard key={ref.id} reference={ref} onRemove={() => remove(ref.id)} />
          ))}
        </div>
        <textarea
          aria-label="AI 修改指令"
          placeholder="给 AI 描述本段要调整的内容…"
          disabled={syncStatus === "loading" || sending}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              requestSend();
            }
          }}
        />
        <input
          ref={filesRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) {
              void upload(e.target.files);
              e.target.value = "";
            }
          }}
        />
        <MohenAgentComposer
          key={chat.id}
          providers={agent.providers}
          status={agent.status}
          catalog={agent.catalog}
          preferences={preferences}
          onPreferences={setPreferences}
          uploading={uploading}
          uploadDisabled={uploading || syncStatus === "loading"}
          sendDisabled={sending || (sendGate.allowed && !hasDraft)}
          sendBlockedReason={sendBlockedReason}
          sending={sending}
          running={Boolean(activeRun)}
          stopping={activeRun?.state === "stopping"}
          onUpload={() => filesRef.current?.click()}
          onSend={requestSend}
          onStop={() => void stopAgent()}
          onDetect={async () => {
            await agent.detect();
            await agent.refreshCatalog();
          }}
          onCopy={() => void copyRequest()}
          onRecord={submit}
          onBackup={downloadLocalBackup}
          handoffDisabled={syncStatus === "loading"}
          connectSignal={connectSignal}
        />
        {sendBlockedReason && (
          <p role="status" className="mohen-agent-error">
            {sendBlockedReason}
          </p>
        )}
        {confirmTarget?.chatId === chat.id && confirmTarget.provider === preferences.provider && (
          <AgentPermissionDialog
            provider={confirmTarget.provider}
            chatName={chat.name}
            onClose={() => setConfirmTarget(null)}
            onConfirm={() => {
              setConfirmTarget(null);
              void sendAgent();
            }}
          />
        )}
      </footer>
    </div>
  );
}
