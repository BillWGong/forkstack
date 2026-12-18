import { RequestError } from '@octokit/request-error'
import { beforeEach, expect, it, vi } from 'vite-plus/test'

import { deleteBranchAtOid, fetchExtrasPr } from '../src/extras-github.ts'
import {
  addExtrasFork,
  getExtrasPr,
  listExtrasForks,
  recordMergedPr,
  setExtrasFeature
} from '../src/extras-settings.ts'
import { processExtrasPr } from '../src/extras.ts'
import { sqlite } from './extras-db.ts'

vi.mock('void/db', () => import('./extras-db.ts'))
vi.mock('void/queues', () => ({ queues: {} }))
vi.mock('../src/account.ts', () => ({ readGithubToken: () => Promise.resolve('token') }))
vi.mock(import('../src/extras-github.ts'), async original => ({
  ...(await original()),
  fetchExtrasPr: vi.fn<typeof fetchExtrasPr>(),
  deleteBranchAtOid: vi.fn<typeof deleteBranchAtOid>()
}))

const headRef = {
  target: { oid: 'tip' },
  associatedPullRequests: { totalCount: 0 },
  branchProtectionRule: null,
  rules: { pageInfo: { hasNextPage: false }, nodes: [] }
}
const repo = {
  id: 'repo',
  nameWithOwner: 'me/repo',
  viewerPermission: 'WRITE',
  defaultBranchRef: { name: 'main' },
  pullRequests: { totalCount: 0 },
  headRef
}

function snapshot() {
  return {
    state: 'MERGED' as const,
    mergedAt: new Date().toISOString(),
    headRefName: 'feature',
    headRepository: repo,
    timelineItems: {
      pageInfo: { hasPreviousPage: false, hasNextPage: false },
      nodes: [
        { kind: 'PullRequestCommit' as const, commit: { oid: 'tip' } },
        { kind: 'MergedEvent' as const }
      ]
    }
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  await addExtrasFork('user', 'me/repo')
  const [initial] = await listExtrasForks('user')
  await setExtrasFeature(initial, 'deleteMergedBranch', true)
  const [fork] = await listExtrasForks('user')
  await recordMergedPr(fork, { prId: 'PR_1', headRef: 'feature', mergedAt: new Date() })
  vi.mocked(fetchExtrasPr).mockResolvedValue(snapshot())
})

it('deletes the exact merge head only once across repeated deliveries', async () => {
  await processExtrasPr('user', 'PR_1')
  await processExtrasPr('user', 'PR_1')
  expect(deleteBranchAtOid).toHaveBeenCalledExactlyOnceWith('token', 'repo', 'feature', 'tip')
})

it('skips queued cleanup after the switch is turned off', async () => {
  const [fork] = await listExtrasForks('user')
  await setExtrasFeature(fork, 'deleteMergedBranch', false)
  await processExtrasPr('user', 'PR_1')
  expect(fetchExtrasPr).not.toHaveBeenCalled()
})

it('rechecks pending cleanup when the switch is turned off during GitHub reads', async () => {
  vi.mocked(fetchExtrasPr).mockImplementationOnce(async () => {
    const [fork] = await listExtrasForks('user')
    await setExtrasFeature(fork, 'deleteMergedBranch', false)
    return snapshot()
  })
  await processExtrasPr('user', 'PR_1')
  expect(deleteBranchAtOid).not.toHaveBeenCalled()
})

it.each([
  ['a new push', { headRef: { ...headRef, target: { oid: 'new' } } }],
  ['a missing ref', { headRef: null }],
  ['a protected branch', { headRef: { ...headRef, branchProtectionRule: { id: 'rule' } } }],
  [
    'incomplete rules',
    { headRef: { ...headRef, rules: { pageInfo: { hasNextPage: true }, nodes: [] } } }
  ],
  ['another open head PR', { headRef: { ...headRef, associatedPullRequests: { totalCount: 1 } } }],
  ['another open base PR', { pullRequests: { totalCount: 1 } }],
  ['a different fork', { nameWithOwner: 'other/repo' }],
  ['the default branch', { defaultBranchRef: { name: 'feature' } }]
] as const)('keeps the branch after %s', async (_name, override) => {
  vi.mocked(fetchExtrasPr).mockResolvedValueOnce({
    ...snapshot(),
    headRepository: { ...repo, ...override }
  })
  await processExtrasPr('user', 'PR_1')
  expect(deleteBranchAtOid).not.toHaveBeenCalled()
  expect((await getExtrasPr('user', 'PR_1'))?.branchHandledAt).toBeInstanceOf(Date)
})

it('requires both a merged PR and a provable merge head', async () => {
  const pr = snapshot()
  vi.mocked(fetchExtrasPr).mockResolvedValueOnce({
    ...pr,
    timelineItems: { ...pr.timelineItems, nodes: [] }
  })
  await processExtrasPr('user', 'PR_1')
  expect(deleteBranchAtOid).not.toHaveBeenCalled()
})

it('keeps a closed PR branch', async () => {
  vi.mocked(fetchExtrasPr).mockResolvedValueOnce({ ...snapshot(), state: 'CLOSED', mergedAt: null })
  await processExtrasPr('user', 'PR_1')
  expect(deleteBranchAtOid).not.toHaveBeenCalled()
})

it('treats a lost ref race as final', async () => {
  vi.mocked(deleteBranchAtOid).mockRejectedValueOnce(
    new RequestError('ref changed', 422, {
      request: { method: 'POST', url: 'https://api.github.com/graphql', headers: {} }
    })
  )
  await processExtrasPr('user', 'PR_1')
  expect((await getExtrasPr('user', 'PR_1'))?.branchHandledAt).toBeInstanceOf(Date)
})

it('deletes a merged branch in a stack without waiting for a restack', async () => {
  sqlite
    .prepare(`INSERT INTO stack (id, userId, baseRepo, headRepo, createdAt)
    VALUES ('stack', 'user', 'upstream/repo', 'me/repo', 0)`)
    .run()
  sqlite.exec(
    `INSERT INTO stack_pr (prId, stackId, position) VALUES ('PR_1', 'stack', 0), ('PR_2', 'stack', 1)`
  )

  await processExtrasPr('user', 'PR_1')
  expect(deleteBranchAtOid).toHaveBeenCalledExactlyOnceWith('token', 'repo', 'feature', 'tip')
})
