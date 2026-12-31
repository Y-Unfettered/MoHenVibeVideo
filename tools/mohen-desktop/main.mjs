import { app, BrowserWindow, Menu, dialog, session } from "electron";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  STUDIO_URL,
  isStudioShell,
  mayNavigate,
  mayGrantPermission,
  windowOptions,
} from "./policy.mjs";
import { startOwnedServer } from "./server-process.mjs";

const bun = process.env.MOHEN_DESKTOP_BUN;
const studioDir = fileURLToPath(new URL("../../packages/studio/", import.meta.url));
const agentEnabled = process.env.MOHEN_DESKTOP_AGENT === "1";
let mainWindow;
let ownedServer;
let quitting = false;
let allowQuit = false;

app.setName("MoHen Studio Dev");
app.setPath("userData", resolve(app.getPath("appData"), "MoHen Studio Dev"));
// Renderer cannot reach Node/Electron or any custom privileged IPC.
app.enableSandbox();

async function quitSafely() {
  if (quitting) return;
  quitting = true;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
  await ownedServer?.stop();
  allowQuit = true;
  app.quit();
}
app.on("before-quit", (event) => {
  if (allowQuit) return;
  event.preventDefault();
  void quitSafely();
});
app.on("window-all-closed", () => void quitSafely());
process.on("SIGINT", () => void quitSafely());
process.on("SIGTERM", () => void quitSafely());

function secureWebContents(contents) {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => {
    if (!isStudioShell(event.url)) event.preventDefault();
  });
  const guard = (event) => {
    if (!mayNavigate(event.url, event.isMainFrame)) event.preventDefault();
  };
  contents.on("will-frame-navigate", guard);
  contents.on("will-redirect", guard);
  contents.on("will-attach-webview", (event) => event.preventDefault());
}

function configurePermissions(ses) {
  ses.setPermissionCheckHandler((contents, permission, origin, details) => {
    const requestingUrl = details?.requestingUrl ?? contents?.getURL();
    return (
      origin === new URL(STUDIO_URL).origin &&
      mayGrantPermission(permission, requestingUrl, details?.isMainFrame)
    );
  });
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(
      mayGrantPermission(
        permission,
        details?.requestingUrl ?? contents.getURL(),
        details?.isMainFrame,
      ),
    );
  });
  // Desktop recording requires a future user-visible picker. Never choose a
  // screen/window silently. Browser mode keeps its existing native picker.
  ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
}

async function launch() {
  if (!bun || !isAbsolute(bun)) throw new Error("请用 bun run studio:desktop 启动桌面工作台。");
  Menu.setApplicationMenu(null);
  configurePermissions(session.defaultSession);
  ownedServer = startOwnedServer({
    bun,
    cwd: studioDir,
    script: resolve(studioDir, "scripts/mohen-desktop-server.mjs"),
    agentEnabled,
  });
  await ownedServer.ready;
  if (quitting) return;
  ownedServer.exited.then(() => {
    if (quitting) return;
    console.error("[MoHen Desktop] 本机工作台进程已退出。");
    dialog.showErrorBox("墨痕工作台", "工作台服务意外退出，请查看终端日志后重新启动。");
    void quitSafely();
  });
  mainWindow = new BrowserWindow(windowOptions());
  secureWebContents(mainWindow.webContents);
  mainWindow.once("ready-to-show", () => {
    if (!quitting && mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });
  await mainWindow.loadURL(STUDIO_URL);
}

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app
    .whenReady()
    .then(launch)
    .catch(async (error) => {
      await ownedServer?.stop();
      if (!quitting) {
        console.error("[MoHen Desktop]", error);
        dialog.showErrorBox("墨痕工作台启动失败", error.message);
      }
      await quitSafely();
    });
} else {
  allowQuit = true;
  app.quit();
}
