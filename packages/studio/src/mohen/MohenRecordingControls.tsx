import { useEffect, useState } from "react";
import {
  useMohenRecording,
  startScreenRecording,
  stopScreenRecording,
  stopRecordingForProjectChange,
  setAutoRecording,
  desktopRecordingUnavailable,
  DESKTOP_RECORDING_MESSAGE,
} from "./mohenRecording";
import "./mohen.css";
export function MohenRecordingControls({ project }: { project?: string }) {
  const record = useMohenRecording(),
    [seconds, setSeconds] = useState(0);
  useEffect(() => {
    stopRecordingForProjectChange(project);
  }, [project]);
  useEffect(() => {
    if (record.status !== "recording" || record.started === null) {
      setSeconds(0);
      return;
    }
    const tick = () => setSeconds(Math.floor((Date.now() - record.started!) / 1000));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [record.status, record.started]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (record.status === "recording") e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [record.status]);
  const desktop = desktopRecordingUnavailable();
  const clock =
    String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
  return (
    <div
      className="mohen-record-controls"
      title={
        desktop
          ? DESKTOP_RECORDING_MESSAGE
          : (record.error ?? "录制制作界面，停止后下载 WebM 视频（不录制音频）。")
      }
    >
      {record.status === "recording" ? (
        <button className="mohen-record-active" onClick={stopScreenRecording}>
          ● {clock} 停止
        </button>
      ) : project ? (
        <button
          disabled={desktop || record.status !== "idle"}
          title={desktop ? DESKTOP_RECORDING_MESSAGE : undefined}
          aria-label={desktop ? DESKTOP_RECORDING_MESSAGE : undefined}
          onClick={() => project && void startScreenRecording(project)}
        >
          {record.status === "requesting"
            ? "等待授权…"
            : record.status === "stopping"
              ? "保存录屏…"
              : "● 录屏"}
        </button>
      ) : null}
      <label
        title={
          desktop
            ? DESKTOP_RECORDING_MESSAGE
            : "进入项目时主动请求开始录屏；浏览器仍要求选择录制范围。"
        }
      >
        <input
          type="checkbox"
          checked={!desktop && record.auto}
          disabled={desktop}
          aria-label={desktop ? DESKTOP_RECORDING_MESSAGE : undefined}
          onChange={(e) => setAutoRecording(e.target.checked)}
        />{" "}
        自动录屏
      </label>
      {record.error && (
        <span role="status" className="mohen-record-error">
          {record.error}
        </span>
      )}
    </div>
  );
}
