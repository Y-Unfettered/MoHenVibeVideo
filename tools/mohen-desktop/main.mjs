import { app, BrowserWindow, Menu, dialog, session, ipcMain } from "electron";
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
import { createWorkbenchRecording, RECORDING_CHANNELS } from "./workbench-recording.mjs";
import { textContextMenuTemplate } from "./text-context-menu.mjs";
import { createRecordingDownloads } from "./recording-downloads.mjs";

const bun = process.env.MOHEN_DESKTOP_BUN;
const studioDir = fileURLToPath(new URL("../../packages/studio/", import.meta.url));
const agentEnabled = process.env.MOHEN_DESKTOP_AGENT === "1";
let mainWindow;
let ownedServer;
let quitting = false;
let allowQuit = false;
let closeWarning = false;
const workbenchRecording = createWorkbenchRecording({
  getWindow: () => mainWindow,
  confirm: async (window, signal) => {
    const result = await dialog.showMessageBox(window, {
      type: "question",
      title: "录制制作过程",
      message: "是否开始录制当前墨痕工作台？",
      detail:
        "本次仅录制当前项目的工作台网页内容，不录系统桌面、其他窗口或音频。切换项目、关闭窗口或停止录屏即结束授权。",
      buttons: ["取消", "开始录制"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal,
    });
    return result.response === 1 && !signal.aborted;
  },
});

const recordingDownloads = createRecordingDownloads({
  getWindow: () => mainWindow,
  onIncomplete: () => {
    if (!quitting)
      dialog.showErrorBox("录屏下载未完成", "录屏文件下载已取消或中断，请检查下载位置。");
  },
});
app.setName("MoHen Studio Dev");
app.setPath("userData", resolve(app.getPath("appData"), "MoHen Studio Dev"));
// Renderer cannot reach Node/Electron; only the fixed, scoped recording bridge.
app.enableSandbox();

async function quitSafely() {
  if (quitting) return;
  quitting = true;
  workbenchRecording.shutdown();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
  await ownedServer?.stop();
  allowQuit = true;
  app.quit();
}
function protectRecordingOnClose() {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    (!workbenchRecording.hasSession(mainWindow.webContents) &&
      !workbenchRecording.downloadHandoffPending(mainWindow.webContents) &&
      !recordingDownloads.hasPending(mainWindow.webContents))
  )
    return false;
  workbenchRecording.requestStopForClose(mainWindow.webContents);
  if (!closeWarning) {
    closeWarning = true;
    void dialog
      .showMessageBox(mainWindow, {
        type: "warning",
        title: "录屏尚未完成下载",
        message: "已请求停止录屏。请等待 WebM 下载完成后再关闭工作台。",
        detail:
          "如果工作台没有响应，也可以放弃尚未保存的录屏片段并关闭。未完成的录制或下载可能丢失。",
        buttons: ["等待下载", "放弃尚未保存片段并关闭"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then((result) => {
        if (result.response === 1 && !quitting) void quitSafely();
      })
      .catch(() => {})
      .finally(() => {
        closeWarning = false;
      });
  }
  return true;
}
app.on("before-quit", (event) => {
  if (allowQuit) return;
  event.preventDefault();
  if (!protectRecordingOnClose()) void quitSafely();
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
  // Keep display-capture denied. Electron 45 uses this permission for both
  // getDisplayMedia and legacy getUserMedia chromeMediaSource desktop/window
  // capture; allowing it would bypass a self-tab-only request handler.
  // Workbench recording uses only the separate native-consent capturePage path.
  ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
}

async function launch() {
  if (!bun || !isAbsolute(bun)) throw new Error("请用 bun run studio:desktop 启动桌面工作台。");
  Menu.setApplicationMenu(null);
  configurePermissions(session.defaultSession);
  session.defaultSession.on("will-download", (_event, item, contents) => {
    if (
      workbenchRecording.expectedDownload(contents) &&
      recordingDownloads.observe(item, contents)
    ) {
      workbenchRecording.downloadStarted(contents);
    }
  });
  ipcMain.handle(RECORDING_CHANNELS.start, (event) => workbenchRecording.start(event));
  ipcMain.handle(RECORDING_CHANNELS.nextFrame, (event, token) =>
    workbenchRecording.nextFrame(event, token),
  );
  ipcMain.handle(RECORDING_CHANNELS.stop, (event, token) => workbenchRecording.stop(event, token));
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
  const options = windowOptions();
  mainWindow = new BrowserWindow({
    ...options,
    webPreferences: {
      ...options.webPreferences,
      preload: fileURLToPath(new URL("./recording-preload.cjs", import.meta.url)),
    },
  });
  secureWebContents(mainWindow.webContents);
  mainWindow.webContents.on("context-menu", (_event, params) => {
    const window = mainWindow;
    if (!window || window.isDestroyed()) return;
    const template = textContextMenuTemplate(window.webContents, params);
    if (template) Menu.buildFromTemplate(template).popup({ window, frame: params.frame });
  });
  workbenchRecording.attach(mainWindow.webContents);
  mainWindow.once("ready-to-show", () => {
    if (!quitting && mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
  mainWindow.on("close", (event) => {
    if (!quitting && protectRecordingOnClose()) event.preventDefault();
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
