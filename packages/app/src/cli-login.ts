import { cliLoginTable } from '@schema'
import { and, db, eq, gt, isNotNull, isNull } from 'void/db'

import { randomToken, sha256 } from './hash.ts'

export interface PendingLogin {
  /** Shown in the terminal and on the page, so users approve only the login they started. */
  code: string
  /** Set once the user approves the login on the web. */
  userId: string | null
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
  const login = await db
    .select({ code: cliLoginTable.code, userId: cliLoginTable.userId })
    .from(cliLoginTable)
    .where(isLive(id))
    .get()
  return login ?? null
}

// Only the first approval is kept, so a second account can't take over a login that already has a user.
export async function approveLogin(id: string, userId: string): Promise<boolean> {
  const unclaimed = isNull(cliLoginTable.userId)
  const updated = await db
    .update(cliLoginTable)
    .set({ userId })
    .where(and(isLive(id), unclaimed))
    .returning({ id: cliLoginTable.id })
  if (updated.length > 0) {
    return true
  }

  // Approving again as the same user is a refresh, not a takeover.
  const login = await findLogin(id)
  return login?.userId === userId
}

// Only the CLI holds the secret, so the link opened in the browser can't collect the token.
// The delete is the consume step, so two polls can't both receive a token, and an expired or unused login stays put.
// Returns the user once, `null` while still waiting, and `undefined` when the login is gone or the secret is wrong.
export async function takeApprovedLogin(
  id: string,
  secret: string
): Promise<string | null | undefined> {
  const withSecret = and(isLive(id), eq(cliLoginTable.secretHash, await sha256(secret)))
  const login = await db
    .select({ userId: cliLoginTable.userId })
    .from(cliLoginTable)
    .where(withSecret)
    .get()
  if (!login?.userId) {
    return login ? null : undefined
  }

  const approved = isNotNull(cliLoginTable.userId)
  const consumed = await db
    .delete(cliLoginTable)
    .where(and(withSecret, approved))
    .returning({ userId: cliLoginTable.userId })
  return consumed[0]?.userId ?? undefined
}

// A login that hasn't expired yet.
function isLive(id: string) {
  return and(eq(cliLoginTable.id, id), gt(cliLoginTable.expiresAt, new Date()))
}

function createCode() {
  const letters = [...crypto.getRandomValues(new Uint8Array(8))].map(
    byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]
  )
  return `${letters.slice(0, 4).join('')}-${letters.slice(4).join('')}`
}
