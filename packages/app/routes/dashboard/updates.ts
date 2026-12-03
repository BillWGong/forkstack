import { defineHandler } from 'void'
import { requireAuth } from 'void/auth'

import { getGithubToken } from '../../src/account.ts'
import { withGithubSignIn } from '../../src/github-sign-in.ts'
import { findStackUpdates } from '../../src/stack-update.ts'
import { listStacks } from '../../src/stack.ts'

// The dashboard asks for these after it shows, since searching the user's open PRs is slow.
export const GET = defineHandler(async c => {
  const user = requireAuth(c)
  const [token, saved] = await Promise.all([getGithubToken(c, user.id), listStacks(user.id)])
  return withGithubSignIn(findStackUpdates(token, saved))
})
