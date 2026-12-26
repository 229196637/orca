import {
  useCallback,
  useMemo,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type RefObject,
  type SetStateAction
} from 'react'
import { groupNativeChatMentionValues } from '@/components/native-chat/NativeChatMentionOption'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput,
  type NativeChatMentionToken
} from '@/components/native-chat/composer/editor/native-chat-composer-input'
import type { NativeChatMentionFiles } from '@/components/native-chat/composer/pickers/use-native-chat-mention-files'
import type { NativeChatStructuredComposerTransport } from '@/components/native-chat/composer/submit/native-chat-structured-composer-transport'
import { useNativeChatComposerMentions as useUpstreamComposerMentions } from '@/components/native-chat/native-chat-composer-room'
import type { NativeChatComposerRoom } from '@/components/native-chat/composer/native-chat-composer-types'
import type { NativeChatComposerNotice } from '@/components/native-chat/composer/controls/native-chat-composer-notice'
import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import {
  matchMentionTrigger,
  type ComposerAutocomplete
} from '../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
import {
  encodeForkModelValue,
  encodeForkSessionValue,
  isForkSpacedMentionQuery,
  parseForkMentionQuery
} from '../../../../shared/fork/composer-mentions/mention-query-router'
import { sessionMentionToken } from '../../../../shared/fork/composer-mentions/session-mention-token'
import { rankForkModelCandidates } from '../../../../shared/fork/composer-mentions/model-mention-ranking'
import { forkModelBrowseMode } from '../../../../shared/fork/composer-mentions/model-mention-sections'
import { rankForkMentionSessions } from '../../../../shared/fork/composer-mentions/session-mention-ranking'
import type {
  ForkComposerMentionsContextValue,
  ForkComposerMentionsProviderState
} from './ForkComposerMentionsContext'
import type { ForkModelMentionSnapshot } from './ForkModelMentionSource'
import type { ForkSessionMentionSourceProps } from './ForkSessionMentionSource'
import { hasCachedForkTitleMatch, registerForkMentionSession } from './session-mention-registry'
import { applyForkModelMention } from './model-mention-candidates'
import { prefetchPtySessionMention } from './resolve-session-mention-prompt'

export type ForkComposerPickerMeta = {
  agent: AgentType
  isComposing: () => boolean
  textareaRef: RefObject<NativeChatComposerInput | null>
  setDraft: (value: string) => void
  setCaret: Dispatch<SetStateAction<number>>
  setActiveSuggestion: Dispatch<SetStateAction<number>>
  structuredTransport?: NativeChatStructuredComposerTransport
}

const EMPTY_MAP = new Map<never, never>()

function removeMentionTokenFromDraft(
  meta: ForkComposerPickerMeta,
  draft: string,
  caret: number
): void {
  if (meta.isComposing()) {
    return
  }
  const input = meta.textareaRef.current
  const liveText = input ? input.value : draft
  const liveAt = input ? (input.selectionStart ?? liveText.length) : caret
  const matched = matchMentionTrigger(liveText.slice(0, liveAt), (query) =>
    isForkSpacedMentionQuery(query, hasCachedForkTitleMatch)
  )
  if (!matched) {
    return
  }
  const before = liveText.slice(0, matched.start)
  const after = liveText.slice(liveAt)
  const nextDraft =
    before.endsWith(' ') && after.startsWith(' ')
      ? `${before}${after.slice(1)}`
      : `${before}${after}`
  meta.setDraft(nextDraft)
  if (input) {
    writeNativeChatComposerText(input, nextDraft, before.length)
  }
  meta.setCaret(before.length)
  meta.setActiveSuggestion(0)
}

export function useNativeChatComposerMentions(
  ownRoom: NativeChatComposerRoom | undefined,
  draft: string,
  picker: {
    autocomplete: ComposerAutocomplete
    completeMention: (path: string, token?: NativeChatMentionToken, from?: number) => void
    forkMeta?: ForkComposerPickerMeta
  },
  options: {
    terminalTabId: string
    structuredWorktreeId: string | undefined
    caret?: number
    notices?: readonly NativeChatComposerNotice[]
  }
) {
  const upstream = useUpstreamComposerMentions(ownRoom, draft, picker, options)
  const meta = picker.forkMeta
  const structuredTransport = meta?.structuredTransport
  const agent: AgentType = meta?.agent ?? 'claude'
  const caret = options.caret ?? draft.length

  const parsed =
    upstream.autocomplete.mode === 'mention' && upstream.activeIndex === null
      ? parseForkMentionQuery(upstream.autocomplete.query)
      : null
  const scope = parsed?.scope
  const filter = parsed?.filter ?? ''
  const sessionsEnabled = scope === 'all' || scope === 'session'
  const modelsEnabled = scope === 'all' || scope === 'model'
  const modelMode = modelsEnabled ? forkModelBrowseMode(scope, filter) : null
  const [sessionState, setSessions] =
    useState<Parameters<ForkSessionMentionSourceProps['onSnapshot']>[0]>(null)
  const [modelState, setModels] = useState<ForkModelMentionSnapshot | null>(null)
  const {
    listed: upstreamListed,
    roomContext,
    handleKey: upstreamHandleKey,
    chooseMention: upstreamChooseMention
  } = upstream
  const members = roomContext?.mentions
  const agents = roomContext?.agents
  const modelsLoading = modelsEnabled && (!modelState || modelState.loading)
  const sessionsLoading = sessionsEnabled && (!sessionState || sessionState.loading)
  const modelsByValue = useMemo(() => {
    if (!modelMode || modelState?.mode !== modelMode) {
      return EMPTY_MAP
    }
    const cap = scope === 'model' ? Infinity : filter.trim() ? 20 : 30
    const items = rankForkModelCandidates(modelState.candidates, filter, cap)
    return new Map(items.map((item) => [encodeForkModelValue(item.key), item]))
  }, [filter, modelMode, modelState, scope])
  const sessionsByValue = useMemo(() => {
    if (!sessionState || (scope !== 'all' && scope !== 'session')) {
      return EMPTY_MAP
    }
    const items = rankForkMentionSessions(sessionState.index, scope, filter)
    return new Map(items.map((item) => [encodeForkSessionValue(item.key), item]))
  }, [filter, scope, sessionState])

  const listed = useMemo<NativeChatMentionFiles | null>(() => {
    if (!scope || scope === 'files-only') {
      return null
    }
    const modelValues = Array.from(modelsByValue.keys())
    const sessionValues = Array.from(sessionsByValue.keys())
    if (scope === 'model') {
      return { files: modelValues, loading: modelsLoading, failed: false }
    }
    if (scope === 'session') {
      return { files: sessionValues, loading: sessionsLoading, failed: false }
    }
    const upstreamFiles = upstreamListed.files
    const { listed: headCount } = groupNativeChatMentionValues(upstreamFiles, members, agents)
    const forkValues = [...modelValues, ...sessionValues]
    return {
      files: [
        ...upstreamFiles.slice(0, headCount),
        ...forkValues,
        ...upstreamFiles.slice(headCount)
      ],
      loading: upstreamListed.loading || sessionsLoading || modelsLoading,
      failed: upstreamListed.failed && forkValues.length === 0
    }
  }, [
    agents,
    members,
    modelsLoading,
    modelsByValue,
    scope,
    sessionsLoading,
    sessionsByValue,
    upstreamListed
  ])

  const { completeMention } = picker
  const chooseMention = useCallback(
    (value: string) => {
      const candidate = modelsByValue.get(value)
      if (candidate && meta) {
        removeMentionTokenFromDraft(meta, draft, caret)
        applyForkModelMention({
          candidate,
          activeAgent: agent,
          sessionOptionsSurface: modelState?.surface ?? null,
          harnessSwitch: structuredTransport?.harnessSwitch
        })
        return
      }
      const entry = sessionsByValue.get(value)
      if (entry) {
        registerForkMentionSession(entry.session)
        if (!structuredTransport) {
          prefetchPtySessionMention(entry.session)
        }
        completeMention(
          '',
          sessionMentionToken({
            agent: entry.session.agent,
            id: entry.session.structuredSession.sessionId,
            title: entry.displayTitle
          })
        )
        return
      }
      upstreamChooseMention(value)
    },
    [
      agent,
      caret,
      completeMention,
      draft,
      meta,
      modelsByValue,
      modelState?.surface,
      sessionsByValue,
      structuredTransport,
      upstreamChooseMention
    ]
  )

  const contextValue = useMemo<ForkComposerMentionsContextValue | null>(
    () =>
      !scope || scope === 'files-only'
        ? null
        : {
            modelsByValue,
            sessionsByValue,
            scope,
            loading: sessionsLoading || modelsLoading,
            modelsLoading
          },
    [modelsLoading, modelsByValue, scope, sessionsLoading, sessionsByValue]
  )

  const forkProviderState = useMemo<ForkComposerMentionsProviderState>(
    () => ({
      contextValue,
      sessions: sessionsEnabled
        ? {
            terminalTabId: options.terminalTabId,
            structuredWorktreeId: structuredTransport?.worktreeId ?? options.structuredWorktreeId,
            runtimeEnvironmentId: structuredTransport?.runtimeEnvironmentId,
            activeSessionId: structuredTransport?.sessionId,
            onSnapshot: setSessions
          }
        : null,
      models: modelMode
        ? {
            terminalTabId: options.terminalTabId,
            agent,
            mode: modelMode,
            optionsSurface: structuredTransport?.optionsSurface,
            liveOptions: structuredTransport?.optionSnapshot,
            harnessSwitch: structuredTransport?.harnessSwitch,
            onSnapshot: setModels
          }
        : null
    }),
    [
      contextValue,
      agent,
      modelMode,
      options.structuredWorktreeId,
      options.terminalTabId,
      sessionsEnabled,
      structuredTransport
    ]
  )

  const handleKey = useCallback(
    (event: KeyboardEvent<HTMLElement>, activeSuggestion: number): boolean =>
      scope === 'model' || scope === 'session' ? false : upstreamHandleKey(event, activeSuggestion),
    [scope, upstreamHandleKey]
  )

  if (!listed) {
    return upstream
  }
  return {
    ...upstream,
    listed,
    chooseMention,
    handleKey,
    forkProviderState
  }
}
