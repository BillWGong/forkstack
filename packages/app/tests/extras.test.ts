import { readFileSync, readdirSync } from 'node:fs'

import { RequestError } from '@octokit/request-error'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vite-plus/test'

import { searchMergedPrs } from '../src/extras-github.ts'
import {
  addExtrasFork,
  findExtrasFork,
  getExtrasPr,
  listExtrasForks,
  markExtrasHandled,
  recordMergedPr,
  setExtrasFeature
} from '../src/extras-settings.ts'
import { enqueueExtrasScans, scanExtrasMergedPrs } from '../src/extras.ts'

const { sqlite, sendPr, sendScan } = await vi.hoisted(async () => {
  const { default: Database } = await import('better-sqlite3')
  return {
    sqlite: new Database(':memory:'),
    sendPr: vi.fn<(message: { userId: string; prId: string }) => void>(),
    sendScan: vi.fn<(message: { userId: string }) => void>()
  }
})

vi.mock('void/db', async () => {
  const { drizzle } = await import('drizzle-orm/better-sqlite3')
  return { ...(await import('drizzle-orm')), db: drizzle(sqlite) }
})
vi.mock('void/queues', () => ({
  queues: { 'extras-pr': { send: sendPr }, 'extras-scan': { send: sendScan } }
}))
vi.mock('../src/account.ts', () => ({ readGithubToken: () => Promise.resolve('token') }))
vi.mock(import('../src/extras-github.ts'), async original => ({
  ...(await original()),
  searchMergedPrs: vi.fn<typeof searchMergedPrs>()
}))

const enabledAt = new Date('2026-12-13T00:00:00Z')
const merged = { prId: 'PR_1', headRef: 'feature', mergedAt: enabledAt }
const match = {
  id: merged.prId,
  headRef: 'feature',
  fork: 'Me/Repo',
  mergedAt: enabledAt.toISOString()
}
const page = { issueCount: 1, prs: [match], hasNextPage: false, endCursor: null }

beforeAll(() => {
  const dir = new URL('../db/migrations/', import.meta.url)
  for (const file of readdirSync(dir).toSorted()) {
    if (file.endsWith('.sql')) {
      sqlite.exec(readFileSync(new URL(file, dir), 'utf8'))
    }
  }
  sqlite.exec(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES ('user', 'User', 'a@example.org', 1, 0, 0), ('other', 'Other', 'b@example.org', 1, 0, 0)`)
})

beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(enabledAt)
  sqlite.exec('DELETE FROM extras_pr; DELETE FROM extras_fork')
  await addExtrasFork('user', 'me/repo')
})

afterEach(() => {
  vi.useRealTimers()
})
afterAll(() => {
  sqlite.close()
})

async function configureFork() {
  const [fork] = await listExtrasForks('user')
  await setExtrasFeature(fork, 'deleteMergedBranch', true)
  const [configured] = await listExtrasForks('user')
  return configured
}

it('starts disabled, isolates users and forks, and queues one scan per enabled user', async () => {
  await addExtrasFork('other', 'me/repo')
  await addExtrasFork('user', 'me/second')
  await enqueueExtrasScans()
  expect(sendScan).not.toHaveBeenCalled()

  await configureFork()
  const [one, two] = await listExtrasForks('user')
  expect(one.syncEnabledAt).toBeNull()
  expect(two.deleteEnabledAt).toBeNull()
  await setExtrasFeature(two, 'syncDefaultBranch', true)
  await enqueueExtrasScans()
  expect(sendScan).toHaveBeenCalledExactlyOnceWith({ userId: 'user' })
  expect(await findExtrasFork('user', 'ME/REPO')).toMatchObject({ deleteEnabledAt: enabledAt })
  expect(await findExtrasFork('other', 'me/repo')).toMatchObject({ deleteEnabledAt: null })
})

it('leaves both actions pending until one is disabled and preserves the other', async () => {
  const fork = await configureFork()
  await setExtrasFeature(fork, 'syncDefaultBranch', true)
  vi.mocked(searchMergedPrs).mockResolvedValueOnce(page)
  await scanExtrasMergedPrs('user')
  expect(sendPr).toHaveBeenCalledExactlyOnceWith({ userId: 'user', prId: 'PR_1' })
  expect(await getExtrasPr('user', 'PR_1')).toMatchObject({
    fork: 'me/repo',
    headRef: 'feature',
    branchHandledAt: null,
    defaultHandledAt: null
  })
  expect(await getExtrasPr('other', 'PR_1')).toBeUndefined()

  await setExtrasFeature(fork, 'deleteMergedBranch', false)
  expect(await getExtrasPr('user', 'PR_1')).toMatchObject({
    branchHandledAt: enabledAt,
    defaultHandledAt: null
  })
  expect(await findExtrasFork('user', 'me/repo')).toMatchObject({
    deleteEnabledAt: null,
    syncEnabledAt: enabledAt
  })
})

it('pages through results, skipping old merges and unconfigured forks', async () => {
  await configureFork()
  vi.mocked(searchMergedPrs)
    .mockResolvedValueOnce({
      issueCount: 4,
      prs: [
        match,
        { ...match, id: 'OLD', mergedAt: '2025-01-01T00:00:00Z' },
        { ...match, id: 'OTHER', fork: 'other/repo' }
      ],
      hasNextPage: true,
      endCursor: 'cursor-2'
    })
    .mockResolvedValueOnce({ ...page, prs: [{ ...match, id: 'PR_2' }] })

  await scanExtrasMergedPrs('user')
  expect(sendPr.mock.calls).toEqual([
    [{ userId: 'user', prId: 'PR_1' }],
    [{ userId: 'user', prId: 'PR_2' }]
  ])
  expect(await findExtrasFork('user', 'me/repo')).toMatchObject({ mergedScanAt: enabledAt })
  expect(await getExtrasPr('user', 'PR_1')).toMatchObject({
    branchHandledAt: null,
    defaultHandledAt: enabledAt
  })
})

it('retries pending work outside the search window without reopening completed actions', async () => {
  const fork = await configureFork()
  await recordMergedPr(fork, merged)
  vi.mocked(searchMergedPrs)
    .mockResolvedValueOnce({ ...page, prs: [] })
    .mockResolvedValueOnce(page)
  await scanExtrasMergedPrs('user')
  expect(sendPr).toHaveBeenCalledOnce()

  await markExtrasHandled('user', 'PR_1', 'deleteMergedBranch')
  vi.setSystemTime(new Date('2026-12-13T02:00:00Z'))
  await setExtrasFeature(fork, 'syncDefaultBranch', true)
  await scanExtrasMergedPrs('user')
  expect(sendPr).toHaveBeenCalledOnce()
  expect(await getExtrasPr('user', 'PR_1')).toMatchObject({
    branchHandledAt: enabledAt,
    defaultHandledAt: enabledAt
  })
})

it('does not advance a capped scan but still dispatches matches', async () => {
  await configureFork()
  vi.mocked(searchMergedPrs).mockResolvedValueOnce({ ...page, issueCount: 1001 })
  await scanExtrasMergedPrs('user')
  expect(sendPr).toHaveBeenCalledOnce()
  expect(await findExtrasFork('user', 'me/repo')).toMatchObject({ mergedScanAt: null })
})

function githubError(status: number) {
  return new RequestError('GitHub request failed', status, {
    request: { method: 'GET', url: 'https://api.github.com/test', headers: {} }
  })
}

it('retries rate limits without advancing the scan', async () => {
  await configureFork()
  vi.mocked(searchMergedPrs).mockRejectedValueOnce(githubError(429))
  await expect(scanExtrasMergedPrs('user')).rejects.toMatchObject({ status: 429 })
  expect(await findExtrasFork('user', 'me/repo')).toMatchObject({ mergedScanAt: null })
})

it('stops scanning after OAuth revocation without advancing the scan', async () => {
  await configureFork()
  vi.mocked(searchMergedPrs).mockRejectedValueOnce(githubError(401))
  await scanExtrasMergedPrs('user')
  expect(sendPr).not.toHaveBeenCalled()
  expect(await findExtrasFork('user', 'me/repo')).toMatchObject({ mergedScanAt: null })
})
