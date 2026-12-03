import { isManaged } from '@forkstack/core/discovery'
import { HTTPException } from 'hono/http-exception'
import * as v from 'valibot'
import { defer, defineHandler, defineHead } from 'void'
import type { InferProps } from 'void'
import { requireAuth } from 'void/auth'

import { getGithubToken } from '../../../src/account.ts'
import { withGithubSignIn } from '../../../src/github-sign-in.ts'
import { cacheStacks, readCachedStacks } from '../../../src/stack-cache.ts'
import { excludeSaved, linkStack } from '../../../src/stack-link.ts'
import { fetchBotComments } from '../../../src/stack-markers.ts'
import { searchLinkCandidates } from '../../../src/stack-update.ts'
import { listStacks } from '../../../src/stack.ts'

export type Props = InferProps<typeof loader>

const PR_IDS = v.pipe(v.array(v.string()), v.minLength(2))

export const loader = defineHandler(async c => {
  const user = requireAuth(c, { throwRedirect: '/login' })

  // Both GitHub requests are deferred so the page renders at once. The search returns commits, so stacks show right after it.
  // The second request reads the bot's comments for forkstack markers, so managed stacks are recognized even if the database is lost.
  // A saved stack whose PRs changed on GitHub is listed again, so the user can update it.
  const tokenPromise = getGithubToken(c, user.id)
  const savedPromise = listStacks(user.id)
  const stacksPromise = withGithubSignIn(
    Promise.all([tokenPromise, savedPromise]).then(([token, saved]) =>
      searchLinkCandidates(token, saved)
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
