import { Button } from "../ui";
import { useState } from "react";
import { quotedFilePath } from "@hyperframes/core/terminal-text";
import { useMountEffect } from "../../hooks/useMountEffect";
import { ReconnectProject } from "./ReconnectProject";
import { projectFilesStatus } from "./localShareClient";
import { ShareActions } from "./QuickShareControls";

type Props = React.ComponentProps<typeof ShareActions> & { token: string };

export function SourceShareActions(props: Props) {
  const [revision, setRevision] = useState(0);
  return (
    <>
      {props.model.spaceId && props.snapshot.versionSharing && (
        <SourceSummary
          key={revision}
          {...props}
          onConnected={() => setRevision((value) => value + 1)}
        />
      )}
      <ShareActions {...props} />
    </>
  );
}

function SourceSummary({ token, model, onConnected }: Props & { onConnected: () => void }) {
  const { summary, failed } = useProjectFilesSummary(token, model.spaceId);
  const [choosing, setChoosing] = useState(false);
  if (failed)
    return (
      <p role="status">无法检查已同步的项目文件。你仍可分享视频。</p>
    );
  if (!summary || summary.state === "off") return null;
  if (summary.state === "synced")
    return <p role="status">项目文件已同步。匹配的视频将包含这些文件。</p>;
  if (choosing)
    return (
      <ReconnectProject
        token={token}
        space={model.spaceId}
        onCancel={() => setChoosing(false)}
        onConnected={onConnected}
      />
    );
  return (
    <div className="grid gap-2 text-step-12 text-text-3">
      <p>{syncDescription(summary)}</p>
      {summary.paths.length ? (
        <>
          <p>同步中包含引用的隐藏素材</p>
          <ul className="max-h-48 overflow-auto">
            {summary.paths.map((path) => (
              <li key={path} className="whitespace-pre-wrap break-all">
                <bdi>{quotedFilePath(path).slice(1, -1)}</bdi>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Button
        variant="secondary"
        disabled={summary.state === "at_limit" || model.busy}
        onClick={() =>
          void model.run({
            action: "sync",
            space: model.spaceId,
            expectedReferencedHiddenDigest: summary.digest,
          })
        }
      >
        同步项目文件
      </Button>
      {summary.canReconnect && (
        <Button variant="ghost" disabled={model.busy} onClick={() => setChoosing(true)}>
          重新连接已移动或已升级的项目
        </Button>
      )}
    </div>
  );
}

function syncDescription(summary: Awaited<ReturnType<typeof projectFilesStatus>>) {
  if (summary.state === "at_limit")
    return "此工作区已达到云端合成上限。";
  if (summary.canReconnect) return "同步此文件夹将创建一个新的云端合成。";
  return "同步项目文件以将其包含在匹配视频中。你也可以单独分享视频。";
}

function useProjectFilesSummary(token: string, space: string) {
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof projectFilesStatus>> | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  useMountEffect(() => {
    const controller = new AbortController();
    void projectFilesStatus(token, space, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setSummary(items);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  });
  return { summary, failed };
}
