// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultAgentPreferences,
  MohenAgentComposer,
  readAgentPreferences,
  type AgentComposerPreferences,
  selectedApproval,
  AgentPermissionDialog,
} from "./MohenAgentComposer";
import {
  cloudConsentRevision,
  grantCloudForProject,
  hasCloudGrant,
  revokeCloudGrants,
} from "./mohenAgentConsent";
import type { AgentModelCatalog, AgentProviderStatus } from "./mohenAgentClient";
import { MohenSettingsNavigationContext, type MohenSettingsSection } from "./mohenSettingsRoute";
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
    navigateSettings?: (section: MohenSettingsSection) => void;
    sendBlockedReason?: string;
    catalog?: AgentModelCatalog;
    providers?: AgentProviderStatus[];
    executionModes?: import("./mohenAgentClient").AgentExecutionMode[];
  } = {},
) {
  function Harness() {
    const [prefs, setPrefs] = useState<AgentComposerPreferences>(initial);
    return (
      <MohenSettingsNavigationContext.Provider value={extra.navigateSettings ?? null}>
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
          status={{ state: "ready", message: "已登录", executionModes: extra.executionModes }}
          catalog={extra.catalog ?? catalog}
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
      </MohenSettingsNavigationContext.Provider>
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
      b.textContent?.includes("请求批准"),
    );
    act(() => option?.click());
    expect(change).toHaveBeenCalledWith({ ...defaultAgentPreferences, approval: "confirm" });
    expect(document.querySelector(".mh-agent-popover")).toBeNull();
  });
  it("routes composer approval customization and add Agent to the real settings page", () => {
    const navigateSettings = vi.fn();
    mount(defaultAgentPreferences, vi.fn(), vi.fn(), { navigateSettings });
    click("批准模式");
    click("自定义");
    expect(navigateSettings).toHaveBeenLastCalledWith("permissions");
    expect(document.querySelector("dialog.mh-agent-dialog")).toBeNull();
    click("Agent 与模型");
    click("切换模型");
    const add = [...document.querySelectorAll<HTMLButtonElement>(".mh-agent-popover button")].find(
      (b) => b.textContent?.includes("添加 Agent"),
    )!;
    expect(add).toBeTruthy();
    act(() => add.click());
    expect(navigateSettings).toHaveBeenLastCalledWith("agents");
    expect(document.querySelector("dialog.mh-agent-dialog")).toBeNull();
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
  it("does not invent WorkBuddy login or send a task on opening settings", () => {
    const send = vi.fn();
    mount(defaultAgentPreferences, vi.fn(), send);
    click("Agent 与模型");
    click("切换模型");
    const button = [
      ...document.querySelectorAll<HTMLButtonElement>(".mh-agent-picker-grid aside button"),
    ].find((b) => b.textContent?.includes("WorkBuddy"));
    act(() => button?.click());
    click("暂不可发送");
    expect(document.querySelector("dialog")?.textContent).toContain("请先登录");
    expect(send).not.toHaveBeenCalled();
  });
  it("defaults cloud requests to confirmation, allows explicit project mode without enabling full access", () => {
    const initial: AgentComposerPreferences = { ...defaultAgentPreferences, provider: "sensenova" };
    const change = vi.fn();
    mount(initial, change);
    expect(selectedApproval(initial)).toBe("confirm");
    click("批准模式");
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".mh-agent-option")];
    expect(buttons.find((b) => b.textContent?.includes("完全访问权限"))?.disabled).toBe(true);
    expect(
      buttons.find((b) => b.textContent?.includes("请求批准"))?.getAttribute("aria-pressed"),
    ).toBe("true");
    act(() => buttons.find((b) => b.textContent?.includes("帮我批准"))?.click());
    expect(change).toHaveBeenCalledWith({ ...initial, cloudApproval: "project" });
  });
  it("does not enable unrestricted access in non-desktop mode", () => {
    const change = vi.fn();
    mount(defaultAgentPreferences, change);
    click("批准模式");
    expect(
      [...document.querySelectorAll<HTMLButtonElement>(".mh-agent-option")].find((b) =>
        b.textContent?.includes("完全访问权限"),
      )?.disabled,
    ).toBe(true);
    expect(change).not.toHaveBeenCalled();
  });
  it("shows full mode only when the provider declares it and the native bridge exists", () => {
    const change = vi.fn();
    window.mohenDesktopAgentAccess = {
      authorizeFull: vi.fn(async () => null),
      revokeFull: vi.fn(async () => {}),
    };
    try {
      mount(defaultAgentPreferences, change, vi.fn(), {
        executionModes: ["confirm", "project", "full"],
      });
      click("批准模式");
      const button = [...document.querySelectorAll<HTMLButtonElement>(".mh-agent-option")].find(
        (b) => b.textContent?.includes("完全访问权限"),
      );
      expect(button?.disabled).toBe(false);
      act(() => button?.click());
      expect(change).toHaveBeenCalledWith({ ...defaultAgentPreferences, approval: "full" });
      expect(window.mohenDesktopAgentAccess.authorizeFull).not.toHaveBeenCalled();
    } finally {
      delete window.mohenDesktopAgentAccess;
    }
  });
  it("scopes remembered consent by project and model, and revokes on reconnection", () => {
    revokeCloudGrants();
    const revision = cloudConsentRevision();
    expect(hasCloudGrant("a", "model-1")).toBe(false);
    grantCloudForProject("a", "model-1");
    expect(hasCloudGrant("a", "model-1")).toBe(true);
    expect(hasCloudGrant("a", "model-1", "workbuddy")).toBe(false);
    grantCloudForProject("a", "model-1", "workbuddy");
    expect(hasCloudGrant("a", "model-1", "workbuddy")).toBe(true);
    revokeCloudGrants("workbuddy");
    expect(hasCloudGrant("a", "model-1")).toBe(true);
    expect(hasCloudGrant("b", "model-1")).toBe(false);
    expect(hasCloudGrant("a", "model-2")).toBe(false);
    revokeCloudGrants();
    expect(cloudConsentRevision()).toBeGreaterThan(revision);
    expect(hasCloudGrant("a", "model-1")).toBe(false);
  });
  it("explicitly discloses cloud transfer and remembers only after confirmation", () => {
    const confirm = vi.fn();
    act(() =>
      root.render(
        <AgentPermissionDialog
          provider="sensenova"
          model="6.8"
          projectName="测试"
          remember
          onClose={noop}
          onConfirm={confirm}
        />,
      ),
    );
    expect(document.querySelector("dialog")?.textContent).toContain("本次工作台会话内");
    expect(confirm).not.toHaveBeenCalled();
    click("确认并记住本项目");
    expect(confirm).toHaveBeenCalledOnce();
  });
  it("rejects invalid persisted model and effort without changing the safe default", () => {
    localStorage.setItem(
      "mohen-agent-composer-v1",
      JSON.stringify({ model: "--unsafe", approval: "full", effort: "maximum" }),
    );
    expect(readAgentPreferences()).toEqual(defaultAgentPreferences);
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
  it("offers both WorkBuddy project approval and request approval", () => {
    const change = vi.fn();
    mount(workbuddyPrefs, change, vi.fn(), { catalog: workbuddyCatalog });
    expect(selectedApproval(workbuddyPrefs)).toBe("confirm");
    click("批准模式");
    const buttons = [
      ...document.querySelectorAll<HTMLButtonElement>(".mh-agent-popover .mh-agent-option"),
    ];
    expect(
      buttons.find((b) => b.textContent?.includes("请求批准"))?.getAttribute("aria-pressed"),
    ).toBe("true");
    act(() => buttons.find((b) => b.textContent?.includes("帮我批准"))?.click());
    expect(change).toHaveBeenCalledWith({ ...workbuddyPrefs, workBuddyApproval: "project" });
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
  it("shows the real send gate in both the WorkBuddy picker and settings", () => {
    const send = vi.fn();
    mount(workbuddyPrefs, vi.fn(), send, {
      catalog: workbuddyCatalog,
      providers: [{ id: "workbuddy", label: "WorkBuddy", state: "ready", message: "已认证" }],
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
    const dialog = document.querySelector("dialog");
    expect(dialog?.textContent).toContain("WorkBuddy · 已认证 · 暂不可发送");
    expect(send).not.toHaveBeenCalled();
  });
  it("labels the catalog max tier from the real catalog", () => {
    mount(workbuddyPrefs, vi.fn(), vi.fn(), { catalog: workbuddyCatalog });
    click("Agent 与模型");
    expect(document.body.querySelector(".mh-agent-efforts")?.textContent).toBe("默认低最高");
  });
});
