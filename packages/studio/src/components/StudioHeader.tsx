import { memo, useContext, useEffect, type MouseEvent } from "react";
import { QuickShare } from "./share/QuickShare";
import { FolderOpen, SidebarSimple, Export } from "@phosphor-icons/react";
import { Camera } from "../icons/SystemIcons";
import { useStudioShellContext } from "../contexts/StudioContext";
import { usePanelLayoutContext } from "../contexts/PanelLayoutContext";
import { trackStudioEvent } from "../utils/studioTelemetry";
import { Button, buttonBase, buttonSizes, buttonVariants, cn, Tooltip } from "./ui";
import { Dock } from "./dock/Dock";
import { projectDisplayName } from "../mohen/MohenEditorFrame";
import { MohenRecordingControls } from "../mohen/MohenRecordingControls";
import { stopScreenRecording } from "../mohen/mohenRecording";
import { useDockLayoutStore, visiblePanelInZone } from "./dock/dockLayoutStore";
import { InspectorIcon } from "./icons/InspectorIcon";
import { OpenInDesktopButton } from "./OpenInDesktopButton";

import { ShowThemeToggle, ThemeToggle } from "./ThemeToggle";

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

  return (
    <div className="mh-studio-header flex items-center justify-between shrink-0">
      {/* Left: logo + project name */}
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
          <strong>{projectDisplayName(projectId)}</strong>
          <span>/</span>
          <small>工作台</small>
        </button>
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
      </div>
      {/* Right: toolbar buttons */}
      <div className="mh-header-actions flex items-center">
        <span className="mh-engine-status">
          <i /> 本地工程 · 0.10.15
        </span>
        <MohenRecordingControls project={projectId} />
        <div className="flex h-ctl items-center divide-x divide-border-strong overflow-hidden rounded-md border border-border-strong bg-bg-2">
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
        <OpenInDesktopButton />
        <QuickShare beforeShare={beforeShare} />
        <Tooltip
          label={
            ffmpegMissing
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
            icon={<Export size={17} />}
            className="mh-export"
            disabled={isRendering}
            onClick={() => {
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
            {isRendering ? "渲染中…" : "导出视频"}
          </Button>
        </Tooltip>
      </div>
    </div>
  );
});
