import type { PullRequest } from '@forkstack/core/discovery'
import { expect, it, vi } from 'vite-plus/test'

import { findLinkCandidates } from '../src/stack-link.ts'
import type { StoredStack } from '../src/stack.ts'

function pr(number: number, state: PullRequest['state'] = 'OPEN'): PullRequest {
  return { id: `PR_${number}`, number, state } as PullRequest
}

function saved(id: string, prs: PullRequest[]): StoredStack {
  return {
    id,
    userId: 'author',
    prs: prs.map(pr => ({ id: pr.id, commentId: `comment-${pr.number}` })),
    repo: { baseRepo: 'upstream/repo', headRepo: 'author/repo' },
    archivedAt: null
  }
}

// What GitHub answers for the saved PRs, merged ones included.
const github = vi.hoisted(() => ({ prs: [] as PullRequest[] }))

vi.mock('void/env', () => ({ env: { GITHUB_BOT_TOKEN: 'bot' } }))
vi.mock('void/kv', () => ({ kv: { map: () => ({}) } }))
vi.mock('../src/extras-settings.ts', () => ({
  keepBranchesForRecovery: vi.fn<(userId: string, prIds: string[]) => Promise<void>>(() =>
    Promise.resolve()
  )
}))
vi.mock('../src/push-hook.ts', () => ({}))
vi.mock('../src/stack-markers.ts', () => ({}))
vi.mock('../src/stack.ts', () => ({}))
vi.mock('../src/github.ts', () => ({
  fetchPrs: (_token: string, ids: string[]) =>
    Promise.resolve(github.prs.filter(pr => ids.includes(pr.id)))
}))

it('offers new stacks, and updates for saved stacks whose PRs changed on GitHub', async () => {
  // The search only finds open PRs, so a stack whose bottom PR merged shows without it.
  github.prs = [pr(1), pr(2), pr(5, 'MERGED'), pr(6), pr(7)]
  const grown = [pr(1), pr(2), pr(3)]
  const unchanged = [pr(6), pr(7)]
  const unsaved = [pr(8), pr(9)]

  const candidates = await findLinkCandidates(
    'token',
    [grown, unchanged, unsaved],
    [saved('grown', [pr(1), pr(2)]), saved('merged', [pr(5), pr(6), pr(7)])]
  )

  expect(candidates).toEqual([
    {
      prs: grown,
      update: {
        stackId: 'grown',
        prIds: ['PR_1', 'PR_2', 'PR_3'],
        layers: [
          { pr: pr(1), change: 'kept' },
          { pr: pr(2), change: 'kept' },
          { pr: pr(3), change: 'added' }
        ]
      }
    },
    { prs: unsaved, update: null }
  ])
})
