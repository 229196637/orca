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
  decodeForkModelValue,
  decodeForkSessionValue,
  encodeForkModelValue,
  encodeForkSessionValue,
  isForkSpacedMentionQuery,
  parseForkMentionQuery
} from '../../../../shared/fork/composer-mentions/mention-query-router'
import { sessionMentionToken } from '../../../../shared/fork/composer-mentions/session-mention-token'
import type { ForkModelMentionCandidate } from '../../../../shared/fork/composer-mentions/model-mention-ranking'
import type {
  ForkComposerMentionsContextValue,
  ForkComposerMentionsProviderState
} from './ForkComposerMentionsContext'
import type { ForkCrossProviderModelSnapshot } from './ForkCrossProviderModelProbe'
import { useForkPtySessionOptions } from './fork-pty-session-options'
import { hasCachedForkTitleMatch, registerForkMentionSession } from './session-mention-registry'
import { applyForkModelMention, useForkModelMentions } from './use-fork-model-mentions'
import { useForkSessionMentions, type ForkSessionMentionEntry } from './use-fork-session-mentions'

export type ForkComposerPickerMeta = {
  agent: AgentType
  isComposing: () => boolean
  textareaRef: RefObject<NativeChatComposerInput | null>
  setDraft: (value: string) => void
  setCaret: Dispatch<SetStateAction<number>>
  setActiveSuggestion: Dispatch<SetStateAction<number>>
  structuredTransport?: NativeChatStructuredComposerTransport
}

const EMPTY_CROSS_PROVIDER: ForkCrossProviderModelSnapshot = {
  entries: [],
  loading: false,
  initialized: false
}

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

  const isDrilledBotChats = upstream.activeIndex !== null
  const isMentionOpen = upstream.autocomplete.mode === 'mention' && !isDrilledBotChats
  const rawQuery =
    !isDrilledBotChats && upstream.autocomplete.mode === 'mention'
      ? upstream.autocomplete.query
      : ''
  const parsed = useMemo(() => parseForkMentionQuery(rawQuery), [rawQuery])

  const sessionsEnabled = isMentionOpen && parsed.scope !== 'model' && parsed.scope !== 'files-only'
  const modelsEnabled = isMentionOpen && parsed.scope !== 'session' && parsed.scope !== 'files-only'

  const ptyOptions = useForkPtySessionOptions(
    options.terminalTabId,
    modelsEnabled && !structuredTransport
  )
  const sessionOptionsSurface = structuredTransport?.optionsSurface ?? ptyOptions.surface
  const sessionOptionsSnapshot = structuredTransport?.optionSnapshot ?? ptyOptions.snapshot

  const [crossProvider, setCrossProvider] =
    useState<ForkCrossProviderModelSnapshot>(EMPTY_CROSS_PROVIDER)
  const handleCrossProviderSnapshot = useCallback((next: ForkCrossProviderModelSnapshot) => {
    setCrossProvider(next)
  }, [])

  const sessionState = useForkSessionMentions({
    enabled: sessionsEnabled,
    scope: parsed.scope,
    filter: parsed.filter,
    terminalTabId: options.terminalTabId,
    structuredWorktreeId: structuredTransport?.worktreeId ?? options.structuredWorktreeId,
    runtimeEnvironmentId: structuredTransport?.runtimeEnvironmentId,
    activeSessionId: structuredTransport?.sessionId
  })

  const pickedSelection = structuredTransport?.harnessSwitch?.pickedTargetSelection
  const modelState = useForkModelMentions({
    enabled: modelsEnabled,
    scope: parsed.scope,
    filter: parsed.filter,
    activeAgent: agent,
    sessionOptionsSurface,
    sessionOptionsSnapshot,
    crossProviderEntries: crossProvider.entries,
    crossProviderLoading: crossProvider.loading,
    crossProviderInitialized: crossProvider.initialized,
    pickedTargetAgent: pickedSelection?.agent,
    pickedTargetModel: pickedSelection?.options?.model
  })

  const modelsByValue = useMemo(
    () => new Map(modelState.items.map((item) => [encodeForkModelValue(item.key), item])),
    [modelState.items]
  )
  const sessionsByValue = useMemo(
    () => new Map(sessionState.items.map((item) => [encodeForkSessionValue(item.key), item])),
    [sessionState.items]
  )

  const listed = useMemo<NativeChatMentionFiles>(() => {
    if (!isMentionOpen || parsed.scope === 'files-only') {
      return upstream.listed
    }
    const modelValues = Array.from(modelsByValue.keys())
    const sessionValues = Array.from(sessionsByValue.keys())
    if (parsed.scope === 'model') {
      return { files: modelValues, loading: modelState.loading, failed: false }
    }
    if (parsed.scope === 'session') {
      return { files: sessionValues, loading: sessionState.loading, failed: false }
    }
    const upstreamFiles = upstream.listed.files
    const { listed: headCount } = groupNativeChatMentionValues(
      upstreamFiles,
      upstream.roomContext?.mentions,
      upstream.roomContext?.agents
    )
    const forkValues =
      parsed.boost === 'session'
        ? [...sessionValues, ...modelValues]
        : [...modelValues, ...sessionValues]
    return {
      files: [
        ...upstreamFiles.slice(0, headCount),
        ...forkValues,
        ...upstreamFiles.slice(headCount)
      ],
      loading: upstream.listed.loading || sessionState.loading || modelState.loading,
      failed: upstream.listed.failed && forkValues.length === 0
    }
  }, [
    isMentionOpen,
    modelState.loading,
    modelsByValue,
    parsed.boost,
    parsed.scope,
    sessionState.loading,
    sessionsByValue,
    upstream.listed,
    upstream.roomContext
  ])

  const { completeMention } = picker
  const chooseMention = useCallback(
    (value: string) => {
      if (decodeForkModelValue(value) !== null) {
        const candidate: ForkModelMentionCandidate | undefined = modelsByValue.get(value)
        if (candidate && meta) {
          removeMentionTokenFromDraft(meta, draft, caret)
          applyForkModelMention({
            candidate,
            activeAgent: agent,
            sessionOptionsSurface,
            harnessSwitch: structuredTransport?.harnessSwitch
          })
          return
        }
      }
      if (decodeForkSessionValue(value) !== null) {
        const entry: ForkSessionMentionEntry | undefined = sessionsByValue.get(value)
        if (entry) {
          registerForkMentionSession(entry.session)
          completeMention(
            '',
            sessionMentionToken({
              agent: entry.session.agent,
              id: entry.session.sessionId,
              title: entry.displayTitle
            })
          )
          return
        }
      }
      upstream.chooseMention(value)
    },
    [
      agent,
      caret,
      completeMention,
      draft,
      meta,
      modelsByValue,
      sessionOptionsSurface,
      sessionsByValue,
      structuredTransport?.harnessSwitch,
      upstream
    ]
  )

  const contextValue = useMemo<ForkComposerMentionsContextValue>(
    () => ({
      modelsByValue,
      sessionsByValue,
      scope: parsed.scope,
      boost: parsed.boost,
      loading: sessionState.loading || modelState.loading,
      modelsLoading: modelState.loading
    }),
    [
      modelState.loading,
      modelsByValue,
      parsed.boost,
      parsed.scope,
      sessionState.loading,
      sessionsByValue
    ]
  )

  const harnessSwitch = structuredTransport?.harnessSwitch ?? null
  const forkProviderState = useMemo<ForkComposerMentionsProviderState>(
    () => ({
      contextValue,
      mountCrossProviderProbe: modelsEnabled && harnessSwitch !== null,
      harnessSwitch,
      sessionOptionsSnapshot,
      onCrossProviderSnapshot: handleCrossProviderSnapshot
    }),
    [
      contextValue,
      handleCrossProviderSnapshot,
      harnessSwitch,
      modelsEnabled,
      sessionOptionsSnapshot
    ]
  )

  const handleKey = useCallback(
    (event: KeyboardEvent<HTMLElement>, activeSuggestion: number): boolean =>
      isMentionOpen && (parsed.scope === 'model' || parsed.scope === 'session')
        ? false
        : upstream.handleKey(event, activeSuggestion),
    [isMentionOpen, parsed.scope, upstream]
  )

  return {
    ...upstream,
    listed,
    chooseMention,
    handleKey,
    forkProviderState
  }
}
