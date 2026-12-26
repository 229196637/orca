import { useMemo } from 'react'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { useShallow } from '@/store/shallow'
import { useAppViewExternalStore } from '@/store/retained-views/app-state-view'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { isAgentSessionConversationName } from '../../../../shared/agent-session/conversation-naming/agent-session-conversation-name'
import { branchRefLabel } from '../../../../shared/git/refs/branch-ref-label'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ForkMentionSession } from '../../../../shared/fork/composer-mentions/session-mention-ranking'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'

const WORKSPACE_KEYS = [
  'worktreesByRepo',
  'folderWorkspaces',
  'repos',
  'projectGroups',
  'detectedWorktreesByRepo',
  'floatingWorkspacePath'
] as const

const noSubscription = () => () => {}
const zeroRevision = () => 0

function nativeChatNumbers(tabs: readonly Tab[]): ReadonlyMap<string, number> {
  const byWorkspace = new Map<string, Map<string, Tab>>()
  for (const tab of tabs) {
    const group = byWorkspace.get(tab.worktreeId) ?? new Map<string, Tab>()
    group.set(tab.entityId, tab)
    byWorkspace.set(tab.worktreeId, group)
  }
  const numbers = new Map<string, number>()
  for (const group of byWorkspace.values()) {
    if (group.size > 1) {
      const ordered = [...group.values()].sort(
        (a, b) => a.createdAt - b.createdAt || a.entityId.localeCompare(b.entityId)
      )
      ordered.forEach((tab, index) => numbers.set(tab.entityId, index + 1))
    }
  }
  return numbers
}

export function useForkOrcaSessionNames(
  tabs: readonly Tab[],
  sessions: readonly ForkMentionSession[],
  host: ExecutionHostId
): readonly ForkMentionSession[] {
  const workspaceIds = useMemo(
    () => [...new Set(sessions.map((row) => row.structuredSession.workspaceId))],
    [sessions]
  )
  const workspaces = useAppStoreFields(
    WORKSPACE_KEYS,
    useShallow((state) => workspaceIds.map((id) => findKnownWorktreeById(state, id, host)))
  )
  const feed = useMemo(() => {
    const target = structuredAgentSessionTargetForHost(host)
    return target && getStructuredAgentSessionStatusFeed(target)
  }, [host])
  const namingRevision = useAppViewExternalStore(
    feed?.subscribe ?? noSubscription,
    feed?.getNamingRevision ?? zeroRevision
  )
  return useMemo(() => {
    const workspaceById = new Map(workspaceIds.map((id, index) => [id, workspaces[index]]))
    const tabById = new Map(tabs.map((tab) => [tab.entityId, tab]))
    const numbers = nativeChatNumbers(tabs)
    const names = feed?.getNamingSnapshot()
    return sessions.map((session) => {
      const { sessionId, workspaceId } = session.structuredSession
      const workspace = workspaceById.get(workspaceId)
      const name = names?.get(sessionId)
      const branch = workspace?.branch || session.branch
      const customTab =
        name?.conversationNameSource === 'user' &&
        isAgentSessionConversationName(name.conversationName)
          ? name.conversationName
          : tabById.get(sessionId)?.customLabel
      return {
        ...session,
        cwd: workspaceFileRoot(workspace) ?? session.cwd,
        branch: branch ? branchRefLabel(branch) : null,
        orcaName: {
          workspace: workspace?.displayName,
          tab: customTab,
          number: numbers.get(sessionId)
        }
      }
    })
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- The host mutates the naming map in place and publishes its revision.
  }, [feed, namingRevision, sessions, tabs, workspaceIds, workspaces])
}
