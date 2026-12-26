<#
.SYNOPSIS
  Builds an isolated, portable Windows unpack of the Orca fork (dist\win-unpacked\Orca.exe).
.DESCRIPTION
  Windows PowerShell 5.1 compatible. Validates Node, pnpm, and Cargo/Rust,
  builds desktop assets + Windows native helpers + Electron runtime, packages
  with auto-update disabled (scripts/fork/electron-builder.portable.config.cjs),
  and prints an isolated launch command so the portable build never collides
  with an official Orca installation.
#>
[CmdletBinding()]
param(
  [switch]$SkipInstall,

  [string]$VersionSuffix = 'fork.1',

  [string]$ProxyUrl = ''
)

$ErrorActionPreference = 'Stop'

$repoRoot = (& git rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $repoRoot) {
  $repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}
Set-Location $repoRoot.Trim()

# Ensure Cargo bin dir is on PATH
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
if (Test-Path $cargoBin) {
  if ($env:PATH -notlike "*$cargoBin*") {
    $env:PATH = "$cargoBin;$env:PATH"
  }
}

# Verify required tools
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  throw 'Node.js 24 (>= 24.16.0) is required and was not found on PATH.'
}
$nodeVer = (& node -v).Trim()

$pnpmCmd = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpmCmd) {
  throw 'pnpm 12.18.0 is required. Install with: npm install -g pnpm@12.18.0'
}
$pnpmVer = (& pnpm -v).Trim()

$cargoCmd = Get-Command cargo -ErrorAction SilentlyContinue
if (-not $cargoCmd) {
  throw "Rust/cargo not found on PATH (checked $cargoBin). Install rustup (toolchain 1.101.0)."
}
$cargoVer = (& cargo --version).Trim()

Write-Host "[build-portable] Node: $nodeVer | pnpm: $pnpmVer | $cargoVer"

# Optional proxy for build/download steps (auto-detect Windows WinINet if -ProxyUrl omitted)
if (-not $ProxyUrl -and -not $env:HTTPS_PROXY -and -not $env:HTTP_PROXY) {
  try {
    $inetKey = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
    if ($inetKey -and $inetKey.ProxyEnable -eq 1 -and $inetKey.ProxyServer) {
      $rawProxy = [string]$inetKey.ProxyServer
      if ($rawProxy -notmatch '=') {
        if ($rawProxy -notmatch '^[a-zA-Z][a-zA-Z0-9+.-]*://') {
          $rawProxy = "http://$rawProxy"
        }
        $ProxyUrl = $rawProxy
      }
    }
  } catch {
    # Ignore registry read errors
  }
}

$effectiveProxy = if ($ProxyUrl) { $ProxyUrl } elseif ($env:HTTPS_PROXY) { $env:HTTPS_PROXY } else { $env:HTTP_PROXY }
if ($effectiveProxy) {
  Write-Host "[build-portable] Using proxy for build downloads: $effectiveProxy"
  $env:HTTP_PROXY = $effectiveProxy
  $env:HTTPS_PROXY = $effectiveProxy
  if (-not $env:NO_PROXY) {
    $env:NO_PROXY = 'localhost,127.0.0.1,::1,127.0.0.0/8,100.64.0.0/10,100.*'
  }
  # Node 24 undici fetch and @electron/get require these to honor HTTP(S)_PROXY.
  $env:NODE_USE_ENV_PROXY = '1'
  $env:ELECTRON_GET_USE_PROXY = 'true'
  $env:GLOBAL_AGENT_HTTP_PROXY = $effectiveProxy
}

# Compute isolated fork version & background launch guard
$pkg = Get-Content -Path (Join-Path $repoRoot 'package.json') -Raw | ConvertFrom-Json
$baseVersion = [string]$pkg.version
$forkVersion = if ($VersionSuffix) { "$baseVersion-$VersionSuffix" } else { $baseVersion }

$env:ORCA_BACKGROUND_LAUNCH = '1'
$env:ORCA_LOCAL_BUILD_VERSION = $forkVersion
Write-Host "[build-portable] Fork build version: $forkVersion"

function Invoke-Step {
  param(
    [string]$Label,
    [scriptblock]$Action
  )
  Write-Host "[build-portable] ==> $Label"
  & $Action
  if ($LASTEXITCODE -ne 0) {
    throw "Step failed ($Label) with exit code $LASTEXITCODE"
  }
}

if (-not $SkipInstall) {
  Invoke-Step 'Install root dependencies' { pnpm install --frozen-lockfile }
  Invoke-Step 'Install mobile dependencies' { pnpm -C mobile install --frozen-lockfile }
}

Invoke-Step 'Build desktop assets (typecheck + wsl-guest + cli + electron-vite + web + mobile-web)' {
  pnpm run build:desktop
}

Invoke-Step 'Build Windows native helpers (orca.exe, orca-administrator-restart.exe, orca-agent-hook.exe)' {
  pnpm run build:native
}

Invoke-Step 'Ensure Electron native runtime addons' {
  pnpm run ensure:electron-runtime
}

Invoke-Step 'Package portable Windows directory (auto-update disabled)' {
  pnpm exec electron-builder --config scripts/fork/electron-builder.portable.config.cjs --win --dir --publish never
}

$exePath = Join-Path $repoRoot 'dist\win-unpacked\Orca.exe'
if (-not (Test-Path $exePath)) {
  throw "Expected portable executable not found at $exePath"
}

$appUpdateYml = Join-Path $repoRoot 'dist\win-unpacked\resources\app-update.yml'
if (Test-Path $appUpdateYml) {
  Remove-Item -Path $appUpdateYml -Force
  Write-Host '[build-portable] Removed resources\app-update.yml so upstream auto-updater stays disabled.'
}

$isolatedUserData = Join-Path $env:LOCALAPPDATA 'OrcaForkUserData'

Write-Host ''
Write-Host '===================================================================='
Write-Host '[build-portable] SUCCESS!'
Write-Host "  Portable EXE : $exePath"
Write-Host "  Version      : $forkVersion"
Write-Host '  Auto-update  : disabled (publish=null, no app-update.yml)'
Write-Host ''
Write-Host '  Safe isolated launch (does NOT touch official %APPDATA%\Orca):'
Write-Host "    `$env:ORCA_USER_DATA_PATH = `"$isolatedUserData`""
Write-Host "    & `"$exePath`" --user-data-dir=`"$isolatedUserData`""
Write-Host '===================================================================='
