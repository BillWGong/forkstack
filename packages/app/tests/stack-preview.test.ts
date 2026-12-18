import { expect, it } from 'vite-plus/test'

import { stackPreview } from '../src/preview/stack.ts'

function pr(number: number, state: 'OPEN' | 'MERGED' | 'CLOSED' = 'OPEN', isDraft = false) {
  return { number, title: `Step ${number}`, state, isDraft }
}

it.each([
  { count: 4, visible: [4, 3, 2, 1], gap: '' },
  { count: 5, visible: [5, 4, 3, 2, 1], gap: '' },
  { count: 6, visible: [6, 5, 2, 1], gap: '2 more pull requests' },
  { count: 10, visible: [10, 9, 2, 1], gap: '6 more pull requests' }
])(
  'shows a stack of $count top first, folding only above five',
  async ({ count, visible, gap }) => {
    const prs = Array.from({ length: count }, (_, index) => pr(index + 1))
    const card = String(await stackPreview('upstream/parser', prs))

    expect(card.match(/Step \d+/g)).toEqual(visible.map(number => `Step ${number}`))
    expect(/\d+ more pull requests?/.exec(card)?.[0] ?? '').toBe(gap)
  }
)

it('summarizes only the folded PRs, counting drafts separately from open PRs', async () => {
  const prs = [
    pr(1, 'MERGED'),
    pr(2, 'MERGED'),
    pr(3, 'MERGED'),
    pr(4, 'MERGED'),
    pr(5, 'MERGED'),
    pr(6, 'CLOSED'),
    pr(7),
    pr(8, 'OPEN', true),
    pr(9),
    pr(10)
  ]
  const card = String(await stackPreview('upstream/parser', prs, 'twitter'))
  expect(card).toContain('1 Draft')
  expect(card).toContain('1 Open')
  expect(card).toContain('3 Merged')
  expect(card).toContain('1 Closed')
})
