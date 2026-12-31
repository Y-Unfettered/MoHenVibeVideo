import { describe, expect, it } from "vitest";
import { localizeRenderStage } from "./renderLabels";

describe("localizeRenderStage", () => {
  it("maps known native stage messages to Chinese, preserving numbers", () => {
    expect(localizeRenderStage("Compiling composition", "zh")).toBe("正在编译合成");
    expect(localizeRenderStage("Measuring capture speed", "zh")).toBe("正在测量捕获速度");
    expect(localizeRenderStage("Starting browsers (1/3 ready)", "zh")).toBe(
      "正在启动浏览器（1/3 就绪）",
    );
    expect(localizeRenderStage("Capturing frame 71/288 (3 workers)", "zh")).toBe(
      "正在捕获帧 71/288（3 个工作进程）",
    );
    expect(localizeRenderStage("Capturing frame 3/3", "zh")).toBe("正在捕获帧 3/3");
    expect(localizeRenderStage("Encoding frame 40/40", "zh")).toBe("正在编码帧 40/40");
    expect(localizeRenderStage("Encoding video", "zh")).toBe("正在编码视频");
    expect(localizeRenderStage("Encoding GIF", "zh")).toBe("正在编码 GIF");
    expect(localizeRenderStage("Writing PNG sequence", "zh")).toBe("正在写入 PNG 序列");
  });

  it("keeps English locale and unknown text unchanged", () => {
    expect(localizeRenderStage("Capturing frame 71/288 (3 workers)", "en")).toBe(
      "Capturing frame 71/288 (3 workers)",
    );
    expect(localizeRenderStage("Compiling composition")).toBe("Compiling composition");
    expect(localizeRenderStage("constructor", "zh")).toBe("constructor");
    expect(localizeRenderStage("__proto__", "zh")).toBe("__proto__");
    expect(localizeRenderStage("FFmpeg exited with code 1: bad codec", "zh")).toBe(
      "FFmpeg exited with code 1: bad codec",
    );
  });
});
