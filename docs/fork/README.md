# Orca Modular Fork Guide / Orca 模块化 Fork 使用说明

This fork adds:

1. Automatic **Windows WinINet system proxy** inheritance (e.g. Clash Verge `127.0.0.1:7897`, without TUN mode and without global Windows `HTTP_PROXY` env vars).
2. Unified **`@会话` (Session) & `@模型` (Model)** composer mentions with inline selectable session pills, bounded transcript context injection, and instant same-provider / cross-provider model switching.

All custom code lives under isolated `fork/` directories so future merges from `stablyai/orca` stay nearly conflict-free.

本 Fork 新增两项模块化能力：

1. **Windows WinINet 系统代理自动跟随**：无需开启 TUN 模式或全局代理环境变量，自动跟随系统代理（如 Clash Verge `127.0.0.1:7897`），同时保留本地回环与 Tailscale 直连。
2. **`@会话` 与 `@模型` 统一提及**：支持在输入框通过 `@`、`@会话:` / `@session:` / `@s:` 引用历史会话上下文，以及通过 `@模型:` / `@model:` / `@m:` 一键切换当前或跨 Agent 模型（支持 `:high` / `:max` 推理强度后缀）。

---

## 1. Modular Layout / 模块结构

All custom fork code lives in isolated directories; upstream files contain only 1–4 line delegates tagged with `// [orca-fork:<module>]`:

- `src/main/fork/windows-system-proxy/` — Synchronous Windows WinINet registry reader (`@orca/windows-registry`, zero `electron` imports), `ProxyServer` & `ProxyOverride` parser, mandatory loopback (`localhost,127.0.0.1,::1,127.0.0.0/8`) + Tailscale (`100.64.0.0/10,100.*`) `NO_PROXY` preservation, and unit tests.
- `src/shared/fork/composer-mentions/` — Pure query router (`@会话:` / `@模型:` / `@s:` / `@m:` / bare `@`), inline session token serializer (`[Session: ...](orca-session:...)`), bounded transcript context serializer (`10,000` chars/session, `24,000` chars total, ANSI stripped, untrusted data framing), model ranker (with provider aliases & `:effort` suffix), and unit tests.
- `src/renderer/src/fork/composer-mentions/` — Lazy `@会话` session list hook (reusing `aiVault.listSessions` with `poll: true`), lazy `@模型` active + cross-provider switcher (mounted only while `@` is open), TipTap `ForkSessionMention` pill atom, grouped menu renderer, and submit-time context resolver (`agentSession.history` tail + vault preview/handoff fallback).
- `scripts/fork/sync-upstream.ps1` — PowerShell 5.1 script to sync with `upstream/main` (`merge` or `rebase`), create a safety backup branch, handle shallow clones, and verify all `// [orca-fork:` hooks remain intact.
- `scripts/fork/build-portable.ps1` — PowerShell 5.1 script to build an isolated portable Windows app (`dist\win-unpacked\Orca.exe`) with upstream auto-updates disabled.
- `scripts/fork/launch-portable.bat` — Double-click Windows launcher using isolated `ORCA_USER_DATA_PATH=%LOCALAPPDATA%\OrcaForkUserData`.
- `scripts/fork/electron-builder.portable.config.cjs` — Thin wrapper over `config/electron-builder.config.cjs` that sets `publish: null` without touching upstream packaging config.

---

## 2. Composer `@会话` & `@模型` Usage / 输入框提及用法

- **Bare `@` or `@<query>`**: Shows grouped **模型 · Models** and **会话 · Sessions** alongside existing Bots and Files (explicit file paths like `@./` or `@/` suppress Models/Sessions).
- **Session prefix shortcuts**: `@会话:`, `@session:`, `@s:` (supports Chinese IME and multi-word queries, up to 20 matches; prioritizes current workspace sessions and excludes the active session). Picking inserts an inline pill that resolves into bounded, deduplicated `<referenced-sessions>` context on send.
- **Model prefix shortcuts**: `@模型:`, `@model:`, `@m:` (supports provider aliases such as `codex`, `claude`, `gemini`, `agy`, and optional `:effort` suffix like `@模型:gpt-5.4:high` or `@m:sonnet:max`). Picking removes the `@query` token and switches immediately (or stages a cross-provider harness switch).

### Proxy Precedence / 代理优先级

1. Explicit per-agent env (`Settings → Agents`, `agentDefaultEnv`)
2. Explicit Orca proxy (`Settings → Advanced → Network`, `httpProxyUrl`) — blank `httpProxyBypassRules` automatically preserves loopback + Tailscale `NO_PROXY`
3. Inherited process `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`
4. Windows WinINet (`HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`: `ProxyEnable=1`, `ProxyServer`, `ProxyOverride`) — automatically skipped for WSL shells (`isWsl: true`)

---

## 3. Syncing with Upstream / 同步上游 `stablyai/orca`

```powershell
# Preview sync without changing history / 演练模式
.\scripts\fork\sync-upstream.ps1 -DryRun

# Default merge sync (creates backup/pre-sync-<timestamp> first, then runs checks)
.\scripts\fork\sync-upstream.ps1

# Rebase mode or skip post-sync checks
.\scripts\fork\sync-upstream.ps1 -Mode rebase -SkipChecks
```

If a conflict occurs in any upstream file, keep the `// [orca-fork:*]` delegate calls and re-run the fork unit tests.

---

## 4. Building & Running Portable Windows Build / 构建与隔离运行便携版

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

Double-click `scripts\fork\launch-portable.bat`, or run:

```powershell
$userData = "$env:LOCALAPPDATA\OrcaForkUserData"
$env:ORCA_USER_DATA_PATH = $userData
& ".\dist\win-unpacked\Orca.exe" --user-data-dir="$userData"
```

The portable build disables updater startup, release checks, and Windows bridge updates in the app. It also omits `app-update.yml` (`publish: null`).
