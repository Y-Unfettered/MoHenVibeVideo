/** Electron's native window controls occupy part of the web viewport only
 * when Window Controls Overlay is present and visible. Keep browser routes
 * untouched, and use its live geometry rather than a hardcoded button width.
 */
interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
  getTitlebarAreaRect(): DOMRect;
}

function getOverlay(navigator: Navigator): WindowControlsOverlay | undefined {
  return (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlay })
    .windowControlsOverlay;
}

/** Avoid offering an unrelated official desktop install/launch inside our own
 * window. The Electron UA also covers fullscreen (overlay temporarily hidden).
 */
export function isMohenDesktopWindow(navigator: Navigator): boolean {
  return Boolean(getOverlay(navigator)?.visible) || /\bElectron\//.test(navigator.userAgent);
}

export function bindMohenTitlebarOverlay(win: Window, doc: Document): () => void {
  const overlay = getOverlay(win.navigator);
  if (!overlay) return () => {};
  const root = doc.documentElement;
  const clear = () => {
    delete root.dataset.mohenTitlebarOverlay;
    delete root.dataset.mohenTitlebarLeftControls;
    root.style.removeProperty("--mh-titlebar-left");
    root.style.removeProperty("--mh-titlebar-right");
    root.style.removeProperty("--mh-titlebar-height");
  };
  const update = () => {
    if (!overlay.visible) {
      clear();
      return;
    }
    const area = overlay.getTitlebarAreaRect();
    if (area.width <= 0 || area.height <= 0) {
      clear();
      return;
    }
    root.dataset.mohenTitlebarOverlay = "true";
    const left = Math.max(0, area.x);
    const right = Math.max(0, win.innerWidth - area.x - area.width);
    if (left > 0) root.dataset.mohenTitlebarLeftControls = "true";
    else delete root.dataset.mohenTitlebarLeftControls;
    root.style.setProperty("--mh-titlebar-left", left + "px");
    root.style.setProperty("--mh-titlebar-right", right + "px");
    root.style.setProperty("--mh-titlebar-height", area.height + "px");
  };
  update();
  overlay.addEventListener("geometrychange", update);
  win.addEventListener("resize", update);
  return () => {
    overlay.removeEventListener("geometrychange", update);
    win.removeEventListener("resize", update);
    clear();
  };
}
