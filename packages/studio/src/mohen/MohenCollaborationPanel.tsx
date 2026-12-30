import { useEffect, useRef, useState } from "react";
import { useFileManagerContext } from "../contexts/FileManagerContext";
import { useStudioShellContext } from "../contexts/StudioContext";
import { useDomEditActionsContext, useDomEditSelectionContext } from "../contexts/DomEditContext";
import { usePlayerStore } from "../player";
import { findSelectionElement } from "../components/editor/previewSelection";
import {
  activeMohenChat,
  addMohenReference,
  captureMohenPosition,
  MOHEN_EVENT,
  newMohenChat,
  readMohenWorkspace,
  recordMohenMessage,
  writeMohenWorkspace,
  type MohenAnchorRole,
  type MohenReference,
} from "./mohenReferences";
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
  const [draft, setDraft] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [creating, setCreating] = useState(false);
  const chat = activeMohenChat(workspace);
  useEffect(() => {
    const refresh = () => setWorkspace(readMohenWorkspace(projectId));
    window.addEventListener(MOHEN_EVENT, refresh);
    return () => window.removeEventListener(MOHEN_EVENT, refresh);
  }, [projectId]);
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
    if (recordMohenMessage(projectId, draft)) {
      setDraft("");
      showToast("已记录本轮指令与原生元素引用。", "info");
    }
  }
  async function copyRequest() {
    const payload = {
      schema: "mohen.native.ai-context.v1",
      project: projectId,
      composition: activeCompPath,
      instruction: draft,
      references: chat.pending,
      assets: chat.pendingAssets ?? [],
      messages: chat.messages,
    };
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
        <span>本地协作</span>
      </header>
      <div className="mohen-chat-row">
        <select
          aria-label="项目内对话"
          value={workspace.active}
          onChange={(e) => {
            const next = readMohenWorkspace(projectId);
            next.active = e.target.value;
            if (writeMohenWorkspace(projectId, next)) setDraft("");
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
                setDraft("");
              }
            }}
          />
          <button
            onClick={() => {
              newMohenChat(projectId, nameDraft);
              setNameDraft("");
              setCreating(false);
              setDraft("");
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
          <button onClick={() => void copyRequest()}>复制请求</button>
          <span>Codex · 待接入</span>
          <button className="mohen-primary" onClick={submit}>
            记录指令 ↑
          </button>
        </div>
      </footer>
    </div>
  );
}
