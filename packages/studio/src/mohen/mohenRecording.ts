// Workbench process recording. Browser capture always requires the user's
// native screen/tab picker. Never records audio, chooses a surface, or starts
// on page load without a user gesture.
import { useSyncExternalStore } from "react";

export type RecordingState = {
  status: "idle" | "requesting" | "recording" | "stopping";
  auto: boolean;
  project: string | null;
  started: number | null;
  error: string | null;
};
const AUTO_KEY = "mohen.screen-record.auto.v1";
function getAuto() {
  try {
    return localStorage.getItem(AUTO_KEY) === "1";
  } catch {
    return false;
  }
}
let state: RecordingState = {
  status: "idle",
  auto: getAuto(),
  project: null,
  started: null,
  error: null,
};
let recorder: MediaRecorder | null = null,
  stream: MediaStream | null = null,
  chunks: Blob[] = [],
  bytes = 0;
const listeners = new Set<() => void>();
function patch(value: Partial<RecordingState>) {
  state = { ...state, ...value };
  listeners.forEach((fn) => fn());
}
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const snapshot = () => state;
export function useMohenRecording() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
export function setAutoRecording(auto: boolean) {
  try {
    localStorage.setItem(AUTO_KEY, auto ? "1" : "0");
  } catch {
    /* preferences optional */
  }
  patch({ auto });
}
function stopTracks() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
}
export function stopScreenRecording() {
  if (recorder && recorder.state !== "inactive") {
    patch({ status: "stopping" });
    recorder.stop();
  } else if (state.status === "recording") {
    stopTracks();
    patch({ status: "idle", project: null, started: null });
  }
}
function downloadRecording(project: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const safe = project.replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 60) || "MoHen";
  a.href = url;
  a.download = safe + "-制作过程-" + new Date().toISOString().replace(/[:.]/g, "-") + ".webm";
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export async function startScreenRecording(project: string): Promise<boolean> {
  if (state.status !== "idle") return false;
  if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
    patch({ error: "此浏览器暂不支持录屏。" });
    return false;
  }
  patch({ status: "requesting", project, error: null });
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 } },
      audio: false,
    });
    const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    if (!type) throw new Error("当前浏览器不支持 WebM 录制。");
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4_000_000 });
    const active = recorder;
    chunks = [];
    bytes = 0;
    active.ondataavailable = (e) => {
      if (!e.data.size) return;
      chunks.push(e.data);
      bytes += e.data.size;
      if (bytes >= 768 * 1024 * 1024 && active.state === "recording") {
        patch({ error: "录屏已达到单次大小上限，自动保存。" });
        stopScreenRecording();
      }
    };
    active.onstop = () => {
      try {
        const blob = new Blob(chunks, { type: active.mimeType });
        if (blob.size) downloadRecording(project, blob);
      } catch {
        patch({ error: "录屏文件下载失败。" });
      } finally {
        stopTracks();
        chunks = [];
        bytes = 0;
        recorder = null;
        patch({ status: "idle", project: null, started: null });
      }
    };
    active.onerror = () => {
      patch({ error: "录屏过程中发生错误，尝试保存已录制片段。" });
      stopScreenRecording();
    };
    stream.getVideoTracks()[0]?.addEventListener("ended", stopScreenRecording, { once: true });
    active.start(1000);
    patch({ status: "recording", started: Date.now() });
    return true;
  } catch (e) {
    stopTracks();
    recorder = null;
    patch({
      status: "idle",
      project: null,
      started: null,
      error:
        e instanceof Error && e.name === "NotAllowedError"
          ? "已取消或拒绝录屏授权。"
          : e instanceof Error
            ? e.message
            : "录屏启动失败。",
    });
    return false;
  }
}
export function startAutoRecordingOnOpen(project: string) {
  if (!state.auto || state.status !== "idle") return;
  if (navigator.userActivation && !navigator.userActivation.isActive) {
    patch({ error: "自动录屏需要点击录屏并选择录制范围。" });
    return;
  }
  void startScreenRecording(project);
}
