import { accountTable } from '@auth-schema'
import { request } from '@octokit/request'
import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto'
import type { OAuth2Tokens } from 'better-auth/oauth2'
import { github } from 'better-auth/social-providers'
import { HTTPException } from 'hono/http-exception'
import type { CloudContext } from 'void'
import { getAuth } from 'void/auth'
import { and, db, eq } from 'void/db'
import { env } from 'void/env'

import { GITHUB_SIGN_IN_MISSING, isRejectedGithubGrant } from './github-sign-in.ts'

// The secret Void gives Better Auth in development, when BETTER_AUTH_SECRET is unset.
const DEV_AUTH_SECRET = 'void-dev-better-auth-secret-1234567890'

const REFRESH_MARGIN_MS = 5 * 60 * 1000

export async function getGithubScopes(userId: string): Promise<string[]> {
  const account = await findGithubAccount(userId)

  // Better Auth stores granted scopes as a comma-separated string.
  return account?.scope?.split(',').filter(Boolean) ?? []
}

// Better Auth stores the GitHub user ID as the account ID, as a string.
export async function getGithubId(userId: string): Promise<string | null> {
  return (await findGithubAccount(userId))?.accountId ?? null
}

// Better Auth stores the token encrypted, so read it through its API instead of the account table.
export async function getGithubToken(c: CloudContext, userId: string): Promise<string> {
  const account = await findGithubAccount(userId)
  if (!account) {
    throw new HTTPException(401, { message: GITHUB_SIGN_IN_MISSING })
  }

  const { accessToken } = await getAuth(c).api.getAccessToken({
    body: { accountId: account.id, userId },
    headers: c.req.raw.headers
  })
  return accessToken
}

// Queued restacks run without a browser session, so they can't use Better Auth's API and read the stored grant themselves.
// `null` when the user has no GitHub sign-in, or GitHub no longer accepts its refresh token.
export async function readGithubToken(userId: string): Promise<string | null> {
  const grant = await findGithubGrant(userId)
  if (!grant?.accessToken) {
    return null
  }
  if (!expiresSoon(grant.accessTokenExpiresAt)) {
    return decryptToken(grant.accessToken)
  }
  if (!grant.refreshToken) {
    return null
  }
  return refreshGithubToken(userId, grant.id, grant.refreshToken)
}

// GitHub OAuth App access tokens expire after 8 hours. Refresh them the way Better Auth's `getAccessToken` does.
// GitHub replaces the refresh token on every refresh, so both new tokens are saved.
async function refreshGithubToken(
  userId: string,
  accountId: string,
  refreshToken: string
): Promise<string | null> {
  const provider = github({
    clientId: env.AUTH_GITHUB_CLIENT_ID,
    clientSecret: env.AUTH_GITHUB_CLIENT_SECRET
  })

  let tokens: OAuth2Tokens
  try {
    tokens = await provider.refreshAccessToken(await decryptToken(refreshToken))
  } catch (error) {
    if (!isRejectedRefreshToken(error)) {
      throw error
    }
    // A refresh token works only once, so another request may have just refreshed this grant.
    const latest = await findGithubGrant(userId)
    if (latest?.accessToken && !expiresSoon(latest.accessTokenExpiresAt)) {
      return decryptToken(latest.accessToken)
    }
    return null
  }

  // Better Auth's refresh throws when GitHub answers without an access token.
  const accessToken = tokens.accessToken!
  await db
    .update(accountTable)
    .set({
      accessToken: await encryptToken(accessToken),
      accessTokenExpiresAt: tokens.accessTokenExpiresAt ?? null,
      refreshToken: tokens.refreshToken ? await encryptToken(tokens.refreshToken) : refreshToken,
      refreshTokenExpiresAt: tokens.refreshTokenExpiresAt
    })
    .where(eq(accountTable.id, accountId))
  return accessToken
}

// A restack makes many GitHub calls, so a token that would expire during one is refreshed first.
function expiresSoon(expiresAt: Date | null): boolean {
  return expiresAt !== null && expiresAt.getTime() - Date.now() < REFRESH_MARGIN_MS
}

// GitHub answers an expired, used, or revoked refresh token with this OAuth error.
function isRejectedRefreshToken(error: unknown): boolean {
  return (error as { error?: unknown } | null)?.error === 'bad_refresh_token'
}

function decryptToken(data: string): Promise<string> {
  return symmetricDecrypt({ key: authSecret(), data })
}

function encryptToken(data: string): Promise<string> {
  return symmetricEncrypt({ key: authSecret(), data })
}

function authSecret(): string {
  const key = env.BETTER_AUTH_SECRET ?? (import.meta.env.DEV ? DEV_AUTH_SECRET : null)
  if (!key) {
    throw new Error('BETTER_AUTH_SECRET is missing.')
  }
  return key
}

// Ciphertext can still be in the database after GitHub has revoked the grant.
export async function isGithubTokenActive(token: string): Promise<boolean> {
  try {
    await request('GET /user', { headers: { authorization: `token ${token}` } })
    return true
  } catch (error) {
    if (isRejectedGithubGrant(error)) {
      return false
    }
    throw error
  }
}

export async function hasActiveGithubToken(userId: string): Promise<boolean> {
  const token = await readGithubToken(userId)
  return token !== null && (await isGithubTokenActive(token))
}

function findGithubGrant(userId: string) {
  return db
    .select({
      id: accountTable.id,
      accessToken: accountTable.accessToken,
      accessTokenExpiresAt: accountTable.accessTokenExpiresAt,
      refreshToken: accountTable.refreshToken
    })
    .from(accountTable)
    .where(and(eq(accountTable.userId, userId), eq(accountTable.providerId, 'github')))
    .get()
}

function findGithubAccount(userId: string) {
  return db
    .select({ id: accountTable.id, accountId: accountTable.accountId, scope: accountTable.scope })
    .from(accountTable)
    .where(and(eq(accountTable.userId, userId), eq(accountTable.providerId, 'github')))
    .get()
}
