import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type {
  deleteMerged as deleteMergedCommand,
  syncStack as syncStackCommand
} from '../src/commands/sync.ts'
import { chooseStack } from '../src/local-stack.ts'
import type { LocalBranch } from '../src/local-stack.ts'

const bin = fileURLToPath(new URL('../bin/forkstack.mjs', import.meta.url))

// Runs the built binary, so `build` must run before `test`, like CI does.
function run(args: string[], options: { cwd?: string; env?: Record<string, string> } = {}) {
  // oxlint-disable-next-line node/no-sync -- blocking is fine in a test
  return spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    cwd: options.cwd,
    env: { ...process.env, ...options.env }
  })
}

// A clone of a fork, with the remotes `gh repo fork` sets up.
function createClone() {
  // oxlint-disable-next-line node/no-sync -- blocking is fine in a test
  const dir = mkdtempSync(join(tmpdir(), 'forkstack-'))
  const git = (...args: string[]) =>
    // oxlint-disable-next-line node/no-sync -- blocking is fine in a test
    spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8'
    }).stdout.trim()

  git('init', '--initial-branch', 'main')
  git('remote', 'add', 'origin', 'https://github.com/me/repo.git')
  git('remote', 'add', 'upstream', 'git@github.com:upstream/repo.git')
  return { dir, git }
}

function localBranch(name: string, commits: string[], pastHeads: string[] = []): LocalBranch {
  return { name, headOid: commits.at(-1) ?? name, commits, pastHeads }
}

// Records `main` as upstream's default branch, like a fetch does.
function commitTrunk(git: (...args: string[]) => string) {
  git('commit', '--allow-empty', '--message', 'trunk')
  git('update-ref', 'refs/remotes/upstream/main', 'HEAD')
  git('symbolic-ref', 'refs/remotes/upstream/HEAD', 'refs/remotes/upstream/main')
}

// Commits each branch on top of the previous one, and records `main` as upstream's default branch, like a fetch does.
function createStack(git: (...args: string[]) => string, branches: string[]) {
  commitTrunk(git)

  for (const branch of branches) {
    git('checkout', '--quiet', '-b', branch)
    git('commit', '--allow-empty', '--message', branch)
  }
}

function commitNode(oid: string) {
  return { kind: 'PullRequestCommit', commit: { oid } }
}

const mergedEvent = { kind: 'MergedEvent' }

function mergedPr(
  timeline: unknown[],
  options: { fork?: string | null; previousPage?: boolean; headRefOid?: string } = {}
) {
  const { fork = 'me/repo', previousPage = false, headRefOid } = options
  return {
    state: 'MERGED',
    headRepository: fork === null ? null : { nameWithOwner: fork },
    headRefOid,
    timelineItems: {
      pageInfo: { hasNextPage: false, hasPreviousPage: previousPage },
      nodes: timeline
    }
  }
}

it('prints usage with --help', () => {
  const { status, stdout } = run(['--help'])
  expect(status).toBe(0)
  expect(stdout).toContain('view')
})

it('moves up the stack that git ancestry shows, without GitHub', () => {
  const { dir, git } = createClone()
  createStack(git, ['first', 'second', 'third'])
  git('checkout', '--quiet', 'first')

  const { status } = run(['up'], { cwd: dir, env: { GH_PATH: join(tmpdir(), 'missing-gh') } })
  expect(status).toBe(0)
  expect(git('branch', '--show-current')).toBe('second')
})

it('moves up after a new commit on a lower branch, though the branch above was created at its old head', () => {
  const { dir, git } = createClone()
  createStack(git, ['first', 'second', 'third'])
  git('checkout', '--quiet', 'second')
  git('commit', '--allow-empty', '--message', 'second, again')

  const { status, stderr } = run(['up'], {
    cwd: dir,
    env: { GH_PATH: join(tmpdir(), 'missing-gh') }
  })
  expect(stderr).toBe('')
  expect(status).toBe(0)
  expect(git('branch', '--show-current')).toBe('third')
})

it('moves up past a leftover branch that still contains an older head', () => {
  const { dir, git } = createClone()
  commitTrunk(git)
  git('checkout', '--quiet', '-b', 'layer-1')
  git('commit', '--allow-empty', '--message', 'layer-1')
  git('checkout', '--quiet', '-b', 'old-combined')
  git('commit', '--allow-empty', '--message', 'old-combined')
  git('checkout', '--quiet', 'layer-1')
  git('commit', '--allow-empty', '--message', 'layer-1, again')
  git('checkout', '--quiet', '-b', 'layer-2')
  git('commit', '--allow-empty', '--message', 'layer-2')
  git('checkout', '--quiet', 'layer-1')

  const { status, stderr } = run(['up'], {
    cwd: dir,
    env: { GH_PATH: join(tmpdir(), 'missing-gh') }
  })
  expect(stderr).toBe('')
  expect(status).toBe(0)
  expect(git('branch', '--show-current')).toBe('layer-2')
})

it('names a past-head branch that splits the stack, and can leave branches out', () => {
  const branches = [
    localBranch('layer-1', ['oid-1', 'oid-1b'], ['oid-1']),
    localBranch('old-combined', ['oid-1', 'oid-old']),
    localBranch('layer-2a', ['oid-1', 'oid-1b', 'oid-2a']),
    localBranch('layer-2b', ['oid-1', 'oid-1b', 'oid-2b'])
  ]

  expect(() => chooseStack(branches, 'layer-2a')).toThrow(/`old-combined`/)
  expect(() => chooseStack(branches, 'layer-2a')).toThrow(/--exclude/)

  const kept = chooseStack(branches, 'layer-2a', ['old-combined', 'layer-2b'])
  expect(kept.map(branch => branch.name)).toEqual(['layer-1', 'layer-2a'])
})

it('asks to install gh when the gh in GH_PATH does not exist', () => {
  const { dir, git } = createClone()
  git('checkout', '--quiet', '-b', 'feature')

  const { status, stderr } = run(['view'], {
    cwd: dir,
    env: { GH_PATH: join(tmpdir(), 'missing-gh') }
  })
  expect(status).toBe(1)
  expect(stderr).toContain('https://cli.github.com')
})

// Git for Windows runs `sh` to push to or fetch from a local repository, and that `sh` crashes on the CI runner, so these tests skip Windows.
const windows = process.platform === 'win32'

// A clone whose fork is a local bare repository, so the test can read what was pushed.
// `GH_PATH` runs node on a script named `api`, which answers `gh api graphql` with no pull requests.
function createForkClone() {
  const { dir, git } = createClone()
  const fork = join(dir, '.git', 'github.com', 'me', 'repo.git')
  git('init', '--quiet', '--bare', fork)
  git('remote', 'set-url', 'origin', pathToFileURL(fork).href)
  git('remote', 'set-url', 'upstream', pathToFileURL(fork).href)
  git('config', 'user.name', 'test')
  git('config', 'user.email', 'test@example.com')
  // oxlint-disable-next-line node/no-sync -- blocking is fine in a test
  writeFileSync(
    join(dir, 'api'),
    `process.stdin.resume(); process.stdin.on('end', () => console.log('{"data":{"repository":{"pullRequests":{"nodes":[]}}}}'))`
  )

  const commit = (file: string, contents: string) => {
    // oxlint-disable-next-line node/no-sync -- blocking is fine in a test
    writeFileSync(join(dir, file), contents)
    git('add', file)
    git('commit', '--quiet', '--message', `${file}: ${contents}`)
  }
  const rebase = () => run(['rebase'], { cwd: dir, env: { GH_PATH: process.execPath } })
  const pushed = (...args: string[]) => git('--git-dir', fork, ...args)
  return { dir, git, commit, rebase, pushed }
}

it.skipIf(windows).each([
  { parentMoves: false, files: 'child-1\nchild-2\nparent-1\nparent-2' },
  { parentMoves: true, files: 'child-1\nchild-2\nparent-1\nparent-2\nparent-3' }
])(
  'flattens a branch that merged its parent and pushes it linear (parent moves: $parentMoves)',
  { timeout: 30_000 },
  ({ parentMoves, files }) => {
    const { git, commit, rebase, pushed } = createForkClone()
    commitTrunk(git)
    git('checkout', '--quiet', '-b', 'parent')
    commit('parent-1', 'a')
    git('checkout', '--quiet', '-b', 'child')
    commit('child-1', 'a')
    git('checkout', '--quiet', 'parent')
    commit('parent-2', 'a')
    git('checkout', '--quiet', 'child')
    git('merge', '--quiet', '--no-edit', 'parent')
    commit('child-2', 'a')
    if (parentMoves) {
      git('checkout', '--quiet', 'parent')
      commit('parent-3', 'a')
      git('checkout', '--quiet', 'child')
    }
    git('push', '--quiet', 'origin', 'main', 'parent', 'child')

    expect(rebase().status).toBe(0)
    expect(pushed('rev-parse', 'child~2')).toBe(pushed('rev-parse', 'parent'))
    expect(pushed('rev-list', '--merges', 'main..child')).toBe('')
    expect(pushed('ls-tree', '--name-only', 'child')).toBe(files)
  }
)

it.skipIf(windows).each([
  { name: 'a conflict resolution', file: 'shared', mergeFile: 'shared', message: 'conflicts' },
  { name: 'an edit of its own', file: 'own', mergeFile: 'extra', message: 'edits of its own' }
])(
  'leaves a branch alone when its parent merge holds $name',
  { timeout: 30_000 },
  ({ file, mergeFile, message }) => {
    const { git, commit, rebase, pushed } = createForkClone()
    commitTrunk(git)
    git('checkout', '--quiet', '-b', 'parent')
    commit('shared', 'parent 1')
    git('checkout', '--quiet', '-b', 'child')
    commit(file, 'child')
    git('checkout', '--quiet', 'parent')
    commit('shared', 'parent 2')
    git('checkout', '--quiet', 'child')
    git('merge', '--quiet', '--strategy-option', 'ours', '--no-commit', 'parent')
    commit(mergeFile, 'merged')
    const head = git('rev-parse', 'child')
    git('push', '--quiet', 'origin', 'main', 'parent', 'child')

    const { status, stderr } = rebase()
    expect(status).toBe(1)
    expect(stderr).toContain(message)
    expect(stderr).toContain(head.slice(0, 7))
    expect(git('branch', '--show-current')).toBe('child')
    expect(git('rev-parse', 'child')).toBe(head)
    expect(pushed('rev-parse', 'child')).toBe(head)
  }
)

it.skipIf(windows)(
  'flattens branches that merged the trunk, and pushes them linear onto the latest trunk',
  { timeout: 30_000 },
  () => {
    const { git, commit, rebase, pushed } = createForkClone()
    commitTrunk(git)
    git('checkout', '--quiet', '-b', 'parent')
    commit('parent-1', 'a')
    git('checkout', '--quiet', '-b', 'child')
    commit('child-1', 'a')
    git('checkout', '--quiet', 'main')
    commit('trunk-1', 'a')
    git('checkout', '--quiet', 'parent')
    git('merge', '--quiet', '--no-edit', 'main')
    git('checkout', '--quiet', 'main')
    commit('trunk-2', 'a')
    git('checkout', '--quiet', 'child')
    git('merge', '--quiet', '--no-edit', 'main')
    commit('child-2', 'a')
    git('push', '--quiet', 'origin', 'main', 'parent', 'child')

    expect(rebase().status).toBe(0)
    expect(pushed('rev-parse', 'parent~1')).toBe(pushed('rev-parse', 'main'))
    expect(pushed('rev-parse', 'child~2')).toBe(pushed('rev-parse', 'parent'))
    expect(pushed('rev-list', '--merges', 'main..child')).toBe('')
    expect(pushed('ls-tree', '--name-only', 'child')).toBe(
      'child-1\nchild-2\nparent-1\ntrunk-1\ntrunk-2'
    )
  }
)

it.skipIf(windows).each([
  { name: 'the lowest branch', branch: 'parent', message: 'conflicts' },
  { name: 'a branch above', branch: 'child', message: 'conflict resolution' }
])(
  'leaves the stack alone when $name resolved a conflict in a trunk merge',
  { timeout: 30_000 },
  ({ branch, message }) => {
    const { git, commit, rebase, pushed } = createForkClone()
    commitTrunk(git)
    git('checkout', '--quiet', '-b', 'parent')
    commit('shared', 'parent')
    git('checkout', '--quiet', '-b', 'child')
    commit('child', 'a')
    git('checkout', '--quiet', 'main')
    commit('shared', 'trunk')
    git('checkout', '--quiet', branch)
    git('merge', '--quiet', '--strategy-option', 'ours', 'main')
    const head = git('rev-parse', branch)
    git('push', '--quiet', 'origin', 'main', 'parent', 'child')

    const { status, stderr } = rebase()
    expect(status).toBe(1)
    expect(stderr).toContain(message)
    expect(stderr).toContain(head.slice(0, 7))
    expect(git('branch', '--show-current')).toBe(branch)
    expect(git('rev-parse', branch)).toBe(head)
    expect(pushed('rev-parse', branch)).toBe(head)
  }
)

it.skipIf(windows).each([false, true])(
  'refuses to overwrite a concurrent push after a rebase conflict (fetch: %s)',
  { timeout: 30_000 },
  fetch => {
    const { dir, git, commit, rebase, pushed } = createForkClone()
    commitTrunk(git)
    commit('shared', 'base')
    git('checkout', '--quiet', '-b', 'parent')
    commit('shared', 'parent')
    git('checkout', '--quiet', '-b', 'child')
    commit('child', 'child')
    git('push', '--quiet', 'origin', 'main', 'parent', 'child')
    const oldChild = git('rev-parse', 'child')
    git('checkout', '--quiet', 'main')
    commit('shared', 'trunk')
    git('push', '--quiet', 'origin', 'main')
    git('checkout', '--quiet', 'child')

    expect(rebase().status).toBe(1)
    expect(git('diff', '--name-only', '--diff-filter=U')).toBe('shared')

    // Another clone pushes while the user resolves the conflict. An IDE may fetch it automatically.
    const otherHead = pushed(
      'commit-tree',
      `${oldChild}^{tree}`,
      '-p',
      oldChild,
      '-m',
      'another contributor'
    )
    expect(otherHead).toMatch(/^[0-9a-f]{40}$/)
    pushed('update-ref', 'refs/heads/child', otherHead)
    expect(pushed('rev-parse', 'child')).toBe(otherHead)
    if (fetch) {
      git('fetch', '--quiet', 'origin')
    }
    // oxlint-disable-next-line node/no-sync -- blocking is fine in a test
    writeFileSync(join(dir, 'shared'), 'resolved')
    git('add', 'shared')

    const result = run(['rebase', '--continue'], {
      cwd: dir,
      env: { GH_PATH: process.execPath }
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('stale info')
    expect(pushed('rev-parse', 'child')).toBe(otherHead)
    expect(git('branch', '--show-current')).toBe('child')
    expect(git('show', 'child:child')).toBe('child')
    expect(git('show', 'child:shared')).toBe('resolved')
  }
)

it.skipIf(windows).each([false, true])(
  'keeps local commits when rebasing a layer (already pushed: %s)',
  { timeout: 30_000 },
  alreadyPushed => {
    const { git, commit, rebase, pushed } = createForkClone()
    commitTrunk(git)
    git('checkout', '--quiet', '-b', 'parent')
    commit('parent', 'first')
    git('checkout', '--quiet', '-b', 'child')
    commit('child', 'first')
    git('push', '--quiet', 'origin', 'main', 'parent', ...(alreadyPushed ? ['child'] : []))
    commit('local', 'not pushed yet')
    git('checkout', '--quiet', 'parent')
    commit('parent', 'second')
    git('checkout', '--quiet', 'child')

    expect(rebase().status).toBe(0)
    expect(pushed('rev-parse', 'parent')).toBe(git('rev-parse', 'parent'))
    expect(git('rev-parse', 'child~2')).toBe(git('rev-parse', 'parent'))
    expect(git('show', 'child:local')).toBe('not pushed yet')
    expect(pushed('for-each-ref', '--format=%(objectname)', 'refs/heads/child')).toBe(
      alreadyPushed ? git('rev-parse', 'child') : ''
    )
  }
)

it.skipIf(windows).each([false, true])(
  'preserves fetched remote commits before rebasing (diverged: %s)',
  { timeout: 30_000 },
  diverged => {
    const { git, commit, rebase, pushed } = createForkClone()
    commitTrunk(git)
    git('checkout', '--quiet', '-b', 'parent')
    commit('parent', 'first')
    git('checkout', '--quiet', '-b', 'child')
    commit('child', 'first')
    git('push', '--quiet', 'origin', 'main', 'parent', 'child')
    const oldChild = git('rev-parse', 'child')
    const remoteHead = pushed(
      'commit-tree',
      `${oldChild}^{tree}`,
      '-p',
      oldChild,
      '-m',
      'another contributor'
    )
    expect(remoteHead).toMatch(/^[0-9a-f]{40}$/)
    pushed('update-ref', 'refs/heads/child', remoteHead)
    git('fetch', '--quiet', 'origin')
    if (diverged) {
      commit('local', 'local work')
    }
    git('checkout', '--quiet', 'parent')
    commit('parent', 'second')
    git('checkout', '--quiet', 'child')
    const parent = git('rev-parse', 'parent')
    const child = git('rev-parse', 'child')
    const remoteParent = pushed('rev-parse', 'parent')

    const result = rebase()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('child')
    expect(result.stderr).toContain('sync')
    expect(pushed('rev-parse', 'child')).toBe(remoteHead)
    expect(pushed('rev-parse', 'parent')).toBe(remoteParent)
    expect(git('rev-parse', 'parent')).toBe(parent)
    expect(git('rev-parse', 'child')).toBe(child)
    expect(git('branch', '--show-current')).toBe('child')
  }
)

describe('deleteMerged', () => {
  const remotes = {
    fork: 'me/repo',
    forkRemote: 'origin',
    upstream: 'upstream/repo',
    upstreamRemote: 'upstream'
  }

  const testCwd = process.cwd()
  let clone: ReturnType<typeof createClone>
  let responseFile: string
  let requestsFile: string
  let deleteMerged: typeof deleteMergedCommand
  let syncStack: typeof syncStackCommand

  beforeEach(async () => {
    clone = createClone()
    process.chdir(clone.dir)
    responseFile = join(clone.dir, 'graphql-response.json')
    requestsFile = join(clone.dir, 'graphql-requests.jsonl')
    // GH_PATH is Node, and gh's first `api` argument is this script in the test cwd.
    // oxlint-disable-next-line node/no-sync -- the test setup runs before any request can be made
    writeFileSync(
      join(clone.dir, 'api'),
      `
        const fs = require('node:fs')
        let input = ''
        process.stdin.on('data', chunk => { input += chunk })
        process.stdin.on('end', () => {
          fs.appendFileSync(process.env.FORKSTACK_TEST_GH_REQUESTS, input + '\\n')
          process.stdout.write(fs.readFileSync(process.env.FORKSTACK_TEST_GH_RESPONSE, 'utf8'))
        })
      `
    )
    vi.stubEnv('GH_PATH', process.execPath)
    vi.stubEnv('FORKSTACK_TEST_GH_REQUESTS', requestsFile)
    vi.stubEnv('FORKSTACK_TEST_GH_RESPONSE', responseFile)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    // The gh module reads GH_PATH once, when the command module is loaded.
    vi.resetModules()
    const commands = await import('../src/commands/sync.ts')
    deleteMerged = commands.deleteMerged
    syncStack = commands.syncStack
  })

  afterEach(() => {
    process.chdir(testCwd)
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  function mockMergedPrs(prs: ReturnType<typeof mergedPr>[]) {
    // oxlint-disable-next-line node/no-sync -- each test owns its temporary response file
    writeFileSync(
      responseFile,
      JSON.stringify({
        data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: prs } } }
      })
    )
  }

  function graphqlRequests(): { query: string; variables: { ref: string } }[] {
    // oxlint-disable-next-line node/no-sync -- assertions run after the CLI request has finished
    if (!existsSync(requestsFile)) {
      return []
    }
    // oxlint-disable-next-line node/no-sync -- assertions run after the CLI request has finished
    return readFileSync(requestsFile, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line) as { query: string; variables: { ref: string } })
  }

  function createFeature(squashOnTrunk = false) {
    const { git } = clone
    commitTrunk(git)
    git('checkout', '--quiet', '-b', 'feature')
    git('commit', '--allow-empty', '--message', 'feature')
    const head = git('rev-parse', 'HEAD')
    if (squashOnTrunk) {
      git('checkout', '--quiet', 'main')
      git('commit', '--allow-empty', '--message', 'squash merge')
    }
    git('checkout', '--quiet', 'main')
    return { head, layer: localBranch('feature', [head]) }
  }

  function addLocalCommit() {
    clone.git('checkout', '--quiet', 'feature')
    clone.git('commit', '--allow-empty', '--message', 'local commit after merge')
    const head = clone.git('rev-parse', 'HEAD')
    clone.git('checkout', '--quiet', 'main')
    return head
  }

  function branchHead() {
    return clone.git('rev-parse', '--verify', '--quiet', 'refs/heads/feature')
  }

  it('deletes a branch deleted on the fork when its head was the merged PR head', async () => {
    const { head, layer } = createFeature()
    mockMergedPrs([
      mergedPr([commitNode(head), mergedEvent], { fork: 'other/repo' }),
      mergedPr([commitNode(head), mergedEvent])
    ])

    await deleteMerged(layer, remotes)

    expect(branchHead()).toBe('')
    expect(graphqlRequests()).toHaveLength(1)
    expect(graphqlRequests()[0].variables.ref).toBe('feature')
  })

  it.each([false, true])(
    'keeps local commits added after the merge (seen in the PR timeline: %s)',
    async inTimeline => {
      const { head: mergeHead, layer } = createFeature()
      const localHead = addLocalCommit()
      mockMergedPrs([
        mergedPr(
          [commitNode(mergeHead), mergedEvent, ...(inTimeline ? [commitNode(localHead)] : [])],
          { headRefOid: localHead }
        )
      ])

      await deleteMerged({ ...layer, headOid: localHead }, remotes)

      expect(branchHead()).toBe(localHead)
    }
  )

  it('uses the PR head after a squash merge, whose commits are absent from trunk', async () => {
    const { head, layer } = createFeature(true)
    const trunk = clone.git('rev-parse', 'main')
    expect(clone.git('rev-list', `${trunk}..feature`)).toBe(head)
    mockMergedPrs([mergedPr([commitNode(head), mergedEvent])])

    await deleteMerged(layer, remotes)

    expect(branchHead()).toBe('')
  })

  interface TimelineCase {
    name: string
    timeline: (head: string) => unknown[]
    previousPage?: boolean
  }

  const unprovableTimelines: TimelineCase[] = [
    { name: 'without a merge event', timeline: head => [commitNode(head)] },
    {
      name: 'with multiple merge events',
      timeline: head => [commitNode(head), mergedEvent, mergedEvent]
    },
    { name: 'without a commit before the merge', timeline: () => [mergedEvent] },
    {
      name: 'with an incomplete earlier timeline page',
      timeline: head => [commitNode(head), mergedEvent],
      previousPage: true
    }
  ]

  it.each(unprovableTimelines)(
    'keeps the branch when the merge head is unprovable $name',
    async ({ timeline, previousPage = false }) => {
      const { head, layer } = createFeature()
      mockMergedPrs([mergedPr(timeline(head), { previousPage })])

      await deleteMerged(layer, remotes)

      expect(branchHead()).toBe(head)
    }
  )

  it('does not use an older PR when the newest matching PR has no provable head', async () => {
    const { head, layer } = createFeature()
    mockMergedPrs([mergedPr([commitNode(head)]), mergedPr([commitNode(head), mergedEvent])])

    await deleteMerged(layer, remotes)

    expect(branchHead()).toBe(head)
  })

  it('keeps the branch when no merged PR comes from the fork', async () => {
    const { head, layer } = createFeature()
    mockMergedPrs([mergedPr([commitNode(head), mergedEvent], { fork: null })])

    await deleteMerged(layer, remotes)

    expect(branchHead()).toBe(head)
  })

  it('prunes a deleted fork ref during full sync before using the merged PR head', async () => {
    const remotesModule = await import('../src/remotes.ts')
    vi.spyOn(remotesModule, 'findRemotes').mockResolvedValue(remotes)
    const { head } = createFeature()
    const { git, dir } = clone
    const bare = join(dir, 'fork.git')
    git('init', '--quiet', '--bare', bare)
    git('config', `url.${pathToFileURL(bare).href}.insteadOf`, 'git@github.com:me/repo.git')
    git(
      'config',
      '--add',
      `url.${pathToFileURL(bare).href}.insteadOf`,
      'https://github.com/me/repo.git'
    )
    git(
      'config',
      '--add',
      `url.${pathToFileURL(bare).href}.insteadOf`,
      'git@github.com:upstream/repo.git'
    )
    git('push', '--quiet', 'origin', 'main', 'feature')
    git('update-ref', 'refs/remotes/origin/feature', head)
    git('--git-dir', bare, 'update-ref', '-d', 'refs/heads/feature')
    mockMergedPrs([mergedPr([commitNode(head), mergedEvent])])
    git('checkout', '--quiet', 'feature')

    await syncStack({ fork: 'origin', upstream: 'upstream' })

    expect(branchHead()).toBe('')
  })

  it('uses an existing remote ref even when the PR head would allow deletion', async () => {
    const { head: mergeHead, layer } = createFeature()
    const localHead = addLocalCommit()
    clone.git('update-ref', 'refs/remotes/origin/feature', mergeHead)
    mockMergedPrs([mergedPr([commitNode(localHead), mergedEvent])])

    await deleteMerged({ ...layer, headOid: localHead }, remotes)

    expect(branchHead()).toBe(localHead)
    expect(graphqlRequests()).toEqual([])
  })
})
