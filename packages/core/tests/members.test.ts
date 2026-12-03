import { expect, it } from 'vite-plus/test'

import { diffMembers, nextMembers } from '../src/members.ts'
import { pr } from './fixtures.ts'

// The bug: adding a PR after the bottom one merged dropped the merged PR and deleted its comment.
it('keeps merged PRs at the bottom and follows GitHub for the rest', () => {
  const merged = pr(1, { state: 'MERGED' })
  const closed = pr(2, { state: 'CLOSED' })
  const open = pr(3)
  const added = pr(4)

  expect(nextMembers([merged, closed, open], [open, added])).toEqual([merged, open, added])
})

it('shows removed PRs where they sat, between the ones that stay and join', () => {
  const [bottom, kept, dropped, top, added] = [1, 2, 3, 4, 5].map(number => pr(number))

  expect(diffMembers([bottom, kept, dropped, top], [kept, top, added])).toEqual([
    { pr: bottom, change: 'removed' },
    { pr: kept, change: 'kept' },
    { pr: dropped, change: 'removed' },
    { pr: top, change: 'kept' },
    { pr: added, change: 'added' }
  ])
})
