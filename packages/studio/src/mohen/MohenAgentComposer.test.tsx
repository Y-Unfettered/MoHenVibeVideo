// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultAgentPreferences,
  MohenAgentComposer,
  readAgentPreferences,
  type AgentComposerPreferences,
} from "./MohenAgentComposer";
import type { AgentModelCatalog, AgentProvider, AgentStatus } from "./mohenAgentClient";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
const catalog: AgentModelCatalog = {
  source: "codex",
  models: [
    { id: "model-a", label: "Model A", isDefault: true, reasoningEfforts: ["low", "high"] },
    { id: "model-b", label: "Model B", isDefault: false, reasoningEfforts: ["medium", "xhigh"] },
  ],
};
const noop = () => {};
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  localStorage.clear();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});
function mount(
  initial = defaultAgentPreferences,
  onChange = vi.fn(),
  onSend = vi.fn(),
  extra: {
    sendBlockedReason?: string;
    catalog?: AgentModelCatalog;
    providers?: AgentProvider[];
    status?: AgentStatus;
  } = {},
) {
  function Harness() {
    const [prefs, setPrefs] = useState<AgentComposerPreferences>(initial);
    return (
      <MohenAgentComposer
        providers={
          extra.providers ?? [
            { id: "codex", label: "Codex", state: "ready", message: "已登录" },
            { id: "workbuddy", label: "WorkBuddy", state: "signed-out", message: "请先登录" },
          ]
        }
        preferences={prefs}
        onPreferences={(next) => {
          setPrefs(next);
          onChange(next);
        }}
        status={extra.status ?? { state: "ready", message: "已登录" }}
        catalog={extra.catalog ?? catalog}
        sendBlockedReason={extra.sendBlockedReason}
        uploading={false}
        uploadDisabled={false}
        sendDisabled={false}
        sending={false}
        running={false}
        stopping={false}
        onUpload={noop}
        onSend={onSend}
        onStop={noop}
        onDetect={async () => {}}
        onCopy={noop}
        onRecord={noop}
        onBackup={noop}
        handoffDisabled={false}
        connectSignal={0}
      />
    );
  }
  act(() => root.render(<Harness />));
}
function click(label: string) {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
  );
  expect(button).toBeTruthy();
  act(() => button?.click());
}
describe("MoHen Agent toolbar", () => {
  it("opens an approval popover outside the composer and applies selected mode", () => {
    const change = vi.fn();
    mount(defaultAgentPreferences, change);
    click("批准模式");
    expect(host.querySelector(".mh-agent-popover")).toBeNull();
    expect(document.body.querySelector(".mh-agent-popover")).toBeTruthy();
    const option = [...document.querySelectorAll<HTMLButtonElement>(".mh-agent-option")].find((b) =>
      b.textContent?.includes("发送前确认"),
    );
    act(() => option?.click());
    expect(change).toHaveBeenCalledWith({ ...defaultAgentPreferences, approval: "confirm" });
    expect(document.querySelector(".mh-agent-popover")).toBeNull();
  });
  it("uses discovered models and their own supported effort", () => {
    const change = vi.fn();
    mount(defaultAgentPreferences, change);
    click("Agent 与模型");
    click("切换模型");
    click("Model B");
    expect(change).toHaveBeenLastCalledWith({ ...defaultAgentPreferences, model: "model-b" });
    expect(document.querySelector(".mh-agent-efforts")?.textContent).toBe("默认中更高");
    click("更高");
    expect(change).toHaveBeenLastCalledWith({
      ...defaultAgentPreferences,
      model: "model-b",
      effort: "xhigh",
    });
  });
  it("shows real provider state/message in the model sidebar", () => {
    const send = vi.fn();
    const change = vi.fn();
    mount(defaultAgentPreferences, change, send);
    click("Agent 与模型");
    click("切换模型");
    const button = [
      ...document.querySelectorAll<HTMLButtonElement>(".mh-agent-picker-grid aside button"),
    ].find((b) => b.textContent?.includes("WorkBuddy"));
    expect(button?.textContent).toContain("待登录");
    expect(button?.textContent).not.toContain("待验证");
    expect(button?.title).toBe("请先登录");
    act(() => button?.click());
    expect(change).toHaveBeenLastCalledWith({
      ...defaultAgentPreferences,
      provider: "workbuddy",
      model: "",
      effort: "default",
    });
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects invalid persisted model but keeps a safe-shaped catalog tier", () => {
    localStorage.setItem(
      "mohen-agent-composer-v1",
      JSON.stringify({ model: "--unsafe", approval: "full", effort: "maximum" }),
    );
    // "maximum" is only a stored shape; resolveSendEffort drops it at send
    // time unless the selected model's real catalog lists it.
    expect(readAgentPreferences()).toEqual({ ...defaultAgentPreferences, effort: "maximum" });
  });
  it("keeps slash-namespaced model ids and max effort from preferences", () => {
    localStorage.setItem(
      "mohen-agent-composer-v1",
      JSON.stringify({
        provider: "workbuddy",
        approval: "project",
        model: "wb/default-1",
        effort: "max",
      }),
    );
    expect(readAgentPreferences()).toMatchObject({
      provider: "workbuddy",
      model: "wb/default-1",
      effort: "max",
    });
  });
});

describe("V15 provider switching", () => {
  it("defaults to codex and persists workbuddy choice", () => {
    expect(readAgentPreferences().provider).toBe("codex");
    localStorage.setItem(
      "mohen-agent-composer-v1",
      JSON.stringify({ provider: "workbuddy", approval: "project", model: "", effort: "default" }),
    );
    expect(readAgentPreferences().provider).toBe("workbuddy");
  });
});

describe("V15-002 WorkBuddy approval and send gate UI", () => {
  const workbuddyPrefs: AgentComposerPreferences = {
    ...defaultAgentPreferences,
    provider: "workbuddy",
    model: "wb/default",
    effort: "max",
  };
  const workbuddyCatalog: AgentModelCatalog = {
    source: "workbuddy",
    models: [
      { id: "wb/default", label: "WB Default", isDefault: true, reasoningEfforts: ["low", "max"] },
    ],
  };
  it("shows per-item approval only, never project-auto, for WorkBuddy", () => {
    mount(workbuddyPrefs, vi.fn(), vi.fn(), { catalog: workbuddyCatalog });
    expect(document.body.textContent).toContain("逐项批准");
    click("批准模式");
    const popover = document.body.querySelector(".mh-agent-popover");
    expect(popover?.textContent).toContain("允许一次");
    expect(popover?.textContent).not.toContain("项目内自动");
    expect(popover?.textContent).not.toContain("不逐条批准");
  });
  it("does not send when blocked; the button explains instead", () => {
    const send = vi.fn();
    mount(workbuddyPrefs, vi.fn(), send, {
      catalog: workbuddyCatalog,
      sendBlockedReason: "WorkBuddy 执行隔离尚未经后端确认，暂不可发送。",
    });
    click("暂不可发送");
    expect(send).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("暂不可发送");
  });
  it("labels the catalog max tier from the real catalog", () => {
    mount(workbuddyPrefs, vi.fn(), vi.fn(), { catalog: workbuddyCatalog });
    click("Agent 与模型");
    expect(document.body.querySelector(".mh-agent-efforts")?.textContent).toBe("默认低最高");
  });

  it("never presents isolation-unverified WorkBuddy as connected or usable", () => {
    mount(workbuddyPrefs, vi.fn(), vi.fn(), {
      catalog: workbuddyCatalog,
      sendBlockedReason: "WorkBuddy 执行隔离尚未经后端确认，暂不可发送。",
      status: { state: "ready", message: "已认证" },
      providers: [
        { id: "codex", label: "Codex", state: "ready", message: "已登录" },
        { id: "workbuddy", label: "WorkBuddy", state: "ready", message: "已认证" },
      ],
    });
    click("Agent 与模型");
    click("切换模型");
    const picker = [
      ...document.querySelectorAll<HTMLButtonElement>(".mh-agent-picker-grid aside button"),
    ].find((b) => b.textContent?.includes("WorkBuddy"));
    expect(picker?.textContent).toContain("不可发送");
    expect(picker?.textContent).not.toContain("已连接");
    expect(picker?.querySelector(".mh-agent-dot")?.getAttribute("data-ready")).toBe("false");
    click("添加 Agent");
    const option = [...document.querySelectorAll<HTMLButtonElement>(".mh-agent-option")].find((b) =>
      b.textContent?.includes("WorkBuddy"),
    );
    expect(option?.textContent).toContain("已认证 · 暂不可发送");
    expect(option?.textContent).not.toContain("已连接");
    expect(document.body.textContent).not.toContain("可在上方切换使用");
  });
});
