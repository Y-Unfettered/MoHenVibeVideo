// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MohenAgentMarkdown } from "./MohenAgentMarkdown";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
function render(text: string) {
  act(() => root.render(<MohenAgentMarkdown text={text} />));
}

describe("Safe GFM Agent replies", () => {
  it("renders headings, emphasis, nested lists, table cells, code and quotes without markup symbols", () => {
    render(
      "## 画面元素\n\n使用 **HTML**、*CSS* 和 `GSAP`。\n\n- 标题\n  - 动画\n- 字幕\n\n3. 先检查\n4. 再导出\n\n| 时间 | 场景 |\n|---:|:---|\n| 1 秒 | **入场** |\n| 8 秒 | `end` |\n\n> 检查完成\n\n```html\n<div>标题</div>\n```\n\n---",
    );
    expect(host.querySelector("h2")?.textContent).toBe("画面元素");
    expect(host.querySelector("strong")?.textContent).toBe("HTML");
    expect(host.querySelector("em")?.textContent).toBe("CSS");
    expect(host.querySelector("ul ul li")?.textContent).toBe("动画");
    expect(host.querySelector("ol")?.start).toBe(3);
    expect(host.querySelectorAll("thead th")).toHaveLength(2);
    expect(host.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(host.querySelector("tbody td strong")?.textContent).toBe("入场");
    expect(host.querySelector("blockquote")?.textContent).toBe("检查完成");
    expect(host.querySelector("pre code")?.textContent).toBe("<div>标题</div>");
    expect(host.querySelector("pre div")).toBeNull();
    expect(host.querySelector("hr")).not.toBeNull();
    expect(host.querySelector(".mh-agent-md-table-wrap")).not.toBeNull();
    expect(host.querySelector(".mh-agent-md-code-bar button")?.getAttribute("aria-label")).toBe(
      "复制代码",
    );
  });
  it("uses actual AST for inline code, escapes, entities, tasks and multiline text", () => {
    render(
      "a\\*b &amp; `x  y`\n第二行  \n第三行\n\n- [x] 已检查\n- [ ] 未检查\n\n~~已废弃~~\n\n    a\n    b",
    );
    expect(host.querySelector("p")?.textContent).toContain("a*b & x  y");
    expect(host.querySelector("br")).not.toBeNull();
    const boxes = [...host.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    expect(boxes.map((x) => [x.checked, x.disabled])).toEqual([
      [true, true],
      [false, true],
    ]);
    expect(host.querySelector("del")?.textContent).toBe("已废弃");
    expect(host.querySelector("pre code")?.textContent).toBe("a\nb");
  });
  it("never interprets generated raw HTML or automatically fetches images", () => {
    render(
      "<script>alert('owned')</script>\n\n<img src=x onerror=alert(2)>\n\n[安全](https://example.com/a) [危险](javascript:alert(1)) [本地](file:///C:/secret) ![远程图片](https://example.com/pixel)\n\n<span onmouseover=alert(3)>原文</span>",
    );
    expect(host.querySelector("script, img, iframe, object, embed")).toBeNull();
    expect(host.querySelectorAll("a")).toHaveLength(1);
    expect(host.querySelector("a")?.getAttribute("href")).toBe("https://example.com/a");
    expect(host.querySelector("a")?.getAttribute("rel")).toContain("noopener");
    expect(host.textContent).toContain("<script>alert('owned')</script>");
    expect(host.textContent).toContain("图片：远程图片");
    expect(host.textContent).toContain("危险");
  });
});
