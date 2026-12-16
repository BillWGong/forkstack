import { RequestError } from '@octokit/request-error'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import type { CloudContext } from 'void'

import { GITHUB_SIGN_IN_REJECTED } from '../src/github-sign-in.ts'
import { findRebasableStack } from '../src/rebase-access.ts'
import type { StoredStack } from '../src/stack.ts'

// What GitHub answers the maintainer's permission check with.
const github = vi.hoisted(() => ({
  permission: (): Promise<string | null> => Promise.resolve(null)
}))

const STACK: StoredStack = {
  id: 'stack',
  userId: 'author',
  prs: [{ id: 'PR_1' }, { id: 'PR_2' }] as StoredStack['prs'],
  repo: { baseRepo: 'upstream/repo', headRepo: 'author/repo' },
  archivedAt: null
}

vi.mock('void/env', () => ({ env: { GITHUB_BOT_TOKEN: 'bot' } }))
vi.mock('void/kv', () => ({
  kv: { map: () => ({ get: () => Promise.resolve(null), put: () => Promise.resolve() }) }
}))
vi.mock('../src/account.ts', () => ({ getGithubToken: () => Promise.resolve('maintainer grant') }))
vi.mock('../src/stack.ts', () => ({ getStack: () => Promise.resolve(STACK) }))
vi.mock(import('../src/github.ts'), async original => ({
  ...(await original()),
  fetchMaintainerEdits: () => Promise.resolve([{ state: 'OPEN', maintainerCanModify: true }]),
  fetchViewerPermission: () => github.permission()
}))

const c = {} as CloudContext

function failWith(status: number) {
  return () =>
    Promise.reject(
      new RequestError('GitHub failed', status, {
        request: { method: 'POST', url: 'https://api.github.com/graphql', headers: {} }
      })
    )
}

beforeEach(() => {
  github.permission = () => Promise.resolve(null)
})

it('lets a maintainer with write access rebase', async () => {
  github.permission = () => Promise.resolve('WRITE')

  await expect(findRebasableStack(c, 'maintainer', 'stack')).resolves.toBe(STACK)
})

// The bug: a revoked grant read as "no permission", so the rebase page said the maintainer can't rebase.
it('asks a maintainer whose grant GitHub rejects to sign in again', async () => {
  github.permission = failWith(401)

  await expect(findRebasableStack(c, 'maintainer', 'stack')).rejects.toMatchObject({
    status: 401,
    message: GITHUB_SIGN_IN_REJECTED
  })
})

it("still says the stack can't be rebased when GitHub fails otherwise", async () => {
  github.permission = failWith(502)

  await expect(findRebasableStack(c, 'maintainer', 'stack')).rejects.toMatchObject({
    status: 404
  })
})
