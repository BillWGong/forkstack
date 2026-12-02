import type { PullRequest } from './discovery.ts'

// The PRs a saved stack has once GitHub shows `found` as that stack, bottom to top.
// GitHub's search only finds open PRs, so merged PRs, which a stack keeps until every PR merged, stay at the bottom where they merged.
export function nextMembers(saved: PullRequest[], found: PullRequest[]): PullRequest[] {
  const foundIds = new Set(found.map(pr => pr.id))
  const merged = saved.filter(pr => pr.state === 'MERGED' && !foundIds.has(pr.id))
  return [...merged, ...found]
}
