export const STUDIO_HOST = "127.0.0.1";
export const STUDIO_PORT = 5191;
export const STUDIO_ORIGIN = `http://${STUDIO_HOST}:${STUDIO_PORT}`;
export const STUDIO_URL = STUDIO_ORIGIN + "/";
export const TITLEBAR_HEIGHT = 40;
// The initial window surface matches the studio HTML first paint. The native
// title bar retains its distinct header surface.
export const APP_BACKGROUND = "#111316";
export const TITLEBAR_BACKGROUND = "#1b2024";

/** Only the actual local Studio shell is a permissible top-level document. */
export function isStudioShell(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === STUDIO_ORIGIN &&
      parsed.pathname === "/" &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function isStudioFrame(url) {
  if (url === "about:blank" || url === "about:srcdoc") return true;
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === STUDIO_ORIGIN &&
      ["http:", "blob:"].includes(parsed.protocol) &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function mayNavigate(url, isMainFrame) {
  return isMainFrame ? isStudioShell(url) : isStudioFrame(url);
}

/** No implicit screen capture, camera, microphone, filesystem or external launch permissions. */
export function mayGrantPermission(permission, requestingUrl, isMainFrame) {
  return (
    isMainFrame === true &&
    isStudioShell(requestingUrl) &&
    ["clipboard-sanitized-write", "fullscreen"].includes(permission)
  );
}

export function windowOptions(platform = process.platform) {
  return {
    title: "墨痕 · MoHen Studio",
    width: 1440,
    height: 900,
    minWidth: 850,
    minHeight: 580,
    show: false,
    backgroundColor: APP_BACKGROUND,
    titleBarStyle: "hidden",
    // Native controls: no custom privileged window buttons / IPC.
    titleBarOverlay:
      platform === "darwin"
        ? true
        : { height: TITLEBAR_HEIGHT, color: TITLEBAR_BACKGROUND, symbolColor: "#d5d9dc" },
    resizable: true,
    minimizable: true,
    maximizable: true,
    closable: true,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
    },
  };
}
