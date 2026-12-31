import { existsSync, readdirSync, lstatSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import type { AgentModelCatalog } from "./mohenCodexModels.js";

/** WorkBuddy owns its login state. Keep the dedicated profile outside the
 * checkout, so updating the app cannot overwrite an independent login. */
export function defaultWorkBuddyConfigDir(
  fallback: string,
  env = process.env,
  platform = process.platform,
) {
  return platform === "win32" && env.LOCALAPPDATA && isAbsolute(env.LOCALAPPDATA)
    ? join(env.LOCALAPPDATA, "MoHenStudio", "workbuddy-profile")
    : fallback;
}

export type WorkBuddyLaunch = { command: string; prefix: string[]; bundled?: boolean };
/** Only the exact desktop layout/version verified against the real account
 * is eligible for model-only structured instructions. This is not an OS
 * sandbox. The old direct ACP execution boundary remains disabled. */
export function supportsWorkBuddyStructuredMode(launch: WorkBuddyLaunch | null): boolean {
  if (!launch || !launch.bundled || launch.prefix.length !== 1) return false;
  const command = launch.command.replace(/\\/g, "/");
  const entry = launch.prefix[0]!.replace(/\\/g, "/");
  if (!/^[A-Za-z]:\/.*\/versions\/5\.13\.2\/WorkBuddy-app\.exe$/i.test(command)) return false;
  return (
    entry.toLowerCase() ===
    command.slice(0, command.lastIndexOf("/") + 1).toLowerCase() +
      "resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs"
  );
}
export type WorkBuddyStatus = {
  state: "disabled" | "missing" | "signed-out" | "ready" | "unavailable";
  message: string;
  executionIsolation?: boolean;
};
export type WorkBuddyProbe = { status: WorkBuddyStatus; catalog: AgentModelCatalog };

export type JsonObject = Record<string, unknown>;
export const isObject = (value: unknown): value is JsonObject =>
  !!value && typeof value === "object" && !Array.isArray(value);
export const cleanLabel = (value: unknown, fallback: string) =>
  typeof value === "string"
    ? value
        .replace(/\p{Cc}/gu, "")
        .trim()
        .slice(0, 128) || fallback
    : fallback;

export class WorkBuddyFailure extends Error {
  constructor(
    public kind:
      | "auth"
      | "protocol"
      | "timeout"
      | "exit"
      | "cancelled"
      | "config"
      | "permission"
      | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "WorkBuddyFailure";
  }
}

function bundledLaunch(root: string): WorkBuddyLaunch | null {
  if (!isAbsolute(root)) return null;
  const versions = join(root, "versions");
  let names: string[] = [];
  try {
    names = readdirSync(versions, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^\d+(?:\.\d+){2,3}$/.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  } catch {
    /* Flat releases do not have versions. */
  }
  for (const dir of [...names.map((v) => join(versions, v)), root]) {
    const entry = join(
      dir,
      "resources",
      "app.asar.unpacked",
      "cli",
      "dist",
      "codebuddy-lite-wb.mjs",
    );
    for (const name of dir === root
      ? ["WorkBuddy.exe", "WorkBuddyAI.exe"]
      : ["WorkBuddy-app.exe"]) {
      const command = join(dir, name);
      if (
        existsSync(command) &&
        existsSync(entry) &&
        lstatSync(command).isFile() &&
        lstatSync(entry).isFile()
      )
        return { command, prefix: [entry], bundled: true };
    }
  }
  return null;
}

export function findWorkBuddy(
  env = process.env,
  platform = process.platform,
): WorkBuddyLaunch | null {
  if (platform === "win32" && env.MOHEN_WORKBUDDY_ROOT)
    return bundledLaunch(env.MOHEN_WORKBUDDY_ROOT);
  const folders = (env.PATH ?? env.Path ?? "").split(delimiter).filter((p) => p && isAbsolute(p));
  for (const folder of folders) {
    for (const name of ["codebuddy", "codebuddy-code"]) {
      const native = join(folder, platform === "win32" ? name + ".exe" : name);
      if (existsSync(native)) return { command: native, prefix: [] };
    }
    if (platform === "win32" && existsSync(join(folder, "codebuddy.cmd"))) {
      // Resolve npm's .cmd wrapper to the package entry point and run it with
      // Node directly; never invoke a shell with user-controlled input.
      const entries = [
        join(folder, "node_modules", "@tencent-ai", "codebuddy-code", "bin", "codebuddy.js"),
        join(folder, "node_modules", "@tencent-ai", "codebuddy-code", "bin", "codebuddy"),
      ];
      const entry = entries.find((p) => existsSync(p));
      const node = folders.map((p) => join(p, "node.exe")).find((p) => existsSync(p));
      if (entry && node) return { command: node, prefix: [entry] };
    }
  }
  if (platform === "win32") {
    for (const root of [
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs", "WorkBuddy"),
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, "WorkBuddy"),
      env.ProgramFiles && join(env.ProgramFiles, "WorkBuddy"),
      "D:\\software\\workbuddy",
    ]) {
      if (!root) continue;
      const found = bundledLaunch(root);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Environment for the isolated WorkBuddy profile: an explicit whitelist,
 * never an inherited copy. HOME/USERPROFILE and the XDG/AppData roots point
 * inside the isolated profile so global rules, MCP config and desktop
 * login state under the real home are not read. Every credential-shaped
 * variable (GH_TOKEN/GITHUB_TOKEN included) is dropped by construction:
 * only the named keys below survive. No undocumented env/config switch is
 * invented to disable global rules/MCP/auto-approval; prompt execution
 * stays fail-closed until a mandatory tool boundary is verified (see
 * WORKBUDDY_TOOL_BOUNDARY_VERIFIED).
 */
const workBuddyEnvAllowlist = [
  "PATH",
  "Path",
  "PATHEXT",
  "SystemRoot",
  "windir",
  "SystemDrive",
  "ComSpec",
  "LANG",
  "LC_ALL",
  "TZ",
  "TERM",
] as const;

export function workBuddyEnv(configDir: string, base = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of workBuddyEnvAllowlist) {
    const value = base[key];
    if (value !== undefined) env[key] = value;
  }
  const home = join(configDir, "home");
  env.HOME = home;
  env.USERPROFILE = home;
  env.APPDATA = join(home, "AppData", "Roaming");
  env.LOCALAPPDATA = join(home, "AppData", "Local");
  env.XDG_CONFIG_HOME = join(home, ".config");
  env.XDG_CACHE_HOME = join(home, ".cache");
  env.XDG_DATA_HOME = join(home, ".local", "share");
  env.TMP = join(configDir, "tmp");
  env.TEMP = join(configDir, "tmp");
  env.TMPDIR = join(configDir, "tmp");
  env.CODEBUDDY_CONFIG_DIR = configDir;
  env.WORKBUDDY_CONFIG_DIR = configDir;
  env.DISABLE_AUTOUPDATER = "1";
  return env;
}

/**
 * Mandatory tool-access boundary for prompt execution.
 *
 * ACP `clientCapabilities.fs/terminal = false` only means this client does
 * not proxy filesystem/terminal requests; it does NOT sandbox the CLI's
 * built-in tools at OS level, and cwd + isolated config dir do not prove
 * project-only access or per-item confirmation for built-in tools. Prompt
 * execution therefore fails closed until BOTH exist:
 *  1. an official, documented mandatory restriction (sandbox/allowlist)
 *     that the CLI cannot bypass from global config, and
 *  2. a controlled-fixture verification that tool access outside the
 *     approved boundary is actually denied.
 * Network access remains possible in the Windows canary. Status
 * and model discovery (no prompt, no inference) may still run with
 * warnings; sending a prompt may not.
 */
export const WORKBUDDY_TOOL_BOUNDARY_VERIFIED = false;
export const workBuddyPromptUnavailableMessage =
  "WorkBuddy 已登录，暂不可发送。提示执行已按安全边界停用，尚未验证 CLI 的项目和网络隔离。仅显示实际模型目录，不发起推理。";
