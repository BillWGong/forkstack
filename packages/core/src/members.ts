import type { PullRequest } from './discovery.ts'

// The PRs a saved stack has once GitHub shows `found` as that stack, bottom to top.
// GitHub's search only finds open PRs, so merged PRs, which a stack keeps until every PR merged, stay at the bottom where they merged.
export function nextMembers(saved: PullRequest[], found: PullRequest[]): PullRequest[] {
  const foundIds = new Set(found.map(pr => pr.id))
  const merged = saved.filter(pr => pr.state === 'MERGED' && !foundIds.has(pr.id))
  return [...merged, ...found]
}

export interface LayerChange {
  pr: PullRequest
  change: 'added' | 'removed' | 'kept'
}

// Every PR of the stack before and after an update, bottom to top, so a page can show what changes.
export function diffMembers(before: PullRequest[], after: PullRequest[]): LayerChange[] {
  const beforeIds = new Set(before.map(pr => pr.id))
  const afterIds = new Set(after.map(pr => pr.id))
  const layers: LayerChange[] = after.map(pr => ({
    pr,
    change: beforeIds.has(pr.id) ? 'kept' : 'added'
  }))

  // A removed PR goes right above the PR it used to sit on.
  for (const [index, pr] of before.entries()) {
    if (afterIds.has(pr.id)) {
      continue
    }
    const below = layers.findIndex(layer => layer.pr.id === before.at(index - 1)?.id)
    layers.splice(index === 0 ? 0 : below + 1, 0, { pr, change: 'removed' })
  }
  return layers
}
