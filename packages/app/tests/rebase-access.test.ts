import { RequestError } from '@octokit/request-error'
import { beforeEach, expect, it, vi } from 'vite-plus/test'

import { fetchViewerPermission } from '../src/github.ts'
import { requirePushAccess } from '../src/rebase-access.ts'

vi.mock('../src/token-user.ts', () => ({
  requireGithubGrant: () => Promise.resolve('stored grant')
}))
vi.mock('../src/github.ts', () => ({
  fetchViewerPermission: vi.fn<typeof fetchViewerPermission>()
}))
vi.mock('../src/account.ts', () => ({}))
vi.mock('../src/stack.ts', () => ({}))
vi.mock('void/env', () => ({ env: {} }))
vi.mock('void/kv', () => ({ kv: { map: () => ({}) } }))

const permission = vi.mocked(fetchViewerPermission)

beforeEach(() => {
  permission.mockReset()
})

it.each(['WRITE', 'MAINTAIN', 'ADMIN'])('lets a grant with %s push access rebase', async level => {
  permission.mockResolvedValue(level)

  await expect(requirePushAccess('user', 'me/repo')).resolves.toBeUndefined()
  expect(permission).toHaveBeenCalledWith('stored grant', 'me/repo')
})

it.each(['READ', 'TRIAGE', null])('refuses a grant with %s access', async level => {
  permission.mockResolvedValue(level)

  await expect(requirePushAccess('user', 'me/repo')).rejects.toMatchObject({ status: 403 })
})

it('refuses a grant GitHub revoked', async () => {
  permission.mockRejectedValue(
    new RequestError('Bad credentials', 401, { request: { method: 'POST', url: '', headers: {} } })
  )

  await expect(requirePushAccess('user', 'me/repo')).rejects.toMatchObject({ status: 403 })
})
