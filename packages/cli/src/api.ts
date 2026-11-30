import type { PullRequest } from '@forkstack/core/discovery'

import { COMMAND } from './command.ts'
import { readCredential } from './credential.ts'

export interface User {
  name: string
  /** GitHub login, or `null` until the account signs in again after the field was added. */
  login: string | null
}

export interface StackSummary {
  id: string
  /** GitHub node IDs of the stack's PRs, bottom to top. */
  prIds: string[]
}

export interface Stack {
  id: string
  /** The stack's PRs, bottom to top. */
  prs: PullRequest[]
}

export interface PendingLogin {
  id: string
  /** Only the CLI knows it, so the URL opened in the browser can't collect the token. */
  secret: string
  /** Shown on the web too, so the user approves the login they started. */
  code: string
  /** The page that approves the login. */
  url: string
}

/** Thrown when forkstack answers with an error status. */
export type ApiError = Error & { status: number }

// Points the CLI at a local `pnpm run dev` server while working on forkstack.
export const ORIGIN = new URL(process.env.FORKSTACK_URL ?? 'https://forkstack.dev').origin

// Answers 403 when forkstack no longer has the user's GitHub sign-in.
export function getUser(): Promise<User> {
  return request('GET', '/api/user')
}

export function listStacks(): Promise<StackSummary[]> {
  return request('GET', '/api/stacks')
}

export function getStack(id: string): Promise<Stack> {
  return request('GET', `/api/stacks/${id}`)
}

// The server checks the PRs form this stack on GitHub before it saves it, then posts its comment on each PR.
export async function createStack(prIds: string[]): Promise<string> {
  const { id } = await request<{ id: string }>('POST', '/api/stacks', { prIds })
  return id
}

// The PRs stay open. Only the stack and its comments go away.
export function deleteStack(id: string): Promise<void> {
  return request('DELETE', `/api/stacks/${id}`)
}

export async function startLogin(): Promise<PendingLogin> {
  const pending = await send<{ id: string; secret: string; code: string }>(
    'POST',
    '/api/logins',
    {}
  )
  // The URL is built here, so a server can't pick what the CLI opens.
  if (!/^[0-9a-f]{64}$/i.test(pending.id)) {
    throw new Error('forkstack returned an invalid sign-in.')
  }
  return { ...pending, url: new URL(`/cli/authorize/${pending.id}`, ORIGIN).href }
}

// `null` until the user approves the login on the web. Answers 404 once it expired.
export async function pollLogin(login: PendingLogin): Promise<string | null> {
  const result = await send<{ token: string } | undefined>(
    'POST',
    `/api/logins/${login.id}/token`,
    { secret: login.secret }
  )
  return result?.token ?? null
}

// The server knows the user by the token `forkstack login` saved. GitHub tokens are never sent here.
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await readCredential(ORIGIN)
  if (!token) {
    throw signInError()
  }
  return send(method, path, body, { authorization: `bearer ${token}` })
}

async function send<T>(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<T> {
  const response = await fetch(new URL(path, ORIGIN), {
    method,
    headers: { ...headers, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  }).catch((error: unknown) => {
    throw new Error(`Can't reach forkstack at ${ORIGIN}.`, { cause: error })
  })

  // Errors come back as a sentence for the user. Only the CLI knows whether it runs as `gh forkstack`, so it words the sign-in error itself.
  if (response.status === 401) {
    throw signInError()
  }
  if (!response.ok) {
    throw apiError(`forkstack: ${await response.text()}`, response.status)
  }
  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

function signInError(): ApiError {
  return apiError(`Sign in to forkstack with \`${COMMAND} login\`.`, 401)
}

function apiError(message: string, status: number): ApiError {
  return Object.assign(new Error(message), { status })
}
