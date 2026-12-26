import {
  createContext,
  memo,
  useContext,
  useMemo,
  type MutableRefObject,
  type ReactNode
} from 'react'
import { Check, Cpu, MessageSquareText } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { PickerGroupHeading } from '@/components/native-chat/NativeChatPickerGroupHeading'
import { PickerOptionButton } from '@/components/native-chat/composer/pickers/NativeChatPickerParts'
import { useTranslate } from '@/i18n/use-translate'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import type { ForkMentionScope } from '../../../../shared/fork/composer-mentions/mention-query-router'
import type { ForkModelMentionCandidate } from '../../../../shared/fork/composer-mentions/model-mention-ranking'
import type { ForkSessionMentionEntry } from '../../../../shared/fork/composer-mentions/session-mention-ranking'
import { ForkModelMentionSource, type ForkModelMentionSourceProps } from './ForkModelMentionSource'
import {
  ForkSessionMentionSource,
  type ForkSessionMentionSourceProps
} from './ForkSessionMentionSource'

export type ForkComposerMentionsContextValue = {
  modelsByValue: ReadonlyMap<string, ForkModelMentionCandidate>
  sessionsByValue: ReadonlyMap<string, ForkSessionMentionEntry>
  scope: ForkMentionScope
  loading: boolean
  modelsLoading: boolean
}

export const ForkComposerMentionsContext = createContext<ForkComposerMentionsContextValue | null>(
  null
)

export type ForkComposerMentionsProviderState = {
  contextValue: ForkComposerMentionsContextValue | null
  sessions: ForkSessionMentionSourceProps | null
  models: ForkModelMentionSourceProps | null
}

export function ForkComposerMentionsProvider({
  state,
  children
}: {
  state?: ForkComposerMentionsProviderState
  children: ReactNode
}): React.JSX.Element {
  return (
    <ForkComposerMentionsContext.Provider value={state?.contextValue ?? null}>
      {state?.sessions ? <ForkSessionMentionSource {...state.sessions} /> : null}
      {state?.models ? <ForkModelMentionSource {...state.models} /> : null}
      {children}
    </ForkComposerMentionsContext.Provider>
  )
}

function formatRelativeAge(updatedAtMs: number): string {
  if (!updatedAtMs) {
    return ''
  }
  const diffMin = Math.max(0, Math.floor((Date.now() - updatedAtMs) / 60_000))
  if (diffMin < 1) {
    return 'now'
  }
  if (diffMin < 60) {
    return `${diffMin}m`
  }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) {
    return `${diffHours}h`
  }
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays}d`
}

function ForkGroupHeading({
  kind,
  loading = false
}: {
  kind: 'models' | 'sessions'
  loading?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center gap-1.5 px-2 pb-1 pt-1.5 text-2xs font-semibold uppercase tracking-[0.05em] text-muted-foreground">
      {kind === 'models' ? (
        <Cpu aria-hidden className="size-3" />
      ) : (
        <MessageSquareText aria-hidden className="size-3" />
      )}
      <span>
        {kind === 'models'
          ? t('components.native-chat.composer.forkMentionModels', 'Models')
          : t('components.native-chat.composer.forkMentionSessions', 'Sessions')}
      </span>
      {loading ? <LoadingSpinner className="ml-auto size-3" /> : null}
    </div>
  )
}

type SegmentKind = 'model' | 'session' | 'file'

type Segment = {
  kind: SegmentKind
  items: { value: string; index: number }[]
}

function partitionTailValues(
  values: readonly string[],
  baseIndex: number,
  models: ForkComposerMentionsContextValue['modelsByValue'] | undefined,
  sessions: ForkComposerMentionsContextValue['sessionsByValue'] | undefined
): Segment[] {
  const segments: Segment[] = []
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]
    const kind: SegmentKind = models?.has(value)
      ? 'model'
      : sessions?.has(value)
        ? 'session'
        : 'file'
    const last = segments.at(-1)
    if (last && last.kind === kind) {
      last.items.push({ value, index: baseIndex + i })
    } else {
      segments.push({ kind, items: [{ value, index: baseIndex + i }] })
    }
  }
  return segments
}

type ForkRowProps = {
  value: string
  index: number
  id: string
  selected: boolean
  activeItemRef: MutableRefObject<HTMLButtonElement | null>
  onChoose: (value: string) => void
  onHover?: (index: number) => void
} & (
  | { kind: 'model'; candidate: ForkModelMentionCandidate }
  | { kind: 'session'; entry: ForkSessionMentionEntry }
)

const ForkOptionRow = memo(function ForkOptionRow(props: ForkRowProps): React.JSX.Element {
  const { value, index, id, selected, activeItemRef, onChoose, onHover } = props
  const candidate = props.kind === 'model' ? props.candidate : null
  const entry = props.kind === 'session' ? props.entry : null
  const label = candidate?.label ?? entry?.displayTitle
  const agent = candidate?.agent ?? entry?.session.agent
  const title = candidate
    ? `${candidate.agentLabel}: ${candidate.label} (${candidate.modelId})`
    : `${label} (${entry?.agentLabel})`
  const meta = entry
    ? [
        entry.workspaceMatch ? '当前工作区' : entry.folderLabel,
        entry.session.branch,
        entry.session.messageCount > 0 ? `${entry.session.messageCount}条` : null,
        formatRelativeAge(entry.updatedAtMs)
      ]
        .filter(Boolean)
        .join(' · ')
    : candidate?.agentLabel
  return (
    <PickerOptionButton
      id={id}
      selected={selected}
      activeItemRef={activeItemRef}
      onChoose={() => onChoose(value)}
      onHover={onHover ? () => onHover(index) : undefined}
      title={title}
      className="items-center"
    >
      <AgentIcon
        agent={agent === 'dsb' || isTuiAgent(agent) ? agent : null}
        size={14}
        className="shrink-0"
      />
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      {candidate?.effort ? (
        <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-2xs text-muted-foreground">
          {candidate.effort}
        </span>
      ) : null}
      {candidate?.isCurrent ? (
        <Check aria-hidden className="size-3.5 shrink-0 text-primary" />
      ) : null}
      {meta ? (
        <span className="max-w-[45%] shrink-0 truncate text-2xs text-muted-foreground">{meta}</span>
      ) : null}
    </PickerOptionButton>
  )
})

export function ForkMentionMenuTail({
  values,
  baseIndex,
  selectedIndex,
  listboxId,
  activeItemRef,
  hasUpstreamGroups,
  onChoose,
  onHover,
  renderFileOption
}: {
  values: readonly string[]
  baseIndex: number
  selectedIndex: number
  listboxId: string
  activeItemRef: MutableRefObject<HTMLButtonElement | null>
  hasUpstreamGroups: boolean
  onChoose: (value: string) => void
  onHover?: (index: number) => void
  renderFileOption: (path: string, index: number) => ReactNode
}): React.JSX.Element {
  const ctx = useContext(ForkComposerMentionsContext)
  const models = ctx?.modelsByValue
  const sessions = ctx?.sessionsByValue
  const segments = useMemo(
    () => partitionTailValues(values, baseIndex, models, sessions),
    [values, baseIndex, models, sessions]
  )
  if (!ctx || (ctx.modelsByValue.size === 0 && ctx.sessionsByValue.size === 0)) {
    return (
      <>
        {hasUpstreamGroups && values.length > 0 ? <PickerGroupHeading kind="files" /> : null}
        <div className="flex flex-col gap-0.5">
          {values.map((path, index) => renderFileOption(path, index + baseIndex))}
        </div>
      </>
    )
  }

  const hasForkSections = segments.some((seg) => seg.kind !== 'file')

  return (
    <>
      {segments.map((segment, segIdx) => (
        <div key={`${segment.kind}-${segIdx}`} className="flex flex-col gap-0.5">
          {segment.kind === 'model' ? (
            <ForkGroupHeading kind="models" loading={ctx.modelsLoading} />
          ) : segment.kind === 'session' ? (
            <ForkGroupHeading kind="sessions" />
          ) : hasUpstreamGroups || hasForkSections ? (
            <PickerGroupHeading kind="files" />
          ) : null}
          {segment.items.map(({ value, index }) => {
            const candidate = models?.get(value)
            const entry = sessions?.get(value)
            return candidate || entry ? (
              <ForkOptionRow
                key={value}
                {...(candidate ? { kind: 'model', candidate } : { kind: 'session', entry: entry! })}
                {...{ value, index, activeItemRef, onChoose, onHover }}
                id={`${listboxId}-option-${index}`}
                selected={index === selectedIndex}
              />
            ) : (
              renderFileOption(value, index)
            )
          })}
        </div>
      ))}
    </>
  )
}
