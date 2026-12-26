import { useEffect, useSyncExternalStore } from 'react'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface
} from '../../../../shared/native-chat/input/native-chat-session-options'

export type ForkPtySessionOptionsEntry = {
  surface: SessionOptionsSurface | null
  snapshot: readonly SessionOptionDescriptor[]
}

const EMPTY_ENTRY: ForkPtySessionOptionsEntry = { surface: null, snapshot: [] }
const entries = new Map<string, ForkPtySessionOptionsEntry>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function usePublishForkPtySessionOptions(
  terminalTabId: string,
  surface: SessionOptionsSurface | null,
  snapshot: readonly SessionOptionDescriptor[]
): void {
  useEffect(() => {
    const prev = entries.get(terminalTabId)
    if (prev && prev.surface === surface && prev.snapshot === snapshot) {
      return
    }
    entries.set(terminalTabId, { surface, snapshot })
    emit()
  }, [snapshot, surface, terminalTabId])

  useEffect(
    () => () => {
      if (entries.delete(terminalTabId)) {
        emit()
      }
    },
    [terminalTabId]
  )
}

export function useForkPtySessionOptions(
  terminalTabId: string,
  enabled: boolean
): ForkPtySessionOptionsEntry {
  return useSyncExternalStore(
    (onStoreChange) => {
      if (!enabled) {
        return () => {}
      }
      listeners.add(onStoreChange)
      return () => {
        listeners.delete(onStoreChange)
      }
    },
    () => (enabled ? (entries.get(terminalTabId) ?? EMPTY_ENTRY) : EMPTY_ENTRY),
    () => EMPTY_ENTRY
  )
}
