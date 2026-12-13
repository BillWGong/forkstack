import { extrasForkTable, extrasPrTable } from '@schema'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  addExtrasFork,
  getExtrasPr,
  listExtrasForks,
  markUnenabledFeaturesHandled,
  recordMergedPr,
  setExtrasFeature
} from '../src/extras-settings.ts'

const database = vi.hoisted(() => ({ current: null as any }))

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
})

afterEach(() => {
  database.current?.$client?.close()
  database.current = null
})

describe('Extras settings storage', () => {
  it('keeps both features off by default and enables them independently', async () => {
    await addExtrasFork('user', 'me/one')
    const [initial] = await listExtrasForks('user')
    expect(initial).toMatchObject({ deleteMergedBranch: false, syncDefaultBranch: false })
    expect(initial.deleteEnabledAt).toBeNull()
    expect(initial.syncEnabledAt).toBeNull()

    await setExtrasFeature(initial, 'deleteMergedBranch', true)
    const [deleteOnly] = await listExtrasForks('user')
    expect(deleteOnly.deleteMergedBranch).toBe(true)
    expect(deleteOnly.syncDefaultBranch).toBe(false)
    expect(deleteOnly.deleteEnabledAt).toBeInstanceOf(Date)
    expect(deleteOnly.syncEnabledAt).toBeNull()

    await setExtrasFeature(deleteOnly, 'syncDefaultBranch', true)
    const [both] = await listExtrasForks('user')
    expect(both.deleteMergedBranch).toBe(true)
    expect(both.syncDefaultBranch).toBe(true)

    await setExtrasFeature(both, 'deleteMergedBranch', false)
    const [syncOnly] = await listExtrasForks('user')
    expect(syncOnly.deleteMergedBranch).toBe(false)
    expect(syncOnly.deleteEnabledAt).toBeNull()
    expect(syncOnly.syncDefaultBranch).toBe(true)
  })

  it('isolates forks and users', async () => {
    await addExtrasFork('user', 'me/one')
    await addExtrasFork('user', 'me/two')
    await addExtrasFork('other', 'me/one')
    const [one, two] = await listExtrasForks('user')
    await setExtrasFeature(one, 'deleteMergedBranch', true)
    await setExtrasFeature(two, 'syncDefaultBranch', true)

    const userForks = await listExtrasForks('user')
    expect(userForks.find(fork => fork.fork === 'me/one')).toMatchObject({
      deleteMergedBranch: true,
      syncDefaultBranch: false
    })
    expect(userForks.find(fork => fork.fork === 'me/two')).toMatchObject({
      deleteMergedBranch: false,
      syncDefaultBranch: true
    })
    const other = await listExtrasForks('other')
    expect(other).toHaveLength(1)
    expect(other[0].deleteMergedBranch).toBe(false)
  })

  it('marks only the disabled feature pending rows as handled', async () => {
    await addExtrasFork('user', 'me/one')
    const [fork] = await listExtrasForks('user')
    await setExtrasFeature(fork, 'deleteMergedBranch', true)
    await setExtrasFeature(fork, 'syncDefaultBranch', true)
    await recordMergedPr({
      userId: 'user',
      prId: 'PR_1',
      fork: 'me/one',
      headRef: 'feature',
      mergedAt: new Date()
    })

    const [enabled] = await listExtrasForks('user')
    await setExtrasFeature(enabled, 'deleteMergedBranch', false)
    const row = await getExtrasPr('user', 'PR_1')
    expect(row?.branchHandledAt).toBeInstanceOf(Date)
    expect(row?.defaultHandledAt).toBeNull()
  })

  it('leaves both actions pending when both features are enabled', async () => {
    await addExtrasFork('user', 'me/one')
    const [fork] = await listExtrasForks('user')
    await setExtrasFeature(fork, 'deleteMergedBranch', true)
    await setExtrasFeature(fork, 'syncDefaultBranch', true)
    await recordMergedPr({
      userId: 'user',
      prId: 'PR_1',
      fork: 'me/one',
      headRef: 'feature',
      mergedAt: new Date()
    })

    await markUnenabledFeaturesHandled('user', 'PR_1', { delete: true, sync: true })

    const row = await getExtrasPr('user', 'PR_1')
    expect(row?.branchHandledAt).toBeNull()
    expect(row?.defaultHandledAt).toBeNull()
  })

  it('inserts a merged PR once for queue idempotency', async () => {
    const input = {
      userId: 'user',
      prId: 'PR_1',
      fork: 'me/one',
      headRef: 'feature',
      mergedAt: new Date()
    }
    await expect(recordMergedPr(input)).resolves.toBe(true)
    await expect(recordMergedPr(input)).resolves.toBe(false)
  })

  it('does not expose one user’s PR record to another', async () => {
    await recordMergedPr({
      userId: 'user',
      prId: 'PR_1',
      fork: 'me/one',
      headRef: 'feature',
      mergedAt: new Date()
    })
    expect(await getExtrasPr('other', 'PR_1')).toBeNull()
    expect(await database.current.select().from(extrasPrTable)).toHaveLength(1)
    expect(await database.current.select().from(extrasForkTable)).toHaveLength(0)
  })
})
