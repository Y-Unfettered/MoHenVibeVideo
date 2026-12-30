$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
function Assert-Exit([string]$Step) { if ($LASTEXITCODE -ne 0) { throw "$Step failed ($LASTEXITCODE)" } }
bun install --frozen-lockfile
Assert-Exit "Install"
foreach ($name in @("mohen-demo", "mohen-v10-visual-reference")) {
  $dest = "packages/studio/data/projects/$name"
  if (-not (Test-Path $dest)) {
    New-Item -ItemType Directory -Force "$dest/vendor" | Out-Null
    Copy-Item -Recurse "$PSScriptRoot/mohen-demos/$name/*" $dest
  }
  if (-not (Test-Path "$dest/vendor/gsap.min.js")) {
    New-Item -ItemType Directory -Force "$dest/vendor" | Out-Null
    Copy-Item "packages/studio/node_modules/gsap/dist/gsap.min.js" "$dest/vendor/gsap.min.js"
  }
}
bun run build
Assert-Exit "Build"
Write-Host "Ready. Run bun run studio."
