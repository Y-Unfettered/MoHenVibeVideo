import { randomUUID } from "node:crypto";
import { isStudioShell } from "./policy.mjs";

export const RECORDING_CHANNELS = Object.freeze({
  start: "mohen:recording:start",
  nextFrame: "mohen:recording:next-frame",
  stop: "mohen:recording:stop",
});
const MAX_WIDTH = 1280;
const MAX_HEIGHT = 720;
const MAX_JPEG = 1_000_000;
const FRAME_INTERVAL = 100; // 10 fps, serial pull; no frame queue.
const CONSENT_TIMEOUT = 30_000;
const CONSENT_COOLDOWN = 4000;
const DOWNLOAD_HANDOFF_GRACE = 4000;
const IDLE_TIMEOUT = 20_000;
const MAX_DURATION = 30 * 60_000;
const CAPTURE_TIMEOUT = 5000;

function projectAt(url) {
  if (!isStudioShell(url)) return null;
  try {
    const hash = new URL(url).hash;
    if (!hash.startsWith("#project/")) return null;
    const id = decodeURIComponent(hash.slice(9).split("?")[0]);
    if (
      !id ||
      id === "." ||
      id === ".." ||
      id.length > 255 ||
      /[\\/\u0000-\u001f\u007f]/.test(id) ||
      /^[a-z]:/i.test(id)
    )
      return null;
    return id;
  } catch {
    return null;
  }
}

const denied = (message = "录屏授权已取消或失效。") => ({ status: "denied", message });

/**
 * The only frame source is this exact live BrowserWindow's WebContents.
 * No desktopCapturer, media permission, source IDs, filenames or command IPC.
 * A session token is minted by the main process only for one trusted project.
 */
export function createWorkbenchRecording({ getWindow, confirm, now = () => performance.now() }) {
  let current;
  let consentCooldownUntil = -Infinity;
  let recentDownloadHandoff;
  let inFlight = false;

  function trusted(event, requireProject = true) {
    try {
      const window = getWindow();
      const contents = window?.webContents;
      const frame = event.senderFrame;
      if (
        !window ||
        window.isDestroyed() ||
        !contents ||
        contents.isDestroyed() ||
        contents !== event.sender ||
        !frame ||
        frame !== contents.mainFrame ||
        frame.detached ||
        !isStudioShell(contents.getURL()) ||
        !isStudioShell(frame.url)
      )
        return null;
      const project = projectAt(contents.getURL());
      if (requireProject && (!project || project !== projectAt(frame.url))) return null;
      return { window, contents, frame, project };
    } catch {
      return null;
    }
  }

  function sameScope(a, b) {
    return (
      !!a &&
      !!b &&
      a.window === b.window &&
      a.contents === b.contents &&
      a.frame === b.frame &&
      a.project === b.project
    );
  }

  function invalidate(entry, message = "录屏已停止。") {
    if (current !== entry || entry.state === "ended") return;
    // A denied/cancelled/expired pending consent cannot immediately be
    // re-opened by the same trusted renderer. Completed recordings do not
    // incur this cooldown and every later recording still needs consent.
    if (entry.state === "pending") consentCooldownUntil = now() + CONSENT_COOLDOWN;
    entry.state = "ended";
    entry.message = message;
    clearTimeout(entry.consentTimer);
    clearTimeout(entry.idleTimer);
    clearTimeout(entry.durationTimer);
    entry.abort.abort();
  }

  function clear(entry) {
    if (current !== entry) return;
    invalidate(entry);
    current = undefined;
  }

  function armIdle(entry) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = setTimeout(
      () => invalidate(entry, "录屏连接已超时，请重新开始。"),
      IDLE_TIMEOUT,
    );
    entry.idleTimer.unref?.();
  }

  function visible(scope) {
    try {
      const [width, height] = scope.window.getContentSize();
      return (
        scope.window.isVisible() &&
        !scope.window.isMinimized() &&
        width > 0 &&
        height > 0 &&
        width <= 4096 &&
        height <= 2160
      );
    } catch {
      return false;
    }
  }

  function start(event) {
    const scope = trusted(event);
    if (!scope || !visible(scope) || !scope.window.isFocused())
      return denied("请在当前可见的项目工作台主动启动录屏。");
    if (inFlight || (current && current.state !== "ended"))
      return denied("当前已有录屏或授权请求。");
    if (now() < consentCooldownUntil) return denied("本次录屏授权已取消，请稍等几秒后主动重试。");
    if (current) clear(current);
    const entry = {
      scope,
      token: randomUUID(),
      state: "pending",
      abort: new AbortController(),
      lastFrame: -Infinity,
    };
    current = entry;
    entry.consentTimer = setTimeout(() => invalidate(entry, "录屏授权超时。"), CONSENT_TIMEOUT);
    entry.consentTimer.unref?.();
    // Confirmation is native, parented, and default Cancel; no frame is
    // acquired before the user accepts. A stale reply cannot resurrect a token.
    Promise.resolve()
      .then(() =>
        current === entry && entry.state === "pending"
          ? confirm(scope.window, entry.abort.signal)
          : false,
      )
      .then((accepted) => {
        if (current !== entry || entry.state !== "pending") return;
        clearTimeout(entry.consentTimer);
        const fresh = trusted(event);
        if (!accepted || !sameScope(scope, fresh) || !visible(scope)) {
          invalidate(entry, "已取消录制，或当前项目已变化。");
          return;
        }
        entry.state = "active";
        armIdle(entry);
        entry.durationTimer = setTimeout(
          () => invalidate(entry, "已达到单次录屏时间上限。"),
          MAX_DURATION,
        );
        entry.durationTimer.unref?.();
      })
      .catch(() => invalidate(entry, "无法确认录屏授权。"));
    return { status: "pending", token: entry.token };
  }

  function own(event, token) {
    const scope = trusted(event);
    const entry = current;
    return typeof token === "string" &&
      entry &&
      token === entry.token &&
      sameScope(scope, entry.scope)
      ? entry
      : null;
  }

  async function nextFrame(event, token) {
    const entry = own(event, token);
    if (!entry) return denied();
    if (entry.state === "ended") {
      return denied(entry.message);
    }
    if (entry.state === "pending") return { status: "pending" };
    if (!visible(entry.scope)) {
      invalidate(entry, "工作台已不可见，录屏停止。");
      return denied(entry.message);
    }
    armIdle(entry);
    if (inFlight || now() - entry.lastFrame < FRAME_INTERVAL) return { status: "waiting" };
    entry.lastFrame = now();
    inFlight = true;
    let timer;
    try {
      // The official API captures the web page, not the screen/OS window.
      // Never pass an arbitrary rectangle or a supplied target.
      const capture = Promise.resolve(
        entry.scope.contents.capturePage(undefined, { stayHidden: true, stayAwake: false }),
      );
      // Keep inFlight held until the *actual* capture settles, even if timeout
      // wins. No second capture can race a hung or stale one.
      capture
        .finally(() => {
          inFlight = false;
        })
        .catch(() => {});
      const image = await Promise.race([
        capture,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("capture timeout")), CAPTURE_TIMEOUT);
        }),
      ]);
      if (
        current !== entry ||
        entry.state !== "active" ||
        !own(event, token) ||
        !visible(entry.scope)
      )
        return denied();
      if (image.isEmpty()) throw new Error("empty frame");
      const { width, height } = image.getSize();
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
        throw new Error("invalid image");
      const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height);
      const frame =
        scale < 1
          ? image.resize({
              width: Math.max(1, Math.floor(width * scale)),
              height: Math.max(1, Math.floor(height * scale)),
              quality: "good",
            })
          : image;
      const size = frame.getSize();
      if (size.width <= 0 || size.height <= 0 || size.width > MAX_WIDTH || size.height > MAX_HEIGHT)
        throw new Error("frame too large");
      const bytes = frame.toJPEG(72);
      if (!bytes.length || bytes.length > MAX_JPEG) throw new Error("encoded frame too large");
      entry.hadFrame = true;
      return {
        status: "frame",
        width: size.width,
        height: size.height,
        bytes: new Uint8Array(bytes),
      };
    } catch {
      // A synchronous capturePage throw must release the in-flight guard, too.
      if (!timer) inFlight = false;
      invalidate(entry, "当前平台录屏截图失败，请停止后重试或使用网页录屏。");
      return denied(entry.message);
    } finally {
      clearTimeout(timer);
    }
  }

  function stop(event, token) {
    // Cleanup remains possible after an in-page project switch. This cannot
    // grant or read frames and still requires the same main frame and token.
    const scope = trusted(event, false);
    const entry = current;
    if (
      !scope ||
      !entry ||
      typeof token !== "string" ||
      token !== entry.token ||
      scope.contents !== entry.scope.contents ||
      scope.frame !== entry.scope.frame ||
      scope.window !== entry.scope.window
    )
      return denied();
    // Renderer dispatches its WebM download anchor before calling stop.
    // Electron's will-download event can arrive after the IPC message.
    if (entry.hadFrame && !entry.downloadObserved) {
      recentDownloadHandoff = {
        contents: entry.scope.contents,
        until: now() + DOWNLOAD_HANDOFF_GRACE,
      };
    }
    clear(entry);
    return { status: "stopped" };
  }

  function navigation(contents, project, documentChanged = false) {
    const entry = current;
    if (
      entry &&
      entry.scope.contents === contents &&
      (documentChanged || entry.scope.project !== project)
    ) {
      if (documentChanged) clear(entry);
      else invalidate(entry, "项目已切换，录屏停止。");
    }
  }

  function attach(contents) {
    contents.on("did-start-navigation", (event) => {
      if (event.isMainFrame) navigation(contents, projectAt(event.url), !event.isSameDocument);
    });
    // Covers hash and history changes where no new document is loaded.
    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame) navigation(contents, projectAt(url));
    });
    contents.on("render-process-gone", () => navigation(contents, null, true));
    contents.once("destroyed", () => navigation(contents, null, true));
  }
  function shutdown() {
    if (current) clear(current);
    recentDownloadHandoff = undefined;
  }
  function hasSession(contents) {
    return !!contents && current?.scope.contents === contents;
  }
  function requestStopForClose(contents) {
    if (current?.scope.contents !== contents) return false;
    invalidate(current, "工作台即将关闭，正在保存已录制片段。");
    return true;
  }
  function downloadHandoffPending(contents) {
    return (
      !!contents &&
      recentDownloadHandoff?.contents === contents &&
      now() < recentDownloadHandoff.until
    );
  }
  function expectedDownload(contents) {
    return (
      (!!contents && current?.scope.contents === contents && current.hadFrame === true) ||
      downloadHandoffPending(contents)
    );
  }
  function downloadStarted(contents) {
    if (downloadHandoffPending(contents)) {
      recentDownloadHandoff = undefined;
      return;
    }
    if (current?.scope.contents === contents && current.hadFrame) current.downloadObserved = true;
  }
  return {
    start,
    nextFrame,
    stop,
    attach,
    shutdown,
    hasSession,
    requestStopForClose,
    downloadHandoffPending,
    expectedDownload,
    downloadStarted,
  };
}
