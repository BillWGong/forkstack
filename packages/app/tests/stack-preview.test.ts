import { expect, it } from 'vite-plus/test'

import { stackPreview } from '../src/preview/stack.ts'

it.each([
  { count: 4, visible: [4, 3, 2, 1], gap: '' },
  { count: 5, visible: [5, 4, 2, 1], gap: '1 more pull request' },
  { count: 8, visible: [8, 7, 2, 1], gap: '4 more pull requests' }
])('shows at most four PRs in a stack of $count, top first', async ({ count, visible, gap }) => {
  const prs = Array.from({ length: count }, (_, index) => ({
    number: index + 1,
    title: `Step ${index + 1}`,
    state: 'OPEN' as const,
    isDraft: false
  }))
  const card = String(await stackPreview('upstream/parser', prs))

  expect(card.match(/Step \d+/g)).toEqual(visible.map(number => `Step ${number}`))
  expect(/\d+ more pull requests?/.exec(card)?.[0] ?? '').toBe(gap)
})
