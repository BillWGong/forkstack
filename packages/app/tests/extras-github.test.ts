import { GraphqlResponseError } from '@octokit/graphql'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  compareDefaultBranch,
  fetchExtrasPr,
  isRefUpdateRejected,
  searchMergedPrs
} from '../src/extras-github.ts'
import { updateRefs } from '../src/git.ts'

const HEAD = 'a'.repeat(40)
const AFTER_MERGE = 'b'.repeat(40)

describe('pull request snapshot query', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('records the PR head in the search result', async () => {
    const pr = {
      id: 'PR_1',
      headRefName: 'feature',
      headRefOid: HEAD,
      headRepository: { nameWithOwner: 'me/repo' },
      mergedAt: '2026-12-18T01:00:00Z'
    }
    const search = { nodes: [pr], issueCount: 1, pageInfo: { hasNextPage: false, endCursor: null } }
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({ data: { search } }))
    )
    vi.stubGlobal('fetch', fetch)
    const { prs } = await searchMergedPrs('token', new Date(0))
    expect(prs).toMatchObject([{ id: pr.id, headOid: HEAD }])
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string).query).toContain('headRefOid')
  })

  it('reads the PR head and live ref separately', async () => {
    const fetch = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(
      () => Promise.resolve(Response.json({ data: { node: null } }))
    )
    vi.stubGlobal('fetch', fetch)

    await expect(fetchExtrasPr('token', 'PR_1', 'feature')).resolves.toBeNull()

    const payload = fetch.mock.calls[0][1]?.body
    expect(typeof payload).toBe('string')
    const body = JSON.parse(payload as string)
    expect(body.query).toContain('headRefOid')
    expect(body.query).toMatch(/\bheadRef\b/)
  })
})

describe('default branch comparison', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uses the merge base and behind count to allow only fast-forward', async () => {
    const fetch = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(
      () =>
        Promise.resolve(
          Response.json({
            merge_base_commit: { sha: HEAD },
            base_commit: { sha: HEAD },
            ahead_by: 2,
            behind_by: 0,
            total_commits: 2
          })
        )
    )
    vi.stubGlobal('fetch', fetch)

    await expect(
      compareDefaultBranch('token', 'upstream/repo', 'me', 'main', 'main', HEAD, AFTER_MERGE)
    ).resolves.toEqual({ fastForward: true, forkOid: HEAD, upstreamOid: AFTER_MERGE })
  })

  it('rejects divergence when the merge base is not the fork head', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          Response.json({
            merge_base_commit: { sha: AFTER_MERGE },
            ahead_by: 1,
            behind_by: 2
          })
        )
      )
    )

    const result = await compareDefaultBranch(
      'token',
      'upstream/repo',
      'me',
      'main',
      'main',
      HEAD,
      AFTER_MERGE
    )
    expect(result?.fastForward).toBe(false)
  })
})

describe('conditional ref updates', () => {
  it('recognizes GraphQL beforeOid and protection rejections', () => {
    const error = new GraphqlResponseError(
      { method: 'POST', url: 'https://api.github.com/graphql', headers: {} },
      {},
      {
        data: null,
        errors: [
          {
            type: 'UNPROCESSABLE',
            message: 'beforeOid does not match',
            path: ['updateRefs'],
            locations: [{ line: 1, column: 1 }],
            extensions: {}
          }
        ]
      }
    )
    expect(isRefUpdateRejected(error)).toBe(true)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('checks the exact tip before deleting a branch', async () => {
    const ref = 'feature'
    const afterOid = '0'.repeat(40)
    const fetch = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(
      () => Promise.resolve(Response.json({ data: { updateRefs: { clientMutationId: null } } }))
    )
    vi.stubGlobal('fetch', fetch)

    await updateRefs('token', 'REPO', [{ ref, beforeOid: HEAD, afterOid }])
    expect(fetch).toHaveBeenCalledOnce()

    const payload = fetch.mock.calls[0][1]?.body
    expect(typeof payload).toBe('string')
    const body = JSON.parse(payload as string)
    expect(body.variables).toEqual({
      repositoryId: 'REPO',
      refUpdates: [
        {
          name: `refs/heads/${ref}`,
          beforeOid: HEAD,
          afterOid,
          force: false
        }
      ]
    })
  })
})
