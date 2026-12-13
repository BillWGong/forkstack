import { extrasForkTable, extrasPrTable } from '@schema'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import {
  addExtrasFork,
  getExtrasPr,
  listExtrasForks,
  setExtrasFeature
} from '../src/extras-settings.ts'
import { scanExtrasMergedPrs } from '../src/extras.ts'

// The scan and the storage both run against a real SQLite database, so empty writes and column types are exercised.
const database = vi.hoisted(() => ({ current: null as any }))
const sent = vi.hoisted(() => ({ items: [] as unknown[] }))

vi.mock('void/db', async () => {
  const { eq, and, asc, inArray, or, isNull } = await import('drizzle-orm')
  return {
    and,
    asc,
    eq,
    inArray,
    isNull,
    or,
    db: new Proxy(
      {},
      {
        get(_target, property) {
          return database.current[property]
        }
      }
    )
  }
})

vi.mock('void/queues', () => ({
  queues: {
    'extras-scan': { send: () => Promise.resolve() },
    'extras-pr': {
      send: (message: unknown) => {
        sent.items.push(message)
        return Promise.resolve()
      }
    }
  }
}))

vi.mock('../src/account.ts', () => ({ readGithubToken: () => Promise.resolve('token') }))

const MERGED_AT = new Date(Date.now() + 60 * 60 * 1000).toISOString()

vi.mock('../src/extras-github.ts', () => ({
  searchMergedPrs: () =>
    Promise.resolve({
      issueCount: 1,
      prs: [{ id: 'PR_1', headRef: 'feature', fork: 'me/repo', mergedAt: MERGED_AT }],
      hasNextPage: false,
      endCursor: null
    }),
  compareDefaultBranch: () => Promise.resolve(null),
  deleteBranchAtOid: () => Promise.resolve(),
  fastForwardBranch: () => Promise.resolve(),
  fetchExtrasPr: () => Promise.resolve(null),
  isRefUpdateRejected: () => false
}))

vi.mock('../src/github.ts', () => ({ fetchPrs: () => Promise.resolve([]) }))
vi.mock('../src/stack.ts', () => ({ getStack: () => Promise.resolve(null) }))

beforeEach(() => {
  const sqlite = new Database(':memory:')
  sqlite.exec(`
    CREATE TABLE extras_fork (
      userId text NOT NULL,
      fork text NOT NULL,
      deleteMergedBranch integer DEFAULT false NOT NULL,
      syncDefaultBranch integer DEFAULT false NOT NULL,
      deleteEnabledAt integer,
      syncEnabledAt integer,
      mergedScanAt integer,
      createdAt integer NOT NULL,
      PRIMARY KEY(userId, fork)
    );
    CREATE TABLE extras_pr (
      userId text NOT NULL,
      prId text NOT NULL,
      fork text NOT NULL,
      headRef text NOT NULL,
      headOid text,
      mergedAt integer NOT NULL,
      branchHandledAt integer,
      defaultHandledAt integer,
      createdAt integer NOT NULL,
      PRIMARY KEY(userId, prId)
    );
  `)
  database.current = drizzle(sqlite)
  sent.items = []
})

afterEach(() => {
  database.current?.$client?.close()
  database.current = null
})

it('scans, records and dispatches when both features are enabled for a fork', async () => {
  await addExtrasFork('user', 'me/repo')
  const [fork] = await listExtrasForks('user')
  await setExtrasFeature(fork, 'deleteMergedBranch', true)
  await setExtrasFeature(fork, 'syncDefaultBranch', true)

  await expect(scanExtrasMergedPrs('user')).resolves.toBeUndefined()

  expect(sent.items).toEqual([{ userId: 'user', prId: 'PR_1' }])
  const row = await getExtrasPr('user', 'PR_1')
  expect(row).toMatchObject({ fork: 'me/repo', headRef: 'feature' })
  expect(row?.branchHandledAt).toBeNull()
  expect(row?.defaultHandledAt).toBeNull()
  expect(await database.current.select().from(extrasPrTable)).toHaveLength(1)
  const [configured] = await database.current.select().from(extrasForkTable)
  expect(configured.mergedScanAt).toBeInstanceOf(Date)
})
