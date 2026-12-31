import { trackPreviewFeatureUsed } from "../../utils/previewFeatureUsage";
import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  MagnetStraight,
  GridFour,
  Path,
  Ruler,
  FrameCorners,
  CaretDown,
  Check,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import { createPortal } from "react-dom";
import { useMohenPreviewPresentation } from "./MohenPreviewPresentation";
import { usePlayerStore } from "../../player/store/playerStore";
import { usePreviewOverlayContext } from "./PreviewOverlayProvider";
import { ownsPlainKeys } from "@hyperframes/core/typing-target";
import { keyHint, matchesKey, useStudioKeys } from "../../player/components/studioShortcuts";

// fallow-ignore-next-line complexity
export const SnapToolbar = memo(function SnapToolbar() {
  const keys = useStudioKeys();
  const presentation = useMohenPreviewPresentation();
  const auxiliaryTarget = presentation?.auxiliaryTarget;
  const auxiliaryId = useId();
  const auxiliaryRef = useRef<HTMLDivElement>(null);
  const auxiliaryButtonRef = useRef<HTMLButtonElement>(null);
  const auxiliaryPopupRef = useRef<HTMLDivElement>(null);
  const [auxiliaryOpen, setAuxiliaryOpen] = useState(false);
  const [auxiliarySpacingDraft, setAuxiliarySpacingDraft] = useState<string | null>(null);
  const [gridPopoverOpen, setGridPopoverOpen] = useState(false);
  const { state, actions } = usePreviewOverlayContext();
  const { snapPrefs: prefs, rulerVisible, safeMarginsVisible } = state;
  // Motion-path "set destination" toggle — shown only when the selected element
  // can take a path; arms a single canvas click to place it (MotionPathOverlay).
  const motionPathCreateAvailable = usePlayerStore((s) => s.motionPathCreateAvailable);
  const motionPathArmed = usePlayerStore((s) => s.motionPathArmed);
  const setMotionPathArmed = usePlayerStore((s) => s.setMotionPathArmed);
  const popoverRef = useRef<HTMLDivElement>(null);
  const gridButtonRef = useRef<HTMLButtonElement>(null);
  const gridSpacingAtFocus = useRef<number | null>(null);
  const currentGridSpacing = useRef(prefs.gridSpacing);
  currentGridSpacing.current = prefs.gridSpacing;
  const settleGridSpacing = useCallback(() => {
    const previous = gridSpacingAtFocus.current;
    gridSpacingAtFocus.current = null;
    if (previous !== null && previous !== currentGridSpacing.current)
      trackPreviewFeatureUsed("grid_spacing", "field");
  }, []);
  useEffect(() => settleGridSpacing, [settleGridSpacing]);

  const updatePrefs = useCallback(
    (patch: Partial<typeof prefs>) => {
      actions.setSnapPrefs(patch);
    },
    [actions],
  );

  const toggleSnap = useCallback(() => {
    updatePrefs({ snapEnabled: !prefs.snapEnabled });
    trackPreviewFeatureUsed("snapping", "button");
  }, [prefs.snapEnabled, updatePrefs]);

  const toggleGrid = useCallback(() => {
    updatePrefs({ gridVisible: !prefs.gridVisible });
    trackPreviewFeatureUsed("grid", "button");
  }, [prefs.gridVisible, updatePrefs]);

  useEffect(() => {
    // fallow-ignore-next-line complexity
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (ownsPlainKeys(e.target)) return;
      if (e.target instanceof HTMLIFrameElement) return;
      if (matchesKey(e, "snap")) {
        e.preventDefault();
        updatePrefs({ snapEnabled: !prefs.snapEnabled });
        if (!e.repeat) trackPreviewFeatureUsed("snapping", "keyboard");
      }
      if (matchesKey(e, "grid")) {
        e.preventDefault();
        updatePrefs({ gridVisible: !prefs.gridVisible });
        if (!e.repeat) trackPreviewFeatureUsed("grid", "keyboard");
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [prefs.gridVisible, prefs.snapEnabled, updatePrefs]);

  useEffect(() => {
    if (!gridPopoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target) || gridButtonRef.current?.contains(target)) return;
      settleGridSpacing();
      setGridPopoverOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [gridPopoverOpen, settleGridSpacing]);

  const closeAuxiliary = useCallback(() => {
    settleGridSpacing();
    setAuxiliarySpacingDraft(null);
    setAuxiliaryOpen(false);
  }, [settleGridSpacing]);
  useEffect(() => {
    if (!auxiliaryOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (!auxiliaryRef.current?.contains(e.target as Node)) closeAuxiliary();
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [auxiliaryOpen, closeAuxiliary]);

  useEffect(() => {
    if (!auxiliaryOpen) return;
    const popup = auxiliaryPopupRef.current;
    // Compact MoHen chrome lives in Dockview's header, whose 34px
    // slot is not the height available for the menu. Measure the real
    // preview pane in the same group instead of the portal destination.
    const pane = auxiliaryTarget?.closest("[data-compact-header-slot]")
      ? auxiliaryTarget.closest(".dv-groupview")?.querySelector("[data-studio-fullscreen-target]")
      : auxiliaryTarget?.closest("[data-mohen-preview-chrome]");
    if (!popup || !pane) return;
    const fitMenuHeight = () => {
      const available = pane.getBoundingClientRect().bottom - popup.getBoundingClientRect().top - 4;
      popup.style.maxHeight = `${Math.max(0, available)}px`;
    };
    fitMenuHeight();
    const observer = new ResizeObserver(fitMenuHeight);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [auxiliaryOpen, auxiliaryTarget]);

  // Use exactly the native preferences/actions and telemetry used below.
  // The editor header owns the presentation slot, not the overlay's state.
  if (auxiliaryTarget) {
    const entries = [
      {
        id: "ruler",
        label: "标尺",
        Icon: Ruler,
        enabled: rulerVisible,
        toggle: () => {
          actions.toggleRulers();
          trackPreviewFeatureUsed("ruler", "button");
        },
      },
      {
        id: "safe-margins",
        label: "安全区域",
        Icon: FrameCorners,
        enabled: safeMarginsVisible,
        toggle: () => {
          actions.toggleSafeMargins();
          trackPreviewFeatureUsed("safe_margins", "button");
        },
      },
      {
        id: "snap",
        label: "自动吸附",
        Icon: MagnetStraight,
        enabled: prefs.snapEnabled,
        shortcut: keyHint("snap", keys),
        toggle: toggleSnap,
      },
      {
        id: "grid",
        label: "网格",
        Icon: GridFour,
        enabled: prefs.gridVisible,
        shortcut: keyHint("grid", keys),
        toggle: toggleGrid,
      },
    ];
    const active = rulerVisible || safeMarginsVisible || prefs.gridVisible || prefs.snapToGrid;
    return createPortal(
      <div
        ref={auxiliaryRef}
        className="mh-preview-auxiliary"
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape" && auxiliaryOpen) {
            e.preventDefault();
            e.stopPropagation();
            closeAuxiliary();
            auxiliaryButtonRef.current?.focus();
          }
        }}
        onBlur={(e) => {
          if (auxiliaryOpen && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
            closeAuxiliary();
        }}
      >
        {motionPathCreateAvailable && (
          <button
            type="button"
            className="mh-preview-tool-trigger"
            data-mohen-preview-control="motion-destination"
            aria-label="Set motion destination"
            aria-pressed={motionPathArmed}
            title={motionPathArmed ? "点击画布设置运动终点" : "设置运动终点"}
            onClick={() => setMotionPathArmed(!motionPathArmed)}
          >
            <Path size={16} weight={motionPathArmed ? "fill" : "regular"} />
          </button>
        )}
        <button
          ref={auxiliaryButtonRef}
          type="button"
          className="mh-preview-tool-trigger"
          data-mohen-preview-control="auxiliary"
          data-active={active || undefined}
          aria-label="画布辅助"
          aria-expanded={auxiliaryOpen}
          aria-controls={auxiliaryOpen ? auxiliaryId : undefined}
          title="画布辅助：标尺、网格、安全区域与吸附"
          onClick={() => {
            if (auxiliaryOpen) closeAuxiliary();
            else setAuxiliaryOpen(true);
          }}
        >
          <SlidersHorizontal size={16} />
          <span className="mh-preview-auxiliary-label">画布辅助</span>
          <CaretDown size={10} />
        </button>
        {auxiliaryOpen && (
          <div
            ref={auxiliaryPopupRef}
            id={auxiliaryId}
            role="group"
            aria-label="画布辅助选项"
            className="mh-preview-auxiliary-popup"
          >
            {entries.map(({ id, label, Icon, enabled, shortcut, toggle }) => (
              <button
                key={id}
                type="button"
                className="mh-preview-auxiliary-option"
                data-mohen-preview-control={id}
                aria-pressed={enabled}
                onClick={toggle}
              >
                <Icon size={15} />
                <span>{label}</span>
                {shortcut && <kbd>{shortcut}</kbd>}
                <span className="mh-preview-auxiliary-check" aria-hidden="true">
                  {enabled && <Check size={14} weight="bold" />}
                </span>
              </button>
            ))}
            <div className="mh-preview-auxiliary-settings">
              <label>
                <span>网格间距（px）</span>
                <input
                  data-mohen-preview-control="grid-spacing"
                  type="number"
                  min={10}
                  max={500}
                  step={10}
                  value={auxiliarySpacingDraft ?? String(prefs.gridSpacing)}
                  onFocus={() => {
                    gridSpacingAtFocus.current = prefs.gridSpacing;
                    setAuxiliarySpacingDraft(String(prefs.gridSpacing));
                  }}
                  onBlur={() => {
                    settleGridSpacing();
                    setAuxiliarySpacingDraft(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  onChange={(e) => {
                    // Permit a transient empty/one-digit draft while typing. The
                    // native preference only receives values inside its range.
                    setAuxiliarySpacingDraft(e.target.value);
                    const val = Number.parseInt(e.target.value, 10);
                    if (
                      Number.isFinite(val) &&
                      val >= 10 &&
                      val <= 500 &&
                      val !== prefs.gridSpacing
                    )
                      updatePrefs({ gridSpacing: val });
                  }}
                />
              </label>
              <label>
                <span>吸附到网格</span>
                <input
                  type="checkbox"
                  data-mohen-preview-control="snap-to-grid"
                  checked={prefs.snapToGrid}
                  onChange={() => {
                    updatePrefs({ snapToGrid: !prefs.snapToGrid });
                    trackPreviewFeatureUsed("snap_to_grid", "button");
                  }}
                />
              </label>
            </div>
          </div>
        )}
      </div>,
      auxiliaryTarget,
    );
  }

  return (
    <div
      className="pointer-events-auto absolute top-2 right-2 z-50 flex items-center gap-1"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {motionPathCreateAvailable && (
        <button
          type="button"
          className={`rounded-md p-1.5 transition-colors active:scale-[0.95] ${
            motionPathArmed
              ? "bg-studio-accent/20 text-accent-ink"
              : "bg-black/40 text-white/60 hover:bg-black/60 hover:text-white/80"
          }`}
          onClick={() => setMotionPathArmed(!motionPathArmed)}
          title={
            motionPathArmed ? "Click the canvas to set the destination" : "Set motion destination"
          }
          aria-label="Set motion destination"
        >
          <Path size={16} weight={motionPathArmed ? "fill" : "regular"} />
        </button>
      )}
      {(
        [
          ["rulerVisible", "Ruler", Ruler],
          ["safeMarginsVisible", "Safe margins", FrameCorners],
        ] as const
      ).map(([key, label, Icon]) => {
        const visible = key === "rulerVisible" ? rulerVisible : safeMarginsVisible;
        const toggle = key === "rulerVisible" ? actions.toggleRulers : actions.toggleSafeMargins;
        return (
          <button
            key={key}
            type="button"
            className={`rounded-md p-1.5 transition-colors active:scale-[0.95] ${
              visible
                ? "bg-studio-accent/20 text-accent-ink"
                : "bg-black/40 text-white/60 hover:bg-black/60 hover:text-white/80"
            }`}
            onClick={() => {
              toggle();
              trackPreviewFeatureUsed(key === "rulerVisible" ? "ruler" : "safe_margins", "button");
            }}
            title={`${label} ${visible ? "on" : "off"}`}
            aria-label={`Toggle ${label.toLowerCase()}`}
            aria-pressed={visible}
          >
            <Icon size={16} weight={visible ? "fill" : "regular"} />
          </button>
        );
      })}
      <button
        type="button"
        className={`rounded-md p-1.5 transition-colors active:scale-[0.95] ${
          prefs.snapEnabled
            ? "bg-studio-accent/20 text-accent-ink"
            : "bg-black/40 text-white/60 hover:bg-black/60 hover:text-white/80"
        }`}
        onClick={toggleSnap}
        title={
          prefs.snapEnabled
            ? `Snap enabled (${keyHint("snap", keys)})`
            : `Snap disabled (${keyHint("snap", keys)})`
        }
        aria-label="Toggle snap"
      >
        <MagnetStraight size={16} weight={prefs.snapEnabled ? "fill" : "regular"} />
      </button>

      <div className="relative">
        <button
          ref={gridButtonRef}
          type="button"
          className={`rounded-md p-1.5 transition-colors active:scale-[0.95] ${
            prefs.gridVisible
              ? "bg-studio-accent/20 text-accent-ink"
              : "bg-black/40 text-white/60 hover:bg-black/60 hover:text-white/80"
          }`}
          onClick={toggleGrid}
          onContextMenu={(e) => {
            e.preventDefault();
            if (gridPopoverOpen) settleGridSpacing();
            setGridPopoverOpen((v) => !v);
          }}
          title={
            prefs.gridVisible
              ? `Grid visible (${keyHint("grid", keys)}). Right-click for spacing options`
              : `Grid hidden (${keyHint("grid", keys)}). Right-click for spacing options`
          }
          aria-label="Toggle grid"
        >
          <GridFour size={16} weight={prefs.gridVisible ? "fill" : "regular"} />
        </button>
        <button
          type="button"
          className="absolute -right-0.5 -bottom-0.5 rounded-sm p-0.5 text-white/50 hover:text-white/90 bg-black/50"
          onClick={() => {
            if (gridPopoverOpen) settleGridSpacing();
            setGridPopoverOpen((v) => !v);
          }}
          title="Grid options"
          aria-label="Grid options"
          aria-expanded={gridPopoverOpen}
        >
          <svg width="7" height="7" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
            <path d="M1 2.5l3 3 3-3z" />
          </svg>
        </button>

        {gridPopoverOpen && (
          <div
            ref={popoverRef}
            className="absolute right-0 top-full mt-1 rounded-lg bg-raised border border-border p-3 shadow-xl min-w-[180px]"
          >
            <label className="flex items-center justify-between text-xs text-white/80 mb-2">
              <span>Grid spacing</span>
              <input
                type="number"
                min={10}
                max={500}
                step={10}
                value={prefs.gridSpacing}
                onFocus={() => {
                  gridSpacingAtFocus.current = prefs.gridSpacing;
                }}
                onBlur={settleGridSpacing}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onChange={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  if (
                    Number.isFinite(val) &&
                    val >= 10 &&
                    val <= 500 &&
                    val !== prefs.gridSpacing
                  ) {
                    updatePrefs({ gridSpacing: val });
                  }
                }}
                className="w-16 rounded-sm bg-neutral-900 border border-neutral-600 px-1.5 py-0.5 text-xs text-white text-right tabular-nums outline-hidden focus:border-studio-accent"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.snapToGrid}
                onChange={() => {
                  updatePrefs({ snapToGrid: !prefs.snapToGrid });
                  trackPreviewFeatureUsed("snap_to_grid", "button");
                }}
                className="accent-studio-accent"
              />
              <span>Snap to grid</span>
            </label>
          </div>
        )}
      </div>
    </div>
  );
});
