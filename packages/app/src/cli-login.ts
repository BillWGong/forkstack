import { cliLoginTable } from '@schema'
import { and, db, eq, gt, isNotNull, isNull } from 'void/db'

import { randomToken, sha256 } from './hash.ts'

export interface PendingLogin {
  /** SHA-256 of a secret only the CLI holds, so the link opened in the browser can't collect the token. */
  secretHash: string
  /** Shown in the terminal and on the page, so users approve only the login they started. */
  code: string
  /** Set once the user approves the login on the web. */
  userId?: string
}

// Long enough to sign in to GitHub on another device, short enough that a forgotten link soon stops working.
const TTL_MS = 10 * 60 * 1000

// Without 0, O, 1 and I, which read alike. 32 letters, so each random byte picks one evenly.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

// `forkstack login` starts here, before the user has signed in anywhere.
export async function startLogin(): Promise<{ id: string; secret: string; code: string }> {
  const id = randomToken()
  const secret = randomToken()
  const code = createCode()
  await db.insert(cliLoginTable).values({
    id,
    secretHash: await sha256(secret),
    code,
    expiresAt: new Date(Date.now() + TTL_MS)
  })
  return { id, secret, code }
}

export async function findLogin(id: string): Promise<PendingLogin | null> {
  const now = new Date()
  const byId = eq(cliLoginTable.id, id)
  const fresh = gt(cliLoginTable.expiresAt, now)
  return toLogin(await db.select().from(cliLoginTable).where(and(byId, fresh)).get())
}

// Only the first approval is kept, so a second account can't take over a login that already has a user.
export async function approveLogin(id: string, userId: string): Promise<boolean> {
  const now = new Date()
  const byId = eq(cliLoginTable.id, id)
  const unclaimed = isNull(cliLoginTable.userId)
  const fresh = gt(cliLoginTable.expiresAt, now)
  const updated = await db
    .update(cliLoginTable)
    .set({ userId })
    .where(and(byId, unclaimed, fresh))
    .returning({ id: cliLoginTable.id })
  if (updated.length > 0) {
    return true
  }

  // Approving again as the same user is a refresh, not a takeover.
  const login = await findLogin(id)
  return login?.userId === userId
}

// The delete is the consume step, so two polls can't both receive a token, and an expired or unused login stays put.
// Returns the user once, `null` while still waiting, and `undefined` when the login is gone or the secret is wrong.
export async function takeApprovedLogin(
  id: string,
  secret: string
): Promise<string | null | undefined> {
  const now = new Date()
  const byId = eq(cliLoginTable.id, id)
  const secretHash = await sha256(secret)
  const bySecret = eq(cliLoginTable.secretHash, secretHash)
  const approved = isNotNull(cliLoginTable.userId)
  const fresh = gt(cliLoginTable.expiresAt, now)
  const consumed = await db
    .delete(cliLoginTable)
    .where(and(byId, bySecret, approved, fresh))
    .returning({ userId: cliLoginTable.userId })
  if (consumed[0]?.userId) {
    return consumed[0].userId
  }

  return (await findLoginWithSecret(id, secret)) ? null : undefined
}

export async function findLoginWithSecret(
  id: string,
  secret: string
): Promise<PendingLogin | null> {
  const login = await findLogin(id)
  return login?.secretHash === (await sha256(secret)) ? login : null
}

function toLogin(
  row:
    | {
        secretHash: string
        code: string
        userId: string | null
      }
    | undefined
): PendingLogin | null {
  if (!row) {
    return null
  }
  return { secretHash: row.secretHash, code: row.code, userId: row.userId ?? undefined }
}

function createCode() {
  const letters = [...crypto.getRandomValues(new Uint8Array(8))].map(
    byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]
  )
  return `${letters.slice(0, 4).join('')}-${letters.slice(4).join('')}`
}
