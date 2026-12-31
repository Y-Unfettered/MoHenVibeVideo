param([switch]$WithDemos)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
function Assert-Exit([string]$Step) { if ($LASTEXITCODE -ne 0) { throw "$Step failed ($LASTEXITCODE)" } }

bun install --frozen-lockfile
Assert-Exit "Install"
New-Item -ItemType Directory -Force "packages/studio/data/projects" | Out-Null

# Demo projects are fixtures and are only copied at explicit request.
if ($WithDemos) {
  foreach ($name in @("mohen-demo", "mohen-v10-visual-reference")) {
    $dest = "packages/studio/data/projects/$name"
    # Existing projects, including demo IDs with user edits, must remain untouched.
    if (Test-Path -LiteralPath $dest) {
      continue
    }
    New-Item -ItemType Directory -Force "$dest/vendor" | Out-Null
    Copy-Item -Recurse "$PSScriptRoot/mohen-demos/$name/*" $dest
    Copy-Item "packages/studio/node_modules/gsap/dist/gsap.min.js" "$dest/vendor/gsap.min.js"
  }
}
bun run build
Assert-Exit "Build"
Write-Host "Ready. Run bun run studio."
