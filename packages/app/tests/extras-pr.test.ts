import { RequestError } from '@octokit/request-error'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { processExtrasPr } from '../src/extras.ts'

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
  deleteBranchAtOid: mockFn((...args: unknown[]) => {
    if (state.deleteError) {
      return Promise.reject(state.deleteError)
    }
    state.deleted.push(args)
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
vi.mock('../src/github.ts', () => ({
  canWrite: () => true,
  fetchPrs: mockFn(() => Promise.resolve(state.stackPrs))
}))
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

describe('branch deletion', () => {
  it('deletes with the merge-time head as beforeOid and marks the PR idempotently', async () => {
    await processExtrasPr('user', 'PR_1')
    expect(state.deleted).toHaveLength(1)
    expect(state.deleted[0].slice(2)).toEqual(['feature', HEAD])
    expect(state.handled).toContainEqual(['user', 'PR_1', 'deleteMergedBranch'])

    state.stored = stored({ branchHandledAt: new Date() })
    await processExtrasPr('user', 'PR_1')
    expect(state.deleted).toHaveLength(1)
  })

  it('does nothing when the user turned deletion off before the queued message ran', async () => {
    state.forks = [fork({ deleteMergedBranch: false, deleteEnabledAt: null })]
    await processExtrasPr('user', 'PR_1')
    expect(state.deleted).toHaveLength(0)
    expect(state.forwarded).toHaveLength(0)
  })

  it('rechecks the switch immediately before deletion', async () => {
    const { findExtrasFork } = await import('../src/extras-settings.ts')
    vi.mocked(findExtrasFork)
      .mockResolvedValueOnce(fork())
      .mockResolvedValueOnce(fork({ deleteMergedBranch: false, deleteEnabledAt: null }))

    await processExtrasPr('user', 'PR_1')

    expect(state.deleted).toHaveLength(0)
  })

  it.each([
    ['a new push', { head: { ...pr().head, oid: 'c'.repeat(40) } }],
    ['a protected branch', { head: { ...pr().head, protected: true } }],
    ['another open head PR', { head: { ...pr().head, openHeadPrs: 1 } }],
    ['an open base PR', { repository: { ...pr().repository, openBasePrs: 1 } }],
    ['the default branch', { headRefName: 'main' }]
  ])('keeps the branch after %s', async (_name, override) => {
    state.pr = pr(override)
    await processExtrasPr('user', 'PR_1')
    expect(state.deleted).toHaveLength(0)
    expect(state.handled).toContainEqual(['user', 'PR_1', 'deleteMergedBranch'])
  })

  it('keeps a stacked branch pending while its dependent restack has not succeeded', async () => {
    state.stackIds = ['STACK']
    state.stack = {
      id: 'STACK',
      userId: 'user',
      prs: [{ id: 'PR_1' }, { id: 'PR_2' }]
    }
    state.stackPrs = [{ id: 'PR_2', state: 'OPEN', headOid: HEAD }]
    state.dependency = {
      status: { state: 'running', at: '2026-12-13T02:00:00Z' },
      succeededAt: null,
      heads: null
    }

    await processExtrasPr('user', 'PR_1')

    expect(state.deleted).toHaveLength(0)
    expect(state.handled).toHaveLength(0)
  })

  it('deletes once the dependent restack succeeded and heads still match', async () => {
    state.stackIds = ['STACK']
    state.stack = { id: 'STACK', userId: 'user', prs: [{ id: 'PR_1' }, { id: 'PR_2' }] }
    state.stackPrs = [
      { id: 'PR_1', state: 'MERGED', headOid: HEAD },
      { id: 'PR_2', state: 'OPEN', headOid: HEAD }
    ]
    state.dependency = {
      status: { state: 'done', at: '2026-12-13T02:00:00Z' },
      succeededAt: new Date('2026-12-13T02:00:00Z'),
      heads: { PR_2: HEAD }
    }

    await processExtrasPr('user', 'PR_1')
    expect(state.deleted).toHaveLength(1)
  })

  it('keeps a branch when its merge-time head cannot be proven', async () => {
    state.pr = pr({ mergeHeadOid: null })
    state.stored = stored({ headOid: null })
    await processExtrasPr('user', 'PR_1')
    expect(state.deleted).toHaveLength(0)
    expect(state.handled).toContainEqual(['user', 'PR_1', 'deleteMergedBranch'])
  })

  it('treats an already missing ref as complete without a delete request', async () => {
    state.pr = pr({ head: null })
    await processExtrasPr('user', 'PR_1')
    expect(state.deleted).toHaveLength(0)
    expect(state.handled).toContainEqual(['user', 'PR_1', 'deleteMergedBranch'])
  })

  it('keeps the branch when the conditional delete loses a race', async () => {
    state.deleteError = githubError(422, 'validation failed')
    await processExtrasPr('user', 'PR_1')
    expect(state.handled).toContainEqual(['user', 'PR_1', 'deleteMergedBranch'])
  })
})
