import { useEffect, useMemo } from 'react'
import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface
} from '../../../../shared/native-chat/input/native-chat-session-options'
import { agentPickerModels } from '../../../../shared/agent-launch/picker/agent-launch-picker-catalog'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import { modelPickerSections } from '../../../../shared/agent-session/options/model-catalog/legacy-agent-models'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { NativeChatHarnessSwitchControl } from '@/components/native-chat/session/options/structured/use-native-chat-harness-switch'
import type { ForkMentionScope } from '../../../../shared/fork/composer-mentions/mention-query-router'
import {
  parseModelQueryEffort,
  rankForkModelCandidates,
  type ForkModelMentionCandidate
} from '../../../../shared/fork/composer-mentions/model-mention-ranking'
import { registerForkModelLabels } from './session-mention-registry'

const BARE_MENTION_MODEL_CAP = 30
const TYPED_MENTION_MODEL_CAP = 20

export function useForkModelMentions(args: {
  enabled: boolean
  scope: ForkMentionScope
  filter: string
  activeAgent: AgentType
  sessionOptionsSurface: SessionOptionsSurface | null
  sessionOptionsSnapshot: readonly SessionOptionDescriptor[]
  crossProviderEntries: readonly AgentPickerEntry[]
  crossProviderLoading: boolean
  crossProviderInitialized: boolean
  pickedTargetAgent?: string
  pickedTargetModel?: string
}): { items: readonly ForkModelMentionCandidate[]; loading: boolean } {
  const {
    enabled,
    scope,
    filter,
    activeAgent,
    sessionOptionsSurface,
    sessionOptionsSnapshot,
    crossProviderEntries,
    crossProviderLoading,
    crossProviderInitialized,
    pickedTargetAgent,
    pickedTargetModel
  } = args

  useEffect(() => {
    if (enabled) {
      sessionOptionsSurface?.demandModelCatalog?.()
    }
  }, [enabled, sessionOptionsSurface])

  const { modelQuery } = useMemo(() => parseModelQueryEffort(filter), [filter])

  const candidates = useMemo<readonly ForkModelMentionCandidate[]>(() => {
    if (!enabled) {
      return []
    }
    const list: ForkModelMentionCandidate[] = []
    const seen = new Set<string>()
    const liveModelRow = sessionOptionsSnapshot.find((row) => row.id === 'model')
    const liveEffortRow = sessionOptionsSnapshot.find((row) => row.id === 'effort')
    const liveCurrentModel =
      liveModelRow?.kind.type === 'select'
        ? (liveModelRow.fallbackModel ?? liveModelRow.kind.currentValue)
        : undefined
    const liveEfforts =
      liveEffortRow?.kind.type === 'select'
        ? liveEffortRow.kind.choices.map((choice) => choice.value)
        : undefined

    // Authoritative 1:1 native switcher path: use the exact enabled harness entries + agentPickerModels + modelPickerSections.
    if (crossProviderEntries.length > 0) {
      const orderedEntries = [
        ...crossProviderEntries.filter((entry) => entry.agent === activeAgent),
        ...crossProviderEntries.filter((entry) => entry.agent !== activeAgent)
      ]
      orderedEntries.forEach((entry, harnessIndex) => {
        const isActiveProvider = entry.agent === activeAgent
        const currentForEntry =
          pickedTargetAgent === entry.agent
            ? pickedTargetModel
            : isActiveProvider
              ? liveCurrentModel
              : undefined
        const projected = agentPickerModels(entry, 'chat')
        const sections = modelPickerSections({
          agent: entry.agent,
          models: projected,
          current: currentForEntry,
          query: modelQuery,
          expanded: scope === 'model'
        })
        const visibleRows =
          scope === 'model' ? [...sections.rows, ...(sections.legacy?.rows ?? [])] : sections.rows
        visibleRows.forEach((model, catalogIndex) => {
          if (!model.id) {
            return
          }
          const key = `${entry.agent}:${model.id}`
          if (seen.has(key)) {
            return
          }
          seen.add(key)
          const efforts = model.efforts?.map((item) => item.value)
          list.push({
            key,
            agent: entry.agent,
            agentLabel: entry.label || formatAgentTypeLabel(entry.agent),
            modelId: model.id,
            label: model.label || model.id,
            description: model.description,
            isActiveProvider,
            isCurrent: currentForEntry !== undefined && model.id === currentForEntry,
            isDefault: model.isDefault,
            isLegacy: Boolean(model.legacy || model.isLegacy),
            harnessIndex,
            catalogIndex,
            supportedEfforts: efforts?.length ? efforts : isActiveProvider ? liveEfforts : undefined
          })
        })
      })
    } else if (!crossProviderInitialized && liveModelRow?.kind.type === 'select') {
      // Fallback for PTY chats (no harnessSwitch) or the single frame before the probe emits.
      const activeAgentLabel = formatAgentTypeLabel(activeAgent)
      const sections = modelPickerSections({
        agent: activeAgent,
        models: liveModelRow.kind.choices,
        current: liveCurrentModel,
        query: modelQuery,
        expanded: scope === 'model'
      })
      const visibleChoices =
        scope === 'model' ? [...sections.rows, ...(sections.legacy?.rows ?? [])] : sections.rows
      visibleChoices.forEach((choice, catalogIndex) => {
        if (!choice.value) {
          return
        }
        const key = `${activeAgent}:${choice.value}`
        if (seen.has(key)) {
          return
        }
        seen.add(key)
        list.push({
          key,
          agent: activeAgent,
          agentLabel: activeAgentLabel,
          modelId: choice.value,
          label: choice.label || choice.value,
          description: choice.description,
          isActiveProvider: true,
          isCurrent: choice.value === liveCurrentModel,
          isLegacy: Boolean(choice.legacy),
          harnessIndex: 0,
          catalogIndex,
          supportedEfforts: liveEfforts
        })
      })
    }

    registerForkModelLabels(list.map((item) => item.label))
    return list
  }, [
    activeAgent,
    crossProviderEntries,
    crossProviderInitialized,
    enabled,
    modelQuery,
    pickedTargetAgent,
    pickedTargetModel,
    scope,
    sessionOptionsSnapshot
  ])

  const items = useMemo(() => {
    if (!enabled) {
      return []
    }
    const cap =
      scope === 'model'
        ? Number.POSITIVE_INFINITY
        : filter.trim().length > 0
          ? TYPED_MENTION_MODEL_CAP
          : BARE_MENTION_MODEL_CAP
    return rankForkModelCandidates(candidates, filter, cap)
  }, [candidates, enabled, filter, scope])

  const loading = enabled && crossProviderLoading
  return { items, loading }
}

export function applyForkModelMention(args: {
  candidate: ForkModelMentionCandidate
  activeAgent: AgentType
  sessionOptionsSurface: SessionOptionsSurface | null
  harnessSwitch: NativeChatHarnessSwitchControl | null | undefined
}): void {
  const { candidate, activeAgent, sessionOptionsSurface, harnessSwitch } = args
  if (candidate.agent === activeAgent || !harnessSwitch) {
    const applyLive = (): void => {
      if (!sessionOptionsSurface) {
        return
      }
      const modelWrite = sessionOptionsSurface.setOption('model', candidate.modelId)
      if (candidate.effort) {
        void modelWrite.finally(() => {
          void sessionOptionsSurface.setOption('effort', candidate.effort!)
        })
      } else {
        void modelWrite
      }
    }
    if (
      harnessSwitch?.pickedTargetSelection &&
      harnessSwitch.pickedTargetSelection.agent !== activeAgent
    ) {
      void harnessSwitch.switchTo(activeAgent as StructuredAgentId).then((saved) => {
        if (saved) {
          applyLive()
        }
      })
      return
    }
    applyLive()
    return
  }

  const options: Record<string, string> = { model: candidate.modelId }
  if (candidate.effort) {
    options.effort = candidate.effort
  }
  void harnessSwitch.switchTo(candidate.agent as StructuredAgentId, options, candidate.label)
}
