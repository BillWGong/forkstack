import { expect, it } from 'vite-plus/test'

import { headAtMerge } from '../src/merge-head.ts'

const commit = { kind: 'PullRequestCommit', commit: { oid: 'tip' } } as const
const merge = { kind: 'MergedEvent' } as const
const pageInfo = { hasNextPage: false, hasPreviousPage: false }

it('ignores pushes after the PR merged', () => {
  const push = { ...commit, commit: { oid: 'later' } }
  expect(headAtMerge({ pageInfo, nodes: [commit, merge, push] })).toBe('tip')
})

it('keeps the branch if the merge head cannot be proven', () => {
  expect(headAtMerge({ pageInfo, nodes: [commit] })).toBeNull()
  expect(headAtMerge({ pageInfo, nodes: [merge, commit] })).toBeNull()
  expect(headAtMerge({ pageInfo, nodes: [commit, merge, merge] })).toBeNull()
  expect(
    headAtMerge({ pageInfo: { ...pageInfo, hasPreviousPage: true }, nodes: [commit, merge] })
  ).toBeNull()
  expect(
    headAtMerge({ pageInfo: { ...pageInfo, hasNextPage: true }, nodes: [commit, merge] })
  ).toBeNull()
})
