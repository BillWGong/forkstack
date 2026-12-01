import { graphql, GraphqlResponseError } from '@octokit/graphql'
import { request } from '@octokit/request'
import { RequestError } from '@octokit/request-error'
import { HTTPException } from 'hono/http-exception'
import { expect, it } from 'vite-plus/test'

import {
  GITHUB_SIGN_IN_MISSING,
  GITHUB_SIGN_IN_REJECTED,
  isRejectedGithubGrant,
  needsGithubSignIn,
  withGithubSignIn
} from '../src/github-sign-in.ts'

// What GitHub answers a revoked OAuth grant, on REST and on GraphQL alike.
const BAD_CREDENTIALS = {
  message: 'Bad credentials',
  documentation_url: 'https://docs.github.com/rest'
}

// Octokit is given this `fetch`, so the errors come from its own response handling, as they would from GitHub.
function answer(status: number, body: unknown) {
  return () => Promise.resolve(Response.json(body, { status }))
}

const revoked = answer(401, BAD_CREDENTIALS)

function readUser(fetch: typeof globalThis.fetch) {
  return request('GET /user', { headers: { authorization: 'token revoked' }, request: { fetch } })
}

function queryViewer(fetch: typeof globalThis.fetch) {
  return graphql('{ viewer { login } }', {
    headers: { authorization: 'token revoked' },
    request: { fetch }
  })
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('Expected a rejection.')
}

it('recognizes a revoked grant on REST', async () => {
  const error = await rejection(readUser(revoked))

  expect(error).toBeInstanceOf(RequestError)
  expect(isRejectedGithubGrant(error)).toBe(true)
})

// GraphQL errors usually come back with HTTP 200, but bad credentials come back as HTTP 401 before the body is read.
it('recognizes a revoked grant on GraphQL', async () => {
  const error = await rejection(queryViewer(revoked))

  expect(error).toBeInstanceOf(RequestError)
  expect(isRejectedGithubGrant(error)).toBe(true)
})

it('leaves other GitHub failures alone', async () => {
  const forbidden = await rejection(readUser(answer(403, { message: 'Resource not accessible' })))
  const down = await rejection(readUser(answer(502, { message: 'Bad gateway' })))
  // GitHub reports a missing node with HTTP 200, which `@octokit/graphql` throws as `GraphqlResponseError`.
  const missing = answer(200, { data: null, errors: [{ type: 'NOT_FOUND', message: 'Not found' }] })
  const notFound = await rejection(queryViewer(missing))

  expect(isRejectedGithubGrant(forbidden)).toBe(false)
  expect(isRejectedGithubGrant(down)).toBe(false)
  expect(notFound).toBeInstanceOf(GraphqlResponseError)
  expect(isRejectedGithubGrant(notFound)).toBe(false)
  expect(isRejectedGithubGrant(new Error('Bad credentials'))).toBe(false)
})

it('turns a revoked grant into a message for the visitor', async () => {
  const error = await rejection(withGithubSignIn(queryViewer(revoked)))

  expect(error).toBeInstanceOf(HTTPException)
  expect(error).toMatchObject({ status: 401, message: GITHUB_SIGN_IN_REJECTED })
  expect(needsGithubSignIn(error)).toBe(true)
})

it('passes results and other errors through unchanged', async () => {
  const failure = new RequestError('Bad gateway', 502, {
    request: { method: 'GET', url: 'https://api.github.com/user', headers: {} }
  })

  await expect(withGithubSignIn(Promise.resolve('octocat'))).resolves.toBe('octocat')
  await expect(withGithubSignIn(Promise.reject(failure))).rejects.toBe(failure)
})

// A rejected deferred prop and an error page get a plain `{ message }` in the browser, not the thrown exception.
it('tells a sign-in error apart from its message alone', () => {
  expect(needsGithubSignIn({ status: 401, message: GITHUB_SIGN_IN_REJECTED })).toBe(true)
  expect(needsGithubSignIn(new Error(GITHUB_SIGN_IN_REJECTED))).toBe(true)
  expect(needsGithubSignIn(new HTTPException(401, { message: GITHUB_SIGN_IN_MISSING }))).toBe(true)

  expect(needsGithubSignIn({ status: 500, message: 'Internal Server Error' })).toBe(false)
  expect(needsGithubSignIn(new Error('Bad credentials'))).toBe(false)
  expect(needsGithubSignIn(GITHUB_SIGN_IN_REJECTED)).toBe(false)
  expect(needsGithubSignIn(null)).toBe(false)
})
