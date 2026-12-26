import type { ForkMentionSession } from '../../../../shared/fork/composer-mentions/session-mention-ranking'
import { sessionMentionKey } from '../../../../shared/fork/composer-mentions/session-mention-token'

const MAX_REGISTRY_ENTRIES = 500
const sessionRegistry = new Map<string, ForkMentionSession>()
let sessionTitles: readonly string[] = []
const modelLabelRegistry = new Set<string>()

function touchEntry(key: string, session: ForkMentionSession): void {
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

export function registerForkSessionTitles(titles: readonly string[]): void {
  sessionTitles = titles.slice(0, MAX_REGISTRY_ENTRIES).map((title) => title.toLowerCase())
}

export function registerForkMentionSession(session: ForkMentionSession): void {
  touchEntry(sessionMentionKey(session.agent, session.structuredSession.sessionId), session)
  touchEntry(sessionMentionKey(session.agent, session.sessionId), session)
}

export function lookupForkMentionSession(
  agent: string,
  id: string
): ForkMentionSession | undefined {
  return sessionRegistry.get(sessionMentionKey(agent, id))
}

export function registerForkModelLabels(labels: readonly string[]): void {
  modelLabelRegistry.clear()
  for (const label of labels.slice(0, MAX_REGISTRY_ENTRIES)) {
    modelLabelRegistry.add(label.trim().toLowerCase())
  }
}

/** Keeps spaced `@` queries open while typing a known session title or model label. */
export function hasCachedForkTitleMatch(query: string): boolean {
  const normalized = query.trim().toLowerCase()
  if (!normalized || normalized.length > 64) {
    return false
  }
  const trailingSpace = /\s$/.test(query)
  for (const title of sessionTitles) {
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
