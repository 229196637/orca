import { describe, expect, it, vi } from 'vitest'
import { isForkUpdaterDisabled } from './index'

describe('fork updater guard', () => {
  it('blocks official updates to a fork even if the portable build marker is missing', () => {
    expect(isForkUpdaterDisabled('1.4.214-fork.6')).toBe(true)
  })

  it('blocks official updates to a portable build with a custom version', () => {
    vi.stubGlobal('ORCA_FORK_PORTABLE_BUILD', true)
    try {
      expect(isForkUpdaterDisabled('1.4.214-custom.1')).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps upstream releases eligible for updates', () => {
    expect(isForkUpdaterDisabled('1.4.214')).toBe(false)
    expect(isForkUpdaterDisabled('1.4.214-rc.1+build-fork.6')).toBe(false)
  })
})
