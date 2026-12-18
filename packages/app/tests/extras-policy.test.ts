import { expect, it } from 'vite-plus/test'

import { restackSucceeded } from '../src/extras-policy.ts'

const mergedAt = new Date('2026-12-13T01:00:00Z')
const above = [{ id: 'PR_2', headOid: 'tip' }]
const status = { state: 'done', at: '2026-12-13T02:00:00Z' }
const heads = { PR_2: 'tip' }

it('requires evidence only when an open layer depends on the merged PR', () => {
  expect(restackSucceeded(undefined, [], mergedAt)).toBe(true)
  expect(restackSucceeded(undefined, above, mergedAt)).toBe(false)
})

it('requires a successful restack after the merge and matching heads', () => {
  expect(restackSucceeded({ status, heads }, above, mergedAt)).toBe(true)
  expect(restackSucceeded({ status, heads }, above, new Date('2026-12-14'))).toBe(false)
  expect(restackSucceeded({ status, heads: { PR_2: 'moved' } }, above, mergedAt)).toBe(false)
})

it.each(['running', 'failed', 'conflict', 'diverged', 'signed-out'])(
  'keeps the branch after a newer %s result',
  state => {
    expect(restackSucceeded({ status: { ...status, state }, heads }, above, mergedAt)).toBe(false)
  }
)
