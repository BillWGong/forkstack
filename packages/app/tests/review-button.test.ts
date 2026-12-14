import { sign } from '@octokit/webhooks-methods'
import { Hono } from 'hono'
import type { Handler } from 'hono'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { GET as review } from '../routes/review/[prId].ts'
import { GET as button } from '../routes/review/[prId]/button.svg.ts'
import { POST as webhook } from '../routes/webhooks/github.ts'

const { graphql, request, cache } = vi.hoisted(() => ({
  graphql: vi.fn<(query: string, variables: unknown) => Promise<unknown>>(),
  request: vi.fn<(route: string, params: unknown) => Promise<unknown>>(),
  cache: new Map<string, { value: unknown; expires: number }>()
}))

vi.mock('@octokit/graphql', () => ({ graphql: { defaults: () => graphql } }))
vi.mock('@octokit/request', () => ({ request }))
vi.mock('void/env', () => ({ env: { GITHUB_BOT_TOKEN: 'bot', GITHUB_WEBHOOK_SECRET: 'secret' } }))
vi.mock('../src/restack.ts', () => ({}))
vi.mock('../src/stack.ts', () => ({
  findStackId: () => Promise.resolve('stack'),
  getStack: () => Promise.resolve({ prs: [{ id: 'parent' }, { id: 'child' }] })
}))
vi.mock('void/kv', () => ({
  kv: {
    map: (name: string) => ({
      get(key: string) {
        const entry = cache.get(name + key)
        return Promise.resolve(entry && entry.expires > Date.now() ? entry.value : null)
      },
      put(key: string, value: unknown, { ttl }: { ttl: number }) {
        cache.set(name + key, { value, expires: Date.now() + ttl * 1000 })
        return Promise.resolve()
      },
      delete: (key: string) => Promise.resolve(cache.delete(name + key))
    })
  }
}))

const app = new Hono()
  .get('/review/:prId/button.svg', button as unknown as Handler)
  .get('/review/:prId', review as unknown as Handler)
  .post('/webhooks/github', webhook as unknown as Handler)

function node(id: string, commits: string[], additions = 0) {
  return {
    id,
    url: 'https://github.com/org/repo/pull/2',
    baseRepository: { nameWithOwner: 'org/repo' },
    headRefOid: commits.at(-1),
    commits: { nodes: commits.map(oid => ({ commit: { oid } })) },
    lastCommit: { nodes: [] },
    comments: { totalCount: 1 },
    additions,
    deletions: 0
  }
}

function stack(child: ReturnType<typeof node>) {
  graphql.mockResolvedValue({ nodes: [node('parent', ['a']), child] })
}

async function image() {
  const response = await app.request('/review/child/button.svg')
  expect(response.headers.get('Cache-Control')).toBe('public, max-age=60')
  return response.text()
}

beforeEach(() => {
  vi.useFakeTimers()
  cache.clear()
  vi.resetAllMocks()
  stack(node('child', ['a', 'b']))
  request.mockResolvedValue({ data: { files: [{ additions: 12, deletions: 0 }] } })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('reuses unchanged counts across visits while the review link still checks for new commits', async () => {
  expect(await image()).toContain('+12')
  vi.advanceTimersByTime(5 * 60_000)
  expect(await image()).toContain('+12')
  expect(graphql).toHaveBeenCalledTimes(1)

  stack(node('child', ['a', 'b', 'c']))
  const redirect = await app.request('/review/child')
  expect(redirect.headers.get('Location')).toContain('/files/a..c')

  vi.advanceTimersByTime(24 * 60 * 60_000)
  stack(node('child', ['a', 'b']))
  expect(await image()).toContain('+12')
  expect(request).toHaveBeenCalledTimes(1)
})

it('uses the new commit range on the first image request after a push webhook', async () => {
  expect(await image()).toContain('+12')
  const body = JSON.stringify({ ref: 'refs/heads/child', repository: { full_name: 'fork/repo' } })
  graphql.mockResolvedValueOnce({
    repository: { ref: { associatedPullRequests: { nodes: [{ id: 'child' }] } } }
  })
  const response = await app.request('/webhooks/github', {
    method: 'POST',
    body,
    headers: { 'x-github-event': 'push', 'x-hub-signature-256': await sign('secret', body) }
  })
  expect(response.status).toBe(204)

  stack(node('child', ['a', 'b', 'c']))
  request.mockResolvedValue({ data: { files: [{ additions: 42, deletions: 0 }] } })
  expect(await image()).toContain('+42')
  expect(request).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ basehead: 'a...c' })
  )
})

it('refreshes whole-PR counts without a push or a separate REST request', async () => {
  stack(node('child', ['b'], 20))
  expect(await image()).toContain('+20')
  vi.advanceTimersByTime(15 * 60_000)
  stack(node('child', ['b'], 10))
  expect(await image()).toContain('+10')
  expect(request).not.toHaveBeenCalled()
})

it('keeps the button usable and retries an incomplete comparison', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  request.mockResolvedValueOnce({ data: {} })
  expect(await image()).toContain('Review diff')
  vi.advanceTimersByTime(60_000)
  expect(await image()).toContain('+12')
})
