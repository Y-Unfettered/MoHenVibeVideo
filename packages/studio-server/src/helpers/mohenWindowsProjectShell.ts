// Windows native desktop operations. The path is always a literal environment value;
// no user/project text is ever interpolated into the scripts or command line.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const PATH_VARIABLE = "MOHEN_PROJECT_FOLDER";

function windowsPowerShell(): string | null {
  if (process.platform !== "win32") return null;
  const root = process.env.SystemRoot ?? process.env.WINDIR;
  if (!root || !isAbsolute(root)) return null;
  const file = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return existsSync(file) ? file : null;
}

export function supportsWindowsRecycle(): boolean {
  return windowsPowerShell() !== null;
}

async function runWindowsScript(script: string, folder: string): Promise<string> {
  const executable = windowsPowerShell();
  if (!executable) throw new Error("Windows PowerShell unavailable");
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === PATH_VARIABLE) delete env[key];
  }
  env[PATH_VARIABLE] = folder;
  const { stdout } = await execFileAsync(
    executable,
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-STA",
      "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64"),
    ],
    {
      shell: false,
      windowsHide: true, // Hide only the PowerShell console, not an Explorer window.
      env,
      encoding: "utf8",
      maxBuffer: 256 * 1024,
    },
  );
  return stdout.trim();
}

// ITransferSource::RecycleItem explicitly targets the shell Recycle Bin and is
// distinct from RemoveItem, which permanently deletes. Use the native recycle
// method only. No other deletion method or filesystem fallback is available.
// API contract: https://learn.microsoft.com/windows/win32/api/shobjidl_core/nf-shobjidl_core-itransfersource-recycleitem
export const WINDOWS_RECYCLE_SCRIPT = String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ShellItem {
 [PreserveSig] int BindToHandler(IntPtr ctx,ref Guid bhid,ref Guid iid,[MarshalAs(UnmanagedType.Interface)] out TransferSource source);
 [PreserveSig] int GetParent(out ShellItem parent);
}
[ComImport, Guid("00ADB003-BDE9-45C6-8E29-D09F9353E108"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface TransferSource {
 [PreserveSig] int Advise(IntPtr sink,out uint cookie);
 [PreserveSig] int Unadvise(uint cookie);
 [PreserveSig] int SetProperties(IntPtr props);
 [PreserveSig] int OpenItem(ShellItem item,uint flags,ref Guid iid,out IntPtr result);
 [PreserveSig] int MoveItem(ShellItem item,ShellItem dest,[MarshalAs(UnmanagedType.LPWStr)] string name,uint flags,out ShellItem result);
 [PreserveSig] int RecycleItem(ShellItem item,ShellItem dest,uint flags,out ShellItem result);
}
public static class MohenRecycle {
 [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)] static extern int SHCreateItemFromParsingName(string path,IntPtr ctx,ref Guid iid,out ShellItem item);
 [DllImport("shell32.dll",ExactSpelling=true)] static extern int SHGetKnownFolderItem(ref Guid folder,uint flags,IntPtr token,ref Guid iid,out ShellItem item);
 static void Check(int hr) { if(hr < 0) Marshal.ThrowExceptionForHR(hr); }
 public static void Run(string path) {
  if (String.IsNullOrEmpty(path)||!Path.IsPathRooted(path)) throw new IOException("Expected absolute folder");
  var info=new DirectoryInfo(path);
  if (!info.Exists||(info.Attributes&FileAttributes.ReparsePoint)!=0) throw new IOException("Expected real folder");
  Guid iid=typeof(ShellItem).GUID,bhid=new Guid("D5E346A1-F753-4932-B403-4574800E2498"),transferIID=typeof(TransferSource).GUID,recycleFolder=new Guid("B7534046-3ECB-4C18-BE4E-64CD4CB7D6AC");
  ShellItem item,parent,bin,result; TransferSource transfer;
  Check(SHCreateItemFromParsingName(path,IntPtr.Zero,ref iid,out item));
  Check(item.GetParent(out parent)); Check(parent.BindToHandler(IntPtr.Zero,ref bhid,ref transferIID,out transfer));
  Check(SHGetKnownFolderItem(ref recycleFolder,0,IntPtr.Zero,ref iid,out bin));
  Check(transfer.RecycleItem(item,bin,0x80,out result));
  if (result==null||Directory.Exists(path)||File.Exists(path)) throw new IOException("Recycle not confirmed");
 }
}
'@
[MohenRecycle]::Run($env:MOHEN_PROJECT_FOLDER)
Write-Output 'MOHEN_RECYCLED'
`;

export async function recycleWindowsFolder(dir: string): Promise<void> {
  const stdout = await runWindowsScript(WINDOWS_RECYCLE_SCRIPT, dir);
  if (stdout !== "MOHEN_RECYCLED") throw new Error("Native recycling was not confirmed");
}

// Shell.Application.Open uses the interactive desktop shell. Reuse an existing
// target window, including a hidden one left by earlier releases, show it and
// verify its actual visibility. Windows may still reject foreground activation.
export const WINDOWS_REVEAL_SCRIPT = String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class MohenExplorerWindow {
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd,int cmd);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
$target=[IO.Path]::GetFullPath($env:MOHEN_PROJECT_FOLDER).TrimEnd('\')
if (!(Test-Path -LiteralPath $target -PathType Container)) { throw 'Missing folder' }
$shell=New-Object -ComObject Shell.Application
function Find-TargetWindow {
 foreach($w in @($shell.Windows())) {
  try {
   $p=[string]$w.Document.Folder.Self.Path
   if ($p -and [string]::Equals([IO.Path]::GetFullPath($p).TrimEnd('\'),$target,[StringComparison]::OrdinalIgnoreCase)) { return $w }
  } catch {}
 }
 return $null
}
$w=Find-TargetWindow
if ($null -eq $w) { [void]$shell.Open($target); for($i=0;$i -lt 40 -and $null -eq $w;$i++){ Start-Sleep -Milliseconds 200; $w=Find-TargetWindow } }
if ($null -eq $w) { throw 'Explorer window did not open' }
$hwnd=[IntPtr][Int64]$w.HWND
if ([MohenExplorerWindow]::IsIconic($hwnd)) { [void][MohenExplorerWindow]::ShowWindowAsync($hwnd,9) } else { [void][MohenExplorerWindow]::ShowWindowAsync($hwnd,5) }
try { $w.Visible=$true } catch {}
[void][MohenExplorerWindow]::SetForegroundWindow($hwnd)
for($i=0;$i -lt 10 -and ![MohenExplorerWindow]::IsWindowVisible($hwnd);$i++){Start-Sleep -Milliseconds 100}
if (![MohenExplorerWindow]::IsWindowVisible($hwnd)) { throw 'Explorer window remained hidden' }
if ([MohenExplorerWindow]::GetForegroundWindow() -eq $hwnd) { Write-Output 'MOHEN_VISIBLE_FOREGROUND' } else { Write-Output 'MOHEN_VISIBLE_BACKGROUND' }
`;

export async function revealWindowsFolder(dir: string): Promise<{ foreground: boolean }> {
  const stdout = await runWindowsScript(WINDOWS_REVEAL_SCRIPT, dir);
  if (stdout === "MOHEN_VISIBLE_FOREGROUND") return { foreground: true };
  if (stdout === "MOHEN_VISIBLE_BACKGROUND") return { foreground: false };
  throw new Error("Explorer window visibility not confirmed");
}
