import { memo, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { buildHarnessSwitcherChatEntries } from '@/components/native-chat/session/options/controls/native-chat-harness-switcher-options'
import type { NativeChatHarnessSwitchControl } from '@/components/native-chat/session/options/structured/use-native-chat-harness-switch'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { listAgentPickerEntries } from '../../../../shared/agent-launch/picker/agent-launch-picker-listing'
import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface
} from '../../../../shared/native-chat/input/native-chat-session-options'
import type { ForkModelMentionCandidate } from '../../../../shared/fork/composer-mentions/model-mention-ranking'
import type { ForkModelBrowseMode } from '../../../../shared/fork/composer-mentions/model-mention-sections'
import {
  ForkCrossProviderModelProbe,
  type ForkCrossProviderModelSnapshot
} from './ForkCrossProviderModelProbe'
import { forkModelMentionCandidates } from './model-mention-candidates'
import { useForkPtySessionOptions } from './fork-pty-session-options'
import { registerForkModelLabels } from './session-mention-registry'

export type ForkModelMentionSnapshot = {
  mode: ForkModelBrowseMode
  candidates: readonly ForkModelMentionCandidate[]
  surface: SessionOptionsSurface | null
  loading: boolean
}

export type ForkModelMentionSourceProps = {
  terminalTabId: string
  agent: AgentType
  mode: ForkModelBrowseMode
  optionsSurface?: SessionOptionsSurface
  liveOptions?: readonly SessionOptionDescriptor[]
  harnessSwitch?: NativeChatHarnessSwitchControl | null
  onSnapshot: (snapshot: ForkModelMentionSnapshot | null) => void
}

const DEMAND_TTL_MS = 30_000
const lastCatalogDemand = new WeakMap<() => void, number>()

export const ForkModelMentionSource = memo(function ForkModelMentionSource({
  terminalTabId,
  agent,
  mode,
  optionsSurface,
  liveOptions,
  harnessSwitch,
  onSnapshot
}: ForkModelMentionSourceProps): React.JSX.Element | null {
  const pty = useForkPtySessionOptions(terminalTabId, optionsSurface === undefined)
  const surface = optionsSurface ?? pty.surface
  const options = liveOptions ?? pty.snapshot
  const demand = surface?.demandModelCatalog
  useEffect(() => {
    if (demand && Date.now() - (lastCatalogDemand.get(demand) ?? 0) >= DEMAND_TTL_MS) {
      lastCatalogDemand.set(demand, Date.now())
      demand()
    }
  }, [demand])

  const [cross, setCross] = useState<ForkCrossProviderModelSnapshot>()
  const activeAgent = harnessSwitch?.activeAgent ?? agent
  const selectedAgent = harnessSwitch?.selectedAgent ?? agent
  const inventory = harnessSwitch ? cross?.entries : undefined
  const rail = useMemo(() => {
    if (!inventory?.length) {
      return []
    }
    const liveModel = options.find((option) => option.id === 'model')
    const effort = options.find((option) => option.id === 'effort')
    const liveEffort =
      effort?.kind.type === 'select' && effort.valueSource !== 'unknown'
        ? effort.kind.currentValue
        : undefined
    const entries = buildHarnessSwitcherChatEntries(
      inventory,
      activeAgent,
      selectedAgent,
      liveEffort,
      liveModel,
      options
    )
    return listAgentPickerEntries(entries, '', [activeAgent, selectedAgent].filter(isTuiAgent))
  }, [activeAgent, inventory, options, selectedAgent])

  const pickedAgent = harnessSwitch?.pickedTargetSelection?.agent
  const pickedModel = harnessSwitch?.pickedTargetSelection?.options?.model
  const loading = Boolean(harnessSwitch && (!cross || cross.loading))
  const initialized = Boolean(harnessSwitch && cross && !cross.loading)
  const candidates = useMemo(
    () =>
      forkModelMentionCandidates({
        mode,
        activeAgent: agent,
        sessionOptionsSnapshot: options,
        crossProviderEntries: rail,
        crossProviderInitialized: initialized,
        pickedTargetAgent: pickedAgent,
        pickedTargetModel: pickedModel
      }),
    [agent, initialized, mode, options, pickedAgent, pickedModel, rail]
  )

  useLayoutEffect(() => {
    onSnapshot({ mode, candidates, surface, loading })
    registerForkModelLabels(candidates.map((item) => item.label))
  }, [candidates, loading, mode, onSnapshot, surface])
  useLayoutEffect(() => () => onSnapshot(null), [onSnapshot])

  return harnessSwitch ? (
    <ForkCrossProviderModelProbe harnessSwitch={harnessSwitch} onSnapshot={setCross} />
  ) : null
})
