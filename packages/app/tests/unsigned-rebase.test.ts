import type { PullRequest } from '@forkstack/core/discovery'
import { Hono } from 'hono'
import type { Handler } from 'hono'
import { beforeAll, beforeEach, expect, it, vi } from 'vite-plus/test'

import { actions as settings } from '../pages/(app)/settings/signing.server.ts'
import { actions } from '../pages/(app)/stacks/[id]/restack.server.ts'
import { readRestackStatus, restackIfMerged, runRestack } from '../src/restack-job.ts'
import type { RestackJob } from '../src/restack-job.ts'
import { createSigningKey } from '../src/signing-key.ts'
import { fetchRebaseOptions } from '../src/stack-status.ts'
import { getStack } from '../src/stack.ts'
import { sqlite } from './database.ts'

const { send, push, github } = vi.hoisted(() => ({
  send: vi.fn<(job: RestackJob) => void>(),
  push: vi.fn<() => void>(),
  github: { required: false, verified: true, head: 'tip', viewer: 'owner' }
}))

vi.mock('void/db', () => import('./database.ts'))
vi.mock('void/env', () => ({ env: { GITHUB_BOT_TOKEN: 'bot', SIGNING_KEY_SECRET: 'test' } }))
vi.mock('void/auth', () => ({ requireAuth: () => ({ id: github.viewer }) }))
vi.mock('void/kv', () => ({
  kv: {
    map: () => ({ get: () => null, put: () => Promise.resolve(), delete: () => Promise.resolve() })
  }
}))
vi.mock('void/queues', () => ({ queues: { restack: { send } } }))
vi.mock('../src/restack-live.ts', () => ({ publishStatus: () => Promise.resolve() }))
vi.mock('../src/account.ts', () => ({
  readGithubToken: () => 'token',
  getGithubToken: () => 'token'
}))
vi.mock(import('../src/github.ts'), async original => ({
  ...(await original()),
  fetchViewerPermission: () => Promise.resolve('WRITE'),
  fetchMaintainerEdits: () => Promise.resolve([{ state: 'OPEN', maintainerCanModify: true }]),
  fetchRestackState: (_token, [bottom, top]) =>
    Promise.resolve({
      repo: 'owner/repo',
      repositoryId: 'repo',
      mainOid: 'squash',
      merged: 1,
      layers: [
        {
          prId: bottom,
          ref: 'a',
          headOid: 'parent',
          commits: new Map([['parent', ['base']]]),
          pastHeads: []
        },
        {
          prId: top,
          ref: top,
          headOid: github.head,
          commits: new Map([[github.head, ['parent']]]),
          pastHeads: []
        }
      ],
      requiresSignatures: github.required,
      verifiedPrIds: new Set(github.verified ? [top] : [])
    })
}))
vi.mock('../src/git.ts', () => ({
  createGit: () => ({
    createBranch: () => Promise.resolve(),
    moveBranch: () => Promise.resolve(),
    deleteBranch: () => Promise.resolve(),
    getCommit: () => ({
      tree: 'tree',
      author: { name: 'A', email: 'a@example.org', date: '2026-12-01T00:00:00Z' }
    }),
    merge: () => 'replayed',
    createCommit: () => 'new',
    createSignedCommit: () => ({ unverified: 'unknown_key' }),
    updateBranches: push
  })
}))

const app = new Hono()
  .use(async (c, next) => {
    await next()
    return c.finalized ? c.res : c.body(null, 204)
  })
  .post('/settings', settings.unsigned as unknown as Handler)
  .post('/stacks/:id/restack', actions.restack as unknown as Handler)

async function post(path: string, body: object) {
  const response = await app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  return response.status
}

async function preview() {
  const stack = await getStack('stack')
  return fetchRebaseOptions(stack!)
}

async function runJob() {
  const [job] = send.mock.lastCall!
  await runRestack(job)
  return (await readRestackStatus(job.stackId))?.state
}

async function afterMerge() {
  await restackIfMerged('stack', [
    { id: 'one', state: 'MERGED' },
    { id: 'two', state: 'OPEN' }
  ] as PullRequest[])
  return runJob()
}

beforeAll(() => {
  sqlite.exec(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES ('owner', 'Owner', 'a@example.org', 1, 0, 0), ('maintainer', 'Other', 'b@example.org', 1, 0, 0);
    INSERT INTO stack (id, userId, baseRepo, headRepo, createdAt) VALUES ('stack', 'owner', 'upstream/repo', 'owner/repo', 0)`)
})

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(github, { required: false, verified: true, head: 'tip', viewer: 'owner' })
  sqlite.exec(`DELETE FROM rebase_settings;
    DELETE FROM signing_key;
    UPDATE stack SET restackStatus = NULL, restackedMergeId = NULL;
    DELETE FROM stack_pr;
    INSERT INTO stack_pr (prId, stackId, position) VALUES ('one', 'stack', 0), ('two', 'stack', 1)`)
})

it('pauses after a merge and lets a maintainer confirm once without changing the owner preference', async () => {
  github.viewer = 'maintainer'
  expect(await post('/settings', { allowUnsignedRebases: true, userId: 'owner' })).toBe(204)
  expect(await afterMerge()).toBe('needs-confirmation')
  expect(push).not.toHaveBeenCalled()
  const { confirmUnsigned, layersOnly, onMain } = await preview()
  expect(onMain && layersOnly).toBe(true)
  expect(await post('/stacks/stack/restack', { onMain: false })).toBe(409)
  expect(await post('/stacks/stack/restack', { onMain: false, confirmUnsigned })).toBe(204)
  expect(await runJob()).toBe('done')
  expect(push).toHaveBeenCalledOnce()
  expect(await post('/stacks/stack/restack', { onMain: true })).toBe(409)
})

it('uses the owner preference for automatic and manual rebases and rechecks it in the worker', async () => {
  expect(await post('/settings', { allowUnsignedRebases: true })).toBe(204)
  expect((await preview()).confirmUnsigned).toBeUndefined()
  expect(await afterMerge()).toBe('done')
  expect(await post('/stacks/stack/restack', { onMain: true })).toBe(204)
  expect(await post('/settings', { allowUnsignedRebases: false })).toBe(204)
  expect(await runJob()).toBe('needs-confirmation')
  expect(push).toHaveBeenCalledOnce()
})

it.each([
  {
    change: 'a new push',
    apply: () => {
      github.head = 'next'
    }
  },
  {
    change: 'a replacement PR at the same commit',
    apply: () => {
      sqlite.exec("UPDATE stack_pr SET prId = 'another' WHERE prId = 'two'")
    }
  }
])('does not extend a confirmation to $change', async ({ apply }) => {
  const { confirmUnsigned } = await preview()
  expect(await post('/stacks/stack/restack', { onMain: true, confirmUnsigned })).toBe(204)
  apply()
  expect(await runJob()).toBe('needs-confirmation')
  expect(await post('/stacks/stack/restack', { onMain: true, confirmUnsigned })).toBe(409)
  expect(push).not.toHaveBeenCalled()
})

it('enforces branch rules even with both a confirmation and the owner opt-in', async () => {
  const { confirmUnsigned } = await preview()
  expect(await post('/stacks/stack/restack', { onMain: true, confirmUnsigned })).toBe(204)
  await post('/settings', { allowUnsignedRebases: true })
  github.required = true
  expect(await runJob()).toBe('needs-signature')
  expect(await preview()).toMatchObject({ onMain: false, layersOnly: false })
  expect(await post('/stacks/stack/restack', { onMain: true, confirmUnsigned })).toBe(409)
  expect(push).not.toHaveBeenCalled()
})

it('leaves automatic rebases of unsigned commits enabled by default', async () => {
  github.verified = false
  expect(await afterMerge()).toBe('done')
  expect(push).toHaveBeenCalledOnce()
})

it('does not fall back to unsigned when GitHub rejects a signature', async () => {
  await post('/settings', { allowUnsignedRebases: true })
  await createSigningKey('owner', { name: 'Owner', email: 'a@example.org' })
  expect(await afterMerge()).toBe('unverified')
  expect(push).not.toHaveBeenCalled()
})
