import { ArrowSquareOut, Check, Copy } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { copyTextToClipboard } from "../utils/clipboard";
import { FrameyGlyph, type FrameyMood } from "./FrameyGlyph";
import { Button, cn } from "./ui";

// The desktop-app guide card under OpenInDesktopButton: Framey and three steps (download, install, open), all drawn
// from one `Progress`.

export type DesktopCtaPlacement = "header" | "storyboard";

export type DesktopRoute = {
  handoff: boolean;
  downloadUrl: string | null;
  context: {
    os: string;
    app_installed: boolean;
    download_available: boolean;
    placement: DesktopCtaPlacement;
  };
};

/** The OS for the download, and what "this …" calls the machine. */
const platformName = (os: string): string =>
  os === "darwin" ? "Mac" : os === "linux" ? "Linux" : os === "win32" ? "Windows" : "你的电脑";
const deviceName = (os: string): string => (os === "darwin" ? "Mac" : "电脑");

const NOTE = "mt-0.5 text-step-12 text-text-2 text-pretty";

/** Re-keys on `value`, so text that changes settles in rather than snapping. */
export function Swap({ value, children }: { value: string; children: ReactNode }) {
  return (
    <span key={value} className="hf-guide-swap inline-block">
      {children}
    </span>
  );
}

type StepState = "todo" | "now" | "done" | "bad";
const TODO: StepState = "todo";
const NOW: StepState = "now";
const DONE: StepState = "done";
const BAD: StepState = "bad";

function Step({
  n,
  state,
  title,
  children,
}: {
  n: number;
  state: StepState;
  title: string;
  children: ReactNode;
}) {
  return (
    <li
      className="grid grid-cols-[22px_minmax(0,1fr)] gap-2.5 border-border py-2 not-first:border-t"
      data-step={n}
      data-state={state}
    >
      <span
        className={cn(
          "grid size-[22px] place-items-center rounded-full text-step-11 font-bold tabular-nums",
          state === "now" && "bg-accent text-on-accent shadow-[0_0_0_3px_var(--color-on)]",
          state === "done" && "bg-on text-accent-ink",
          state === "bad" && "bg-danger/15 text-danger-ink",
          state === "todo" && "bg-hover text-text-2",
        )}
      >
        {state === "done" ? <Check size={12} weight="bold" className="hf-guide-tick" /> : n}
      </span>
      <div className="min-w-0">
        <b
          title={title}
          className={cn(
            "block truncate text-step-13 font-semibold",
            state === "todo" ? "text-text-muted" : "text-text-0",
          )}
        >
          {title}
        </b>
        {children}
      </div>
    </li>
  );
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-3 shrink-0 animate-spin rounded-full border-2 border-on-hover border-t-accent motion-reduce:animate-none"
    />
  );
}

/** The project folder, with a copy control that confirms for a moment. */
function FolderPath({ dir }: { dir: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
      <span
        title={dir}
        data-testid="desktop-guide-folder"
        className="min-w-0 flex-1 truncate rounded-md border border-border bg-bg-0 px-2 py-1.5 font-mono text-step-11 text-text-0"
      >
        {dir}
      </span>
      <Button
        variant="secondary"
        aria-label={copied ? "已复制" : "复制文件夹路径"}
        className="w-ctl px-0"
        onClick={() => void copyTextToClipboard(dir).then((ok) => ok && setCopied(true))}
      >
        {copied ? <Check size={14} className="hf-guide-tick" /> : <Copy size={14} />}
      </Button>
    </div>
  );
}

/** Where the person is: what the button says, how Framey looks, and each step's state all derive from this. */
export type Progress = {
  route: DesktopRoute;
  opening: boolean;
  failed: boolean;
  downloaded: boolean;
  slow: boolean;
  /** The app turned up on this page (not already there): Framey hops once. */
  arrived: boolean;
};

const isInstalled = (p: Progress) => p.route.context.app_installed;
export const isWaiting = (p: Progress) => p.downloaded && !isInstalled(p);

export function moodOf(p: Progress): FrameyMood {
  if (p.opening) return "opening";
  if (p.failed) return "error";
  if (isWaiting(p)) return "thinking";
  return p.arrived ? "found" : "idle";
}

export function labelOf(p: Progress): string {
  if (p.opening) return "正在应用中打开…";
  if (p.failed) return "无法打开";
  if (p.route.handoff) return "在桌面应用中打开";
  return isWaiting(p) ? "完成安装" : "安装桌面应用";
}

const boardFirst = (p: Progress) => p.route.context.placement === "storyboard";

function subtitleOf(p: Progress): string {
  if (p.failed) return "就快好了：最后一步需要再试一次。";
  if (!isInstalled(p))
    return boardFirst(p)
      ? "在画面上评论、绘制，然后点击构建。三步，约两分钟。"
      : "观看、点击画面，告诉 Framey 要改什么。三步，约两分钟。";
  return p.route.handoff
    ? "一切就绪，点击即可进入。"
    : "就快好了：还差最后一步。";
}

type CardProps = {
  progress: Progress;
  projectDir: string | null;
  onDownload: () => void;
  onOpen: () => void;
};

function DownloadStep({ progress, onDownload }: CardProps) {
  const { context, downloadUrl } = progress.route;
  const where = platformName(context.os);
  const installed = isInstalled(progress);
  if (!progress.downloaded && !installed)
    return (
      <Step n={1} state={NOW} title={`下载 ${where} 版 HyperFrames`}>
        <p className={NOTE}>免费。将在新标签页打开 hyperframes.studio。</p>
        <Button
          variant="primary"
          className="mt-2"
          icon={<ArrowSquareOut size={14} />}
          onClick={onDownload}
        >
          下载 {where} 版
        </Button>
      </Step>
    );
  return (
    <Step n={1} state={DONE} title={`下载 ${where} 版 HyperFrames`}>
      <p className={NOTE}>
        {installed ? `已在此${deviceName(context.os)}上。` : "已在浏览器中开始下载。"}
        {!installed && downloadUrl && (
          <button
            type="button"
            className="ml-1.5 cursor-pointer font-medium text-accent-ink hover:underline"
            onClick={onDownload}
          >
            重新下载
          </button>
        )}
      </p>
    </Step>
  );
}

function InstallStep({ progress }: CardProps) {
  const { os } = progress.route.context;
  if (isInstalled(progress))
    return (
      <Step n={2} state={DONE} title="安装应用">
        <p className={NOTE}>
          <Swap value="found">已在此{deviceName(os)}上找到 HyperFrames。</Swap>
        </p>
      </Step>
    );
  return (
    <Step n={2} state={progress.downloaded ? NOW : TODO} title="安装应用">
      <p className={NOTE}>
        {os === "darwin"
          ? "打开下载文件，将 HyperFrames 拖入「应用程序」。"
          : "打开下载文件以安装 HyperFrames。"}
      </p>
      {progress.downloaded && (
        <p className="mt-1.5 flex items-center gap-2 text-step-12 text-text-2" role="status">
          <Spinner />
          <Swap value={String(progress.slow)}>
            {progress.slow ? "仍在查找，下载完成了吗？" : "正在查找应用…"}
          </Swap>
        </p>
      )}
    </Step>
  );
}

function OpenStep({ progress, projectDir, onOpen }: CardProps) {
  const title = `打开 ${projectDir?.split(/[\\/]/).filter(Boolean).pop() ?? "此项目"}`;
  const folder = projectDir && <FolderPath dir={projectDir} />;
  if (progress.failed)
    return (
      <Step n={3} state={BAD} title={title}>
        <p className={NOTE}>
          应用未能启动。请重试，或打开 HyperFrames 并将此文件夹拖入：
        </p>
        {folder}
        <Button variant="primary" className="mt-2" loading={progress.opening} onClick={onOpen}>
          重试
        </Button>
      </Step>
    );
  const installed = isInstalled(progress);
  // Installed, but this platform's app cannot take a handed-over project yet: the folder is the way in.
  if (installed && !progress.route.handoff)
    return (
      <Step n={3} state={NOW} title={title}>
        <p className={NOTE}>打开 HyperFrames 并将此文件夹拖入：</p>
        {folder}
      </Step>
    );
  return (
    <Step n={3} state={installed ? NOW : TODO} title={title}>
      <p className={NOTE}>
        {boardFirst(progress)
          ? "同一项目、同一批文件，将在此分镜打开。"
          : "同一项目、同一批文件，在桌面应用中打开。"}
      </p>
      <Button
        variant="primary"
        className="mt-2"
        disabled={!progress.route.handoff}
        loading={progress.opening}
        onClick={onOpen}
      >
        在桌面应用中打开
      </Button>
    </Step>
  );
}

export function GuideCard(props: CardProps) {
  const { progress } = props;
  const subtitle = subtitleOf(progress);
  return (
    <div data-testid="desktop-guide">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 bg-linear-to-b from-accent/8 to-transparent px-4 pt-4 pb-3">
        <FrameyGlyph size={46} mood={moodOf(progress)} />
        <div className="min-w-0">
          <p className="text-step-14 font-semibold text-balance text-text-0">
            {boardFirst(progress)
              ? "在桌面应用中评论此分镜"
              : "在桌面应用中编辑此视频"}
          </p>
          <p className={NOTE}>
            <Swap value={subtitle}>{subtitle}</Swap>
          </p>
        </div>
      </div>
      <ol className="m-0 grid list-none px-4 pt-1 pb-4">
        <DownloadStep {...props} />
        <InstallStep {...props} />
        <OpenStep {...props} />
      </ol>
    </div>
  );
}
