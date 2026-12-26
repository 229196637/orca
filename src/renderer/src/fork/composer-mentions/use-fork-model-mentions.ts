import { useEffect, useMemo } from 'react'
import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface
} from '../../../../shared/native-chat/input/native-chat-session-options'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { NativeChatHarnessSwitchControl } from '@/components/native-chat/session/options/structured/use-native-chat-harness-switch'
import type { ForkMentionScope } from '../../../../shared/fork/composer-mentions/mention-query-router'
import {
  rankForkModelCandidates,
  type ForkModelMentionCandidate
} from '../../../../shared/fork/composer-mentions/model-mention-ranking'
import { registerForkModelLabels } from './session-mention-registry'

export function useForkModelMentions(args: {
  enabled: boolean
  scope: ForkMentionScope
  filter: string
  activeAgent: AgentType
  sessionOptionsSurface: SessionOptionsSurface | null
  sessionOptionsSnapshot: readonly SessionOptionDescriptor[]
  crossProviderEntries: readonly AgentPickerEntry[]
  crossProviderLoading: boolean
}): { items: readonly ForkModelMentionCandidate[]; loading: boolean } {
  const {
    enabled,
    scope,
    filter,
    activeAgent,
    sessionOptionsSurface,
    sessionOptionsSnapshot,
    crossProviderEntries,
    crossProviderLoading
  } = args

  useEffect(() => {
    if (enabled) {
      sessionOptionsSurface?.demandModelCatalog?.()
    }
  }, [enabled, sessionOptionsSurface])

  const candidates = useMemo<readonly ForkModelMentionCandidate[]>(() => {
    if (!enabled) {
      return []
    }
    const byKey = new Map<string, ForkModelMentionCandidate>()
    const activeAgentLabel = formatAgentTypeLabel(activeAgent)
    const liveModelRow = sessionOptionsSnapshot.find((row) => row.id === 'model')
    const liveEffortRow = sessionOptionsSnapshot.find((row) => row.id === 'effort')
    const liveEfforts =
      liveEffortRow?.kind.type === 'select'
        ? liveEffortRow.kind.choices.map((choice) => choice.value)
        : undefined

    if (liveModelRow?.kind.type === 'select') {
      const currentValue = liveModelRow.fallbackModel ?? liveModelRow.kind.currentValue
      for (const choice of liveModelRow.kind.choices) {
        if (!choice.value) {
          continue
        }
        const key = `${activeAgent}:${choice.value}`
        byKey.set(key, {
          key,
          agent: activeAgent,
          agentLabel: activeAgentLabel,
          modelId: choice.value,
          label: choice.label || choice.value,
          description: choice.description,
          isActiveProvider: true,
          isCurrent: choice.value === currentValue,
          supportedEfforts: liveEfforts
        })
      }
    }

    for (const entry of crossProviderEntries) {
      if (entry.catalog.origin === 'unknown' || !('models' in entry.catalog)) {
        continue
      }
      const isActiveProvider = entry.agent === activeAgent
      for (const model of entry.catalog.models) {
        if (!model.id) {
          continue
        }
        const key = `${entry.agent}:${model.id}`
        const existing = byKey.get(key)
        const efforts = model.efforts?.map((item) => item.value)
        if (existing) {
          if (!existing.supportedEfforts?.length && efforts?.length) {
            byKey.set(key, { ...existing, supportedEfforts: efforts })
          }
          continue
        }
        byKey.set(key, {
          key,
          agent: entry.agent,
          agentLabel: entry.label || formatAgentTypeLabel(entry.agent),
          modelId: model.id,
          label: model.label || model.id,
          description: model.description,
          isActiveProvider,
          isCurrent: false,
          isDefault: model.isDefault,
          supportedEfforts: efforts
        })
      }
    }

    const list = Array.from(byKey.values())
    registerForkModelLabels(list.map((item) => item.label))
    return list
  }, [activeAgent, crossProviderEntries, enabled, sessionOptionsSnapshot])

  const items = useMemo(() => {
    if (!enabled) {
      return []
    }
    const cap = scope === 'model' ? 20 : filter.trim().length > 0 ? 6 : 4
    return rankForkModelCandidates(candidates, filter, cap)
  }, [candidates, enabled, filter, scope])

  const loading = enabled && candidates.length === 0 && crossProviderLoading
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
