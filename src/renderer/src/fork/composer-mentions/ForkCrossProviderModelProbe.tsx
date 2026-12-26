import { useEffect, useMemo } from 'react'
import { useHarnessSwitcherEntries } from '@/components/native-chat/session/options/controls/use-harness-switcher-entries'
import { buildHarnessSwitcherChatEntries } from '@/components/native-chat/session/options/controls/native-chat-harness-switcher-options'
import type { NativeChatHarnessSwitchControl } from '@/components/native-chat/session/options/structured/use-native-chat-harness-switch'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { listAgentPickerEntries } from '../../../../shared/agent-launch/picker/agent-launch-picker-listing'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat/input/native-chat-session-options'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'

export type ForkCrossProviderModelSnapshot = {
  entries: readonly AgentPickerEntry[]
  loading: boolean
  initialized: boolean
}

/** Mounted ONLY while the `@` menu is open with model mentions active so closed composers run zero catalog reads. */
export function ForkCrossProviderModelProbe({
  harnessSwitch,
  liveOptions,
  onSnapshot
}: {
  harnessSwitch: NativeChatHarnessSwitchControl
  liveOptions: readonly SessionOptionDescriptor[]
  onSnapshot: (snapshot: ForkCrossProviderModelSnapshot) => void
}): null {
  const { entries, loadingAgents } = useHarnessSwitcherEntries(harnessSwitch, undefined)
  const liveModel = useMemo(() => liveOptions.find((row) => row.id === 'model'), [liveOptions])
  const liveEffortRow = useMemo(() => liveOptions.find((row) => row.id === 'effort'), [liveOptions])
  const liveEffort =
    liveEffortRow?.kind.type === 'select' && liveEffortRow.valueSource !== 'unknown'
      ? liveEffortRow.kind.currentValue
      : undefined

  // Match NativeChatHarnessSwitcherPopover + AgentLaunchPickerDropdown's exact enabled harness rail.
  const railEntries = useMemo(() => {
    const chatEntries = buildHarnessSwitcherChatEntries(
      entries,
      harnessSwitch.activeAgent,
      harnessSwitch.selectedAgent,
      liveEffort,
      liveModel,
      liveOptions
    )
    const kept = [harnessSwitch.activeAgent, harnessSwitch.selectedAgent].filter(isTuiAgent)
    return listAgentPickerEntries(chatEntries, '', kept)
  }, [
    entries,
    harnessSwitch.activeAgent,
    harnessSwitch.selectedAgent,
    liveEffort,
    liveModel,
    liveOptions
  ])

  const loading = loadingAgents > 0 || railEntries.some((entry) => entry.catalogRead === 'pending')

  useEffect(() => {
    onSnapshot({ entries: railEntries, loading, initialized: true })
  }, [loading, onSnapshot, railEntries])

  return null
}
