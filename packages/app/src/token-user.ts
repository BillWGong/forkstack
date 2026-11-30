import { cliTokenTable } from '@schema'
import { HTTPException } from 'hono/http-exception'
import type { CloudContext } from 'void'
import { db, eq } from 'void/db'

import { isGithubTokenActive, readGithubToken } from './account.ts'
import { randomToken, sha256 } from './hash.ts'

export interface TokenUser {
  userId: string
  /** The account's stored GitHub grant from the web sign-in, never a token the caller sends. */
  token: string
}

// The CLI sends the token `forkstack login` issued, which only names the user.
// GitHub work on CLI routes uses the account's stored grant, so a GitHub token, however weak, can neither sign in here nor borrow that grant.
export async function requireTokenUser(c: CloudContext): Promise<TokenUser> {
  const token = c.req.header('authorization')?.match(/^bearer (.+)$/i)?.[1]
  if (!token) {
    throw new HTTPException(401, { message: 'Sign in to forkstack with `forkstack login`.' })
  }

  const found = await db
    .select({ userId: cliTokenTable.userId })
    .from(cliTokenTable)
    .where(eq(cliTokenTable.tokenHash, await sha256(token)))
    .get()
  if (!found) {
    throw new HTTPException(401, {
      message: 'This forkstack token is not valid. Sign in again with `forkstack login`.'
    })
  }

  // Restacks and push webhooks need the grant from the web sign-in. An account without one was signed out on GitHub's side.
  const grant = await readGithubToken(found.userId)
  if (!grant) {
    throw signInAgainError()
  }
  return { userId: found.userId, token: grant }
}

// Used by `forkstack login` so a stored grant GitHub has revoked still starts the web flow.
export async function requireActiveGrant(grant: string): Promise<void> {
  if (!(await isGithubTokenActive(grant))) {
    throw signInAgainError()
  }
}

// Only the hash is kept, so the plaintext token exists only in the CLI that receives it.
export async function issueToken(userId: string): Promise<string> {
  const token = randomToken()
  await db.insert(cliTokenTable).values({ tokenHash: await sha256(token), userId })
  return token
}

// Signs the CLI out on every machine, without deleting the account or its GitHub grant.
export async function revokeCliTokens(userId: string): Promise<void> {
  await db.delete(cliTokenTable).where(eq(cliTokenTable.userId, userId))
}

function signInAgainError() {
  return new HTTPException(403, {
    message:
      'forkstack has no GitHub sign-in for your account. Run `forkstack login` to sign in on the web again.'
  })
}
