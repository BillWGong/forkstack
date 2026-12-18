import { GraphqlResponseError } from '@octokit/graphql'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  deleteBranchAtOid,
  fetchExtrasPr,
  headAtMerge,
  isRefUpdateRejected
} from '../src/extras-github.ts'

const HEAD = 'a'.repeat(40)
const AFTER_MERGE = 'b'.repeat(40)

describe('pull request snapshot query', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('selects the timeline type through __typename, which a union allows', async () => {
    const fetch = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(
      () => Promise.resolve(Response.json({ data: { node: null } }))
    )
    vi.stubGlobal('fetch', fetch)

    await expect(fetchExtrasPr('token', 'PR_1', 'feature')).resolves.toBeNull()

    const payload = fetch.mock.calls[0][1]?.body
    expect(typeof payload).toBe('string')
    const body = JSON.parse(payload as string)
    expect(body.query).toContain('kind: __typename')
    expect(body.query).not.toContain('__typename: kind')
  })
})

describe('headAtMerge', () => {
  it('uses the last commit before the merge event, not a post-merge push', () => {
    expect(
      headAtMerge([
        { kind: 'PullRequestCommit', commit: { oid: HEAD } },
        { kind: 'MergedEvent', createdAt: '2026-12-13T00:00:00Z' },
        { kind: 'PullRequestCommit', commit: { oid: AFTER_MERGE } }
      ])
    ).toBe(HEAD)
  })

  it('returns null without a merge event or with ambiguous repeated events', () => {
    expect(headAtMerge([{ kind: 'PullRequestCommit', commit: { oid: HEAD } }])).toBeNull()
    expect(
      headAtMerge([
        { kind: 'MergedEvent', createdAt: '2026-12-13T00:00:00Z' },
        { kind: 'MergedEvent', createdAt: '2026-12-13T00:00:01Z' }
      ])
    ).toBeNull()
  })
})

describe('conditional ref deletion', () => {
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

  it('sends beforeOid and the zero object id for an atomic ref deletion', async () => {
    const fetch = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(
      () => Promise.resolve(Response.json({ data: { updateRefs: { clientMutationId: null } } }))
    )
    vi.stubGlobal('fetch', fetch)

    await deleteBranchAtOid('token', 'REPO', 'feature', HEAD)

    const payload = fetch.mock.calls[0][1]?.body
    expect(typeof payload).toBe('string')
    const body = JSON.parse(payload as string)
    expect(body.variables).toEqual({
      repositoryId: 'REPO',
      updates: [
        {
          name: 'refs/heads/feature',
          beforeOid: HEAD,
          afterOid: '0000000000000000000000000000000000000000'
        }
      ]
    })
  })
})
