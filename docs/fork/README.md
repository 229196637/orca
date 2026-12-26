# Orca Modular Fork Guide / Orca 模块化 Fork 使用说明

This fork adds automatic **Windows WinINet system proxy** inheritance (e.g. Clash Verge `127.0.0.1:7897`, without TUN mode and without global Windows `HTTP_PROXY` env vars) while keeping upstream `stablyai/orca` merges nearly conflict-free.

本 Fork 在**不开启 TUN 模式、不设置全局 Windows 代理环境变量**的前提下，让 Orca 及其所有子进程（Codex/Claude/ACP/终端/工具 CLI）自动跟随 Windows 系统代理（如 Clash Verge WinINet `127.0.0.1:7897`），同时通过模块化目录结构把与上游 `stablyai/orca` 的合并冲突降到最低。

---

## 1. Modular Layout / 模块结构

All custom fork code lives in isolated directories; upstream files contain only 1–4 line delegates tagged with `// [orca-fork:windows-system-proxy]`:

- `src/main/fork/windows-system-proxy/` — Synchronous Windows WinINet registry reader (`@orca/windows-registry`, zero `electron` imports), `ProxyServer` & `ProxyOverride` parser, mandatory loopback (`localhost,127.0.0.1,::1,127.0.0.0/8`) + Tailscale (`100.64.0.0/10,100.*`) `NO_PROXY` preservation, and unit tests.
- `scripts/fork/sync-upstream.ps1` — PowerShell 5.1 script to sync with `upstream/main` (`merge` or `rebase`), create a safety backup branch, handle shallow clones, and verify all `// [orca-fork:` hooks remain intact.
- `scripts/fork/build-portable.ps1` — PowerShell 5.1 script to build an isolated portable Windows app (`dist\win-unpacked\Orca.exe`) with upstream auto-updates disabled.
- `scripts/fork/electron-builder.portable.config.cjs` — Thin wrapper over `config/electron-builder.config.cjs` that sets `publish: null` without touching upstream packaging config.

### Proxy Precedence / 代理优先级

1. Explicit per-agent env (`Settings → Agents`, `agentDefaultEnv`)
2. Explicit Orca proxy (`Settings → Advanced → Network`, `httpProxyUrl`) — blank `httpProxyBypassRules` automatically preserves loopback + Tailscale `NO_PROXY`
3. Inherited process `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`
4. Windows WinINet (`HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`: `ProxyEnable=1`, `ProxyServer`, `ProxyOverride`) — automatically skipped for WSL shells (`isWsl: true`)

---

## 2. Syncing with Upstream / 同步上游 `stablyai/orca`

```powershell
# Preview sync without changing history / 演练模式
.\scripts\fork\sync-upstream.ps1 -DryRun

# Default merge sync (creates backup/pre-sync-<timestamp> first, then runs checks)
.\scripts\fork\sync-upstream.ps1

# Rebase mode or skip post-sync checks
.\scripts\fork\sync-upstream.ps1 -Mode rebase -SkipChecks
```

If a conflict occurs in any upstream file, keep the `// [orca-fork:windows-system-proxy]` delegate call and re-run `pnpm test src/main/fork/windows-system-proxy/windows-system-proxy.test.ts --maxWorkers=2`.

---

## 3. Building & Running Portable Windows Build / 构建与隔离运行便携版

### Prerequisites / 环境要求

- Node.js `24` (`>= 24.16.0`)
- `pnpm@12.18.0` (`npm install -g pnpm@12.18.0`)
- Visual Studio 2022 Build Tools (Desktop development with C++) + Python 3
- Rust toolchain `1.101.0` (`rustup` / `cargo` in `%USERPROFILE%\.cargo\bin`)

### Build / 构建便携版

```powershell
# Full install + build + unpack -> dist\win-unpacked\Orca.exe
.\scripts\fork\build-portable.ps1

# Reuse existing node_modules on rebuilds
.\scripts\fork\build-portable.ps1 -SkipInstall -VersionSuffix fork.2
```

### Safe Isolated Launch / 隔离数据目录运行（不覆盖官方 Orca）

```powershell
$userData = "$env:LOCALAPPDATA\OrcaForkUserData"
$env:ORCA_USER_DATA_PATH = $userData
& ".\dist\win-unpacked\Orca.exe" --user-data-dir="$userData"
```

The portable build omits `app-update.yml` (`publish: null`), so upstream auto-updates will never overwrite your fork binary.
