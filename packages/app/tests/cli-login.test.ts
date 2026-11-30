import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { approveLogin, findLogin, startLogin, takeApprovedLogin } from '../src/cli-login.ts'

interface Row {
  id: string
  secretHash: string
  code: string
  userId?: string | null
  expiresAt: Date
  createdAt?: Date
}

type Predicate = (row: Row) => boolean

const { rows, field } = vi.hoisted(() => {
  function field(row: Row, column: { name: string }) {
    return (row as unknown as Record<string, unknown>)[column.name]
  }

  return { rows: new Map<string, Row>(), field }
})

vi.mock('void/db', () => ({
  db: {
    insert: () => ({
      values: (value: Row) => {
        rows.set(value.id, value)
        return Promise.resolve()
      }
    }),
    select: () => ({
      from: () => ({
        where: (predicate: Predicate) => ({
          get: () => Promise.resolve([...rows.values()].find(predicate))
        })
      })
    }),
    update: () => ({
      set: (patch: Partial<Row>) => ({
        where: (predicate: Predicate) => ({
          returning: () => {
            const updated: { id: string }[] = []
            for (const [id, row] of rows) {
              if (predicate(row)) {
                rows.set(id, { ...row, ...patch })
                updated.push({ id })
              }
            }
            return Promise.resolve(updated)
          }
        })
      })
    }),
    delete: () => ({
      where: (predicate: Predicate) => ({
        returning: () => {
          const consumed: { userId: string | null | undefined }[] = []
          for (const [id, row] of rows) {
            if (predicate(row)) {
              consumed.push({ userId: row.userId })
              rows.delete(id)
            }
          }
          return Promise.resolve(consumed)
        }
      })
    })
  },
  and:
    (...predicates: Predicate[]) =>
    (row: Row) =>
      predicates.every(predicate => predicate(row)),
  eq: (column: { name: string }, value: unknown) => (row: Row) => field(row, column) === value,
  isNull: (column: { name: string }) => (row: Row) => {
    const value = field(row, column)
    return value === undefined || value === null
  },
  isNotNull: (column: { name: string }) => (row: Row) => {
    const value = field(row, column)
    return value !== undefined && value !== null
  },
  gt: (column: { name: string }, value: Date) => (row: Row) => (field(row, column) as Date) > value
}))

beforeEach(() => {
  rows.clear()
})

afterEach(() => {
  vi.useRealTimers()
})

it('waits on a pending login only with its secret, which it never stores', async () => {
  const { id, secret, code } = await startLogin()

  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  expect(JSON.stringify([...rows.values()])).not.toContain(secret)
  await expect(findLogin(id)).resolves.toMatchObject({ code })
  await expect(takeApprovedLogin(id, secret)).resolves.toBeNull()
  await expect(takeApprovedLogin(id, 'guess')).resolves.toBeUndefined()
})

it('remembers who approved a login, and lets only the first poll take the token', async () => {
  const { id, secret } = await startLogin()

  await expect(approveLogin(id, 'user')).resolves.toBe(true)
  await expect(findLogin(id)).resolves.toMatchObject({ userId: 'user' })
  await expect(takeApprovedLogin(id, 'guess')).resolves.toBeUndefined()
  await expect(takeApprovedLogin(id, secret)).resolves.toBe('user')
  await expect(takeApprovedLogin(id, secret)).resolves.toBeUndefined()
  await expect(findLogin(id)).resolves.toBeNull()
})

it('does not let a second account take over an approved login', async () => {
  const { id } = await startLogin()

  await expect(approveLogin(id, 'user')).resolves.toBe(true)
  await expect(approveLogin(id, 'other')).resolves.toBe(false)
  await expect(findLogin(id)).resolves.toMatchObject({ userId: 'user' })
})

it('forgets a login after it expires', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-30T12:00:00Z'))
  const { id, secret } = await startLogin()

  vi.setSystemTime(new Date('2026-11-30T12:10:01Z'))
  await expect(findLogin(id)).resolves.toBeNull()
  await expect(takeApprovedLogin(id, secret)).resolves.toBeUndefined()
})
