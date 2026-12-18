import { getCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import * as v from 'valibot'
import { defer, defineHandler, defineHead } from 'void'
import type { InferProps } from 'void'
import { requireAuth } from 'void/auth'

import { getGithubToken } from '../../src/account.ts'
import { withGithubSignIn } from '../../src/github-sign-in.ts'
import { fetchPrs } from '../../src/github.ts'
import { HISTORY_COOKIE } from '../../src/history-cookie.ts'
import { findOwnStack } from '../../src/own-stack.ts'
import { cacheSavedPrs, readCachedSavedPrs } from '../../src/stack-cache.ts'
import { linkStack, unlinkPrs, unlinkStack } from '../../src/stack-link.ts'
import { rebaseAndUpdateStack } from '../../src/stack-update.ts'
import { listStacks } from '../../src/stack.ts'
import type { StoredStack } from '../../src/stack.ts'

export type Props = InferProps<typeof loader>

const PR_IDS = v.pipe(v.array(v.string()), v.minLength(2))
const STACK_UPDATE = v.object({ stackId: v.string(), prIds: PR_IDS })
const REBASE_UPDATE = v.object({ ...STACK_UPDATE.entries, confirmUnsigned: v.optional(v.string()) })

export const loader = defineHandler(async c => {
  const user = requireAuth(c, { throwRedirect: '/login' })
  const [saved, cachedPrs] = await Promise.all([listStacks(user.id), readCachedSavedPrs(user.id)])
  const active = saved.filter(stack => !stack.archivedAt).map(stackSummary)
  const archived = saved
    .filter(stack => stack.archivedAt)
    .toSorted(byArchivedAtDesc)
    .map(stackSummary)

  return {
    // The page builds its stacks from these database rows, so they are right on the first render and right after each action.
    // Stacks stay newest first, and the history lists the latest archived first.
    active,
    archived,
    // Read on the server, so the history renders open or closed without a flash.
    historyOpen: getCookie(c, HISTORY_COOKIE) === 'open',
    // PRs from the last visit fill the first screen while GitHub answers.
    cachedPrs,
    prs: defer(async () => {
      if (active.length === 0) {
        return []
      }
      const token = await getGithubToken(c, user.id)
      const ids = active.flatMap(stack => stack.prIds)
      const prs = await withGithubSignIn(fetchPrs(token, ids))
      await cacheSavedPrs(user.id, prs)
      return prs
    })
  }
})

function stackSummary(stack: StoredStack) {
  return {
    id: stack.id,
    repo: stack.repo,
    prIds: stack.prs.map(pr => pr.id),
    archivedAt: stack.archivedAt?.toISOString() ?? null
  }
}

function byArchivedAtDesc(a: StoredStack, b: StoredStack) {
  return (b.archivedAt?.getTime() ?? 0) - (a.archivedAt?.getTime() ?? 0)
}

// Each action saves to the database first, since it is the source of truth, then updates the markers on GitHub.
export const actions = {
  deleteStack: defineHandler.withValidator({
    body: v.object({ stackId: v.string() })
  })(async (c, { body }) => {
    const user = requireAuth(c)
    const stack = await findOwnStack(user.id, body.stackId)
    await unlinkStack(stack)
  }),

  updateStack: defineHandler.withValidator({ body: STACK_UPDATE })(async (c, { body }) => {
    const user = requireAuth(c)
    // A stack unlinked in another tab stays unlinked, instead of being linked again under a new ID.
    await findOwnStack(user.id, body.stackId)
    const token = await getGithubToken(c, user.id)
    const id = await linkStack(user.id, token, body.prIds, new URL(c.req.url).origin)
    if (!id) {
      throw new HTTPException(409, { message: 'This stack changed on GitHub. Reload and retry.' })
    }
  }),

  rebaseAndUpdateStack: defineHandler.withValidator({ body: REBASE_UPDATE })(
    async (c, { body }) => {
      const user = requireAuth(c)
      const token = await getGithubToken(c, user.id)
      const updated = await withGithubSignIn(
        rebaseAndUpdateStack(user.id, token, body, new URL(c.req.url).origin)
      )
      if (!updated) {
        throw new HTTPException(409, { message: 'This stack changed on GitHub. Reload and retry.' })
      }

      // The rebase runs in the background, and this page follows it and shows its result.
      return c.redirect(`/stacks/${body.stackId}/restack`)
    }
  ),

  removePr: defineHandler.withValidator({
    body: v.object({ prId: v.string() })
  })(async (c, { body }) => {
    const user = requireAuth(c)
    const stack = (await listStacks(user.id)).find(stack =>
      stack.prs.some(pr => pr.id === body.prId)
    )
    if (!stack) {
      throw new HTTPException(404, { message: 'This PR is not in a stack anymore.' })
    }
    if (stack.prs.length <= 2) {
      throw new HTTPException(400, { message: 'A stack needs two PRs. Unlink the stack instead.' })
    }

    await unlinkPrs(stack, [body.prId])
  })
}

export const head = defineHead(() => ({ title: 'Dashboard' }))
