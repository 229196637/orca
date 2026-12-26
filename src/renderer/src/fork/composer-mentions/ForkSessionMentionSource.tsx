import { memo, useLayoutEffect, useMemo, useState, useEffect } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useShallow } from '@/store/shallow'
import { useFileListWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { chatWorkspaceByTabId } from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import {
  readCachedAiVaultSessionList,
  readLastAiVaultSessionList,
  type AiVaultSessionListRequest
} from '@/lib/agent-session/history/ai-vault-session-list-request'
import { DEFAULT_AI_VAULT_SESSION_LIMIT } from '@/lib/agent-session/history/ai-vault-session-limit'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isStructuredTab } from '../../../../shared/agent-session/view/structured-agent-session-tab'
import { isAiVaultAgent } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  indexForkMentionSessions,
  ownedForkHistorySessions,
  type ForkMentionSession
} from '../../../../shared/fork/composer-mentions/session-mention-ranking'
import { registerForkSessionTitles } from './session-mention-registry'
import { useForkOrcaSessionNames } from './use-fork-orca-session-names'

type SessionSnapshot = {
  index: ReturnType<typeof indexForkMentionSessions>
  loading: boolean
}

export type ForkSessionMentionSourceProps = {
  terminalTabId: string
  structuredWorktreeId?: string
  runtimeEnvironmentId?: string | null
  activeSessionId?: string
  onSnapshot: (snapshot: SessionSnapshot | null) => void
}

const EMPTY_HISTORY: readonly ForkMentionSession[] = []
const READ_TTL_MS = 60_000
const savedReads = new Map<
  string,
  { startedAt: number; read: Promise<readonly ForkMentionSession[]> }
>()

function readSavedHistory(
  key: string,
  request: AiVaultSessionListRequest,
  host: ExecutionHostId
): Promise<readonly ForkMentionSession[]> {
  const cached = savedReads.get(key)
  if (cached && Date.now() - cached.startedAt < READ_TTL_MS) {
    return cached.read
  }
  const read = readLastAiVaultSessionList(request)
    .then((saved) => ownedForkHistorySessions(saved?.result.sessions ?? [], host))
    .catch(() => EMPTY_HISTORY)
  savedReads.set(key, { startedAt: Date.now(), read })
  if (savedReads.size > 16) {
    const first = savedReads.keys().next().value
    if (first !== undefined) {
      savedReads.delete(first)
    }
  }
  return read
}

function nativeSession(tab: Tab, host: ExecutionHostId): ForkMentionSession[] {
  if (!isAiVaultAgent(tab.agentSessionAgent)) {
    return []
  }
  return [
    {
      sessionId: tab.entityId,
      structuredSession: { sessionId: tab.entityId, workspaceId: tab.worktreeId },
      agent: tab.agentSessionAgent,
      executionHostId: host,
      title: tab.customLabel || tab.label,
      cwd: null,
      branch: null,
      model: null,
      filePath: '',
      updatedAt: null,
      modifiedAt: new Date(tab.lastFocusedAt ?? tab.createdAt).toISOString(),
      messageCount: 0,
      previewMessages: []
    }
  ]
}

export const ForkSessionMentionSource = memo(function ForkSessionMentionSource({
  terminalTabId,
  structuredWorktreeId,
  runtimeEnvironmentId,
  activeSessionId,
  onSnapshot
}: ForkSessionMentionSourceProps): null {
  const worktreeId = useAppStoreKey(
    'tabsByWorktree',
    (tabs) => structuredWorktreeId ?? chatWorkspaceByTabId(tabs, terminalTabId)
  )
  const workspace = useFileListWorktree(worktreeId)
  const workspacePath = workspaceFileRoot(workspace)
  const environment = runtimeEnvironmentId ?? workspace?.runtimeOwnerEnvironmentId
  const host = environment
    ? toRuntimeExecutionHostId(environment)
    : (workspace?.hostId ?? LOCAL_EXECUTION_HOST_ID)
  const profile = useAppStoreKey('activeOrcaProfileId')
  const nativeTabs = useAppStoreKey(
    'unifiedTabsByWorktree',
    useShallow((byWorkspace) =>
      Object.values(byWorkspace).flatMap((tabs) =>
        tabs.filter(
          (tab) => isStructuredTab(tab) && (tab.executionHostId ?? LOCAL_EXECUTION_HOST_ID) === host
        )
      )
    )
  )
  const request = useMemo<AiVaultSessionListRequest>(
    () => ({
      scopePaths: workspacePath ? [workspacePath] : [],
      scopeOnly: workspacePath !== null,
      executionHostScope: host,
      sessionLimit: DEFAULT_AI_VAULT_SESSION_LIMIT
    }),
    [host, workspacePath]
  )
  const requestKey = JSON.stringify([profile, host, workspacePath])
  const memory = useMemo(() => {
    const cached = readCachedAiVaultSessionList(request)
    return cached && ownedForkHistorySessions(cached.sessions, host)
  }, [host, request])
  const [saved, setSaved] = useState<{ key: string; rows: readonly ForkMentionSession[] }>()
  useEffect(() => {
    if (memory || !profile) {
      return
    }
    let current = true
    void readSavedHistory(requestKey, request, host).then((rows) => {
      if (current) {
        setSaved({ key: requestKey, rows })
      }
    })
    return () => {
      current = false
    }
  }, [host, memory, profile, request, requestKey])

  const history = memory ?? (saved?.key === requestKey ? saved.rows : EMPTY_HISTORY)
  const sessions = useMemo(() => {
    const historyById = new Map(history.map((row) => [row.structuredSession.sessionId, row]))
    const live = nativeTabs.flatMap((tab) => {
      const cached = historyById.get(tab.entityId)
      return cached ? [cached] : nativeSession(tab, host)
    })
    return [...live, ...history]
  }, [history, host, nativeTabs])
  const namedSessions = useForkOrcaSessionNames(nativeTabs, sessions, host)
  const index = useMemo(
    () => indexForkMentionSessions(namedSessions, worktreeId, activeSessionId),
    [activeSessionId, namedSessions, worktreeId]
  )

  const loading = index.length === 0 && Boolean(profile) && !memory && saved?.key !== requestKey
  useLayoutEffect(() => {
    onSnapshot({ index, loading })
    registerForkSessionTitles(index.map(({ entry }) => entry.displayTitle))
  }, [index, loading, onSnapshot])
  useLayoutEffect(() => () => onSnapshot(null), [onSnapshot])
  return null
})
