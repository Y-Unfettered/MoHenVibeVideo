import {
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { QuickShare } from "./share/QuickShare";
import { FolderOpen, SidebarSimple, Export, GearSix, CaretDown } from "@phosphor-icons/react";
import { Camera } from "../icons/SystemIcons";
import { useStudioShellContext } from "../contexts/StudioContext";
import { usePanelLayoutContext } from "../contexts/PanelLayoutContext";
import { trackStudioEvent } from "../utils/studioTelemetry";
import { Button, buttonBase, buttonSizes, buttonVariants, cn, Popover, Tooltip } from "./ui";
import { Dock } from "./dock/Dock";
import { MohenStageBar, projectDisplayName } from "../mohen/MohenEditorFrame";
import { MohenProjectTitleContext } from "../mohen/MohenWorkspaceNavigation";
import { MohenRecordingControls } from "../mohen/MohenRecordingControls";
import { stopScreenRecording } from "../mohen/mohenRecording";
import { isMohenDesktopWindow } from "../mohen/mohenTitlebarOverlay";
import { useDockLayoutStore, visiblePanelInZone } from "./dock/dockLayoutStore";
import { InspectorIcon } from "./icons/InspectorIcon";
import { OpenInDesktopButton } from "./OpenInDesktopButton";

import { ShowThemeToggle, ThemeToggle } from "./ThemeToggle";
import "../mohen/mohen-v12-1-header.css";

interface StudioHeaderProps {
  captureFrameHref: string;
  captureFrameFilename: string;
  handleCaptureFrameClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  refreshCaptureFrameTime: () => void;
  capturing?: boolean;
  inspectorButtonActive: boolean;
  inspectorPanelActive: boolean;
  onExport?: () => void;
  beforeShare?: () => Promise<void>;
}

/**
 * Does the header's Inspector button open the panel, or close it?
 *
 * The dock has no separate "railed by window width" state (it shrinks panels,
 * never auto-hides the group), so `rightCollapsed` here is already the state
 * that decides whether the panel is actually showing.
 */
export function shouldOpenInspector(
  rightCollapsed: boolean,
  inspectorPanelActive: boolean,
): boolean {
  return rightCollapsed || !inspectorPanelActive;
}

// fallow-ignore-next-line complexity
export const StudioHeader = memo(function StudioHeader({
  captureFrameHref,
  captureFrameFilename,
  handleCaptureFrameClick,
  refreshCaptureFrameTime,
  capturing,
  inspectorButtonActive,
  inspectorPanelActive,
  onExport,
  beforeShare,
}: StudioHeaderProps) {
  const showThemeToggle = useContext(ShowThemeToggle);
  const projectTitle = useContext(MohenProjectTitleContext);
  const desktopWindow = typeof navigator !== "undefined" && isMohenDesktopWindow(navigator);
  // The shared Header may also be hosted by native Studio. Detect the real
  // MoHen wrapper, not the presence of a Dock controller or theme preference.
  // Layout effect resolves before paint; native hosts keep their old controls.
  const headerRef = useRef<HTMLDivElement>(null);
  const [mohenHost, setMohenHost] = useState(false);
  useLayoutEffect(() => {
    setMohenHost(Boolean(headerRef.current?.closest(".mohen-edit-shell")));
  }, []);
  const { projectId, renderQueue, waitForPendingDomEditSaves } = useStudioShellContext();
  const leftVisible = useDockLayoutStore(
    (s) => visiblePanelInZone("left", s.lastActive, s.visiblePanels) !== null,
  );
  const { rightCollapsed, setRightCollapsed, setRightPanelTab } = usePanelLayoutContext();
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      useDockLayoutStore.getState().activatePanel("assets");
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>('input[aria-label="Search assets"]')?.focus(),
      );
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  const isRendering = renderQueue.isRendering;
  const ffmpegMissing = renderQueue.ffmpegMissing;
  const captureAction = (
    <Tooltip label={capturing ? "Capturing frame…" : "Capture current frame"} side="bottom">
      {/* A real download link, so it wears Button's recipe rather than being
              one: `download` on an <a> is what saves the frame, and no <button>
              can do that. `enabled:` never matches a link, so the ghost
              variant's hover look is repeated unprefixed here. */}
      <a
        href={captureFrameHref}
        download={captureFrameFilename}
        onClick={(e) => {
          if (capturing) {
            e.preventDefault();
            return;
          }
          trackStudioEvent("toolbar_action", { action: "capture_frame" });
          handleCaptureFrameClick(e);
        }}
        onFocus={refreshCaptureFrameTime}
        onPointerDown={refreshCaptureFrameTime}
        aria-disabled={capturing || undefined}
        className={cn(
          buttonBase,
          buttonVariants.ghost,
          buttonSizes.md,
          "h-full rounded-none max-[1000px]:px-2",
          capturing
            ? "text-text-4 cursor-default"
            : "hover:bg-hover hover:text-text-0 active:scale-[0.98]",
        )}
        aria-label={capturing ? "Capturing frame" : "Capture current frame"}
      >
        {capturing ? (
          <svg
            className="animate-spin motion-reduce:animate-none h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
        ) : (
          <Camera size={14} />
        )}
        <span className="max-[1000px]:hidden">{capturing ? "截取中…" : "截图"}</span>
      </a>
    </Tooltip>
  );

  const projectControls = (
    <div className="flex items-center gap-2.5">
      <button
        className="mh-header-project"
        title="回到项目首页"
        aria-label="MoHen Studio"
        onClick={async () => {
          await waitForPendingDomEditSaves();
          stopScreenRecording();
          window.location.hash = "#home";
        }}
      >
        <FolderOpen size={18} />
        <strong>{projectTitle ?? projectDisplayName(projectId)}</strong>
        <span>/</span>
        <small>工作台</small>
      </button>
      {!mohenHost && (
        <button
          className="mh-icon-btn"
          aria-label={leftVisible ? "收起左栏" : "展开左栏"}
          title={leftVisible ? "收起 AI 对话" : "展开 AI 对话"}
          onClick={() => {
            const dock = useDockLayoutStore.getState();
            if (leftVisible) dock.setZoneVisible("left", false);
            else dock.activatePanel("mohenChat");
          }}
        >
          <SidebarSimple size={18} />
        </button>
      )}
    </div>
  );
  const exportLabel = isRendering
    ? mohenHost && ffmpegMissing
      ? "渲染中 · FFmpeg 缺失"
      : "渲染中…"
    : mohenHost && ffmpegMissing
      ? "导出 · FFmpeg 缺失"
      : "导出视频";
  const headerActions = (
    <div className="mh-header-actions flex items-center">
      {!mohenHost && (
        <span className="mh-engine-status">
          <i /> 本地工程 · 0.10.15
        </span>
      )}
      <MohenRecordingControls project={projectId} />
      {mohenHost ? (
        <Popover
          align="end"
          aria-label="工作台设置"
          className="w-64 max-w-[calc(100vw-2rem)]"
          trigger={
            <Button
              type="button"
              variant="ghost"
              aria-label="工作台设置"
              icon={<GearSix size={16} />}
            >
              <span className="mh-toolbar-action-label">{capturing ? "截图中…" : "更多"}</span>{" "}
              <CaretDown size={12} />
            </Button>
          }
        >
          <div data-mohen-v121-header-settings>
            <h2>工作台设置</h2>
            <div data-mohen-v121-settings-row>
              <div>
                <strong>窗口与布局</strong>
                <small>面板显示、关闭恢复及默认布局</small>
              </div>
              <Dock.WindowMenu label="窗口布局" resetLabel="恢复默认布局" />
            </div>
            <div data-mohen-v121-settings-row>
              <div>
                <strong>截取当前画面</strong>
                <small>下载真实 PNG 当前帧</small>
              </div>
              {captureAction}
            </div>
            <div data-mohen-v121-settings-row>
              <div>
                <strong>主题</strong>
                <small>{showThemeToggle ? "原生显示设置" : "工作台统一深色主题"}</small>
              </div>
              {showThemeToggle ? <ThemeToggle /> : <span className="text-text-muted">深色</span>}
            </div>
            <div data-mohen-v121-settings-extras>
              {!desktopWindow && <OpenInDesktopButton />}
              <QuickShare beforeShare={beforeShare} />
            </div>
            <p data-mohen-v121-history-status>版本记录 · 尚未接入</p>
          </div>
        </Popover>
      ) : (
        <>
          <div className="flex h-ctl items-center divide-x divide-border-strong overflow-hidden rounded-md border border-border-strong bg-bg-2">
            {captureAction}
            <Tooltip label="属性检查器" side="bottom">
              <Button
                variant="ghost"
                aria-label="Inspector"
                aria-pressed={inspectorButtonActive}
                className={cn(
                  "h-full rounded-none",
                  inspectorButtonActive &&
                    "bg-on text-accent-ink enabled:hover:bg-on-hover enabled:hover:text-accent-ink",
                )}
                icon={<InspectorIcon size={16} />}
                onClick={() => {
                  if (shouldOpenInspector(rightCollapsed, inspectorPanelActive)) {
                    trackStudioEvent("panel_toggle", { panel: "inspector", collapsed: false });
                    setRightPanelTab("design");
                    setRightCollapsed(false);
                    return;
                  }
                  trackStudioEvent("panel_toggle", { panel: "inspector", collapsed: true });
                  // Keep the current selection when collapsing the Inspector — closing
                  // the panel shouldn't deselect the element.
                  setRightCollapsed(true);
                }}
              >
                属性
              </Button>
            </Tooltip>
          </div>
          {showThemeToggle && <ThemeToggle />}
          <Dock.WindowMenu />
          {!desktopWindow && <OpenInDesktopButton />}
          <QuickShare beforeShare={beforeShare} />
        </>
      )}
      <Tooltip
        label={
          mohenHost
            ? ffmpegMissing
              ? "缺少 FFmpeg，打开导出面板查看安装方法。"
              : isRendering
                ? "查看正在进行的渲染，不启动新的任务。"
                : "打开真实导出面板，选择参数后渲染。"
            : ffmpegMissing
              ? "FFmpeg is not installed. Opens the Renders panel with the install command."
              : isRendering
                ? "A render is already in progress"
                : "Render and export this composition"
        }
        side="bottom"
      >
        <Button
          variant="primary"
          data-testid="header-export"
          aria-label={exportLabel}
          icon={<Export size={17} />}
          className="mh-export"
          disabled={!mohenHost && isRendering}
          onClick={() => {
            if (mohenHost) {
              // This is a route to the actual render queue and settings, not
              // a second start-render command. Keep accessible on/after errors.
              // setRightPanelTab already activates/reopens the registered
              // Dock panel; revealing the entire right zone is unnecessary
              // and may focus another panel in a mixed layout.
              setRightPanelTab("renders");
              return;
            }
            if (isRendering) return;
            setRightPanelTab("renders");
            setRightCollapsed(false);
            // Without an encoder this render cannot finish, so the click
            // delivers the user to the prompt that fixes it instead of
            // queueing a job that exists only to fail. Disabling the button
            // would leave them staring at a dead control with no route to
            // the explanation.
            if (ffmpegMissing) return;
            onExport?.();
          }}
        >
          <span className="mh-toolbar-action-label">{exportLabel}</span>
        </Button>
      </Tooltip>
    </div>
  );

  // MoHen's title row is exclusively the workspace identity/drag surface.
  // Hold the real actions in the stage row rather than cloning any controls.
  return (
    <div
      ref={headerRef}
      data-mohen-v121-header={mohenHost ? "" : undefined}
      className={
        mohenHost
          ? "mh-workbench-top shrink-0"
          : "mh-studio-header flex items-center justify-between shrink-0"
      }
    >
      {mohenHost ? (
        <>
          <div className="mh-studio-header flex items-center shrink-0" data-mohen-v14-titlebar>
            {projectControls}
          </div>
          <MohenStageBar key={projectId} actions={headerActions} />
        </>
      ) : (
        <>
          {projectControls}
          {headerActions}
        </>
      )}
    </div>
  );
});
