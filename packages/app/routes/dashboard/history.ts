import { defineHandler } from 'void'
import { requireAuth } from 'void/auth'

import { getGithubToken } from '../../src/account.ts'
import { withGithubSignIn } from '../../src/github-sign-in.ts'
import { fetchPrs } from '../../src/github.ts'
import { listStacks } from '../../src/stack.ts'

// History can grow indefinitely. Only refresh its PRs when the owner opens it.
export const GET = defineHandler(async c => {
  const user = requireAuth(c)
  const [token, saved] = await Promise.all([getGithubToken(c, user.id), listStacks(user.id)])
  const ids = saved.filter(stack => stack.archivedAt).flatMap(stack => stack.prs.map(pr => pr.id))
  return withGithubSignIn(fetchPrs(token, ids))
})
