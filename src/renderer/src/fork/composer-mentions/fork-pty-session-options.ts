import { useCallback, useEffect, useSyncExternalStore } from 'react'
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
const listeners = new Map<string, Set<() => void>>()

function emit(terminalTabId: string): void {
  for (const listener of listeners.get(terminalTabId) ?? []) {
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
    emit(terminalTabId)
  }, [snapshot, surface, terminalTabId])

  useEffect(
    () => () => {
      if (entries.delete(terminalTabId)) {
        emit(terminalTabId)
      }
    },
    [terminalTabId]
  )
}

export function useForkPtySessionOptions(
  terminalTabId: string,
  enabled: boolean
): ForkPtySessionOptionsEntry {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!enabled) {
        return () => {}
      }
      const bucket = listeners.get(terminalTabId) ?? new Set()
      listeners.set(terminalTabId, bucket)
      bucket.add(onStoreChange)
      return () => {
        bucket.delete(onStoreChange)
        if (bucket.size === 0) {
          listeners.delete(terminalTabId)
        }
      }
    },
    [enabled, terminalTabId]
  )
  const snapshot = useCallback(
    () => (enabled ? (entries.get(terminalTabId) ?? EMPTY_ENTRY) : EMPTY_ENTRY),
    [enabled, terminalTabId]
  )
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY_ENTRY)
}
