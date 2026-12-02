import { discoverStacks, isManaged } from '@forkstack/core/discovery'
import { HTTPException } from 'hono/http-exception'
import * as v from 'valibot'
import { defer, defineHandler, defineHead } from 'void'
import type { InferProps } from 'void'
import { requireAuth } from 'void/auth'

import { getGithubToken } from '../../../src/account.ts'
import { keepAdminStacks } from '../../../src/fork-admin.ts'
import { withGithubSignIn } from '../../../src/github-sign-in.ts'
import { searchOpenPrs } from '../../../src/github.ts'
import { cacheStacks, readCachedStacks } from '../../../src/stack-cache.ts'
import { excludeSaved, findLinkCandidates, linkStack } from '../../../src/stack-link.ts'
import { fetchBotComments } from '../../../src/stack-markers.ts'
import { listStacks } from '../../../src/stack.ts'

export type Props = InferProps<typeof loader>

const PR_IDS = v.pipe(v.array(v.string()), v.minLength(2))

export const loader = defineHandler(async c => {
  const user = requireAuth(c, { throwRedirect: '/login' })

  // Both GitHub requests are deferred so the page renders at once. The search returns commits, so stacks show right after it.
  // The second request reads the bot's comments for forkstack markers, so managed stacks are recognized even if the database is lost.
  // Only stacks in forks the user administers can be linked, so the others are left out.
  // A saved stack whose PRs changed on GitHub is listed again, so linking it updates the stack in place.
  const tokenPromise = getGithubToken(c, user.id)
  const savedPromise = listStacks(user.id)
  const stacksPromise = withGithubSignIn(
    Promise.all([tokenPromise, tokenPromise.then(searchOpenPrs), savedPromise]).then(
      async ([token, prs, saved]) =>
        findLinkCandidates(token, await keepAdminStacks(token, discoverStacks(prs)), saved)
    )
  )

  const [saved, cachedStacks] = await Promise.all([savedPromise, readCachedStacks(user.id)])

  return {
    // Stacks from the last visit fill the first screen while GitHub answers.
    // Updates need the saved PRs read fresh from GitHub, so the cache only shows new stacks.
    cachedStacks:
      cachedStacks && excludeSaved(cachedStacks, saved).map(prs => ({ prs, update: null })),
    stacks: defer(async () => {
      const stacks = await stacksPromise
      await cacheStacks(
        user.id,
        stacks.map(stack => stack.prs)
      )
      return stacks
    }),
    // Aligned with `stacks`: entry `i` tells whether stack `i` is already managed by forkstack.
    managed: defer(async () => {
      const stacks = await stacksPromise
      const comments = await fetchBotComments(stacks.flatMap(stack => stack.prs))
      return stacks.map(stack => isManaged(stack.prs, comments))
    })
  }
})

export const actions = {
  createStack: defineHandler.withValidator({
    body: v.object({ prIds: PR_IDS })
  })(async (c, { body }) => {
    const user = requireAuth(c)
    const token = await getGithubToken(c, user.id)
    const id = await linkStack(user.id, token, body.prIds, new URL(c.req.url).origin)
    if (!id) {
      throw new HTTPException(409, { message: 'This stack changed on GitHub. Reload and retry.' })
    }

    return c.redirect('/dashboard')
  })
}

export const head = defineHead(() => ({ title: 'Find stacks' }))
