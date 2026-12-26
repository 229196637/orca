import { cleanAgentSessionForkTranscript } from '../../agent-session/conversation-context/agent-session-fork-context'
import { sliceTailAtCodeUnitLimit } from '../../text/surrogate-safe-text-slice'
import { replaceSessionTokensWithLabels } from './session-mention-token'
import {
  SESSION_CONTEXT_START,
  SESSION_CONTEXT_END,
  SESSION_CONTEXT_NOTE,
  SESSION_CONTEXT_HEADING,
  splitForkSessionContext
} from './session-context-envelope'

export const FORK_SESSION_MAX_CHARS = 10_000
export const FORK_SESSION_TOTAL_MAX_CHARS = 24_000

export type ForkSessionMessage = {
  role: 'user' | 'assistant' | 'system' | 'tool' | 'unknown'
  text: string
}

export type ForkSessionContextPayload = {
  key: string
  title: string
  cwd?: string | null
  branch?: string | null
  messages: readonly ForkSessionMessage[]
  transcriptPath?: string | null
}

function getFenceForText(value: string): string {
  let longest = 0
  let current = 0
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === '`') {
      current += 1
      if (current > longest) {
        longest = current
      }
    } else {
      current = 0
    }
  }
  return '`'.repeat(Math.max(3, longest + 1))
}

export function trimSessionTranscriptTail(value: string, maxChars: number): string {
  if (maxChars <= 0) {
    return ''
  }
  if (value.length <= maxChars) {
    return value
  }
  // Reserve room for the omission notice prefix so the final output never exceeds maxChars.
  const maxNoticeLength = `[已省略前文 ${value.length} 字符]\n`.length
  const bodyBudget = Math.max(0, maxChars - maxNoticeLength)
  if (bodyBudget === 0) {
    return sliceTailAtCodeUnitLimit(value, maxChars)
  }
  let tail = sliceTailAtCodeUnitLimit(value, bodyBudget)
  const newlineIndex = tail.indexOf('\n')
  if (newlineIndex !== -1 && newlineIndex < Math.min(200, Math.floor(tail.length / 2))) {
    tail = tail.slice(newlineIndex + 1)
  }
  const omitted = Math.max(1, value.length - tail.length)
  return `[已省略前文 ${omitted} 字符]\n${tail}`
}

function buildSessionMessagesTranscript(messages: readonly ForkSessionMessage[]): string {
  const sections: string[] = []
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') {
      continue
    }
    const quote = message.role === 'user' ? splitForkSessionContext(message.text) : null
    const cleaned = cleanAgentSessionForkTranscript(quote?.prompt ?? message.text)
    if (!cleaned) {
      continue
    }
    sections.push(`${message.role === 'user' ? '用户' : '助手'}：${cleaned}`)
  }
  return sections.join('\n\n')
}

function formatReferencedSessionBlock(
  payload: ForkSessionContextPayload,
  transcript: string,
  maxTranscriptChars: number
): string {
  const title = payload.title.replace(/\s+/g, ' ').trim() || 'Orca 会话'
  const header = [
    `${SESSION_CONTEXT_HEADING}${title}`,
    [payload.branch && `分支：${payload.branch}`, payload.cwd && `路径：${payload.cwd}`]
      .filter(Boolean)
      .join(' · ')
      .replace(/\s+/g, ' ')
  ].filter(Boolean)
  const bounded = trimSessionTranscriptTail(transcript, maxTranscriptChars)
  if (!bounded) {
    const path = payload.transcriptPath?.replace(/\s+/g, ' ')
    return [...header, path ? `暂无摘录 · 记录：${path}` : '暂无会话摘录。'].join('\n')
  }

  const fence = getFenceForText(bounded)
  return [...header, '', `${fence}text`, bounded, fence].join('\n')
}

export function composePromptWithReferencedSessions(
  promptText: string,
  payloads: readonly ForkSessionContextPayload[],
  limits?: { perSessionMaxChars?: number; totalMaxChars?: number }
): string {
  const visiblePrompt = replaceSessionTokensWithLabels(promptText)
  if (payloads.length === 0) {
    return visiblePrompt
  }

  const unique: ForkSessionContextPayload[] = []
  const seen = new Set<string>()
  for (const payload of payloads) {
    if (seen.has(payload.key)) {
      continue
    }
    seen.add(payload.key)
    unique.push(payload)
  }

  const perSessionMax = limits?.perSessionMaxChars ?? FORK_SESSION_MAX_CHARS
  const totalMax = limits?.totalMaxChars ?? FORK_SESSION_TOTAL_MAX_CHARS

  let remainingBudget = totalMax
  const blocks: string[] = []
  for (let i = 0; i < unique.length; i += 1) {
    const remainingCount = unique.length - i
    const fairShare = Math.max(0, Math.floor(remainingBudget / remainingCount))
    const sessionBudget = Math.min(perSessionMax, fairShare)
    const transcript = buildSessionMessagesTranscript(unique[i].messages)
    const block = formatReferencedSessionBlock(unique[i], transcript, sessionBudget)
    blocks.push(block)
    const usedTranscriptChars = Math.min(transcript.length, sessionBudget)
    remainingBudget = Math.max(0, remainingBudget - usedTranscriptChars)
  }

  const contextSection = [
    SESSION_CONTEXT_START,
    SESSION_CONTEXT_NOTE,
    '',
    blocks.join('\n\n'),
    SESSION_CONTEXT_END
  ].join('\n')

  return visiblePrompt.trim() ? `${visiblePrompt}\n\n${contextSection}` : contextSection
}
