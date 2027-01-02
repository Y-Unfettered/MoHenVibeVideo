import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ProjectToolError } from "./mohenProjectTools.js";

export type NativeCommand = "lint" | "check" | "check_range" | "snapshot" | "render";
export type NativeCommandRequest = {
  command: NativeCommand;
  dir: string;
  output: string;
  times: number[];
  signal: AbortSignal;
};
export type NativeCommandResult = { code: number; report?: unknown };
export type NativeProjectRunner = (request: NativeCommandRequest) => Promise<NativeCommandResult>;

/** Only the maintained local HyperFrames CLI is invoked, never a model-supplied executable,
 * raw shell string, npm install, project script, arbitrary path or additional flags. */
export function nativeCommandArgs({ command, dir, output, times }: NativeCommandRequest): string[] {
  const at = times.join(",");
  switch (command) {
    case "lint":
      return ["lint", dir, "--json"];
    case "check_range":
    case "check":
      return [
        "check",
        dir,
        "--json",
        "--snapshots",
        "--visual-qa",
        "--no-browser-gpu",
        ...(at ? [command === "check_range" ? "--range" : "--at", at] : []),
      ];
    case "snapshot":
      return [
        "snapshot",
        dir,
        "--json",
        "--no-browser-gpu",
        "--output",
        output,
        ...(at ? ["--at", at] : []),
      ];
    case "render":
      return [
        "render",
        dir,
        "--json",
        "--format",
        "mp4",
        "--fps",
        "30",
        "--quality",
        "standard",
        "--workers",
        "1",
        "--no-browser-gpu",
        "--refuse-outside-files",
        ...(times.length === 2 ? ["--start", String(times[0]), "--end", String(times[1])] : []),
        "--output",
        output,
      ];
  }
}

/** Native check success is not credible unless the visual-qa stage inspected
 * the requested range. Fail independently of the CLI's reported exit status,
 * so a missing or malformed report cannot make an Agent finalize unchecked. */
export function nativeVisualQaResult(
  request: Pick<NativeCommandRequest, "command" | "times">,
  result: NativeCommandResult,
): NativeCommandResult {
  if (request.command !== "check" && request.command !== "check_range") return result;
  if (result.code !== 0) return result;
  const report =
    result.report && typeof result.report === "object"
      ? (result.report as Record<string, unknown>)
      : {};
  const visual =
    report.visualQa && typeof report.visualQa === "object"
      ? (report.visualQa as Record<string, unknown>)
      : {};
  const { start, end, frames, findings } = visual;
  const validRange =
    typeof start === "number" &&
    Number.isFinite(start) &&
    start >= 0 &&
    typeof end === "number" &&
    Number.isFinite(end) &&
    end >= start;
  const requestedRange =
    request.command !== "check_range" ||
    (validRange && start === request.times[0] && end === request.times[1]);
  const validFindings =
    Array.isArray(findings) &&
    findings.every(
      (f) =>
        f &&
        typeof f === "object" &&
        typeof f.rule === "string" &&
        ["error", "warning", "info"].includes(f.severity) &&
        typeof f.message === "string" &&
        typeof f.time === "number" &&
        Number.isFinite(f.time) &&
        validRange &&
        f.time >= start - 1e-9 &&
        f.time <= end + 1e-9,
    );
  if (
    !validRange ||
    !requestedRange ||
    typeof frames !== "number" ||
    !Number.isSafeInteger(frames) ||
    frames <= 0 ||
    !validFindings
  ) {
    return {
      code: 1,
      report: {
        ...report,
        ok: false,
        error: {
          code: "visual_qa_incomplete",
          message:
            "视觉质检没有有效的实际采样覆盖或检查区间不匹配，本轮不能通过。请重新运行 HyperFrames 检查。",
        },
      },
    };
  }
  if (findings.some((f) => f.severity === "error"))
    return { code: 1, report: { ...report, ok: false } };
  return result;
}

function nodeExecutable() {
  if (!process.versions.bun) return process.execPath;
  for (const part of (process.env.PATH ?? process.env.Path ?? "").split(delimiter)) {
    if (!part || !/^([a-z]:[\\/]|\/)/i.test(part)) continue;
    const node = join(part, process.platform === "win32" ? "node.exe" : "node");
    if (existsSync(node) && lstatSync(node).isFile()) return realpathSync(node);
  }
  throw new ProjectToolError("未找到本机 Node.js；HyperFrames 检查和渲染暂不可用。");
}

function childEnv(home: string, chrome?: string) {
  const env: NodeJS.ProcessEnv = {};
  for (const k of [
    "PATH",
    "HYPERFRAMES_BROWSER_PATH",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramW6432",
    "Path",
    "PATHEXT",
    "SystemRoot",
    "windir",
    "SystemDrive",
    "ComSpec",
    "TEMP",
    "TMP",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "TZ",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XDG_RUNTIME_DIR",
    "PRODUCER_HEADLESS_SHELL_PATH",
    "PUPPETEER_EXECUTABLE_PATH",
    "FFMPEG_PATH",
    "FFPROBE_PATH",
  ]) {
    if (process.env[k] !== undefined) env[k] = process.env[k];
  }
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    XDG_CACHE_HOME: home,
    HYPERFRAMES_NO_TELEMETRY: "1",
    HYPERFRAMES_NO_UPDATE_CHECK: "1",
    DO_NOT_TRACK: "1",
    CI: "1",
    PRODUCER_RESTRICT_PAGE_NETWORK: "true",
    MOHEN_PROJECT_ONLY_RENDER: "1",
    ...(chrome ? { HYPERFRAMES_BROWSER_PATH: chrome, PRODUCER_HEADLESS_SHELL_PATH: chrome } : {}),
  };
}

function stopTree(child: ChildProcessWithoutNullStreams) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    // The only executable permitted here beyond Node is the OS tree stopper,
    // with the PID of the exact process our host spawned, not a model argument.
    const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
    const killer = spawn(
      join(root, "System32", "taskkill.exe"),
      ["/PID", String(child.pid), "/T", "/F"],
      { windowsHide: true, shell: false, stdio: "ignore" },
    );
    killer.on("error", () => child.kill());
    killer.unref();
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill();
    }
  }
}

export function createNativeProjectRunner(
  repoRoot: string,
  browserPath?: () => string | undefined | null,
): NativeProjectRunner {
  const repo = resolve(repoRoot);
  const entry = join(repo, "packages", "cli", "src", "cli.ts");
  // Use the checked-out source, not a stale installed build or npx download.
  const loader = () => pathToFileURL(createRequire(join(repo, "package.json")).resolve("tsx")).href;
  return async (req) => {
    req.signal.throwIfAborted();
    if (!existsSync(entry)) throw new ProjectToolError("当前工作台缺少 HyperFrames CLI 源码。");
    if (req.command !== "lint") {
      const builtProxy = join(
        repo,
        "packages",
        "engine",
        "dist",
        "services",
        "publicNetwork",
        "captureProxy.js",
      );
      try {
        if (
          !readFileSync(builtProxy, "utf8").includes("MOHEN_PROJECT_ONLY_RENDER") ||
          !readFileSync(
            join(repo, "packages", "core", "dist", "fonts", "deterministicFonts.js"),
            "utf8",
          ).includes("MOHEN_PROJECT_ONLY_RENDER")
        )
          throw Error();
      } catch {
        throw new ProjectToolError(
          "请先构建 HyperFrames core 与 engine（bun run --filter @hyperframes/core build；bun run --filter @hyperframes/engine build），更新隔离渲染策略后再运行。",
        );
      }
    }
    const home = join(req.dir, ".mohen-native-home");
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const executable = nodeExecutable();
    let chrome: string | undefined | null;
    if (req.command !== "lint") {
      // Reuse the same trusted, pinned Headless Shell resolver as HyperFrames
      // rendering. The Studio thumbnail browser is a fallback only: full
      // desktop Chrome timed out on actual Windows snapshot/render QA.
      const manager = join(repo, "packages", "engine", "dist", "services", "browserManager.js");
      const { resolveHeadlessShellPath } = (await import(pathToFileURL(manager).href)) as {
        resolveHeadlessShellPath(): string | undefined;
      };
      chrome = resolveHeadlessShellPath() ?? browserPath?.();
      req.signal.throwIfAborted();
    }
    return new Promise((resolveResult, reject) => {
      let stdout = "",
        overflow = false,
        cancelled = false,
        settled = false;
      if (!chrome && req.command !== "lint") {
        reject(
          new ProjectToolError(
            "未找到已经安装的 Chrome/Chromium，无法进行真实画面检查；不会自动安装浏览器。",
          ),
        );
        return;
      }
      const child = spawn(executable, ["--import", loader(), entry, ...nativeCommandArgs(req)], {
        cwd: req.dir,
        env: childEnv(home, chrome ?? undefined),
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      });
      const abort = () => {
        cancelled = true;
        stopTree(child);
      };
      // The underlying CLI has its own stage/navigation error handling; a
      // long render or full-project check must not be killed by elapsed time.
      // JSON render is quiet by design, so silence isn't evidence of a stall.
      const cleanup = () => {
        req.signal.removeEventListener("abort", abort);
      };
      req.signal.addEventListener("abort", abort, { once: true });
      if (req.signal.aborted) abort();
      child.stdin.end();
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        if (overflow) return;
        stdout += String(chunk);
        if (Buffer.byteLength(stdout) > 4_000_000) {
          overflow = true;
          stopTree(child);
        }
      });
      // Native stderr can contain local paths or secrets, so do not send it to the model.
      child.stderr.resume();
      child.once("error", () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(
          new ProjectToolError(
            "HyperFrames 本机工具进程启动失败。请从普通桌面工作台运行；不会绕过 Windows 权限。",
          ),
        );
      });
      child.once("close", (code) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (cancelled || req.signal.aborted || overflow) {
          reject(
            new ProjectToolError(
              "HyperFrames 工具已手动停止或输出超出单次响应安全范围；本轮不保存工程。",
            ),
          );
          return;
        }
        let report: unknown;
        try {
          report = JSON.parse(stdout);
        } catch {
          /* Missing machine report is not a success. */
        }
        if (code === null || (report === undefined && req.command !== "render")) {
          reject(new ProjectToolError("HyperFrames 未返回有效机器报告，请检查浏览器或本机依赖。"));
          return;
        }
        resolveResult(nativeVisualQaResult(req, { code, report }));
      });
    });
  };
}
