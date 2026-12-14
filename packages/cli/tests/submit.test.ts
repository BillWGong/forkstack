import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { cli } from 'gunshi'
import { afterEach, expect, it, onTestFinished, vi } from 'vite-plus/test'

import { createStack, listStacks } from '../src/api.ts'
import { submit } from '../src/commands/submit.ts'
import { git } from '../src/git.ts'
import { createPr, findOpenPr } from '../src/github.ts'

vi.mock('../src/api.ts')
vi.mock('../src/github.ts')

const first = { id: 'one', number: 1, url: 'https://github.com/org/repo/pull/1' }
const second = { id: 'two', number: 2, url: 'https://github.com/org/repo/pull/2' }
const linked = { id: 'stack', prIds: [first.id, second.id] }

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

// Run the command against a real local fork, replacing only GitHub and the forkstack server.
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'forkstack-submit-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const fork = join(dir, 'github.com', 'me', 'repo.git')
  const upstream = join(dir, 'github.com', 'org', 'repo.git')
  await git('init', '--bare', fork)
  await git('init', '--bare', upstream)
  vi.stubEnv('GIT_DIR', join(dir, '.git'))
  vi.stubEnv('GIT_WORK_TREE', dir)
  await git('init', '--initial-branch', 'main')
  await git('config', 'user.name', 'test')
  await git('config', 'user.email', 'test@example.com')
  await git('remote', 'add', 'mine', pathToFileURL(fork).href)
  await git('remote', 'add', 'source', pathToFileURL(upstream).href)
  await git('commit', '--allow-empty', '-m', 'trunk')
  await git('push', 'source', 'main')
  await git('remote', 'set-head', 'source', 'main')
  for (const branch of ['first', 'second']) {
    await git('switch', '-c', branch)
    await git('commit', '--allow-empty', '-m', `feat: ${branch}`, '-m', 'Commit details')
  }

  vi.mocked(listStacks).mockResolvedValue([])
  vi.mocked(findOpenPr).mockResolvedValue(null)
  vi.mocked(createPr).mockImplementation((_, __, branch) =>
    Promise.resolve(branch === 'first' ? first : second)
  )
  vi.mocked(createStack).mockResolvedValue(linked.id)
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const run = async (...args: string[]) => {
    log.mockClear()
    await cli(['--fork', 'mine', '--upstream', 'source', ...args], submit)
    return log.mock.calls.flat().join('\n')
  }
  return { run, file: join(dir, 'prs.md') }
}

// Git for Windows crashes when pushing to a local repository on CI.
const windows = process.platform === 'win32'

it.skipIf(windows)('previews the selected branches, PRs and link without publishing', async () => {
  const { run } = await setup()
  await git('branch', 'temporary', 'first')
  vi.mocked(findOpenPr).mockResolvedValueOnce(first)

  const preview = await run('--dry-run', '--draft', '--exclude', 'temporary')
  expect(preview).toContain('me/repo')
  expect(preview).toContain('org/repo:main')
  expect(preview).toMatch(/first.*use #1\n.*second.*open draft PR/)
  expect(preview).not.toContain('temporary')
  expect(preview).toContain('create a stack link')
  expect(await git('ls-remote', 'mine')).toBe('')
  expect(createPr).not.toHaveBeenCalled()
  expect(createStack).not.toHaveBeenCalled()
})

it.skipIf(windows)('distinguishes a linked stack from one gaining a new branch', async () => {
  const { run } = await setup()
  vi.mocked(listStacks).mockResolvedValue([linked])
  const prs = new Map([
    ['first', first],
    ['second', second]
  ])
  vi.mocked(findOpenPr).mockImplementation((_, name) => Promise.resolve(prs.get(name) ?? null))
  expect(await run('--dry-run')).toContain('linked on forkstack already')
  await git('switch', '-c', 'third')
  await git('commit', '--allow-empty', '-m', 'third')
  expect(await run('--dry-run')).toContain('update the stack link')
})

it.skipIf(windows)('uses only the subject for new PRs and preserves existing PRs', async () => {
  const { run } = await setup()
  vi.mocked(findOpenPr).mockResolvedValueOnce(first)
  await git('commit', '--allow-empty', '-m', 'follow-up')

  await run()
  expect(createPr).toHaveBeenCalledTimes(1)
  expect(createPr).toHaveBeenCalledWith(expect.anything(), 'main', 'second', {
    title: 'feat: second',
    body: '',
    draft: false
  })
  expect(createStack).toHaveBeenCalledWith([first.id, second.id])
})

it.skipIf(windows)('matches Markdown to new draft PRs by branch, in any order', async () => {
  const { run, file } = await setup()
  await writeFile(
    file,
    [
      '<!-- forkstack: second -->',
      'feat: support plugins',
      '',
      '## Usage',
      '',
      'Load a plugin.',
      '',
      '<!-- forkstack: first -->',
      'refactor: split parser',
      '',
      'Extract the tokenizer.'
    ].join('\r\n')
  )

  await run('--body-file', file, '--draft')
  expect(createPr).toHaveBeenCalledWith(expect.anything(), 'main', 'first', {
    title: 'refactor: split parser',
    body: 'Extract the tokenizer.',
    draft: true
  })
  expect(createPr).toHaveBeenCalledWith(expect.anything(), 'main', 'second', {
    title: 'feat: support plugins',
    body: '## Usage\n\nLoad a plugin.',
    draft: true
  })
})

it.skipIf(windows)('checks all descriptions before pushing any branch', async () => {
  const { run, file } = await setup()
  await writeFile(file, '<!-- forkstack: first -->\nTitle\n')
  await expect(run('--body-file', file)).rejects.toThrow('second')
  expect(await git('ls-remote', 'mine')).toBe('')
  expect(createPr).not.toHaveBeenCalled()
})
