import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import type { AgentSessionHistoryResult } from '../../../../shared/agent-session/agent-session-wire'
import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import { readAiVaultSessionHandoffResult } from '../../../../shared/ai-vault/contracts/ai-vault-session-handoff'
import {
  aiVaultAgentLabel,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  composePromptWithReferencedSessions,
  type ForkSessionContextPayload,
  type ForkSessionMessage
} from '../../../../shared/fork/composer-mentions/session-context-serializer'
import {
  hasSessionMentions,
  sessionMentionKey,
  sessionMentionsAt,
  type ForkSessionMentionRef
} from '../../../../shared/fork/composer-mentions/session-mention-token'
import { cleanForkSessionTitle } from '../../../../shared/fork/composer-mentions/session-title-formatter'
import { lookupForkMentionSession } from './session-mention-registry'

const HISTORY_TAIL_LIMIT = 20
const HANDOFF_TIMEOUT_MS = 5_000

type HistoryPageItem = Extract<AgentSessionHistoryResult, { ok: true }>['page']['items'][number]

function extractJournalMessages(items: readonly HistoryPageItem[]): ForkSessionMessage[] {
  const messages: ForkSessionMessage[] = []
  for (const item of items) {
    if (item.agentId) {
      continue
    }
    const { body } = item
    if (body.kind !== 'message') {
      continue
    }
    if (body.role !== 'user' && body.role !== 'assistant') {
      continue
    }
    const textParts: string[] = []
    for (const block of body.blocks) {
      if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        textParts.push(block.text)
      }
    }
    const combined = textParts.join('\n').trim()
    if (combined) {
      messages.push({ role: body.role, text: combined })
    }
  }
  return messages
}

function fallbackPreviewMessages(session: AiVaultSession): ForkSessionMessage[] {
  const fromPreview = session.previewMessages
    .filter(
      (msg) => (msg.role === 'user' || msg.role === 'assistant') && msg.text.trim().length > 0
    )
    .map((msg) => ({ role: msg.role, text: msg.text }))
  if (fromPreview.length > 0) {
    return fromPreview
  }
  const prompt = session.lastUserPrompt ?? session.firstUserPrompt
  return prompt && prompt.trim() ? [{ role: 'user', text: prompt }] : []
}

async function resolveHandoffPath(session: AiVaultSession): Promise<string | null> {
  if (
    !session.filePath ||
    typeof window === 'undefined' ||
    !window.api?.aiVault?.prepareSessionHandoff
  ) {
    return session.filePath || null
  }
  try {
    const result = await Promise.race([
      window.api.aiVault.prepareSessionHandoff({
        agent: session.agent,
        filePath: session.filePath,
        sessionId: session.sessionId,
        executionHostId: session.executionHostId
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), HANDOFF_TIMEOUT_MS))
    ])
    const parsed = result ? readAiVaultSessionHandoffResult(result) : {}
    return parsed.transcriptPath ?? session.filePath ?? null
  } catch {
    return session.filePath || null
  }
}

async function buildAsyncPayload(
  ref: ForkSessionMentionRef,
  runtimeEnvironmentId: string | null
): Promise<ForkSessionContextPayload> {
  const key = sessionMentionKey(ref.agent, ref.id)
  const cached = lookupForkMentionSession(ref.agent, ref.id)
  const agentLabel = cached ? aiVaultAgentLabel(cached.agent) : formatAgentTypeLabel(ref.agent)
  let messages: ForkSessionMessage[] = []
  let transcriptPath: string | null = cached?.filePath || null

  const structuredId = cached?.structuredSession?.sessionId
  if (structuredId) {
    const target: RuntimeClientTarget = runtimeEnvironmentId
      ? { kind: 'environment', environmentId: runtimeEnvironmentId }
      : { kind: 'local' }
    try {
      const history = await callStructuredAgentSession<AgentSessionHistoryResult>(
        target,
        'agentSession.history',
        { sessionId: structuredId, direction: 'tail', limit: HISTORY_TAIL_LIMIT }
      )
      if (history.ok) {
        messages = extractJournalMessages(history.page.items)
      }
    } catch {
      // Fall back to cached preview messages if structured history is unreachable.
    }
  }

  if (messages.length === 0 && cached) {
    messages = fallbackPreviewMessages(cached)
  }
  if (messages.length === 0 && cached) {
    transcriptPath = await resolveHandoffPath(cached)
  }

  return {
    key,
    agent: ref.agent,
    agentLabel,
    id: ref.id,
    title: cached ? cleanForkSessionTitle(cached) : ref.title,
    cwd: cached?.cwd ?? null,
    branch: cached?.branch ?? null,
    model: cached?.model ?? null,
    updatedAt: cached?.updatedAt ?? cached?.modifiedAt ?? null,
    messageCount: cached?.messageCount,
    messages,
    transcriptPath
  }
}

function dedupeRefs(refs: readonly ForkSessionMentionRef[]): ForkSessionMentionRef[] {
  const unique: ForkSessionMentionRef[] = []
  const seen = new Set<string>()
  for (const ref of refs) {
    const key = sessionMentionKey(ref.agent, ref.id)
    if (!seen.has(key)) {
      seen.add(key)
      unique.push(ref)
    }
  }
  return unique
}

export async function resolveStructuredSessionMentions(
  text: string,
  runtimeEnvironmentId: string | null
): Promise<string> {
  if (!hasSessionMentions(text)) {
    return text
  }
  const refs = dedupeRefs(sessionMentionsAt(text))
  const payloads = await Promise.all(
    refs.map((ref) => buildAsyncPayload(ref, runtimeEnvironmentId))
  )
  return composePromptWithReferencedSessions(text, payloads)
}

export function resolvePtySessionMentions(text: string): string {
  if (!hasSessionMentions(text)) {
    return text
  }
  const refs = dedupeRefs(sessionMentionsAt(text))
  const payloads: ForkSessionContextPayload[] = refs.map((ref) => {
    const key = sessionMentionKey(ref.agent, ref.id)
    const cached = lookupForkMentionSession(ref.agent, ref.id)
    return {
      key,
      agent: ref.agent,
      agentLabel: cached ? aiVaultAgentLabel(cached.agent) : formatAgentTypeLabel(ref.agent),
      id: ref.id,
      title: cached ? cleanForkSessionTitle(cached) : ref.title,
      cwd: cached?.cwd ?? null,
      branch: cached?.branch ?? null,
      model: cached?.model ?? null,
      updatedAt: cached?.updatedAt ?? cached?.modifiedAt ?? null,
      messageCount: cached?.messageCount,
      messages: cached ? fallbackPreviewMessages(cached) : [],
      transcriptPath: cached?.filePath || null
    }
  })
  return composePromptWithReferencedSessions(text, payloads)
}
