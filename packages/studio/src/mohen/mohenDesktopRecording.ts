import { toHexColor } from "../components/editor/colorValue";
import { parseProjectIdFromHash } from "../utils/projectRouting";

type NativeFrame =
  | { status: "pending" | "waiting" }
  | { status: "denied"; message?: string }
  | { status: "frame"; width: number; height: number; bytes: Uint8Array };
type WorkbenchRecordingBridge = {
  start(): Promise<{ status: "pending"; token: string } | { status: "denied"; message?: string }>;
  nextFrame(token: string): Promise<NativeFrame>;
  stop(token: string): Promise<{ status: "stopped" | "denied" }>;
};
declare global {
  interface Window {
    mohenWorkbenchRecording?: WorkbenchRecordingBridge;
  }
}

export const DESKTOP_RECORDING_MESSAGE = "当前桌面录屏不可用，请使用网页端录制。";
export const DESKTOP_RECORDING_DESCRIPTION =
  "仅录制当前墨痕工作台网页内容（无音频），每次开始均需原生确认；切换项目或关闭窗口停止。";
export function isElectronDesktop() {
  return typeof navigator !== "undefined" && /\bElectron\/\d/i.test(navigator.userAgent);
}
function recordingBridge() {
  return typeof window === "undefined" ? undefined : window.mohenWorkbenchRecording;
}
export function desktopRecordingUnavailable() {
  const bridge = recordingBridge();
  return (
    isElectronDesktop() &&
    (!bridge ||
      typeof bridge.start !== "function" ||
      typeof bridge.nextFrame !== "function" ||
      typeof bridge.stop !== "function" ||
      typeof HTMLCanvasElement === "undefined" ||
      typeof HTMLCanvasElement.prototype.captureStream !== "function" ||
      typeof createImageBitmap !== "function")
  );
}
export function desktopCanStartFor(project: string) {
  return (
    !!navigator.userActivation?.isActive && parseProjectIdFromHash(window.location.hash) === project
  );
}
const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * Native consent and capture remain in the main process. Renderer draws only
 * bounded, sequentially-pulled workbench JPEG frames to an unattached canvas;
 * the ordinary MediaRecorder path encodes the video (never audio).
 */
export async function captureDesktopWorkbench({
  active,
  registerStop,
  onFailure,
}: {
  active: () => boolean;
  registerStop: (stop: () => void) => void;
  onFailure: (message: string) => void;
}): Promise<MediaStream | null> {
  const bridge = recordingBridge();
  if (!bridge || desktopRecordingUnavailable()) throw new Error(DESKTOP_RECORDING_MESSAGE);
  const start = await bridge.start();
  if (start.status !== "pending") throw new Error(start.message ?? "录屏授权未开启。");
  const { token } = start;
  let stopped = false;
  let stream: MediaStream | null = null;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    void bridge.stop(token).catch(() => {});
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
  };
  registerStop(stop);
  const live = () => active() && !stopped;
  if (!live()) {
    stop();
    return null;
  }
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    stop();
    throw new Error("录屏画布不可用。");
  }
  const ctx = context;
  // Resolve the palette once, not per recording frame. Canvas cannot use a CSS
  // variable directly; retain the original letterbox if styles are unavailable.
  const letterboxColor =
    getComputedStyle(document.documentElement)
      .getPropertyValue("--mohen-palette-desktop-header")
      .trim() || toHexColor({ red: 27, green: 32, blue: 36 });

  async function draw(frame: Extract<NativeFrame, { status: "frame" }>, first: boolean) {
    if (
      !(frame.bytes instanceof Uint8Array) ||
      frame.bytes.length === 0 ||
      frame.bytes.length > 1_000_000 ||
      !Number.isInteger(frame.width) ||
      !Number.isInteger(frame.height) ||
      frame.width <= 0 ||
      frame.height <= 0 ||
      frame.width > 1280 ||
      frame.height > 720
    )
      throw new Error("录屏帧超出安全范围。");
    const image = await createImageBitmap(
      new Blob([new Uint8Array(frame.bytes).buffer], { type: "image/jpeg" }),
    );
    try {
      if (!live()) return false;
      if (image.width !== frame.width || image.height !== frame.height)
        throw new Error("录屏帧尺寸无效。");
      if (first) {
        canvas.width = frame.width;
        canvas.height = frame.height;
      }
      const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
      const w = image.width * scale,
        h = image.height * scale;
      ctx.fillStyle = letterboxColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      return true;
    } finally {
      image.close();
    }
  }

  try {
    // No MediaRecorder or canvas capture begins until the first actual frame,
    // which itself is only returned after the native consent dialog.
    while (live()) {
      const frame = await bridge.nextFrame(token);
      if (!live()) break;
      if (frame.status === "denied") throw new Error(frame.message ?? "录屏授权已取消。");
      if (frame.status === "frame" && (await draw(frame, true))) {
        stream = canvas.captureStream(10);
        if (stream.getAudioTracks().length || stream.getVideoTracks().length !== 1) {
          throw new Error("录屏视频轨道不可用。");
        }
        const captured = stream;
        // Single sequential pull; no image queue or concurrent requests.
        void (async () => {
          try {
            while (live()) {
              await delay(100);
              if (!live()) return;
              const next = await bridge.nextFrame(token);
              if (!live()) return;
              if (next.status === "denied") throw new Error(next.message ?? "录屏授权已结束。");
              if (next.status === "frame") await draw(next, false);
            }
          } catch (error) {
            if (live()) onFailure(error instanceof Error ? error.message : "录屏连接中断。");
          }
        })();
        return captured;
      }
      await delay(150);
    }
    stop();
    return null;
  } catch (error) {
    stop();
    throw error;
  }
}
