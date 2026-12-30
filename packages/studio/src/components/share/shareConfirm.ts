import type { LocalShareAction, LocalShareSnapshot } from "@hyperframes/studio-server";
import { audienceLabel } from "./ShareAudience";

/**
 * What the person agrees to before Studio shares anything: which review it touches and who can open it. A project's
 * own review record can point at an existing review, so the review is always named.
 */
export function shareConfirmMessage(
  action: LocalShareAction,
  snapshot: LocalShareSnapshot,
  spaceId: string,
): string {
  const { share } = snapshot;
  const linked = action.action === "share" && share.reviewId !== null;
  const space = snapshot.spaces.find(
    (item) => item.id === (share.spaceId ?? (linked ? null : spaceId)),
  );
  const lines = (...parts: string[]) => parts.filter(Boolean).join("\n");
  const ask = (question: string, body: string) => (body ? `${question}\n\n${body}` : question);
  const details = (...parts: string[]) =>
    lines(
      share.reviewId
        ? `评审：${share.reviewTitle ? quoted(share.reviewTitle) : "（标题不可用）"}`
        : "",
      share.url ? `链接：${share.url}` : "",
      space ? `工作区：${space.name}` : "",
      ...parts,
    );
  const who = (audience?: LocalShareAudience) =>
    audience ? `谁可打开：${audienceLabel(audience)}` : "";
  const files = action.videoOnly
    ? ""
    : "若已同步的项目文件与此视频匹配，将一并包含。";
  switch (action.action) {
    case "sync":
      return ask(
        "将项目文件同步到此工作区？",
        details(
          "将上传可移植的项目文件，包括未使用和被 Git 忽略的文件。此操作不会创建分享链接。",
        ),
      );
    case "share":
      return ask(
        linked
          ? "此文件夹已关联到现有评审。分享会将此视频添加到该评审并设置谁可打开。若你之前未分享过此项目，请取消：它可能来自他人发送的文件夹。"
          : "为此项目创建分享链接？",
        details(who(action.audience), files),
      );
    case "update":
      return ask(
        firstUpload(snapshot)
          ? "为此评审创建分享链接？"
          : "将此项目作为此分享评审的新版本上传？",
        details(who(share.audience ?? undefined), files),
      );
    case "access":
      return ask(
        "更改谁可打开此分享评审？",
        details(
          share.audience ? `当前：${audienceLabel(share.audience)}` : "",
          action.audience ? `更改后：${audienceLabel(action.audience)}` : "",
        ),
      );
    case "on":
      return ask("重新开启此评审的链接？", details(who(share.audience ?? undefined)));
    case "off":
      return ask(
        "关闭此链接？所有使用该链接的人将失去访问权限。评论会保留。",
        details(),
      );
    case "login":
      return "";
  }
}

type LocalShareAudience = NonNullable<LocalShareAction["audience"]>;

function quoted(title: string) {
  const line = title.replace(/[\p{C}\p{Z}\s]+/gu, " ").trim();
  return `"${line.length > 80 ? `${line.slice(0, 79)}…` : line}"`;
}

function firstUpload({ share, job }: LocalShareSnapshot) {
  return (job?.state === "failed" || share.state === "failed") && share.hasReadyVersion === false;
}
