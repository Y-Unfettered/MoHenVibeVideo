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
import type { AgentModelCatalog } from "./mohenAgentClient";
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
function mount(initial = defaultAgentPreferences, onChange = vi.fn(), onSend = vi.fn()) {
  function Harness() {
    const [prefs, setPrefs] = useState<AgentComposerPreferences>(initial);
    return (
      <MohenAgentComposer
        preferences={prefs}
        onPreferences={(next) => {
          setPrefs(next);
          onChange(next);
        }}
        status={{ state: "ready", message: "已登录" }}
        catalog={catalog}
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
      b.textContent?.includes("请求批准"),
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
  it("does not invent WorkBuddy login or send a task on opening settings", () => {
    const send = vi.fn();
    mount(defaultAgentPreferences, vi.fn(), send);
    click("Agent 与模型");
    click("切换模型");
    const button = [
      ...document.querySelectorAll<HTMLButtonElement>(".mh-agent-picker-grid aside button"),
    ].find((b) => b.textContent?.includes("WorkBuddy"));
    act(() => button?.click());
    expect(document.querySelector("dialog")?.textContent).toContain("尚未直接连接");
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
  it("scopes remembered consent by project and model, and revokes on reconnection", () => {
    revokeCloudGrants();
    const revision = cloudConsentRevision();
    expect(hasCloudGrant("a", "model-1")).toBe(false);
    grantCloudForProject("a", "model-1");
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
});
