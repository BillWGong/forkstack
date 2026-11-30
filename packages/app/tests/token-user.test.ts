import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import type { CloudContext } from 'void'

import { sha256 } from '../src/hash.ts'
import { requireTokenUser } from '../src/token-user.ts'

// The row the token lookup finds, the hash it looked up, and the account's stored grant.
const lookup = vi.hoisted(() => ({
  row: undefined as { userId: string } | undefined,
  hash: undefined as unknown,
  grant: null as string | null
}))

vi.mock('void/db', () => {
  const query = {
    from: () => query,
    where: (condition: { value: unknown }) => {
      lookup.hash = condition.value
      return query
    },
    get: () => Promise.resolve(lookup.row)
  }
  return {
    db: { select: () => query },
    eq: (_column: unknown, value: unknown) => ({ value })
  }
})

vi.mock('../src/account.ts', () => ({ readGithubToken: () => Promise.resolve(lookup.grant) }))

function contextWith(authorization?: string) {
  return { req: { header: () => authorization } } as unknown as CloudContext
}

beforeEach(() => {
  lookup.row = undefined
  lookup.hash = undefined
  lookup.grant = null
  vi.spyOn(globalThis, 'fetch')
})

afterEach(() => {
  vi.restoreAllMocks()
})

it('looks the token up by its hash, and names its user with their stored grant', async () => {
  lookup.row = { userId: 'user' }
  lookup.grant = 'stored grant'

  await expect(requireTokenUser(contextWith('Bearer forkstack-token'))).resolves.toEqual({
    userId: 'user',
    token: 'stored grant'
  })
  expect(lookup.hash).toBe(await sha256('forkstack-token'))
})

// The bug this replaces: a `gh` token, even a read-only one, named its owner and so borrowed their stored grant.
it('refuses a GitHub token without asking GitHub who owns it', async () => {
  await expect(requireTokenUser(contextWith('bearer gho_readonly'))).rejects.toMatchObject({
    status: 401
  })
  expect(globalThis.fetch).not.toHaveBeenCalled()
})

it('refuses a request without a token', async () => {
  await expect(requireTokenUser(contextWith())).rejects.toMatchObject({ status: 401 })
})

it('refuses a known token once the account has no GitHub grant', async () => {
  lookup.row = { userId: 'user' }

  await expect(requireTokenUser(contextWith('bearer forkstack-token'))).rejects.toMatchObject({
    status: 403
  })
})
