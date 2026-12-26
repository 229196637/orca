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
  isLegacy?: boolean
  harnessIndex?: number
  catalogIndex?: number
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
  codebuddy: ['codebuddy', 'tencent'],
  qoder: ['qoder'],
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

function providerTargetsQuery(agent: string, terms: readonly string[]): boolean {
  const aliases = PROVIDER_SYNONYMS[agent] ?? [agent]
  return terms.some((term) => aliases.some((alias) => alias === term || alias.startsWith(term)))
}

const modelSearchIndex = new WeakMap<
  ForkModelMentionCandidate,
  {
    searchText: string
    id: string
    label: string
  }
>()

function indexedModel(candidate: ForkModelMentionCandidate) {
  let indexed = modelSearchIndex.get(candidate)
  if (!indexed) {
    indexed = {
      searchText: nativeChatModelSearchText([
        candidate.modelId,
        candidate.label,
        candidate.agent,
        candidate.agentLabel,
        ...(PROVIDER_SYNONYMS[candidate.agent] ?? []),
        candidate.description ?? ''
      ]),
      id: candidate.modelId.toLowerCase(),
      label: candidate.label.toLowerCase()
    }
    modelSearchIndex.set(candidate, indexed)
  }
  return indexed
}

function compareNativeOrder(a: ForkModelMentionCandidate, b: ForkModelMentionCandidate): number {
  return (
    Number(b.isActiveProvider) - Number(a.isActiveProvider) ||
    (a.harnessIndex ?? 0) - (b.harnessIndex ?? 0) ||
    Number(Boolean(a.isLegacy)) - Number(Boolean(b.isLegacy)) ||
    (a.catalogIndex ?? 0) - (b.catalogIndex ?? 0)
  )
}

/** When bare `@` exceeds `limit` across multiple harnesses, preserve each harness's native order while guaranteeing every enabled harness gets slots. */
function selectBalancedByHarness(
  ordered: readonly ForkModelMentionCandidate[],
  limit: number
): ForkModelMentionCandidate[] {
  if (ordered.length <= limit) {
    return [...ordered]
  }
  const groups: ForkModelMentionCandidate[][] = []
  const byAgent = new Map<string, ForkModelMentionCandidate[]>()
  for (const item of ordered) {
    let bucket = byAgent.get(item.agent)
    if (!bucket) {
      bucket = []
      byAgent.set(item.agent, bucket)
      groups.push(bucket)
    }
    bucket.push(item)
  }
  if (groups.length <= 1) {
    return ordered.slice(0, limit)
  }

  const taken = groups.map(() => 0)
  let remaining = limit
  // Give the active provider priority while reserving at least 1 slot per other enabled harness.
  const reservedForOthers = Math.min(groups.length - 1, Math.floor(limit / 2))
  const activeCap = Math.min(
    Math.max(8, Math.ceil(limit / 2)),
    Math.max(1, limit - reservedForOthers)
  )
  const activeHead = Math.min(groups[0].length, activeCap, remaining)
  taken[0] = activeHead
  remaining -= activeHead

  // Distribute remaining slots round-robin across other harnesses, then back to active if room left.
  let progress = true
  while (remaining > 0 && progress) {
    progress = false
    for (let g = 1; g < groups.length && remaining > 0; g += 1) {
      if (taken[g] < groups[g].length) {
        taken[g] += 1
        remaining -= 1
        progress = true
      }
    }
    if (!progress && taken[0] < groups[0].length && remaining > 0) {
      taken[0] += 1
      remaining -= 1
      progress = true
    }
  }

  return groups.flatMap((group, index) => group.slice(0, taken[index]))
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

  const applyEffort = (candidate: ForkModelMentionCandidate): ForkModelMentionCandidate => {
    const resolvedEffort = resolveCandidateEffort(candidate, requestedEffort)
    return resolvedEffort
      ? {
          ...candidate,
          effort: resolvedEffort,
          key: `${candidate.agent}:${candidate.modelId}:${resolvedEffort}`
        }
      : candidate
  }

  // Bare browse mode (`@` or `@模型:`): preserve exact native harness + catalog order (never alphabetical scramble).
  if (!normalizedQuery) {
    const ordered = candidates.map(applyEffort).sort((a, b) => {
      if (requestedEffort) {
        const effortDiff =
          Number(candidateSupportsRequestedEffort(b, requestedEffort)) -
          Number(candidateSupportsRequestedEffort(a, requestedEffort))
        if (effortDiff !== 0) {
          return effortDiff
        }
      }
      return compareNativeOrder(a, b)
    })
    return Number.isFinite(limit) ? selectBalancedByHarness(ordered, limit) : ordered
  }

  const scored: { item: ForkModelMentionCandidate; score: number }[] = []
  const terms = normalizedQuery.split(/\s+/)
  for (const candidate of candidates) {
    const { searchText, id: idLower, label: labelLower } = indexedModel(candidate)
    if (matcher && !matcher(searchText)) {
      continue
    }

    let score = 0

    if (idLower === normalizedQuery || labelLower === normalizedQuery) {
      score += 1000
    } else if (idLower.startsWith(normalizedQuery) || labelLower.startsWith(normalizedQuery)) {
      score += 600
    } else if (idLower.includes(normalizedQuery) || labelLower.includes(normalizedQuery)) {
      score += 350
    }
    if (providerTargetsQuery(candidate.agent, terms)) {
      score += 200
    }
    if (candidate.isActiveProvider) {
      score += 80
    }
    if (candidate.isCurrent) {
      score += 40
    }
    if (candidate.isDefault) {
      score += 20
    }
    if (!candidate.isLegacy) {
      score += 50
    }
    if (requestedEffort && candidateSupportsRequestedEffort(candidate, requestedEffort)) {
      score += 120
    }

    scored.push({ item: applyEffort(candidate), score })
  }

  scored.sort((a, b) => b.score - a.score || compareNativeOrder(a.item, b.item))
  return Number.isFinite(limit)
    ? scored.slice(0, limit).map((entry) => entry.item)
    : scored.map((entry) => entry.item)
}
