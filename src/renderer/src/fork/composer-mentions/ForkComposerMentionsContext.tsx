import { createContext, useContext, type MutableRefObject, type ReactNode } from 'react'
import { Check, Cpu, MessageSquareText } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { PickerGroupHeading } from '@/components/native-chat/NativeChatPickerGroupHeading'
import { PickerOptionButton } from '@/components/native-chat/composer/pickers/NativeChatPickerParts'
import type { TerminalAgent } from '../../../../shared/agent-status/identity/terminal-agent'
import {
  decodeForkModelValue,
  decodeForkSessionValue,
  type ForkMentionBoost,
  type ForkMentionScope
} from '../../../../shared/fork/composer-mentions/mention-query-router'
import type { ForkModelMentionCandidate } from '../../../../shared/fork/composer-mentions/model-mention-ranking'
import type { NativeChatHarnessSwitchControl } from '@/components/native-chat/session/options/structured/use-native-chat-harness-switch'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat/input/native-chat-session-options'
import {
  ForkCrossProviderModelProbe,
  type ForkCrossProviderModelSnapshot
} from './ForkCrossProviderModelProbe'
import type { ForkSessionMentionEntry } from './use-fork-session-mentions'

export type ForkComposerMentionsContextValue = {
  modelsByValue: ReadonlyMap<string, ForkModelMentionCandidate>
  sessionsByValue: ReadonlyMap<string, ForkSessionMentionEntry>
  scope: ForkMentionScope
  boost: ForkMentionBoost
  loading: boolean
  modelsLoading: boolean
}

export const ForkComposerMentionsContext = createContext<ForkComposerMentionsContextValue | null>(
  null
)

export type ForkComposerMentionsProviderState = {
  contextValue: ForkComposerMentionsContextValue
  mountCrossProviderProbe: boolean
  harnessSwitch: NativeChatHarnessSwitchControl | null
  sessionOptionsSnapshot: readonly SessionOptionDescriptor[]
  onCrossProviderSnapshot: (snapshot: ForkCrossProviderModelSnapshot) => void
}

export function ForkComposerMentionsProvider({
  state,
  children
}: {
  state: ForkComposerMentionsProviderState
  children: ReactNode
}): React.JSX.Element {
  return (
    <ForkComposerMentionsContext.Provider value={state.contextValue}>
      {state.mountCrossProviderProbe && state.harnessSwitch ? (
        <ForkCrossProviderModelProbe
          harnessSwitch={state.harnessSwitch}
          liveOptions={state.sessionOptionsSnapshot}
          onSnapshot={state.onCrossProviderSnapshot}
        />
      ) : null}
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
  return (
    <div className="flex items-center gap-1.5 px-2 pb-1 pt-1.5 text-2xs font-semibold uppercase tracking-[0.05em] text-muted-foreground">
      {kind === 'models' ? (
        <Cpu aria-hidden className="size-3" />
      ) : (
        <MessageSquareText aria-hidden className="size-3" />
      )}
      <span>{kind === 'models' ? '模型 · Models' : '会话 · Sessions'}</span>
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
  ctx: ForkComposerMentionsContextValue
): Segment[] {
  const segments: Segment[] = []
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]
    const kind: SegmentKind =
      decodeForkModelValue(value) !== null && ctx.modelsByValue.has(value)
        ? 'model'
        : decodeForkSessionValue(value) !== null && ctx.sessionsByValue.has(value)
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

  const segments = partitionTailValues(values, baseIndex, ctx)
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
            if (segment.kind === 'model') {
              const candidate = ctx.modelsByValue.get(value)
              if (!candidate) {
                return null
              }
              return (
                <PickerOptionButton
                  key={value}
                  id={`${listboxId}-option-${index}`}
                  selected={index === selectedIndex}
                  activeItemRef={activeItemRef}
                  onChoose={() => onChoose(value)}
                  onHover={onHover ? () => onHover(index) : undefined}
                  title={`${candidate.agentLabel}: ${candidate.label} (${candidate.modelId})`}
                  className="items-center"
                >
                  <AgentIcon
                    agent={candidate.agent as TerminalAgent}
                    size={14}
                    className="shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">{candidate.label}</span>
                  {candidate.effort ? (
                    <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-2xs text-muted-foreground">
                      {candidate.effort}
                    </span>
                  ) : null}
                  {candidate.isCurrent ? (
                    <Check aria-hidden className="size-3.5 shrink-0 text-primary" />
                  ) : null}
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {candidate.agentLabel}
                  </span>
                </PickerOptionButton>
              )
            }
            if (segment.kind === 'session') {
              const entry = ctx.sessionsByValue.get(value)
              if (!entry) {
                return null
              }
              const age = formatRelativeAge(entry.updatedAtMs)
              const meta = [
                entry.workspaceMatch ? '当前工作区' : entry.folderLabel,
                entry.session.branch,
                entry.session.messageCount > 0 ? `${entry.session.messageCount}条` : null,
                age
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <PickerOptionButton
                  key={value}
                  id={`${listboxId}-option-${index}`}
                  selected={index === selectedIndex}
                  activeItemRef={activeItemRef}
                  onChoose={() => onChoose(value)}
                  onHover={onHover ? () => onHover(index) : undefined}
                  title={`${entry.displayTitle} (${entry.agentLabel})`}
                  className="items-center"
                >
                  <AgentIcon
                    agent={entry.session.agent as TerminalAgent}
                    size={14}
                    className="shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">{entry.displayTitle}</span>
                  {meta ? (
                    <span className="max-w-[45%] shrink-0 truncate text-2xs text-muted-foreground">
                      {meta}
                    </span>
                  ) : null}
                </PickerOptionButton>
              )
            }
            return renderFileOption(value, index)
          })}
        </div>
      ))}
    </>
  )
}
