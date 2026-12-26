import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { sessionMentionKey } from '../../../../shared/fork/composer-mentions/session-mention-token'
import { cleanForkSessionTitle } from '../../../../shared/fork/composer-mentions/session-title-formatter'

const MAX_REGISTRY_ENTRIES = 500
const sessionRegistry = new Map<string, AiVaultSession>()
const modelLabelRegistry = new Set<string>()

function touchEntry(key: string, session: AiVaultSession): void {
  if (sessionRegistry.has(key)) {
    sessionRegistry.delete(key)
  }
  sessionRegistry.set(key, session)
  while (sessionRegistry.size > MAX_REGISTRY_ENTRIES) {
    const oldest = sessionRegistry.keys().next().value
    if (oldest === undefined) {
      break
    }
    sessionRegistry.delete(oldest)
  }
}

export function registerForkMentionSessions(sessions: readonly AiVaultSession[]): void {
  for (const session of sessions) {
    touchEntry(sessionMentionKey(session.agent, session.sessionId), session)
    if (
      session.structuredSession?.sessionId &&
      session.structuredSession.sessionId !== session.sessionId
    ) {
      touchEntry(
        sessionMentionKey(
          session.structuredSession.agent ?? session.agent,
          session.structuredSession.sessionId
        ),
        session
      )
    }
  }
}

export function registerForkMentionSession(session: AiVaultSession): void {
  registerForkMentionSessions([session])
}

export function lookupForkMentionSession(agent: string, id: string): AiVaultSession | undefined {
  return sessionRegistry.get(sessionMentionKey(agent, id))
}

export function registerForkModelLabels(labels: readonly string[]): void {
  for (const label of labels) {
    const trimmed = label.trim()
    if (trimmed) {
      modelLabelRegistry.add(trimmed.toLowerCase())
    }
  }
  if (modelLabelRegistry.size > 200) {
    modelLabelRegistry.clear()
  }
}

/** Keeps spaced `@` queries open while typing a known session title or model label. */
export function hasCachedForkTitleMatch(query: string): boolean {
  const normalized = query.trim().toLowerCase()
  if (!normalized || normalized.length > 64) {
    return false
  }
  const trailingSpace = /\s$/.test(query)
  for (const session of sessionRegistry.values()) {
    const title = cleanForkSessionTitle(session).trim().toLowerCase()
    if (!title) {
      continue
    }
    if (trailingSpace && title === normalized) {
      return false
    }
    if (title.includes(normalized)) {
      return true
    }
  }
  for (const label of modelLabelRegistry) {
    if (trailingSpace && label === normalized) {
      return false
    }
    if (label.includes(normalized)) {
      return true
    }
  }
  return false
}
