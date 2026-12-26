export type ForkSessionTitleSource = {
  title: string
  firstUserPrompt?: string | null
  lastUserPrompt?: string | null
  previewMessages?: readonly { role: string; text: string }[]
  branch?: string | null
  sessionId?: string
}

export type ForkSessionDisplayName = {
  workspace?: string | null
  tab?: string | null
  number?: number
}

export function formatForkSessionDisplayName(
  name: ForkSessionDisplayName | undefined,
  sessionId: string,
  folder?: string | null
): string {
  const workspace = (name?.workspace || folder)?.replace(/\s+/g, ' ').trim()
  const tab = name?.tab?.replace(/\s+/g, ' ').trim()
  if (!workspace) {
    return tab || `Orca 会话 · ${sessionId.slice(0, 8)}`
  }
  const suffix = tab || (name?.number ? `会话 ${name.number}` : '')
  return suffix && suffix !== workspace ? `${workspace} · ${suffix}` : workspace
}

const WORKER_PREAMBLE_RE =
  /^\s*you are working inside orca\b|you are a dispatched worker\b|===\s*task\s*===/i
const TASK_SECTION_RE = /===\s*task\s*===\s*([\s\S]+)/i
const TASK_HEADING_RE = /(?:^|\n)\s*#+\s*(?:task\s*[:：]\s*)?(.+)/i
const TASK_LINE_RE = /(?:^|\n)\s*(?:task|任务)\s*[:：]\s*(.+)/i
const TASK_ID_RE = /your task id is:\s*([a-z0-9_-]+)/i

function normalizeTitleLine(raw: string): string {
  return raw
    .replace(/^#+\s*/, '')
    .replace(/^(?:task|任务)\s*[:：]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractTaskTitleFromText(text: string): string | null {
  const sectionMatch = TASK_SECTION_RE.exec(text)
  if (sectionMatch) {
    const lines = sectionMatch[1]
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !/^[-=]{3,}$/.test(line))
    if (lines.length > 0) {
      const cleaned = normalizeTitleLine(lines[0])
      if (cleaned) {
        return cleaned
      }
    }
  }
  const headingMatch = TASK_HEADING_RE.exec(text)
  if (headingMatch) {
    const cleaned = normalizeTitleLine(headingMatch[1])
    if (cleaned && !WORKER_PREAMBLE_RE.test(cleaned)) {
      return cleaned
    }
  }
  const taskLineMatch = TASK_LINE_RE.exec(text)
  if (taskLineMatch) {
    const cleaned = normalizeTitleLine(taskLineMatch[1])
    if (cleaned && !WORKER_PREAMBLE_RE.test(cleaned)) {
      return cleaned
    }
  }
  return null
}

/** Extracts a readable display title for Orca worker dispatch prompts and normalizes whitespace. */
export function cleanForkSessionTitle(source: ForkSessionTitleSource): string {
  const rawTitle = source.title.replace(/\s+/g, ' ').trim()
  if (!WORKER_PREAMBLE_RE.test(rawTitle)) {
    return rawTitle || source.sessionId || 'Session'
  }

  const candidates = [
    source.title,
    source.firstUserPrompt ?? '',
    ...(source.previewMessages ?? []).filter((msg) => msg.role === 'user').map((msg) => msg.text),
    source.lastUserPrompt ?? ''
  ]

  for (const text of candidates) {
    if (!text) {
      continue
    }
    const extracted = extractTaskTitleFromText(text)
    if (extracted) {
      return extracted
    }
  }

  for (const msg of source.previewMessages ?? []) {
    if (msg.role !== 'user') {
      continue
    }
    const firstLine = msg.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !WORKER_PREAMBLE_RE.test(line))
    if (firstLine && !firstLine.startsWith('Your ') && !firstLine.startsWith('The coordinator')) {
      return normalizeTitleLine(firstLine)
    }
  }

  for (const text of candidates) {
    const idMatch = TASK_ID_RE.exec(text)
    if (idMatch) {
      return source.branch ? `Worker · ${source.branch} (${idMatch[1]})` : `Worker · ${idMatch[1]}`
    }
  }

  if (source.branch) {
    return `Worker · ${source.branch}`
  }
  return source.sessionId ? `Worker · ${source.sessionId.slice(0, 8)}` : 'Worker session'
}
