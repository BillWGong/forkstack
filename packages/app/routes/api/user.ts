import { userTable } from '@auth-schema'
import { defineHandler } from 'void'
import { db, eq } from 'void/db'

import { requireActiveGithubGrant, requireTokenUser } from '../../src/token-user.ts'

// `forkstack login` asks this to check a saved token, and to name the account it signed in to.
export const GET = defineHandler(async c => {
  const { userId } = await requireTokenUser(c)
  await requireActiveGithubGrant(userId)
  const user = await db
    .select({ name: userTable.name, login: userTable.login })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .get()
  return { name: user!.name, login: user!.login }
})
