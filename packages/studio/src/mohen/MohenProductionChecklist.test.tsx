// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MohenProductionChecklist } from "./MohenProductionChecklist";
import { studioFileContentVersion, studioFileRevision } from "../utils/studioFileVersion";
import { emptyProductionChecklist, serializeProductionChecklist } from "./mohenProductionChecklistModel";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const file = (checked: ("script" | "range")[] = []) =>
  serializeProductionChecklist({ ...emptyProductionChecklist(), checked });
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const files = new Map<string, string>();
const calls: {
  project: string;
  expected: string | null;
  missing: string | null;
  content: string;
}[] = [];
function button(label: string) {
  return [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (entry) => entry.textContent?.trim() === label || entry.getAttribute("aria-label") === label,
  )!;
}
async function click(label: string) {
  const item = button(label);
  expect(item).toBeTruthy();
  await act(async () => item.click());
  if (label === "制作流程清单" || label === "保存清单") {
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[aria-busy="true"]')).toBeNull();
    });
  }
}

beforeEach(() => {
  files.clear();
  calls.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const project = input.match(/\/projects\/([^/]+)\/files\/mohen-production.json/)?.[1];
      if (!project) throw new Error("unexpected path " + input);
      const current = files.get(project);
      const version = current === undefined ? null : await studioFileContentVersion(current);
      if (init?.method !== "PUT") return response({ content: current ?? "", version });
      const headers = new Headers(init.headers);
      const content = String(init.body);
      calls.push({
        project,
        content,
        expected: headers.get("If-Match"),
        missing: headers.get("If-None-Match"),
      });
      if (
        (current === undefined && headers.get("If-None-Match") !== "*") ||
        (current !== undefined && headers.get("If-Match") !== version)
      ) {
        return response({ currentVersion: version, currentContent: current ?? null }, 409);
      }
      files.set(project, content);
      return response({ version: await studioFileContentVersion(content) });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("production checklist dialog with native scoped writer", () => {
  it("writes explicit human marks to the correct project without composition revision changes, then reopens", async () => {
    const rev = studioFileRevision();
    await act(async () => root.render(<MohenProductionChecklist projectId="A" />));
    await click("制作流程清单");
    const marks = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(marks).toHaveLength(15);
    expect([...marks].every((mark) => !mark.checked)).toBe(true);
    await act(async () => marks[0]!.click());
    await click("保存清单");
    expect(calls).toEqual([
      { project: "A", content: file(["script"]), expected: null, missing: "*" },
    ]);
    expect(studioFileRevision()).toBe(rev);
    expect(host.textContent).toContain("已保存到当前工程");
    await click("关闭");
    await click("制作流程清单");
    expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    expect(calls).toHaveLength(1);
  });
  it("refuses to overwrite concurrent change and retains the local draft", async () => {
    files.set("A", file());
    await act(async () => root.render(<MohenProductionChecklist projectId="A" />));
    await click("制作流程清单");
    const marks = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => marks[0]!.click());
    files.set("A", file(["range"]));
    await click("保存清单");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("草稿仍保留");
    expect(files.get("A")).toBe(file(["range"]));
    expect(marks[0]!.checked).toBe(true);
    expect(button("关闭").disabled).toBe(true);
    await click("放弃本次修改");
    expect(host.querySelector("dialog")).toBeNull();
  });
  it("does not overwrite corrupted evidence data", async () => {
    files.set("A", "{broken");
    await act(async () => root.render(<MohenProductionChecklist projectId="A" />));
    await click("制作流程清单");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("未覆盖原文件");
    expect(button("保存清单").disabled).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
