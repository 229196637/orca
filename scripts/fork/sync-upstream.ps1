<#
.SYNOPSIS
  Safely syncs the local Orca fork branch with upstream stablyai/orca main.
.DESCRIPTION
  Windows PowerShell 5.1 compatible. Ensures the upstream remote exists,
  handles shallow-clone history when needed, creates a timestamped backup
  branch before modifying history, merges or rebases upstream/main, and
  verifies that all // [orca-fork: hook markers remain intact.
#>
[CmdletBinding()]
param(
  [ValidateSet('merge', 'rebase')]
  [string]$Mode = 'merge',

  [string]$Branch = '',

  [switch]$DryRun,

  [switch]$SkipChecks
)

$ErrorActionPreference = 'Stop'

$UpstreamUrl = 'https://github.com/stablyai/orca.git'
$ExpectedHookFiles = @(
  'electron.vite.config.ts',
  'src/main/updater/checks/update-checks.ts',
  'src/main/updater/lifecycle/updater-setup.ts',
  'src/main/updater/windows-bridge-onehop/startup.ts',
  'src/main/ipc/pty/host-env/assembly.ts',
  'src/main/ipc/pty/spawn/spawn-resume.ts',
  'src/main/runtime/agent-session/environment/structured-agent-launch-env.ts',
  'src/main/network/configured-proxy-child-env.ts',
  'src/main/codex-accounts/login/codex-copy-login.ts',
  'src/main/claude-accounts/sign-in/claude-login-credentials-check.ts',
  'src/main/rate-limits/providers/codex/codex-fetcher.ts',
  'src/main/rate-limits/providers/grok/grok-cli-binary.ts',
  'src/main/network/http-client.ts',
  'src/main/network/websocket-proxy-route.ts',
  'src/renderer/src/components/native-chat/native-chat-composer-room.ts',
  'src/renderer/src/components/native-chat/NativeChatComposerRoomProvider.tsx',
  'src/renderer/src/components/native-chat/composer/NativeChatComposerPane.tsx',
  'src/renderer/src/components/native-chat/composer/pickers/use-native-chat-composer-command-picker.ts',
  'src/renderer/src/components/native-chat/composer/controls/use-native-chat-composer-session-options.ts',
  'src/renderer/src/components/native-chat/composer/pickers/NativeChatComposerMenus.tsx',
  'src/renderer/src/components/native-chat/composer/editor/native-chat-prompt-document.ts',
  'src/renderer/src/store/native-chat/drafts/native-chat-prompt-document-text.ts',
  'src/renderer/src/components/native-chat/composer/submit/native-chat-structured-composer-dispatch.ts',
  'src/renderer/src/components/native-chat/composer/submit/use-native-chat-pty-composer-send.ts'
)

function Invoke-Git {
  param([string[]]$ArgsList)
  & git @ArgsList
  if ($LASTEXITCODE -ne 0) {
    throw "git $($ArgsList -join ' ') failed with exit code $LASTEXITCODE"
  }
}

$repoRoot = (& git rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $repoRoot) {
  throw 'Must run inside a Git repository.'
}
Set-Location $repoRoot.Trim()

$currentBranch = (& git branch --show-current).Trim()
if (-not $Branch) {
  $Branch = $currentBranch
}
if (-not $Branch) {
  throw 'Detached HEAD detected. Pass -Branch <branch-name> explicitly.'
}

Write-Host "[sync-upstream] Repo: $repoRoot"
Write-Host "[sync-upstream] Mode: $Mode | Target branch: $Branch | DryRun: $($DryRun.IsPresent)"

$dirty = & git status --porcelain
if ($dirty) {
  if ($DryRun) {
    Write-Warning '[sync-upstream] Working tree has uncommitted changes (continuing because -DryRun is set).'
  } else {
    throw 'Working tree is not clean. Commit or stash your changes before syncing upstream.'
  }
}

# Ensure upstream remote points to stablyai/orca
$existingUpstream = (& git remote get-url upstream 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $existingUpstream) {
  Write-Host "[sync-upstream] Adding upstream remote -> $UpstreamUrl"
  if (-not $DryRun) {
    Invoke-Git @('remote', 'add', 'upstream', $UpstreamUrl)
  }
} elseif ($existingUpstream.Trim() -ne $UpstreamUrl) {
  Write-Host "[sync-upstream] Updating upstream remote ($($existingUpstream.Trim()) -> $UpstreamUrl)"
  if (-not $DryRun) {
    Invoke-Git @('remote', 'set-url', 'upstream', $UpstreamUrl)
  }
} else {
  Write-Host "[sync-upstream] upstream remote OK: $UpstreamUrl"
}

if ($Branch -ne $currentBranch) {
  Write-Host "[sync-upstream] Switching to branch $Branch"
  if (-not $DryRun) {
    Invoke-Git @('checkout', $Branch)
  }
}

# Fetch upstream/main and handle shallow clones gracefully
Write-Host '[sync-upstream] Fetching upstream/main...'
if (-not $DryRun) {
  & git fetch upstream main
  if ($LASTEXITCODE -ne 0) {
    throw 'Failed to fetch upstream main. Check network/proxy connectivity.'
  }

  $isShallow = (& git rev-parse --is-shallow-repository 2>$null).Trim()
  & git merge-base HEAD upstream/main 1>$null 2>$null
  $hasMergeBase = ($LASTEXITCODE -eq 0)

  if (-not $hasMergeBase -or $isShallow -eq 'true') {
    Write-Host '[sync-upstream] Shallow clone or missing merge-base detected; fetching full history (--unshallow)...'
    & git fetch --unshallow upstream main
    if ($LASTEXITCODE -ne 0) {
      # Fallback if repo is already unshallowed on origin but needs upstream history
      & git fetch upstream main --depth=200
      if ($LASTEXITCODE -ne 0) {
        throw 'Unable to fetch common ancestor from upstream/main.'
      }
    }
    & git merge-base HEAD upstream/main 1>$null 2>$null
    if ($LASTEXITCODE -ne 0) {
      throw 'No common ancestor found between HEAD and upstream/main even after unshallow.'
    }
  }
}

# Create safety backup branch before touching history
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupBranch = "backup/pre-sync-$timestamp"
Write-Host "[sync-upstream] Safety backup branch: $backupBranch"
if (-not $DryRun) {
  Invoke-Git @('branch', $backupBranch)
}

if ($DryRun) {
  Write-Host "[sync-upstream] DryRun complete. Would run: git $Mode upstream/main on $Branch (backup: $backupBranch)."
  exit 0
}

# Perform merge or rebase
Write-Host "[sync-upstream] Running git $Mode upstream/main..."
if ($Mode -eq 'merge') {
  & git merge --no-edit upstream/main
} else {
  & git rebase upstream/main
}

if ($LASTEXITCODE -ne 0) {
  Write-Host ''
  Write-Warning "[sync-upstream] Conflicts occurred during git $Mode upstream/main!"
  Write-Host '  1. Inspect conflicted files:  git status'
  Write-Host '  2. Keep the // [orca-fork:...] hooks when resolving conflicts.'
  if ($Mode -eq 'merge') {
    Write-Host '  3. Finish merge:              git add <files> ; git commit'
    Write-Host "  4. Or abort & restore:        git merge --abort ; git reset --hard $backupBranch"
  } else {
    Write-Host '  3. Continue rebase:           git add <files> ; git rebase --continue'
    Write-Host "  4. Or abort & restore:        git rebase --abort ; git reset --hard $backupBranch"
  }
  exit 1
}

# Verify fork hook markers remain intact
Write-Host '[sync-upstream] Verifying // [orca-fork: hook markers...'
$missingHooks = @()
foreach ($relPath in $ExpectedHookFiles) {
  if (-not (Test-Path $relPath)) {
    $missingHooks += "$relPath (file missing)"
    continue
  }
  $hit = Select-String -Path $relPath -SimpleMatch '// [orca-fork:' -Quiet
  if (-not $hit) {
    $missingHooks += "$relPath (marker missing)"
  }
}

if ($missingHooks.Count -gt 0) {
  Write-Warning '[sync-upstream] Some fork hook markers are missing after sync:'
  foreach ($item in $missingHooks) {
    Write-Warning "  - $item"
  }
  Write-Host "Backup branch is preserved at: $backupBranch"
  exit 1
}
Write-Host "[sync-upstream] All $($ExpectedHookFiles.Count) fork hook files verified intact."

if (-not $SkipChecks) {
  $env:ORCA_BACKGROUND_LAUNCH = '1'
  Write-Host '[sync-upstream] Running fork unit tests, typecheck (node + web), and import-boundary check...'
  & pnpm test src/main/fork/windows-system-proxy/windows-system-proxy.test.ts src/shared/fork/composer-mentions/composer-mentions.test.ts src/main/fork/disable-updater/disable-updater.test.ts --maxWorkers=2
  if ($LASTEXITCODE -ne 0) {
    throw 'Fork unit tests failed after upstream sync.'
  }
  & pnpm tc:node
  if ($LASTEXITCODE -ne 0) {
    throw 'pnpm tc:node failed after upstream sync.'
  }
  & pnpm tc:web
  if ($LASTEXITCODE -ne 0) {
    throw 'pnpm tc:web failed after upstream sync.'
  }
  & node config/scripts/static-analysis/process-boundaries/check-import-boundaries.mjs
  if ($LASTEXITCODE -ne 0) {
    throw 'check-import-boundaries failed after upstream sync.'
  }
}

Write-Host "[sync-upstream] Done! Backup branch kept at $backupBranch (delete with: git branch -D $backupBranch)."
