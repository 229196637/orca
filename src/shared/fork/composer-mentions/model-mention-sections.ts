import { modelPickerSections } from '../../agent-session/options/model-catalog/legacy-agent-models'
import type { ForkMentionScope } from './mention-query-router'
import { parseModelQueryEffort } from './model-mention-ranking'

export type ForkModelBrowseMode = 'browse' | 'expanded' | 'search'

export function forkModelBrowseMode(scope: ForkMentionScope, filter: string): ForkModelBrowseMode {
  if (parseModelQueryEffort(filter).modelQuery.trim()) {
    return 'search'
  }
  return scope === 'model' ? 'expanded' : 'browse'
}

export function forkModelPickerRows<
  T extends Parameters<typeof modelPickerSections>[0]['models'][number]
>(
  agent: string,
  models: readonly T[],
  current: string | undefined,
  mode: ForkModelBrowseMode
): ReturnType<typeof modelPickerSections<T>>['rows'] {
  // The native partition only distinguishes an empty query from a non-empty one.
  const sections = modelPickerSections({
    agent,
    models,
    current,
    query: mode === 'search' ? '*' : '',
    expanded: mode === 'expanded'
  })
  return mode === 'expanded' ? [...sections.rows, ...(sections.legacy?.rows ?? [])] : sections.rows
}
