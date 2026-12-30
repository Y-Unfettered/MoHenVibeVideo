import type { LocalShareSnapshot } from "@hyperframes/studio-server";
import { Button } from "../ui";
import { ShareAudience } from "./ShareAudience";
import { Link, ArrowUpRight } from "@phosphor-icons/react";
import type { QuickShareModel } from "./useQuickShare";

type Props = { model: QuickShareModel; snapshot: LocalShareSnapshot };
export function ShareSettings({ model, snapshot }: Props) {
  return <ShareAudience model={model} snapshot={snapshot} />;
}
export function ShareNotices({ model, snapshot }: Props) {
  const { share } = snapshot;
  const messages = [
    model.audience === "invite" ? "创建链接后，在「管理分享」中添加人员。" : null,
    share.changed
      ? "本地更改尚未分享。准备好后更新分享版本。"
      : share.changed === null
        ? "上次上传后的更改不会自动分享。更新以分享当前项目。"
        : null,
    share.state === "link_off" ? "链接已关闭。更新视频后仍保持关闭。" : null,
    share.state === "processing" && !model.busy && snapshot.job?.state !== "failed"
      ? "分享视频仍在准备中。重新打开分享以查看状态。"
      : null,
    share.state === "unavailable" ? "分享已暂停。打开「管理分享」查看详情。" : null,
    !snapshot.versionSharing && share.state === "not_shared"
      ? "此账户尚不能使用分享功能。"
      : null,
  ];
  return (
    <>
      {share.state === "failed" && share.failure ? (
        <p role="alert" className="text-step-11 text-text-3">
          {share.failure}
        </p>
      ) : null}
      {messages.filter(Boolean).map((message) => (
        <p key={message} className="text-step-11 text-text-3">
          {message}
        </p>
      ))}
    </>
  );
}
export function ShareActions({ model, snapshot, url }: Props & { url: string | null }) {
  if (snapshot.share.state === "not_shared")
    return <CreateShare model={model} snapshot={snapshot} />;
  return (
    <>
      {url ? <CopyShare model={model} snapshot={snapshot} url={url} /> : null}
      {snapshot.versionSharing && snapshot.share.state !== "unavailable" ? (
        <Button
          className="h-9 rounded-lg"
          variant={snapshot.share.changed !== false ? "primary" : "secondary"}
          disabled={model.busy}
          onClick={() => void model.run({ action: "update" })}
        >
          {(snapshot.job?.state === "failed" || snapshot.share.state === "failed") &&
          snapshot.share.hasReadyVersion === false
            ? "创建分享链接"
            : "更新分享版本"}
        </Button>
      ) : null}
      <ManageShare model={model} snapshot={snapshot} url={url} />
    </>
  );
}
function CreateShare({ model, snapshot }: Props) {
  const space = snapshot.spaces.find((item) => item.id === model.spaceId);
  const canCreate = snapshot.versionSharing && space?.canCreate && model.audience !== "";
  return (
    <>
      {!space || !space.canCreate ? (
        <p className="text-step-11 text-text-3">
          登录时所选的工作区不支持分享。请使用可访问的工作区登录后继续。
        </p>
      ) : null}
      <Button
        variant="primary"
        className="h-9 self-end rounded-lg px-3 text-step-13"
        disabled={model.busy || !canCreate}
        onClick={() => {
          if (model.audience)
            void model.run({
              action: "share",
              audience: model.audience,
              space: model.spaceId,
            });
        }}
      >
        创建分享链接
      </Button>
    </>
  );
}
function CopyShare({ model, snapshot, url }: Props & { url: string }) {
  const label = model.copied
    ? "已复制"
    : snapshot.share.changed !== false
      ? "复制当前分享链接"
      : "复制链接";
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border p-2.5">
      <span
        className="min-w-0 flex-1 truncate rounded-lg bg-press px-2.5 py-2 font-mono text-step-11 text-text-3"
        title={url}
      >
        {url.replace(/^https:\/\//, "")}
      </span>
      <Button
        className="h-9 shrink-0 rounded-lg px-3 text-step-12"
        variant={snapshot.share.changed !== false ? "secondary" : "primary"}
        disabled={model.busy}
        onClick={() => void model.copy(url)}
      >
        <Link size={15} aria-hidden="true" />
        {label}
      </Button>
    </div>
  );
}
function ManageShare({ model, snapshot, url }: Props & { url: string | null }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {model.audience && model.audience !== snapshot.share.audience ? (
        <Button
          variant="ghost"
          className="h-8 rounded-full text-step-13"
          disabled={model.busy}
          onClick={() => {
            if (model.audience) void model.run({ action: "access", audience: model.audience });
          }}
        >
          保存访问权限
        </Button>
      ) : null}
      {snapshot.share.state === "link_off" ? (
        <Button disabled={model.busy} onClick={() => void model.run({ action: "on" })}>
          开启链接
        </Button>
      ) : null}
      {url ? (
        <Button
          variant="ghost"
          className="h-8 rounded-full text-step-13"
          disabled={model.busy}
          onClick={() => void model.run({ action: "off" })}
        >
          关闭链接
        </Button>
      ) : null}
    </div>
  );
}

export function ShareLogin({ model }: { model: QuickShareModel }) {
  if (
    !model.errorCode ||
    ![
      "not_configured",
      "unauthenticated",
      "login_expired",
      "login_changed",
      "refresh_failed",
      "device_auth_failed",
    ].includes(model.errorCode)
  )
    return null;
  return (
    <>
      <Button
        variant="primary"
        disabled={model.busy}
        onClick={() => void model.run({ action: "login" })}
      >
        登录
      </Button>
      <p className="text-step-11 text-text-3">
        或在终端运行 <code>hyperframes auth login</code>，然后返回 Studio。分享会自动重新连接。
      </p>
    </>
  );
}

const PRICING_ORIGINS = ["https://hyperframes.dev", "https://dev.hyperframes.dev"];

function isPricingPage(link: string): boolean {
  if (!URL.canParse(link)) return false;
  const url = new URL(link);
  return PRICING_ORIGINS.includes(url.origin) && url.pathname === "/pricing";
}

export function SharePlan({ model, snapshot }: Props) {
  const space = snapshot.spaces.find((item) => item.id === model.spaceId);
  const upgrade = space?.upgradeUrl;
  const allowed = upgrade !== undefined && upgrade !== null && isPricingPage(upgrade);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-step-12">
      {space && space.limit !== null && space.used !== null ? (
        <span className="text-text-3 tabular-nums">
          已使用 {space.used}/{space.limit} 个免费分享链接
        </span>
      ) : null}
      {space?.plan === "free" && allowed ? (
        <a
          href={upgrade}
          onClick={() =>
            model.track({
              event: "share_upgrade_clicked",
              reason:
                space.limit !== null && space.used !== null && space.used >= space.limit
                  ? "project_limit"
                  : "sharing_permissions",
            })
          }
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-8 items-center gap-1 rounded-full px-2 font-semibold text-accent hover:bg-hover"
        >
          升级到 Pro
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      ) : null}
    </div>
  );
}
