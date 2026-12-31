import { memo, useLayoutEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { usePlayerStore, type TimelineElement } from "../store/playerStore";
import { canSplitElement } from "../../utils/timelineElementSplit";
import { useContextMenuDismiss } from "../../hooks/useContextMenuDismiss";
import { useMenuKeyboardNav } from "./menuKeyboardNav";
import type { TimelineClipMenuItem } from "./TimelineTypes";
import { ClipMenuToolItems } from "./clipMenuToolItems";
import { ClipMenuAudioItems } from "./clipMenuAudioItems";
import { ClipMenuLinkItems } from "./clipMenuLinkItems";
import { ClipMenuMohenReference } from "./clipMenuMohenReference";
import { menuClasses } from "../../components/ui/menuStyle";
import { useStudioShellContextOptional } from "../../contexts/StudioContext";
import { useTimelineEditContextOptional } from "../../contexts/TimelineEditContext";
import { keyHint, useStudioKeys } from "./studioShortcuts";
import { placeMenu, type MenuAnchor } from "../../components/ui/menuPosition";

function useMeasuredHeight(ref: RefObject<HTMLDivElement | null>, anchorKey: string): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    setHeight(node.offsetHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setHeight(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, anchorKey]);
  return height;
}

interface ClipContextMenuProps {
  anchor: MenuAnchor;
  element: TimelineElement;
  currentTime: number;
  onClose: () => void;
  onSplit: (element: TimelineElement, splitTime: number) => void;
  onDelete: (element: TimelineElement) => void;
  onCopy?: () => boolean;
  onPaste?: () => Promise<void>;
  onDuplicate?: () => Promise<boolean>;
  canPaste?: boolean;
  hostItems?: readonly TimelineClipMenuItem[] | undefined;
  splitShortcut?: string | undefined;
}

const itemClass = (enabled: boolean) =>
  `${menuClasses.row} flex items-center justify-between ${enabled ? menuClasses.rowEnabled : menuClasses.rowDisabled}`;

/** The host's items, above Studio's. A pick closes the menu; focus the item moves stays where it went. */
function HostItems({
  items,
  onClose,
}: {
  items: readonly TimelineClipMenuItem[];
  onClose: () => void;
}) {
  return (
    <>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          className={itemClass(!item.disabled)}
          disabled={item.disabled}
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          <span className="flex items-center gap-2">
            {item.icon}
            {item.label}
          </span>
          {item.shortcut && (
            <span className="text-neutral-500 text-[10px] ml-3">{item.shortcut}</span>
          )}
        </button>
      ))}
    </>
  );
}

// A menu with many independently gated items (Split/Delete/Copy/Paste/Duplicate).
// fallow-ignore-next-line complexity
export const ClipContextMenu = memo(function ClipContextMenu({
  anchor,
  element,
  currentTime,
  onClose,
  onSplit,
  onDelete,
  onCopy,
  onPaste,
  onDuplicate,
  canPaste,
  hostItems = [],
  splitShortcut,
}: ClipContextMenuProps) {
  const keys = useStudioKeys();
  const shell = useStudioShellContextOptional();
  // The popup renders into body, and the preview may be in a detached dock.
  // Capture the right-click's original host before the popup covers that point.
  const [mohen] = useState(() =>
    Boolean(
      shell?.previewIframeRef?.current?.closest(".mohen-edit-shell") ||
      document
        .elementFromPoint?.(anchor.left, (anchor.top + anchor.bottom) / 2)
        ?.closest(".mohen-edit-shell"),
    ),
  );
  const groupClass = mohen
    ? `${menuClasses.group} before:block before:px-3 before:pt-1.5 before:text-[10px] before:text-text-2 before:content-[attr(data-mohen-group-label)]`
    : menuClasses.group;
  const menuRef = useContextMenuDismiss(onClose);
  useMenuKeyboardNav(menuRef);
  const tools = useTimelineEditContextOptional().clipMenuTools !== false;
  // The right-clicked clip's own id: a member of the live multi-selection
  // means Copy/Duplicate act on the whole group, matching onContextMenuClip's
  // selection-preserving behaviour for a right-click inside it.
  const selectionSize = usePlayerStore((s) => {
    const id = element.key ?? element.id;
    return s.selectedElementIds.size > 1 && s.selectedElementIds.has(id)
      ? s.selectedElementIds.size
      : 1;
  });

  const isSplittable = canSplitElement(element) && ["video", "audio", "img"].includes(element.tag);
  const canSplit =
    isSplittable && currentTime > element.start && currentTime < element.start + element.duration;

  const splitLabel = !isSplittable
    ? null
    : canSplit
      ? mohen
        ? `在 ${currentTime.toFixed(2)} 秒处分割`
        : `Split at ${currentTime.toFixed(2)}s`
      : mohen
        ? "分割（将播放头移至片段内）"
        : "Split (move playhead inside clip)";

  const height = useMeasuredHeight(
    menuRef,
    `${anchor.left},${anchor.top},${anchor.bottom},${element.key ?? element.id}`,
  );
  const { left, top } = placeMenu(anchor, { width: mohen ? 220 : 200, height });

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Clip actions"
      data-mohen-clip-menu={mohen || undefined}
      className={`${menuClasses.panel} fixed z-200 min-w-[180px]${mohen ? " w-[220px] max-h-[calc(100dvh-16px)] overflow-y-auto" : ""}`}
      style={{ left, top }}
    >
      {hostItems.length > 0 && (
        <div
          role="group"
          aria-label="Host"
          data-mohen-group-label={mohen ? "扩展操作" : undefined}
          className={groupClass}
        >
          <HostItems items={hostItems} onClose={onClose} />
        </div>
      )}
      <ClipMenuMohenReference element={element} currentTime={currentTime} onClose={onClose} />
      <div
        role="group"
        aria-label="Time"
        data-mohen-group-label={mohen ? "时间编辑" : undefined}
        className={groupClass}
      >
        {splitLabel && (
          <button
            type="button"
            role="menuitem"
            className={`w-full flex items-center justify-between px-3 py-1.5 text-xs text-left outline-hidden focus-visible:bg-neutral-800 ${
              canSplit
                ? "text-neutral-300 hover:bg-neutral-800 cursor-pointer"
                : "text-neutral-600 cursor-not-allowed"
            }`}
            disabled={!canSplit}
            onClick={() => {
              if (canSplit) {
                onSplit(element, currentTime);
                onClose();
              }
            }}
          >
            <span>{splitLabel}</span>
            <span className="text-neutral-500 text-[10px] ml-3">
              {splitShortcut ?? keyHint("split", keys)}
            </span>
          </button>
        )}
        {tools && splitLabel && (
          <ClipMenuToolItems
            mohen={mohen}
            group="time"
            element={element}
            currentTime={currentTime}
            onClose={onClose}
          />
        )}
      </div>

      <div
        role="group"
        aria-label="Sound"
        data-mohen-group-label={mohen ? "声音" : undefined}
        className={groupClass}
      >
        {tools && (
          <>
            <ClipMenuAudioItems mohen={mohen} part="gain" element={element} onClose={onClose} />
            <ClipMenuToolItems
              mohen={mohen}
              group="sound"
              element={element}
              currentTime={currentTime}
              onClose={onClose}
            />
            <ClipMenuLinkItems mohen={mohen} part="link" element={element} onClose={onClose} />
            <ClipMenuAudioItems mohen={mohen} part="duck" element={element} onClose={onClose} />
          </>
        )}
      </div>

      <div
        role="group"
        aria-label="Picture"
        data-mohen-group-label={mohen ? "画面" : undefined}
        className={groupClass}
      >
        {tools && (
          <ClipMenuToolItems
            mohen={mohen}
            group="picture"
            element={element}
            currentTime={currentTime}
            onClose={onClose}
          />
        )}
      </div>

      <div
        role="group"
        aria-label="Clipboard"
        data-mohen-group-label={mohen ? "复制与粘贴" : undefined}
        className={groupClass}
      >
        {onCopy && (
          <button
            type="button"
            role="menuitem"
            className={itemClass(true)}
            onClick={() => {
              onCopy();
              onClose();
            }}
          >
            <span>
              {mohen
                ? selectionSize > 1
                  ? `复制 ${selectionSize} 个片段`
                  : "复制"
                : selectionSize > 1
                  ? `Copy ${selectionSize} clips`
                  : "Copy"}
            </span>
            <span className="text-neutral-500 text-[10px] ml-3">{keyHint("copy", keys)}</span>
          </button>
        )}
        {onPaste && (
          <button
            type="button"
            role="menuitem"
            className={itemClass(!!canPaste)}
            disabled={!canPaste}
            onClick={() => {
              if (!canPaste) return;
              void onPaste();
              onClose();
            }}
          >
            <span>{mohen ? "粘贴" : "Paste"}</span>
            <span className="text-neutral-500 text-[10px] ml-3">{keyHint("paste", keys)}</span>
          </button>
        )}
        {onDuplicate && (
          <button
            type="button"
            role="menuitem"
            className={itemClass(true)}
            onClick={() => {
              void onDuplicate();
              onClose();
            }}
          >
            <span>
              {mohen
                ? selectionSize > 1
                  ? `创建 ${selectionSize} 个片段的副本`
                  : "创建副本"
                : selectionSize > 1
                  ? `Duplicate ${selectionSize} clips`
                  : "Duplicate"}
            </span>
            <span className="text-neutral-500 text-[10px] ml-3">{keyHint("duplicate", keys)}</span>
          </button>
        )}
      </div>

      <div role="group" aria-label="Delete">
        <button
          type="button"
          role="menuitem"
          className="w-full flex items-center justify-between px-3 py-1.5 text-xs text-danger-ink hover:bg-neutral-800 focus-visible:bg-neutral-800 outline-hidden cursor-pointer text-left"
          onClick={() => {
            onDelete(element);
            onClose();
          }}
        >
          <span>{mohen ? "删除" : "Delete"}</span>
          <span className="text-neutral-500 text-[10px] ml-3">
            {keyHint("deleteSelectedAlt", keys)}
          </span>
        </button>
        {tools && (
          <ClipMenuLinkItems mohen={mohen} part="delete" element={element} onClose={onClose} />
        )}
      </div>
    </div>,
    document.body,
  );
});
