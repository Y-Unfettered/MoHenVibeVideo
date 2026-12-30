import { useState } from "react";
import { Button } from "../ui";
import { useMountEffect } from "../../hooks/useMountEffect";
import { reconnectChoices, confirmReconnect } from "./localShareClient";

type Choices = Awaited<ReturnType<typeof reconnectChoices>>;
type Props = { token: string; space: string; onCancel: () => void; onConnected: () => void };

export function ReconnectProject({ token, space, onCancel, onConnected }: Props) {
  const [choices, setChoices] = useState<Choices>([]);
  const [selected, setSelected] = useState("");
  const [confirmLocalFiles, setConfirmLocalFiles] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("正在加载云端项目…");
  useMountEffect(() => {
    const controller = new AbortController();
    void reconnectChoices(token, space, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return;
        setChoices(items);
        setStatus(items.length ? "" : "此工作区中没有云端项目。");
      })
      .catch((error) => {
        if (!controller.signal.aborted) setStatus(messageOf(error));
      });
    return () => controller.abort();
  });
  const choice = choices.find((item) => item.token === selected);
  async function confirm() {
    if (!choice) return;
    setBusy(true);
    try {
      const next = await confirmReconnect(
        token,
        confirmLocalFiles ?? choice.token,
        AbortSignal.timeout(30_000),
      );
      if (next) {
        setConfirmLocalFiles(next);
        setBusy(false);
      } else onConnected();
    } catch (error) {
      setConfirmLocalFiles(null);
      setChoices([]);
      setStatus(messageOf(error));
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-2 text-step-12 text-text-3">
      {status ? (
        <p role="status">{status}</p>
      ) : (
        <label>
          <bdi>{choices[0]!.workspace.name}</bdi> 中的现有云端项目
          <select
            value={selected}
            disabled={busy || Boolean(confirmLocalFiles)}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">选择项目</option>
            {choices.map((item) => (
              <option key={item.token} value={item.token}>
                {item.title} ({item.id})
              </option>
            ))}
          </select>
        </label>
      )}
      {choice && (
        <p>
          后续同步将把 <bdi>{choice.title}</bdi> 的版本发布到{" "}
          <bdi>
            {choice.workspace.name} ({choice.workspace.id})
          </bdi>
          。
        </p>
      )}
      {confirmLocalFiles && (
        <p role="alert">
          此文件夹与最新云端版本不同。下次同步会将本地文件发布为新版本，可能撤销云端编辑。取消可保持此文件夹断开连接。
        </p>
      )}
      <Button disabled={!choice || busy} onClick={() => void confirm()}>
        {confirmLocalFiles ? "使用本地文件重新连接" : "确认重新连接"}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={onCancel}>
        取消
      </Button>
    </div>
  );
}
function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "无法重新连接，请重试。";
}
