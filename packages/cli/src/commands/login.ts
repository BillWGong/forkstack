import { setTimeout } from 'node:timers/promises'

import { spinner } from '@clack/prompts'
import { define } from 'gunshi'
import open from 'open'
import c from 'picocolors'

import { getUser, ORIGIN, pollLogin, startLogin } from '../api.ts'
import type { ApiError, PendingLogin, User } from '../api.ts'
import { COMMAND } from '../command.ts'
import { saveCredential } from '../credential.ts'
import { gh } from '../gh.ts'

const POLL_DELAY_MS = 2000

// The browser only approves the CLI. The CLI saves the token it gets for forkstack's API, and keeps using `gh` for GitHub.
export const login = define({
  name: 'login',
  description: 'Sign in to forkstack in the browser, and save a token for the CLI',
  run: async () => {
    const user = (await findUser()) ?? (await signInOnWeb())
    const who = user.login ? `@${user.login}` : user.name
    console.log(c.green(`Signed in to forkstack as ${who}.`))
    await warnOnOtherAccount(user)
  }
})

async function signInOnWeb(): Promise<User> {
  // The variable wins over a saved token, so signing in here would change nothing.
  if (process.env.FORKSTACK_TOKEN) {
    throw new Error(
      'FORKSTACK_TOKEN is set, so a new token would go unused. Unset it, then try again.'
    )
  }

  const pending = await startLogin()
  console.log(`Open ${c.cyan(pending.url)} and check it shows ${c.bold(pending.code)}.`)
  // The URL is printed too, for machines without a browser, such as over SSH. It works from any device.
  await open(pending.url).catch(() => null)

  const waiting = spinner()
  waiting.start('Waiting for you to authorize the CLI')
  try {
    await saveCredential(ORIGIN, await waitForToken(pending))
  } catch (error) {
    waiting.error('Not signed in')
    throw error
  }
  waiting.stop('Authorized')
  return getUser()
}

async function waitForToken(pending: PendingLogin): Promise<string> {
  for (;;) {
    await setTimeout(POLL_DELAY_MS)
    const token = await pollLogin(pending).catch((error: unknown) => {
      if ((error as ApiError).status === 404) {
        throw new Error(`The sign-in expired. Run \`${COMMAND} login\` again.`, { cause: error })
      }
      throw error
    })
    if (token) {
      return token
    }
  }
}

async function findUser(): Promise<User | null> {
  try {
    return await getUser()
  } catch (error) {
    // No token, a token forkstack doesn't know, or an account without a GitHub sign-in all need the web.
    if ([401, 403].includes((error as ApiError).status)) {
      return null
    }
    throw error
  }
}

// The server works on GitHub as the account signed in on the web, and the CLI as the one of `gh`, so they should match.
async function warnOnOtherAccount(user: User) {
  const githubLogin = await gh(['api', 'user', '--jq', '.login']).catch(() => null)
  if (user.login && githubLogin && githubLogin.toLowerCase() !== user.login.toLowerCase()) {
    console.warn(
      c.yellow(
        `gh is signed in as @${githubLogin}, not @${user.login}. Use the same GitHub account in both, or forkstack won't find the PRs gh opens.`
      )
    )
  }
}
