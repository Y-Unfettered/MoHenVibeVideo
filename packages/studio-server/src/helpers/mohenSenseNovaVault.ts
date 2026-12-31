import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";

export type SenseNovaVault = {
  load(): string | undefined;
  save(key: string): boolean;
  clear(): boolean;
};

type Protector = (data: Buffer, decrypt: boolean) => Buffer;

/** The fixed script never receives the secret in command arguments, environment or logs.
 * DPAPI CurrentUser binds the ciphertext to the current Windows user. No plaintext fallback. */
export function createWindowsSenseNovaVault(
  localAppData = process.env.LOCALAPPDATA,
  protector: Protector = windowsProtect,
): SenseNovaVault | undefined {
  if (!localAppData || !isAbsolute(localAppData)) return undefined;
  const dir = join(localAppData, "MoHenStudio", "credentials");
  const file = join(dir, "sensenova.dpapi");
  const clear = () => {
    try {
      rmSync(file, { force: true });
      return true;
    } catch {
      return false;
    }
  };
  return {
    load() {
      try {
        const encrypted = readFileSync(file);
        if (encrypted.length === 0 || encrypted.length > 8192) return undefined;
        return protector(encrypted, true).toString("utf8");
      } catch {
        return undefined;
      }
    },
    save(key) {
      const temp = join(dir, randomUUID() + ".tmp");
      try {
        const encrypted = protector(Buffer.from(key, "utf8"), false);
        if (!encrypted.length || encrypted.length > 8192) return false;
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(temp, encrypted, { mode: 0o600, flag: "wx" });
        renameSync(temp, file);
        return true;
      } catch {
        return false;
      } finally {
        try {
          rmSync(temp, { force: true });
        } catch {}
      }
    },
    clear,
  };
}

function windowsProtect(data: Buffer, decrypt: boolean): Buffer {
  if (process.platform !== "win32") throw new Error("Windows credential protection unavailable");
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !isAbsolute(systemRoot)) throw new Error("Windows system root unavailable");
  const ps = join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
$result=[System.Security.Cryptography.ProtectedData]::${decrypt ? "Unprotect" : "Protect"}($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($result))`;
  const result = spawnSync(
    ps,
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64"),
    ],
    {
      input: data.toString("base64"),
      windowsHide: true,
      shell: false,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 5000,
      maxBuffer: 16384,
    },
  );
  if (result.status !== 0 || !result.stdout || !/^[A-Za-z0-9+/]+={0,2}$/.test(result.stdout))
    throw new Error("Windows credential protection unavailable");
  return Buffer.from(result.stdout, "base64");
}

export function defaultSenseNovaVault(): SenseNovaVault | undefined {
  return process.platform === "win32" ? createWindowsSenseNovaVault() : undefined;
}
