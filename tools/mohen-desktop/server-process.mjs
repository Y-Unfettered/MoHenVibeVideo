import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { STUDIO_ORIGIN } from "./policy.mjs";

/**
 * One owned Bun child, ready only on its own private IPC channel.
 * A random/existing HTTP response is never accepted as readiness.
 */
export function startOwnedServer({
  bun,
  script,
  cwd,
  agentEnabled,
  spawnProcess = spawn,
  startupTimeout = 90_000,
  closeTimeout = 12_000,
}) {
  if (![bun, script, cwd].every(isAbsolute)) throw new Error("无效的本机工作台启动路径。");
  const child = spawnProcess(bun, ["--bun", script], {
    cwd,
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    serialization: "json",
    env: { ...process.env, MOHEN_ENABLE_CODEX: agentEnabled ? "1" : "0" },
  });
  let closed = false;
  let stopping;
  let resolveExit;
  const exited = new Promise((resolve) => (resolveExit = resolve));
  function onExit(code, signal) {
    if (closed) return;
    closed = true;
    resolveExit({ code, signal });
  }
  child.once("exit", onExit);
  child.once("error", () => onExit(null, null));

  const ready = new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => fail("本机工作台启动超时，请查看终端日志。"), startupTimeout);
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      child.off("message", onMessage);
      error ? reject(new Error(error)) : resolve(STUDIO_ORIGIN);
    };
    const fail = (message) => finish(message);
    function onMessage(message) {
      if (message?.type === "ready" && message.origin === STUDIO_ORIGIN) finish();
      else if (message?.type === "startup-error")
        fail(
          message.message === "port-in-use"
            ? "桌面工作台端口 5191 已被占用。请先关闭占用该端口的程序；不会连接或停止其他服务。"
            : "本机工作台启动失败，请查看终端日志。",
        );
    }
    child.on("message", onMessage);
    exited.then(() => fail("本机工作台进程已退出，请查看终端日志。"));
  });

  function stop() {
    if (stopping) return stopping;
    stopping = (async () => {
      if (closed) return exited;
      // On normal exit AND parent crash, the server's private IPC disconnect
      // triggers Vite.close() (including history/Agent cleanup).
      if (child.connected) {
        try {
          child.disconnect();
        } catch {}
      }
      let timer;
      const deadline = new Promise((resolve) => {
        timer = setTimeout(() => {
          // Only our own child. Never scan or kill unrelated processes/ports.
          try {
            child.kill();
          } catch {}
          resolve();
        }, closeTimeout);
      });
      await Promise.race([exited, deadline]);
      clearTimeout(timer);
      // Give the OS a short interval for the targeted fallback to terminate.
      if (!closed) {
        let finalTimer;
        await Promise.race([
          exited,
          new Promise((resolve) => (finalTimer = setTimeout(resolve, 2000))),
        ]);
        clearTimeout(finalTimer);
      }
    })();
    return stopping;
  }
  return { child, ready, exited, stop };
}
