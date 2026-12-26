import { memo, useLayoutEffect, useMemo, useState, useEffect } from 'react'
import {
  useHarnessSwitcherEntries,
  type HarnessSwitchSource
} from '@/components/native-chat/session/options/controls/use-harness-switcher-entries'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { NativeChatHarnessSwitchControl } from '@/components/native-chat/session/options/structured/use-native-chat-harness-switch'

export type ForkCrossProviderModelSnapshot = {
  entries: AgentPickerEntry[]
  loading: boolean
}

const CATALOG_TTL_MS = 20_000
type CatalogCacheEntry = {
  snapshot: ForkCrossProviderModelSnapshot
  settings: unknown
  environment: unknown
  expiresAt: number
}
const catalogCache = new Map<string, CatalogCacheEntry>()

const LiveCatalogProbe = memo(function LiveCatalogProbe({
  source,
  onSnapshot
}: {
  source: HarnessSwitchSource
  onSnapshot: (snapshot: ForkCrossProviderModelSnapshot) => void
}): null {
  const { entries, loadingAgents } = useHarnessSwitcherEntries(source, undefined)
  const loading = loadingAgents > 0 || entries.some((entry) => entry.catalogRead === 'pending')
  useLayoutEffect(() => {
    onSnapshot({ entries, loading })
  }, [entries, loading, onSnapshot])
  return null
})

export const ForkCrossProviderModelProbe = memo(function ForkCrossProviderModelProbe({
  harnessSwitch,
  onSnapshot
}: {
  harnessSwitch: NativeChatHarnessSwitchControl
  onSnapshot: (snapshot: ForkCrossProviderModelSnapshot) => void
}): React.JSX.Element | null {
  const { activeAgent, selectedAgent, target, unavailable, worktreeId, entries } = harnessSwitch
  const environmentId = target?.kind === 'environment' ? target.environmentId : null
  const environment = useAppStoreKey('runtimeEnvironments', (environments) =>
    environmentId ? environments.find((entry) => entry.id === environmentId) : undefined
  )
  const settings = useAppStoreKey('settings')
  const profileId = useAppStoreKey('activeOrcaProfileId')
  const source = useMemo<HarnessSwitchSource>(
    () => ({
      activeAgent,
      selectedAgent,
      target: environmentId ? { kind: 'environment', environmentId } : undefined,
      unavailable,
      worktreeId
    }),
    [activeAgent, environmentId, selectedAgent, unavailable, worktreeId]
  )
  const key = JSON.stringify([
    profileId,
    environmentId,
    worktreeId,
    activeAgent,
    selectedAgent,
    Boolean(unavailable)
  ])
  const fresh = useMemo(() => {
    const cached = catalogCache.get(key)
    return cached && cached.settings === settings && cached.environment === environment
      ? cached
      : null
  }, [environment, key, settings])
  const [expired, setExpired] = useState<CatalogCacheEntry | null>(null)
  const useCache = fresh !== null && fresh !== expired

  useLayoutEffect(() => {
    if (entries) {
      onSnapshot({ entries, loading: false })
    } else if (useCache) {
      onSnapshot(fresh.snapshot)
    }
  }, [entries, fresh, onSnapshot, useCache])
  useEffect(() => {
    if (!useCache || entries) {
      return
    }
    const timer = setTimeout(() => setExpired(fresh), Math.max(0, fresh.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [entries, fresh, useCache])

  const publish = useMemo(
    () => (snapshot: ForkCrossProviderModelSnapshot) => {
      if (
        !snapshot.loading &&
        snapshot.entries.length > 0 &&
        snapshot.entries.every(
          (entry) => entry.catalogRead === 'settled' || entry.catalogRead === 'unsupported'
        )
      ) {
        catalogCache.delete(key)
        const cached = {
          snapshot,
          settings,
          environment,
          expiresAt: Date.now() + CATALOG_TTL_MS
        }
        catalogCache.set(key, cached)
        setTimeout(() => {
          if (catalogCache.get(key) === cached) {
            catalogCache.delete(key)
          }
        }, CATALOG_TTL_MS)
        const first = catalogCache.keys().next().value
        if (catalogCache.size > 16 && first !== undefined) {
          catalogCache.delete(first)
        }
      }
      onSnapshot(snapshot)
    },
    [environment, key, onSnapshot, settings]
  )

  return entries || useCache ? null : <LiveCatalogProbe source={source} onSnapshot={publish} />
})
