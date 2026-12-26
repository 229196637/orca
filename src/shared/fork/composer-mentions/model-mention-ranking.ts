import {
  nativeChatModelSearchMatcher,
  nativeChatModelSearchText
} from '../../native-chat/input/session-options/native-chat-model-search'

export type ForkModelMentionCandidate = {
  key: string
  agent: string
  agentLabel: string
  modelId: string
  label: string
  description?: string
  isActiveProvider: boolean
  isCurrent: boolean
  isDefault?: boolean
  effort?: string
  supportedEfforts?: readonly string[]
}

const PROVIDER_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  codex: ['codex', 'openai', 'gpt'],
  claude: ['claude', 'anthropic', 'opus', 'sonnet', 'haiku'],
  gemini: ['gemini', 'google'],
  antigravity: ['antigravity', 'agy', 'google'],
  opencode: ['opencode'],
  opencode2: ['opencode', 'opencode2'],
  cursor: ['cursor'],
  grok: ['grok', 'xai'],
  kimi: ['kimi', 'moonshot'],
  copilot: ['copilot', 'github'],
  droid: ['droid', 'factory'],
  dsh: ['dsh', 'deepseek'],
  cline: ['cline'],
  devin: ['devin'],
  pi: ['pi'],
  omp: ['omp']
}

const EFFORT_ALIASES: Readonly<Record<string, string>> = {
  default: 'default',
  none: 'none',
  minimal: 'minimal',
  min: 'minimal',
  low: 'low',
  medium: 'medium',
  med: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  xh: 'xhigh',
  max: 'max'
}

export function parseModelQueryEffort(filter: string): {
  modelQuery: string
  requestedEffort?: string
} {
  const trimmed = filter.trim()
  const match = /^(.*?)[:：]([a-zA-Z0-9_-]+)$/.exec(trimmed)
  if (!match) {
    return { modelQuery: trimmed }
  }
  const canonical = EFFORT_ALIASES[match[2].toLowerCase()]
  if (!canonical) {
    return { modelQuery: trimmed }
  }
  return { modelQuery: match[1].trim(), requestedEffort: canonical }
}

function resolveCandidateEffort(
  candidate: ForkModelMentionCandidate,
  requestedEffort: string | undefined
): string | undefined {
  if (!requestedEffort) {
    return undefined
  }
  if (!candidate.supportedEfforts || candidate.supportedEfforts.length === 0) {
    return requestedEffort
  }
  const exact = candidate.supportedEfforts.find(
    (item) => item.toLowerCase() === requestedEffort.toLowerCase()
  )
  return exact ?? requestedEffort
}

function candidateSupportsRequestedEffort(
  candidate: ForkModelMentionCandidate,
  requestedEffort: string | undefined
): boolean {
  if (!requestedEffort) {
    return true
  }
  if (!candidate.supportedEfforts || candidate.supportedEfforts.length === 0) {
    return false
  }
  return candidate.supportedEfforts.some(
    (item) => item.toLowerCase() === requestedEffort.toLowerCase()
  )
}

function providerTargetsQuery(agent: string, queryLower: string): boolean {
  if (!queryLower) {
    return false
  }
  const terms = queryLower.split(/\s+/).filter(Boolean)
  const aliases = PROVIDER_SYNONYMS[agent] ?? [agent]
  return terms.some((term) => aliases.some((alias) => alias === term || alias.startsWith(term)))
}

export function rankForkModelCandidates(
  candidates: readonly ForkModelMentionCandidate[],
  filter: string,
  limit: number
): ForkModelMentionCandidate[] {
  if (candidates.length === 0 || limit <= 0) {
    return []
  }
  const { modelQuery, requestedEffort } = parseModelQueryEffort(filter)
  const matcher = nativeChatModelSearchMatcher(modelQuery)
  const normalizedQuery = modelQuery.toLowerCase()

  const scored: { item: ForkModelMentionCandidate; score: number }[] = []
  for (const candidate of candidates) {
    const aliases = PROVIDER_SYNONYMS[candidate.agent] ?? [candidate.agent]
    const searchText = nativeChatModelSearchText([
      candidate.modelId,
      candidate.label,
      candidate.agent,
      candidate.agentLabel,
      ...aliases,
      candidate.description ?? ''
    ])
    if (matcher && !matcher(searchText)) {
      continue
    }

    const idLower = candidate.modelId.toLowerCase()
    const labelLower = candidate.label.toLowerCase()
    let score = 0

    if (normalizedQuery) {
      if (idLower === normalizedQuery || labelLower === normalizedQuery) {
        score += 1000
      } else if (idLower.startsWith(normalizedQuery) || labelLower.startsWith(normalizedQuery)) {
        score += 600
      } else if (idLower.includes(normalizedQuery) || labelLower.includes(normalizedQuery)) {
        score += 350
      }
      if (providerTargetsQuery(candidate.agent, normalizedQuery)) {
        score += 200
      }
    }

    if (candidate.isActiveProvider) {
      score += 150
    }
    if (candidate.isCurrent) {
      score += 60
    }
    if (candidate.isDefault) {
      score += 30
    }
    if (requestedEffort && candidateSupportsRequestedEffort(candidate, requestedEffort)) {
      score += 120
    }

    const resolvedEffort = resolveCandidateEffort(candidate, requestedEffort)
    const item: ForkModelMentionCandidate = resolvedEffort
      ? {
          ...candidate,
          effort: resolvedEffort,
          key: `${candidate.agent}:${candidate.modelId}:${resolvedEffort}`
        }
      : candidate

    scored.push({ item, score })
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.item.isActiveProvider) - Number(a.item.isActiveProvider) ||
      a.item.label.localeCompare(b.item.label)
  )

  return scored.slice(0, limit).map((entry) => entry.item)
}
