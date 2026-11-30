import { HTTPException } from 'hono/http-exception'
import { defineHandler, defineHead } from 'void'
import type { CloudContext, InferProps } from 'void'
import { requireAuth } from 'void/auth'
import type { PageParams } from 'void/routes'

import { readActiveGithubToken } from '../../../../src/account.ts'
import { approveLogin, findLogin } from '../../../../src/cli-login.ts'

export type Props = InferProps<typeof loader>

// `forkstack login` prints this page's URL. Signing in on the web comes first, then the user approves the CLI.
export const loader = defineHandler(async c => {
  const id = readLoginId(c)
  const user = requireAuth(c, {
    throwRedirect: `/login?next=${encodeURIComponent(`/cli/authorize/${id}`)}`
  })
  const login = await requireLogin(id, user.id)
  if (login.userId) {
    return c.redirect('/cli/authorized')
  }

  return {
    id,
    code: login.code,
    // Restacks and push webhooks need a grant GitHub still accepts, so a revoked one has to be renewed first.
    hasGrant: (await readActiveGithubToken(user.id)) !== null
  }
})

export const actions = {
  // A button, not the page load, approves the login, so a link someone else sends can't sign them in with your account.
  approve: defineHandler(async c => {
    const id = readLoginId(c)
    const user = requireAuth(c)
    await requireLogin(id, user.id)
    if ((await readActiveGithubToken(user.id)) === null) {
      throw new HTTPException(403, { message: 'Sign in with GitHub again, then try again.' })
    }
    if (!(await approveLogin(id, user.id))) {
      throw new HTTPException(404, {
        message: 'This sign-in link expired, or it was used already. Run `forkstack login` again.'
      })
    }

    return c.redirect('/cli/authorized')
  })
}

export const head = defineHead(() => ({ title: 'Sign in to the CLI' }))

function readLoginId(c: CloudContext) {
  return (c.req.param() as PageParams<'/cli/authorize/[id]'>).id
}

// A login another account approved is as gone as an expired one.
async function requireLogin(id: string, userId: string) {
  const login = await findLogin(id)
  if (!login || (login.userId && login.userId !== userId)) {
    throw new HTTPException(404, {
      message: 'This sign-in link expired, or it was used already. Run `forkstack login` again.'
    })
  }
  return login
}
