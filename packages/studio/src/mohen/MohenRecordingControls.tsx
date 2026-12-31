import { useEffect, useState } from "react";
import {
  useMohenRecording,
  startScreenRecording,
  stopScreenRecording,
  stopRecordingForProjectChange,
  setAutoRecording,
  desktopRecordingUnavailable,
  isElectronDesktop,
  DESKTOP_RECORDING_DESCRIPTION,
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
  const unavailable = desktopRecordingUnavailable();
  const desktop = isElectronDesktop();
  const clock =
    String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
  return (
    <div
      className="mohen-record-controls"
      title={
        unavailable
          ? DESKTOP_RECORDING_MESSAGE
          : (record.error ??
            (desktop
              ? DESKTOP_RECORDING_DESCRIPTION
              : "录制制作界面，停止后下载 WebM 视频（不录制音频）。"))
      }
    >
      {record.status === "recording" ? (
        <button className="mohen-record-active" onClick={stopScreenRecording}>
          ● {clock} 停止
        </button>
      ) : project ? (
        <button
          disabled={
            unavailable || (desktop ? record.status === "stopping" : record.status !== "idle")
          }
          title={
            unavailable
              ? DESKTOP_RECORDING_MESSAGE
              : desktop
                ? DESKTOP_RECORDING_DESCRIPTION
                : undefined
          }
          aria-label={unavailable ? DESKTOP_RECORDING_MESSAGE : undefined}
          onClick={() =>
            record.status === "requesting"
              ? stopScreenRecording()
              : project && void startScreenRecording(project)
          }
        >
          {record.status === "requesting"
            ? desktop
              ? "取消授权…"
              : "等待授权…"
            : record.status === "stopping"
              ? desktop
                ? "准备下载…"
                : "保存录屏…"
              : "● 录屏"}
        </button>
      ) : null}
      <label
        title={
          unavailable
            ? DESKTOP_RECORDING_MESSAGE
            : desktop
              ? "主动进入项目时请求录屏；每次都需原生确认，仅录工作台内容。"
              : "进入项目时主动请求开始录屏；浏览器仍要求选择录制范围。"
        }
      >
        <input
          type="checkbox"
          checked={!unavailable && record.auto}
          disabled={unavailable}
          aria-label={unavailable ? DESKTOP_RECORDING_MESSAGE : undefined}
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
