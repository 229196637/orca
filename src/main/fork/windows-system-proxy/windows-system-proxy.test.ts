import { describe, expect, it } from 'vitest'
import {
  applyWindowsSystemProxyFallback,
  buildEffectiveLaunchProxyEnv,
  convertWindowsProxyOverrideToNoProxy,
  MANDATORY_PROXY_BYPASS_RULES,
  parseWindowsProxyServer,
  readWindowsSystemProxyEnv,
  resolveWindowsSystemProxyEnvFallback,
  type WindowsInternetSettingsValues
} from './index'

function mockWinInet(
  values: Partial<WindowsInternetSettingsValues>
): () => WindowsInternetSettingsValues {
  return () => ({
    proxyEnable: values.proxyEnable ?? 0,
    proxyServer: values.proxyServer ?? null,
    proxyOverride: values.proxyOverride ?? null
  })
}

describe('parseWindowsProxyServer', () => {
  it('parses single-host Clash Verge format (127.0.0.1:7897)', () => {
    expect(parseWindowsProxyServer('127.0.0.1:7897')).toEqual({
      http: 'http://127.0.0.1:7897',
      https: 'http://127.0.0.1:7897',
      all: 'http://127.0.0.1:7897'
    })
  })

  it('parses per-scheme WinINet format (http=, https=, socks=)', () => {
    expect(
      parseWindowsProxyServer(
        'http=127.0.0.1:7897;https=127.0.0.1:7898;socks=127.0.0.1:7899;ftp=127.0.0.1:2121'
      )
    ).toEqual({
      http: 'http://127.0.0.1:7897',
      https: 'http://127.0.0.1:7898',
      all: 'socks5://127.0.0.1:7899'
    })
  })

  it('falls back HTTPS_PROXY to http= when https= is omitted', () => {
    expect(parseWindowsProxyServer('http=127.0.0.1:7897;socks=127.0.0.1:7899')).toEqual({
      http: 'http://127.0.0.1:7897',
      https: 'http://127.0.0.1:7897',
      all: 'socks5://127.0.0.1:7899'
    })
  })

  it('handles socks-only WinINet ProxyServer', () => {
    expect(parseWindowsProxyServer('socks=127.0.0.1:1080')).toEqual({
      http: 'socks5://127.0.0.1:1080',
      https: 'socks5://127.0.0.1:1080',
      all: 'socks5://127.0.0.1:1080'
    })
  })

  it('returns null for blank or malformed strings', () => {
    expect(parseWindowsProxyServer('')).toBeNull()
    expect(parseWindowsProxyServer('   ')).toBeNull()
    expect(parseWindowsProxyServer('ftp=127.0.0.1:2121')).toBeNull()
  })
})

describe('convertWindowsProxyOverrideToNoProxy', () => {
  it('converts semicolons, drops <local>, expands IPv4 globs, and unions loopback + Tailscale', () => {
    const noProxy = convertWindowsProxyOverrideToNoProxy(
      'localhost;127.*;10.*;192.168.*;100.*;*.corp.local;<local>',
      'custom.internal'
    )
    const entries = noProxy.split(',')
    expect(entries).not.toContain('<local>')
    expect(entries).toContain('localhost')
    expect(entries).toContain('127.0.0.1')
    expect(entries).toContain('::1')
    expect(entries).toContain('127.0.0.0/8')
    expect(entries).toContain('10.0.0.0/8')
    expect(entries).toContain('192.168.0.0/16')
    expect(entries).toContain('100.64.0.0/10')
    expect(entries).toContain('100.*')
    expect(entries).toContain('*.corp.local')
    expect(entries).toContain('custom.internal')
  })

  it('still includes mandatory loopback + Tailscale bypasses when ProxyOverride is empty', () => {
    const entries = convertWindowsProxyOverrideToNoProxy(null).split(',')
    for (const rule of MANDATORY_PROXY_BYPASS_RULES) {
      expect(entries).toContain(rule)
    }
  })
})

describe('readWindowsSystemProxyEnv', () => {
  it('returns proxy env vars when ProxyEnable=1 on win32 and reflects toggle OFF immediately', () => {
    let enabled = 1
    const reader = () => ({
      proxyEnable: enabled,
      proxyServer: '127.0.0.1:7897',
      proxyOverride: 'localhost;127.*;<local>'
    })

    const onEnv = readWindowsSystemProxyEnv({
      platform: 'win32',
      inheritedEnv: {},
      readInternetSettings: reader
    })
    expect(onEnv.HTTP_PROXY).toBe('http://127.0.0.1:7897')
    expect(onEnv.HTTPS_PROXY).toBe('http://127.0.0.1:7897')
    expect(onEnv.ALL_PROXY).toBe('http://127.0.0.1:7897')
    expect(onEnv.http_proxy).toBe('http://127.0.0.1:7897')
    expect(onEnv.NO_PROXY.split(',')).toEqual(
      expect.arrayContaining([
        'localhost',
        '127.0.0.1',
        '::1',
        '127.0.0.0/8',
        '100.64.0.0/10',
        '100.*'
      ])
    )

    enabled = 0
    expect(
      readWindowsSystemProxyEnv({
        platform: 'win32',
        inheritedEnv: {},
        readInternetSettings: reader
      })
    ).toEqual({})
  })

  it('skips WinINet injection on non-Windows platforms and WSL shells', () => {
    const reader = mockWinInet({ proxyEnable: 1, proxyServer: '127.0.0.1:7897' })
    expect(
      readWindowsSystemProxyEnv({
        platform: 'linux',
        inheritedEnv: {},
        readInternetSettings: reader
      })
    ).toEqual({})
    expect(
      readWindowsSystemProxyEnv({
        platform: 'win32',
        isWsl: true,
        inheritedEnv: {},
        readInternetSettings: reader
      })
    ).toEqual({})
  })
})

describe('buildEffectiveLaunchProxyEnv', () => {
  const clashReader = mockWinInet({
    proxyEnable: 1,
    proxyServer: '127.0.0.1:7897',
    proxyOverride: 'localhost;127.*;10.*;<local>'
  })

  it('uses Windows WinINet when Settings httpProxyUrl and inherited env are blank', () => {
    const env = buildEffectiveLaunchProxyEnv(
      { httpProxyUrl: '', httpProxyBypassRules: '' },
      undefined,
      { platform: 'win32', inheritedEnv: {}, readInternetSettings: clashReader }
    )
    expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:7897')
    expect(env.NO_PROXY.split(',')).toEqual(
      expect.arrayContaining(['localhost', '127.0.0.1', '::1', '100.64.0.0/10', '100.*'])
    )
  })

  it('prefers explicit Orca Settings httpProxyUrl over WinINet and preserves loopback + Tailscale when bypass rules are blank', () => {
    const env = buildEffectiveLaunchProxyEnv(
      { httpProxyUrl: 'http://corp-proxy:8080', httpProxyBypassRules: '' },
      undefined,
      { platform: 'win32', inheritedEnv: {}, readInternetSettings: clashReader }
    )
    expect(env.HTTPS_PROXY).toBe('http://corp-proxy:8080')
    expect(env.NO_PROXY).toBe(MANDATORY_PROXY_BYPASS_RULES.join(','))
    expect(env.no_proxy).toBe(MANDATORY_PROXY_BYPASS_RULES.join(','))
  })

  it('respects explicit Settings httpProxyBypassRules when provided', () => {
    const env = buildEffectiveLaunchProxyEnv(
      { httpProxyUrl: 'http://corp-proxy:8080', httpProxyBypassRules: 'localhost;*.corp' },
      undefined,
      { platform: 'win32', inheritedEnv: {}, readInternetSettings: clashReader }
    )
    expect(env.NO_PROXY).toBe('localhost,*.corp')
  })

  it('lets explicit agentDefaultEnv override proxy and NO_PROXY', () => {
    const env = buildEffectiveLaunchProxyEnv(
      { httpProxyUrl: '', httpProxyBypassRules: '' },
      { HTTPS_PROXY: 'http://agent-only:9999', NO_PROXY: '127.0.0.1' },
      { platform: 'win32', inheritedEnv: {}, readInternetSettings: clashReader }
    )
    expect(env.HTTPS_PROXY).toBe('http://agent-only:9999')
    expect(env.https_proxy).toBe('http://agent-only:9999')
    expect(env.NO_PROXY).toBe('127.0.0.1')
  })

  it('preserves inherited HTTP(S)_PROXY over WinINet when Settings httpProxyUrl is blank', () => {
    const env = buildEffectiveLaunchProxyEnv(
      { httpProxyUrl: '', httpProxyBypassRules: '' },
      undefined,
      {
        platform: 'win32',
        inheritedEnv: { HTTPS_PROXY: 'http://shell-proxy:3128' },
        readInternetSettings: clashReader
      }
    )
    expect(env).toEqual({})
  })

  it('does not inject WinINet proxy for WSL launches', () => {
    const env = buildEffectiveLaunchProxyEnv(
      { httpProxyUrl: '', httpProxyBypassRules: '' },
      undefined,
      { platform: 'win32', isWsl: true, inheritedEnv: {}, readInternetSettings: clashReader }
    )
    expect(env).toEqual({})
  })
})

describe('applyWindowsSystemProxyFallback & resolveWindowsSystemProxyEnvFallback', () => {
  const clashReader = mockWinInet({
    proxyEnable: 1,
    proxyServer: '127.0.0.1:7897',
    proxyOverride: 'localhost;127.*;<local>'
  })

  it('merges WinINet proxy and cleans mixed-case Windows keys', () => {
    const merged = applyWindowsSystemProxyFallback(
      { PATH: 'C:\\Windows', Https_Proxy: '', No_Proxy: 'corp.internal' },
      'win32',
      { readInternetSettings: clashReader }
    )
    expect(merged?.HTTPS_PROXY).toBe('http://127.0.0.1:7897')
    expect(merged?.NO_PROXY?.split(',')).toEqual(
      expect.arrayContaining(['corp.internal', 'localhost', '127.0.0.1', '100.64.0.0/10', '100.*'])
    )
    expect(merged && 'Https_Proxy' in merged).toBe(false)
    expect(merged && 'No_Proxy' in merged).toBe(false)
  })

  it('reports fromSystem=true only when WinINet actually supplied a fallback', () => {
    const on = resolveWindowsSystemProxyEnvFallback(
      { PATH: 'C:\\Windows' },
      { platform: 'win32', readInternetSettings: clashReader }
    )
    expect(on.fromSystem).toBe(true)
    expect(on.env.HTTPS_PROXY).toBe('http://127.0.0.1:7897')

    const off = resolveWindowsSystemProxyEnvFallback(
      { PATH: 'C:\\Windows' },
      { platform: 'win32', readInternetSettings: mockWinInet({ proxyEnable: 0 }) }
    )
    expect(off.fromSystem).toBe(false)
    expect(off.env).toEqual({ PATH: 'C:\\Windows' })
  })
})
