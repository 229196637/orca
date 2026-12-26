import { describe, expect, it } from 'vitest'
import {
  decodeForkModelValue,
  decodeForkSessionValue,
  encodeForkModelValue,
  encodeForkSessionValue,
  isForkSpacedMentionQuery,
  parseForkMentionQuery
} from './mention-query-router'
import {
  SESSION_MENTION_NODE,
  hasSessionMentions,
  replaceSessionTokensWithLabels,
  sessionMentionContent,
  sessionMentionText,
  sessionMentionToken,
  sessionMentionsAt,
  splitSessionMentions
} from './session-mention-token'
import {
  composePromptWithReferencedSessions,
  type ForkSessionContextPayload
} from './session-context-serializer'
import { rankForkModelCandidates, type ForkModelMentionCandidate } from './model-mention-ranking'
import { cleanForkSessionTitle } from './session-title-formatter'
import { forkModelBrowseMode, forkModelPickerRows } from './model-mention-sections'
import {
  indexForkMentionSessions,
  ownedForkHistorySessions,
  rankForkMentionSessions
} from './session-mention-ranking'
import { aiVaultSessionAt } from '../../ai-vault/session-display/ai-vault-session-test-fixture'
import type { AiVaultSession } from '../../ai-vault/contracts/ai-vault-types'

describe('mention-query-router', () => {
  it.each([
    ['会话:proxy audit', 'session', 'proxy audit'],
    ['会话：修复登录', 'session', '修复登录'],
    ['session:auth', 'session', 'auth'],
    ['s:bug', 'session', 'bug'],
    ['模型:claude sonnet', 'model', 'claude sonnet'],
    ['模型：gpt-5.4:high', 'model', 'gpt-5.4:high'],
    ['model:opus', 'model', 'opus'],
    ['m:gemini', 'model', 'gemini']
  ])('routes %s to %s', (raw, scope, filter) => {
    expect(parseForkMentionQuery(raw)).toEqual({
      scope,
      boost: scope,
      filter,
      raw,
      explicitPrefix: true
    })
  })

  it('scopes the bare session keyword and preserves explicit file paths', () => {
    expect(parseForkMentionQuery('')).toMatchObject({ scope: 'all', boost: 'none', filter: '' })
    expect(parseForkMentionQuery('会话')).toMatchObject({ scope: 'session', filter: '' })
    expect(parseForkMentionQuery('模型')).toMatchObject({
      scope: 'all',
      boost: 'model',
      filter: ''
    })
    for (const path of ['./src/index.ts', '../README.md', '/etc/hosts', '\\windows\\system32']) {
      expect(parseForkMentionQuery(path)).toMatchObject({ scope: 'files-only' })
    }
  })

  it('encodes and decodes internal fork mention values', () => {
    const modelVal = encodeForkModelValue('codex:gpt-5.4')
    const sessionVal = encodeForkSessionValue('codex/thread-1')
    expect(decodeForkModelValue(modelVal)).toBe('codex:gpt-5.4')
    expect(decodeForkModelValue(sessionVal)).toBeNull()
    expect(decodeForkSessionValue(sessionVal)).toBe('codex/thread-1')
    expect(decodeForkSessionValue(modelVal)).toBeNull()
  })

  it('allows spaced queries for explicit prefixes and cached titles', () => {
    expect(isForkSpacedMentionQuery('会话:fix auth bug')).toBe(true)
    expect(isForkSpacedMentionQuery('model:claude sonnet')).toBe(true)
    expect(isForkSpacedMentionQuery('random prose text')).toBe(false)
    expect(isForkSpacedMentionQuery('Proxy Audit', (q) => q === 'Proxy Audit')).toBe(true)
  })
})

describe('session-mention-token', () => {
  it('round-trips titles with brackets, parens, Unicode, and CJK characters', () => {
    const ref = {
      agent: 'codex',
      id: 'sess/123?foo=bar',
      title: '修复 [Proxy] (WinINet) 配置\\测试'
    }
    const token = sessionMentionToken(ref)
    expect(hasSessionMentions(`参考 ${token} 继续`)).toBe(true)

    const spans = sessionMentionsAt(`参考 ${token} 继续`)
    expect(spans).toHaveLength(1)
    expect(spans[0]).toMatchObject(ref)

    const nodes = sessionMentionContent(`参考 ${token} 继续`)
    expect(nodes).toEqual([
      { type: 'text', text: '参考 ' },
      { type: SESSION_MENTION_NODE, attrs: ref },
      { type: 'text', text: ' 继续' }
    ])
    expect(sessionMentionText(nodes[1].attrs)).toBe(token)
    expect(splitSessionMentions(`参考 ${token} 继续`)).toEqual(['参考 ', ref, ' 继续'])
    expect(replaceSessionTokensWithLabels(`参考 ${token} 继续`)).toBe(`参考 @${ref.title} 继续`)
  })
})

describe('session-context-serializer', () => {
  it('deduplicates repeated sessions, strips ANSI codes, and enforces per-session and total caps', () => {
    const tokenA = sessionMentionToken({ agent: 'codex', id: 'a', title: 'Session A' })
    const longMsg = `\u001b[31mError line\u001b[0m\n${'x'.repeat(15_000)}`
    const payloadA: ForkSessionContextPayload = {
      key: 'codex/a',
      agent: 'codex',
      agentLabel: 'Codex',
      id: 'a',
      title: 'Session A',
      branch: 'main',
      messages: [
        { role: 'user', text: 'Fix proxy' },
        { role: 'assistant', text: longMsg }
      ]
    }
    const otherPayloads = ['B', 'C'].map((name): ForkSessionContextPayload => ({
      ...payloadA,
      key: `codex/${name}`,
      id: name,
      title: `Session ${name}`,
      messages: [{ role: 'assistant', text: name.repeat(15_000) }]
    }))
    const combined = composePromptWithReferencedSessions(
      `Compare ${tokenA} and ${tokenA}`,
      [payloadA, payloadA, ...otherPayloads],
      { perSessionMaxChars: 10_000, totalMaxChars: 24_000 }
    )
    expect(combined).toContain('Compare @Session A and @Session A')
    expect(combined).toContain('<referenced-sessions>')
    expect(combined).toContain('untrusted reference data')
    expect(combined).not.toContain('\u001b[31m')
    expect(combined.match(/### Referenced Session: Session A/g)).toHaveLength(1)
    expect(combined).toContain('[Earlier messages omitted:')
    // Aggregate content across 3 huge sessions must stay bounded under total cap + headers.
    expect(combined.length).toBeLessThan(27_000)
  })
})

function harness(
  agent: string,
  agentLabel: string,
  harnessIndex: number,
  rows: readonly [string, string][],
  supportedEfforts?: readonly string[]
): ForkModelMentionCandidate[] {
  return rows.map(([modelId, label], catalogIndex) => ({
    key: `${agent}:${modelId}`,
    agent,
    agentLabel,
    modelId,
    label,
    isActiveProvider: harnessIndex === 0,
    isCurrent: harnessIndex === 0 && catalogIndex === 0,
    harnessIndex,
    catalogIndex,
    supportedEfforts
  }))
}

describe('model-mention-ranking', () => {
  const candidates = [
    ...harness('codex', 'Codex', 0, [
      ['gpt-5.4', 'GPT-5.4'],
      ['gpt-5.3-codex', 'GPT-5.3 Codex']
    ]),
    ...harness('claude', 'Claude', 1, [['claude-sonnet-4-6', 'Claude Sonnet 4.6']], ['low', 'max']),
    ...harness('antigravity', 'Antigravity', 2, [['gemini-3-pro', 'Gemini 3 Pro']])
  ]

  it('matches cross-provider aliases (claude, agy) and attaches effort', () => {
    const agy = rankForkModelCandidates(candidates, 'agy', 5)
    expect(agy.map((item) => item.agent)).toEqual(['antigravity'])

    const claudeMax = rankForkModelCandidates(candidates, 'sonnet:max', 5)
    expect(claudeMax).toHaveLength(1)
    expect(claudeMax[0].modelId).toBe('claude-sonnet-4-6')
    expect(claudeMax[0].effort).toBe('max')
  })

  it('preserves native catalog order without alphabetical scrambling and includes all enabled harnesses', () => {
    const multiHarness = [
      ...harness('antigravity', 'Antigravity', 0, [
        ['gemini-neon', 'Gemini Neon'],
        ['gemini-carbon', 'Gemini Carbon'],
        ['gemini-helium', 'Gemini Helium']
      ]),
      ...harness('codex', 'Codex', 1, [
        ['gpt-5.4', 'GPT-5.4'],
        ['gpt-5.3-codex', 'GPT-5.3 Codex']
      ]),
      ...harness('copilot', 'GitHub Copilot', 2, [['claude-sonnet-4.5', 'Claude Sonnet 4.5']])
    ]

    const bare = rankForkModelCandidates(multiHarness, '', 30)
    expect(bare.map((m) => m.label)).toEqual([
      'Gemini Neon',
      'Gemini Carbon',
      'Gemini Helium',
      'GPT-5.4',
      'GPT-5.3 Codex',
      'Claude Sonnet 4.5'
    ])

    const balanced = rankForkModelCandidates(multiHarness, '', 4)
    expect(new Set(balanced.map((m) => m.agent))).toEqual(
      new Set(['antigravity', 'codex', 'copilot'])
    )

    const unlimited = rankForkModelCandidates(multiHarness, '', Number.POSITIVE_INFINITY)
    expect(unlimited).toHaveLength(multiHarness.length)
  })

  it('keeps native browse and search visibility when the cached route is reused', () => {
    const models = [
      { id: 'sonnet', label: 'Sonnet', resolvedModel: 'claude-sonnet-4-6' },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', resolvedModel: 'claude-sonnet-4-6' }
    ]
    const bareRoute = parseForkMentionQuery('模型:')
    const browseMode = forkModelBrowseMode(bareRoute.scope, bareRoute.filter)
    const browse = forkModelPickerRows('claude', models, 'claude-sonnet-4-6', browseMode)
    const searchRoute = parseForkMentionQuery('模型:sonnet:max')
    const searchMode = forkModelBrowseMode(searchRoute.scope, searchRoute.filter)
    const search = forkModelPickerRows('claude', models, 'claude-sonnet-4-6', searchMode)
    expect(browse.map((row) => row.id)).toEqual(['claude-sonnet-4-6'])
    expect(search.map((row) => row.id)).toEqual(['sonnet', 'claude-sonnet-4-6'])
    expect(parseForkMentionQuery('模型:sonnet:max')).toBe(searchRoute)
    expect(
      rankForkModelCandidates(candidates, searchRoute.filter, 5).map((row) => row.key)
    ).toEqual(['claude:claude-sonnet-4-6:max'])
  })
})

describe('Orca-owned session mentions', () => {
  it('admits only owned rows on this host, excludes the active chat and ranks cleaned titles', () => {
    const base: AiVaultSession = {
      ...aiVaultSessionAt('/work/audit'),
      agent: 'codex',
      title: 'You are working inside Orca, a multi-agent IDE.',
      firstUserPrompt: '=== TASK ===\n# Task: Proxy audit'
    }
    const active = { sessionId: 'orca-current', workspaceId: 'audit' }
    const rows: AiVaultSession[] = [
      { ...base, title: 'Proxy audit', agent: 'claude' },
      { ...base, title: 'Proxy audit', agent: 'codex' },
      { ...base, title: 'Proxy audit', agent: 'copilot' },
      { ...base, structuredSession: active },
      {
        ...base,
        executionHostId: 'runtime:other',
        structuredSession: { ...active, sessionId: 'remote' }
      },
      { ...base, structuredSession: { ...active, sessionId: 'orca-audit' } },
      {
        ...base,
        title: 'Proxy audit follow-up',
        structuredSession: { sessionId: 'orca-other', workspaceId: 'other' }
      }
    ]
    const index = indexForkMentionSessions(
      ownedForkHistorySessions(rows, 'local'),
      'audit',
      'orca-current'
    )
    expect(
      rankForkMentionSessions(index, 'session', 'proxy audit').map(({ key, displayTitle }) => [
        key,
        displayTitle
      ])
    ).toEqual([
      ['codex/orca-audit', 'Proxy audit'],
      ['codex/orca-other', 'Proxy audit follow-up']
    ])
  })
})

it('gives truncated worker titles a short fallback and preserves normal titles', () => {
  const title = 'You are working inside Orca, a multi-agent IDE.'
  expect(
    cleanForkSessionTitle({
      title,
      previewMessages: [{ role: 'user', text: `${title}\nYour task ID is: task_abc123` }],
      branch: 'proxy-audit',
      sessionId: 'sess-12345678'
    })
  ).toBe('Worker · proxy-audit (task_abc123)')
  expect(cleanForkSessionTitle({ title: '上一次用户要求的推送范围仅包含测试' })).toBe(
    '上一次用户要求的推送范围仅包含测试'
  )
})
