import { expect, it } from 'vite-plus/test'

import { nextMembers } from '../src/members.ts'
import { pr } from './fixtures.ts'

// The bug: adding a PR after the bottom one merged dropped the merged PR and deleted its comment.
it('keeps merged PRs at the bottom and follows GitHub for the rest', () => {
  const merged = pr(1, { state: 'MERGED' })
  const closed = pr(2, { state: 'CLOSED' })
  const open = pr(3)
  const added = pr(4)

  expect(nextMembers([merged, closed, open], [open, added])).toEqual([merged, open, added])
})
