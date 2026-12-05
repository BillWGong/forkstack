import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { readGithubToken } from '../src/account.ts'

const SECRET = 'test-better-auth-secret'
const HOUR = 60 * 60 * 1000

interface Row {
  id: string
  userId: string
  providerId: string
  accessToken: string | null
  accessTokenExpiresAt: Date | null
  refreshToken: string | null
  refreshTokenExpiresAt: Date | null
}

type Predicate = (row: Row) => boolean

const { rows, field } = vi.hoisted(() => {
  function field(row: Row, column: { name: string }) {
    return (row as unknown as Record<string, unknown>)[column.name]
  }

  return { rows: new Map<string, Row>(), field }
})

vi.mock('void/env', () => ({
  env: {
    AUTH_GITHUB_CLIENT_ID: 'client-id',
    AUTH_GITHUB_CLIENT_SECRET: 'client-secret',
    BETTER_AUTH_SECRET: 'test-better-auth-secret'
  }
}))

vi.mock('void/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (predicate: Predicate) => ({
          get: () => Promise.resolve([...rows.values()].find(predicate))
        })
      })
    }),
    update: () => ({
      set: (patch: Partial<Row>) => ({
        where: (predicate: Predicate) => {
          for (const [id, row] of rows) {
            if (predicate(row)) {
              rows.set(id, { ...row, ...patch })
            }
          }
          return Promise.resolve()
        }
      })
    })
  },
  and:
    (...predicates: Predicate[]) =>
    (row: Row) =>
      predicates.every(predicate => predicate(row)),
  eq: (column: { name: string }, value: unknown) => (row: Row) => field(row, column) === value
}))

async function storeGrant(accessToken: string, expiresAt: Date, refreshToken: string) {
  rows.set('account', {
    id: 'account',
    userId: 'user',
    providerId: 'github',
    accessToken: await symmetricEncrypt({ key: SECRET, data: accessToken }),
    accessTokenExpiresAt: expiresAt,
    refreshToken: await symmetricEncrypt({ key: SECRET, data: refreshToken }),
    refreshTokenExpiresAt: new Date(Date.now() + 1000 * HOUR)
  })
}

// GitHub's token endpoint answers OAuth errors with HTTP 200, too.
function answerRefresh(body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(body))
}

function sentRefreshToken(fetch: ReturnType<typeof answerRefresh>): string | null {
  const body = fetch.mock.calls[0][1]!.body as URLSearchParams
  return body.get('refresh_token')
}

beforeEach(() => {
  rows.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

// Reproduces: an 8-hour GitHub token expired after `forkstack login`, and `/api/user` answered 403 though the refresh token was still valid.
it('refreshes an expired access token with the stored refresh token, and keeps the new grant', async () => {
  await storeGrant('expired-access', new Date(Date.now() - HOUR), 'stored-refresh')
  const fetch = answerRefresh({
    access_token: 'new-access',
    expires_in: 8 * 60 * 60,
    refresh_token: 'new-refresh',
    refresh_token_expires_in: 6 * 30 * 24 * 60 * 60,
    token_type: 'bearer'
  })

  await expect(readGithubToken('user')).resolves.toBe('new-access')
  expect(sentRefreshToken(fetch)).toBe('stored-refresh')

  const row = rows.get('account')!
  await expect(symmetricDecrypt({ key: SECRET, data: row.refreshToken! })).resolves.toBe(
    'new-refresh'
  )
  expect(row.accessTokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 7 * HOUR)

  // The saved grant is used as is until it nears expiry again.
  await expect(readGithubToken('user')).resolves.toBe('new-access')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('treats the grant as gone once GitHub rejects its refresh token', async () => {
  await storeGrant('expired-access', new Date(Date.now() - HOUR), 'revoked-refresh')
  answerRefresh({ error: 'bad_refresh_token', error_description: 'The refresh token is invalid.' })

  await expect(readGithubToken('user')).resolves.toBeNull()
})

// GitHub refresh tokens work once, so the request that loses a race finds the token the winner saved.
it('uses the token another request refreshed while its own refresh was rejected', async () => {
  await storeGrant('expired-access', new Date(Date.now() - HOUR), 'used-refresh')
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    await storeGrant('raced-access', new Date(Date.now() + 8 * HOUR), 'raced-refresh')
    return Response.json({ error: 'bad_refresh_token' })
  })

  await expect(readGithubToken('user')).resolves.toBe('raced-access')
})

it('returns null for a user without a GitHub sign-in', async () => {
  await expect(readGithubToken('user')).resolves.toBeNull()
})
