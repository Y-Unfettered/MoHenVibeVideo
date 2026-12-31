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
        providers={[
          { id: "codex", label: "Codex", state: "ready", message: "已登录" },
          { id: "workbuddy", label: "WorkBuddy", state: "signed-out", message: "请先登录" },
        ]}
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
  it("rejects invalid persisted model and effort without changing the safe default", () => {
    localStorage.setItem(
      "mohen-agent-composer-v1",
      JSON.stringify({ model: "--unsafe", approval: "full", effort: "maximum" }),
    );
    expect(readAgentPreferences()).toEqual(defaultAgentPreferences);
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
