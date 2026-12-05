import { RequestError } from '@octokit/request-error'
import { HTTPException } from 'hono/http-exception'

export const GITHUB_SIGN_IN_MISSING = 'Sign in with GitHub to continue.'

export const GITHUB_SIGN_IN_REJECTED =
  'GitHub no longer accepts your sign-in, such as after forkstack was revoked on GitHub. Sign in with GitHub again to continue.'

// Expired tokens are refreshed before use, so a 401 means the grant was revoked.
// GraphQL calls get it too: GitHub answers bad credentials with HTTP 401, which `@octokit/request` throws before `@octokit/graphql` reads the body.
export function isRejectedGithubGrant(error: unknown): boolean {
  return error instanceof RequestError && error.status === 401
}

// Pages show this message with a button to sign in again, instead of GitHub's "Bad credentials".
export function githubSignInRejected(): HTTPException {
  return new HTTPException(401, { message: GITHUB_SIGN_IN_REJECTED })
}

/** Rejects with `githubSignInRejected()` when GitHub rejects the user's grant, and with the original error otherwise. */
export async function withGithubSignIn<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise
  } catch (error) {
    if (isRejectedGithubGrant(error)) {
      throw githubSignInRejected()
    }
    throw error
  }
}

// Deferred props and error pages reach the browser with only their message, so the message is what tells the case apart.
export function needsGithubSignIn(error: unknown): boolean {
  const message = (error as { message?: unknown } | null | undefined)?.message
  return message === GITHUB_SIGN_IN_REJECTED || message === GITHUB_SIGN_IN_MISSING
}
