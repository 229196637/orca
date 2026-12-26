import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface
} from '../../../../shared/native-chat/input/native-chat-session-options'
import { agentPickerModels } from '../../../../shared/agent-launch/picker/agent-launch-picker-catalog'
import type {
  AgentPickerEntry,
  AgentPickerModel
} from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { NativeChatHarnessSwitchControl } from '@/components/native-chat/session/options/structured/use-native-chat-harness-switch'
import {
  forkModelPickerRows,
  type ForkModelBrowseMode
} from '../../../../shared/fork/composer-mentions/model-mention-sections'
import type { ForkModelMentionCandidate } from '../../../../shared/fork/composer-mentions/model-mention-ranking'

const projectedEntries = new WeakMap<AgentPickerEntry, AgentPickerModel[]>()

function projectedModels(entry: AgentPickerEntry): readonly AgentPickerModel[] {
  let models = projectedEntries.get(entry)
  if (!models) {
    models = agentPickerModels(entry, 'chat')
    projectedEntries.set(entry, models)
  }
  return models
}

export function forkModelMentionCandidates(args: {
  mode: ForkModelBrowseMode
  activeAgent: AgentType
  sessionOptionsSnapshot: readonly SessionOptionDescriptor[]
  crossProviderEntries: readonly AgentPickerEntry[]
  crossProviderInitialized: boolean
  pickedTargetAgent?: string
  pickedTargetModel?: string
}): ForkModelMentionCandidate[] {
  const {
    mode,
    activeAgent,
    sessionOptionsSnapshot,
    crossProviderEntries,
    crossProviderInitialized,
    pickedTargetAgent,
    pickedTargetModel
  } = args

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
      const visibleRows = forkModelPickerRows(
        entry.agent,
        projectedModels(entry),
        currentForEntry,
        mode
      )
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
    const visibleChoices = forkModelPickerRows(
      activeAgent,
      liveModelRow.kind.choices,
      liveCurrentModel,
      mode
    )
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

  return list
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
