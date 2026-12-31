// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MohenCaptionPanelLayout } from "./MohenCaptionPanelLayout";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return { host, root };
}

describe("MohenCaptionPanelLayout", () => {
  it("keeps existing header and footer outside scrolling content as cue count and style controls grow", () => {
    const { host, root } = mount();
    const onImport = vi.fn();
    const render = (count: number, style = false) => {
      act(() =>
        root.render(
          <MohenCaptionPanelLayout
            header={
              <>
                <header className="mohen-caption-header">字幕精修</header>
                <div className="mohen-caption-tools">
                  <input aria-label="搜索字幕" />
                </div>
              </>
            }
            footer={
              <footer className="mohen-caption-footer">
                <button onClick={onImport}>导入 SRT</button>
                <input type="file" accept=".srt" hidden />
              </footer>
            }
          >
            {style && <section className="mohen-caption-style">文本样式</section>}
            <div className="mohen-caption-list">
              {Array.from({ length: count }, (_, i) => (
                <textarea key={i} aria-label={"字幕 " + (i + 1)} defaultValue={"Cue " + i} />
              ))}
            </div>
          </MohenCaptionPanelLayout>,
        ),
      );
    };
    render(5);
    const panel = host.querySelector(".mohen-caption-panel")!;
    const scroll = panel.querySelector(".mohen-caption-scroll")!;
    const footer = panel.querySelector("footer")!;
    const button = footer.querySelector("button")!;
    expect(scroll.parentElement).toBe(panel);
    expect(footer.parentElement).toBe(panel);
    expect(panel.querySelector(".mohen-caption-tools")!.parentElement).toBe(panel);
    expect(scroll.querySelector(".mohen-caption-list")!.children).toHaveLength(5);
    render(20, true);
    expect(panel.querySelector(".mohen-caption-scroll")).toBe(scroll);
    expect(panel.querySelector("footer")).toBe(footer);
    expect(scroll.querySelector(".mohen-caption-style")).not.toBeNull();
    expect(scroll.querySelector(".mohen-caption-list")!.children).toHaveLength(20);
    expect(scroll.contains(footer)).toBe(false);
    expect(scroll.contains(panel.querySelector(".mohen-caption-tools"))).toBe(false);
    act(() => button.click());
    expect(onImport).toHaveBeenCalledOnce();
  });

  it("renders protected or loading content without exposing import controls", () => {
    const { host, root } = mount();
    act(() =>
      root.render(
        <MohenCaptionPanelLayout header={<header>字幕精修</header>}>
          <p>当前工程没有 MoHen 管理字幕轨</p>
        </MohenCaptionPanelLayout>,
      ),
    );
    expect(host.querySelector(".mohen-caption-scroll")!.textContent).toContain(
      "没有 MoHen 管理字幕轨",
    );
    expect(host.querySelector("footer")).toBeNull();
    expect(host.querySelector('input[type="file"]')).toBeNull();
  });
});
