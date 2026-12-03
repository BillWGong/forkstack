import type { PullRequest } from '@forkstack/core/discovery'
import type { LayerState } from '@forkstack/core/restack-plan'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vite-plus/test'

import { UpdateButton } from '../pages/(app)/dashboard.tsx'
import { findStackUpdates, rebaseAndUpdateStack } from '../src/stack-update.ts'
import type { StoredStack } from '../src/stack.ts'

interface Branch {
  pr: PullRequest
  layer: LayerState
}

// What GitHub shows, and what forkstack did, in order.
const world = vi.hoisted(() => ({
  branches: [] as Branch[],
  saved: [] as StoredStack[],
  problem: null as string | null,
  done: [] as unknown[]
}))

vi.mock('@void/react', () => ({
  Form: ({ children }: { children: ReactNode }) => children,
  useForm: (action: string) => ({ action, pending: false })
}))
vi.mock('void/client', () => ({}))
vi.mock('void/env', () => ({ env: { GITHUB_BOT_TOKEN: 'bot' } }))
vi.mock('void/kv', () => ({ kv: { map: () => ({}) } }))
vi.mock('../src/stack-cache.ts', () => ({ addCachedSavedPrs: () => Promise.resolve() }))
vi.mock('../src/push-hook.ts', () => ({ requirePushHook: () => Promise.resolve() }))
vi.mock('../src/fork-admin.ts', () => ({
  keepAdminStacks: (_token: string, stacks: PullRequest[][]) => Promise.resolve(stacks)
}))
vi.mock('../src/stack-markers.ts', () => ({
  markPrs: () => Promise.resolve(),
  unmarkPrs: () => Promise.resolve()
}))
vi.mock('../src/stack.ts', () => ({
  listStacks: () => Promise.resolve(world.saved),
  replaceStackPrs: (_stack: StoredStack, prs: PullRequest[]) => {
    world.done.push({ saved: prs.map(pr => pr.id) })
    return Promise.resolve()
  }
}))
vi.mock('../src/restack-job.ts', () => ({
  needsRestack: () =>
    world.problem ? Promise.reject(new Error(world.problem)) : Promise.resolve(true),
  queueRestack: (stackId: string, onMain: boolean) => {
    world.done.push({ rebased: stackId, onMain })
    return Promise.resolve()
  }
}))
vi.mock('../src/github.ts', () => ({
  searchOpenPrs: () => Promise.resolve(world.branches.map(branch => branch.pr)),
  fetchPrs: (_token: string, ids: string[]) => Promise.resolve(pick(ids).map(branch => branch.pr)),
  fetchRestackState: (_token: string, ids: string[]) =>
    Promise.resolve({ layers: pick(ids).map(branch => branch.layer) })
}))

function pick(ids: string[]) {
  return world.branches.filter(branch => ids.includes(branch.pr.id))
}

// `chain[0]` is the commit the branch starts from, which is not on the branch itself.
function branch(number: number, chain: string[], pastHeads: string[] = []): Branch {
  const id = `PR_${number}`
  const commits = chain.slice(1)
  const headOid = chain.at(-1)!
  const pr = {
    id,
    number,
    title: `PR ${number}`,
    baseRepo: 'upstream/repo',
    baseRef: 'main',
    headRepo: 'author/repo',
    headRef: `branch-${number}`,
    headOid,
    commits,
    state: 'OPEN'
  } as PullRequest
  const parents = new Map(commits.map((oid, index) => [oid, [chain[index]]]))
  return { pr, layer: { prId: id, ref: pr.headRef, headOid, commits: parents, pastHeads } }
}

function changes(update: { layers: { pr: PullRequest; change: string }[] }) {
  return update.layers.map(({ pr, change }) => `#${pr.number} ${change}`)
}

async function findOnlyUpdate() {
  const updates = await findStackUpdates('token', world.saved)
  expect(updates).toHaveLength(1)
  return updates[0]
}

beforeEach(() => {
  world.saved = [
    {
      id: 'stack',
      userId: 'author',
      prs: [1, 2, 3].map(number => ({ id: `PR_${number}`, commentId: null })),
      repo: { baseRepo: 'upstream/repo', headRepo: 'author/repo' },
      archivedAt: null
    }
  ]
  world.problem = null
  world.done = []
})

it.each([
  { name: 'a new commit', bottom: branch(1, ['main', '1a', '1b']) },
  { name: 'an amended commit', bottom: branch(1, ['main', 'amended'], ['1a']) }
])(
  'asks to Rebase & Update after $name on the bottom PR, and keeps that PR',
  async ({ bottom }) => {
    world.branches = [
      bottom,
      branch(2, ['main', '1a', '2a']),
      branch(3, ['main', '1a', '2a', '3a'])
    ]

    const update = await findOnlyUpdate()
    const html = renderToStaticMarkup(<UpdateButton update={update} />)

    expect(changes(update)).toEqual(['#1 kept', '#2 kept', '#3 kept'])
    expect(html).toContain('Rebase &amp; Update')
    expect(html).not.toContain('Removed')
    expect(html).not.toContain('Removes')
  }
)

it('rebases the whole stack, including a PR that joins it', async () => {
  world.branches = [
    branch(1, ['main', '1a', '1b']),
    branch(2, ['main', '1a', '2a']),
    branch(3, ['main', '1a', '2a', '3a']),
    branch(4, ['main', '1a', '2a', '3a', '4a'])
  ]

  const update = await findOnlyUpdate()
  expect(changes(update)).toEqual(['#1 kept', '#2 kept', '#3 kept', '#4 added'])

  expect(await rebaseAndUpdateStack('author', 'token', update, 'https://forkstack.test')).toBe(true)
  expect(world.done).toEqual([
    { saved: ['PR_1', 'PR_2', 'PR_3', 'PR_4'] },
    { rebased: 'stack', onMain: false }
  ])
})

it('changes nothing when forkstack cannot rebase the stack', async () => {
  world.branches = [
    branch(1, ['main', '1a', '1b']),
    branch(2, ['main', '1a', '2a']),
    branch(3, ['main', '1a', '2a', '3a']),
    branch(4, ['main', '1a', '2a', '3a', '4a'])
  ]
  world.problem = 'Add a signing key.'

  const update = await findOnlyUpdate()

  await expect(
    rebaseAndUpdateStack('author', 'token', update, 'https://forkstack.test')
  ).rejects.toThrow('Add a signing key.')
  expect(world.done).toEqual([])
})

it('still removes a bottom PR the others moved off, with a normal update', async () => {
  world.branches = [
    branch(1, ['main', '1a']),
    branch(2, ['main', 'moved-2a']),
    branch(3, ['main', 'moved-2a', 'moved-3a'])
  ]

  const update = await findOnlyUpdate()
  const html = renderToStaticMarkup(<UpdateButton update={update} />)

  expect(changes(update)).toEqual(['#1 removed', '#2 kept', '#3 kept'])
  expect(html).toContain('Update stack')
  expect(html).not.toContain('Rebase &amp; Update')
})

it('does not rebase once the stack changed after the user confirmed', async () => {
  world.branches = [
    branch(1, ['main', '1a', '1b']),
    branch(2, ['main', '1a', '2a']),
    branch(3, ['main', '1a', '2a', '3a'])
  ]
  const update = await findOnlyUpdate()
  world.branches = [
    branch(1, ['main', '1a', '1b']),
    branch(2, ['main', '1a', '1b', '2b']),
    branch(3, ['main', '1a', '1b', '2b', '3b'])
  ]

  expect(await rebaseAndUpdateStack('author', 'token', update, 'https://forkstack.test')).toBe(
    false
  )
  expect(world.done).toEqual([])
})
