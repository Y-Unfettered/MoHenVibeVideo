import {
  providerSendGate,
  agentProviderLabels,
  providerStatusDisplay,
  validAgentModelId,
  loginWorkBuddy,
} from "./mohenAgentClient";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowUp,
  CaretDown,
  CaretRight,
  Check,
  CircleNotch,
  Gear,
  HandPalm,
  MagnifyingGlass,
  ShieldSlash,
  Plus,
  ShieldCheck,
  Square,
  TerminalWindow,
  X,
} from "@phosphor-icons/react";
import type {
  AgentStatus,
  AgentModelCatalog,
  AgentReasoningEffort,
  AgentProvider,
  AgentProviderStatus,
} from "./mohenAgentClient";
import {
  connectSenseNova,
  disconnectSenseNova,
  refreshSenseNova,
  useMohenAgent,
} from "./mohenAgentClient";
import { revokeCloudGrants } from "./mohenAgentConsent";
import { MohenSettingsNavigationContext, type MohenSettingsSection } from "./mohenSettingsRoute";
import "./mohen-agent-composer.css";

declare global {
  interface Window {
    mohenDesktopAgentAccess?: {
      authorizeFull(projectId: string, chatId: string): Promise<string | null>;
      revokeFull(): Promise<void>;
    };
  }
}
export const desktopFullAccessAvailable = () =>
  typeof window !== "undefined" &&
  typeof window.mohenDesktopAgentAccess?.authorizeFull === "function";
export type AgentEffort = "default" | AgentReasoningEffort;
export type AgentComposerPreferences = {
  provider?: AgentProvider;
  approval: "project" | "confirm" | "full";
  cloudApproval?: "project" | "confirm";
  workBuddyApproval?: "project" | "confirm";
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
const effortLabels: Record<AgentEffort, string> = {
  default: "默认",
  none: "无",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "更高",
  max: "最高",
  auto: "自动",
};
export function readAgentPreferences(): AgentComposerPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (value && typeof value === "object")
      return {
        provider:
          value.provider === "sensenova" ||
          value.provider === "workbuddy" ||
          value.provider === "sensenova"
            ? value.provider
            : "codex",
        approval: value.approval === "confirm" ? "confirm" : "project",
        ...(value.cloudApproval === "project" || value.cloudApproval === "confirm"
          ? { cloudApproval: value.cloudApproval }
          : {}),
        ...(value.workBuddyApproval === "project" || value.workBuddyApproval === "confirm"
          ? { workBuddyApproval: value.workBuddyApproval }
          : {}),
        model: validAgentModelId(value.model) ? value.model : "",
        effort:
          typeof value.effort === "string" &&
          (value.provider === "workbuddy" || value.provider === "sensenova"
            ? /^[a-z][a-z0-9_-]{0,31}$/.test(value.effort)
            : Object.hasOwn(effortLabels, value.effort))
            ? value.effort
            : "default",
      };
  } catch {
    /* preferences are optional */
  }
  return defaultAgentPreferences;
}
const preferenceEvent = "mohen-agent-preferences-change";
export function useAgentPreferences() {
  const [preferences, setPreferences] = useState(readAgentPreferences);
  useEffect(() => {
    const sync = (event: Event) =>
      setPreferences((event as CustomEvent<AgentComposerPreferences>).detail);
    window.addEventListener(preferenceEvent, sync);
    return () => window.removeEventListener(preferenceEvent, sync);
  }, []);
  function update(next: AgentComposerPreferences) {
    const id = next.provider ?? "codex";
    if (selectedApproval(next) !== "full" || id !== "codex")
      void window.mohenDesktopAgentAccess?.revokeFull().catch(() => {});
    try {
      localStorage.setItem(
        storageKey + "-" + id,
        JSON.stringify({ model: next.model, effort: next.effort }),
      );
    } catch {
      /* session only */
    }
    setPreferences(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* private browser */
    }
    window.dispatchEvent(new CustomEvent(preferenceEvent, { detail: next }));
  }
  return [preferences, update] as const;
}
export function selectedApproval(prefs: AgentComposerPreferences) {
  if (prefs.provider === "workbuddy") return prefs.workBuddyApproval ?? "confirm";
  return prefs.provider === "sensenova" ? (prefs.cloudApproval ?? "confirm") : prefs.approval;
}
type Menu = "approval" | "model" | "models" | null;
type Settings = "permissions" | "agents" | "handoff";
const approvals = [
  {
    id: "confirm",
    label: "请求批准",
    description: "需要操作授权时请求批准。",
    Icon: HandPalm,
  },
  {
    id: "project",
    label: "帮我批准",
    description: "直接执行项目内任务，项目外访问与命令联网仍被限制。",
    Icon: ShieldCheck,
  },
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
  onClose,
  onConfirm,
  provider = "codex",
  model,
  remember = false,
  projectName,
}: {
  onClose: () => void;
  onConfirm: (remember?: boolean) => void;
  provider?: AgentProvider;
  model?: string;
  remember?: boolean;
  projectName?: string;
}) {
  return (
    <AgentDialog label="确认发送" close={onClose} compact>
      <h2>
        {provider === "sensenova"
          ? "发送给商汤 SenseNova？"
          : provider === "workbuddy"
            ? "发送给 WorkBuddy？"
            : "发送给本机 Codex？"}
      </h2>
      <p>
        {provider === "sensenova"
          ? `本轮对话及 Agent 读取的相关项目内容将发送至商汤云端模型 ${model ?? "（请先选择）"}。模型目录不代表免费权限，请确认您的 Token Plan 套餐包含该模型；不会自动充值或切换模型。可在当前项目读取、创作源码、检查、截图并导出 MP4。请求批准模式首次修改或导出需确认；帮我批准模式直接执行项目内任务。禁止任意系统命令。截图支持结构化审查，暂未确认模型可直接看图。`
          : provider === "workbuddy"
            ? "本轮对话以及工作台读取的相关工程内容将发送至 WorkBuddy 所选云端模型，可能消耗账号额度。MoHen 执行项目工具；请求批准模式修改或导出时询问，帮我批准模式项目内直接执行。不会因此开启系统范围访问。"
            : "本轮任务将自动执行，但仅限当前项目目录，不开放完整系统访问或命令联网。"}
      </p>
      <p>
        工作台将载入本机 HyperFrames 官方
        Skill。任务持续执行到完成、手动停止或遇到实际错误，不设固定任务总轮数、工具调用总数或总时长。
      </p>
      {provider !== "codex" && remember && (
        <p>
          若选择记住本项目，将允许在本次工作台会话内，把项目「{projectName}
          」的相关内容发送给此模型。其他项目或未授权模型、重新连接或重启需新的授权；可随时在设置撤销云端授权。
        </p>
      )}
      <div className="mh-agent-dialog-actions">
        <button onClick={onClose}>取消</button>
        <button onClick={() => onConfirm(false)}>{remember ? "仅本次" : "确认发送"}</button>
        {remember && provider !== "codex" && (
          <button className="mh-agent-accent" onClick={() => onConfirm(true)}>
            确认并记住本项目
          </button>
        )}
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
  status: AgentStatus | null;
  providers?: AgentProviderStatus[];
  onConnectSenseNova?: (key: string) => Promise<AgentStatus>;
  onDisconnectSenseNova?: () => Promise<AgentStatus>;
  onRefreshSenseNova?: () => Promise<AgentStatus>;
  catalog: AgentModelCatalog | null;
  preferences: AgentComposerPreferences;
  onPreferences: (next: AgentComposerPreferences) => void;
  uploading: boolean;
  uploadDisabled: boolean;
  sendDisabled: boolean;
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
  settingsOnly?: boolean;
  settingsSection?: MohenSettingsSection;
  onSettingsSectionChange?: (section: MohenSettingsSection) => void;
  onSettingsReturn?: () => void;
};
export function MohenAgentComposer(props: Props) {
  const { status, preferences: prefs, onPreferences: update } = props;
  const provider = prefs.provider ?? "codex";
  const catalog = props.catalog?.source === provider ? props.catalog : null;
  const [apiKey, setApiKey] = useState("");
  const [senseMessage, setSenseMessage] = useState("");
  const [senseBusy, setSenseBusy] = useState(false);

  const senseStatus = props.providers?.find((p) => p.id === "sensenova");
  function chooseProvider(id: AgentProvider) {
    if (id === provider || props.sending || props.running) return;
    let model = "",
      effort = "default";
    try {
      localStorage.setItem(
        storageKey + "-" + provider,
        JSON.stringify({ model: prefs.model, effort: prefs.effort }),
      );
      const saved = JSON.parse(localStorage.getItem(storageKey + "-" + id) ?? "null");
      if (saved && (!saved.model || validAgentModelId(saved.model))) {
        model = saved.model || "";
        if (typeof saved.effort === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(saved.effort))
          effort = saved.effort;
      }
    } catch {
      /* discard malformed saved settings */
    }
    update({ ...prefs, provider: id, model, effort });
    setCustomModel(model);
  }
  const [menu, setMenu] = useState<Menu>(null);
  const [modalSettings, setModalSettings] = useState<Settings | null>(null);
  const settings = props.settingsOnly ? (props.settingsSection ?? "agents") : modalSettings;
  const [settingsSearch, setSettingsSearch] = useState("");
  const navigateSettings = useContext(MohenSettingsNavigationContext);
  const settingsNavigationRef = useRef(navigateSettings);
  settingsNavigationRef.current = navigateSettings;
  function setSettings(value: Settings | null) {
    if (props.settingsOnly) {
      if (value === "agents" || value === "permissions") props.onSettingsSectionChange?.(value);
      return;
    }
    setModalSettings(value);
  }
  useEffect(() => {
    if (settings !== "agents") setApiKey("");
  }, [settings]);
  const [customModel, setCustomModel] = useState(prefs.model);
  const approvalRef = useRef<HTMLButtonElement>(null);
  const modelRef = useRef<HTMLButtonElement>(null);
  const activeApproval = selectedApproval(prefs);
  const canUseFull =
    status?.executionModes?.includes("full") === true && desktopFullAccessAvailable();
  const approved =
    activeApproval === "full"
      ? { label: "完全访问", description: "由桌面系统确认授权", Icon: ShieldSlash }
      : (approvals.find((a) => a.id === activeApproval) ?? approvals[0]);
  const gate = providerSendGate(provider, status);
  const ready = gate.allowed;
  const wb = props.providers?.find((item) => item.id === "workbuddy");
  const wbDisplay = providerStatusDisplay("workbuddy", wb ?? null);
  const [login, setLogin] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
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
      if (settingsNavigationRef.current) settingsNavigationRef.current("agents");
      else setModalSettings("agents");
    }
  }, [props.connectSignal]);
  function openSettings(tab: Settings) {
    setMenu(null);
    setCustomModel(prefs.model);
    if (tab !== "handoff" && navigateSettings && !props.settingsOnly) {
      navigateSettings(tab);
      return;
    }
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
  const selectedModel = prefs.model
    ? selectedEntry?.label || prefs.model
    : provider === "sensenova"
      ? (selectedEntry?.label ?? "选择商汤模型")
      : provider === "workbuddy"
        ? (selectedEntry?.label ?? "WorkBuddy")
        : "Codex 默认";
  const supportedEfforts: AgentEffort[] = [
    "default",
    ...(selectedEntry?.reasoningEfforts ??
      (provider === "codex" ? (["low", "medium", "high", "xhigh"] as AgentReasoningEffort[]) : [])),
  ];
  const effectiveEffort = supportedEfforts.includes(prefs.effort) ? prefs.effort : "default";
  useEffect(() => {
    if (selectedEntry && prefs.effort !== effectiveEffort)
      update({ ...prefs, effort: effectiveEffort });
  }, [effectiveEffort, prefs, selectedEntry, update]);
  function approvalOptions() {
    return (
      <>
        {approvals.map((a) => (
          <button
            key={a.id}
            className="mh-agent-option mh-agent-approval-option"
            disabled={busy}
            onClick={() => {
              update(
                provider === "sensenova"
                  ? { ...prefs, cloudApproval: a.id }
                  : provider === "workbuddy"
                    ? { ...prefs, workBuddyApproval: a.id }
                    : { ...prefs, approval: a.id },
              );
              setMenu(null);
            }}
            aria-pressed={activeApproval === a.id}
          >
            <a.Icon size={17} />
            <div>
              <strong>{a.label}</strong>
              <small>
                {provider !== "codex" && a.id === "project"
                  ? "允许当前项目内工程修改、检查、渲染，不逐个询问。云端数据授权另行管理。"
                  : provider === "codex" && a.id === "confirm"
                    ? "每次任务发送前确认；仍使用项目沙盒。"
                    : a.description}
              </small>
            </div>
            {activeApproval === a.id && <Check size={16} />}
          </button>
        ))}
        <button
          className="mh-agent-option mh-agent-approval-option mh-agent-full-access"
          disabled={busy || !canUseFull}
          aria-pressed={activeApproval === "full"}
          onClick={() => {
            update({ ...prefs, approval: "full" });
            setMenu(null);
          }}
        >
          <ShieldSlash size={17} />
          <div>
            <strong>完全访问权限</strong>
            <small>
              {canUseFull
                ? "首次发送由桌面原生窗口确认；当前对话内允许系统访问。"
                : "此适配器未声明整机执行能力，暂不可用。"}
            </small>
          </div>
        </button>
      </>
    );
  }
  function settingsPanel() {
    const normalizedQuery = settingsSearch.trim().toLowerCase();
    const matches = (id: MohenSettingsSection) =>
      !props.settingsOnly ||
      !normalizedQuery ||
      (id === "agents"
        ? "agent 模型 登录 接入 连接 商汤 sensenova codex workbuddy api key"
        : "批准与权限 审批 云端授权 沙箱 完全访问 项目目录"
      ).includes(normalizedQuery);
    const content = (
      <div className="mh-agent-settings-layout">
        <nav aria-label="设置分类">
          {props.settingsOnly ? <h1>设置</h1> : <h2>设置</h2>}
          {props.settingsOnly && (
            <label className="mh-settings-search">
              <MagnifyingGlass size={16} aria-hidden="true" />
              <input
                aria-label="搜索设置"
                placeholder="搜索设置"
                value={settingsSearch}
                onChange={(event) => setSettingsSearch(event.target.value)}
              />
            </label>
          )}
          <small>Agent</small>
          {matches("agents") && (
            <button
              data-active={settings === "agents"}
              aria-current={settings === "agents" ? "page" : undefined}
              onClick={() => setSettings("agents")}
            >
              <TerminalWindow size={17} /> Agent
            </button>
          )}
          {matches("permissions") && (
            <button
              data-active={settings === "permissions"}
              aria-current={settings === "permissions" ? "page" : undefined}
              onClick={() => setSettings("permissions")}
            >
              <ShieldCheck size={17} /> 批准与权限
            </button>
          )}
          {props.settingsOnly && !matches("agents") && !matches("permissions") && (
            <p className="mh-settings-no-results">未找到匹配设置</p>
          )}
          {!props.settingsOnly && (
            <button data-active={settings === "handoff"} onClick={() => setSettings("handoff")}>
              <Gear size={17} /> 手动交接
            </button>
          )}
          {props.settingsOnly && props.onSettingsReturn && (
            <button className="mh-settings-return" onClick={props.onSettingsReturn}>
              <ArrowLeft size={15} /> 返回当前工程
            </button>
          )}
        </nav>
        <section>
          {settings === "permissions" && (
            <>
              <h2>批准与权限</h2>
              <p>调整发送任务的方式。权限始终受到本机 Agent 的项目沙箱限制。</p>
              <h3>{agentProviderLabels[provider]} · 默认批准模式</h3>
              <div className="mh-agent-settings-card">{approvalOptions()}</div>
              {provider !== "codex" && (
                <div className="mh-agent-settings-card">
                  <div className="mh-agent-setting-row">
                    <span>云端数据授权（与执行审批独立）</span>
                    <button onClick={() => revokeCloudGrants(provider)}>撤销已记住授权</button>
                  </div>
                </div>
              )}
              <h3>Agent 可以用的</h3>
              <div className="mh-agent-settings-card">
                <div className="mh-agent-setting-row">
                  <div>
                    <b>项目目录</b>
                    <small>仅允许当前项目内的写入。</small>
                  </div>
                  <span>已启用</span>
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
              {provider === "workbuddy" && !ready && (
                <p role="status">WorkBuddy 暂不可发送 · {status?.message ?? gate.reason}</p>
              )}
              <p>连接本机 Agent 或云端 API，使用独立的账户和额度。</p>
              <div className="mh-agent-settings-card">
                <div className="mh-agent-setting-row">
                  <div>
                    <b>
                      <i className="mh-agent-dot" data-ready={provider === "codex" && ready} />{" "}
                      Codex
                    </b>
                    <small>
                      {props.providers?.find((p) => p.id === "codex")?.message ??
                        (provider === "codex" ? status?.message : "切换后检测") ??
                        "正在检测…"}
                    </small>
                  </div>
                  <button
                    onClick={() => (provider === "codex" ? void detect() : chooseProvider("codex"))}
                    disabled={detecting || busy}
                  >
                    {provider === "codex" ? (detecting ? "检测中…" : "重新检测") : "切换"}
                  </button>
                </div>
                {provider === "codex" && status?.state === "disabled" && (
                  <div className="mh-agent-setting-row">
                    <small>可信的本地项目：停止工作台后运行</small>
                    <code>bun run studio:agent</code>
                  </div>
                )}
                {provider === "codex" && status?.state === "missing" && (
                  <div className="mh-agent-setting-row">
                    <code>npm install -g @openai/codex</code>
                  </div>
                )}
                {provider === "codex" && status?.state === "signed-out" && (
                  <div className="mh-agent-setting-row">
                    <code>codex login</code>
                  </div>
                )}
              </div>
              {provider === "codex" && <h3>Codex 模型</h3>}
              {provider === "codex" && (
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
                      if (!model || /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(model))
                        update({ ...prefs, model, effort: "default" });
                    }}
                  >
                    <input
                      aria-label="Codex 模型 ID"
                      placeholder="本机默认模型"
                      maxLength={128}
                      pattern="[a-zA-Z0-9][a-zA-Z0-9._:\-]*"
                      value={customModel}
                      onChange={(e) => setCustomModel(e.target.value)}
                    />
                    <button type="submit">应用</button>
                  </form>
                </div>
              )}
              <h3>添加更多 Agent</h3>
              <div className="mh-agent-settings-card">
                <div className="mh-agent-setting-row">
                  <div>
                    <b>
                      <i
                        className="mh-agent-dot"
                        data-ready={
                          senseStatus?.state === "ready" || (provider === "sensenova" && ready)
                        }
                      />{" "}
                      商汤 SenseNova
                    </b>
                    <small>云端 API · 本机工程创作、检查、截图、导出</small>
                  </div>
                  <button disabled={busy || senseBusy} onClick={() => chooseProvider("sensenova")}>
                    {provider === "sensenova" ? "当前" : "选择"}
                  </button>
                </div>
                <div className="mh-agent-setting-row">
                  <small>
                    {senseMessage ||
                      senseStatus?.message ||
                      "尚未验证 API Key。请使用 Token Plan 免费套餐 API Key。支持系统加密时密钥仅保存在本机 Windows 用户目录，否则仅存于本次进程；不会写入项目或浏览器存储。"}
                  </small>
                </div>
                <form
                  className="mh-agent-model-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!props.onConnectSenseNova || !apiKey || busy || senseBusy) return;
                    setSenseBusy(true);
                    try {
                      const result = await props.onConnectSenseNova(apiKey);
                      setSenseMessage(result.message);
                      if (result.state === "ready") chooseProvider("sensenova");
                    } catch {
                      setSenseMessage("商汤连接失败，请检查工作台版本和网络。");
                    } finally {
                      setApiKey("");
                      setSenseBusy(false);
                    }
                  }}
                >
                  <input
                    type="password"
                    aria-label="商汤 API Key"
                    placeholder="sk-…"
                    value={apiKey}
                    maxLength={520}
                    autoComplete="off"
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                  <button
                    type="submit"
                    disabled={!apiKey || senseBusy || busy || !props.onConnectSenseNova}
                  >
                    {senseBusy ? "验证中…" : "添加并验证"}
                  </button>
                </form>
                <div className="mh-agent-setting-row">
                  <small>
                    验证仅查询模型目录，不消耗推理额度；不送出项目内容。实际创作每次确认。
                  </small>
                  <button
                    disabled={busy || senseBusy || !props.onDisconnectSenseNova}
                    onClick={async () => {
                      try {
                        const result = await props.onDisconnectSenseNova?.();
                        setSenseMessage(result?.message ?? "已断开");
                      } catch {
                        setSenseMessage("断开失败。");
                      }
                    }}
                  >
                    断开
                  </button>
                </div>
              </div>
              <div className="mh-agent-settings-card">
                <div className="mh-agent-setting-row">
                  <div>
                    <b>
                      <i className="mh-agent-dot" data-ready={wbDisplay.sendable} /> WorkBuddy ·{" "}
                      {wbDisplay.label}
                    </b>
                    <small>{wb?.message ?? "尚未直接连接，正在检测本机 CLI。"}</small>
                  </div>
                  <button
                    disabled={busy || detecting || loggingIn}
                    onClick={() =>
                      provider === "workbuddy" ? void detect() : chooseProvider("workbuddy")
                    }
                  >
                    {provider === "workbuddy" ? "重新检测" : "选择"}
                  </button>
                </div>
                {wb?.state === "signed-out" && (
                  <div className="mh-agent-setting-row">
                    <small>{login || "只使用 MoHen 独立配置，登录后仍需验证工具隔离。"}</small>
                    <button
                      disabled={busy || loggingIn}
                      onClick={async () => {
                        setLoggingIn(true);
                        setLogin("请在官方窗口完成登录。");
                        try {
                          const result = await loginWorkBuddy();
                          setLogin(result.message);
                          await detect();
                        } catch {
                          setLogin("登录未完成。请检查官方登录窗口和网络后重试。");
                        } finally {
                          setLoggingIn(false);
                        }
                      }}
                    >
                      {loggingIn ? "等待登录…" : "独立登录"}
                    </button>
                  </div>
                )}
                <div className="mh-agent-setting-row">
                  <div>
                    <b>Claude Code / OpenCode / Copilot</b>
                    <small>尚未实现 MoHen 本机执行适配。</small>
                  </div>
                  <span>待接入</span>
                </div>
              </div>
              <p className="mh-agent-catalog-note">
                WorkBuddy 使用独立账户，不复用其他软件的登录信息。可用额度请在官方账户中确认。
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
    );
    return props.settingsOnly ? (
      <section className="mh-settings-page" aria-label="设置页面">
        {content}
      </section>
    ) : (
      <AgentDialog label="Agent 设置" close={() => setSettings(null)}>
        {content}
      </AgentDialog>
    );
  }
  if (props.settingsOnly) return settingsPanel();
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
          title={approved.label + " · " + approved.description}
          aria-label="批准模式"
          aria-expanded={menu === "approval"}
          disabled={busy}
          onClick={() => setMenu(menu === "approval" ? null : "approval")}
        >
          <approved.Icon size={15} />
          <span>{approved.label}</span>
        </button>
        <div className="mh-agent-spacer" />
        <button
          ref={modelRef}
          className="mh-agent-model-trigger"
          aria-label="Agent 与模型"
          aria-expanded={menu === "model" || menu === "models"}
          title={`${selectedModel} · 思考程度${effortLabels[effectiveEffort] ?? effectiveEffort} · ${status?.message ?? "正在检测"}`}
          disabled={busy}
          onClick={() => setMenu(menu === "model" || menu === "models" ? null : "model")}
        >
          <i className="mh-agent-dot" data-ready={ready} />
          <span>{selectedModel}</span>
          <small>{effortLabels[effectiveEffort] ?? effectiveEffort}</small>
          <CaretDown size={12} />
        </button>
        <button
          className="mh-agent-send"
          aria-label={
            props.running
              ? "停止"
              : ready
                ? "发送"
                : provider === "workbuddy"
                  ? "暂不可发送"
                  : "连接 Agent"
          }
          title={
            props.running
              ? "停止"
              : ready
                ? "发送 · Ctrl+Enter"
                : provider === "workbuddy"
                  ? "暂不可发送 · " + (status?.message ?? gate.reason)
                  : "连接 Agent"
          }
          disabled={props.running ? props.stopping : props.sendDisabled}
          onClick={
            props.running ? props.onStop : ready ? props.onSend : () => openSettings("agents")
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
        <FloatingCard anchor={approvalRef.current} width={310} close={() => setMenu(null)}>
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
                  <i className="mh-agent-dot" data-ready={ready} /> {selectedModel}
                </b>
                <button onClick={() => setMenu("models")}>
                  切换模型 <CaretRight size={12} />
                </button>
              </div>
              <div className="mh-agent-effort-label">
                <span>思考程度</span>
                <strong>{effortLabels[effectiveEffort] ?? effectiveEffort}</strong>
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
                    {effortLabels[e] ?? e}
                  </button>
                ))}
              </div>
              {supportedEfforts.length === 1 && (
                <small className="mh-agent-catalog-note">
                  {selectedEntry?.reasoningControl === "unsupported"
                    ? "此模型明确没有可调思考档位。"
                    : "当前 Agent 尚未报告可调思考档位，将保留提供方默认设置。"}
                </small>
              )}
              {supportedEfforts.length > 1 && (
                <div className="mh-agent-effort-range">
                  <span>更快</span>
                  <span>更久</span>
                </div>
              )}
              {!selectedEntry && (
                <div className="mh-agent-catalog-note">
                  {provider === "sensenova"
                    ? "以商汤真实模型默认档位为准。"
                    : "CLI 默认或自定义模型可用档位由本机验证。"}
                </div>
              )}
              <div className="mh-agent-pop-footer">
                <button onClick={() => openSettings("agents")}>
                  <Gear size={14} /> 更多 Agent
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
                  <button
                    data-active={provider === "codex"}
                    onClick={() => chooseProvider("codex")}
                  >
                    <i className="mh-agent-dot" data-ready={provider === "codex" && ready} /> Codex
                  </button>
                  <button
                    data-active={provider === "sensenova"}
                    onClick={() => chooseProvider("sensenova")}
                  >
                    <i className="mh-agent-dot" data-ready={provider === "sensenova" && ready} />{" "}
                    SenseNova
                  </button>
                  <button
                    data-active={provider === "workbuddy"}
                    disabled={busy}
                    title={wb?.message}
                    onClick={() => chooseProvider("workbuddy")}
                  >
                    <i className="mh-agent-dot" data-ready={wbDisplay.sendable} /> WorkBuddy{" "}
                    <small>{wbDisplay.shortLabel}</small>
                  </button>
                  <button onClick={() => openSettings("agents")}>
                    <Plus size={13} /> 更多 Agent
                  </button>
                </aside>
                <div>
                  {provider === "codex" && (
                    <button
                      className="mh-agent-option"
                      aria-pressed={!prefs.model}
                      onClick={() => chooseModel("")}
                    >
                      <strong>本机默认模型</strong>
                      {!prefs.model && <Check size={15} />}
                    </button>
                  )}
                  {catalog?.models.map((m) => {
                    const selected = prefs.model
                      ? prefs.model === m.id
                      : provider !== "codex" && m.isDefault;
                    return (
                      <button
                        key={m.id}
                        className="mh-agent-option"
                        aria-pressed={selected}
                        disabled={
                          busy || m.selectable === false || (provider === "workbuddy" && !ready)
                        }
                        onClick={() => chooseModel(m.id)}
                        title={m.note ?? m.id}
                      >
                        <span>
                          <strong title={m.id}>{m.label}</strong>
                          {m.note && <small>{m.note}</small>}
                        </span>
                        {selected && <Check size={15} />}
                      </button>
                    );
                  })}
                  {provider === "codex" &&
                    prefs.model &&
                    !catalog?.models.some((m) => m.id === prefs.model) && (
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
                    {provider === "workbuddy"
                      ? (status?.message ?? "正在检测 WorkBuddy…")
                      : catalog?.source === "sensenova"
                        ? `商汤真实目录：${catalog.models.length} 个模型。标注未兼容或按量计费的模型不可选，实际免费额度以账户为准。`
                        : catalog?.source === "codex"
                          ? "来自本机 CLI 目录，实际账户可用性以发送结果为准。"
                          : provider === "sensenova"
                            ? "添加并验证商汤后可用。"
                            : "未取得模型目录，可使用本机默认或自定义 ID。"}
                  </div>
                  {provider === "sensenova" ? (
                    <button
                      className="mh-agent-option"
                      disabled={senseBusy || !props.onRefreshSenseNova}
                      onClick={async () => {
                        setSenseBusy(true);
                        try {
                          const result = await props.onRefreshSenseNova?.();
                          setSenseMessage(result?.message ?? "已刷新");
                        } catch {
                          setSenseMessage("商汤目录刷新失败。");
                        } finally {
                          setSenseBusy(false);
                        }
                      }}
                    >
                      <strong>{senseBusy ? "正在刷新…" : "刷新模型目录"}</strong>
                      <CaretRight size={13} />
                    </button>
                  ) : (
                    <button className="mh-agent-option" onClick={() => openSettings("agents")}>
                      <strong>{provider === "workbuddy" ? "连接与权限" : "自定义模型 ID"}</strong>
                      <CaretRight size={13} />
                    </button>
                  )}
                  {provider === "sensenova" && senseMessage && (
                    <div className="mh-agent-catalog-note">{senseMessage}</div>
                  )}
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

/** The global route renders the existing Agent controls as a real page.
 * The current project/chat are optional, solely for busy-state protection. */
export function MohenGlobalAgentSettings({
  section,
  onSectionChange,
  onReturn,
  project = "",
  chat = "",
}: {
  section: MohenSettingsSection;
  onSectionChange: (section: MohenSettingsSection) => void;
  onReturn?: () => void;
  project?: string;
  chat?: string;
}) {
  const [preferences, update] = useAgentPreferences();
  const agent = useMohenAgent(project, chat, preferences.provider ?? "codex");
  const refresh = async () => {
    await agent.detect();
    await agent.refreshCatalog();
  };
  return (
    <MohenAgentComposer
      settingsOnly
      settingsSection={section}
      onSettingsSectionChange={onSectionChange}
      onSettingsReturn={onReturn}
      status={agent.status}
      providers={agent.providers}
      catalog={agent.catalog}
      preferences={preferences}
      onPreferences={update}
      onConnectSenseNova={async (key) => {
        const result = await connectSenseNova(key);
        await refresh();
        return result;
      }}
      onRefreshSenseNova={async () => {
        const result = await refreshSenseNova();
        await refresh();
        return result;
      }}
      onDisconnectSenseNova={async () => {
        const result = await disconnectSenseNova();
        await refresh();
        return result;
      }}
      uploading={false}
      uploadDisabled
      sendDisabled
      sending={false}
      running={agent.runs.some((run) => run.state === "running" || run.state === "stopping")}
      stopping={false}
      onUpload={() => {}}
      onSend={() => {}}
      onStop={() => {}}
      onDetect={refresh}
      onCopy={() => {}}
      onRecord={() => {}}
      onBackup={() => {}}
      handoffDisabled
      connectSignal={0}
    />
  );
}
