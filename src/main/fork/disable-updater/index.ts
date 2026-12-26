declare const ORCA_FORK_PORTABLE_BUILD: boolean | undefined

export function isForkUpdaterDisabled(version: string): boolean {
  return (
    (typeof ORCA_FORK_PORTABLE_BUILD === 'boolean' && ORCA_FORK_PORTABLE_BUILD) ||
    /^[^+-]+-fork(?:[.+]|$)/.test(version)
  )
}
