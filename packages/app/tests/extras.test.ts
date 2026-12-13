import { RequestError } from '@octokit/request-error'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { scanExtrasMergedPrs } from '../src/extras.ts'

const { mockFn, state } = vi.hoisted(() => ({
  mockFn: (implementation: (...args: any[]) => any) =>
    vi.fn<(...args: any[]) => any>(implementation),
  state: {
    token: 'user-token',
    forks: [] as any[],
    stored: null as any,
    pr: null as any,
    pages: [] as any[],
    pending: [] as any[],
    stackIds: [] as string[],
    stack: null as any,
    stackPrs: [] as any[],
    dependency: null as any,
    sent: [] as any[],
    handled: [] as any[],
    deleted: [] as any[],
    forwarded: [] as any[],
    deleteError: null as Error | null,
    forwardError: null as Error | null,
    comparisons: [] as any[],
    scans: [] as any[],
    headsSaved: [] as any[]
  }
}))

vi.mock('void/env', () => ({ env: { GITHUB_BOT_TOKEN: 'bot-token' } }))
vi.mock('void/queues', () => ({
  queues: {
    'extras-pr': {
      send: mockFn((message: unknown) => {
        state.sent.push(message)
        return Promise.resolve()
      })
    },
    'extras-scan': { send: mockFn(() => Promise.resolve()) }
  }
}))
vi.mock('../src/account.ts', () => ({
  readGithubToken: mockFn(() => Promise.resolve(state.token))
}))
vi.mock('../src/extras-github.ts', () => ({
  searchMergedPrs: mockFn(() => {
    const page = state.pages.shift()
    if (page instanceof Error) {
      return Promise.reject(page)
    }
    return Promise.resolve(page)
  }),
  fetchExtrasPr: mockFn(() => {
    if (state.pr instanceof Error) {
      return Promise.reject(state.pr)
    }
    return Promise.resolve(state.pr)
  }),
  compareDefaultBranch: mockFn((...args: unknown[]) => {
    state.comparisons.push(args)
    return Promise.resolve({ fastForward: true, forkOid: args[5], upstreamOid: args[6] })
  }),
  deleteBranchAtOid: mockFn((...args: unknown[]) => {
    if (state.deleteError) {
      return Promise.reject(state.deleteError)
    }
    state.deleted.push(args)
    return Promise.resolve()
  }),
  fastForwardBranch: mockFn((...args: unknown[]) => {
    if (state.forwardError) {
      return Promise.reject(state.forwardError)
    }
    state.forwarded.push(args)
    return Promise.resolve()
  }),
  isRefUpdateRejected: (error: unknown) =>
    error instanceof RequestError && [409, 422].includes(error.status)
}))
vi.mock('../src/extras-settings.ts', () => ({
  findExtrasFork: mockFn((_userId: string, fork: string) =>
    Promise.resolve(state.forks.find(row => row.fork === fork))
  ),
  findStackIdsForPr: mockFn(() => Promise.resolve(state.stackIds)),
  getExtrasPr: mockFn(() => Promise.resolve(state.stored)),
  listEnabledExtrasForks: mockFn(() => Promise.resolve(state.forks)),
  listExtrasUserIds: mockFn(() => Promise.resolve([])),
  listPendingExtrasPrs: mockFn(() => Promise.resolve(state.pending)),
  markExtrasHandled: mockFn((...args: unknown[]) => {
    state.handled.push(args)
    return Promise.resolve()
  }),
  markExtrasScan: mockFn((...args: unknown[]) => {
    state.scans.push(args)
    return Promise.resolve()
  }),
  markUnenabledFeaturesHandled: mockFn(() => Promise.resolve()),
  readRestackDependency: mockFn(() => Promise.resolve(state.dependency)),
  recordMergedPr: mockFn(() => Promise.resolve(true)),
  saveMergedHead: mockFn((...args: unknown[]) => {
    state.headsSaved.push(args)
    return Promise.resolve()
  })
}))
vi.mock('../src/github.ts', () => ({ fetchPrs: mockFn(() => Promise.resolve(state.stackPrs)) }))
vi.mock('../src/stack.ts', () => ({ getStack: mockFn(() => Promise.resolve(state.stack)) }))

const MERGED_AT = new Date('2026-12-13T01:00:00Z')
const ENABLED_AT = new Date('2026-12-13T00:00:00Z')
const HEAD = 'a'.repeat(40)
const UPSTREAM = 'b'.repeat(40)

function githubError(status: number, message = 'GitHub request failed') {
  return new RequestError(message, status, {
    request: { method: 'GET', url: 'https://api.github.com/test', headers: {} }
  })
}

function fork(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'user',
    fork: 'me/repo',
    deleteMergedBranch: true,
    syncDefaultBranch: false,
    deleteEnabledAt: ENABLED_AT,
    syncEnabledAt: null,
    mergedScanAt: null,
    ...overrides
  }
}

function stored(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'user',
    prId: 'PR_1',
    fork: 'me/repo',
    headRef: 'feature',
    headOid: HEAD,
    mergedAt: MERGED_AT,
    branchHandledAt: null,
    defaultHandledAt: null,
    ...overrides
  }
}

function pr(overrides: Record<string, unknown> = {}) {
  return {
    id: 'PR_1',
    state: 'MERGED',
    mergedAt: MERGED_AT.toISOString(),
    headRefName: 'feature',
    baseRefName: 'main',
    baseRepository: {
      nameWithOwner: 'upstream/repo',
      defaultBranch: 'main',
      defaultOid: UPSTREAM
    },
    mergeHeadOid: HEAD,
    repository: {
      id: 'REPO',
      nameWithOwner: 'me/repo',
      viewerPermission: 'ADMIN',
      defaultBranch: 'main',
      defaultOid: HEAD,
      openBasePrs: 0
    },
    head: {
      oid: HEAD,
      openHeadPrs: 0,
      protected: false,
      rulesComplete: true
    },
    ...overrides
  }
}

beforeEach(() => {
  state.token = 'user-token'
  state.forks = [fork()]
  state.stored = stored()
  state.pr = pr()
  state.pages = []
  state.pending = []
  state.stackIds = []
  state.stack = null
  state.stackPrs = []
  state.dependency = null
  state.sent = []
  state.handled = []
  state.deleted = []
  state.forwarded = []
  state.deleteError = null
  state.forwardError = null
  state.comparisons = []
  state.scans = []
  state.headsSaved = []
  vi.clearAllMocks()
})

describe('merged PR scanning', () => {
  it('pages through results, filters forks and merge time, and sends new PRs once', async () => {
    state.pages = [
      {
        prs: [
          { id: 'PR_1', headRef: 'one', fork: 'me/repo', mergedAt: MERGED_AT.toISOString() },
          { id: 'PR_OLD', headRef: 'old', fork: 'me/repo', mergedAt: '2025-01-01T00:00:00Z' },
          {
            id: 'PR_OTHER',
            headRef: 'other',
            fork: 'other/repo',
            mergedAt: MERGED_AT.toISOString()
          }
        ],
        hasNextPage: true,
        endCursor: 'cursor-2'
      },
      {
        prs: [{ id: 'PR_2', headRef: 'two', fork: 'me/repo', mergedAt: MERGED_AT.toISOString() }],
        hasNextPage: false,
        endCursor: null
      }
    ]

    state.pending = [stored(), stored({ prId: 'PR_2' })]

    await scanExtrasMergedPrs('user')

    expect(state.sent.map(message => message.prId)).toEqual(['PR_1', 'PR_2'])
    expect(state.scans).toHaveLength(1)
  })

  it('does not advance the scan cursor when GitHub caps the search at 1000 results', async () => {
    state.pages = [
      {
        issueCount: 1001,
        prs: [{ id: 'PR_1', headRef: 'one', fork: 'me/repo', mergedAt: MERGED_AT.toISOString() }],
        hasNextPage: false,
        endCursor: null
      }
    ]
    state.pending = [stored()]

    await scanExtrasMergedPrs('user')

    expect(state.scans).toHaveLength(0)
    expect(state.sent).toEqual([{ userId: 'user', prId: 'PR_1' }])
  })

  it('does not requeue a record whose only unhandled feature is disabled', async () => {
    state.pages = [{ prs: [], hasNextPage: false, endCursor: null }]
    state.pending = [stored({ branchHandledAt: new Date(), defaultHandledAt: null })]

    await scanExtrasMergedPrs('user')

    expect(state.sent).toHaveLength(0)
  })

  it('requeues an enabled feature that is still waiting for a restack', async () => {
    state.pages = [{ prs: [], hasNextPage: false, endCursor: null }]
    state.pending = [stored({ branchHandledAt: null, defaultHandledAt: new Date() })]

    await scanExtrasMergedPrs('user')

    expect(state.sent).toEqual([{ userId: 'user', prId: 'PR_1' }])
  })

  it('does not advance the scan or ack successfully when GitHub rate limits a page', async () => {
    state.pages = [githubError(429, 'rate limited')]
    await expect(scanExtrasMergedPrs('user')).rejects.toMatchObject({ status: 429 })
    expect(state.scans).toHaveLength(0)
  })

  it('ends quietly after OAuth revocation and leaves scan state unchanged', async () => {
    state.pr = null
    state.pages = [githubError(401, 'bad credentials')]
    await expect(scanExtrasMergedPrs('user')).resolves.toBeUndefined()
    expect(state.scans).toHaveLength(0)
    expect(state.sent).toHaveLength(0)
  })
})
