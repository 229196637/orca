import {
  buildLaunchProxyEnv,
  normalizeProxyBypassRules,
  normalizeProxyUrl,
  PROXY_ENV_KEYS,
  type NetworkProxySettings
} from '../../../shared/network/network-proxy'
import {
  loadWindowsNativeRegistry,
  WINDOWS_REG_DWORD,
  WINDOWS_REG_EXPAND_SZ,
  WINDOWS_REG_SZ
} from '../../windows/windows-native-registry'
import {
  convertWindowsProxyOverrideToNoProxy,
  MANDATORY_PROXY_BYPASS_RULES,
  parseWindowsProxyServer,
  type ParsedWindowsProxyServer
} from './parse'

export {
  convertWindowsProxyOverrideToNoProxy,
  MANDATORY_PROXY_BYPASS_RULES,
  parseWindowsProxyServer,
  type ParsedWindowsProxyServer
}

export const WINDOWS_INTERNET_SETTINGS_KEY =
  'Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'

export type WindowsInternetSettingsValues = {
  proxyEnable: number | null
  proxyServer: string | null
  proxyOverride: string | null
}

export type WindowsSystemProxyOptions = {
  platform?: NodeJS.Platform
  inheritedEnv?: NodeJS.ProcessEnv
  readInternetSettings?: () => WindowsInternetSettingsValues | null
  isWsl?: boolean
}

const PROXY_URL_KEY_SET = new Set(PROXY_ENV_KEYS.map((key) => key.toLowerCase()))
const SCHEME_ENV_PAIRS = [
  ['HTTP_PROXY', 'http_proxy'],
  ['HTTPS_PROXY', 'https_proxy'],
  ['ALL_PROXY', 'all_proxy']
] as const

function readRegistryString(entry: { type?: unknown; value?: unknown } | undefined): string | null {
  if (
    (entry?.type === WINDOWS_REG_SZ || entry?.type === WINDOWS_REG_EXPAND_SZ) &&
    typeof entry.value === 'string'
  ) {
    return entry.value
  }
  return null
}

function readRegistryDword(entry: { type?: unknown; value?: unknown } | undefined): number | null {
  if (entry?.type === WINDOWS_REG_DWORD && typeof entry.value === 'number') {
    return entry.value
  }
  return null
}

/** Reads HKCU WinINet proxy keys synchronously via Orca's native registry addon. */
export function readWindowsInternetSettingsFromRegistry(): WindowsInternetSettingsValues | null {
  try {
    const registry = loadWindowsNativeRegistry()
    const values = registry.getRegistryKey(registry.HK.CU, WINDOWS_INTERNET_SETTINGS_KEY)
    if (!values) {
      return null
    }
    return {
      proxyEnable: readRegistryDword(values.ProxyEnable),
      proxyServer: readRegistryString(values.ProxyServer),
      proxyOverride: readRegistryString(values.ProxyOverride)
    }
  } catch {
    return null
  }
}

export function readInheritedNoProxyValue(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): string {
  const entries: string[] = []
  for (const [key, value] of Object.entries(env)) {
    const match =
      platform === 'win32'
        ? key.toLowerCase() === 'no_proxy'
        : key === 'NO_PROXY' || key === 'no_proxy'
    if (match && value?.trim()) {
      entries.push(value.trim())
    }
  }
  return entries.join(',')
}

export function hasInheritedProxyEnvUrl(
  env: NodeJS.ProcessEnv | Readonly<Record<string, string>>,
  platform: NodeJS.Platform = process.platform
): boolean {
  return Object.entries(env).some(([key, value]) => {
    if (!value?.trim()) {
      return false
    }
    if (platform === 'win32') {
      return PROXY_URL_KEY_SET.has(key.toLowerCase())
    }
    return (PROXY_ENV_KEYS as readonly string[]).includes(key)
  })
}

function explicitSetsNoProxy(
  explicit: Readonly<Record<string, string>> | undefined,
  platform: NodeJS.Platform
): boolean {
  if (!explicit) {
    return false
  }
  return Object.keys(explicit).some((key) =>
    platform === 'win32'
      ? key.toLowerCase() === 'no_proxy'
      : key === 'NO_PROXY' || key === 'no_proxy'
  )
}

/** Returns child proxy env vars from Windows WinINet (`ProxyEnable=1`), or `{}` when off / non-Windows / WSL. */
export function readWindowsSystemProxyEnv(
  options: WindowsSystemProxyOptions = {}
): Record<string, string> {
  const platform = options.platform ?? process.platform
  if (platform !== 'win32' || options.isWsl === true) {
    return {}
  }
  const values = (options.readInternetSettings ?? readWindowsInternetSettingsFromRegistry)()
  if (!values || values.proxyEnable !== 1 || !values.proxyServer?.trim()) {
    return {}
  }
  const parsed = parseWindowsProxyServer(values.proxyServer)
  if (!parsed) {
    return {}
  }
  const env: Record<string, string> = {}
  if (parsed.http) {
    env.HTTP_PROXY = parsed.http
    env.http_proxy = parsed.http
  }
  if (parsed.https) {
    env.HTTPS_PROXY = parsed.https
    env.https_proxy = parsed.https
  }
  if (parsed.all) {
    env.ALL_PROXY = parsed.all
    env.all_proxy = parsed.all
  }
  const inheritedNoProxy = readInheritedNoProxyValue(options.inheritedEnv ?? process.env, platform)
  const noProxy = convertWindowsProxyOverrideToNoProxy(values.proxyOverride, inheritedNoProxy)
  env.NO_PROXY = noProxy
  env.no_proxy = noProxy
  return env
}

/**
 * Unified child-process proxy env builder:
 * explicit `agentDefaultEnv` > Orca Settings `httpProxyUrl` > inherited `HTTP(S)_PROXY` > Windows WinINet.
 * Guarantees loopback + Tailscale `NO_PROXY` when bypass rules are left blank.
 */
export function buildEffectiveLaunchProxyEnv(
  settings: NetworkProxySettings | null | undefined,
  explicit: Readonly<Record<string, string>> | undefined,
  options: WindowsSystemProxyOptions = {}
): Record<string, string> {
  const platform = options.platform ?? process.platform
  const configured = normalizeProxyUrl(settings?.httpProxyUrl)
  if (configured.ok && configured.value) {
    const proxy = buildLaunchProxyEnv(settings, explicit, platform)
    if (
      !normalizeProxyBypassRules(settings?.httpProxyBypassRules) &&
      !explicitSetsNoProxy(explicit, platform)
    ) {
      const noProxy = MANDATORY_PROXY_BYPASS_RULES.join(',')
      proxy.NO_PROXY = noProxy
      proxy.no_proxy = noProxy
    }
    return proxy
  }

  const explicitOverlay = buildLaunchProxyEnv(undefined, explicit, platform)
  if (
    options.isWsl === true ||
    hasInheritedProxyEnvUrl(options.inheritedEnv ?? process.env, platform) ||
    hasInheritedProxyEnvUrl(explicitOverlay, platform)
  ) {
    return explicitOverlay
  }

  const winProxy = readWindowsSystemProxyEnv({ ...options, platform })
  if (Object.keys(winProxy).length === 0) {
    return explicitOverlay
  }
  return { ...winProxy, ...explicitOverlay }
}

/** Applies effective launch proxy env in place for PTY host environments. */
export function applyEffectivePtyProxyEnv(
  baseEnv: Record<string, string>,
  opts: {
    networkProxySettings?: NetworkProxySettings | null
    explicitEnv?: Readonly<Record<string, string>>
    isWsl?: boolean
  }
): void {
  Object.assign(
    baseEnv,
    buildEffectiveLaunchProxyEnv(opts.networkProxySettings, opts.explicitEnv, {
      isWsl: opts.isWsl
    })
  )
}

function mergeProxyIntoProcessEnv(
  baseEnv: NodeJS.ProcessEnv,
  winProxy: Record<string, string>,
  platform: NodeJS.Platform
): NodeJS.ProcessEnv {
  const nextEnv: NodeJS.ProcessEnv = { ...baseEnv }
  for (const [upper, lower] of SCHEME_ENV_PAIRS) {
    if (!winProxy[upper]) {
      continue
    }
    for (const key of Object.keys(nextEnv)) {
      if (platform === 'win32' ? key.toLowerCase() === lower : key === upper || key === lower) {
        delete nextEnv[key]
      }
    }
    nextEnv[upper] = winProxy[upper]
    nextEnv[lower] = winProxy[lower]
  }
  for (const key of Object.keys(nextEnv)) {
    if (
      platform === 'win32'
        ? key.toLowerCase() === 'no_proxy'
        : key === 'NO_PROXY' || key === 'no_proxy'
    ) {
      delete nextEnv[key]
    }
  }
  nextEnv.NO_PROXY = winProxy.NO_PROXY
  nextEnv.no_proxy = winProxy.no_proxy
  return nextEnv
}

/** Fallback for Go/CLI subprocess wrappers (`withConfiguredProxyEnv`) when Settings + inherited env are blank. */
export function applyWindowsSystemProxyFallback(
  env: NodeJS.ProcessEnv | undefined,
  platform: NodeJS.Platform = process.platform,
  options: Omit<WindowsSystemProxyOptions, 'platform' | 'inheritedEnv'> = {}
): NodeJS.ProcessEnv | undefined {
  if (platform !== 'win32' || options.isWsl === true) {
    return env
  }
  const baseEnv = env ?? process.env
  if (hasInheritedProxyEnvUrl(baseEnv, platform)) {
    return env
  }
  const winProxy = readWindowsSystemProxyEnv({
    ...options,
    platform,
    inheritedEnv: baseEnv
  })
  if (Object.keys(winProxy).length === 0) {
    return env
  }
  return mergeProxyIntoProcessEnv(baseEnv, winProxy, platform)
}

/** Fallback for headless `nodeHttpClient` and `lookupWebSocketRoute` when no Chromium proxy session exists. */
export function resolveWindowsSystemProxyEnvFallback(
  baseEnv: NodeJS.ProcessEnv = process.env,
  options: Omit<WindowsSystemProxyOptions, 'inheritedEnv'> = {}
): { env: NodeJS.ProcessEnv; fromSystem: boolean } {
  const platform = options.platform ?? process.platform
  const merged = applyWindowsSystemProxyFallback(baseEnv, platform, options)
  if (!merged || merged === baseEnv) {
    return { env: baseEnv, fromSystem: false }
  }
  return { env: merged, fromSystem: true }
}
