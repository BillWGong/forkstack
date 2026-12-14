import type { PullRequest } from './discovery.ts'

// GitHub's diff of a PR contains every PR below it, since a fork branch can't be the base of an upstream PR.
// Its `files/<from>..<to>` view leaves out the commits up to `<from>`, so starting at the parent's commits shows only this PR's changes.
export function findReviewUrl(stack: PullRequest[], prId: string): string | null {
  const pr = stack.find(pr => pr.id === prId)
  if (!pr) {
    return null
  }

  const base = findReviewBase(stack, prId)
  return base ? `${pr.url}/files/${base}..${pr.headOid}` : `${pr.url}/files`
}

// Returns the newest commit the PR shares with its parent, which is an older one when the parent got a push since.
// `null` means the whole diff is the PR's own, as for the bottom PR, or after the parent was squash-merged and this PR rebased.
export function findReviewBase(stack: PullRequest[], prId: string): string | null {
  const index = stack.findIndex(pr => pr.id === prId)
  if (index < 1) {
    return null
  }

  const parentCommits = new Set(stack[index - 1].commits)
  return stack[index].commits.findLast(oid => parentCommits.has(oid)) ?? null
}
