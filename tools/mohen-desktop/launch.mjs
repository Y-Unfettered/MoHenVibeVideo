// Runs with Bun through the root package command. The optional Electron
// dependency is isolated from the existing web workspace/install.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("./", import.meta.url));
const packageDir = join(dir, "node_modules", "electron");
const expected = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).devDependencies
  .electron;
const platformPath =
  process.platform === "win32"
    ? "electron.exe"
    : process.platform === "darwin"
      ? "Electron.app/Contents/MacOS/Electron"
      : "electron";
const executable = join(packageDir, "dist", platformPath);
const agentEnabled = process.argv.slice(2).includes("--agent");
const fail = (message) => {
  console.error("[MoHen Desktop]", message);
  process.exit(1);
};
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: dir, shell: false, stdio: "inherit", ...options });
  if (result.status !== 0 || result.error)
    fail("安装未完成。请检查网络、磁盘和 Node.js 版本，重试 bun run studio:desktop。");
}
function correctPackage() {
  try {
    return JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")).version === expected;
  } catch {
    return false;
  }
}
function installed() {
  try {
    return (
      existsSync(executable) &&
      readFileSync(join(packageDir, "dist", "version"), "utf8")
        .trim()
        .replace(/^v/, "") === expected
    );
  } catch {
    return false;
  }
}
if (!correctPackage()) {
  console.log(`[MoHen Desktop] 首次使用：按锁文件安装 Electron ${expected}（仅桌面依赖）。`);
  run(process.execPath, ["install", "--frozen-lockfile"]);
}
if (!correctPackage()) fail("Electron 版本与锁文件不一致。");
if (!installed()) {
  console.log(
    `[MoHen Desktop] 首次使用：下载 Electron ${expected} 官方运行时，文件较大，请等待安装完成。`,
  );
  // Electron 45 的官方安装器需要 Node >=22.12；保留正常代理配置，
  // 不接受覆盖目标二进制、架构或关闭官方内置校验的安装环境变量。
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      /^(electron_override_dist_path|electron_install_platform|electron_install_arch|npm_config_platform|npm_config_arch|electron_use_remote_checksums|npm_config_electron_use_remote_checksums|electron_skip_binary_download|(?:npm_config_|npm_package_config_)?electron_(?:mirror|nightly_?mirror|custom_?dir|custom_?filename|custom_?version))$/i.test(
        key,
      )
    )
      delete env[key];
  run("node", [join(packageDir, "install.js")], { env });
}
if (!installed()) fail("未检测到正确版本的 Electron 官方运行时。");
const env = {
  ...process.env,
  MOHEN_DESKTOP_BUN: process.execPath,
  MOHEN_DESKTOP_AGENT: agentEnabled ? "1" : "0",
};
for (const key of Object.keys(env))
  if (/^(electron_run_as_node|node_options|electron_disable_security_warnings)$/i.test(key))
    delete env[key];
const child = spawn(executable, [join(dir, "main.mjs")], {
  cwd: dir,
  env,
  shell: false,
  stdio: "inherit",
  windowsHide: false,
});
child.on("error", () => fail("桌面窗口启动失败，请检查 Electron 安装或系统环境。"));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (child.exitCode === null) child.kill(signal);
  });
}
child.on("exit", (code) => {
  process.exit(code ?? 1);
});
