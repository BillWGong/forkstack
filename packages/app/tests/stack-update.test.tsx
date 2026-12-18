import type { PullRequest } from '@forkstack/core/discovery'
import type { LayerState } from '@forkstack/core/restack-plan'
import { Hono } from 'hono'
import type { Handler } from 'hono'
import type { ReactNode } from 'react'
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vite-plus/test'

import { actions } from '../pages/(app)/dashboard.server.ts'
import type { Props } from '../pages/(app)/stacks/new.server.ts'
import NewStackPage from '../pages/(app)/stacks/new.tsx'
import { UpdateButton } from '../src/components/update-button.tsx'
import type { RebaseRequest } from '../src/restack.ts'
import {
  findStackUpdates,
  rebaseAndUpdateStack,
  searchLinkCandidates
} from '../src/stack-update.ts'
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
  verifiedPr: null as string | null,
  // Whether the check can read the PRs. It rejects when the request to GitHub fails.
  canRead: () => Promise.resolve(true),
  // What each form on the page submits.
  forms: [] as { action: string; data: unknown }[],
  done: [] as unknown[]
}))

vi.mock('@void/react', () => ({
  Form: ({ children }: { children: ReactNode }) => children,
  Link: ({ children }: { children: ReactNode }) => children,
  useRouter: () => ({}),
  useForm: (action: string, data: unknown) => {
    world.forms.push({ action, data })
    return { pending: false }
  }
}))
vi.mock('void/auth', () => ({ requireAuth: () => ({ id: 'author' }) }))
vi.mock('../src/account.ts', () => ({ getGithubToken: () => Promise.resolve('token') }))
vi.mock('../src/signing-key.ts', () => ({
  allowsUnsignedRebases: () => Promise.resolve(false),
  findSigningKey: () => Promise.resolve()
}))
vi.mock('void/client', () => ({}))
vi.mock('void/env', () => ({ env: { GITHUB_BOT_TOKEN: 'bot' } }))
vi.mock('void/kv', () => ({ kv: { map: () => ({ delete: () => Promise.resolve() }) } }))
vi.mock('../src/stack-cache.ts', () => ({ addCachedSavedPrs: () => Promise.resolve() }))
vi.mock('../src/extras-settings.ts', () => ({
  keepBranchesForRecovery: () => Promise.resolve()
}))
vi.mock('../src/push-hook.ts', () => ({ requirePushHook: () => Promise.resolve() }))
vi.mock('../src/fork-admin.ts', () => ({
  keepAdminStacks: (_token: string, stacks: PullRequest[][]) => Promise.resolve(stacks),
  requireForkAdmin: () => Promise.resolve()
}))
vi.mock('../src/stack-markers.ts', () => ({
  markPrs: () => Promise.resolve(),
  unmarkPrs: () => Promise.resolve()
}))
vi.mock('../src/stack.ts', () => ({
  listStacks: () => Promise.resolve(world.saved),
  replaceStackPrs: (_stack: StoredStack, prs: PullRequest[]) => {
    world.done.push({ saved: prs.map(pr => pr.id) })
    return Promise.resolve(true)
  }
}))
vi.mock('../src/restack-job.ts', () => ({
  needsRestack: () =>
    world.problem ? Promise.reject(new Error(world.problem)) : Promise.resolve(true),
  queueRestack: (stackId: string, request: RebaseRequest) => {
    world.done.push({ rebased: stackId, ...request })
    return Promise.resolve()
  }
}))
vi.mock('../src/github.ts', () => ({
  searchOpenPrs: () => Promise.resolve(world.branches.map(branch => branch.pr)),
  fetchPrs: (_token: string, ids: string[]) => Promise.resolve(pick(ids).map(branch => branch.pr)),
  fetchRestackState: async (_token: string, ids: string[]) =>
    (await world.canRead())
      ? {
          layers: pick(ids).map(branch => branch.layer),
          mainOid: 'main',
          verifiedPrIds: new Set(ids.filter(id => id === world.verifiedPr))
        }
      : null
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

function stackWithNewTopPr() {
  return [
    branch(1, ['main', '1a', '1b']),
    branch(2, ['main', '1a', '2a']),
    branch(3, ['main', '1a', '2a', '3a']),
    branch(4, ['main', '1a', '2a', '3a', '4a'])
  ]
}

function changes(update: { layers: { pr: PullRequest; change: string }[] }) {
  return update.layers.map(({ pr, change }) => `#${pr.number} ${change}`)
}

async function findOnlyUpdate() {
  const updates = await findStackUpdates('token', world.saved)
  expect(updates).toHaveLength(1)
  return updates[0]
}

async function renderFindStacks() {
  world.forms = []
  const stacks = searchLinkCandidates('token', world.saved)
  const managed = stacks.then(stacks => stacks.map(() => false))
  const stream = await renderToReadableStream(
    <NewStackPage
      cachedStacks={null}
      stacks={stacks as Props['stacks']}
      managed={managed as Props['managed']}
    />
  )
  await stream.allReady
  return new Response(stream).text()
}

// Submits a form the page shows, to the dashboard's own actions.
function submit({ action, data }: { action: string; data: unknown }) {
  const app = new Hono()
    .post('/dashboard/updateStack', actions.updateStack as unknown as Handler)
    .post('/dashboard/rebaseAndUpdateStack', actions.rebaseAndUpdateStack as unknown as Handler)
  return app.request(action.replace('?', '/'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  })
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
  world.verifiedPr = null
  world.canRead = () => Promise.resolve(true)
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
    const dashboard = renderToStaticMarkup(
      <UpdateButton update={update} callbackURL='/dashboard' />
    )
    const findStacks = await renderFindStacks()

    expect(changes(update)).toEqual(['#1 kept', '#2 kept', '#3 kept'])
    for (const html of [dashboard, findStacks]) {
      expect(html).toContain('PR 1')
      expect(html).toContain('Rebase &amp; Update')
      expect(html).not.toContain('Removed')
      expect(html).not.toContain('Removes')
    }
  }
)

it('rebases the whole stack, including a PR that joins it', async () => {
  world.branches = stackWithNewTopPr()

  const update = await findOnlyUpdate()
  expect(changes(update)).toEqual(['#1 kept', '#2 kept', '#3 kept', '#4 added'])

  expect(await rebaseAndUpdateStack('author', 'token', update, 'https://forkstack.test')).toBe(true)
  expect(world.done).toEqual([
    { saved: ['PR_1', 'PR_2', 'PR_3', 'PR_4'] },
    { rebased: 'stack', onMain: false }
  ])
})

it('changes nothing when forkstack cannot rebase the stack', async () => {
  world.branches = stackWithNewTopPr()
  world.problem = 'Add a signing key.'

  const update = await findOnlyUpdate()

  await expect(
    rebaseAndUpdateStack('author', 'token', update, 'https://forkstack.test')
  ).rejects.toThrow('Add a signing key.')
  expect(world.done).toEqual([])
})

it('warns before rebasing a verified PR that joins the stack and sends the confirmation', async () => {
  world.branches = stackWithNewTopPr()
  world.verifiedPr = 'PR_4'
  const update = await findOnlyUpdate()
  const dashboard = renderToStaticMarkup(<UpdateButton update={update} callbackURL='/dashboard' />)
  for (const html of [dashboard, await renderFindStacks()]) {
    expect(html).toContain('Rebase without signing')
    expect(html).toContain('keep their original authors')
  }
  await submit(world.forms[0])
  expect(world.done.at(-1)).toMatchObject({ rebased: 'stack', confirmUnsigned: expect.any(String) })
})

it('ignores verified commits on a PR that leaves while the other PRs need a rebase', async () => {
  world.branches = [
    branch(1, ['main', '1a']),
    branch(2, ['main', '2a', '2b']),
    branch(3, ['main', '2a', '3a']),
    branch(4, ['main', '2a', '3a', '4a'])
  ]
  world.verifiedPr = 'PR_1'
  const update = await findOnlyUpdate()
  expect(update.kind).toBe('rebase')
  expect(changes(update)).toEqual(['#1 removed', '#2 kept', '#3 kept', '#4 added'])
  expect(update.confirmUnsigned).toBeUndefined()
})

it('still removes a bottom PR the others moved off, with a normal update', async () => {
  world.branches = [
    branch(1, ['main', '1a']),
    branch(2, ['main', 'moved-2a']),
    branch(3, ['main', 'moved-2a', 'moved-3a'])
  ]

  const update = await findOnlyUpdate()
  const html = renderToStaticMarkup(<UpdateButton update={update} callbackURL='/dashboard' />)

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

it('rebases from Find stacks after the user confirms, and opens the rebase page', async () => {
  world.branches = stackWithNewTopPr()

  const html = await renderFindStacks()
  expect(html).toContain('<dialog')
  expect(world.forms.map(form => form.action)).toEqual(['/dashboard?rebaseAndUpdateStack'])

  const response = await submit(world.forms[0])
  expect(response.headers.get('Location')).toBe('/stacks/stack/restack')
  expect(world.done).toEqual([
    { saved: ['PR_1', 'PR_2', 'PR_3', 'PR_4'] },
    { rebased: 'stack', onMain: false }
  ])
})

it('asks on Find stacks before a normal update removes a PR that left', async () => {
  world.branches = [
    branch(1, ['main', '1a']),
    branch(2, ['main', 'moved-2a']),
    branch(3, ['main', 'moved-2a', 'moved-3a'])
  ]

  const html = await renderFindStacks()
  expect(html).toContain('<dialog')
  expect(html).toContain('Removes #1')
  expect(world.forms.map(form => form.action)).toEqual(['/dashboard?updateStack'])

  await submit(world.forms[0])
  expect(world.done).toEqual([{ saved: ['PR_2', 'PR_3'] }])
})

it.each([
  {
    name: 'GitHub does not return every commit of a PR',
    canRead: () => Promise.resolve(false)
  },
  {
    name: 'the request to GitHub fails',
    canRead: () => Promise.reject(new Error('GitHub is down.'))
  }
])('offers no update on both pages when $name', async ({ canRead }) => {
  vi.spyOn(console, 'error').mockReturnValue()
  world.branches = [
    branch(1, ['main', '1a', '1b']),
    branch(2, ['main', '1a', '2a']),
    branch(3, ['main', '1a', '2a', '3a']),
    branch(8, ['main', '8a']),
    branch(9, ['main', '8a', '9a'])
  ]
  world.canRead = canRead

  expect(await findStackUpdates('token', world.saved)).toEqual([])

  const html = await renderFindStacks()
  expect(html).toContain('PR 1')
  expect(html).not.toContain('Removes')
  // The other stack can still be linked.
  expect(world.forms.map(form => form.action)).toEqual(['/stacks/new?createStack'])
})
