// Workbench process recording. Browser capture always requires the user's
// native screen/tab picker. Never records audio, chooses a surface, or starts
// on page load without a user gesture.
import { useSyncExternalStore } from "react";
import {
  captureDesktopWorkbench,
  desktopCanStartFor,
  desktopRecordingUnavailable,
  DESKTOP_RECORDING_MESSAGE,
  isElectronDesktop,
} from "./mohenDesktopRecording";
export {
  desktopRecordingUnavailable,
  DESKTOP_RECORDING_MESSAGE,
  isElectronDesktop,
  DESKTOP_RECORDING_DESCRIPTION,
} from "./mohenDesktopRecording";

export type RecordingState = {
  status: "idle" | "requesting" | "recording" | "stopping";
  auto: boolean;
  project: string | null;
  started: number | null;
  error: string | null;
};
const AUTO_KEY = "mohen.screen-record.auto.v1";
function getAuto() {
  if (desktopRecordingUnavailable()) return false;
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
type RecordingSession = {
  project: string;
  stream: MediaStream | null;
  recorder: MediaRecorder | null;
  chunks: Blob[];
  bytes: number;
  closed: boolean;
  stopDesktop?: () => void;
};
let session: RecordingSession | null = null;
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
  if (desktopRecordingUnavailable()) {
    patch({ auto: false, error: DESKTOP_RECORDING_MESSAGE });
    return;
  }
  try {
    localStorage.setItem(AUTO_KEY, auto ? "1" : "0");
  } catch {
    /* preferences optional */
  }
  patch({ auto });
}
function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

function finishSession(active: RecordingSession, save: boolean) {
  if (active.closed) return;
  active.closed = true;
  try {
    if (save && active.recorder) {
      const blob = new Blob(active.chunks, { type: active.recorder.mimeType });
      if (blob.size) downloadRecording(active.project, blob);
    }
  } catch {
    if (session === active) patch({ error: "录屏文件下载失败。" });
  } finally {
    active.stopDesktop?.();
    active.stopDesktop = undefined;
    stopTracks(active.stream);
    active.stream = null;
    active.recorder = null;
    active.chunks = [];
    active.bytes = 0;
    if (session === active) {
      session = null;
      patch({ status: "idle", project: null, started: null });
    }
  }
}

export function stopScreenRecording() {
  const active = session;
  if (!active || active.closed) return;
  if (!active.recorder) {
    // A native picker is outside our UI. Do not start recording if its result
    // arrives after the user left this project or cancelled this request.
    finishSession(active, false);
    return;
  }
  if (active.recorder.state === "inactive") {
    // A normal stop is already waiting for its final data/onstop event.
    if (state.status !== "stopping") finishSession(active, true);
    return;
  }
  if (state.status === "stopping") return;
  patch({ status: "stopping" });
  try {
    active.recorder.stop();
  } catch {
    patch({ error: "停止录屏失败，尝试保存已录制片段。" });
    finishSession(active, true);
  }
}

/** Route changes outside the normal nav path (including browser Back) still end the old session. */
export function stopRecordingForProjectChange(project?: string) {
  if (session && session.project !== project) stopScreenRecording();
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
  if (desktopRecordingUnavailable()) {
    patch({ error: DESKTOP_RECORDING_MESSAGE });
    return false;
  }
  if (state.status !== "idle" || session) return false;
  const desktop = isElectronDesktop();
  if (desktop && !desktopCanStartFor(project)) {
    patch({ error: "请在当前项目中点击录屏并确认授权。" });
    return false;
  }
  if (
    (!desktop && !navigator.mediaDevices?.getDisplayMedia) ||
    typeof MediaRecorder === "undefined"
  ) {
    patch({ error: "此浏览器暂不支持录屏。" });
    return false;
  }
  const active: RecordingSession = {
    project,
    stream: null,
    recorder: null,
    chunks: [],
    bytes: 0,
    closed: false,
  };
  session = active;
  patch({ status: "requesting", project, error: null });
  try {
    const captured = desktop
      ? await captureDesktopWorkbench({
          active: () => session === active && !active.closed,
          registerStop: (stop) => {
            active.stopDesktop = stop;
            if (session !== active || active.closed) stop();
          },
          onFailure: (message) => {
            if (session !== active || active.closed) return;
            patch({ error: message });
            stopScreenRecording();
          },
        })
      : await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 30 } },
          audio: false,
        });
    if (!captured) {
      if (session === active && !active.closed) finishSession(active, false);
      return false;
    }
    if (session !== active || active.closed) {
      stopTracks(captured);
      return false;
    }
    active.stream = captured;
    const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    if (!type) throw new Error("当前浏览器不支持 WebM 录制。");
    const recorder = new MediaRecorder(captured, { mimeType: type, videoBitsPerSecond: 4_000_000 });
    active.recorder = recorder;
    recorder.ondataavailable = (e) => {
      if (active.closed || session !== active || !e.data.size) return;
      active.chunks.push(e.data);
      active.bytes += e.data.size;
      if (active.bytes >= 768 * 1024 * 1024 && recorder.state === "recording") {
        patch({ error: "录屏已达到单次大小上限，自动保存。" });
        stopScreenRecording();
      }
    };
    recorder.onstop = () => {
      if (session === active) finishSession(active, true);
    };
    recorder.onerror = () => {
      if (active.closed || session !== active) return;
      patch({ error: "录屏过程中发生错误，尝试保存已录制片段。" });
      if (recorder.state === "inactive") finishSession(active, true);
      else stopScreenRecording();
    };
    captured.getVideoTracks()[0]?.addEventListener(
      "ended",
      () => {
        if (session === active && !active.closed) stopScreenRecording();
      },
      { once: true },
    );
    recorder.start(1000);
    patch({ status: "recording", started: Date.now() });
    return true;
  } catch (e) {
    if (session !== active || active.closed) return false;
    patch({
      error:
        e instanceof Error && e.name === "NotAllowedError"
          ? "已取消或拒绝录屏授权。"
          : e instanceof Error
            ? e.message
            : "录屏启动失败。",
    });
    finishSession(active, false);
    return false;
  }
}
export function startAutoRecordingOnOpen(project: string) {
  if (desktopRecordingUnavailable()) return;
  if (!state.auto || state.status !== "idle") return;
  if (isElectronDesktop()) {
    if (!navigator.userActivation?.isActive) {
      patch({ error: "自动录屏仍需点击项目并确认本次授权。" });
      return;
    }
    // Existing project navigation sets the hash immediately after this call.
    // Request native consent only after the exact target project becomes current.
    queueMicrotask(() => {
      if (state.auto && state.status === "idle" && desktopCanStartFor(project))
        void startScreenRecording(project);
    });
    return;
  }
  if (navigator.userActivation && !navigator.userActivation.isActive) {
    patch({ error: "自动录屏需要点击录屏并选择录制范围。" });
    return;
  }
  void startScreenRecording(project);
}
