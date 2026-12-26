import { describe, expect, it } from 'vitest'
import {
  decodeForkModelValue,
  decodeForkSessionValue,
  encodeForkModelValue,
  encodeForkSessionValue,
  isForkMentionValue,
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
  trimSessionTranscriptTail,
  type ForkSessionContextPayload
} from './session-context-serializer'
import {
  parseModelQueryEffort,
  rankForkModelCandidates,
  type ForkModelMentionCandidate
} from './model-mention-ranking'
import { cleanForkSessionTitle } from './session-title-formatter'
import { modelPickerSections } from '../../agent-session/options/model-catalog/legacy-agent-models'

describe('mention-query-router', () => {
  it('routes explicit session and model prefixes (ASCII and fullwidth colons)', () => {
    expect(parseForkMentionQuery('会话:proxy audit')).toEqual({
      scope: 'session',
      boost: 'session',
      filter: 'proxy audit',
      raw: '会话:proxy audit',
      explicitPrefix: true
    })
    expect(parseForkMentionQuery('会话：修复登录')).toEqual({
      scope: 'session',
      boost: 'session',
      filter: '修复登录',
      raw: '会话：修复登录',
      explicitPrefix: true
    })
    expect(parseForkMentionQuery('session:auth')).toMatchObject({
      scope: 'session',
      filter: 'auth',
      explicitPrefix: true
    })
    expect(parseForkMentionQuery('s:bug')).toMatchObject({
      scope: 'session',
      filter: 'bug',
      explicitPrefix: true
    })
    expect(parseForkMentionQuery('模型:claude sonnet')).toEqual({
      scope: 'model',
      boost: 'model',
      filter: 'claude sonnet',
      raw: '模型:claude sonnet',
      explicitPrefix: true
    })
    expect(parseForkMentionQuery('模型：gpt-5.4:high')).toMatchObject({
      scope: 'model',
      filter: 'gpt-5.4:high',
      explicitPrefix: true
    })
    expect(parseForkMentionQuery('model:opus')).toMatchObject({
      scope: 'model',
      filter: 'opus',
      explicitPrefix: true
    })
    expect(parseForkMentionQuery('m:gemini')).toMatchObject({
      scope: 'model',
      filter: 'gemini',
      explicitPrefix: true
    })
  })

  it('boosts bare category keywords and suppresses explicit file path prefixes', () => {
    expect(parseForkMentionQuery('')).toMatchObject({
      scope: 'all',
      boost: 'none',
      filter: '',
      explicitPrefix: false
    })
    expect(parseForkMentionQuery('会话')).toMatchObject({
      scope: 'all',
      boost: 'session',
      filter: ''
    })
    expect(parseForkMentionQuery('模型')).toMatchObject({
      scope: 'all',
      boost: 'model',
      filter: ''
    })
    expect(parseForkMentionQuery('./src/index.ts')).toMatchObject({ scope: 'files-only' })
    expect(parseForkMentionQuery('../README.md')).toMatchObject({ scope: 'files-only' })
    expect(parseForkMentionQuery('/etc/hosts')).toMatchObject({ scope: 'files-only' })
    expect(parseForkMentionQuery('\\windows\\system32')).toMatchObject({ scope: 'files-only' })
  })

  it('encodes and decodes internal fork mention values', () => {
    const modelVal = encodeForkModelValue('codex:gpt-5.4')
    const sessionVal = encodeForkSessionValue('codex/thread-1')
    expect(isForkMentionValue(modelVal)).toBe(true)
    expect(isForkMentionValue(sessionVal)).toBe(true)
    expect(isForkMentionValue('src/app.ts')).toBe(false)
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
    const payloadB: ForkSessionContextPayload = {
      key: 'claude/b',
      agent: 'claude',
      agentLabel: 'Claude',
      id: 'b',
      title: 'Session B',
      messages: [{ role: 'assistant', text: 'y'.repeat(15_000) }]
    }
    const payloadC: ForkSessionContextPayload = {
      key: 'gemini/c',
      agent: 'gemini',
      agentLabel: 'Gemini',
      id: 'c',
      title: 'Session C',
      messages: [{ role: 'assistant', text: 'z'.repeat(15_000) }]
    }

    const combined = composePromptWithReferencedSessions(
      `Compare ${tokenA} and ${tokenA}`,
      [payloadA, payloadA, payloadB, payloadC],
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

  it('trims tail cleanly with omission prefix', () => {
    const trimmed = trimSessionTranscriptTail(`line1\nline2\n${'a'.repeat(500)}`, 120)
    expect(trimmed.startsWith('[Earlier messages omitted:')).toBe(true)
    expect(trimmed.length).toBeLessThanOrEqual(120)
  })
})

describe('model-mention-ranking', () => {
  const candidates: ForkModelMentionCandidate[] = [
    {
      key: 'codex:gpt-5.4',
      agent: 'codex',
      agentLabel: 'Codex',
      modelId: 'gpt-5.4',
      label: 'GPT-5.4',
      isActiveProvider: true,
      isCurrent: true,
      supportedEfforts: ['low', 'medium', 'high', 'xhigh']
    },
    {
      key: 'codex:gpt-5.3-codex',
      agent: 'codex',
      agentLabel: 'Codex',
      modelId: 'gpt-5.3-codex',
      label: 'GPT-5.3 Codex',
      isActiveProvider: true,
      isCurrent: false,
      supportedEfforts: ['low', 'medium', 'high']
    },
    {
      key: 'claude:claude-sonnet-4-6',
      agent: 'claude',
      agentLabel: 'Claude',
      modelId: 'claude-sonnet-4-6',
      label: 'Claude Sonnet 4.6',
      isActiveProvider: false,
      isCurrent: false,
      supportedEfforts: ['low', 'medium', 'high', 'max']
    },
    {
      key: 'antigravity:gemini-3-pro',
      agent: 'antigravity',
      agentLabel: 'Antigravity',
      modelId: 'gemini-3-pro',
      label: 'Gemini 3 Pro',
      isActiveProvider: false,
      isCurrent: false
    }
  ]

  it('parses :effort suffixes and ranks active provider first on bare query', () => {
    expect(parseModelQueryEffort('gpt-5.4:high')).toEqual({
      modelQuery: 'gpt-5.4',
      requestedEffort: 'high'
    })
    expect(parseModelQueryEffort('claude-sonnet:max')).toEqual({
      modelQuery: 'claude-sonnet',
      requestedEffort: 'max'
    })

    const bare = rankForkModelCandidates(candidates, '', 4)
    expect(bare[0].modelId).toBe('gpt-5.4')
    expect(bare[1].modelId).toBe('gpt-5.3-codex')
  })

  it('matches cross-provider aliases (claude, agy) and attaches effort', () => {
    const agy = rankForkModelCandidates(candidates, 'agy', 5)
    expect(agy.map((item) => item.agent)).toEqual(['antigravity'])

    const claudeMax = rankForkModelCandidates(candidates, 'sonnet:max', 5)
    expect(claudeMax).toHaveLength(1)
    expect(claudeMax[0].modelId).toBe('claude-sonnet-4-6')
    expect(claudeMax[0].effort).toBe('max')
  })

  it('preserves native catalog order without alphabetical scrambling and includes all enabled harnesses', () => {
    const multiHarness: ForkModelMentionCandidate[] = [
      {
        key: 'antigravity:gemini-neon',
        agent: 'antigravity',
        agentLabel: 'Antigravity',
        modelId: 'gemini-neon',
        label: 'Gemini Neon',
        isActiveProvider: true,
        isCurrent: true,
        harnessIndex: 0,
        catalogIndex: 0
      },
      {
        key: 'antigravity:gemini-carbon',
        agent: 'antigravity',
        agentLabel: 'Antigravity',
        modelId: 'gemini-carbon',
        label: 'Gemini Carbon',
        isActiveProvider: true,
        isCurrent: false,
        harnessIndex: 0,
        catalogIndex: 1
      },
      {
        key: 'antigravity:gemini-helium',
        agent: 'antigravity',
        agentLabel: 'Antigravity',
        modelId: 'gemini-helium',
        label: 'Gemini Helium',
        isActiveProvider: true,
        isCurrent: false,
        harnessIndex: 0,
        catalogIndex: 2
      },
      {
        key: 'antigravity:gemini-hydrogen',
        agent: 'antigravity',
        agentLabel: 'Antigravity',
        modelId: 'gemini-hydrogen',
        label: 'Gemini Hydrogen',
        isActiveProvider: true,
        isCurrent: false,
        harnessIndex: 0,
        catalogIndex: 3
      },
      {
        key: 'antigravity:orchestrator-neon',
        agent: 'antigravity',
        agentLabel: 'Antigravity',
        modelId: 'orchestrator-neon',
        label: 'Orchestrator (Neon)',
        isActiveProvider: true,
        isCurrent: false,
        harnessIndex: 0,
        catalogIndex: 4
      },
      {
        key: 'antigravity:orchestrator-carbon',
        agent: 'antigravity',
        agentLabel: 'Antigravity',
        modelId: 'orchestrator-carbon',
        label: 'Orchestrator (Carbon)',
        isActiveProvider: true,
        isCurrent: false,
        harnessIndex: 0,
        catalogIndex: 5
      },
      {
        key: 'codex:gpt-5.4',
        agent: 'codex',
        agentLabel: 'Codex',
        modelId: 'gpt-5.4',
        label: 'GPT-5.4',
        isActiveProvider: false,
        isCurrent: false,
        harnessIndex: 1,
        catalogIndex: 0
      },
      {
        key: 'codex:gpt-5.3-codex',
        agent: 'codex',
        agentLabel: 'Codex',
        modelId: 'gpt-5.3-codex',
        label: 'GPT-5.3 Codex',
        isActiveProvider: false,
        isCurrent: false,
        harnessIndex: 1,
        catalogIndex: 1
      },
      {
        key: 'copilot:claude-sonnet-4.5',
        agent: 'copilot',
        agentLabel: 'GitHub Copilot',
        modelId: 'claude-sonnet-4.5',
        label: 'Claude Sonnet 4.5',
        isActiveProvider: false,
        isCurrent: false,
        harnessIndex: 2,
        catalogIndex: 0
      }
    ]

    const bare = rankForkModelCandidates(multiHarness, '', 30)
    expect(bare.map((m) => m.label)).toEqual([
      'Gemini Neon',
      'Gemini Carbon',
      'Gemini Helium',
      'Gemini Hydrogen',
      'Orchestrator (Neon)',
      'Orchestrator (Carbon)',
      'GPT-5.4',
      'GPT-5.3 Codex',
      'Claude Sonnet 4.5'
    ])

    // Even when a tight limit is applied, every enabled harness stays represented.
    const balanced = rankForkModelCandidates(multiHarness, '', 8)
    expect(new Set(balanced.map((m) => m.agent))).toEqual(
      new Set(['antigravity', 'codex', 'copilot'])
    )

    // Unlimited cap in explicit @模型: mode keeps 100% of models.
    const unlimited = rankForkModelCandidates(multiHarness, '', Number.POSITIVE_INFINITY)
    expect(unlimited).toHaveLength(multiHarness.length)
  })

  it('filters hidden/covered models on bare browse matching native modelPickerSections', () => {
    const sections = modelPickerSections({
      models: [
        { id: 'gemini-neon', label: 'Gemini Neon' },
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', hidden: true },
        { id: 'gemini-carbon', label: 'Gemini Carbon' }
      ],
      current: 'gemini-neon',
      query: '',
      expanded: false
    })
    expect(sections.rows.map((row) => row.id)).toEqual(['gemini-neon', 'gemini-carbon'])
  })
})

describe('session-title-formatter', () => {
  it('extracts clean task heading from Orca dispatched worker preamble', () => {
    const preamble = [
      'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.',
      'Your task ID is: task_33b9734efca1',
      '---',
      '=== TASK ===',
      '# Task: Fix Incomplete @模型 List + Clean Session Titles',
      'Details here...'
    ].join('\n')

    expect(
      cleanForkSessionTitle({
        title: 'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.',
        firstUserPrompt: preamble,
        branch: '229196637/proxy-audit'
      })
    ).toBe('Fix Incomplete @模型 List + Clean Session Titles')
  })

  it('falls back cleanly when worker preamble is truncated before === TASK ===', () => {
    expect(
      cleanForkSessionTitle({
        title: 'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.',
        previewMessages: [
          {
            role: 'user',
            text: 'You are working inside Orca, a multi-agent IDE.\nYour task ID is: task_abc123'
          }
        ],
        branch: 'proxy-audit',
        sessionId: 'sess-12345678'
      })
    ).toBe('Worker · proxy-audit (task_abc123)')
  })

  it('preserves ordinary user session titles unchanged', () => {
    expect(
      cleanForkSessionTitle({
        title: '上一次用户要求的推送范围仅包含测试',
        branch: 'main'
      })
    ).toBe('上一次用户要求的推送范围仅包含测试')
  })
})
