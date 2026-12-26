import { isExplicitMentionFilePathQuery } from '../../native-chat/input/native-chat-room-mentions'

export const FORK_MODEL_VALUE_PREFIX = '\0fork-model:'
export const FORK_SESSION_VALUE_PREFIX = '\0fork-session:'

export type ForkMentionScope = 'all' | 'session' | 'model' | 'files-only'
export type ForkMentionBoost = 'none' | 'session' | 'model'

export type ParsedForkMentionQuery = {
  scope: ForkMentionScope
  boost: ForkMentionBoost
  filter: string
  raw: string
  explicitPrefix: boolean
}

const SESSION_EXPLICIT_PREFIX = /^(?:会话|session|s)\s*[:：]/iu
const MODEL_EXPLICIT_PREFIX = /^(?:模型|model|m)\s*[:：]/iu
const SESSION_SPACE_PREFIX = /^(?:会话|session)\s+/iu
const MODEL_SPACE_PREFIX = /^(?:模型|model)\s+/iu
const SESSION_BARE_KEYWORD = /^(?:会话|session)$/iu
const MODEL_BARE_KEYWORD = /^(?:模型|model)$/iu

export function encodeForkModelValue(key: string): string {
  return `${FORK_MODEL_VALUE_PREFIX}${key}`
}

export function decodeForkModelValue(value: string): string | null {
  return value.startsWith(FORK_MODEL_VALUE_PREFIX)
    ? value.slice(FORK_MODEL_VALUE_PREFIX.length)
    : null
}

export function encodeForkSessionValue(key: string): string {
  return `${FORK_SESSION_VALUE_PREFIX}${key}`
}

export function decodeForkSessionValue(value: string): string | null {
  return value.startsWith(FORK_SESSION_VALUE_PREFIX)
    ? value.slice(FORK_SESSION_VALUE_PREFIX.length)
    : null
}

export function isForkMentionValue(value: string): boolean {
  return value.startsWith(FORK_MODEL_VALUE_PREFIX) || value.startsWith(FORK_SESSION_VALUE_PREFIX)
}

export function parseForkMentionQuery(raw: string): ParsedForkMentionQuery {
  if (isExplicitMentionFilePathQuery(raw)) {
    return { scope: 'files-only', boost: 'none', filter: raw, raw, explicitPrefix: false }
  }
  const sessionColon = SESSION_EXPLICIT_PREFIX.exec(raw)
  if (sessionColon) {
    return {
      scope: 'session',
      boost: 'session',
      filter: raw.slice(sessionColon[0].length).trimStart(),
      raw,
      explicitPrefix: true
    }
  }
  const modelColon = MODEL_EXPLICIT_PREFIX.exec(raw)
  if (modelColon) {
    return {
      scope: 'model',
      boost: 'model',
      filter: raw.slice(modelColon[0].length).trimStart(),
      raw,
      explicitPrefix: true
    }
  }
  const sessionSpace = SESSION_SPACE_PREFIX.exec(raw)
  if (sessionSpace) {
    return {
      scope: 'session',
      boost: 'session',
      filter: raw.slice(sessionSpace[0].length).trimStart(),
      raw,
      explicitPrefix: true
    }
  }
  const modelSpace = MODEL_SPACE_PREFIX.exec(raw)
  if (modelSpace) {
    return {
      scope: 'model',
      boost: 'model',
      filter: raw.slice(modelSpace[0].length).trimStart(),
      raw,
      explicitPrefix: true
    }
  }
  const trimmed = raw.trim()
  if (SESSION_BARE_KEYWORD.test(trimmed)) {
    return { scope: 'all', boost: 'session', filter: '', raw, explicitPrefix: false }
  }
  if (MODEL_BARE_KEYWORD.test(trimmed)) {
    return { scope: 'all', boost: 'model', filter: '', raw, explicitPrefix: false }
  }
  return { scope: 'all', boost: 'none', filter: raw, raw, explicitPrefix: false }
}

/** Keeps `@` autocomplete open across spaces for explicit prefixes (`@会话:fix bug`) or cached titles. */
export function isForkSpacedMentionQuery(
  query: string,
  matchCachedTitle?: (q: string) => boolean
): boolean {
  if (!query || query.includes('\n')) {
    return false
  }
  const parsed = parseForkMentionQuery(query)
  if (parsed.explicitPrefix) {
    return true
  }
  return matchCachedTitle ? matchCachedTitle(query) : false
}
