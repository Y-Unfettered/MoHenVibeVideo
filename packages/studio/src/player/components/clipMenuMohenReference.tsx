import { useDomEditActionsContextOptional, type DomEditActionsValue } from "../../contexts/DomEditContext";
import { useStudioShellContextOptional, type StudioShellValue } from "../../contexts/StudioContext";
import { findSelectionElement } from "../../components/editor/previewSelection";
import type { DomEditSelection } from "../../components/editor/domEditing";
import { useDockLayoutStore } from "../../components/dock/dockLayoutStore";
import { menuClasses } from "../../components/ui/menuStyle";
import {
  addMohenReference,
  captureMohenPosition,
  readMohenWorkspace,
} from "../../mohen/mohenReferences";
import { usePlayerStore, type TimelineElement } from "../store/playerStore";

const clipKey = (clip: TimelineElement) => clip.key ?? clip.id;

function hasVisualTarget(clip: TimelineElement): boolean {
  return (
    clip.tag !== "audio" &&
    clip.tag !== "hf-audio-group" &&
    Boolean(clip.hfId || clip.domId || clip.selector || clip.compositionSrc)
  );
}

export function canReferenceTimelineClip(clip: TimelineElement, time: number, playing: boolean) {
  return (
    hasVisualTarget(clip) &&
    !playing &&
    !clip.hidden &&
    Number.isFinite(time) &&
    Number.isFinite(clip.start) &&
    Number.isFinite(clip.duration) &&
    clip.duration > 0 &&
    time >= clip.start &&
    time < clip.start + clip.duration
  );
}

function sameClip(a: TimelineElement, b: TimelineElement) {
  return (
    clipKey(a) === clipKey(b) &&
    a.sourceFile === b.sourceFile &&
    a.hfId === b.hfId &&
    a.domId === b.domId &&
    a.selector === b.selector &&
    a.selectorIndex === b.selectorIndex &&
    a.compositionSrc === b.compositionSrc
  );
}

function matchesTarget(clip: TimelineElement, selection: DomEditSelection) {
  if (clip.hfId && selection.hfId) return clip.hfId === selection.hfId;
  if (clip.domId && selection.id) return clip.domId === selection.id;
  if (clip.selector && selection.selector) {
    return clip.selector === selection.selector &&
      (clip.selectorIndex ?? 0) === (selection.selectorIndex ?? 0);
  }
  return Boolean(clip.compositionSrc && clip.compositionSrc === selection.compositionSrc);
}

type Shell = Pick<StudioShellValue,
  "projectId" | "activeCompPath" | "previewIframeRef" | "compositionDimensions" |
  "waitForPendingDomEditSaves" | "showToast"
>;
type Actions = Pick<DomEditActionsValue,
  "buildDomSelectionForTimelineElement" | "buildDomSelectionFromTarget"
>;

/** Use the same live DOM resolution and position-reference persistence as the
 * canvas menu. Never substitute the current selection for the right-clicked
 * clip, nor capture a clip after seeking/switching projects or conversations.
 */
export async function captureTimelineClipReference(clip: TimelineElement, shell: Shell, actions: Actions): Promise<boolean> {
  const atClick = usePlayerStore.getState();
  const time = atClick.currentTime;
  const iframe = shell.previewIframeRef.current;
  const dimensions = shell.compositionDimensions;
  const chatId = readMohenWorkspace(shell.projectId).active;
  const getCurrentClip = () => {
    const state = usePlayerStore.getState();
    if (
      state.timelineProjectId !== shell.projectId ||
      state.timelineSessionEpoch !== atClick.timelineSessionEpoch ||
      state.currentTime !== time ||
      state.isPlaying ||
      shell.previewIframeRef.current !== iframe ||
      readMohenWorkspace(shell.projectId).active !== chatId
    ) return null;
    const current = state.elements.find((item) => sameClip(clip, item));
    return current && canReferenceTimelineClip(current, time, false) ? current : null;
  };
  const unavailable = () => {
    shell.showToast("请暂停并把播放头放在该镜头内，重新引用当前画面。", "info");
    return false;
  };
  if (!iframe || !dimensions || !getCurrentClip()) return unavailable();
  try {
    await shell.waitForPendingDomEditSaves();
    const current = getCurrentClip();
    if (!current) return unavailable();
    const selection = await actions.buildDomSelectionForTimelineElement(current);
    if (!selection || !matchesTarget(current, selection) || !getCurrentClip()) return unavailable();
    const found = await findSelectionElement(iframe, selection, shell.activeCompPath);
    const live = found && await actions.buildDomSelectionFromTarget(found, {
      exactTarget: true,
      skipSourceProbe: true,
      previous: selection,
    });
    if (!live || !matchesTarget(current, live) || !getCurrentClip()) return unavailable();
    const { x, y, width, height } = live.boundingBox;
    const style = live.computedStyles;
    if (
      ![x, y, width, height].every(Number.isFinite) ||
      width <= 0 || height <= 0 ||
      x >= dimensions.width || y >= dimensions.height || x + width <= 0 || y + height <= 0 ||
      style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" ||
      (style.opacity !== undefined && style.opacity !== "" && Number(style.opacity) === 0)
    ) return unavailable();
    const anchor = captureMohenPosition(live, time, dimensions, "point");
    const result = addMohenReference(shell.projectId, anchor);
    shell.showToast(result.message, result.ok ? "info" : "error");
    if (result.ok) useDockLayoutStore.getState().activatePanel("mohenChat");
    return result.ok;
  } catch {
    return unavailable();
  }
}

/** Only expose the MoHen action in the actual Studio shell; standalone native
 * Timeline hosts retain exactly their own menu.
 */
export function ClipMenuMohenReference({
  element,
  currentTime,
  onClose,
}: {
  element: TimelineElement;
  currentTime: number;
  onClose: () => void;
}) {
  const shell = useStudioShellContextOptional();
  const actions = useDomEditActionsContextOptional();
  const playing = usePlayerStore((state) => state.isPlaying);
  if (!shell || !actions || !hasVisualTarget(element)) return null;
  const enabled = canReferenceTimelineClip(element, currentTime, playing);
  return (
    <div role="group" aria-label="MoHen 引用" className={menuClasses.group}>
      <button
        type="button"
        role="menuitem"
        disabled={!enabled}
        className={`${menuClasses.row} flex items-center justify-between ${enabled ? menuClasses.rowEnabled : menuClasses.rowDisabled}`}
        title={enabled ? "引用此镜头在播放头时刻的真实时间和位置" : "请暂停播放并把播放头放在该镜头内"}
        onClick={() => {
          if (!enabled) return;
          onClose();
          void captureTimelineClipReference(element, shell, actions);
        }}
      >
        <span>引用当前画面与位置</span>
      </button>
    </div>
  );
}
