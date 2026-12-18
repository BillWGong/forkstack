import { GraphqlResponseError } from '@octokit/graphql'
import { RequestError } from '@octokit/request-error'
import { beforeEach, expect, it, vi } from 'vite-plus/test'

import { fetchExtrasPr } from '../src/extras-github.ts'
import {
  addExtrasFork,
  getExtrasPr,
  listExtrasForks,
  recordMergedPr,
  setExtrasFeature
} from '../src/extras-settings.ts'
import { processExtrasPr } from '../src/extras.ts'
import { updateRefs } from '../src/git.ts'
import { sqlite } from './extras-db.ts'

vi.mock('void/db', () => import('./extras-db.ts'))
vi.mock('void/queues', () => ({ queues: {} }))
vi.mock('../src/account.ts', () => ({ readGithubToken: () => Promise.resolve('token') }))
vi.mock(import('../src/extras-github.ts'), async original => ({
  ...(await original()),
  fetchExtrasPr: vi.fn<typeof fetchExtrasPr>()
}))

vi.mock('../src/git.ts', () => ({ updateRefs: vi.fn<typeof updateRefs>() }))

const deletion = [{ ref: 'feature', beforeOid: 'tip', afterOid: '0'.repeat(40) }]
const sync = [{ ref: 'main', beforeOid: 'fork', afterOid: 'upstream' }]
const headRef = {
  name: 'feature',
  target: { oid: 'tip' },
  associatedPullRequests: { totalCount: 0 },
  branchProtectionRule: null,
  rules: { totalCount: 0 }
}
const repo = {
  id: 'repo',
  nameWithOwner: 'me/repo',
  viewerPermission: 'WRITE',
  defaultBranchRef: { name: 'main', target: { oid: 'fork' } },
  pullRequests: { totalCount: 0 }
}

function snapshot() {
  return {
    merged: true,
    isCrossRepository: true,
    headRef,
    headRefOid: 'tip',
    headRepository: repo,
    baseRepository: {
      defaultBranchRef: { name: 'trunk', target: { oid: 'upstream' } }
    }
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  await addExtrasFork('user', 'me/repo')
  const [initial] = await listExtrasForks('user')
  await setExtrasFeature(initial, 'deleteMergedBranch', true)
  const [fork] = await listExtrasForks('user')
  await recordMergedPr(fork, {
    prId: 'PR_1',
    headRef: 'feature',
    headOid: 'tip',
    mergedAt: new Date()
  })
  vi.mocked(fetchExtrasPr).mockResolvedValue(snapshot())
})

it('deletes the exact merge head only once across repeated deliveries', async () => {
  await processExtrasPr('user', 'PR_1')
  await processExtrasPr('user', 'PR_1')
  expect(updateRefs).toHaveBeenCalledExactlyOnceWith('token', 'repo', deletion)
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
  expect(updateRefs).not.toHaveBeenCalled()
})

it.each([
  ['a new push', { headRef: { ...headRef, target: { oid: 'new' } } }],
  ['a missing ref', { headRef: null }],
  ['a protected branch', { headRef: { ...headRef, branchProtectionRule: { id: 'rule' } } }],
  ['incomplete rules', { headRef: { ...headRef, rules: null } }],
  ['active rules', { headRef: { ...headRef, rules: { totalCount: 2 } } }],
  ['a renamed branch', { headRef: { ...headRef, name: 'different' } }],
  ['another open head PR', { headRef: { ...headRef, associatedPullRequests: { totalCount: 1 } } }],
  ['another open base PR', { headRepository: { ...repo, pullRequests: { totalCount: 1 } } }],
  ['a different fork', { headRepository: { ...repo, nameWithOwner: 'other/repo' } }],
  [
    'the default branch',
    { headRepository: { ...repo, defaultBranchRef: { ...repo.defaultBranchRef, name: 'feature' } } }
  ],
  ['an unavailable PR head', { headRefOid: '' }],
  ['a closed PR', { merged: false }],
  [
    'a change to both heads since discovery',
    { headRefOid: 'moved', headRef: { ...headRef, target: { oid: 'moved' } } }
  ]
] as const)('keeps the branch after %s', async (_name, override) => {
  vi.mocked(fetchExtrasPr).mockResolvedValueOnce({ ...snapshot(), ...override })
  await processExtrasPr('user', 'PR_1')
  expect(updateRefs).not.toHaveBeenCalled()
  expect((await getExtrasPr('user', 'PR_1'))?.branchHandledAt).toBeInstanceOf(Date)
})

it('checks the PR head for rows recorded before scans stored the SHA', async () => {
  sqlite.exec("UPDATE extras_pr SET headOid = NULL WHERE prId = 'PR_1'")
  await processExtrasPr('user', 'PR_1')
  expect(updateRefs).toHaveBeenCalledExactlyOnceWith('token', 'repo', deletion)
})

it('treats a lost ref race as final', async () => {
  vi.mocked(updateRefs).mockRejectedValueOnce(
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
  expect(updateRefs).toHaveBeenCalledExactlyOnceWith('token', 'repo', deletion)
})

async function enableSync() {
  const [fork] = await listExtrasForks('user')
  await setExtrasFeature(fork, 'syncDefaultBranch', true)
  const [both] = await listExtrasForks('user')
  await recordMergedPr(both, {
    prId: 'PR_2',
    headRef: 'feature',
    headOid: 'tip',
    mergedAt: new Date()
  })
  return both
}

it('syncs the fork default branch independently of cleanup', async () => {
  const both = await enableSync()
  await setExtrasFeature(both, 'deleteMergedBranch', false)
  await processExtrasPr('user', 'PR_2')
  expect(fetchExtrasPr).toHaveBeenCalledWith('token', 'PR_2', 'feature', false)
  expect(updateRefs).toHaveBeenCalledExactlyOnceWith('token', 'repo', sync)
})

it('rechecks sync before updating the ref', async () => {
  const both = await enableSync()
  vi.mocked(fetchExtrasPr).mockImplementationOnce(async () => {
    await setExtrasFeature(both, 'syncDefaultBranch', false)
    return snapshot()
  })
  await processExtrasPr('user', 'PR_2')
  expect(updateRefs).toHaveBeenCalledExactlyOnceWith('token', 'repo', deletion)
})

it('accepts a non-fast-forward rejection without retrying or blocking branch cleanup', async () => {
  await enableSync()
  vi.mocked(updateRefs).mockRejectedValueOnce(
    new GraphqlResponseError(
      { method: 'POST', url: 'https://api.github.com/graphql', headers: {} },
      {},
      {
        data: null,
        errors: [
          {
            type: 'VALIDATION',
            message: 'Not a fast-forward update',
            path: ['updateRefs'],
            locations: [{ line: 1, column: 1 }],
            extensions: {}
          }
        ]
      }
    )
  )
  await processExtrasPr('user', 'PR_2')
  await processExtrasPr('user', 'PR_2')
  expect(updateRefs).toHaveBeenCalledTimes(2)
  expect(updateRefs).toHaveBeenNthCalledWith(1, 'token', 'repo', sync)
  expect(updateRefs).toHaveBeenNthCalledWith(2, 'token', 'repo', deletion)
})

it.each([
  ['the fork is current', { baseRepository: { defaultBranchRef: repo.defaultBranchRef } }],
  ['the PR is within one repository', { isCrossRepository: false }],
  ['the upstream default branch is missing', { baseRepository: { defaultBranchRef: null } }]
] as const)('skips sync but still cleans up when %s', async (_name, override) => {
  await enableSync()
  vi.mocked(fetchExtrasPr).mockResolvedValueOnce({ ...snapshot(), ...override })
  await processExtrasPr('user', 'PR_2')
  expect(updateRefs).toHaveBeenCalledExactlyOnceWith('token', 'repo', deletion)
  expect((await getExtrasPr('user', 'PR_2'))?.defaultHandledAt).toBeInstanceOf(Date)
})

it('honors a switch-off between the two writes', async () => {
  const both = await enableSync()
  vi.mocked(updateRefs).mockImplementationOnce(async () => {
    await setExtrasFeature(both, 'deleteMergedBranch', false)
  })
  await processExtrasPr('user', 'PR_2')
  expect(updateRefs).toHaveBeenCalledExactlyOnceWith('token', 'repo', sync)
})

it('never repeats a successful sync if branch deletion needs a retry', async () => {
  await enableSync()
  vi.mocked(updateRefs)
    .mockImplementationOnce(() => Promise.resolve())
    .mockRejectedValueOnce(new Error('network error'))
  await expect(processExtrasPr('user', 'PR_2')).rejects.toThrow('network error')
  await processExtrasPr('user', 'PR_2')
  expect(updateRefs).toHaveBeenCalledTimes(3)
  expect(updateRefs).toHaveBeenNthCalledWith(1, 'token', 'repo', sync)
  expect(updateRefs).toHaveBeenNthCalledWith(2, 'token', 'repo', deletion)
  expect(updateRefs).toHaveBeenNthCalledWith(3, 'token', 'repo', deletion)
})
