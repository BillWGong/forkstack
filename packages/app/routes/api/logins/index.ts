import { defineHandler } from 'void'

import { startLogin } from '../../../src/cli-login.ts'

// `forkstack login` prints the URL and opens it, so a machine without a browser can sign in from another device.
export const POST = defineHandler(async c => {
  const { id, secret, code } = await startLogin()
  const url = new URL(`/cli/authorize/${id}`, c.req.url).href
  return c.json({ id, secret, code, url }, 201)
})
