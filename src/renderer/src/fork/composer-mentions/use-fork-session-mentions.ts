import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useFileListWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { chatWorkspaceByTabId } from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import {
  cacheAiVaultSessionList,
  readCachedAiVaultSessionList,
  readLastAiVaultSessionList,
  refreshAiVaultSessionList,
  type AiVaultSessionListRequest
} from '@/lib/agent-session/history/ai-vault-session-list-request'
import { DEFAULT_AI_VAULT_SESSION_LIMIT } from '@/lib/agent-session/history/ai-vault-session-limit'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  aiVaultAgentLabel,
  isAiVaultSessionResumableContent,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { ForkMentionScope } from '../../../../shared/fork/composer-mentions/mention-query-router'
import { sessionMentionKey } from '../../../../shared/fork/composer-mentions/session-mention-token'
import { cleanForkSessionTitle } from '../../../../shared/fork/composer-mentions/session-title-formatter'
import { registerForkMentionSessions } from './session-mention-registry'

export type ForkSessionMentionEntry = {
  key: string
  displayTitle: string
  session: AiVaultSession
  agentLabel: string
  workspaceMatch: boolean
  folderLabel: string | null
  updatedAtMs: number
}

const REFRESH_TTL_MS = 60_000
const lastRefreshByKey = new Map<string, number>()

function normalizePathForCompare(value: string | null | undefined): string {
  if (!value) {
    return ''
  }
  return value.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
}

function pathBasename(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }
  const normalized = value.replaceAll('\\', '/').replace(/\/+$/, '')
  const lastSlash = normalized.lastIndexOf('/')
  return lastSlash !== -1 ? normalized.slice(lastSlash + 1) || normalized : normalized
}

function isWorkspaceMatch(session: AiVaultSession, workspaceNorm: string): boolean {
  if (!workspaceNorm) {
    return false
  }
  const candidates = [session.cwd, ...(session.cwdAliases ?? [])]
  for (const candidate of candidates) {
    const norm = normalizePathForCompare(candidate)
    if (!norm) {
      continue
    }
    if (norm === workspaceNorm || norm.startsWith(`${workspaceNorm}/`)) {
      return true
    }
  }
  return false
}

function parseTimestamp(session: AiVaultSession): number {
  const raw = session.updatedAt ?? session.modifiedAt ?? session.createdAt
  const parsed = raw ? Date.parse(raw) : Number.NaN
  return Number.isFinite(parsed) ? parsed : 0
}

function scoreSessionMatch(
  session: AiVaultSession,
  displayTitle: string,
  agentLabel: string,
  folderLabel: string | null,
  workspaceMatch: boolean,
  filterTerms: readonly string[]
): number {
  const titleLower = displayTitle.toLowerCase()
  const branchLower = (session.branch ?? '').toLowerCase()
  const agentLower = `${session.agent} ${agentLabel}`.toLowerCase()
  const folderLower = (folderLabel ?? '').toLowerCase()
  const promptLower = (session.lastUserPrompt ?? '').toLowerCase()
  const full = `${titleLower}\0${branchLower}\0${agentLower}\0${folderLower}\0${promptLower}`

  for (const term of filterTerms) {
    if (!full.includes(term)) {
      return -1
    }
  }

  let score = workspaceMatch ? 500 : 0
  if (filterTerms.length > 0) {
    const joined = filterTerms.join(' ')
    if (titleLower === joined) {
      score += 400
    } else if (titleLower.startsWith(joined)) {
      score += 300
    } else if (filterTerms.every((term) => titleLower.includes(term))) {
      score += 200
    } else if (
      filterTerms.every((term) => branchLower.includes(term) || folderLower.includes(term))
    ) {
      score += 120
    } else {
      score += 60
    }
  }
  return score
}

export function useForkSessionMentions(args: {
  enabled: boolean
  scope: ForkMentionScope
  filter: string
  terminalTabId: string
  structuredWorktreeId?: string
  runtimeEnvironmentId?: string | null
  activeSessionId?: string
}): { items: readonly ForkSessionMentionEntry[]; loading: boolean } {
  const {
    enabled,
    scope,
    filter,
    terminalTabId,
    structuredWorktreeId,
    runtimeEnvironmentId,
    activeSessionId
  } = args

  const worktreeId = useAppStoreKey('tabsByWorktree', (tabsByWorktree) =>
    enabled ? (structuredWorktreeId ?? chatWorkspaceByTabId(tabsByWorktree, terminalTabId)) : null
  )
  const worktreePath = workspaceFileRoot(useFileListWorktree(worktreeId))
  const executionHostScope = runtimeEnvironmentId
    ? toRuntimeExecutionHostId(runtimeEnvironmentId)
    : LOCAL_EXECUTION_HOST_ID

  const request = useMemo<AiVaultSessionListRequest>(
    () => ({
      scopePaths: worktreePath ? [worktreePath] : [],
      executionHostScope,
      sessionLimit: DEFAULT_AI_VAULT_SESSION_LIMIT
    }),
    [executionHostScope, worktreePath]
  )

  const requestKey = `${executionHostScope}|${worktreePath ?? ''}`
  const [loaded, setLoaded] = useState<{
    key: string
    sessions: readonly AiVaultSession[]
    loading: boolean
  }>({ key: '', sessions: [], loading: false })
  const tokenCounterRef = useRef(0)

  const cachedResult = useMemo(
    () => (enabled ? readCachedAiVaultSessionList(request) : null),
    [enabled, request]
  )

  useEffect(() => {
    if (!enabled) {
      return
    }
    let cancelled = false
    const now = Date.now()
    const cached = readCachedAiVaultSessionList(request)
    if (cached) {
      registerForkMentionSessions(cached.sessions)
    }
    const lastAt = lastRefreshByKey.get(requestKey) ?? 0
    const isFresh = cached !== null && now - lastAt < REFRESH_TTL_MS
    if (isFresh) {
      return
    }

    const requestToken = `fork-mention-${++tokenCounterRef.current}-${now}`
    const load = async (): Promise<void> => {
      if (!cached) {
        const saved = await readLastAiVaultSessionList(request).catch(() => null)
        if (!cancelled && saved?.result.sessions.length) {
          registerForkMentionSessions(saved.result.sessions)
          setLoaded({ key: requestKey, sessions: saved.result.sessions, loading: true })
        }
      }
      try {
        const result = await refreshAiVaultSessionList(request, { poll: true, requestToken })
        if (cancelled || result.cancelled) {
          return
        }
        lastRefreshByKey.set(requestKey, Date.now())
        if (!result.wslReaderPreparing) {
          cacheAiVaultSessionList(request, result, { replaceHostEntries: true })
        }
        registerForkMentionSessions(result.sessions)
        setLoaded({ key: requestKey, sessions: result.sessions, loading: false })
      } catch {
        if (!cancelled) {
          setLoaded((prev) =>
            prev.key === requestKey
              ? { ...prev, loading: false }
              : { key: requestKey, sessions: [], loading: false }
          )
        }
      }
    }
    void load()

    return () => {
      cancelled = true
    }
  }, [enabled, request, requestKey])

  const rawSessions = useMemo(() => {
    if (!enabled) {
      return []
    }
    if (loaded.key === requestKey && loaded.sessions.length > 0) {
      return loaded.sessions
    }
    return cachedResult?.sessions ?? []
  }, [cachedResult, enabled, loaded, requestKey])

  const items = useMemo<readonly ForkSessionMentionEntry[]>(() => {
    if (!enabled || rawSessions.length === 0) {
      return []
    }
    const workspaceNorm = normalizePathForCompare(worktreePath)
    const terms = filter.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const limit = scope === 'session' ? 20 : terms.length > 0 ? 8 : 5

    const scored: { entry: ForkSessionMentionEntry; score: number }[] = []
    const seenKeys = new Set<string>()
    for (const session of rawSessions) {
      if (session.subagent !== null) {
        continue
      }
      if (
        activeSessionId &&
        (session.sessionId === activeSessionId ||
          session.structuredSession?.sessionId === activeSessionId)
      ) {
        continue
      }
      if (!isAiVaultSessionResumableContent(session) && !session.lastUserPrompt) {
        continue
      }
      const key = sessionMentionKey(session.agent, session.sessionId)
      if (seenKeys.has(key)) {
        continue
      }
      seenKeys.add(key)

      const agentLabel = aiVaultAgentLabel(session.agent)
      const folderLabel = pathBasename(session.cwd)
      const displayTitle = cleanForkSessionTitle(session)
      const workspaceMatch = isWorkspaceMatch(session, workspaceNorm)
      const score = scoreSessionMatch(
        session,
        displayTitle,
        agentLabel,
        folderLabel,
        workspaceMatch,
        terms
      )
      if (score < 0) {
        continue
      }
      scored.push({
        score,
        entry: {
          key,
          displayTitle,
          session,
          agentLabel,
          workspaceMatch,
          folderLabel,
          updatedAtMs: parseTimestamp(session)
        }
      })
    }

    scored.sort(
      (a, b) =>
        b.score - a.score ||
        b.entry.updatedAtMs - a.entry.updatedAtMs ||
        a.entry.displayTitle.localeCompare(b.entry.displayTitle)
    )
    return scored.slice(0, limit).map((item) => item.entry)
  }, [activeSessionId, enabled, filter, rawSessions, scope, worktreePath])

  const loading =
    enabled && rawSessions.length === 0 && (loaded.key !== requestKey || loaded.loading)
  return { items, loading }
}
