import type { AiVaultSession } from '../../ai-vault/contracts/ai-vault-types'
import {
  aiVaultAgentLabel,
  isAiVaultSessionResumableContent
} from '../../ai-vault/contracts/ai-vault-types'
import { normalizeRuntimePathSeparators } from '../../file-access/cross-platform-path'
import type { ExecutionHostId } from '../../execution-host/execution-host'
import {
  formatForkSessionDisplayName,
  type ForkSessionDisplayName
} from './session-title-formatter'
import { sessionMentionKey } from './session-mention-token'
import type { ForkMentionScope } from './mention-query-router'

export type ForkMentionSession = Pick<
  AiVaultSession,
  | 'agent'
  | 'executionHostId'
  | 'sessionId'
  | 'title'
  | 'cwd'
  | 'branch'
  | 'model'
  | 'filePath'
  | 'updatedAt'
  | 'modifiedAt'
  | 'messageCount'
  | 'previewMessages'
  | 'lastUserPrompt'
  | 'firstUserPrompt'
> & {
  structuredSession: NonNullable<AiVaultSession['structuredSession']>
  orcaName?: ForkSessionDisplayName
}

export type ForkSessionMentionEntry = {
  key: string
  displayTitle: string
  session: ForkMentionSession
  agentLabel: string
  workspaceMatch: boolean
  folderLabel: string | null
  updatedAtMs: number
}

type IndexedSession = {
  entry: ForkSessionMentionEntry
  title: string
  location: string
  search: string
}

export function ownedForkHistorySessions(
  rows: readonly AiVaultSession[],
  host: ExecutionHostId
): ForkMentionSession[] {
  return rows.flatMap((row) => {
    const { structuredSession } = row
    return structuredSession?.sessionId &&
      row.executionHostId === host &&
      row.subagent === null &&
      (isAiVaultSessionResumableContent(row) || row.lastUserPrompt)
      ? [{ ...row, structuredSession }]
      : []
  })
}

export function indexForkMentionSessions(
  sessions: readonly ForkMentionSession[],
  workspaceId: string | null,
  activeSessionId: string | undefined
): IndexedSession[] {
  const seen = new Set<string>()
  const indexed: IndexedSession[] = []
  for (const session of sessions) {
    const id = session.structuredSession.sessionId
    if (id === activeSessionId || session.sessionId === activeSessionId || seen.has(id)) {
      continue
    }
    seen.add(id)
    const agentLabel = aiVaultAgentLabel(session.agent)
    const folderLabel = session.cwd
      ? (normalizeRuntimePathSeparators(session.cwd).split('/').findLast(Boolean) ?? null)
      : null
    const displayTitle = formatForkSessionDisplayName(session.orcaName, id, folderLabel)
    const title = displayTitle.toLowerCase()
    const location = [session.branch, folderLabel].join('\0').toLowerCase()
    indexed.push({
      title,
      location,
      search: [title, location, session.agent, agentLabel].join('\0').toLowerCase(),
      entry: {
        key: sessionMentionKey(session.agent, id),
        displayTitle,
        session,
        agentLabel,
        workspaceMatch: workspaceId === session.structuredSession.workspaceId,
        folderLabel,
        updatedAtMs: Date.parse(session.updatedAt ?? session.modifiedAt) || 0
      }
    })
  }
  return indexed
}

export function rankForkMentionSessions(
  index: readonly IndexedSession[],
  scope: ForkMentionScope,
  filter: string
): ForkSessionMentionEntry[] {
  const terms = filter.toLowerCase().match(/\S+/g) ?? []
  const query = terms.join(' ')
  const limit = scope === 'session' ? 20 : terms.length ? 8 : 5
  const scored: { score: number; entry: ForkSessionMentionEntry }[] = []
  for (const candidate of index) {
    if (!terms.every((term) => candidate.search.includes(term))) {
      continue
    }
    let score = candidate.entry.workspaceMatch ? 500 : 0
    if (query) {
      if (candidate.title === query) {
        score += 400
      } else if (candidate.title.startsWith(query)) {
        score += 300
      } else if (terms.every((term) => candidate.title.includes(term))) {
        score += 200
      } else if (terms.every((term) => candidate.location.includes(term))) {
        score += 120
      } else {
        score += 60
      }
    }
    scored.push({ score, entry: candidate.entry })
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.entry.updatedAtMs - a.entry.updatedAtMs ||
      a.entry.displayTitle.localeCompare(b.entry.displayTitle)
  )
  return scored.slice(0, limit).map(({ entry }) => entry)
}
