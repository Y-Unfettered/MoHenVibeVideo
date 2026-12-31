import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowUp,
  CaretDown,
  CaretRight,
  Check,
  CircleNotch,
  Gear,
  Plus,
  ShieldCheck,
  Square,
  TerminalWindow,
  X,
} from "@phosphor-icons/react";
import {
  agentProviderLabels,
  codexFallbackEfforts,
  providerStatusDisplay,
  validAgentModelId,
  type AgentProvider,
  type AgentProviderId,
  type AgentStatus,
  type AgentModelCatalog,
  type AgentReasoningEffort,
} from "./mohenAgentClient";
import "./mohen-agent-composer.css";

export type AgentEffort = "default" | AgentReasoningEffort;
export type AgentComposerPreferences = {
  provider: AgentProviderId;
  approval: "project" | "confirm";
  model: string;
  effort: AgentEffort;
};
const storageKey = "mohen-agent-composer-v1";
export const defaultAgentPreferences: AgentComposerPreferences = {
  provider: "codex",
  approval: "project",
  model: "",
  effort: "default",
};
const effortLabels: Record<string, string> = {
  default: "默认",
  none: "无",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "更高",
  max: "最高",
};
/** Catalog tiers drive the choices; unknown tiers keep their real name. */
export const effortLabel = (effort: AgentEffort) => effortLabels[effort] ?? effort;
export function readAgentPreferences(): AgentComposerPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (value && typeof value === "object")
      return {
        provider: value.provider === "workbuddy" ? "workbuddy" : "codex",
        approval: value.approval === "confirm" ? "confirm" : "project",
        // Same rule as the backend: slash-namespaced IDs are legal.
        model: validAgentModelId(value.model) ? value.model : "",
        // Tiers come from the provider catalog (e.g. "max"); a persisted
        // tier is kept only in a safe shape and is dropped at send time
        // unless the selected model's catalog entry lists it.
        effort:
          typeof value.effort === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(value.effort)
            ? value.effort
            : "default",
      };
  } catch {
    /* preferences are optional */
  }
  return defaultAgentPreferences;
}
export function useAgentPreferences() {
  const [preferences, setPreferences] = useState(readAgentPreferences);
  function update(next: AgentComposerPreferences) {
    setPreferences(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* private browser */
    }
  }
  return [preferences, update] as const;
}

type Menu = "approval" | "model" | "models" | null;
type Settings = "permissions" | "agents" | "handoff";
const approvals = [
  { id: "project", label: "项目内自动", description: "直接执行本轮任务，仍仅能修改当前项目。" },
  { id: "confirm", label: "发送前确认", description: "每次任务发送前先确认，不逐条批准命令。" },
] as const;
function FloatingCard({
  anchor,
  width,
  close,
  children,
}: {
  anchor: HTMLElement;
  width: number;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  const [position, setPosition] = useState({
    left: 0,
    top: 0,
    width,
    visibility: "hidden" as "hidden" | "visible",
  });
  useLayoutEffect(() => {
    function place() {
      const box = anchor.getBoundingClientRect();
      const w = Math.min(width, window.innerWidth - 16);
      const h = ref.current?.offsetHeight ?? 0;
      const left = Math.max(8, Math.min(box.right - w, window.innerWidth - w - 8));
      const top = Math.max(8, Math.min(box.top - h - 8, window.innerHeight - h - 8));
      setPosition({ left, top, width: w, visibility: "visible" });
    }
    place();
    const observer = new ResizeObserver(place);
    if (ref.current) observer.observe(ref.current);
    observer.observe(anchor);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, width]);
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (
        e.target instanceof Node &&
        !ref.current?.contains(e.target) &&
        !anchor.contains(e.target)
      )
        closeRef.current();
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
        anchor.focus();
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [anchor]);
  return createPortal(
    <div
      ref={ref}
      className="mh-agent-popover"
      style={position}
      role="dialog"
      aria-label="Agent 选项"
    >
      {children}
    </div>,
    document.body,
  );
}

export function AgentPermissionDialog({
  provider = "codex",
  chatName,
  onClose,
  onConfirm,
}: {
  provider?: AgentProviderId;
  /** The exact chat this confirmation is bound to, shown to the user. */
  chatName?: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <AgentDialog label="确认发送" close={onClose} compact>
      <h2>
        发送给本机 {agentProviderLabels[provider]}
        {chatName ? ` · 对话「${chatName}」` : ""}？
      </h2>
      {provider === "workbuddy" ? (
        <p>
          本轮每个工具操作都要逐项批准（仅允许一次 / 拒绝 / 取消），不决定不执行；
          高风险、项目外、命令或网络操作会被服务端硬性拒绝。
        </p>
      ) : (
        <p>本轮任务将自动执行，但仅限当前项目目录，不开放完整系统访问或命令联网。</p>
      )}
      <div className="mh-agent-dialog-actions">
        <button onClick={onClose}>取消</button>
        <button className="mh-agent-accent" onClick={onConfirm}>
          确认发送
        </button>
      </div>
    </AgentDialog>
  );
}
function AgentDialog({
  label,
  close,
  compact,
  children,
}: {
  label: string;
  close: () => void;
  compact?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className={`mh-agent-dialog${compact ? " mh-agent-dialog-compact" : ""}`}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        closeRef.current();
      }}
      onClick={(e) => {
        if (e.target === ref.current) closeRef.current();
      }}
    >
      <div className="mh-agent-dialog-content">
        <button className="mh-agent-close" aria-label="关闭设置" onClick={close}>
          <X size={18} />
        </button>
        {children}
      </div>
    </dialog>,
    document.body,
  );
}

type Props = {
  providers?: AgentProvider[];
  status: AgentStatus | null;
  catalog: AgentModelCatalog | null;
  preferences: AgentComposerPreferences;
  onPreferences: (next: AgentComposerPreferences) => void;
  uploading: boolean;
  uploadDisabled: boolean;
  sendDisabled: boolean;
  /** Set when sending is hard-blocked (e.g. WorkBuddy isolation unconfirmed). */
  sendBlockedReason?: string;
  sending: boolean;
  running: boolean;
  stopping: boolean;
  onUpload: () => void;
  onSend: () => void;
  onStop: () => void;
  onDetect: () => Promise<void>;
  onCopy: () => void;
  onRecord: () => void;
  onBackup: () => void;
  handoffDisabled: boolean;
  connectSignal: number;
};
export function MohenAgentComposer(props: Props) {
  const { status, preferences: prefs, onPreferences: update } = props;
  // Never show another provider's catalog while switching.
  const catalog = props.catalog?.source === prefs.provider ? props.catalog : null;
  const [menu, setMenu] = useState<Menu>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [customModel, setCustomModel] = useState(prefs.model);
  const [customModelError, setCustomModelError] = useState("");
  const approvalRef = useRef<HTMLButtonElement>(null);
  const modelRef = useRef<HTMLButtonElement>(null);
  const approved = approvals.find((a) => a.id === prefs.approval) ?? approvals[0];
  const ready = status?.state === "ready";
  const provider = prefs.provider;
  const providerLabel = agentProviderLabels[provider];
  const providerStatus = (id: AgentProviderId): AgentStatus | null => {
    const item = props.providers?.find((entry) => entry.id === id);
    // Keep executionIsolation: dropping it made an authenticated but
    // isolation-unverified WorkBuddy look plain "ready"/usable in lists.
    if (item)
      return {
        state: item.state,
        message: item.message,
        ...(item.executionIsolation !== undefined
          ? { executionIsolation: item.executionIsolation }
          : {}),
      };
    return id === provider ? status : null;
  };
  const sendable = providerStatusDisplay(provider, status).sendable;
  function chooseProvider(id: AgentProviderId) {
    if (busy || id === provider) return;
    update({ ...prefs, provider: id, model: "", effort: "default" });
    setCustomModel("");
  }
  const busy = props.running || props.sending;
  const [detecting, setDetecting] = useState(false);
  async function detect() {
    setDetecting(true);
    try {
      await props.onDetect();
    } finally {
      setDetecting(false);
    }
  }
  useEffect(() => {
    if (props.connectSignal) {
      setMenu(null);
      setSettings("agents");
    }
  }, [props.connectSignal]);
  function openSettings(tab: Settings) {
    setMenu(null);
    setCustomModel(prefs.model);
    setSettings(tab);
  }
  function chooseModel(model: string) {
    update({ ...prefs, model, effort: "default" });
    setMenu("model");
    setCustomModel(model);
  }
  const selectedEntry = catalog?.models.find((m) =>
    prefs.model ? m.id === prefs.model : m.isDefault,
  );
  const selectedModel = prefs.model ? selectedEntry?.label || prefs.model : `${providerLabel} 默认`;
  const supportedEfforts: AgentEffort[] = [
    "default",
    ...(selectedEntry?.reasoningEfforts ??
      // Only Codex has known fallback tiers; WorkBuddy shows the tiers its
      // real catalog reports (including tiers like "max").
      (provider === "codex" ? codexFallbackEfforts : [])),
  ];
  const effectiveEffort = supportedEfforts.includes(prefs.effort) ? prefs.effort : "default";
  useEffect(() => {
    // Only reset a stored tier once the real catalog entry proves it is
    // unsupported; before the catalog arrives the choice is kept (and is
    // still filtered again at send time).
    if (selectedEntry && prefs.effort !== effectiveEffort)
      update({ ...prefs, effort: effectiveEffort });
  }, [effectiveEffort, prefs.effort, selectedEntry]);
  const approvalLabel = provider === "workbuddy" ? "逐项批准" : approved.label;
  function approvalOptions() {
    // WorkBuddy has no project-auto or confirm-only mode: every tool
    // operation needs a per-item allow_once, and high-risk requests are
    // hard-denied by the server. Showing the Codex modes here would be a
    // false promise about how execution is constrained.
    if (provider === "workbuddy")
      return (
        <button className="mh-agent-option" aria-pressed onClick={() => setMenu(null)}>
          <div>
            <strong>逐项批准</strong>
            <small>
              每个工具操作单独决定：允许一次 / 拒绝 / 取消；不决定不执行，高风险操作硬性拒绝。
            </small>
          </div>
          <Check size={16} />
        </button>
      );
    return approvals.map((a) => (
      <button
        key={a.id}
        className="mh-agent-option"
        onClick={() => {
          update({ ...prefs, approval: a.id });
          setMenu(null);
        }}
        aria-pressed={prefs.approval === a.id}
      >
        <div>
          <strong>{a.label}</strong>
          <small>{a.description}</small>
        </div>
        {prefs.approval === a.id && <Check size={16} />}
      </button>
    ));
  }
  function settingsPanel() {
    return (
      <AgentDialog label="Agent 设置" close={() => setSettings(null)}>
        <div className="mh-agent-settings-layout">
          <nav>
            <h2>设置</h2>
            <small>Agent</small>
            <button data-active={settings === "agents"} onClick={() => setSettings("agents")}>
              <TerminalWindow size={17} /> Agent
            </button>
            <button
              data-active={settings === "permissions"}
              onClick={() => setSettings("permissions")}
            >
              <ShieldCheck size={17} /> 批准与权限
            </button>
            <button data-active={settings === "handoff"} onClick={() => setSettings("handoff")}>
              <Gear size={17} /> 手动交接
            </button>
          </nav>
          <section>
            {settings === "permissions" && (
              <>
                <h2>批准与权限</h2>
                {provider === "workbuddy" ? (
                  <p>
                    WorkBuddy
                    每个工具操作都要逐项批准，不决定不执行；高风险、项目外、命令或网络操作由服务端硬性拒绝。
                    {props.sendBlockedReason ? ` ${props.sendBlockedReason}` : ""}
                  </p>
                ) : (
                  <p>调整发送任务的方式。权限始终受到本机 Agent 的项目沙箱限制。</p>
                )}
                <h3>默认批准模式</h3>
                <div className="mh-agent-settings-card">{approvalOptions()}</div>
                <h3>Agent 可以用的</h3>
                <div className="mh-agent-settings-card">
                  <div className="mh-agent-setting-row">
                    <div>
                      <b>项目目录</b>
                      <small>
                        {provider === "workbuddy"
                          ? "逐项批准只放行项目内的低/中风险操作；执行隔离以服务端确认为准。"
                          : "仅允许当前项目内的写入。"}
                      </small>
                    </div>
                    <span>{provider === "workbuddy" ? "逐项批准" : "已启用"}</span>
                  </div>
                  <div className="mh-agent-setting-row">
                    <div>
                      <b>命令联网</b>
                      <small>不能通过命令扩大网络权限。</small>
                    </div>
                    <span>关闭</span>
                  </div>
                  <div className="mh-agent-setting-row">
                    <div>
                      <b>完整系统访问</b>
                      <small>当前版本不提供此权限。</small>
                    </div>
                    <span>不开放</span>
                  </div>
                </div>
              </>
            )}
            {settings === "agents" && (
              <>
                <h2>Agent</h2>
                <p>连接已安装的本机 Agent，使用各自的账户和额度。</p>
                <div className="mh-agent-settings-card" role="group" aria-label="选择 Agent">
                  {(["codex", "workbuddy"] as AgentProviderId[]).map((id) => {
                    const itemStatus = providerStatus(id);
                    const display = providerStatusDisplay(id, itemStatus);
                    return (
                      <button
                        key={id}
                        className="mh-agent-option"
                        aria-pressed={provider === id}
                        disabled={busy}
                        title={busy ? "运行中不能切换 Agent" : undefined}
                        onClick={() => chooseProvider(id)}
                      >
                        <div>
                          <strong>
                            <i className="mh-agent-dot" data-ready={display.sendable} />{" "}
                            {agentProviderLabels[id]}
                          </strong>
                          <small>
                            {itemStatus ? `${display.label} · ${itemStatus.message}` : "正在检测…"}
                          </small>
                        </div>
                        {provider === id && <Check size={16} />}
                      </button>
                    );
                  })}
                </div>
                <div className="mh-agent-settings-card">
                  <div className="mh-agent-setting-row">
                    <div>
                      <b>
                        <i className="mh-agent-dot" data-ready={sendable} /> {providerLabel}
                      </b>
                      <small>
                        {status
                          ? `${providerStatusDisplay(provider, status).label} · ${status.message}`
                          : "正在检测…"}
                      </small>
                    </div>
                    <button onClick={() => void detect()} disabled={detecting}>
                      {detecting ? "检测中…" : "重新检测"}
                    </button>
                  </div>
                  {status?.state === "disabled" && (
                    <div className="mh-agent-setting-row">
                      <small>可信的本地项目：停止工作台后运行</small>
                      <code>bun run studio:agent</code>
                    </div>
                  )}
                  {status?.state === "missing" && provider === "codex" && (
                    <div className="mh-agent-setting-row">
                      <code>npm install -g @openai/codex</code>
                    </div>
                  )}
                  {status?.state === "signed-out" && provider === "codex" && (
                    <div className="mh-agent-setting-row">
                      <code>codex login</code>
                    </div>
                  )}
                  {provider === "workbuddy" && status && status.state !== "ready" && (
                    <div className="mh-agent-setting-row">
                      <small>
                        WorkBuddy 通过官方 CodeBuddy CLI 的 ACP 连接，使用独立配置目录登录；
                        不复用桌面版登录凭据。安装并登录 CLI 后点“重新检测”。
                      </small>
                    </div>
                  )}
                </div>
                <h3>{providerLabel} 模型</h3>
                <div className="mh-agent-settings-card">
                  <div className="mh-agent-setting-row">
                    <div>
                      <b>模型 ID</b>
                      <small>
                        留空使用本机默认；填写账号实际可用的模型 ID，不会自动切换到其他提供商。
                      </small>
                    </div>
                  </div>
                  <form
                    className="mh-agent-model-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const model = customModel.trim();
                      // Same rule as the backend, slash namespaces included.
                      if (!model || validAgentModelId(model)) {
                        setCustomModelError("");
                        update({ ...prefs, model, effort: "default" });
                      } else
                        setCustomModelError(
                          "模型 ID 无效：可用字母、数字与 . _ : / -，不能含 ://、.. 或以 / 结尾。",
                        );
                    }}
                  >
                    <input
                      aria-label={`${providerLabel} 模型 ID`}
                      placeholder="本机默认模型"
                      maxLength={128}
                      pattern="[A-Za-z0-9][A-Za-z0-9._:/-]*"
                      value={customModel}
                      onChange={(e) => {
                        setCustomModel(e.target.value);
                        setCustomModelError("");
                      }}
                    />
                    <button type="submit">应用</button>
                  </form>
                  {customModelError && (
                    <div className="mh-agent-setting-row" role="alert">
                      <small>{customModelError}</small>
                    </div>
                  )}
                </div>
                <h3>添加更多 Agent</h3>
                <div className="mh-agent-settings-card">
                  <div className="mh-agent-setting-row">
                    <div>
                      <b>Claude Code / OpenCode / Copilot</b>
                      <small>尚未实现 MoHen 本机执行适配。</small>
                    </div>
                    <span>待接入</span>
                  </div>
                </div>
                <p className="mh-agent-catalog-note">
                  {provider === "workbuddy" && props.sendBlockedReason
                    ? props.sendBlockedReason
                    : providerStatusDisplay("workbuddy", providerStatus("workbuddy")).sendable
                      ? "WorkBuddy 已连接，可在上方切换使用；也可复制请求手动交接。"
                      : providerStatus("workbuddy")?.state === "ready"
                        ? "WorkBuddy 已认证，但执行隔离尚未确认，暂不可发送；可复制请求手动交接。"
                        : "WorkBuddy 尚未直接连接时，可在“手动交接”复制请求粘贴给它；直接连接需官方 CodeBuddy CLI 的 ACP 登录，不复用桌面登录凭据。"}
                </p>
              </>
            )}
            {settings === "handoff" && (
              <>
                <h2>手动交接与备份</h2>
                <p>将当前对话请求交给其他工具，或备份对话，不会伪造 Agent 回复。</p>
                <div className="mh-agent-settings-card">
                  <div className="mh-agent-setting-row">
                    <div>
                      <b>复制请求</b>
                      <small>包含本轮引用与当前对话最近历史。</small>
                    </div>
                    <button
                      disabled={props.handoffDisabled}
                      onClick={() => {
                        props.onCopy();
                        setSettings(null);
                      }}
                    >
                      复制
                    </button>
                  </div>
                  <div className="mh-agent-setting-row">
                    <div>
                      <b>记录指令</b>
                      <small>只保存，不发送给 AI。</small>
                    </div>
                    <button
                      disabled={props.handoffDisabled}
                      onClick={() => {
                        props.onRecord();
                        setSettings(null);
                      }}
                    >
                      记录
                    </button>
                  </div>
                  <div className="mh-agent-setting-row">
                    <div>
                      <b>导出对话备份</b>
                      <small>保存 JSON，不覆盖项目。</small>
                    </div>
                    <button onClick={props.onBackup}>导出</button>
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      </AgentDialog>
    );
  }
  return (
    <>
      <div className="mohen-compose-actions mh-agent-toolbar">
        <button
          type="button"
          className="mh-agent-upload"
          aria-label="上传素材"
          title="添加文件到对话"
          disabled={props.uploadDisabled}
          onClick={props.onUpload}
        >
          {props.uploading ? (
            <CircleNotch size={16} className="mh-agent-spin" />
          ) : (
            <Plus size={18} />
          )}
        </button>
        <button
          ref={approvalRef}
          className="mh-agent-approval-trigger"
          title={
            provider === "workbuddy"
              ? "逐项批准 · 每个工具操作单独决定，不决定不执行"
              : approved.label + " · " + approved.description
          }
          aria-label="批准模式"
          aria-expanded={menu === "approval"}
          disabled={busy}
          onClick={() => setMenu(menu === "approval" ? null : "approval")}
        >
          <ShieldCheck size={15} />
          <span>{approvalLabel}</span>
        </button>
        <div className="mh-agent-spacer" />
        <button
          ref={modelRef}
          className="mh-agent-model-trigger"
          aria-label="Agent 与模型"
          aria-expanded={menu === "model" || menu === "models"}
          title={`${selectedModel} · 思考程度${effortLabel(effectiveEffort)} · ${status?.message ?? "正在检测"}`}
          disabled={busy}
          onClick={() => setMenu(menu === "model" || menu === "models" ? null : "model")}
        >
          <i className="mh-agent-dot" data-ready={sendable} />
          <span>
            {providerLabel} · {selectedModel}
          </span>
          <small>{effortLabel(effectiveEffort)}</small>
          <CaretDown size={12} />
        </button>
        <button
          className="mh-agent-send"
          aria-label={
            props.running
              ? "停止"
              : props.sendBlockedReason
                ? "暂不可发送"
                : ready
                  ? "发送"
                  : "连接 Agent"
          }
          title={
            props.running
              ? "停止"
              : (props.sendBlockedReason ?? (ready ? "发送 · Ctrl+Enter" : "连接 Agent"))
          }
          disabled={props.running ? props.stopping : props.sendDisabled && !props.sendBlockedReason}
          onClick={
            props.running
              ? props.onStop
              : ready && !props.sendBlockedReason
                ? props.onSend
                : () => openSettings("agents")
          }
        >
          {props.sending || props.stopping ? (
            <CircleNotch size={16} className="mh-agent-spin" />
          ) : props.running ? (
            <Square size={13} weight="fill" />
          ) : (
            <ArrowUp size={18} weight="bold" />
          )}
        </button>
      </div>
      {menu === "approval" && approvalRef.current && (
        <FloatingCard anchor={approvalRef.current} width={276} close={() => setMenu(null)}>
          <div className="mh-agent-pop-header">
            <b>批准模式</b>
            <button onClick={() => openSettings("permissions")}>
              自定义 <CaretRight size={12} />
            </button>
          </div>
          {approvalOptions()}
          <div className="mh-agent-pop-note">始终限制在项目内，不开放完整系统访问。</div>
        </FloatingCard>
      )}
      {(menu === "model" || menu === "models") && modelRef.current && (
        <FloatingCard
          anchor={modelRef.current}
          width={menu === "models" ? 360 : 300}
          close={() => setMenu(null)}
        >
          {menu === "model" ? (
            <>
              <div className="mh-agent-pop-header">
                <b>
                  <i className="mh-agent-dot" data-ready={sendable} /> {selectedModel}
                </b>
                <button onClick={() => setMenu("models")}>
                  切换模型 <CaretRight size={12} />
                </button>
              </div>
              <div className="mh-agent-effort-label">
                <span>思考程度</span>
                <strong>{effortLabel(effectiveEffort)}</strong>
              </div>
              <div
                className="mh-agent-efforts"
                style={{ gridTemplateColumns: `repeat(${supportedEfforts.length},minmax(0,1fr))` }}
                role="group"
                aria-label="思考程度"
              >
                {supportedEfforts.map((e) => (
                  <button
                    key={e}
                    aria-pressed={effectiveEffort === e}
                    data-active={effectiveEffort === e}
                    onClick={() => update({ ...prefs, effort: e })}
                  >
                    {effortLabel(e)}
                  </button>
                ))}
              </div>
              <div className="mh-agent-effort-range">
                <span>更快</span>
                <span>更久</span>
              </div>
              {!selectedEntry && (
                <div className="mh-agent-catalog-note">
                  CLI 默认或自定义模型可用档位由本机验证。
                </div>
              )}
              <div className="mh-agent-pop-footer">
                <button onClick={() => openSettings("agents")}>
                  <Gear size={14} /> Agent 设置
                </button>
                <button onClick={() => openSettings("handoff")}>手动交接</button>
              </div>
            </>
          ) : (
            <>
              <div className="mh-agent-pop-header">
                <button onClick={() => setMenu("model")} aria-label="返回">
                  <ArrowLeft size={15} />
                </button>
                <b>选择模型</b>
                <button onClick={() => openSettings("agents")}>
                  <Plus size={14} /> 添加 Agent
                </button>
              </div>
              <div className="mh-agent-picker-grid">
                <aside>
                  {(["codex", "workbuddy"] as AgentProviderId[]).map((id) => {
                    const itemStatus = providerStatus(id);
                    const display = providerStatusDisplay(id, itemStatus);
                    const label =
                      props.providers?.find((entry) => entry.id === id)?.label ??
                      agentProviderLabels[id];
                    return (
                      <button
                        key={id}
                        data-active={provider === id || undefined}
                        aria-pressed={provider === id}
                        disabled={busy}
                        title={itemStatus?.message}
                        onClick={() => chooseProvider(id)}
                      >
                        <i className="mh-agent-dot" data-ready={display.sendable} /> {label}{" "}
                        <small>{itemStatus ? display.shortLabel : "检测中"}</small>
                      </button>
                    );
                  })}
                  <button onClick={() => openSettings("agents")}>
                    <Plus size={13} /> 更多
                  </button>
                </aside>
                <div>
                  <button
                    className="mh-agent-option"
                    aria-pressed={!prefs.model}
                    onClick={() => chooseModel("")}
                  >
                    <strong>本机默认模型</strong>
                    {!prefs.model && <Check size={15} />}
                  </button>
                  {catalog?.models.map((m) => (
                    <button
                      key={m.id}
                      className="mh-agent-option"
                      aria-pressed={prefs.model === m.id}
                      onClick={() => chooseModel(m.id)}
                    >
                      <strong title={m.id}>{m.label}</strong>
                      {prefs.model === m.id && <Check size={15} />}
                    </button>
                  ))}
                  {prefs.model && !catalog?.models.some((m) => m.id === prefs.model) && (
                    <button
                      className="mh-agent-option"
                      aria-pressed
                      onClick={() => chooseModel(prefs.model)}
                    >
                      <strong>{prefs.model}</strong>
                      <Check size={15} />
                    </button>
                  )}
                  <div className="mh-agent-catalog-note">
                    {catalog && catalog.source !== "unavailable"
                      ? props.sendBlockedReason
                        ? "来自本机 CLI 的发现目录；当前仅可查看，暂不可发送。"
                        : "来自本机 CLI 目录，实际账户可用性以发送结果为准。"
                      : sendable
                        ? "未取得模型目录，可使用本机默认或自定义 ID。"
                        : `${providerLabel} ${providerStatusDisplay(provider, status).label}，暂无模型目录。`}
                  </div>
                  <button className="mh-agent-option" onClick={() => openSettings("agents")}>
                    <strong>自定义模型 ID</strong>
                    <CaretRight size={13} />
                  </button>
                </div>
              </div>
            </>
          )}
        </FloatingCard>
      )}
      {settings && settingsPanel()}
    </>
  );
}
