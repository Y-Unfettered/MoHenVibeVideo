import { MohenAgentApprovalCard } from "./MohenAgentApproval";
import {
  providerSendGate,
  agentProviderLabels,
  resolveSendEffort,
  type AgentApprovalDecision,
} from "./mohenAgentClient";
import { useContext, useEffect, useRef, useState } from "react";
import { ArrowDown, CaretDown, ChatCircleDots } from "@phosphor-icons/react";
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
  type MohenMessage,
} from "./mohenReferences";
import {
  useMohenWorkspaceStatus,
  requestMohenWorkspaceRecovery,
  readMohenWorkspaceRecoveryBackup,
} from "./mohenWorkspacePersistence";
import { matchesMohenChatTarget, projectDisplayName } from "./mohenHomeChatNavigation";
import { MohenProjectTitleContext } from "./MohenWorkspaceNavigation";
import {
  useMohenAgent,
  startAgentRun,
  stopAgentRun,
  runningAgentRun,
  connectSenseNova,
  disconnectSenseNova,
  refreshSenseNova,
} from "./mohenAgentClient";
import {
  MohenMessageActions,
  orderedChatHistory,
  useChatHistoryScroll,
  useChatSendKeys,
} from "./MohenChatInteraction";
import { MohenAgentTimeline } from "./MohenAgentTimeline";
import { useMohenFileWorkspace } from "./MohenFileWorkspace";
import "./mohen-agent.css";
import {
  MohenAgentComposer,
  AgentPermissionDialog,
  useAgentPreferences,
  selectedApproval,
} from "./MohenAgentComposer";
import { hasCloudGrant, grantCloudForProject, cloudConsentRevision } from "./mohenAgentConsent";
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
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [uploading, setUploading] = useState(false);
  const playing = usePlayerStore((s) => s.isPlaying);
  const [workspace, setWorkspace] = useState(() => readMohenWorkspace(projectId));
  const syncStatus = useMohenWorkspaceStatus(projectId);
  const chat = activeMohenChat(workspace);
  const draft = chat.draft ?? "";
  const history = useChatHistoryScroll(chat.id);
  const [sending, setSending] = useState(false);
  const [connectSignal, setConnectSignal] = useState(0);
  const [preferences, setPreferences] = useAgentPreferences();
  const provider = preferences.provider ?? "codex";
  const agent = useMohenAgent(projectId, chat.id, provider);
  const refreshArtifacts = useMohenFileWorkspace()?.refresh;
  const completedArtifactRuns = agent.runs
    .filter((r) => r.state === "completed")
    .map((r) => r.id + ":" + r.finishedAt)
    .join("|");
  useEffect(() => {
    if (completedArtifactRuns) refreshArtifacts?.();
  }, [completedArtifactRuns, refreshArtifacts]);
  const selectedSense =
    provider === "sensenova"
      ? agent.catalog?.models.find(
          (m) =>
            m.selectable !== false &&
            (preferences.model ? m.id === preferences.model : m.isDefault),
        )
      : undefined;
  const approval = selectedApproval(preferences);
  const nativeFullGrant = useRef<{
    project: string;
    chat: string;
    token: string;
    time: number;
  } | null>(null);
  useEffect(() => {
    if (
      approval !== "full" ||
      provider !== "codex" ||
      (nativeFullGrant.current &&
        (nativeFullGrant.current.project !== projectId || nativeFullGrant.current.chat !== chat.id))
    ) {
      nativeFullGrant.current = null;
      void window.mohenDesktopAgentAccess?.revokeFull().catch(() => {});
    }
  }, [approval, provider, projectId, chat.id]);
  const confirmKey =
    projectId +
    "\0" +
    chat.id +
    "\0" +
    preferences.effort +
    "\0" +
    provider +
    "\0" +
    (selectedSense?.id ?? preferences.model) +
    "\0" +
    approval;
  const confirmKeyRef = useRef(confirmKey);
  confirmKeyRef.current = confirmKey;
  const [confirmChat, setConfirmChat] = useState<string | null>(null);
  useEffect(() => {
    setConfirmChat(null);
    setConnectSignal(0);
  }, [confirmKey]);
  const activeRun = agent.runs.find((r) => runningAgentRun(r));
  const ready = providerSendGate(provider, agent.status).allowed;
  const [decidingApprovals, setDecidingApprovals] = useState<ReadonlySet<string>>(new Set());
  const workModel =
    provider === "workbuddy"
      ? agent.catalog?.models.find(
          (m) =>
            m.selectable !== false &&
            (preferences.model ? m.id === preferences.model : m.isDefault),
        )
      : undefined;
  const historyEntries = orderedChatHistory(chat.messages, agent.runs);
  const hasDraft = Boolean(draft.trim() || chat.pending.length || chat.pendingAssets?.length);
  useEffect(() => {
    if (syncStatus !== "loading" && syncStatus !== "conflict" && syncStatus !== "local")
      recordMohenAgentReplies(projectId, chat.id, agent.runs);
  }, [projectId, chat.id, agent.runs, syncStatus]);
  function requestSend() {
    if (confirmChat === confirmKey) return;
    if (!ready) {
      setConnectSignal((v) => v + 1);
      return;
    }
    if (provider === "workbuddy" && !workModel)
      return showToast("请从当前 WorkBuddy 目录选择可用模型。", "info");
    if (provider === "sensenova" && !selectedSense) {
      showToast("请从真实商汤目录选择支持 Responses 的模型。", "info");
      return;
    }
    if (!hasDraft || sending || activeRun) return;
    const allowedCloud =
      provider !== "codex" &&
      !!(selectedSense ?? workModel) &&
      hasCloudGrant(projectId, (selectedSense ?? workModel)!.id, provider);
    if ((provider === "codex" && approval === "confirm") || (provider !== "codex" && !allowedCloud))
      setConfirmChat(confirmKey);
    else void sendAgent(allowedCloud);
  }
  const sendKeys = useChatSendKeys(requestSend);
  async function sendAgent(cloudConsent = false) {
    if (
      sending ||
      activeRun ||
      !ready ||
      !hasDraft ||
      (provider === "workbuddy" && (!workModel || !cloudConsent)) ||
      (provider === "sensenova" && (!cloudConsent || !selectedSense))
    )
      return;
    if (syncStatus === "loading" || syncStatus === "conflict" || syncStatus === "local")
      return showToast("请先解决工程保存问题，再发送给 Agent。", "error");
    const chatId = chat.id;
    const consentRevision = cloudConsentRevision();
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
      if (
        !matchesMohenChatTarget(projectId, chatId, projectIdRef.current) ||
        confirmKeyRef.current !== confirmKey ||
        (provider !== "codex" && consentRevision !== cloudConsentRevision())
      )
        return;
      let fullAccessToken: string | undefined;
      if (provider === "codex" && approval === "full") {
        const cached = nativeFullGrant.current;
        if (
          cached &&
          cached.project === projectId &&
          cached.chat === chatId &&
          Date.now() - cached.time < 25 * 60_000
        )
          fullAccessToken = cached.token;
        else {
          const token = await window.mohenDesktopAgentAccess?.authorizeFull(projectId, chatId);
          if (
            !token ||
            confirmKeyRef.current !== confirmKey ||
            !matchesMohenChatTarget(projectId, chatId, projectIdRef.current)
          )
            return;
          nativeFullGrant.current = { project: projectId, chat: chatId, token, time: Date.now() };
          fullAccessToken = token;
        }
      }
      const run = await startAgentRun(
        projectId,
        chatId,
        crypto.randomUUID(),
        payload.instruction,
        payload,
        provider === "sensenova"
          ? selectedSense?.id
          : (workModel?.id ?? (preferences.model || undefined)),
        resolveSendEffort(provider, agent.catalog, preferences.model, preferences.effort),
        provider,
        cloudConsent,
        provider !== "codex" && approval === "project",
        fullAccessToken,
      );
      if (matchesMohenChatTarget(projectId, chatId, projectIdRef.current)) history.jumpToLatest();
      recordMohenAgentRequest(projectId, chatId, run.id, payload, run.provider);
      await agent.refresh();
    } catch (error) {
      if (approval === "full") nativeFullGrant.current = null;
      showToast(error instanceof Error ? error.message : "发送失败，草稿仍保留。", "error");
    } finally {
      setSending(false);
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

  async function stopAgent() {
    if (!activeRun) return;
    try {
      await stopAgentRun(projectId, chat.id, activeRun.id);
      await agent.refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "停止失败。", "error");
    }
  }
  const setDraft = (value: string) => setMohenChatDraft(projectId, chat.id, value);
  // Editing reuses the current composer and its existing permission/send path.
  // Preserve the original message and any completed project operations.
  function editMessage(message: Pick<MohenMessage, "text" | "references" | "assets">) {
    if (sending || activeRun || syncStatus === "loading" || confirmChat === confirmKey) return;
    if (!matchesMohenChatTarget(projectId, chat.id, projectIdRef.current)) return;
    const next = readMohenWorkspace(projectId);
    const target = activeMohenChat(next);
    if (target.id !== chat.id) return;
    if (
      (target.draft?.trim() || target.pending.length || target.pendingAssets?.length) &&
      !window.confirm("输入框已有未发送的草稿或引用。是否替换为这条历史消息？")
    )
      return;
    target.draft = message.text;
    target.pending = message.references.slice();
    target.pendingAssets = message.assets?.slice() ?? [];
    if (writeMohenWorkspace(projectId, next)) {
      composerRef.current?.focus();
      showToast("已载入历史消息，可编辑后重新发送。原消息保留。", "info");
    }
  }
  const editDisabled =
    sending || Boolean(activeRun) || syncStatus === "loading" || confirmChat === confirmKey;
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
      history.jumpToLatest();
      showToast("指令已保存到本对话，未发送给 AI。", "info");
    }
  }
  function downloadLocalBackup() {
    downloadWorkspaceBackup(serializeMohenWorkspace(readMohenWorkspace(projectId)), false);
  }
  function downloadRecoveryBackup() {
    const json = readMohenWorkspaceRecoveryBackup(projectId);
    if (json) downloadWorkspaceBackup(json, true);
  }
  function downloadWorkspaceBackup(json: string, recovery: boolean) {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download =
      projectId.replace(/[^\p{L}\p{N}_-]+/gu, "-") +
      (recovery ? "-冲突前对话备份.json" : "-对话备份.json");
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
          {syncStatus === "conflict" && (
            <button
              type="button"
              onClick={() => requestMohenWorkspaceRecovery(projectId)}
              title="先验证并保留本窗口的完整副本，再读取磁盘最新对话；不会覆盖项目"
            >
              保留本地副本并同步工程
            </button>
          )}
        </p>
      )}
      {syncStatus === "saved" && readMohenWorkspaceRecoveryBackup(projectId) && (
        <p data-mohen-v121="chat-sync-notice" role="status">
          已保留冲突前的本地对话。
          <button type="button" onClick={downloadRecoveryBackup}>
            导出旧副本
          </button>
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
      <div className="mh-chat-history-region">
        <main className="mohen-history" ref={history.viewportRef} onScroll={history.onScroll}>
          <div className="mh-chat-history-content" ref={history.contentRef}>
            {!chat.messages.length && !agent.runs.length && (
              <div className="mohen-welcome" data-mohen-v121="chat-empty">
                <ChatCircleDots size={24} />
                <b>开始本轮创作</b>
                <p>描述想要调整的内容。可从真实画布右键引用时间和位置，也能上传素材。</p>
                <small>每段对话独立保存，不携带其他对话历史。</small>
              </div>
            )}
            {historyEntries.map((entry) => {
              if (entry.kind === "message") {
                const message = entry.message;
                return (
                  <article
                    className={message.role === "assistant" ? "mohen-agent-response" : undefined}
                    key={message.id}
                  >
                    <small>
                      {message.role === "assistant"
                        ? agentProviderLabels[message.provider ?? "codex"]
                        : "你 · 已记录"}
                    </small>
                    {message.references.map((ref) => (
                      <RefCard key={ref.id} reference={ref} />
                    ))}
                    {message.assets?.map((path) => (
                      <small key={path}>素材 · {path}</small>
                    ))}
                    <p>{message.text}</p>
                    <MohenMessageActions
                      text={message.text}
                      onEdit={message.role !== "assistant" ? () => editMessage(message) : undefined}
                      editDisabled={editDisabled}
                    />
                  </article>
                );
              }
              const run = entry.run;
              const original = chat.messages.find((m) => m.agentRunId === run.id && !m.role);
              return (
                <div className="mohen-agent-turn" key={run.id}>
                  <article>
                    <small>你 · 已发送</small>
                    {original?.references.map((ref) => (
                      <RefCard key={ref.id} reference={ref} />
                    ))}
                    {original?.assets?.map((path) => (
                      <small key={path}>素材 · {path}</small>
                    ))}
                    <p>{run.instruction}</p>
                    <MohenMessageActions
                      text={run.instruction}
                      editDisabled={editDisabled}
                      onEdit={() =>
                        editMessage(
                          original ?? {
                            text: run.instruction,
                            references: [],
                          },
                        )
                      }
                    />
                  </article>
                  <MohenAgentTimeline run={run} />
                </div>
              );
            })}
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
            {provider === "workbuddy" && !ready && (
              <small role="status" className="mohen-agent-error">
                WorkBuddy 暂不可发送 · {agent.status?.message ?? "正在检测登录和项目隔离"}
              </small>
            )}
          </div>
        </main>
        {history.showLatest && (
          <button
            type="button"
            className="mh-chat-jump-latest"
            onClick={history.jumpToLatest}
            aria-label="回到最新消息"
            title="回到最新消息"
          >
            <ArrowDown size={16} />
          </button>
        )}
      </div>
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
          ref={composerRef}
          aria-label="AI 修改指令"
          title="Enter 发送 · Shift + Enter 换行"
          placeholder="给 AI 描述本段要调整的内容…"
          disabled={syncStatus === "loading" || sending}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          {...sendKeys}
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
          status={agent.status}
          providers={agent.providers}
          onConnectSenseNova={async (key) => {
            const result = await connectSenseNova(key);
            await agent.detect();
            return result;
          }}
          onRefreshSenseNova={async () => {
            const result = await refreshSenseNova();
            await agent.detect();
            await agent.refreshCatalog();
            return result;
          }}
          onDisconnectSenseNova={async () => {
            const result = await disconnectSenseNova();
            await agent.detect();
            return result;
          }}
          catalog={agent.catalog}
          preferences={preferences}
          onPreferences={setPreferences}
          uploading={uploading}
          uploadDisabled={uploading || syncStatus === "loading"}
          sendDisabled={sending || (ready && !hasDraft)}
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
        {confirmChat === confirmKey && (
          <AgentPermissionDialog
            provider={provider}
            model={selectedSense?.label ?? workModel?.label}
            remember={provider !== "codex"}
            projectName={projectTitle}
            onClose={() => setConfirmChat(null)}
            onConfirm={(remember) => {
              setConfirmChat(null);
              if (remember && provider !== "codex" && (selectedSense ?? workModel))
                grantCloudForProject(projectId, (selectedSense ?? workModel)!.id, provider);
              void sendAgent(provider === "sensenova" || provider === "workbuddy");
            }}
          />
        )}
      </footer>
    </div>
  );
}
