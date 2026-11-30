import { HTTPException } from 'hono/http-exception'
import * as v from 'valibot'
import { defineHandler } from 'void'

import { takeApprovedLogin } from '../../../../src/cli-login.ts'
import { issueToken } from '../../../../src/token-user.ts'

const PARAMS = v.object({ id: v.string() })

const BODY = v.object({ secret: v.string() })

// The CLI asks until the user approves on the web. It gets 202 until then, and the token once after.
export const POST = defineHandler.withValidator({ params: PARAMS, body: BODY })(async (
  c,
  { params, body }
) => {
  const userId = await takeApprovedLogin(params.id, body.secret)
  if (userId === undefined) {
    throw new HTTPException(404, { message: 'This sign-in expired, or it was used already.' })
  }
  if (userId === null) {
    return c.body(null, 202)
  }

  return { token: await issueToken(userId) }
})
