import type { PullRequest } from '@forkstack/core/discovery'
import type { LayerChange } from '@forkstack/core/members'

// Kept apart from the server code, since the "Find stacks" page shows these PRs too.
/** The PRs a stack has after an update, bottom to top. */
export function membersAfter(update: { layers: LayerChange[] }): PullRequest[] {
  return update.layers.filter(layer => layer.change !== 'removed').map(layer => layer.pr)
}
