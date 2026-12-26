import {
  normalizeProxyUrl,
  withDefaultHttpProxyScheme
} from '../../../shared/network/network-proxy'

/** Loopback + Tailscale CGNAT entries always preserved when Orca injects proxy env vars. */
export const MANDATORY_PROXY_BYPASS_RULES = [
  'localhost',
  '127.0.0.1',
  '::1',
  '127.0.0.0/8',
  '100.64.0.0/10',
  '100.*'
] as const

export type ParsedWindowsProxyServer = {
  http?: string
  https?: string
  all?: string
}

function normalizeSchemeProxyEndpoint(rawEndpoint: string, defaultScheme: string): string | null {
  const trimmed = rawEndpoint.trim()
  if (!trimmed) {
    return null
  }
  const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
  const candidate = hasExplicitScheme
    ? trimmed
    : defaultScheme === 'http'
      ? withDefaultHttpProxyScheme(trimmed)
      : `${defaultScheme}://${trimmed}`
  const normalized = normalizeProxyUrl(candidate)
  return normalized.ok && normalized.value ? normalized.value : null
}

/**
 * Parses WinINet `ProxyServer` in either single-host (`127.0.0.1:7897`) or
 * per-scheme (`http=127.0.0.1:7897;https=127.0.0.1:7897;socks=127.0.0.1:7898`) syntax.
 */
export function parseWindowsProxyServer(raw: string): ParsedWindowsProxyServer | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  if (!trimmed.includes('=')) {
    const normalized = normalizeProxyUrl(withDefaultHttpProxyScheme(trimmed))
    if (!normalized.ok || !normalized.value) {
      return null
    }
    return { http: normalized.value, https: normalized.value, all: normalized.value }
  }

  let http: string | undefined
  let https: string | undefined
  let socks: string | undefined
  for (const part of trimmed.split(';')) {
    const entry = part.trim()
    if (!entry) {
      continue
    }
    const eq = entry.indexOf('=')
    if (eq <= 0) {
      continue
    }
    const scheme = entry.slice(0, eq).trim().toLowerCase()
    const endpoint = entry.slice(eq + 1).trim()
    if (!endpoint) {
      continue
    }
    if (scheme === 'http') {
      http ??= normalizeSchemeProxyEndpoint(endpoint, 'http') ?? undefined
    } else if (scheme === 'https') {
      https ??= normalizeSchemeProxyEndpoint(endpoint, 'http') ?? undefined
    } else if (scheme === 'socks' || scheme === 'socks5') {
      socks ??= normalizeSchemeProxyEndpoint(endpoint, 'socks5') ?? undefined
    } else if (scheme === 'socks4') {
      socks ??= normalizeSchemeProxyEndpoint(endpoint, 'socks4') ?? undefined
    }
  }

  const resolvedHttp = http ?? socks
  const resolvedHttps = https ?? http ?? socks
  const resolvedAll = socks ?? https ?? http
  if (!resolvedHttp && !resolvedHttps && !resolvedAll) {
    return null
  }
  return {
    ...(resolvedHttp ? { http: resolvedHttp } : {}),
    ...(resolvedHttps ? { https: resolvedHttps } : {}),
    ...(resolvedAll ? { all: resolvedAll } : {})
  }
}

function expandWinInetBypassToken(token: string): string[] {
  const trimmed = token.trim()
  if (!trimmed || trimmed.toLowerCase() === '<local>') {
    return []
  }
  if (trimmed === '100.*') {
    return ['100.64.0.0/10', '100.*']
  }
  const singleOctetGlob = /^(\d{1,3})\.\*$/.exec(trimmed)
  if (singleOctetGlob) {
    const first = Number(singleOctetGlob[1])
    if (first >= 0 && first <= 255) {
      return [`${first}.0.0.0/8`]
    }
  }
  const twoOctetGlob = /^(\d{1,3})\.(\d{1,3})\.\*$/.exec(trimmed)
  if (twoOctetGlob) {
    const first = Number(twoOctetGlob[1])
    const second = Number(twoOctetGlob[2])
    if (first >= 0 && first <= 255 && second >= 0 && second <= 255) {
      return [`${first}.${second}.0.0/16`]
    }
  }
  const threeOctetGlob = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\*$/.exec(trimmed)
  if (threeOctetGlob) {
    const first = Number(threeOctetGlob[1])
    const second = Number(threeOctetGlob[2])
    const third = Number(threeOctetGlob[3])
    if (first >= 0 && first <= 255 && second >= 0 && second <= 255 && third >= 0 && third <= 255) {
      return [`${first}.${second}.${third}.0/24`]
    }
  }
  return [trimmed]
}

function dedupeBypassRules(entries: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of entries) {
    const trimmed = raw.trim()
    if (!trimmed) {
      continue
    }
    const key = trimmed.toLowerCase()
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

/** Converts WinINet `ProxyOverride` into comma-separated `NO_PROXY` with loopback + Tailscale bypasses. */
export function convertWindowsProxyOverrideToNoProxy(
  rawOverride: string | null | undefined,
  inheritedNoProxy?: string
): string {
  const overrideTokens =
    typeof rawOverride === 'string'
      ? rawOverride.split(/[;,\n]/).flatMap(expandWinInetBypassToken)
      : []
  const inheritedTokens =
    typeof inheritedNoProxy === 'string'
      ? inheritedNoProxy
          .split(/[;,\s]/)
          .map((entry) => entry.trim())
          .filter(Boolean)
      : []
  return dedupeBypassRules([
    ...overrideTokens,
    ...inheritedTokens,
    ...MANDATORY_PROXY_BYPASS_RULES
  ]).join(',')
}
