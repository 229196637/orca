import type { JSONContent, NodeConfig } from '@tiptap/core'

export const SESSION_MENTION_NODE = 'forkSessionMention'
export const SESSION_MENTION_SCHEME = 'orca-session:'

export type ForkSessionMentionRef = {
  agent: string
  id: string
  title: string
}

export type ForkSessionMentionSpan = ForkSessionMentionRef & {
  start: number
  end: number
  raw: string
}

// Matches [Session: <escaped-title>](orca-session:<encoded-agent>/<encoded-id>)
const SESSION_TOKEN_PATTERN =
  /\[Session: ((?:\\.|[^\]\r\n])*)\]\(orca-session:([^/\s)]+)\/([^)\s]+)\)/g

export function sessionMentionKey(agent: string, id: string): string {
  return `${agent}/${id}`
}

export function escapeSessionTitle(title: string): string {
  return title
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .replace(/[\\[\]]/g, (ch) => `\\${ch}`)
}

export function unescapeSessionTitle(escaped: string): string {
  return escaped.replace(/\\([\\[\]])/g, '$1')
}

export function sessionMentionToken(ref: ForkSessionMentionRef): string {
  const safeTitle = escapeSessionTitle(ref.title || ref.id)
  return `[Session: ${safeTitle}](${SESSION_MENTION_SCHEME}${encodeURIComponent(ref.agent)}/${encodeURIComponent(ref.id)})`
}

export function sessionMentionText(attrs: Readonly<Record<string, unknown>> | undefined): string {
  const agent = typeof attrs?.agent === 'string' ? attrs.agent : ''
  const id = typeof attrs?.id === 'string' ? attrs.id : ''
  const title = typeof attrs?.title === 'string' ? attrs.title : id
  if (!agent || !id) {
    return ''
  }
  return sessionMentionToken({ agent, id, title })
}

export function hasSessionMentions(text: string): boolean {
  return text.includes(SESSION_MENTION_SCHEME) && sessionMentionsAt(text).length > 0
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function sessionMentionsAt(text: string): ForkSessionMentionSpan[] {
  if (!text.includes(SESSION_MENTION_SCHEME)) {
    return []
  }
  const matches: ForkSessionMentionSpan[] = []
  SESSION_TOKEN_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SESSION_TOKEN_PATTERN.exec(text)) !== null) {
    const title = unescapeSessionTitle(match[1])
    const agent = safeDecode(match[2])
    const id = safeDecode(match[3])
    if (!agent || !id) {
      continue
    }
    matches.push({
      agent,
      id,
      title: title || id,
      start: match.index,
      end: match.index + match[0].length,
      raw: match[0]
    })
  }
  return matches
}

export function splitSessionMentions(text: string): (string | ForkSessionMentionRef)[] {
  const spans = sessionMentionsAt(text)
  if (spans.length === 0) {
    return text ? [text] : []
  }
  const parts: (string | ForkSessionMentionRef)[] = []
  let cursor = 0
  for (const span of spans) {
    if (span.start > cursor) {
      parts.push(text.slice(cursor, span.start))
    }
    parts.push({ agent: span.agent, id: span.id, title: span.title })
    cursor = span.end
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor))
  }
  return parts
}

export function sessionMentionContent(text: string): JSONContent[] {
  return splitSessionMentions(text).map((part) =>
    typeof part === 'string'
      ? { type: 'text', text: part }
      : {
          type: SESSION_MENTION_NODE,
          attrs: { agent: part.agent, id: part.id, title: part.title }
        }
  )
}

/** Expands inline session mention tokens inside any text nodes of an already-split node list. */
export function expandSessionMentionNodes(nodes: readonly JSONContent[]): JSONContent[] {
  return nodes.flatMap((node) => {
    if (node.type !== 'text' || typeof node.text !== 'string' || !hasSessionMentions(node.text)) {
      return [node]
    }
    return sessionMentionContent(node.text).map((part) =>
      part.type === 'text' ? { ...node, text: part.text } : { ...part, marks: node.marks }
    )
  })
}

export function replaceSessionTokensWithLabels(text: string): string {
  const spans = sessionMentionsAt(text)
  if (spans.length === 0) {
    return text
  }
  let result = ''
  let cursor = 0
  for (const span of spans) {
    result += text.slice(cursor, span.start)
    result += `@${span.title}`
    cursor = span.end
  }
  result += text.slice(cursor)
  return result
}

export const sessionMentionSpec = {
  name: SESSION_MENTION_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    agent: { default: '' },
    id: { default: '' },
    title: { default: '' }
  }),
  renderText: ({ node }) => sessionMentionText(node.attrs),
  renderHTML: ({ node }) => [
    'span',
    {
      'data-fork-session-mention': sessionMentionKey(
        String(node.attrs.agent),
        String(node.attrs.id)
      )
    },
    sessionMentionText(node.attrs)
  ]
} satisfies NodeConfig
