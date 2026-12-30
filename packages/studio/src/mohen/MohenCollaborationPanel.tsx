import { useEffect, useRef, useState } from "react";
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
  newMohenChat,
  readMohenWorkspace,
  readStoredMohenWorkspace,
  recordMohenMessage,
  writeMohenWorkspace,
  type MohenAnchorRole,
  type MohenReference,
} from "./mohenReferences";
import { useMohenWorkspaceStatus } from "./mohenWorkspacePersistence";
import { selectLoadedHomeChat, takeHomeChatIntent } from "./mohenHomeChatNavigation";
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
  const { domEditSelection, domEditSelectionRef } = useDomEditSelectionContext();
  const { buildDomSelectionFromTarget, applyDomSelection } = useDomEditActionsContext();
  const { uploadProjectFiles, projectIdRef } = useFileManagerContext();
  const filesRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const playing = usePlayerStore((s) => s.isPlaying);
  const [workspace, setWorkspace] = useState(() => readMohenWorkspace(projectId));
  const syncStatus = useMohenWorkspaceStatus(projectId);
  const [nameDraft, setNameDraft] = useState("");
  const [creating, setCreating] = useState(false);
  const chat = activeMohenChat(workspace);
  const draft = chat.draft ?? "";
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
  useEffect(() => {
    if (syncStatus === "loading" || syncStatus === "saving") return;
    // Defer one turn so a persisted "saved" status from a previous editor mount
    // cannot consume the intent before the current persistence effect sets loading.
    const timer = window.setTimeout(() => {
      const intent = takeHomeChatIntent(projectId);
      if (!intent) return;
      if (syncStatus === "conflict") {
        showToast("工程对话存在保存冲突，请先处理后再切换。", "error");
        return;
      }
      const current = readStoredMohenWorkspace(projectId);
      if (intent.kind === "create") {
        setCreating(true);
        return;
      }
      const selected = current && selectLoadedHomeChat(current, intent.chatId);
      if (!selected) {
        showToast("未找到该对话，请在工程内选择。", "info");
        return;
      }
      if (current?.active !== selected.active) writeMohenWorkspace(projectId, selected);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [projectId, syncStatus, showToast]);
  async function capture(role: MohenAnchorRole) {
    if (playing) return showToast("先暂停播放，再记录准确位置。", "info");
    await waitForPendingDomEditSaves();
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
        showToast("素材已上传并附加到当前对话", "info");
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
    if (
      recordMohenMessage(projectId, draft, {
        composition: activeCompPath ?? "index.html",
        time: usePlayerStore.getState().currentTime,
      })
    ) {
      showToast("已记录本轮指令与原生元素引用。", "info");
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
      showToast("已复制结构化请求，可粘贴给 Codex。", "info");
    } catch {
      showToast("剪贴板不可用。", "error");
    }
  }
  return (
    <div className="mohen-native-chat">
      <header className="mohen-chat-header">
        <div>
          <b>MoHen · 创作协作</b>
          <small>原生 HyperFrames 工作台</small>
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
        <button
          className="mohen-sync-backup"
          onClick={downloadLocalBackup}
          title="导出本地对话与草稿，不覆盖工程文件"
        >
          导出本地对话备份
        </button>
      )}
      <div className="mohen-chat-row">
        <select
          aria-label="项目内对话"
          value={workspace.active}
          onChange={(e) => {
            const next = readMohenWorkspace(projectId);
            next.active = e.target.value;
            writeMohenWorkspace(projectId, next);
          }}
        >
          {workspace.chats.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <button onClick={() => setCreating(!creating)}>＋</button>
      </div>
      {creating && (
        <div className="mohen-chat-row">
          <input
            placeholder="新对话名称"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                newMohenChat(projectId, nameDraft);
                setNameDraft("");
                setCreating(false);
              }
            }}
          />
          <button
            onClick={() => {
              newMohenChat(projectId, nameDraft);
              setNameDraft("");
              setCreating(false);
            }}
          >
            创建
          </button>
        </div>
      )}
      <div className="mohen-scope">
        <small>当前工程 · {activeCompPath ?? "index.html"}</small>
        <strong>{domEditSelection?.label ?? "尚未选中元素"}</strong>
        <small>
          {domEditSelection
            ? `${domEditSelection.sourceFile} · 选中元素`
            : "从真实画布或图层选择元素"}
        </small>
        <div className="mohen-anchor-buttons">
          <button disabled={!domEditSelection || playing} onClick={() => void capture("point")}>
            引用位置
          </button>
          <button disabled={!domEditSelection || playing} onClick={() => void capture("A")}>
            起点 A
          </button>
          <button disabled={!domEditSelection || playing} onClick={() => void capture("B")}>
            终点 B
          </button>
        </div>
      </div>
      <main className="mohen-history">
        {!chat.messages.length && (
          <div className="mohen-welcome">
            <b>先选中，再精修。</b>
            <p>选中画布元素，右键引用当前时间和位置，或上传素材一起讨论。</p>
            <div className="mh-chat-quick">
              <button onClick={() => setDraft("帮我优化这一段画面的布局，使信息更清晰。")}>
                优化画面布局 <span>↗</span>
              </button>
              <button onClick={() => setDraft("根据 A、B 两个运动锚点，设计自然的过渡动效。")}>
                设计运动曲线 <span>↗</span>
              </button>
            </div>
            <small>本地记录 · AI 执行尚未连接</small>
          </div>
        )}
        {chat.messages.map((message) => (
          <article key={message.id}>
            <small>你 · 已记录</small>
            {message.references.map((ref) => (
              <RefCard key={ref.id} reference={ref} />
            ))}
            {message.assets?.map((path) => (
              <small key={path}>素材 · {path}</small>
            ))}
            <p>{message.text}</p>
          </article>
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
          placeholder="描述这一段想怎么改…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="mohen-compose-actions">
          <button
            aria-label="上传素材"
            title="上传素材并附加到对话"
            disabled={uploading}
            onClick={() => filesRef.current?.click()}
          >
            {uploading ? "…" : "＋"}
          </button>
          <input
            ref={filesRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) {
                const files = e.target.files;
                void upload(files);
                e.target.value = "";
              }
            }}
          />
          <button
            title="复制本轮指令与当前对话最近五条历史，不包含其他对话"
            onClick={() => void copyRequest()}
          >
            复制请求
          </button>
          <span>Codex · 待接入</span>
          <button className="mohen-primary" onClick={submit}>
            记录指令 ↑
          </button>
        </div>
      </footer>
    </div>
  );
}
