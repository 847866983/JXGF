# FrameForge 发布前检查：类型检查、lint、格式、全部自测、构建、可选打包 + 关键配置体检。
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\preflight.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\preflight.ps1 -Package
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\preflight.ps1 -NodePath "C:\...\node.exe"
param(
  [string] $NodePath = 'node',
  [switch] $Package
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$failed = $false

function Say([string]$s) { Write-Host $s }
function Ok([string]$s) { Write-Host "[OK]   $s" -ForegroundColor Green }
function Warn([string]$s) { Write-Host "[WARN] $s" -ForegroundColor Yellow }
function Bad([string]$s) { Write-Host "[FAIL] $s" -ForegroundColor Red; $script:failed = $true }

function Run([string]$label, [string[]]$argsList) {
  Say "--- $label ---"
  & $NodePath @argsList
  if ($LASTEXITCODE -ne 0) { Bad "$label failed (exit $LASTEXITCODE)" }
  else { Ok "$label" }
  Say ''
}

Say "FrameForge preflight"
Say "root = $root"
Say ''

# ---- 关键配置体检 ----
if (-not (Test-Path (Join-Path $root 'build\icon.ico'))) {
  Warn 'build\icon.ico missing: run scripts\gen-icon.ps1 then node scripts\make-ico.mjs'
} else {
  Ok 'build\icon.ico present'
}

$eb = Get-Content (Join-Path $root 'electron-builder.yml') -Raw
if ($eb -match 'signAndEditExecutable:\s*false') {
  Warn 'signAndEditExecutable=false is set (for dev machines without symlink privilege). For a real release, enable Windows Developer Mode and remove this line so the exe gets the icon and version info.'
}
if ($eb -match 'owner:\s*frameforge-studio') {
  Warn 'publish.owner/repo in electron-builder.yml is still the placeholder; set it to your real GitHub repo before publishing updates.'
}

# ---- 验证链 ----
Run 'typecheck (node)' @('node_modules\typescript\bin\tsc', '--noEmit', '-p', 'tsconfig.node.json')
Run 'typecheck (web)' @('node_modules\typescript\bin\tsc', '--noEmit', '-p', 'tsconfig.web.json')
Run 'lint' @('node_modules\eslint\bin\eslint.js', '.', '--quiet')
Run 'format:check' @('node_modules\prettier\bin\prettier.cjs', '--check', 'src/**/*.{ts,tsx}', 'scripts/**/*.{ts,mts,mjs}')
Run 'selftest' @('--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts\selftest.mts')
Run 'selftest (mcp)' @('--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts\mcp-selftest.mts')
Run 'selftest (mcp client)' @('--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts\mcp-client-test.mts')
Run 'build' @('node_modules\electron-vite\bin\electron-vite.js', 'build')
Run 'build:mcp' @('scripts\build-mcp.mjs')

if ($Package) {
  Run 'electron-builder --win' @('node_modules\electron-builder\cli.js', '--win')
  $outDir = Join-Path $root 'dist'
  $ver = [string](Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
  $installer = Join-Path $outDir "frameforge-setup-$ver.exe"
  $yml = Join-Path $outDir 'latest.yml'
  if (-not (Test-Path $installer)) {
    Bad "missing installer: dist\frameforge-setup-$ver.exe"
  } else {
    $fi = Get-Item $installer
    if ($fi.Length -lt 1MB) { Bad "installer too small: $($fi.Name)" }
    else { Ok ("installer: " + $fi.Name + ' (' + [math]::Round($fi.Length / 1MB, 1) + ' MB)') }
  }
  if (Test-Path $yml) {
    $ymlText = Get-Content $yml -Raw
    $verOk = $ymlText -match ('(?m)^version:\s*' + [regex]::Escape($ver))
    $fileOk = $ymlText -match ('(?m)^path:\s*frameforge-setup-' + [regex]::Escape($ver) + '\.exe')
    if ($verOk -and $fileOk) { Ok "dist\latest.yml matches version $ver + installer filename" }
    else { Bad "dist\latest.yml version/path does not match $ver" }
  } else {
    Bad 'dist\latest.yml missing'
  }
}

Say ''
if ($failed) { Say 'PREFLIGHT FAILED' -ForegroundColor Red; exit 1 }
Say 'PREFLIGHT OK' -ForegroundColor Green
