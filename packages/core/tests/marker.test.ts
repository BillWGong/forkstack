import { expect, it } from 'vite-plus/test'

import { renderComment } from '../src/marker.ts'
import { pr } from './fixtures.ts'

it('tells agents which branch range to review and which PRs hold the rest of the stack', () => {
  const stack = [pr(1), pr(2), pr(3)]

  const comment = renderComment('stack', stack, 1)
  const guide = comment.slice(comment.indexOf('<!-- forkstack-agent'))

  expect(guide).toContain('`branch-1..branch-2`')
  expect(guide).toContain('(#3) build on this PR')
  expect(guide.trimEnd().endsWith('-->')).toBe(true)
})

it('lists the stack top first, above its base branch', () => {
  const stack = [pr(1), pr(2), pr(3)]

  const comment = renderComment('stack', stack, 1)

  expect(comment).toContain('> - #3\n> - #2 **(this PR)**\n> - #1\n> - `main`')
})

it('starts the lowest open PR note with its stack position', () => {
  const stack = [pr(1, { state: 'MERGED' }), pr(2), pr(3)]

  const comment = renderComment('stack', stack, 1)

  expect(comment).toContain('> [!NOTE]\n> This PR is in a stack (2 of 3).')
})

it('directs a higher PR to the lowest open PR first', () => {
  const stack = [pr(11, { state: 'MERGED' }), pr(12), pr(13), pr(14)]

  const comment = renderComment('stack', stack, 3)

  expect(comment).toContain('> [!WARNING]')
  expect(comment).toContain("> **Don't merge this PR yet.** Check #12 first.")
})

it('leaves a merged PR comment without a merge instruction', () => {
  const stack = [pr(1, { state: 'MERGED' }), pr(2)]

  const comment = renderComment('stack', stack, 0)

  expect(comment).toContain('> [!WARNING]\n> This PR is in a stack (1 of 2).')
})

it('links maintainers to the guide for merging a stack', () => {
  const comment = renderComment('stack', [pr(1), pr(2)], 0)

  expect(comment).toContain('https://forkstack.dev/docs/maintainers')
})

it('links readers directly to the rebase page for this stack', () => {
  const comment = renderComment('stack', [pr(1), pr(2)], 0)

  expect(comment).toContain('href="https://forkstack.dev/stacks/stack/restack"')
})

it('drops the links to forkstack once every PR merged, since the stack is deleted later', () => {
  const stack = [pr(1, { state: 'MERGED' }), pr(2, { state: 'MERGED' })]

  const comment = renderComment('stack', stack, 1)

  expect(comment).not.toContain('https://forkstack.dev/stacks/stack')
  expect(comment).not.toContain('https://forkstack.dev/review/')
  expect(comment).toContain('> Every PR in this stack has merged.')
})

it('puts the diff size on the single review link only above the bottom PR', () => {
  const stack = [pr(1), pr(2)]
  const bottom = renderComment('stack', stack, 0)
  const top = renderComment('stack', stack, 1)

  expect(bottom).toContain('src="https://forkstack.dev/buttons/review"')
  expect(bottom).not.toContain('/button.svg')
  expect(top.match(/href="https:\/\/forkstack.dev\/review\/node-2"/g)).toHaveLength(1)
  expect(top).toContain('title="Changes in #2 only · #1 → #2"')
  expect(top).toContain('src="https://forkstack.dev/review/node-2/button.svg"')
  expect(top).toContain('srcset="https://forkstack.dev/review/node-2/button.svg?theme=dark"')
})
